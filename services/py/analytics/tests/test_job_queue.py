"""jobs (T10 + T11): custom-backtest params, the read-only run, and the Postgres job queue, DB-free.

Expected API of `horsemoon_analytics/jobs.py` (the contract these tests pin down):

  parse_params(raw) -> (start: date, nav: float, p: Params)
      raw is a dict. Whitelist: start (ISO date >= 2017-01-01), nav (> 0), grid_top_k (ints 1-100),
      grid_schedule ([h, R] pairs, h in {5, 10, 20}, R 1-60), max_adv (0 < x <= 0.2),
      suitability_sessions (20-500), max_factors (1-30). Missing keys take today's defaults
      (start 2017-01-01, nav = PARAMS.nav0). `p.nav0 == nav`. Anything else (unknown key, `end`,
      `holdout`, wrong type, bool where a number is wanted, out of range, a grid over 32 configs)
      raises ValueError. Never returns silently defaulted garbage.
  run_custom(url, params: dict, log) -> dict
      `params` is the RAW dict (parse_params is called inside). Opens the connection with
      `psycopg.connect(url)` (called through the `psycopg` module attribute), sets `conn.read_only = True`
      BEFORE any read, takes `end` from `pf_runner.frozen_books(conn)[..]["panel_end"]` (ISO str or date),
      calls `pf_runner._backtest(conn, start, end, th, p, log, holdout=False, names)` (th =
      pf_runner.THRESHOLDS), never writes or commits, and returns a dict with "report" (the text) and the
      per-variant rows of `_backtest`, strictly JSON-safe (`json.dumps(.., allow_nan=False)` works: dates
      are strings, NaN is None). No rows from `_backtest` -> ValueError. `_Fail` from frozen_books propagates.
  enqueue(conn, owner: str, kind: str, params: dict) -> int (the new job id)
      Validates through parse_params first (ValueError, nothing executed). One `INSERT INTO app.jobs ..
      RETURNING id`. A psycopg UniqueViolation becomes ValueError("owner already has an active job"), after
      rollback. An unknown kind is a ValueError. The caller commits.
  sweep(conn) -> int   fails running jobs whose lease expired and attempts >= max_attempts; returns rowcount.
  claim(conn) -> tuple | None
      ONE statement `UPDATE app.jobs SET status='running', attempts = attempts + 1, lease_until = now() +
      interval '30 minutes' .. WHERE id = (SELECT .. FOR UPDATE SKIP LOCKED) RETURNING ..` whose RETURNING
      columns are, in order: id, owner_id, kind, params, attempts. None when nothing is claimable.
  finish(conn, job_id, attempts, result=None, error=None) -> bool
      ONE UPDATE guarded by `status = 'running' AND attempts = %s` (the attempts the worker claimed) with
      `id = %s`; sets status ok (+ result) or failed (+ error). True when a row changed (rowcount > 0).
  work_once(url, log) -> int
      connect, sweep, claim, COMMIT (the lease must be durable before the long run), run_custom(url,
      params, log), finish, commit. Returns 1 if a job was processed (ok, failed or lost), 0 if the queue
      was empty. A raising job is finished failed with "<ExceptionType>: <message>" and does not raise.
  worker(url, every=10)   loop, `# pragma: no cover`.
CLI (`__main__.main`, calls `jobs.<fn>` through the module attribute):
  hm-analytics worker [--once]                          -> jobs.work_once(url, log) / jobs.worker; exit 0
  hm-analytics jobs enqueue --owner ID --params JSON    -> jobs.enqueue(conn, ID, "custom_backtest", dict),
      commit, print the id, exit 0; bad JSON -> argparse error (exit 2); ValueError -> message, exit 1.
"""

import datetime as dt
import json
import re

import psycopg
import pytest

from horsemoon_analytics import __main__ as cli
from horsemoon_analytics import jobs, pf_params, pf_runner

URL = "postgresql://stub/none"
PANEL_END = "2026-11-10"
quiet = lambda *_: None  # noqa: E731


# --- T10: parse_params ----------------------------------------------------------------------------
def test_parse_params_empty_means_todays_defaults_and_the_default_grid_is_allowed():
    start, nav, p = jobs.parse_params({})
    assert start == dt.date(2017, 1, 1) and nav == pf_params.PARAMS.nav0 and p.nav0 == nav
    assert p.grid_top_k == pf_params.PARAMS.grid_top_k  # 32 configs exactly: the limit is inclusive


