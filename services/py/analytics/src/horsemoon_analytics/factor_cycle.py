"""Factor cycle (docs/10 §17): once per new session, Miner (maintain), Screener (screen), Trader (paper book).

One cycle per session under a Postgres advisory lock, booked as `factors_cycle` and recorded in
mkt.factor_cycles. A stage that raises stops the attempt and is retried on the next tick (up to MAX_ATTEMPTS
per session); a stage that returns 1 is a booked, final failure and later stages still run.

The Trader follows the frozen walk-forward fold: its picks and choice are scored and replayed with
`pf_sim.simulate` from the book's first day to the session, on sessions strictly after the frozen
`panel_end` (so never on data the heavy run or the hold-out saw). The cycle never re-runs the heavy
research job; that stays a manual step.
"""

from __future__ import annotations

import dataclasses
import datetime as dt
import hashlib
import json
import math

import numpy as np
import psycopg
from psycopg.types.json import Jsonb

from . import FACTORS_VERSION, MODEL_VERSION, db, factors_runner, paper, pf_runner
from .factor_eval import THRESHOLDS
from .pf_construct import Construction
from .pf_params import PARAMS
from .pf_walkforward import Config

LOCK_KEY = 0x686D6663  # "hmfc": pg_try_advisory_lock key, session level
MAX_ATTEMPTS = 3
STALE_AFTER = "6 hours"
STAGE_JOBS = {"miner": "factors_maintain", "screener": "factors_screen", "trader": "factors_trade"}
JOBS = ("factors_cycle", *STAGE_JOBS.values())
JSON_FIELDS = {"stages", "ensemble", "choice", "book", "result", "feedback", "fingerprint"}
BOOK_COLS = (
    "backtest_id", "d", "use_regime", "nav", "ew_nav", "bench_nav", "cash", "gross", "n_names", "holdings",
    "orders", "targets", "computed_at",
)  # fmt: skip


# --- seams (SQL) ----------------------------------------------------------------------------------
def _try_lock(url: str):
    """A dedicated autocommit connection holding the advisory lock; None when another process has it."""
    conn = psycopg.connect(url, autocommit=True)
    if conn.execute("SELECT pg_try_advisory_lock(%s)", (LOCK_KEY,)).fetchone()[0]:
        return conn
    conn.close()
    return None


def _unlock(handle) -> None:
    handle.close()  # a session-level lock goes with its connection


def _newest_cycle_day(conn) -> dt.date | None:
    return conn.execute("SELECT max(d) FROM mkt.factor_cycles").fetchone()[0]


def _read_cycle(conn, day: dt.date) -> dict | None:
    row = conn.execute(
        "SELECT status, attempts, stages FROM mkt.factor_cycles WHERE d = %s", (day,)
    ).fetchone()
    return None if row is None else {"status": row[0], "attempts": row[1], "stages": row[2] or {}}


def _save_cycle(conn, day: dt.date, **fields) -> None:
    """Upsert the day's cycle row: only the given fields change (the caller commits)."""
    status = fields.get("status", "running")
    cols = {k: Jsonb(v) if k in JSON_FIELDS and v is not None else v for k, v in fields.items()}
    cols["status"] = status
    names = ["d", *cols]
    sets = [f"{k} = EXCLUDED.{k}" for k in cols if k != "status" or "status" in fields]
    if status != "running":
        sets.append("finished_at = now()")
    conn.execute(
        f"INSERT INTO mkt.factor_cycles ({', '.join(names)}) VALUES ({', '.join(['%s'] * len(names))})"
        f" ON CONFLICT (d) DO UPDATE SET {', '.join(sets)}",
        [day, *cols.values()],
    )


def _book_state(conn, backtest_id: int):
    """(first day, last day, last NAV) of the stored paper book; all None for a new book."""
    return tuple(
        conn.execute(
            "SELECT min(d), max(d), (SELECT nav FROM mkt.paper_book_daily WHERE backtest_id = %s"
            " ORDER BY d DESC LIMIT 1) FROM mkt.paper_book_daily WHERE backtest_id = %s",
            (backtest_id, backtest_id),
        ).fetchone()
    )


