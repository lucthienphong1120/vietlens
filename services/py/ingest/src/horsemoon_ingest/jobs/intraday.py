from __future__ import annotations

import time
from datetime import datetime
from typing import Any

from .. import db
from ..providers.vci.translate import SOURCE, to_bars_1h
from ..registry import JobContext, JobResult, job
from ..runner import run_items
from ..schedule import INTRADAY_1H
from ._vci import universe, with_client

COUNT_BACK_1H = 5000  # ~3 years of 5 hourly bars a session
BARS_PER_DAY = 6  # generous: 09:00-14:00 opens plus the ATC bar
SLACK_BARS = 12  # late corrections


def count_back_1h(last: datetime | None, now: datetime) -> int:
    """Hourly bars to request: calendar days since the last stored bar x6 + slack, capped at 5000."""
    if last is None:
        return COUNT_BACK_1H
    days = max(0, (now - last).days) + 1
    return min(COUNT_BACK_1H, days * BARS_PER_DAY + SLACK_BARS)


@job("intraday_bars_1h", INTRADAY_1H, sources=("vci",))
async def intraday_bars_1h(ctx: JobContext, *, client: Any = None, engine: Any = None) -> JobResult:
    """Hourly OHLCV (VCI ONE_HOUR) for every listed stock into mkt.ohlcv_1h. Incremental from each
    symbol's last stored bar; --full refetches ~3 years."""
    return await with_client(ctx, client, engine, _intraday)


async def _intraday(ctx: JobContext, client: Any, engine: Any) -> JobResult:
    items = universe(ctx, engine)
    lasts = {} if ctx.dry_run or ctx.full else db.last_ts(engine, db.ohlcv_1h)
    to = int(time.time())

    async def handle(symbol: str) -> int:
        dto = await client.bars_1h(symbol, to=to, count_back=count_back_1h(lasts.get(symbol), ctx.started_at))
        bars = to_bars_1h(dto)
        return len(bars) if ctx.dry_run else db.upsert_bars_1h(engine, bars, SOURCE)

    return await run_items(ctx, engine=engine, source=SOURCE, items=items, handle=handle)
