"""Public track record of the verdicts early / entry / pullback (docs/10 §11, VL-VERDICT-PERF).

`fill` scores one window of old sessions per call, oldest first, so a small server builds up the
history over many nights. `publish` backtests each verdict on the stored scores and appends one row
per verdict to mkt.verdict_performance; the Gateway reads the newest set.

- Sessions count from TARGET_START, and only after WARMUP VNINDEX sessions (MA200, 52-week high).
  The newest RECENT sessions belong to the daily job and are never filled here.
- Oldest first, because a verdict depends on the one of the session before (hysteresis).
- A fill run is ok when the oldest missing session moved forward. MAX_FAILS runs in a row that did not,
  or STALL_DAYS without an ok run, end the wait: `publish` then reports the sessions there are.
- Statistics only use the unbroken block of scored sessions that ends at the newest one: a gap would
  turn "no score" into a false change of verdict.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from pathlib import Path

import numpy as np
import psycopg

from . import MODEL_VERSION, backtest_runner, db
from .backtest import GATE_MIN_SIGNALS, _add_years
from .pipeline import INDEX_CODE

VERDICTS = ("early", "entry", "pullback")
TARGET_START = date(2023, 1, 1)
WARMUP = 252
RECENT = 10
CHUNK = 30  # sessions scored per fill run
MAX_FAILS = 3
STALL_DAYS = 14
MIN_YEARS = 2
MIN_AVAILABLE_MB = 600  # RAM that must be free before a fill run
MIN_TOTAL_MB = 1600  # RAM + swap; a run peaks at about 1.2 GB
FILL_JOB = "verdict_fill"
PUBLISH_JOB = "verdict_performance"


@dataclass(frozen=True)
class History:
    first_missing: date | None  # oldest session still to score; None = complete
    filled_to: date | None  # last session of the scored block before it
    block_start: date | None  # start of the unbroken block that ends at the newest scored session


def history(sessions: list[date], scored: set[date]) -> History:
    """`sessions` = every session to cover, ascending, up to the newest scored one."""
    old = sessions[: max(len(sessions) - RECENT, 0)]
    missing = next((i for i, d in enumerate(old) if d not in scored), None)
    start = None
    for d in reversed(sessions):
        if d not in scored:
            break
        start = d
    if missing is None:
        return History(None, old[-1] if old else None, start)
    return History(old[missing], old[missing - 1] if missing else None, start)


def window(sessions: list[date], first_missing: date, chunk: int = CHUNK) -> tuple[date, int]:
    """(end, days) of the fill run that starts at `first_missing`; stays out of the RECENT sessions."""
    i = sessions.index(first_missing)
    j = min(i + chunk, len(sessions) - RECENT)
    return sessions[j - 1], j - i


def gave_up(statuses: list[str]) -> bool:
    """`statuses` newest first. A killed run stays 'running' and counts as a failure."""
    return len(statuses) >= MAX_FAILS and all(s != "ok" for s in statuses[:MAX_FAILS])


def state(
    first_missing: date | None, statuses: list[str], waiting_since: datetime | None, now: datetime
) -> str:
    """complete | filling | stalled; `waiting_since` = last ok fill, else the first publish run."""
    if first_missing is None:
        return "complete"
    idle = waiting_since is not None and now - waiting_since > timedelta(days=STALL_DAYS)
    return "stalled" if idle or gave_up(statuses) else "filling"


def enough(trades: int, first: date, last: date) -> bool:
    return trades >= GATE_MIN_SIGNALS and _add_years(first, MIN_YEARS) <= last


def memory_ok(meminfo: str) -> bool:
    kb = {k: int(v.split()[0]) for k, v in (x.split(":", 1) for x in meminfo.splitlines() if ":" in x)}
    free, swap = kb.get("MemAvailable", 0) // 1024, kb.get("SwapFree", 0) // 1024
    return free >= MIN_AVAILABLE_MB and free + swap >= MIN_TOTAL_MB


# --- database -----------------------------------------------------------------------------------
def load_history(conn: psycopg.Connection) -> tuple[list[date], History]:
    rows = conn.execute(
        "SELECT b.d, EXISTS (SELECT 1 FROM mkt.scores_daily s WHERE s.d = b.d AND s.model_version = %s)"
        " FROM (SELECT d, row_number() OVER (ORDER BY d) AS n FROM mkt.ohlcv_daily"
        "       WHERE symbol = %s AND d >= %s) b WHERE b.n > %s AND b.d >= %s ORDER BY b.d",
        (MODEL_VERSION, INDEX_CODE, db.HISTORY_START, WARMUP, TARGET_START),
    ).fetchall()
    while rows and not rows[-1][1]:  # bars newer than the newest score: the daily job has not run yet
        rows.pop()
    sessions = [r[0] for r in rows]
    return sessions, history(sessions, {r[0] for r in rows if r[1]})


def _fill_runs(conn: psycopg.Connection) -> list[str]:
    return [
        r[0]
        for r in conn.execute(
            "SELECT status FROM mkt.ingestion_runs WHERE job = %s ORDER BY id DESC LIMIT %s",
            (FILL_JOB, MAX_FAILS),
        )
    ]


def fill(url: str, *, force: bool = False, log: Callable = print, meminfo: str | None = None) -> int:
    """Score the next CHUNK missing sessions. 0: progress or nothing to do; 1: failed or given up."""
    with psycopg.connect(url) as conn:
        sessions, h = load_history(conn)
        if h.first_missing is None:
            log("verdicts fill: history complete, nothing to do")
            return 0
        if gave_up(_fill_runs(conn)) and not force:
            log(f"verdicts fill: gave up after {MAX_FAILS} failed runs; use --force to try again")
            return 1
        if meminfo is None and (p := Path("/proc/meminfo")).exists():
            meminfo = p.read_text()
        if meminfo is not None and not memory_ok(meminfo):
            log("verdicts fill: not enough free memory, skipped")
            return 0
        rid = db._start_run(conn, FILL_JOB)
    end, days = window(sessions, h.first_missing)
    error = None
    try:
        db.run_daily(url, end=end, days=days, job="analytics_backfill", log=log)
    except Exception as e:  # noqa: BLE001 - booked below
        error = f"{type(e).__name__}: {e}"[:2000]
    with psycopg.connect(url) as conn:
        after = load_history(conn)[1].first_missing
        if error is None and after is not None and after <= h.first_missing:
            error = f"no progress: {h.first_missing} still has no scores"
        db._finish_run(conn, rid, 0 if error else days, error)
    log(f"verdicts fill: {h.first_missing}..{end} {error or 'ok'}; next {after or 'none, complete'}")
    return 1 if error else 0


def publish(url: str, *, log: Callable = print) -> int:
    """Append the current track record. A failure leaves the previous set in place."""
    with psycopg.connect(url) as conn:
        rid = db._start_run(conn, PUBLISH_JOB)
        try:
            rows = _publish(conn, log)
            conn.commit()
            db._finish_run(conn, rid, rows, None)
        except BaseException as e:
            db._book_failure(url, conn, rid, f"{type(e).__name__}: {e}"[:2000])
            raise
    return 0


def _publish(conn: psycopg.Connection, log: Callable) -> int:
    sessions, h = load_history(conn)
    if not sessions or h.block_start is None:
        log("verdicts publish: no scores yet")
        return 0
    now, ok_at, first_try, had_full = conn.execute(
        "SELECT now(), (SELECT max(finished_at) FROM mkt.ingestion_runs WHERE job = %s AND status = 'ok'),"
        " (SELECT min(started_at) FROM mkt.ingestion_runs WHERE job = %s),"
        " EXISTS (SELECT 1 FROM mkt.verdict_performance WHERE history = 'complete' AND model_version = %s)",
        (FILL_JOB, PUBLISH_JOB, MODEL_VERSION),
    ).fetchone()
    st = state(h.first_missing, _fill_runs(conn), ok_at or first_try, now)
    if st == "complete" and h.block_start != sessions[0]:
        st = "filling"  # a hole in the RECENT sessions: the daily job or a later fill run closes it
    if st == "filling" and had_full:  # a hole from an outage: keep the last full result until it is filled
        log("verdicts publish: a gap is being filled, the previous result stays")
        return 0
    first, last = h.block_start, sessions[-1]
    span = (np.datetime64(first, "D"), np.datetime64(last, "D"))
    for v in VERDICTS:  # one verdict at a time keeps memory low
        data = backtest_runner.load(conn, start=first, end=last, verdict=v)
        res = backtest_runner.run_rule(
            backtest_runner.Data(data.rows, data.bars, data.exchanges, data.regimes, data.calendar, span),
            backtest_runner.Rule("verdict", v),
        )
        s = res["summary"]
        conn.execute(
            "INSERT INTO mkt.verdict_performance (computed_at, verdict, model_version, history, target_from,"
            " filled_to, scores_from, scores_to, candidates, trades, win_rate, mean_r, mean_sessions, enough)"
            " VALUES (now(), %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
            (v, MODEL_VERSION, st, sessions[0], h.filled_to, first, last, res["candidates"], s["n"],
             s["win_rate"], s["mean_r"], s["mean_sessions"], enough(s["n"], first, last)),
        )  # fmt: skip
        log(f"verdicts publish: {v} {first}..{last} {st} n={s['n']} win={s['win_rate']} r={s['mean_r']}")
    return len(VERDICTS)