def test_parse_params_applies_every_whitelisted_key():
    start, nav, p = jobs.parse_params(
        {
            "start": "2018-03-01", "nav": 5e9, "grid_top_k": [10, 20], "grid_schedule": [[5, 5], [10, 20]],
            "max_adv": 0.1, "suitability_sessions": 120, "max_factors": 6,
        }  # fmt: skip
    )
    assert start == dt.date(2018, 3, 1) and nav == 5e9 and p.nav0 == 5e9
    assert p.grid_top_k == (10, 20) and p.grid_schedule == ((5, 5), (10, 20))
    assert (p.max_adv, p.suitability_sessions, p.max_factors) == (0.1, 120, 6)


@pytest.mark.parametrize(
    "raw",
    [
        {"bogus": 1},
        {"end": "2026-01-01"},
        {"holdout": True},
        {"holdout": False},
        {"nav": 1e9, "train_sessions": 100},  # real Params field, but not whitelisted
        {"repeat_holdout": True},
    ],
)
def test_parse_params_rejects_unknown_keys_an_end_and_a_holdout(raw):
    with pytest.raises(ValueError):
        jobs.parse_params(raw)


@pytest.mark.parametrize(
    "raw",
    [
        {"start": "2016-12-31"},
        {"start": "not-a-date"},
        {"start": 20180101},
        {"nav": 0},
        {"nav": -5},
        {"nav": "10e9"},
        {"nav": True},
        {"nav": float("nan")},
        {"nav": float("inf")},
        {"grid_top_k": []},
        {"grid_top_k": [0]},
        {"grid_top_k": [101]},
        {"grid_top_k": [1.5]},
        {"grid_top_k": [True]},
        {"grid_top_k": 20},
        {"grid_schedule": []},
        {"grid_schedule": [[7, 7]]},
        {"grid_schedule": [[5, 0]]},
        {"grid_schedule": [[5, 61]]},
        {"grid_schedule": [[5]]},
        {"max_adv": 0},
        {"max_adv": 0.21},
        {"max_adv": -0.01},
        {"suitability_sessions": 19},
        {"suitability_sessions": 501},
        {"max_factors": 0},
        {"max_factors": 31},
        {"max_factors": 2.5},
    ],
)
def test_parse_params_rejects_out_of_range_and_badly_typed_values(raw):
    with pytest.raises(ValueError):
        jobs.parse_params(raw)


@pytest.mark.parametrize("raw", [None, [], "nav=1", 5])
def test_parse_params_rejects_a_non_object(raw):
    with pytest.raises(ValueError):
        jobs.parse_params(raw)


def test_parse_params_accepts_the_bounds_themselves():
    start, _, p = jobs.parse_params(
        {"start": "2017-01-01", "max_adv": 0.2, "suitability_sessions": 20, "max_factors": 1,
         "grid_top_k": [1], "grid_schedule": [[20, 60]]}  # fmt: skip
    )
    assert start == dt.date(2017, 1, 1) and p.max_adv == 0.2 and p.max_factors == 1
    _, _, p = jobs.parse_params({"suitability_sessions": 500, "max_factors": 30, "grid_top_k": [100]})
    assert p.suitability_sessions == 500 and p.max_factors == 30


def test_parse_params_rejects_a_grid_over_32_configs():
    # default: (2 top-k x 2 buffers + 2 exclude + 2 tilt) x 4 schedules = 32; three top-k gives 40
    with pytest.raises(ValueError, match=r"32"):
        jobs.parse_params({"grid_top_k": [5, 10, 20]})
    with pytest.raises(ValueError, match=r"32"):
        jobs.parse_params({"grid_schedule": [[5, 5], [5, 10], [10, 10], [10, 20], [20, 20]]})
    jobs.parse_params({"grid_top_k": [5, 10, 20], "grid_schedule": [[5, 5], [10, 10], [20, 20]]})  # 30 fits


# --- stub connection -------------------------------------------------------------------------------
GUARD = re.compile(r"status\s*=\s*'running'.*attempts\s*=\s*%")


