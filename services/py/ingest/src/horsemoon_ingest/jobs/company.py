from __future__ import annotations

from typing import Any

from .. import db
from ..providers.vci.translate import SOURCE, to_profile, to_share_facts, to_shareholders
from ..registry import JobContext, JobResult, job
from ..runner import run_items
from ..schedule import COMPANY
from ._vci import universe, with_client


@job("company", COMPANY, sources=("vci",))
async def company(ctx: JobContext, *, client: Any = None, engine: Any = None) -> JobResult:
    """Company profile, shares outstanding / free float / listing date, and major shareholders."""
    return await with_client(ctx, client, engine, _company)


async def _company(ctx: JobContext, client: Any, engine: Any) -> JobResult:
    async def handle(sym: str) -> int:
        info = await client.company(sym) or {}
        prev = {} if ctx.dry_run else db.holder_pcts(engine, sym)
        holders = to_shareholders(sym, await client.shareholders(sym), prev)
        profile = to_profile(sym, info)
        facts = {"symbol": sym, **to_share_facts(info)}
        if ctx.dry_run:
            return len(holders) + bool(profile["overview"])
        n = db.upsert_rows(engine, db.company_profile, [profile], ["symbol"]) if profile["overview"] else 0
        db.update_symbol_facts(engine, [facts])
        return n + db.replace_shareholders(engine, sym, holders)

    return await run_items(ctx, engine=engine, source=SOURCE, items=universe(ctx, engine), handle=handle)
