from __future__ import annotations

from datetime import date, timedelta
from typing import Any

from .. import db
from ..providers.vci.client import SECTIONS
from ..providers.vci.translate import SOURCE, to_ratios, to_statements
from ..registry import JobContext, JobResult, job
from ..runner import run_items
from ..schedule import FINANCIALS
from ._vci import today_ict, universe, with_client

REPORT_LAG_DAYS = 20  # nothing for a quarter is published within ~20 days of its end


def expected_period(today: date) -> str:
    """Latest quarter whose statements can already be out, e.g. 08/11/2026 -> 2026Q3."""
    d = today - timedelta(days=REPORT_LAG_DAYS)
    q = (d.month - 1) // 3  # quarters fully ended before d
    return f"{d.year - 1}Q4" if q == 0 else f"{d.year}Q{q}"


@job("financials", FINANCIALS, sources=("vci",))
async def financials(ctx: JobContext, *, client: Any = None, engine: Any = None) -> JobResult:
    """Statements (BS/IS/CF, long format, PIT publicDate) + quarterly TTM ratios. Daily runs only fetch
    symbols that do not have the latest expected quarter yet; --symbols/--full fetch everything."""
    return await with_client(ctx, client, engine, _financials)


async def _financials(ctx: JobContext, client: Any, engine: Any) -> JobResult:
    items = universe(ctx, engine)
    if not (ctx.symbols or ctx.full or ctx.dry_run):
        have, want = db.latest_periods(engine), expected_period(today_ict(ctx))
        items = [s for s in items if have.get(s, "") < want]

    async def handle(sym: str) -> int:
        payloads = {sec: await client.statement(sym, sec) for sec in SECTIONS}
        rows = [r for sec, p in payloads.items() for r in to_statements(sym, sec, p or {})]
        ratios = to_ratios(sym, await client.ratios(sym), payloads["INCOME_STATEMENT"] or {})
        if ctx.dry_run:
            return len(rows) + len(ratios)
        n = db.upsert_rows(
            engine, db.financial_statements, rows, ["symbol", "period", "statement", "item_code"]
        )
        return n + db.upsert_rows(engine, db.ratios_quarterly, ratios, ["symbol", "period"])

    return await run_items(ctx, engine=engine, source=SOURCE, items=items, handle=handle)