class _Cur:
    def __init__(self, conn):
        self.conn = conn
        self.rowcount = 0
        self.rows: list = []

    def execute(self, sql, params=None):
        low = " ".join(sql.split()).lower()
        self.conn.calls.append((" ".join(sql.split()), params))
        self.conn.events.append(("sql", low))
        for pat, exc in self.conn.raises:
            if re.search(pat, low):
                raise exc
        if "skip locked" in low:
            self.rows = [self.conn.claim_row] if self.conn.claim_row else []
            self.rowcount = len(self.rows)
        elif low.startswith("insert into app.jobs"):
            self.rows = [(7,)]
            self.rowcount = 1
        elif low.startswith("update app.jobs") and GUARD.search(low):
            self.rows = []
            self.rowcount = self.conn.finish_rowcount
        else:
            self.rows = []
            self.rowcount = self.conn.sweep_rowcount if low.startswith("update app.jobs") else 0
        return self

    def fetchone(self):
        return self.rows[0] if self.rows else None

    def fetchall(self):
        return list(self.rows)


class _Conn:
    def __init__(self):
        self.calls: list = []
        self.events: list = []
        self.raises: list = []
        self.claim_row = None
        self.finish_rowcount = 1
        self.sweep_rowcount = 0
        self.read_only = False

    def execute(self, sql, params=None):
        return _Cur(self).execute(sql, params)

    def cursor(self):
        return _Cur(self)

    def commit(self):
        self.events.append(("commit",))

    def rollback(self):
        self.events.append(("rollback",))

    def close(self):
        pass

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def sqls(self, prefix=""):
        return [(s, p) for s, p in self.calls if s.lower().startswith(prefix)]


def _leaves(x):
    if hasattr(x, "obj"):  # psycopg Jsonb wrapper
        x = x.obj
    if isinstance(x, dict):
        x = list(x.keys()) + list(x.values())
    if isinstance(x, (list, tuple, set)):
        return [leaf for item in x for leaf in _leaves(item)]
    return [x]


def _install(monkeypatch) -> _Conn:
    conn = _Conn()
    monkeypatch.setenv("ANALYTICS_DATABASE_URL", URL)
    monkeypatch.setattr("psycopg.connect", lambda *a, **k: conn)
    return conn


@pytest.fixture
def conn(monkeypatch):
    return _install(monkeypatch)


# --- T10: run_custom ------------------------------------------------------------------------------
def _row(use_regime: bool) -> dict:
    return {
        "kind": "walk_forward", "win": 250, "start": dt.date(2020, 1, 2), "end": dt.date(2026, 11, 10),
        "config": {
            "use_regime": use_regime, "panel_end": PANEL_END,
            "folds": [{"index": 0, "choice": None, "test": ["2020-01-02", "2021-01-04"]}],
        },
        "metrics": {"portfolio": {"sharpe": float("nan"), "cagr": 0.1234}},
        "nav": [
            {"d": dt.date(2020, 1, 2), "nav": 123.5, "bench_nav": 99.0, "ew_nav": 101.0,
             "gross": 1.0, "n_names": 20}
        ],
    }  # fmt: skip


class _Spy:
    """Stands in for pf_runner._backtest and frozen_books; records how run_custom drives them."""

    def __init__(self, conn, rows=None, books=None):
        self.conn, self.seen = conn, []
        self.rows = [_row(False), _row(True)] if rows is None else rows
        self.books = books if books is not None else [
            {"backtest_id": 1, "use_regime": False, "choice": None, "panel_end": PANEL_END, "params": {}},
            {"backtest_id": 2, "use_regime": True, "choice": None, "panel_end": PANEL_END, "params": {}},
        ]  # fmt: skip

    def frozen_books(self, c):
        assert c is self.conn
        self.seen.append(("frozen_books", c.read_only))
        return self.books

    def backtest(self, c, start, end, th, p, log, holdout, names, repeat=False):
        self.seen.append(("backtest", c.read_only))
        self.call = {"start": start, "end": end, "th": th, "p": p, "holdout": holdout, "repeat": repeat}
        return "REPORT TEXT", self.rows


def _spy(monkeypatch, conn, **kw) -> _Spy:
    spy = _Spy(conn, **kw)
    monkeypatch.setattr(pf_runner, "frozen_books", spy.frozen_books, raising=False)
    monkeypatch.setattr(pf_runner, "_backtest", spy.backtest)

    def boom(*a, **k):
        raise AssertionError("run_custom must not write")

    monkeypatch.setattr(pf_runner.db, "_upsert", boom)
    return spy