def _load_members(conn, horizon: int, day: dt.date) -> list:
    """[(factor, weight, direction)] of the Screener's stored ensemble of exactly d = day (empty if none)."""
    return [
        (factor, float(weight), int(direction))
        for factor, weight, direction in conn.execute(
            "SELECT factor, weight, direction FROM mkt.factor_ensemble_daily"
            " WHERE horizon = %s AND d = %s ORDER BY factor",
            (horizon, day),
        )
    ]


def _daily_done(conn, day: dt.date) -> bool:
    """The daily analytics step has written the day (db.run_daily writes mkt.market_regime)."""
    return conn.execute("SELECT 1 FROM mkt.market_regime WHERE d = %s", (day,)).fetchone() is not None


def _ingest_running(conn) -> bool:
    """An ingest job (db.INPUT_JOBS or eod_*) is `running` and younger than STALE_AFTER."""
    return (
        conn.execute(
            "SELECT 1 FROM mkt.ingestion_runs WHERE status = 'running'"
            " AND (job = ANY(%s) OR job LIKE 'eod\\_%%') AND started_at >= now() - %s::interval LIMIT 1",
            (list(db.INPUT_JOBS), STALE_AFTER),
        ).fetchone()
        is not None
    )


def _has_bars(conn, day: dt.date) -> bool:
    return conn.execute("SELECT 1 FROM mkt.ohlcv_daily WHERE d = %s LIMIT 1", (day,)).fetchone() is not None


def _skipped_sessions(conn, day: dt.date) -> list[dt.date]:
    """Sessions with bars between the newest earlier cycle and `day` with no cycle row, oldest first."""
    newest = conn.execute("SELECT max(d) FROM mkt.factor_cycles WHERE d < %s", (day,)).fetchone()[0]
    if newest is None:
        return []
    rows = conn.execute(
        "SELECT DISTINCT d FROM mkt.ohlcv_daily o WHERE d > %s AND d < %s"
        " AND NOT EXISTS (SELECT 1 FROM mkt.factor_cycles c WHERE c.d = o.d) ORDER BY d",
        (newest, day),
    ).fetchall()
    return [r[0] for r in rows]


def _fingerprint(conn, panel_end) -> dict:
    rows = conn.execute("SELECT name, expression, status FROM mkt.factors ORDER BY name").fetchall()
    sha = hashlib.sha256(json.dumps([list(r) for r in rows]).encode()).hexdigest()
    return {"panel_end": str(panel_end), "sha": sha, "n": len(rows)}


def _previous_fingerprint(conn, day: dt.date) -> dict | None:
    row = conn.execute(
        "SELECT fingerprint FROM mkt.factor_cycles WHERE d < %s AND fingerprint IS NOT NULL"
        " ORDER BY d DESC LIMIT 1",
        (day,),
    ).fetchone()
    return None if row is None else row[0]


def _last_validated(conn) -> dict:
    return dict(conn.execute("SELECT name, last_validated FROM mkt.factors").fetchall())


# --- stages ---------------------------------------------------------------------------------------
def miner_stage(url, day, state, p, th, log) -> int:
    return factors_runner.run_maintain(url, today=day, log=log)


def screener_stage(url, day, state, p, th, log) -> int:
    """Screen the session; the context is loaded over every status, kept for the Trader, then filtered."""

    def ctx_fn(conn, *, end, p, log, statuses):
        ctx = pf_runner.load_context(conn, end=end, p=p, log=log, statuses=None)
        state["ctx"] = ctx
        retired = {r[0] for r in conn.execute("SELECT name FROM mkt.factors WHERE status = 'retired'")}
        return pf_runner.screen_ctx(ctx, retired)

    with psycopg.connect(url) as conn:
        return pf_runner.screen_in(url, conn, ctx_fn, day, None, th, p, log)


