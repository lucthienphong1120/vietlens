"""intraday_bars_1h: VCI ONE_HOUR bars -> mkt.ohlcv_1h, with an injected fake client (no network)."""

from __future__ import annotations

import asyncio
import json
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest

from horsemoon_ingest.jobs.intraday import count_back_1h, intraday_bars_1h
from horsemoon_ingest.providers.vci.dto import BarsDaily
from horsemoon_ingest.providers.vci.translate import to_bars_1h
from horsemoon_ingest.registry import JobContext, JobResult, load_jobs

FIX = Path(__file__).resolve().parents[4] / "packages" / "contracts" / "fixtures" / "vci"
NOW = datetime(2026, 11, 9, 7, 30, tzinfo=UTC)  # Mon 14:30 ICT, mid-session


def _fixture() -> dict[str, Any]:
    return json.loads((FIX / "bars_1h" / "HPG.json").read_text(encoding="utf-8"))[0]


class FakeClient:
    def __init__(self) -> None:
        self.calls: list[tuple[str, int]] = []

    async def bars_1h(self, symbol: str, *, to: int, count_back: int) -> BarsDaily:
        self.calls.append((symbol, count_back))
        return BarsDaily.model_validate(_fixture())


class ExplodingEngine:
    """Any database access fails the test: dry-run must stay off the DB."""

    def __getattr__(self, name: str) -> Any:
        raise AssertionError(f"dry-run touched the engine ({name})")


def _ctx(symbols: tuple[str, ...], dry_run: bool = True) -> JobContext:
    return JobContext(job="intraday_bars_1h", started_at=NOW, dry_run=dry_run, symbols=symbols)


# --- translate -----------------------------------------------------------------------------------


def test_to_bars_1h_translates_hourly_rows_to_utc_datetimes():
    raw = _fixture()
    bars = to_bars_1h(BarsDaily.model_validate(raw))
    assert len(bars) == 30
    first = bars[0]
    assert first.symbol == "HPG"
    assert isinstance(first.t, datetime) and first.t.tzinfo is not None
    assert first.t == datetime.fromtimestamp(int(raw["t"][0]), UTC)
    assert first.t == datetime(2026, 11, 2, 2, 0, tzinfo=UTC)  # 09:00 ICT open
    assert (first.o, first.h, first.l, first.c, first.v) == (21000, 21100, 20850, 20900, 2954700)
    assert all(isinstance(b.c, int) for b in bars)
    assert [b.t for b in bars] == sorted(b.t for b in bars)


def test_to_bars_1h_drops_null_and_invalid_rows():
    raw = _fixture()
    raw["c"][3] = None  # incomplete bar
    raw["o"][5] = None
    raw["h"][7] = 100  # high below open/close: invalid
    raw["v"][9] = -1  # negative volume: invalid
    bars = to_bars_1h(BarsDaily.model_validate(raw))
    kept = {int(b.t.timestamp()) for b in bars}
    for i in (3, 5, 7, 9):
        assert int(raw["t"][i]) not in kept
    assert len(bars) == 26


# --- incremental window --------------------------------------------------------------------------


def test_count_back_1h_full_history_without_a_last_bar():
    assert count_back_1h(None, NOW) == 5000


def test_count_back_1h_covers_the_gap_since_the_last_bar():
    same_day = count_back_1h(datetime(2026, 11, 9, 2, 0, tzinfo=UTC), NOW)  # 09:00 ICT today
    assert 6 <= same_day < 5000
    last_week = count_back_1h(NOW - timedelta(days=7), NOW)
    assert last_week > same_day
    assert count_back_1h(NOW - timedelta(days=3 * 365), NOW) == 5000  # capped


# --- job -----------------------------------------------------------------------------------------


def test_intraday_dry_run_counts_fixture_bars_without_the_db():
    client = FakeClient()
    result = asyncio.run(intraday_bars_1h(_ctx(("HPG",)), client=client, engine=ExplodingEngine()))
    assert isinstance(result, JobResult)
    assert result.rows == 30
    assert client.calls == [("HPG", 5000)]  # no DB -> no last ts -> full history


def test_intraday_without_symbols_in_dry_run_needs_the_universe_from_the_db():
    with pytest.raises(ValueError, match="--symbols"):
        asyncio.run(intraday_bars_1h(_ctx(()), client=FakeClient(), engine=ExplodingEngine()))


# --- registry ------------------------------------------------------------------------------------


def test_intraday_job_registered_with_hourly_schedule():
    job = load_jobs()["intraday_bars_1h"]
    assert job.sources == ("vci",)
    # no 15:05 slot: a ~27 min universe run would hold the vci lock past flows_daily (15:30);
    # 16:05 still picks up the closed 14:00 bar
    assert job.schedule.cron == "5 10-14,16 * * 1-5"