def test_run_custom_uses_the_frozen_panel_end_holdout_false_and_the_parsed_params(conn, monkeypatch):
    spy = _spy(monkeypatch, conn)
    jobs.run_custom(URL, {"start": "2019-01-01", "nav": 5e9, "grid_top_k": [20], "max_factors": 4}, quiet)
    c = spy.call
    assert dt.date.fromisoformat(str(c["end"])) == dt.date.fromisoformat(PANEL_END)
    assert c["holdout"] is False and not c["repeat"]  # no hold-out look, so no fold -1
    assert c["start"] == dt.date(2019, 1, 1)
    assert c["p"].nav0 == 5e9 and c["p"].grid_top_k == (20,) and c["p"].max_factors == 4
    assert c["th"] == pf_runner.THRESHOLDS


def test_run_custom_cannot_be_given_another_end_or_a_holdout(conn, monkeypatch):
    spy = _spy(monkeypatch, conn)
    for raw in ({"end": "2026-12-31"}, {"holdout": True}):
        with pytest.raises(ValueError):
            jobs.run_custom(URL, raw, quiet)
    assert spy.seen == []  # rejected before the database is even read


def test_run_custom_opens_the_connection_read_only_and_writes_nothing(conn, monkeypatch):
    spy = _spy(monkeypatch, conn)
    jobs.run_custom(URL, {}, quiet)
    assert spy.seen == [("frozen_books", True), ("backtest", True)]  # read_only was set before any read
    writes = [s for s, _ in conn.calls if re.match(r"\s*(insert|update|delete|create|drop|alter)", s, re.I)]
    assert writes == [] and ("commit",) not in conn.events


def test_run_custom_result_is_json_safe_and_carries_the_report_and_the_oos_nav(conn, monkeypatch):
    _spy(monkeypatch, conn)
    out = jobs.run_custom(URL, {}, quiet)
    json.dumps(out, allow_nan=False)  # dates are strings, NaN is None: it can go into a jsonb column
    leaves = _leaves(out)
    assert out["report"] == "REPORT TEXT"
    assert 123.5 in leaves and 0.1234 in leaves and "2020-01-02" in leaves
    assert leaves.count(123.5) == 2  # one NAV series per variant


def test_run_custom_with_no_rows_or_no_frozen_run_fails(conn, monkeypatch):
    _spy(monkeypatch, conn, rows=[])
    with pytest.raises((ValueError, pf_runner._Fail)):
        jobs.run_custom(URL, {}, quiet)
    spy = _spy(monkeypatch, conn)

    def none_frozen(c):
        raise pf_runner._Fail("no ok method-2 walk-forward run")

    monkeypatch.setattr(pf_runner, "frozen_books", none_frozen, raising=False)
    with pytest.raises(pf_runner._Fail, match="walk-forward"):
        jobs.run_custom(URL, {}, quiet)
    assert not hasattr(spy, "call")  # _backtest never ran


# --- T11: enqueue ---------------------------------------------------------------------------------
def test_enqueue_inserts_one_job_and_returns_its_id():
    c = _Conn()
    jid = jobs.enqueue(c, "user-1", "custom_backtest", {"nav": 5e9})
    ((sql, params),) = c.sqls("insert into app.jobs")
    assert jid == 7 and "returning" in sql.lower()
    leaves = _leaves(params)
    assert "user-1" in leaves and "custom_backtest" in leaves and {"nav": 5e9} in [
        getattr(x, "obj", x) for x in (params if isinstance(params, (list, tuple)) else params.values())
    ]


def test_enqueue_validates_params_before_touching_the_database():
    c = _Conn()
    for params in ({"end": "2026-01-01"}, {"holdout": True}, {"nav": -1}):
        with pytest.raises(ValueError):
            jobs.enqueue(c, "user-1", "custom_backtest", params)
    with pytest.raises(ValueError):
        jobs.enqueue(c, "user-1", "something_else", {})
    assert c.calls == []