def _config(raw: dict | None) -> Config | None:
    if raw is None:
        return None
    return Config(Construction(**raw["construction"]), raw["rebalance_every"], raw["horizon"])


def _check_frozen(books, day, p) -> None:
    if not books:
        raise pf_runner._Fail("no frozen walk-forward book to follow")
    mine = pf_runner._clean(dataclasses.asdict(p))
    for b in books:
        end = dt.date.fromisoformat(str(b["panel_end"]))
        if day <= end:
            raise pf_runner._Fail(f"{day} is not after the frozen panel_end {end}: that data was seen")
        if pf_runner._clean(b["params"]) != mine:
            raise pf_runner._Fail(f"PARAMS differ from the frozen params of backtest {b['backtest_id']}")


def _picks(book: dict, horizon: int) -> list[dict]:
    """The frozen picks at a horizon (JSON stored the horizon keys as strings)."""
    return book["picks"].get(horizon) or book["picks"].get(str(horizon)) or []


def _replay(conn, ctx, pos, book, p, now):
    """(rows to write, record parts, notes) of one frozen book up to session `pos`."""
    bid, choice = book["backtest_id"], _config(book["choice"])
    start, last_d, last_nav = _book_state(conn, bid)
    dates = ctx.panel.dates
    lo = pos if start is None else int(np.searchsorted(dates, np.datetime64(start, "D")))
    picks, skipped = [], []
    score = np.full(ctx.panel.universe.shape, np.nan)
    if choice is not None:
        picks = [(k["name"], int(k["direction"])) for k in _picks(book, choice.horizon)]
        score, skipped = paper.ensemble_score(
            ctx.panel, ctx.factors, ctx.series, picks, choice.horizon, lo, pos, p
        )
        if len(skipped) == len(picks):  # no frozen pick survives: the book would silently be all cash
            raise pf_runner._Fail(
                f"no usable frozen pick for book {bid} (skipped: {', '.join(skipped) or 'none'})"
            )
    res = paper.run_book(ctx, score, lo, pos, choice, book["use_regime"], p)
    if res.violations:
        raise pf_runner._Fail(f"invariant violated in book {bid}: {res.violations[0]}")
    notes = [f"skipped factors {', '.join(skipped)}"] if skipped else []
    if last_d is not None and last_nav is not None:
        same = [r["nav"] for r in res.rows if r["d"] == last_d]
        if same and not math.isclose(same[0], float(last_nav), rel_tol=1e-6):
            notes.append(f"replay_drift book {bid}: stored {float(last_nav):.0f}, replay {same[0]:.0f}")
    rows = [
        {
            **r,
            "backtest_id": bid,
            "use_regime": book["use_regime"],
            "computed_at": now,
            "ew_nav": pf_runner._nn(r["ew_nav"]),
            "bench_nav": pf_runner._nn(r["bench_nav"]),
        }  # fmt: skip
        for r in res.rows
        if last_d is None or r["d"] > last_d
    ]
    first, last = res.nav[0], res.nav[-1]
    ret = lambda a, b: pf_runner._nn(b / a - 1) if a else None  # noqa: E731
    final = res.rows[-1]
    parts = {
        "ensemble": {"horizon": None if choice is None else choice.horizon, "frozen_picks": picks},
        "choice": {
            "backtest_id": bid, "variant": "regime-scaled" if book["use_regime"] else "full",
            "config": "equal weight" if choice is None else choice.label(),
        },
        "book": {"targets": final["targets"], "holdings": final["holdings"]},
        "result": {
            "nav": float(last), "ew_nav": final["ew_nav"], "bench_nav": final["bench_nav"],
            "return": ret(first, last), "ew_return": ret(res.ew_nav[0], res.ew_nav[-1]),
            "bench_return": ret(res.bench_nav[0], res.bench_nav[-1]),
        },
    }  # fmt: skip
    return rows, parts, notes


