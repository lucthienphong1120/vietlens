"""5-field cron evaluator and the scheduler tick (Asia/Ho_Chi_Minh)."""

from __future__ import annotations

import asyncio
from datetime import date, datetime
from zoneinfo import ZoneInfo

import pytest

from horsemoon_ingest import cron
from horsemoon_ingest.registry import Job, JobContext, JobResult
from horsemoon_ingest.schedule import Schedule

ICT = ZoneInfo("Asia/Ho_Chi_Minh")


def _t(y: int, m: int, d: int, hh: int, mm: int) -> datetime:
    return datetime(y, m, d, hh, mm, tzinfo=ICT)


@pytest.mark.parametrize(
    ("expr", "when", "ok"),
    [
        ("0 2 * * 1-5", _t(2026, 11, 9, 2, 0), True),  # Monday 02:00
        ("0 2 * * 1-5", _t(2026, 11, 8, 2, 0), False),  # Sunday
        ("0 2 * * 1-5", _t(2026, 11, 9, 2, 1), False),
        ("*/3 * * * *", _t(2026, 11, 9, 10, 9), True),
        ("*/3 * * * *", _t(2026, 11, 9, 10, 10), False),
        ("30 15,18 * * 1-5", _t(2026, 11, 10, 18, 30), True),
        ("30 15,18 * * 1-5", _t(2026, 11, 10, 16, 30), False),
        ("0 1 * * 0", _t(2026, 11, 8, 1, 0), True),  # Sunday is 0
        ("0 1 * * 7", _t(2026, 11, 8, 1, 0), True),  # and 7
        ("0 9 1-7 * *", _t(2026, 11, 7, 9, 0), True),
        ("0 9 1-7 * *", _t(2026, 11, 8, 9, 0), False),
    ],
)
def test_step_and_range_fields_match(expr: str, when: datetime, ok: bool):
    assert cron.matches(expr, when) is ok


def test_bad_expression_is_rejected():
    with pytest.raises(ValueError):
        cron.matches("0 2 * *", _t(2026, 11, 9, 2, 0))


def test_tick_runs_due_jobs_and_skips_non_trading_days():
    ran: list[str] = []

    def make(name: str) -> Job:
        async def handler(ctx: JobContext) -> JobResult:
            ran.append(ctx.job)
            return JobResult(rows=1)

        return Job(name, sched[name], ("vci",), handler)

    sched = {
        "eod_bars": Schedule("0 2 * * 1-5"),
        "news_crawl": Schedule("*/3 * * * *", trading_days_only=False),
        "macro_scrape": Schedule("0 9 * * *", trading_days_only=False),
    }
    jobs = {n: make(n) for n in sched}
    holiday = {date(2026, 11, 24)}

    def is_trading(d: date) -> bool:
        return d.weekday() < 5 and d not in holiday

    asyncio.run(cron.tick(jobs, _t(2026, 11, 24, 2, 0), is_trading))  # Tuesday holiday
    assert ran == ["news_crawl"]  # 24/7 job still runs, the trading-day job does not
    ran.clear()
    asyncio.run(cron.tick(jobs, _t(2026, 11, 25, 2, 0), is_trading))
    assert ran == ["eod_bars", "news_crawl"]
    ran.clear()
    asyncio.run(cron.tick(jobs, _t(2026, 11, 25, 9, 1), is_trading))
    assert ran == []
    asyncio.run(cron.tick(jobs, _t(2026, 11, 25, 9, 0), is_trading))
    assert ran == ["news_crawl", "macro_scrape"]


def test_tick_survives_a_failing_job():
    ran: list[str] = []

    async def bad(ctx: JobContext) -> JobResult:
        raise RuntimeError("source down")

    async def good(ctx: JobContext) -> JobResult:
        ran.append(ctx.job)
        return JobResult(rows=1)

    every = Schedule("* * * * *", trading_days_only=False)
    jobs = {"a": Job("a", every, ("x",), bad), "b": Job("b", every, ("x",), good)}
    results = asyncio.run(cron.tick(jobs, _t(2026, 11, 25, 9, 0), lambda d: True))
    assert ran == ["b"]
    assert "a" in results and "source down" in results["a"]


def test_previous_session_jobs_gate_on_yesterday():
    # review R1: the 02:00 EOD job loads the previous session, so it runs on Saturday after a trading
    # Friday and does not run on the morning after a holiday.
    ran: list[str] = []

    async def handler(ctx: JobContext) -> JobResult:
        ran.append(ctx.started_at.strftime("%a %d"))
        return JobResult(rows=1)

    jobs = {"eod_bars": Job("eod_bars", Schedule("0 2 * * 2-6", previous_session=True), ("vci",), handler)}
    holiday = {date(2026, 11, 24)}

    def is_trading(d: date) -> bool:
        return d.weekday() < 5 and d not in holiday

    for day in (7, 9, 10, 24, 25):  # Sat 7, Mon 9, Tue 10, Tue 24 (holiday itself), Wed 25 (after holiday)
        asyncio.run(cron.tick(jobs, _t(2026, 11, day, 2, 0), is_trading))
    assert ran == ["Sat 07", "Tue 10", "Tue 24"]


def test_crash_recording_without_a_database_only_logs(caplog: pytest.LogCaptureFixture):
    from horsemoon_ingest import runner

    runner.record_crash("demo", RuntimeError("boom"))  # INGEST_DATABASE_URL unset by conftest
    assert "could not record crash of demo" in caplog.text
