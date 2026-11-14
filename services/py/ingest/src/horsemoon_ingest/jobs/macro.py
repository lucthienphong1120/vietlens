from __future__ import annotations

from datetime import timedelta
from typing import Any

from .. import db
from ..providers import macro
from ..registry import JobContext, JobResult, job
from ..runner import env_engine, run_items
from ..schedule import MACRO
from ._vci import today_ict

VCB_BACKFILL_DAYS = 400


@job("macro_scrape", MACRO, sources=("vietcombank", "sbv", "worldbank"))
async def macro_scrape(ctx: JobContext, *, client: Any = None, engine: Any = None) -> JobResult:
    """USD/VND (Vietcombank daily, SBV central rate), World Bank annual CPI / GDP / credit → macro_series."""
    if engine is None and not ctx.dry_run:
        engine = env_engine()
    if client is None:
        async with macro.MacroClient() as c:
            return await _macro(ctx, c, engine)
    return await _macro(ctx, client, engine)


async def _macro(ctx: JobContext, client: Any, engine: Any) -> JobResult:
    today = today_ict(ctx)
    lasts = {} if ctx.dry_run or ctx.full else db.last_series_dates(engine)
    last_vcb = lasts.get("usd_vnd_vcb_sell")
    start = last_vcb + timedelta(days=1) if last_vcb else today - timedelta(days=VCB_BACKFILL_DAYS)
    # weekdays only: Vietcombank may publish nothing on weekends, which would fail the vcb group
    vcb_days = [start + timedelta(days=i) for i in range((today - start).days + 1)]
    vcb_days = [d for d in vcb_days if d.weekday() < 5]
    if not ctx.dry_run:
        db.upsert_rows(engine, db.macro_meta, macro.META, ["series_code"])

    async def handle(item: str) -> int:
        kind, _, arg = item.partition(":")
        if kind == "vcb":
            rows = macro.parse_vcb(await client.vcb(vcb_days[int(arg)]))
        elif kind == "sbv":
            rows = macro.parse_sbv_central(await client.sbv_central())
        else:
            rows = macro.parse_world_bank(await client.world_bank(macro.WORLD_BANK[arg]), arg)
        return (
            len(rows) if ctx.dry_run else db.upsert_rows(engine, db.macro_series, rows, ["series_code", "d"])
        )

    items = [f"vcb:{i}" for i in range(len(vcb_days))] + ["sbv"] + [f"wb:{c}" for c in macro.WORLD_BANK]
    return await run_items(ctx, engine=engine, source="macro", items=items, handle=handle)
