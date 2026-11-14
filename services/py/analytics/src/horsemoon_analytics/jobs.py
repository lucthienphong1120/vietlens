"""User-requested jobs (docs/10 §17.5): whitelisted params, the read-only custom backtest, the Postgres queue.

The Gateway (or `hm-analytics jobs enqueue`) inserts a row into app.jobs; `hm-analytics worker` claims it
with a 30 minute lease, runs it on its own read-only connection and stores the result. A custom run never
looks at the hold-out and never writes to the research tables.
"""

from __future__ import annotations

import dataclasses
import datetime as dt
import math
import sys
import time
import traceback

import psycopg
from psycopg.types.json import Jsonb

from . import pf_runner
from .pf_params import PARAMS, Params

KINDS = ("custom_backtest",)
FIRST_START = dt.date(2017, 1, 1)
MAX_CONFIGS = 32
_KEYS = {"start", "nav", "grid_top_k", "grid_schedule", "max_adv", "suitability_sessions", "max_factors"}


def _num(x, name: str) -> float:
    if isinstance(x, bool) or not isinstance(x, (int, float)) or not math.isfinite(x):
        raise ValueError(f"{name} must be a finite number")
    return x


def _int(x, name: str, lo: int, hi: int) -> int:
    if isinstance(x, bool) or not isinstance(x, int) or not lo <= x <= hi:
        raise ValueError(f"{name} must be an integer in {lo}..{hi}")
    return x


def _list(x, name: str) -> list:
    if not isinstance(x, (list, tuple)) or not x:
        raise ValueError(f"{name} must be a non-empty list")
    return list(x)


def parse_params(raw) -> tuple[dt.date, float, Params]:
    """(start, nav, Params) from a raw dict; ValueError for anything outside the whitelist."""
    if not isinstance(raw, dict):
        raise ValueError("params must be an object")
    unknown = sorted(set(raw) - _KEYS)
    if unknown:
        raise ValueError(f"unknown params: {', '.join(map(str, unknown))}")
    start = FIRST_START
    if "start" in raw:
        if not isinstance(raw["start"], str):
            raise ValueError("start must be an ISO date string")
        start = dt.date.fromisoformat(raw["start"])
        if start < FIRST_START:
            raise ValueError(f"start must be on or after {FIRST_START}")
    nav = PARAMS.nav0
    if "nav" in raw:
        nav = _num(raw["nav"], "nav")
        if nav <= 0:
            raise ValueError("nav must be positive")
    changes: dict = {"nav0": nav}
    if "grid_top_k" in raw:
        changes["grid_top_k"] = tuple(
            _int(k, "grid_top_k", 1, 100) for k in _list(raw["grid_top_k"], "grid_top_k")
        )
    if "grid_schedule" in raw:
        pairs = []
        for item in _list(raw["grid_schedule"], "grid_schedule"):
            if not isinstance(item, (list, tuple)) or len(item) != 2:
                raise ValueError("grid_schedule items must be [h, R] pairs")
            h, r = item
            if _int(h, "grid_schedule h", 1, 20) not in (5, 10, 20):
                raise ValueError("grid_schedule h must be 5, 10 or 20")
            pairs.append((h, _int(r, "grid_schedule R", 1, 60)))
        changes["grid_schedule"] = tuple(pairs)
    if "max_adv" in raw:
        adv = _num(raw["max_adv"], "max_adv")
        if not 0 < adv <= 0.2:
            raise ValueError("max_adv must be in (0, 0.2]")
        changes["max_adv"] = adv
    if "suitability_sessions" in raw:
        changes["suitability_sessions"] = _int(raw["suitability_sessions"], "suitability_sessions", 20, 500)
    if "max_factors" in raw:
        changes["max_factors"] = _int(raw["max_factors"], "max_factors", 1, 30)
    p = dataclasses.replace(PARAMS, **changes)
    configs = (len(p.grid_top_k) * len(p.grid_buffer) + len(p.grid_exclude_q) + len(p.grid_tilt_f)) * len(
        p.grid_schedule
    )
    if configs > MAX_CONFIGS:
        raise ValueError(f"the grid has {configs} configs; at most {MAX_CONFIGS} are allowed")
    return start, nav, p


def _safe(x):
    """JSON-safe copy: dates as ISO strings, NaN/inf as None, numpy scalars and arrays as Python values."""
    if isinstance(x, dict):
        return {str(k): _safe(v) for k, v in x.items()}
    if isinstance(x, (list, tuple, set)):
        return [_safe(v) for v in x]
    if isinstance(x, (dt.date, dt.datetime)):
        return x.isoformat()
    if hasattr(x, "tolist"):  # numpy scalar or array (datetime64 gives a date or int, handled below)
        return _safe(x.tolist())
    if isinstance(x, float):
        return x if math.isfinite(x) else None
    return x