def test_enqueue_reports_the_one_active_job_rule():
    c = _Conn()
    c.raises.append((r"^insert into app\.jobs", psycopg.errors.UniqueViolation("duplicate key")))
    with pytest.raises(ValueError, match=r"already has an active job"):
        jobs.enqueue(c, "user-1", "custom_backtest", {})
    assert ("rollback",) in c.events


# --- T11: sweep and claim -------------------------------------------------------------------------
def test_sweep_fails_expired_leases_whose_attempts_are_exhausted():
    c = _Conn()
    c.sweep_rowcount = 2
    assert jobs.sweep(c) == 2
    ((sql, _),) = c.sqls("update app.jobs")
    low = sql.lower()
    assert "'failed'" in low and re.search(r"status\s*=\s*'running'", low)
    assert re.search(r"lease_until\s*<\s*now\(\)", low) and re.search(r"attempts\s*>=\s*max_attempts", low)
    assert "error" in low


def test_claim_is_one_skip_locked_statement_with_the_attempts_cap_and_a_lease():
    c = _Conn()
    c.claim_row = (7, "user-1", "custom_backtest", {"nav": 5e9}, 1)
    row = jobs.claim(c)
    ((sql, _),) = c.sqls("update app.jobs")  # a single statement, no separate SELECT then UPDATE
    low = sql.lower()
    assert "for update skip locked" in low and "returning" in low
    assert re.search(r"attempts\s*<\s*max_attempts", low)
    assert re.search(r"status\s*=\s*'running'", low) and re.search(r"attempts\s*=\s*attempts\s*\+\s*1", low)
    assert re.search(r"lease_until\s*=\s*now\(\)\s*\+\s*interval\s*'30 minutes'", low)
    assert "'queued'" in low and re.search(r"lease_until\s*<\s*now\(\)", low)  # fresh or expired-lease jobs
    assert row is not None and tuple(row) == (7, "user-1", "custom_backtest", {"nav": 5e9}, 1)


def test_claim_returns_none_when_nothing_is_claimable():
    assert jobs.claim(_Conn()) is None


# --- T11: finish ----------------------------------------------------------------------------------
def test_finish_is_guarded_on_running_and_the_claimed_attempts():
    c = _Conn()
    assert jobs.finish(c, 7, 2, result={"report": "ok"}) is True
    ((sql, params),) = c.sqls("update app.jobs")
    low = sql.lower()
    assert GUARD.search(low) and re.search(r"\bid\s*=\s*%", low)
    leaves = _leaves(params)
    assert 7 in leaves and 2 in leaves and {"report": "ok"} in [getattr(x, "obj", x) for x in params]
    assert "'ok'" in low or "ok" in leaves


def test_finish_by_a_stale_worker_changes_nothing_and_says_so():
    c = _Conn()
    c.finish_rowcount = 0  # the job was re-claimed (attempts moved on) or swept, so the guard matches no row
    assert jobs.finish(c, 7, 1, error="late failure") is False
    low = c.sqls("update app.jobs")[0][0].lower()
    assert GUARD.search(low)  # the overwrite is prevented by the WHERE clause, not by Python


# --- T11: work_once -------------------------------------------------------------------------------
def test_work_once_on_an_empty_queue_runs_nothing(conn, monkeypatch):
    monkeypatch.setattr(jobs, "run_custom", lambda *a, **k: pytest.fail("no job to run"))
    assert jobs.work_once(URL, quiet) == 0
    assert not [s for s, _ in conn.calls if GUARD.search(s.lower())]  # nothing finished


def test_work_once_runs_the_job_and_stores_the_result_after_committing_the_lease(conn, monkeypatch):
    conn.claim_row = (7, "user-1", "custom_backtest", {"nav": 5e9}, 1)
    ran = []

    def fake(url, params, log):
        ran.append((url, params))
        conn.events.append(("run",))
        return {"report": "R"}

    monkeypatch.setattr(jobs, "run_custom", fake)
    assert jobs.work_once(URL, quiet) == 1
    assert ran == [(URL, {"nav": 5e9})]
    kinds = [e[0] if e[0] != "sql" else ("claim" if "skip locked" in e[1] else "sql") for e in conn.events]
    assert kinds.index("claim") < kinds.index("commit") < kinds.index("run")  # lease durable before the run
    ((sql, params),) = [(s, p) for s, p in conn.calls if GUARD.search(s.lower())]
    assert 7 in _leaves(params) and 1 in _leaves(params)
    assert {"report": "R"} in [getattr(x, "obj", x) for x in params]
    assert "'ok'" in sql.lower() or "ok" in _leaves(params)
    assert conn.events[-1] == ("commit",)


