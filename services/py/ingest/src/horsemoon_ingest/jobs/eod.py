from __future__ import annotations

import logging
import time
from datetime import date, timedelta
from typing import Any

from .. import db
from ..providers.vci.translate import INDEX_CODES, SOURCE, to_bars, to_index_bars
from ..registry import JobContext, JobResult, job
from ..runner import env_engine, run_items
from ..schedule import EOD, EOD_CLOSE, INCREMENTAL_LOOKBACK_DAYS
from ._vci import today_ict, universe, with_client

COUNT_BACK = 2600  # ~10 years of sessions
ADJ_MISMATCH = 0.005  # overlap close differing by more than 0.5% means VCI re-adjusted the history
log = logging.getLogger("hm_ingest")
_VCI_INDEX = {v: k for k, v in INDEX_CODES.items()}  # DB code -> VCI gap-chart symbol

__all__ = ["COUNT_BACK", "count_back_for", "eod_bars", "env_engine"]


def count_back_for(last: date | None, today: date) -> int:
    """Sessions to request: weekdays since the last stored bar + lookback (late corrections) + today."""
    if last is None:
        return COUNT_BACK
    days = (today - last).days
    if days > COUNT_BACK:
        return COUNT_BACK
    weekdays = sum(1 for i in range(1, days + 1) if (last + timedelta(days=i)).weekday() < 5)
    return min(COUNT_BACK, weekdays + INCREMENTAL_LOOKBACK_DAYS + 1)


def _readjusted(engine: Any, symbol: str, bars: list, adjusted: bool) -> bool:
    """Ex-date since the last stored bar, or the oldest fetched bar we already store closes differently
    (history re-adjusted)."""
    if adjusted:
        return True
    stored = db.closes_on(engine, symbol, [b.t for b in bars])
    old = next((b for b in sorted(bars, key=lambda b: b.t) if b.t in stored), None)
    return old is not None and stored[old.t] > 0 and abs(old.c / stored[old.t] - 1) > ADJ_MISMATCH


@job("eod_bars", EOD, sources=("vci",))
async def eod_bars(ctx: JobContext, *, client: Any = None, engine: Any = None) -> JobResult:
    """Daily OHLCV (VCI, adjusted) for every listed symbol + the 5 indices (×100) into mkt.ohlcv_daily.
    Incremental from each symbol's last stored date; --full refetches ~10 years."""
    return await with_client(ctx, client, engine, _eod)


@job("eod_bars_close", EOD_CLOSE, sources=("vci",))
async def eod_bars_close(ctx: JobContext, *, client: Any = None, engine: Any = None) -> JobResult:
    """The same incremental load as eod_bars, right after the close (16:40) instead of 02:00."""
    return await with_client(ctx, client, engine, _eod)


async def _eod(ctx: JobContext, client: Any, engine: Any) -> JobResult:
    items = (
        [_VCI_INDEX.get(s, s) for s in ctx.symbols] if ctx.symbols else [*universe(ctx, engine), *INDEX_CODES]
    )
    lasts = {} if ctx.dry_run or ctx.full else db.last_dates(engine, db.ohlcv_daily)
    today = today_ict(ctx)
    to = int(time.time())
    ex = db.ex_symbols_between(engine, min(lasts.values()), today) if lasts else {}

    async def handle(item: str) -> int:
        code = INDEX_CODES.get(item)
        n = count_back_for(lasts.get(code or item), today)
        dto = await client.bars_daily(item, to=to, count_back=n)
        bars = to_index_bars(dto, code) if code else to_bars(dto)
        incremental = not code and item in lasts and n < COUNT_BACK
        adjusted = any(d > lasts[item] for d in ex.get(item, ())) if incremental else False
        if incremental and _readjusted(engine, item, bars, adjusted):
            log.info("%s: history re-adjusted on VCI, refetching %d sessions", item, COUNT_BACK)
            bars = to_bars(await client.bars_daily(item, to=to, count_back=COUNT_BACK))
        return len(bars) if ctx.dry_run else db.upsert_bars(engine, bars, source=SOURCE)

    return await run_items(ctx, engine=engine, source=SOURCE, items=items, handle=handle)
