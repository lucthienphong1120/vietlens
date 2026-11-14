"""Minimal 5-field cron evaluator (minute hour dom month dow) and the scheduler loop.

Supports `*`, `*/n`, `a`, `a-b`, `a-b/n` and comma lists; dow 0 and 7 are Sunday. When both
dom and dow are restricted, either may match (classic cron). Times are evaluated in TZ.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable, Mapping
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from .registry import Job, JobContext
from .runner import record_crash
from .schedule import TZ

log = logging.getLogger("hm_ingest")
_RANGES = ((0, 59), (0, 23), (1, 31), (1, 12), (0, 7))


def _field(spec: str, lo: int, hi: int) -> set[int]:
    out: set[int] = set()
    for part in spec.split(","):
        rng, _, step = part.partition("/")
        if rng == "*":
            a, b = lo, hi
        elif "-" in rng:
            a, b = (int(x) for x in rng.split("-"))
        else:
            a = b = int(rng)
        n = int(step) if step else 1
        if not (lo <= a <= b <= hi) or n < 1:
            raise ValueError(f"cron field {spec!r} out of range {lo}-{hi}")
        out.update(range(a, b + 1, n))
    return out


def matches(expr: str, when: datetime) -> bool:
    fields = expr.split()
    if len(fields) != 5:
        raise ValueError(f"cron needs 5 fields: {expr!r}")
    minute, hour, dom, month, dow = (_field(f, *r) for f, r in zip(fields, _RANGES, strict=True))
    if 7 in dow:
        dow.add(0)
    wd = (when.weekday() + 1) % 7  # Monday=1 … Sunday=0
    day_ok = (
        (when.day in dom or wd in dow)
        if fields[2] != "*" and fields[4] != "*"
        else (when.day in dom and wd in dow)
    )
    return when.minute in minute and when.hour in hour and when.month in month and day_ok


def due(jobs: Mapping[str, Job], now: datetime, is_trading_day: Callable[[date], bool]) -> list[str]:
    out = []
    for name, job in jobs.items():
        s = job.schedule
        if not matches(s.cron, now):
            continue
        # 02:00 jobs load the previous session: run after a trading day, whatever today is
        day = now.date() - timedelta(days=1) if s.previous_session else now.date()
        if s.trading_days_only and not is_trading_day(day):
            continue
        out.append(name)
    return out


async def _run(name: str, job: Job, now: datetime) -> str:
    try:
        res = await job.handler(JobContext(job=name, started_at=now))
        out = f"{'failed' if res.failed else 'ok'}: {res.rows} rows"
    except Exception as e:  # a broken source must not stop the scheduler
        log.exception("job %s crashed", name)
        record_crash(name, e)
        out = f"crashed: {e!r}"
    log.info("%s %s", name, out)
    return out


async def tick(
    jobs: Mapping[str, Job], now: datetime, is_trading_day: Callable[[date], bool]
) -> dict[str, str]:
    """Run every job due at `now`, sequentially. Returns job → outcome."""
    return {name: await _run(name, jobs[name], now) for name in due(jobs, now, is_trading_day)}


async def loop(
    jobs: Mapping[str, Job], is_trading_day: Callable[[date], bool]
) -> None:  # pragma: no cover - wall-clock loop, exercised by `hm-ingest schedule`
    """Every minute: start due jobs as tasks. Jobs sharing a primary source run one at a time
    (politeness), a job never overlaps itself, and minutes missed while busy are caught up."""
    tz = ZoneInfo(TZ)
    locks: dict[str, asyncio.Lock] = {}
    running: set[str] = set()
    tasks: set[asyncio.Task] = set()

    async def guarded(name: str, at: datetime) -> None:
        job = jobs[name]
        try:
            async with locks.setdefault(job.sources[0], asyncio.Lock()):
                await _run(name, job, at)
        finally:
            running.discard(name)

    last = datetime.now(tz).replace(second=0, microsecond=0) - timedelta(minutes=1)
    while True:
        t = datetime.now(tz).replace(second=0, microsecond=0)
        while last < t:
            last += timedelta(minutes=1)
            try:
                names = due(jobs, last, is_trading_day)
            except Exception:  # e.g. Postgres restarting: skip this minute, keep the scheduler alive
                log.exception("scheduler: cannot evaluate jobs for %s", last)
                continue
            for name in names:
                if name not in running:
                    running.add(name)
                    task = asyncio.create_task(guarded(name, last))
                    tasks.add(task)
                    task.add_done_callback(tasks.discard)
        await asyncio.sleep(max(1.0, (t + timedelta(minutes=1) - datetime.now(tz)).total_seconds()))
