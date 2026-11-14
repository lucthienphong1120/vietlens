"""Macro sources: Vietcombank USD/VND, SBV central rate, World Bank annual series."""

from __future__ import annotations

import asyncio
import json
from datetime import UTC, date, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest

from horsemoon_ingest import db
from horsemoon_ingest.jobs import macro as macro_job
from horsemoon_ingest.providers import macro

FIX = Path(__file__).parent / "fixtures" / "macro"


def test_vietcombank_usd_transfer_and_sell():
    payload = json.loads((FIX / "vcb_2026-11-06.json").read_text(encoding="utf-8"))
    rows = macro.parse_vcb(payload)
    assert {r["series_code"]: r["value"] for r in rows} == {
        "usd_vnd_vcb_buy": Decimal("25400.00"),
        "usd_vnd_vcb_sell": Decimal("25780.00"),
    }
    assert {r["d"] for r in rows} == {date(2026, 11, 6)}
    assert {r["source"] for r in rows} == {"vietcombank"}


def test_vietcombank_day_without_rates_gives_nothing():
    assert macro.parse_vcb({"Count": 0, "Date": "2026-11-08T00:00:00", "Data": []}) == []


def test_sbv_central_rate_with_dotted_thousands():
    html = (FIX / "sbv_central.html").read_text(encoding="utf-8")
    rows = macro.parse_sbv_central(html)
    assert rows == [
        {"series_code": "usd_vnd_central", "d": date(2026, 11, 7), "value": Decimal("25615"), "source": "sbv"}
    ]


def test_sbv_page_without_the_block_raises():
    with pytest.raises(ValueError, match="central rate"):
        macro.parse_sbv_central("<html><body>maintenance</body></html>")


def test_world_bank_annual_rows_skip_nulls():
    payload = json.loads((FIX / "wb_cpi.json").read_text(encoding="utf-8"))
    payload[1].append({"date": "1990", "value": None})
    rows = macro.parse_world_bank(payload, "cpi_yoy_annual")
    assert rows[0] == {
        "series_code": "cpi_yoy_annual",
        "d": date(2025, 12, 31),
        "value": pytest.approx(Decimal("3.3099"), abs=Decimal("0.001")),
        "source": "worldbank",
    }
    assert all(r["value"] is not None for r in rows)


def test_meta_lists_every_series_with_source_and_unit():
    codes = {m["series_code"] for m in macro.META}
    assert {"usd_vnd_vcb_sell", "usd_vnd_central", "cpi_yoy_annual", "gdp_growth_annual"} <= codes
    for m in macro.META:
        assert m["freq"] in {"daily", "weekly", "monthly", "quarterly", "annual"}
        assert m["source"] and m["unit"] and m["name"]


def test_weekend_run_without_vcb_days_still_succeeds(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(db, "upsert_rows", lambda engine, table, rows, key, skip=(), chunk=1000: len(rows))
    monkeypatch.setattr(db, "start_run", lambda engine, job, source: 1)
    monkeypatch.setattr(db, "finish_run", lambda engine, run_id, **kw: None)
    monkeypatch.setattr(db, "last_series_dates", lambda engine: {"usd_vnd_vcb_sell": date(2026, 11, 6)})

    class Fake:
        async def vcb(self, d: date) -> dict:  # pragma: no cover - must not be called on a weekend
            raise AssertionError(d)

        async def sbv_central(self) -> str:
            return (FIX / "sbv_central.html").read_text(encoding="utf-8")

        async def world_bank(self, indicator: str) -> list:
            return json.loads((FIX / "wb_cpi.json").read_text(encoding="utf-8"))

    from horsemoon_ingest.registry import JobContext

    ctx = JobContext(job="macro_scrape", started_at=datetime(2026, 11, 8, 2, tzinfo=UTC))  # Sunday
    assert not asyncio.run(macro_job.macro_scrape(ctx, client=Fake(), engine=object())).failed


def test_macro_job_backfills_vcb_days_and_writes_meta(monkeypatch: pytest.MonkeyPatch):
    written: dict[str, list[dict]] = {}

    def upsert_rows(
        engine: Any, table: Any, rows: list[dict], key: list[str], skip: Any = (), chunk: int = 1000
    ):
        written.setdefault(table.name, []).extend(rows)
        return len(rows)

    monkeypatch.setattr(db, "upsert_rows", upsert_rows)
    monkeypatch.setattr(db, "start_run", lambda engine, job, source: 1)
    monkeypatch.setattr(db, "finish_run", lambda engine, run_id, **kw: None)
    monkeypatch.setattr(db, "last_series_dates", lambda engine: {"usd_vnd_vcb_sell": date(2026, 11, 4)})

    asked: list[date] = []

    class Fake:
        async def vcb(self, d: date) -> dict:
            asked.append(d)
            p = json.loads((FIX / "vcb_2026-11-06.json").read_text(encoding="utf-8"))
            p["Date"] = f"{d.isoformat()}T00:00:00"
            return p

        async def sbv_central(self) -> str:
            return (FIX / "sbv_central.html").read_text(encoding="utf-8")

        async def world_bank(self, indicator: str) -> list:
            return json.loads((FIX / "wb_cpi.json").read_text(encoding="utf-8"))

    from horsemoon_ingest.registry import JobContext

    ctx = JobContext(job="macro_scrape", started_at=datetime(2026, 11, 8, 2, tzinfo=UTC))
    res = asyncio.run(macro_job.macro_scrape(ctx, client=Fake(), engine=object()))
    assert not res.failed
    # review N1: weekends are not asked (a rate-less weekend day would fail the "every vcb item" rule)
    assert asked == [date(2026, 11, 5), date(2026, 11, 6)]
    assert {m["series_code"] for m in written["macro_meta"]} == {m["series_code"] for m in macro.META}
    codes = {r["series_code"] for r in written["macro_series"]}
    assert {"usd_vnd_vcb_sell", "usd_vnd_central", "cpi_yoy_annual"} <= codes
