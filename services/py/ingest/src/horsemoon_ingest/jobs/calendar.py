from __future__ import annotations

from collections.abc import Sequence
from datetime import date, timedelta
from typing import Any

from .. import db
from ..providers.dnse import DnseClient
from ..registry import JobContext, JobResult, job
from ..runner import env_engine, run_once
from ..schedule import CALENDAR
from ._vci import today_ict


def calendar_rows(sessions: Sequence[date], future: Sequence[date], *, today: date) -> list[dict]:
    """Up to the last stored VNINDEX session: a session = trading, a weekday without one = holiday.
    After today: DNSE working dates = trading, other weekdays = holiday. Weekdays between the last
    session and today (today before the close, EOD behind) are unknown and not written."""
    past = sorted(d for d in sessions if d <= today)
    ahead = {d for d in future if d > today}
    if not past and not ahead:
        return []
    last = past[-1] if past else today
    have = set(past)
    start = past[0] if past else min(ahead)
    end = max(ahead) if ahead else today
    rows = []
    d = start
    while d <= end:
        if d.weekday() >= 5:
            rows.append({"d": d, "is_trading": False, "note": "weekend"})
        elif d <= last:
            ok = d in have
            rows.append({"d": d, "is_trading": ok, "note": None if ok else "holiday (no VNINDEX session)"})
        elif d > today:
            ok = d in ahead
            rows.append({"d": d, "is_trading": ok, "note": None if ok else "holiday (DNSE)"})
        d += timedelta(days=1)
    return rows


@job("trading_calendar", CALENDAR, sources=("dnse",))
async def trading_calendar(ctx: JobContext, *, client: Any = None, engine: Any = None) -> JobResult:
    """mkt.trading_calendar: history from VNINDEX sessions in ohlcv_daily, future from DNSE working dates.

    DNSE is optional: without credentials the job still records the history, and future weekdays stay
    unknown (the scheduler's weekday rule covers them) until a key is configured."""
    if engine is None:
        engine = env_engine()  # needs the VNINDEX sessions even in a dry run
    if client is not None:
        return await _calendar(ctx, client, engine)
    if not DnseClient.credentials_present():
        return await _calendar(ctx, None, engine)
    async with DnseClient.from_env() as c:
        return await _calendar(ctx, c, engine)


async def _calendar(ctx: JobContext, client: Any | None, engine: Any) -> JobResult:
    async def load() -> int:
        today = today_ict(ctx)
        future = await client.working_dates(today) if client is not None else []
        rows = calendar_rows(db.session_dates(engine, "VNINDEX"), future, today=today)
        return len(rows) if ctx.dry_run else db.upsert_rows(engine, db.trading_calendar, rows, ["d"])

    return await run_once(ctx, engine=engine, source="dnse", fn=load)