def _trade(conn, day, state, p, log):
    """(rows, record, flagged names); _Fail before anything is written."""
    books = pf_runner.frozen_books(conn)
    _check_frozen(books, day, p)
    ctx = state.get("ctx")
    if ctx is None:
        ctx = state["ctx"] = pf_runner.load_context(conn, end=day, p=p, log=log, statuses=None)
    dates = ctx.panel.dates
    pos = int(np.searchsorted(dates, np.datetime64(day, "D")))
    if pos >= len(dates) or dates[pos] != np.datetime64(day, "D"):
        raise pf_runner._Fail(f"{day} is not a session in the panel")
    now = dt.datetime.now(dt.UTC)
    rows, notes, parts = [], [], {}
    for b in books:
        r, part, n = _replay(conn, ctx, pos, b, p, now)
        rows += r
        notes += n
        parts[str(b["backtest_id"])] = part
    if not rows:
        raise pf_runner._Fail(f"no new paper session to write at {day}")

    if skipped := _skipped_sessions(conn, day):
        notes.append("no cycle for: " + ", ".join(d.isoformat() for d in skipped))

    members = []  # the Screener's stored ensemble of the session, and the frozen picks
    for h in p.grid_horizons:
        stored = _load_members(conn, h, day)
        if stored:
            members += [(n, h, d) for n, _, d in stored]
        else:
            notes.append(f"no stored ensemble at {day} for horizon {h}")
        for b in books:
            members += [(k["name"], h, int(k["direction"])) for k in _picks(b, h)]
    members = [m for m in dict.fromkeys(members) if m[0] in ctx.series]
    fb = paper.feedback(ctx.series, members, dates, pos, _last_validated(conn), paper.FEEDBACK_SESSIONS)
    flagged = sorted({f["factor"] for f in fb if f.get("flagged")})

    fp = _fingerprint(conn, books[0]["panel_end"])
    before = _previous_fingerprint(conn, day)
    if before and before.get("sha") != fp["sha"]:
        notes.append("library_changed")
    exp = float(ctx.info.exposure[pos])
    record = {
        "regime_state": ctx.info.state[pos], "exposure_pct": None if math.isnan(exp) else round(exp),
        "ensemble": {k: v["ensemble"] for k, v in parts.items()},
        "choice": {k: v["choice"] for k, v in parts.items()},
        "book": {k: v["book"] for k, v in parts.items()},
        "result": {k: v["result"] for k, v in parts.items()},
        "feedback": fb, "model_version": MODEL_VERSION, "factors_version": FACTORS_VERSION,
        "method_version": pf_runner.METHOD_VERSION, "fingerprint": fp, "notes": "; ".join(notes) or None,
    }  # fmt: skip
    return rows, pf_runner._clean(record), flagged


def trade_stage(url, day, state, p, th, log) -> int:
    """Paper-trade the frozen method-2 choice up to `day`; writes the new rows, the flags and the record."""
    with psycopg.connect(url) as conn:
        rid = db._start_run(conn, "factors_trade")
        try:
            rows, record, flagged = _trade(conn, day, state, p, log)
            db._upsert(conn, "paper_book_daily", ("backtest_id", "d"), BOOK_COLS, rows)
            if flagged:
                conn.execute(
                    "UPDATE mkt.factors SET review_requested_at = %s WHERE name = ANY(%s)", (day, flagged)
                )
            _save_cycle(conn, day, **record)
            conn.commit()
            db._finish_run(conn, rid, len(rows), None)
        except pf_runner._Fail as e:
            return pf_runner._finish(conn, rid, log, "factors trade", str(e))
        except BaseException as e:
            db._book_failure(url, conn, rid, f"{type(e).__name__}: {e}"[:2000])
            raise
    log(f"factors trade {day}: {len(rows)} paper rows, flagged for review: {', '.join(flagged) or 'none'}")
    return 0


STAGES = (("miner", miner_stage), ("screener", screener_stage), ("trader", trade_stage))
LLM_JOB = "factors_llm"