def run_custom(url: str, params: dict, log) -> dict:
    """Run a custom backtest read-only on the frozen panel end; {"report": text, "rows": [...]}."""
    start, _, p = parse_params(params)
    with psycopg.connect(url) as conn:
        conn.read_only = True
        end = dt.date.fromisoformat(str(pf_runner.frozen_books(conn)[0]["panel_end"]))
        report, rows = pf_runner._backtest(conn, start, end, pf_runner.THRESHOLDS, p, log, False, [])
    if not rows:
        raise ValueError("the backtest produced no rows")
    return _safe({"report": report, "rows": rows})


def enqueue(conn, owner: str, kind: str, params: dict) -> int:
    """Insert a queued job and return its id; the caller commits."""
    parse_params(params)
    if kind not in KINDS:
        raise ValueError(f"unknown job kind: {kind}")
    try:
        row = conn.execute(
            "INSERT INTO app.jobs (owner_id, kind, params) VALUES (%s, %s, %s) RETURNING id",
            (owner, kind, Jsonb(params)),
        ).fetchone()
    except psycopg.errors.UniqueViolation as e:
        conn.rollback()
        raise ValueError("owner already has an active job") from e
    return row[0]


def sweep(conn) -> int:
    """Fail running jobs whose lease expired with no attempts left; returns how many."""
    cur = conn.execute(
        "UPDATE app.jobs SET status = 'failed', finished_at = now(), error = 'lease expired' "
        "WHERE status = 'running' AND lease_until < now() AND attempts >= max_attempts"
    )
    return cur.rowcount


def claim(conn):
    """Claim one job with a 30 minute lease: (id, owner_id, kind, params, attempts) or None."""
    return conn.execute(
        "UPDATE app.jobs SET status = 'running', attempts = attempts + 1, started_at = now(), "
        "lease_until = now() + interval '30 minutes' "
        "WHERE id = (SELECT id FROM app.jobs "
        "WHERE (status = 'queued' OR (status = 'running' AND lease_until < now())) "
        "AND attempts < max_attempts "
        "ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) "
        "RETURNING id, owner_id, kind, params, attempts"
    ).fetchone()


def finish(conn, job_id: int, attempts: int, result=None, error=None) -> bool:
    """Store the outcome unless the job was re-claimed or swept meanwhile (WHERE guard); True if stored."""
    cur = conn.execute(
        "UPDATE app.jobs SET status = %s, result = %s, error = %s, finished_at = now(), lease_until = NULL "
        "WHERE id = %s AND status = 'running' AND attempts = %s",
        (
            "failed" if error is not None else "ok",
            Jsonb(result) if result is not None else None,
            error,
            job_id,
            attempts,
        ),
    )
    return cur.rowcount > 0


def _error_text(e: Exception) -> str:
    """User-facing error: validation text is kept, anything else is only its type (details go to the log)."""
    if isinstance(e, (ValueError, pf_runner._Fail)):
        return f"{type(e).__name__}: {e}"[:2000]
    return f"internal error ({type(e).__name__})"


def work_once(url: str, log) -> int:
    """Claim and run one job; 1 if a job was processed, 0 if the queue was empty."""
    with psycopg.connect(url) as conn:
        sweep(conn)
        row = claim(conn)
        conn.commit()  # the lease is durable before the long run
    if row is None:
        return 0
    job_id, _, _, params, attempts = row
    try:
        result, error = run_custom(url, params, log), None
    except Exception as e:  # noqa: BLE001 - a bad job must not stop the worker
        log(f"job {job_id}: {type(e).__name__}: {e}\n{traceback.format_exc()}")
        result, error = None, _error_text(e)
    with psycopg.connect(url) as conn:  # fresh: the claim connection sat idle for the whole run
        if not finish(conn, job_id, attempts, result=result, error=error):
            log(f"job {job_id}: lease lost, result dropped")
        conn.commit()
    return 1


def worker(url: str, every: int = 10, *, sleep=time.sleep, ticks: int | None = None) -> None:
    """Poll the queue (forever unless `ticks`), `every` seconds when idle or after an error."""

    def log(msg: str) -> None:
        print(f"analytics worker: {msg}", file=sys.stderr)

    n = 0
    while ticks is None or n < ticks:
        n += 1
        try:
            if work_once(url, log):
                continue
        except Exception as e:  # noqa: BLE001 - e.g. Postgres restarting: keep polling
            log(f"{type(e).__name__}: {e}\n{traceback.format_exc()}")
        sleep(every)