def test_a_raising_job_is_finished_failed_with_a_generic_error_and_the_worker_survives(conn, monkeypatch):
    # R6: app.jobs.error is user-facing, so an unexpected exception (may hold DSN/host details) stores only
    # its type; the full text goes to the log (stderr).
    conn.claim_row = (7, "user-1", "custom_backtest", {}, 1)
    logged = []

    def boom(url, params, log):
        raise RuntimeError("panel is empty at host=db.internal password=hunter2")

    monkeypatch.setattr(jobs, "run_custom", boom)
    assert jobs.work_once(URL, logged.append) == 1
    ((sql, params),) = [(s, p) for s, p in conn.calls if GUARD.search(s.lower())]
    assert "'failed'" in sql.lower() or "failed" in _leaves(params)
    assert "internal error (RuntimeError)" in _leaves(params)
    assert not any(isinstance(x, str) and ("hunter2" in x or "panel is empty" in x) for x in _leaves(params))
    assert any("hunter2" in m for m in logged)
    assert conn.events[-1] == ("commit",)


def test_a_raising_job_logs_a_traceback_naming_the_failing_function(conn, monkeypatch):
    conn.claim_row = (7, "user-1", "custom_backtest", {}, 1)
    logged = []

    def exploding_backtest(url, params, log):
        raise RuntimeError("panel is empty")

    monkeypatch.setattr(jobs, "run_custom", exploding_backtest)
    assert jobs.work_once(URL, logged.append) == 1
    text = "\n".join(logged)
    assert "Traceback" in text and "exploding_backtest" in text
    ((_, params),) = [(s, p) for s, p in conn.calls if GUARD.search(s.lower())]
    assert not any(isinstance(x, str) and "Traceback" in x for x in _leaves(params))


def test_the_worker_logs_a_traceback_for_an_unexpected_loop_error(monkeypatch, capsys):
    def flaky_work_once(url, log):
        raise psycopg.OperationalError("server closed the connection")

    monkeypatch.setattr(jobs, "work_once", flaky_work_once)
    jobs.worker(URL, every=1, sleep=lambda s: None, ticks=1)
    err = capsys.readouterr().err
    assert "Traceback" in err and "flaky_work_once" in err


@pytest.mark.parametrize("exc", [ValueError("nav must be positive"), pf_runner._Fail("the panel is empty")])
def test_a_user_facing_failure_keeps_its_text_truncated_to_2000(conn, monkeypatch, exc):
    conn.claim_row = (7, "user-1", "custom_backtest", {}, 1)

    def boom(url, params, log):
        raise type(exc)(str(exc) + " x" * 3000)

    monkeypatch.setattr(jobs, "run_custom", boom)
    assert jobs.work_once(URL, quiet) == 1
    ((_, params),) = [(s, p) for s, p in conn.calls if GUARD.search(s.lower())]
    (err,) = [x for x in _leaves(params) if isinstance(x, str) and type(exc).__name__ in x]
    assert err.startswith(f"{type(exc).__name__}: {exc}"[:40]) and len(err) == 2000


def test_work_once_stores_the_outcome_on_a_fresh_connection_after_the_long_run(monkeypatch):
    conns = []

    def connect(*a, **k):
        c = _Conn()
        c.claim_row = (7, "user-1", "custom_backtest", {}, 1) if not conns else None
        conns.append(c)
        return c

    monkeypatch.setattr("psycopg.connect", connect)
    monkeypatch.setattr(jobs, "run_custom", lambda *a: {"report": "R"})
    assert jobs.work_once(URL, quiet) == 1
    claimed = [c for c in conns if c.sqls("update app.jobs set status = 'running'")]
    finished = [c for c in conns if any(GUARD.search(s.lower()) for s, _ in c.calls)]
    assert len(claimed) == 1 and len(finished) == 1 and claimed[0] is not finished[0]
    assert finished[0].events[-1] == ("commit",)


