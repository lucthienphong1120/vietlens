from __future__ import annotations

from datetime import date, timedelta
from typing import Any

from .. import db
from ..providers.vci.translate import SOURCE, to_actions
from ..registry import JobContext, JobResult, job
from ..runner import run_items
from ..schedule import CORPORATE_ACTIONS
from ._vci import today_ict, universe, with_client

HISTORY_START = date(2010, 1, 1)
WINDOW_BACK, WINDOW_AHEAD = timedelta(days=60), timedelta(days=180)


@job("corporate_actions", CORPORATE_ACTIONS, sources=("vci",))
async def corporate_actions(ctx: JobContext, *, client: Any = None, engine: Any = None) -> JobResult:
    """Dividends (cash/stock), bonus and rights issues, AGMs, additional listings (VCI events).
    Daily: a window around today (full history for a symbol seen for the first time); --full: since 2010."""
    return await with_client(ctx, client, engine, _actions)


async def _actions(ctx: JobContext, client: Any, engine: Any) -> JobResult:
    today = today_ict(ctx)
    window = today - WINDOW_BACK
    have = set() if ctx.full or ctx.dry_run else db.symbols_with_actions(engine)

    async def handle(sym: str) -> int:
        start = window if sym in have else HISTORY_START  # first load of a symbol: full history
        rows = to_actions(await client.events(sym, start, today + WINDOW_AHEAD))
        if ctx.dry_run:
            return len(rows)
        return db.upsert_rows(engine, db.corporate_actions, rows, ["symbol", "ex_date", "type"])

    return await run_items(
        ctx, engine=engine, source=SOURCE, items=universe(ctx, engine), handle=handle, allow_empty=True
    )
