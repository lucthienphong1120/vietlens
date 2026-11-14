"""Shared job runner: one ingestion_runs row per run, per-item isolation, empty output = failure.

Status: `ok` (every item produced rows), `partial` (universe run where some items legitimately
had nothing, e.g. a new listing without statements), `failed` (no input, zero rows, an item
raised, or an explicitly requested symbol returned nothing — instinct no-zero-output-success-in-jobs).
"""

from __future__ import annotations

import asyncio
import logging
import os
from collections.abc import Awaitable, Callable, Sequence
from typing import Any

from . import db
from .registry import JobContext, JobResult

log = logging.getLogger("hm_ingest")
MAX_EMPTY_SHARE = 0.2  # a universe run with more empty items than this is a failure, not "partial"
MIN_ITEMS_FOR_SHARE = 10


def concurrency() -> int:
    try:
        return max(1, int(os.environ.get("HM_INGEST_CONCURRENCY", "1")))
    except ValueError:
        return 1


def env_engine() -> Any:
    if not os.environ.get("INGEST_DATABASE_URL"):
        raise RuntimeError("INGEST_DATABASE_URL is not set (ingest uses its own role, never DATABASE_URL)")
    return db.engine_from_env("INGEST_DATABASE_URL")


async def run_items(
    ctx: JobContext,
    *,
    engine: Any,
    source: str,
    items: Sequence[str],
    handle: Callable[[str], Awaitable[int]],
    allow_empty: bool = False,  # sparse data (events in a window): empty items are normal
) -> JobResult:
    run_id = None if ctx.dry_run else db.start_run(engine, job=ctx.job, source=source)
    rows, empty = 0, []
    failures: dict[str, str] = {}

    async def attempt(item: str) -> None:
        nonlocal rows
        try:
            n = await handle(item)
        except Exception as e:  # one bad item must not stop the universe
            log.warning("%s %s: %r", ctx.job, item, e)
            failures[item] = f"{item}: {type(e).__name__}: {e}"[:300]
            return
        failures.pop(item, None)
        rows += n
        if not n:
            empty.append(item)

    try:
        # HM_INGEST_CONCURRENCY items in flight (default 1 = sequential); the provider clients'
        # per-host rate limiters still cap the request rate.
        sem = asyncio.Semaphore(concurrency())
        done = 0

        async def one(item: str) -> None:
            nonlocal done
            async with sem:
                await attempt(item)
            done += 1
            if done % 100 == 0:
                log.info("%s: %d/%d items, %d rows", ctx.job, done, len(items), rows)

        await asyncio.gather(*(one(item) for item in items))
        # Sources fail in bursts (502, read timeout): give the failed items one more pass at the
        # end, when the burst has usually passed, instead of leaving holes until the next run.
        retry = list(failures)
        if retry and len(retry) < len(items):
            log.info("%s: retrying %d failed item(s)", ctx.job, len(retry))
            for item in retry:
                await attempt(item)
        errors = list(failures.values())
    except BaseException as e:  # cancelled / interrupted: close the run row before re-raising
        if run_id is not None:
            db.finish_run(engine, run_id, rows=rows, error=f"interrupted: {e!r}", status="failed")
        raise
    return _finish(ctx, engine, run_id, list(items), rows, errors, empty, allow_empty)


def _finish(
    ctx: JobContext,
    engine: Any,
    run_id: int | None,
    items: list[str],
    rows: int,
    errors: list[str],
    empty: list[str],
    allow_empty: bool = False,
) -> JobResult:
    n_items = len(items)
    notes = list(errors)
    failed = bool(errors)
    if not n_items:
        notes.append("no input items")
        failed = True
    elif rows == 0:
        notes.append(f"0 rows from {n_items} item(s)")
        failed = True
    if empty and ctx.symbols:  # the caller asked for these by name
        notes += [f"{s}: no rows" for s in empty]
        failed = True
    elif empty and not failed:
        # "kind:arg" items (macro: vcb:0, wb:cpi …): one source returning nothing at all is a failure
        empty_set = set(empty)
        kinds = {i.partition(":")[0] for i in items if ":" in i}
        dead = sorted(k for k in kinds if all(i in empty_set for i in items if i.startswith(k + ":")))
        too_sparse = n_items >= MIN_ITEMS_FOR_SHARE and len(empty) / n_items > MAX_EMPTY_SHARE
        if not allow_empty and (dead or too_sparse):
            failed = True
            what = f"every {'/'.join(dead)} item" if dead else f"{len(empty)}/{n_items} items"
            notes.append(f"{what} returned no rows")
        head = ", ".join(empty[:20]) + (" …" if len(empty) > 20 else "")
        notes.append(f"{len(empty)} item(s) without rows: {head}")
    status = "failed" if failed else ("partial" if empty else "ok")
    if run_id is not None:
        db.finish_run(engine, run_id, rows=rows, error="; ".join(notes) or None, status=status)
    return JobResult(rows=rows, notes=notes, failed=failed)


async def run_once(
    ctx: JobContext, *, engine: Any, source: str, fn: Callable[[], Awaitable[int]], label: str = "all"
) -> JobResult:
    """A job that is one unit of work (e.g. one feed set) still gets the same bookkeeping."""

    async def handle(_: str) -> int:
        return await fn()

    return await run_items(ctx, engine=engine, source=source, items=[label], handle=handle)


def record_crash(job: str, error: BaseException) -> None:
    """A job that dies before run_items (no engine, bad credentials …) still leaves a failed run row."""
    try:
        engine = env_engine()
        run_id = db.start_run(engine, job=job, source="-")
        db.finish_run(engine, run_id, rows=0, error=f"crashed: {error!r}"[:4000], status="failed")
    except Exception:  # the DB itself is the problem: the log is all we have
        log.exception("could not record crash of %s", job)