def llm_stage(url, day, state, p, th, log) -> int:
    """The switched-off-by-default LLM stage: diagnose, then propose. Its errors (an exception, or a result
    whose status is not ok) are booked on its own factors_llm run; it returns 0, so it never burns an attempt
    or fails the cycle. rows = stored factors + 1 for an ok diagnosis."""
    from . import llm_client, llm_miner, llm_screener

    state.pop("ctx", None)  # free the loaded panel before the model steps
    errors: list[str] = []
    rows = 0
    with psycopg.connect(url) as conn:
        rid = db._start_run(conn, LLM_JOB)
        try:
            try:
                client = llm_client.make_client()
            except Exception as e:
                errors.append(f"client: {type(e).__name__}: {e}")
            else:
                for step, call in (
                    ("diagnose", lambda: llm_screener.diagnose(conn, client, day)),
                    ("propose", lambda: llm_miner.propose(conn, client, day, log)),
                ):
                    try:
                        out = call()
                    except Exception as e:
                        errors.append(f"{step}: {type(e).__name__}: {e}")
                        try:
                            conn.rollback()
                        except Exception as e2:  # connection lost: the booking below falls back too
                            errors.append(f"{step}: rollback: {type(e2).__name__}: {e2}")
                        continue
                    status = out.get("status", "ok")
                    if status != "ok" or out.get("error"):
                        errors.append(f"{step}: {status}: {out.get('error')}")
                    else:
                        rows += out.get("stored", 1 if step == "diagnose" else 0)
        except BaseException as e:
            db._book_failure(url, conn, rid, f"{type(e).__name__}: {e}"[:2000])
            raise
        error = "; ".join(errors)[:2000] or None
        try:
            db._finish_run(conn, rid, rows, error)
        except Exception as e:
            log(f"factors llm {day}: could not finish run {rid}: {type(e).__name__}: {e}")
            db._book_failure(url, conn, rid, error or f"finish: {type(e).__name__}: {e}"[:2000])
    if error:
        log(f"factors llm {day}: {error}")
    return 0


def active_stages() -> tuple:
    """STAGES itself while the LLM layer is off; with it on, the llm stage follows the trader."""
    from . import llm_client

    return STAGES + (("llm", llm_stage),) if llm_client.enabled() else STAGES


# --- the cycle ------------------------------------------------------------------------------------
def _runnable(row: dict | None, stages) -> bool:
    """A session still needs a cycle attempt: no row, or unfinished with attempts and stages left."""
    if row is None:
        return True
    if row["status"] == "ok" or row["attempts"] >= MAX_ATTEMPTS:
        return False
    return not all(n in (row["stages"] or {}) for n, _ in stages)


def _stage_run_id(conn, name: str, rid: int):
    job = {**STAGE_JOBS, "llm": LLM_JOB}[name]
    row = conn.execute(
        "SELECT max(id) FROM mkt.ingestion_runs WHERE job = %s AND id > %s", (job, rid)
    ).fetchone()
    return row[0] if row else None


def run_cycle(
    url: str, *, day: dt.date | None = None, p=PARAMS, th=THRESHOLDS, log=print, stages=None
) -> int:
    """Run the missing stages for `day` (default: the latest session). 0 = ok, nothing to do, lock busy or
    given up; 1 = a stage failed or crashed, or the date was refused."""
    stages = stages or active_stages()
    handle = _try_lock(url)
    if handle is None:
        log("factors cycle: another cycle holds the lock, skipping")
        return 0
    try:
        with psycopg.connect(url) as conn:
            return _run_locked(url, conn, day, p, th, log, stages)
    finally:
        _unlock(handle)


def _loaded(conn, day: dt.date) -> bool:
    """The session is complete: the daily step has run for it and no ingest is still loading."""
    return _daily_done(conn, day) and not _ingest_running(conn)


def _refuse(url, conn, reason: str, log) -> int:
    """Book a refused date as a failed factors_cycle run; nothing else is written."""
    rid = db._start_run(conn, "factors_cycle")
    db._book_failure(url, conn, rid, f"refused: {reason}"[:2000])
    log(f"factors cycle: {reason}")
    return 1