# --- R2: the worker loop survives errors ----------------------------------------------------------
def test_worker_survives_a_database_error_logs_it_and_keeps_polling(monkeypatch, capsys):
    calls, sleeps = [], []

    def flaky(url, log):
        calls.append(url)
        if len(calls) == 1:
            raise psycopg.OperationalError("server closed the connection")
        return 1 if len(calls) == 2 else 0

    monkeypatch.setattr(jobs, "work_once", flaky)
    jobs.worker(URL, every=5, sleep=sleeps.append, ticks=3)
    assert calls == [URL] * 3  # the error did not end the loop
    assert "OperationalError" in capsys.readouterr().err
    assert sleeps == [5, 5]  # after the error and after the empty queue; a processed job polls again at once


def test_a_stale_workers_finish_does_not_overwrite_a_reclaimed_job_and_does_not_crash(conn, monkeypatch):
    conn.claim_row = (7, "user-1", "custom_backtest", {}, 1)  # we hold attempt 1 ...
    conn.finish_rowcount = 0  # ... but the lease expired and another worker already holds attempt 2
    monkeypatch.setattr(jobs, "run_custom", lambda *a: {"report": "late"})
    assert jobs.work_once(URL, quiet) == 1
    finishes = [(s, p) for s, p in conn.calls if GUARD.search(s.lower())]
    assert len(finishes) == 1  # no retry, no second unguarded write
    assert 1 in _leaves(finishes[0][1])  # guarded on the attempts it claimed, not the current ones
    unguarded = [
        s for s, _ in conn.calls
        if re.search(r"update app\.jobs", s, re.I) and not GUARD.search(s.lower())
        and "skip locked" not in s.lower() and "lease_until <" not in s.lower()
    ]  # fmt: skip
    assert not unguarded


# --- T11: CLI -------------------------------------------------------------------------------------
def test_cli_worker_once_runs_one_tick_and_exits_zero(monkeypatch):
    monkeypatch.setenv("ANALYTICS_DATABASE_URL", URL)
    seen = []
    monkeypatch.setattr(jobs, "work_once", lambda url, log=print: seen.append(url) or 1)
    monkeypatch.setattr(jobs, "worker", lambda *a, **k: pytest.fail("--once must not loop"), raising=False)
    assert cli.main(["worker", "--once"]) == 0
    assert seen == [URL]


def test_cli_jobs_enqueue_parses_owner_and_params_and_commits(monkeypatch, capsys):
    c = _install(monkeypatch)
    seen = []

    def fake(conn, owner, kind, params):
        seen.append((conn, owner, kind, params))
        return 42

    monkeypatch.setattr(jobs, "enqueue", fake)
    assert cli.main(["jobs", "enqueue", "--owner", "user-1", "--params", '{"nav": 5000000000}']) == 0
    assert seen == [(c, "user-1", "custom_backtest", {"nav": 5000000000})]
    assert ("commit",) in c.events and "42" in capsys.readouterr().out


def test_cli_jobs_enqueue_defaults_to_empty_params(monkeypatch):
    _install(monkeypatch)
    seen = []
    monkeypatch.setattr(jobs, "enqueue", lambda conn, o, k, p: seen.append(p) or 1)
    assert cli.main(["jobs", "enqueue", "--owner", "user-1"]) == 0
    assert seen == [{}]


def test_cli_jobs_enqueue_rejects_bad_json_and_requires_an_owner(monkeypatch):
    _install(monkeypatch)
    monkeypatch.setattr(jobs, "enqueue", lambda *a: pytest.fail("must not enqueue"))
    for argv in (
        ["jobs", "enqueue", "--owner", "u", "--params", "{not json"],
        ["jobs", "enqueue", "--owner", "u", "--params", "[1, 2]"],
        ["jobs", "enqueue", "--params", "{}"],
    ):
        with pytest.raises(SystemExit) as e:
            cli.main(argv)
        assert e.value.code == 2


def test_cli_jobs_enqueue_prints_a_refusal_and_exits_one(monkeypatch, capsys):
    c = _install(monkeypatch)

    def refuse(conn, owner, kind, params):
        raise ValueError("owner already has an active job")

    monkeypatch.setattr(jobs, "enqueue", refuse)
    assert cli.main(["jobs", "enqueue", "--owner", "user-1", "--params", "{}"]) == 1
    out = capsys.readouterr()
    assert "already has an active job" in out.out + out.err
    assert ("commit",) not in c.events
