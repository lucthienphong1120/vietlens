"""`hm-ingest list` / `run <job|all|daily> [--symbols] [--full] [--dry-run]` / `schedule`."""

from __future__ import annotations

import argparse
import asyncio
import logging
from collections.abc import Callable
from datetime import UTC, date, datetime

from .registry import GROUPS, JobContext, load_jobs
from .runner import record_crash
from .schedule import TZ


def _is_trading_day_from_db() -> Callable[[date], bool]:
    """Trading-day check backed by mkt.trading_calendar; weekdays when the calendar has no row."""
    import sqlalchemy as sa

    from . import db
    from .runner import env_engine

    engine = env_engine()

    def check(d: date) -> bool:
        with engine.connect() as conn:
            row = conn.execute(
                sa.select(db.trading_calendar.c.is_trading).where(db.trading_calendar.c.d == d)
            ).scalar_one_or_none()
        return d.weekday() < 5 if row is None else bool(row)

    return check


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="hm-ingest")
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("list", help="list registered jobs")
    sub.add_parser("schedule", help="run the scheduler loop (docs/04 §2 cadence)")
    run = sub.add_parser("run", help="run one job (or a group: all, daily) now")
    run.add_argument("job")
    run.add_argument("--dry-run", action="store_true")
    run.add_argument("--full", action="store_true", help="ignore incremental state, refetch history")
    run.add_argument("--symbols", default="", help="comma-separated symbols, e.g. HPG,FPT")
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

    jobs = load_jobs()
    if args.cmd == "list":
        for j in jobs.values():
            print(f"{j.name:18} {j.schedule.cron:16} ({TZ}) sources={','.join(j.sources)}  {j.description}")
        for g, members in GROUPS.items():
            print(f"[{g}] {' → '.join(members)}")
        return 0
    if args.cmd == "schedule":
        from .cron import loop

        asyncio.run(loop(jobs, _is_trading_day_from_db()))
        return 0

    names = GROUPS.get(args.job, (args.job,))
    unknown = [n for n in names if n not in jobs]
    if unknown:
        parser.error(f"unknown job {unknown[0]!r}; known: {', '.join(jobs)}, groups: {', '.join(GROUPS)}")
    symbols = tuple(x.strip().upper() for x in args.symbols.split(",") if x.strip())
    code = 0
    for name in names:
        ctx = JobContext(
            job=name, started_at=datetime.now(UTC), dry_run=args.dry_run, symbols=symbols, full=args.full
        )
        try:
            result = asyncio.run(jobs[name].handler(ctx))
        except Exception as e:  # keep going through a group; a crash before run_items gets its own row
            if not args.dry_run:
                record_crash(name, e)
            print(f"{name}: crashed: {e!r}")
            code = 1
            continue
        print(f"{name}: {result.rows} rows{' (FAILED)' if result.failed else ''}")
        for note in result.notes[:50]:
            print(f"  {note}")
        if result.failed:
            code = 1
    return code


if __name__ == "__main__":
    raise SystemExit(main())