def _run_locked(url, conn, day, p, th, log, stages) -> int:
    latest = db.latest_session(conn)
    if latest is None:
        log("factors cycle: mkt.ohlcv_daily is empty")
        return 1
    if day is None:
        day = latest
    if day == latest and not _loaded(conn, day):  # an explicit --date on the latest session waits too
        log(f"factors cycle: {day} is not fully loaded yet (daily step or ingest still running), waiting")
        return 0
    newest = _newest_cycle_day(conn)
    reason = None
    if day > latest:
        reason = f"{day} is after the latest session {latest}"
    elif not _has_bars(conn, day):
        reason = f"{day} has no ohlcv_daily rows"
    elif newest is not None and day < newest:
        reason = f"{day} is before the newest cycle {newest}; the paper book only moves forward"
    if reason:
        return _refuse(url, conn, reason, log)
    row = _read_cycle(conn, day)
    if not _runnable(row, stages):
        return 0
    attempts = (row["attempts"] if row else 0) + 1  # a dead `running` row already used its attempt
    done = dict(row["stages"]) if row else {}
    swept = [*JOBS, *([LLM_JOB] if any(n == "llm" for n, _ in stages) else [])]
    conn.execute(
        "UPDATE mkt.ingestion_runs SET finished_at = now(), status = 'failed', error = %s"
        " WHERE status = 'running' AND job = ANY(%s) AND started_at < now() - %s::interval",
        ("stale: process ended", swept, STALE_AFTER),
    )
    conn.commit()
    rid = db._start_run(conn, "factors_cycle")
    _save_cycle(conn, day, status="running", attempts=attempts, stages=dict(done), run_id=rid, error=None)
    conn.commit()
    state: dict = {}
    for name, fn in stages:
        if name in done:
            continue
        try:
            code = fn(url, day, state, p, th, log)
        except Exception as e:
            error = f"{name}: {type(e).__name__}: {e}"[:2000]
            db._book_failure(url, conn, rid, error)
            _save_cycle(conn, day, status="failed", error=error)
            conn.commit()
            log(f"factors cycle {day}: {error}")
            return 1
        done[name] = {"status": "ok" if code == 0 else "failed", "run_id": _stage_run_id(conn, name, rid)}
        _save_cycle(conn, day, stages=dict(done))
        conn.commit()
    failed = [n for n, _ in stages if done[n]["status"] != "ok"]
    error = f"failed stages: {', '.join(failed)}" if failed else None
    _save_cycle(conn, day, status="failed" if failed else "ok", error=error)
    conn.commit()
    db._finish_run(conn, rid, len(done) - len(failed), error)
    log(f"factors cycle {day}: {error or 'ok'}")
    return 1 if failed else 0


def cycle_due(conn) -> dt.date | None:
    """The latest session when it is fully loaded and its cycle still needs an attempt."""
    day = db.latest_session(conn)
    if day is None or not _loaded(conn, day):
        return None
    return day if _runnable(_read_cycle(conn, day), active_stages()) else None


_WAIT_LOGGED: set[tuple[dt.date, str]] = set()


def _wait_reason(conn, day: dt.date) -> str | None:
    if not _daily_done(conn, day):
        return f"daily step has not run for {day}"
    if _ingest_running(conn):
        return "an ingest job is still running"
    return None


def tick(url: str, log=print) -> None:
    """One watch step: run the cycle if the latest session needs one; say once why it waits."""
    with psycopg.connect(url) as conn:
        day = cycle_due(conn)
        latest = None if day is not None else db.latest_session(conn)
        reason = None if latest is None else _wait_reason(conn, latest)
    if reason and (latest, reason) not in _WAIT_LOGGED:
        _WAIT_LOGGED.add((latest, reason))
        log(f"factors cycle: waiting, {reason}")
    if day is not None:
        run_cycle(url, day=day, log=log)
