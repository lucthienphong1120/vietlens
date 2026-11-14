from __future__ import annotations

import logging
from typing import Any
from zoneinfo import ZoneInfo

from .. import db
from ..providers.vci.translate import SOURCE, to_sectors, to_universe
from ..registry import JobContext, JobResult, job
from ..runner import run_once
from ..schedule import SYMBOLS, TZ
from ._vci import with_client

VN30_SIZE = (25, 35)
MAX_NO_ICB = 0.2
MAX_RETIRE = 0.05

log = logging.getLogger("hm_ingest")


@job("symbols", SYMBOLS, sources=("vci",))
async def symbols(ctx: JobContext, *, client: Any = None, engine: Any = None) -> JobResult:
    """Listed-stock universe (names, ICB L1–L3, display sector, VN30) + the ICB sector tree."""
    return await with_client(ctx, client, engine, _symbols)


async def _symbols(ctx: JobContext, client: Any, engine: Any) -> JobResult:
    async def load() -> int:
        sectors = to_sectors(await client.icb_codes())
        search, vn30 = await client.search_bar(), set(await client.group("VN30"))
        # an empty enrichment answer must not wipe ICB / VN30 for the whole universe (review S2)
        if not search:
            raise RuntimeError("search-bar returned no companies")
        if not VN30_SIZE[0] <= len(vn30) <= VN30_SIZE[1]:
            raise RuntimeError(f"VN30 group has {len(vn30)} symbols")
        rows = to_universe(await client.symbols(), search, vn30)
        no_icb = sum(1 for r in rows if not r["icb_l2"])
        if rows and no_icb / len(rows) > MAX_NO_ICB:
            raise RuntimeError(f"{no_icb}/{len(rows)} symbols without ICB in search-bar")
        present = {r["symbol"] for r in rows}
        retire: set[str] = set()
        if ctx.symbols:
            rows = [r for r in rows if r["symbol"] in ctx.symbols]
        elif not ctx.dry_run:
            # a stored listed name VCI no longer returns is retired; refuse a mass retire before any write
            stored = db.listed_symbols(engine)
            retire = set(stored) - present
            if len(retire) > MAX_RETIRE * len(stored):
                raise RuntimeError(
                    f"{len(retire)}/{len(stored)} listed symbols missing from VCI; not retiring"
                )
        if ctx.dry_run:
            return len(rows)
        db.upsert_rows(engine, db.sectors, sectors, ["code"])
        # status/listed_at/free_float/shares_out belong to other jobs; never reset them here
        n = db.upsert_rows(engine, db.symbols, rows, ["symbol"], skip={"status"})
        if not ctx.symbols:
            on = ctx.started_at.astimezone(ZoneInfo(TZ)).date()
            _, relisted = db.set_listing(engine, retire=sorted(retire), present=sorted(present), on=on)
            if retire or relisted:
                log.info("symbols: retired %s; relisted %d", ", ".join(sorted(retire)) or "none", relisted)
        return n

    return await run_once(ctx, engine=engine, source=SOURCE, fn=load)
