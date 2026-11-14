"""Shared plumbing for VCI-backed jobs: client/engine injection and the default universe."""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from datetime import date, datetime
from typing import Any
from zoneinfo import ZoneInfo

from .. import db
from ..providers.vci.client import VciClient
from ..registry import JobContext, JobResult
from ..runner import env_engine
from ..schedule import TZ


def today_ict(ctx: JobContext) -> date:
    return ctx.started_at.astimezone(ZoneInfo(TZ)).date()


def universe(ctx: JobContext, engine: Any) -> list[str]:
    """--symbols, else every listed symbol in mkt.symbols (needs the DB, even in a dry run)."""
    if ctx.symbols:
        return list(ctx.symbols)
    if ctx.dry_run:
        raise ValueError(f"{ctx.job}: a dry run without --symbols has no universe; pass --symbols HPG,FPT")
    return db.listed_symbols(engine)


async def with_client(
    ctx: JobContext,
    client: Any,
    engine: Any,
    body: Callable[[JobContext, Any, Any], Awaitable[JobResult]],
) -> JobResult:
    if engine is None and not ctx.dry_run:
        engine = env_engine()
    if client is None:
        async with VciClient() as c:
            return await body(ctx, c, engine)
    return await body(ctx, client, engine)


def utc_epoch(dt: datetime) -> int:
    return int(dt.timestamp())
