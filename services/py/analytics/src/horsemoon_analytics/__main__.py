"""CLI: `hm-analytics run daily [--date D] [--symbols A,B] [--days N]`,
`hm-analytics backfill [--days N] [--date D]`, `hm-analytics watch` (run daily after each ingest load),
`hm-analytics backtest --rule R [--from D] [--to D] [--max-hold N] [--limit-days N] [--include-illiquid]`
(read-only text report),
`hm-analytics verdicts fill [--force]` (score the next old sessions, nightly) and
`hm-analytics verdicts publish` (store the public track record of the verdicts, weekly),
`hm-analytics factors validate [--start D] [--end D]` (validate the seed library, store metrics),
`hm-analytics factors maintain` (re-validate due active factors, retire the ones that now fail),
`hm-analytics factors screen [--date D] [--horizon {5,10,20}]` (store market info and the ensemble),
`hm-analytics factors backtest [--start D] [--end D] [--nav VND] [--dry-run] [--holdout]` (walk-forward
backtest: 2 rows, 4 with --holdout, which is run once after the method is frozen and not with --dry-run),
`hm-analytics factors cycle [--date D]` (miner, screener and paper trader for one session, under a lock;
`watch` runs it too), `hm-analytics worker [--once]` (run queued custom backtests from app.jobs) and
`hm-analytics jobs enqueue --owner ID [--params JSON]`,
`hm-analytics llm status|propose|diagnose|suggest|stability|similarity` (off unless HM_LLM_ENABLED=1).

Needs ANALYTICS_DATABASE_URL. Exits 1 when any output table got zero rows (the run is booked as
failed in mkt.ingestion_runs with the reason).
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
from datetime import date

import psycopg

from . import backtest_runner, factor_cycle, factors_runner, jobs, pf_runner, verdict_perf
from .backtest import MAX_HOLD
from .db import run_daily, url_from_env, watch

BACKFILL_DAYS = 260  # ~1 year of score history
FACTORS_START = date(2017, 1, 1)


def _positive_nav(text: str) -> float:
    try:
        value = float(text)
    except ValueError:
        raise argparse.ArgumentTypeError(f"not a number: {text!r}") from None
    if not math.isfinite(value) or value <= 0:
        raise argparse.ArgumentTypeError(f"must be a finite number above 0, got {text!r}")
    return value


def _json_object(text: str) -> dict:
    try:
        value = json.loads(text)
    except ValueError as e:
        raise argparse.ArgumentTypeError(f"not JSON: {e}") from None
    if not isinstance(value, dict):
        raise argparse.ArgumentTypeError("must be a JSON object")
    return value


def _llm_ledger() -> None:
    """Today's tokens used / budget per role and the 60-day coherence, else `db: unreachable (<type>)`
    or `ledger: <type>` (never the message text)."""
    from . import llm_checks, llm_client

    try:
        if not os.environ.get("ANALYTICS_DATABASE_URL"):
            raise OSError("no database url")
        with psycopg.connect(url_from_env()) as conn:
            lines = [
                f"{role}: {llm_client.used_today(conn, role)} / {r.budget} tokens today"
                for role, r in llm_client.ROLES.items()
            ]
            rate, n = llm_checks.coherence_rate(conn)
    except (psycopg.OperationalError, OSError) as e:  # status must work without a database
        print(f"db: unreachable ({type(e).__name__})")  # the type only: the text may carry host or user
        return
    except Exception as e:  # noqa: BLE001 - e.g. migration 0017 missing or no grant
        print(f"ledger: {type(e).__name__}")
        return
    print("\n".join(lines))
    print(f"coherence (60 days): {'n/a' if n == 0 else f'{rate:.2f}'} over {n} diagnoses")


def _llm(args) -> int:
    from . import llm_client

    if args.llm_cmd == "status":
        key = "set" if os.environ.get("ANTHROPIC_API_KEY", "").strip() else "not set"
        print(f"llm: {'on' if llm_client.enabled() else 'off'}; model: {llm_client.MODEL}; key: {key}")
        _llm_ledger()
        return 0
    if not llm_client.enabled():
        print("llm: off (set HM_LLM_ENABLED=1 and ANTHROPIC_API_KEY to enable)", file=sys.stderr)
        return 1
    from . import db, llm_checks, llm_miner, llm_screener, llm_trader

    try:
        client = llm_client.make_client()
        with psycopg.connect(url_from_env()) as conn:
            day = getattr(args, "date", None) or db.latest_session(conn)
            if args.llm_cmd == "propose":
                out = llm_miner.propose(conn, client, day, print)
            elif args.llm_cmd == "diagnose":
                out = llm_screener.diagnose(conn, client, day)
            elif args.llm_cmd == "suggest":
                out = llm_trader.suggest(conn, client, day)
            elif args.llm_cmd == "stability":
                out = llm_checks.stability(conn, client, args.what, args.n, day)
            else:
                names = [n.strip() for n in args.names.split(",") if n.strip()]
                out = llm_screener.similarity(conn, client, names)
    except Exception as e:  # noqa: BLE001 - report the reason, exit 1
        safe = isinstance(e, (ValueError, pf_runner._Fail, llm_client.BudgetExceeded))
        print(f"llm {args.llm_cmd}: {type(e).__name__}{f': {e}' if safe else ''}", file=sys.stderr)
        return 1
    print(json.dumps(out, indent=2, default=str))
    return 0 if out.get("status", "ok") == "ok" else 1


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="hm-analytics")
    sub = parser.add_subparsers(dest="cmd", required=True)
    run = sub.add_parser("run", help="run a job now")
    run.add_argument("job", choices=["daily"])
    run.add_argument("--date", type=date.fromisoformat, help="session date (default: latest bar)")
    run.add_argument("--symbols", default="", help="comma-separated symbols to score, e.g. HPG,FPT")
    run.add_argument("--days", type=int, default=1, help="sessions to (re)compute, ending at --date")
    back = sub.add_parser("backfill", help="recompute the last N sessions (score and sector history)")
    back.add_argument("--days", type=int, default=BACKFILL_DAYS)
    back.add_argument("--date", type=date.fromisoformat)
    sub.add_parser("watch", help="run daily whenever ingest has loaded new bars or flows")
    bt = sub.add_parser("backtest", help="backtest a score rule on stored data (read-only)")
    bt.add_argument("--rule", required=True, help=backtest_runner.FORMS)
    bt.add_argument("--from", dest="start", type=date.fromisoformat, help="first signal date")
    bt.add_argument("--to", dest="end", type=date.fromisoformat, help="last signal date")
    bt.add_argument("--max-hold", type=int, default=MAX_HOLD, help="sessions before the time stop")
    bt.add_argument(
        "--limit-days",
        type=int,
        default=backtest_runner.LIMIT_DAYS,
        help="sessions a pullback limit order stays open",
    )
    bt.add_argument("--include-illiquid", action="store_true", help='keep rows flagged "illiquid"')
    fac = sub.add_parser("factors", help="factor library (docs/10 §15)").add_subparsers(
        dest="factors_cmd", required=True
    )
    val = fac.add_parser("validate", help="validate the seed library and store metrics")
    val.add_argument("--start", type=date.fromisoformat, default=FACTORS_START, help="first session")
    val.add_argument("--end", type=date.fromisoformat, help="last session (default: latest)")
    fac.add_parser("maintain", help="re-validate due active factors and retire the failing ones")
    scr = fac.add_parser("screen", help="store market information and the factor ensemble at a session")
    scr.add_argument("--date", type=date.fromisoformat, help="session (default: latest)")
    scr.add_argument("--horizon", type=int, choices=[5, 10, 20], help="one horizon only (default: all)")
    cyc = fac.add_parser("cycle", help="miner, screener and paper trader for one session (locked)")
    cyc.add_argument("--date", type=date.fromisoformat, help="session (default: latest)")
    pbt = fac.add_parser("backtest", help="walk-forward backtest of the factor portfolio")
    pbt.add_argument("--start", type=date.fromisoformat, default=FACTORS_START, help="first session")
    pbt.add_argument("--end", type=date.fromisoformat, help="last session (default: latest)")
    pbt.add_argument("--nav", type=_positive_nav, help="starting NAV in VND (default: 10e9)")
    pbt.add_argument("--dry-run", action="store_true", help="read-only: print the report, write nothing")
    pbt.add_argument(
        "--holdout", action="store_true", help="run the 2-year hold-out: once, after the method is frozen"
    )
    pbt.add_argument("--repeat-holdout", action="store_true", help="a second look at the hold-out; recorded")
    ver = sub.add_parser("verdicts", help="public track record of the verdicts").add_subparsers(
        dest="verdicts_cmd", required=True
    )
    vfill = ver.add_parser("fill", help="score the next 30 missing old sessions (nightly)")
    vfill.add_argument("--force", action="store_true", help="try again after repeated failures")
    ver.add_parser("publish", help="backtest each verdict and store the result (weekly)")
    wrk = sub.add_parser("worker", help="run queued custom backtests from app.jobs")
    wrk.add_argument("--once", action="store_true", help="handle at most one job, then exit")
    enq = sub.add_parser("jobs", help="job queue").add_subparsers(dest="jobs_cmd", required=True)
    enq = enq.add_parser("enqueue", help="queue a custom backtest for a user")
    enq.add_argument("--owner", required=True, help="app.users id")
    enq.add_argument("--params", type=_json_object, default={}, help="JSON object of whitelisted params")
    llm = sub.add_parser("llm", help="LLM layer (off unless HM_LLM_ENABLED=1)").add_subparsers(
        dest="llm_cmd", required=True
    )
    llm.add_parser("status", help="on or off, model, whether a key is set")
    for name in ("propose", "diagnose", "suggest"):
        llm.add_parser(name, help=f"{name} for a session").add_argument(
            "--date", type=date.fromisoformat, help="session (default: latest)"
        )
    stab = llm.add_parser("stability", help="repeat diagnose or propose without the cache and compare")
    stab.add_argument("--what", required=True, choices=["diagnose", "propose"])
    stab.add_argument("--n", type=int, required=True, help="repeats (2..10)")
    stab.add_argument("--date", type=date.fromisoformat, help="session (default: latest)")
    sim = llm.add_parser("similarity", help="semantic similarity of factors versus NTED")
    sim.add_argument("--names", required=True, help="comma-separated factor names")
    args = parser.parse_args(argv)

    if args.cmd == "llm":
        return _llm(args)

    if args.cmd == "backtest":
        try:
            rule = backtest_runner.parse_rule(args.rule)
        except ValueError as e:
            parser.error(str(e))
        with psycopg.connect(url_from_env()) as conn:
            conn.read_only = True
            data = backtest_runner.load(conn, start=args.start, end=args.end)
        if not data.rows:
            print("no score rows found for this model version and date range")
            return 1
        dates = [r.d for r in data.rows]
        result = backtest_runner.run_rule(data, rule, args.max_hold, args.include_illiquid, args.limit_days)
        print(backtest_runner.report(result, args.rule, min(dates).astype(date), max(dates).astype(date)))
        return 0

    url = url_from_env()
    if args.cmd == "verdicts":
        if args.verdicts_cmd == "fill":
            return verdict_perf.fill(url, force=args.force)
        return verdict_perf.publish(url)
    if args.cmd == "worker":
        if not args.once:
            jobs.worker(url)  # loops until killed
        jobs.work_once(url, print)
        return 0
    if args.cmd == "jobs":
        with psycopg.connect(url) as conn:
            try:
                job_id = jobs.enqueue(conn, args.owner, "custom_backtest", args.params)
            except ValueError as e:
                print(f"jobs enqueue: {e}", file=sys.stderr)
                return 1
            conn.commit()
        print(job_id)
        return 0
    if args.cmd == "factors":
        if args.factors_cmd == "cycle":
            return factor_cycle.run_cycle(url, day=args.date)
        if args.factors_cmd == "validate":
            if args.end is not None and args.start > args.end:
                parser.error(f"--start {args.start} is after --end {args.end}")
            return factors_runner.run_validate(url, start=args.start, end=args.end)
        if args.factors_cmd == "screen":
            return pf_runner.run_screen(url, day=args.date, horizon=args.horizon)
        if args.factors_cmd == "backtest":
            if args.end is not None and args.start > args.end:
                parser.error(f"--start {args.start} is after --end {args.end}")
            if args.dry_run and args.holdout:
                parser.error("--dry-run cannot be combined with --holdout (an unstored look is still a look)")
            return pf_runner.run_backtest(
                url,
                start=args.start,
                end=args.end,
                nav=args.nav,
                dry_run=args.dry_run,
                holdout=args.holdout,
                allow_repeat_holdout=args.repeat_holdout,
            )
        return factors_runner.run_maintain(url)
    if args.cmd == "watch":
        return watch(url)
    if args.cmd == "backfill":
        return run_daily(url, end=args.date, days=args.days, job="analytics_backfill")
    symbols = tuple(s.strip().upper() for s in args.symbols.split(",") if s.strip()) or None
    return run_daily(url, end=args.date, days=args.days, symbols=symbols)


if __name__ == "__main__":
    raise SystemExit(main())
