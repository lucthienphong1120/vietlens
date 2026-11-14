from __future__ import annotations

from typing import Any

from .. import db
from ..providers.vci.translate import SOURCE, to_flows
from ..registry import JobContext, JobResult, job
from ..runner import run_items
from ..schedule import FLOWS
from ._vci import today_ict, universe, with_client
from .eod import count_back_for

FULL_SIZE = 2600  # ~10 years; the client pages it (VCI caps a page at 1,000 rows)


@job("flows_daily", FLOWS, sources=("vci",))
async def flows_daily(ctx: JobContext, *, client: Any = None, engine: Any = None) -> JobResult:
    """Foreign net volume/value per symbol per day (VCI price-history). No free proprietary source."""
    return await with_client(ctx, client, engine, _flows)


async def _flows(ctx: JobContext, client: Any, engine: Any) -> JobResult:
    items = universe(ctx, engine)
    lasts = {} if ctx.dry_run or ctx.full else db.last_dates(engine, db.flows_daily)
    today = today_ict(ctx)

    async def handle(sym: str) -> int:
        last = lasts.get(sym)
        size = FULL_SIZE if last is None else min(FULL_SIZE, count_back_for(last, today))
        rows = to_flows(sym, await client.price_history(sym, size=size))
        return len(rows) if ctx.dry_run else db.upsert_rows(engine, db.flows_daily, rows, ["symbol", "d"])

    return await run_items(ctx, engine=engine, source=SOURCE, items=items, handle=handle)
