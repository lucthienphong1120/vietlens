"""DNSE REST signing and the trading calendar (past from VNINDEX sessions, future from DNSE)."""

from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
from datetime import UTC, date, datetime
from typing import Any

import httpx
import pytest

from horsemoon_ingest import db
from horsemoon_ingest.jobs import calendar as cal_job
from horsemoon_ingest.providers import dnse


def test_signature_header_matches_docs_08():
    h = dnse.sign_headers(
        "KEY", "SECRET", "GET", "/market/working-dates", date_str="Sun, 08 Nov 2026 14:50:00 GMT", nonce="abc"
    )
    signing = "(request-target): get /market/working-dates\ndate: Sun, 08 Nov 2026 14:50:00 GMT\nnonce: abc"
    sig = base64.b64encode(hmac.new(b"SECRET", signing.encode(), hashlib.sha256).digest()).decode()
    sig = sig.replace("+", "%2B").replace("/", "%2F").replace("=", "%3D")
    assert h["x-api-key"] == "KEY"
    assert h["Date"] == "Sun, 08 Nov 2026 14:50:00 GMT"
    assert h["X-Signature"] == (
        f'Signature keyId="KEY",algorithm="hmac-sha256",headers="(request-target) date",'
        f'signature="{sig}",nonce="abc"'
    )


def test_client_requires_credentials(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.delenv("DNSE_API_KEY", raising=False)
    monkeypatch.delenv("DNSE_API_SECRET", raising=False)
    with pytest.raises(RuntimeError, match="DNSE_API_KEY"):
        dnse.DnseClient.from_env()


def test_working_dates_parsed():
    def handler(req: httpx.Request) -> httpx.Response:
        assert req.url.path == "/market/working-dates"
        assert "X-Signature" in req.headers
        return httpx.Response(200, json={"workingDates": ["2026-11-09", "2026-11-10"]})

    async def go() -> list[date]:
        async with dnse.DnseClient("K", "S", transport=httpx.MockTransport(handler)) as c:
            return await c.working_dates(date(2026, 11, 8))

    assert asyncio.run(go()) == [date(2026, 11, 9), date(2026, 11, 10)]


def test_calendar_rows_mark_weekday_gaps_as_holidays():
    sessions = [date(2026, 11, 2), date(2026, 11, 3), date(2026, 11, 5), date(2026, 11, 6)]  # 4 Nov missing
    future = [date(2026, 11, 9), date(2026, 11, 10), date(2026, 11, 12)]  # 11 Nov missing
    rows = {r["d"]: r for r in cal_job.calendar_rows(sessions, future, today=date(2026, 11, 8))}
    assert rows[date(2026, 11, 3)]["is_trading"] is True
    assert rows[date(2026, 11, 4)] == {
        "d": date(2026, 11, 4),
        "is_trading": False,
        "note": "holiday (no VNINDEX session)",
    }
    assert rows[date(2026, 11, 7)]["is_trading"] is False and rows[date(2026, 11, 7)]["note"] == "weekend"
    assert rows[date(2026, 11, 11)] == {
        "d": date(2026, 11, 11),
        "is_trading": False,
        "note": "holiday (DNSE)",
    }
    assert rows[date(2026, 11, 12)]["is_trading"] is True
    assert max(rows) == date(2026, 11, 12)
    # today (Sunday, no session yet) comes from the rule for its own side, not invented
    assert rows[date(2026, 11, 8)]["note"] == "weekend"


def test_calendar_job_writes_rows(monkeypatch: pytest.MonkeyPatch):
    written: list[dict] = []
    monkeypatch.setattr(db, "start_run", lambda engine, job, source: 1)
    monkeypatch.setattr(db, "finish_run", lambda engine, run_id, **kw: None)
    monkeypatch.setattr(db, "session_dates", lambda engine, symbol: [date(2026, 11, 5), date(2026, 11, 6)])

    def upsert_rows(
        engine: Any, table: Any, rows: list[dict], key: list[str], skip: Any = (), chunk: int = 1000
    ):
        written.extend(rows)
        return len(rows)

    monkeypatch.setattr(db, "upsert_rows", upsert_rows)

    class Fake:
        async def working_dates(self, today: date | None = None) -> list[date]:
            return [date(2026, 11, 9)]

    from horsemoon_ingest.registry import JobContext

    ctx = JobContext(job="trading_calendar", started_at=datetime(2026, 11, 8, 1, tzinfo=UTC))
    res = asyncio.run(cal_job.trading_calendar(ctx, client=Fake(), engine=object()))
    assert res.rows == 5 and not res.failed  # 5, 6 (sessions), 7, 8 (weekend), 9 (DNSE)


def test_calendar_job_writes_history_without_dnse_credentials(monkeypatch: pytest.MonkeyPatch):
    # DNSE is optional (EOD-only installs): no key must still record the calendar history
    monkeypatch.delenv("DNSE_API_KEY", raising=False)
    monkeypatch.delenv("DNSE_API_SECRET", raising=False)
    written: list[dict] = []
    monkeypatch.setattr(db, "start_run", lambda engine, job, source: 1)
    monkeypatch.setattr(db, "finish_run", lambda engine, run_id, **kw: None)
    monkeypatch.setattr(db, "session_dates", lambda engine, symbol: [date(2026, 11, 5), date(2026, 11, 6)])

    def upsert_rows(
        engine: Any, table: Any, rows: list[dict], key: list[str], skip: Any = (), chunk: int = 1000
    ):
        written.extend(rows)
        return len(rows)

    monkeypatch.setattr(db, "upsert_rows", upsert_rows)

    from horsemoon_ingest.registry import JobContext

    ctx = JobContext(job="trading_calendar", started_at=datetime(2026, 11, 9, 1, tzinfo=UTC))
    res = asyncio.run(cal_job.trading_calendar(ctx, engine=object()))
    assert res.rows == 4 and not res.failed  # 5, 6 (sessions), 7, 8 (weekend); 9 is still unknown
    assert {r["d"] for r in written} == {
        date(2026, 11, 5),
        date(2026, 11, 6),
        date(2026, 11, 7),
        date(2026, 11, 8),
    }


def test_weekday_today_without_a_session_yet_is_not_a_holiday():
    # review R2/S1: on Monday morning (or when EOD is behind) the missing bar is not a holiday
    sessions = [date(2026, 11, 5), date(2026, 11, 6)]
    future = [date(2026, 11, 10), date(2026, 11, 11)]
    rows = {r["d"]: r for r in cal_job.calendar_rows(sessions, future, today=date(2026, 11, 9))}
    assert date(2026, 11, 9) not in rows  # unknown until a session lands or DNSE says otherwise
    assert rows[date(2026, 11, 7)]["note"] == "weekend"
    assert rows[date(2026, 11, 10)]["is_trading"] is True


def test_working_dates_without_future_days_raise():
    # review S4: an empty / renamed DNSE answer must fail the run, not silently drop holidays
    def handler(req: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"dates": ["2026-11-09"]})

    async def go() -> list[date]:
        async with dnse.DnseClient("K", "S", transport=httpx.MockTransport(handler)) as c:
            return await c.working_dates(date(2026, 11, 8))

    with pytest.raises(dnse.DnseError, match="workingDates"):
        asyncio.run(go())
