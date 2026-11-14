"""factor_cycle (T6 orchestrator, T7 trader stage + record, T8 CLI), DB-free.

CONTRACT the coder follows (module `horsemoon_analytics.factor_cycle`; every seam below is a plain
module-level function the tests monkeypatch, so the production code MUST call them through the module
namespace, e.g. `_read_cycle(conn, day)`, not through a local alias or a closure):

  Constants   LOCK_KEY (int), MAX_ATTEMPTS = 3, STALE_AFTER = "6 hours", STAGES = ((name, fn), ...)
              with names ("miner", "screener", "trader").
  Stage fn    stage(url, day, state, p, th, log) -> int       0 = ok, 1 = booked failure, raise = crash.
              `state` is one dict shared by the stages of a cycle (the screener leaves the loaded context in
              state["ctx"], the trader reads it).
  run_cycle   run_cycle(url, *, day=None, p=PARAMS, th=..., log=print, stages=STAGES) -> int
              exit code: 0 ok / nothing to do / lock busy / given up, 1 any stage failed or crashed, or
              the date was refused.
  Seams       _try_lock(url) -> handle | None          (None: lock busy);  _unlock(handle)
              db.latest_session(conn)                  (the session when day is None)
              _newest_cycle_day(conn) -> date | None   (newest mkt.factor_cycles.d)
              _read_cycle(conn, day) -> dict | None    {"status": running|ok|failed, "attempts": int,
                                                        "stages": {name: {"status": "ok"|"failed", ...}}}
              _save_cycle(conn, day, **fields)         upsert of the mkt.factor_cycles row; fields used:
                                                        status, attempts, stages (the FULL dict each time),
                                                        run_id, error and the record fields (see T7).
  Booking     the cycle run is booked with db._start_run(conn, "factors_cycle") / db._finish_run, i.e.
              INSERT / UPDATE mkt.ingestion_runs on the connection from psycopg.connect(url). Stale
              `running` rows of the four factor jobs older than STALE_AFTER are booked failed (one
              UPDATE mkt.ingestion_runs) BEFORE the cycle run is opened.
  Semantics   a stage that raises stops the attempt (later stages do not run) and is not recorded, so it
              is retried next run; a stage that returns 1 is recorded "failed", is FINAL (never re-run)
              and later stages still run. attempts is +1 per run_cycle that runs stages; a `running` row
              found under the lock counts as one used attempt (so it is saved as attempts + 1 more).
              Skipped without booking: status ok, or failed with attempts >= MAX_ATTEMPTS, or every
              stage already recorded.

Trader (T7) — `trade_stage(url, day, state, p, th, log) -> int`, books job "factors_trade":
  Seams       pf_runner.frozen_books(conn) -> list[dict] with keys backtest_id, use_regime, choice
              (dataclasses.asdict(Config) | None), panel_end (date), params (asdict(Params)) and
              picks ({horizon: [{"name", "direction", "rank_icir"}]}: config.folds[-1].picks; the plan's
              T5 dict must carry it).
              _book_state(conn, backtest_id) -> (start: date | None, last_d: date | None, last_nav | None)
              _load_members(conn, horizon, day) -> [(factor, weight, direction)]  (stored ensemble of d = day)
              _fingerprint(conn, panel_end) -> dict
              _last_validated(conn) -> {factor: date | None}
              paper.feedback(...) -> list[dict]       (called with any arguments)
              db._upsert(conn, "paper_book_daily", keys, cols, rows)   rows carry d, backtest_id, targets
              UPDATE mkt.factors SET review_requested_at = <day> WHERE name = ANY(<flagged names>)
              _save_cycle(conn, day, regime_state=, exposure_pct=, ensemble=, choice=, book=, result=,
                          feedback=, model_version=, factors_version=, method_version=, fingerprint=,
                          notes=)
  Refusals    day <= every frozen panel_end, or p != frozen params, or no frozen book: return 1, book the
              run failed, write NOTHING (no _upsert rows, no UPDATE mkt.factors, no _save_cycle).
"""

import dataclasses
import datetime as dt
import inspect
import json

import numpy as np
import pf_synth
import pytest

from horsemoon_analytics import (
    FACTORS_VERSION,
    MODEL_VERSION,
    factor_cycle,
    factor_select,
    pf_market,
    pf_params,
    pf_runner,
    pf_sim,
)
from horsemoon_analytics import __main__ as cli
from horsemoon_analytics import pf_walkforward as wf
from horsemoon_analytics.factor_dsl import parse
from horsemoon_analytics.factor_eval import Thresholds

URL = "postgresql://stub/none"
TH = Thresholds(0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0)
P = pf_params.Params(
    train_sessions=150, test_sessions=60, step_sessions=60, holdout_sessions=80, min_test_sessions=40,
    suitability_sessions=60, paper_suitability_sessions=10,
    grid_top_k=(5,), grid_horizons=(5,), screen_top=5, grid_schedule=((5, 5),),
)  # fmt: skip
DAY = dt.date(2026, 11, 12)


# --- DB-free connection stub (same shape as test_pf_runner's) -------------------------------------
class _Cursor:
    def __init__(self, db):
        self.db = db
        self.rows: list = []

    def execute(self, sql, params=None):
        self.rows = self.db.record(sql, params)
        return self

    def executemany(self, sql, seq):
        for params in seq:
            self.execute(sql, params)

    def fetchone(self):
        return self.rows[0] if self.rows else None

    def fetchall(self):
        return list(self.rows)

    def __iter__(self):
        return iter(self.rows)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


class _Db:
    def __init__(self):
        self.calls: list[tuple[str, object]] = []
        self.events: list[str] = []

    def record(self, sql, params):
        s = " ".join(str(sql).split())
        self.calls.append((s, params))
        low = s.lower()
        if low.startswith("insert into mkt.ingestion_runs"):
            return [(7,)]
        if low.startswith("update mkt.ingestion_runs"):
            self.events.append("finish")
        elif low.startswith(("insert", "update", "delete")):
            self.events.append("write:" + s.split()[2])
        return []

    def execute(self, sql, params=None):
        return _Cursor(self).execute(sql, params)

    def cursor(self):
        return _Cursor(self)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def commit(self):
        self.events.append("commit")

    def rollback(self):
        self.events.append("rollback")

    def close(self):
        pass


def _opened(db):
    return [p for s, p in db.calls if s.lower().startswith("insert into mkt.ingestion_runs")]


def _finishes(db):
    return [p for s, p in db.calls if s.lower().startswith("update mkt.ingestion_runs")]


@pytest.fixture
def db(monkeypatch):
    stub = _Db()
    monkeypatch.setenv("ANALYTICS_DATABASE_URL", URL)
    monkeypatch.setattr("psycopg.connect", lambda *a, **k: stub)
    return stub


# --- T6: orchestrator with injected stages --------------------------------------------------------
class _World:
    """In-memory mkt.factor_cycles behind the seams, plus a lock that can be busy."""

    def __init__(self):
        self.rows: dict[dt.date, dict] = {}
        self.lock_free = True
        self.locks_taken = 0
        self.unlocked = 0
        self.session = DAY
        self.daily_done = True
        self.ingesting = False
        self.bars = {DAY, DAY - dt.timedelta(days=1), DAY + dt.timedelta(days=1)}
        self.saved: list[tuple[dt.date, dict]] = []


@pytest.fixture
def world(db, monkeypatch):
    w = _World()

    def try_lock(url):
        if not w.lock_free:
            return None
        w.locks_taken += 1
        return object()

    def unlock(handle):
        w.unlocked += 1

    def save(conn, day, **fields):
        w.saved.append((day, fields))
        w.rows.setdefault(day, {"status": "running", "attempts": 0, "stages": {}}).update(fields)

    monkeypatch.setattr(factor_cycle, "_try_lock", try_lock)
    monkeypatch.setattr(factor_cycle, "_unlock", unlock)
    monkeypatch.setattr(factor_cycle.db, "latest_session", lambda conn: w.session)
    monkeypatch.setattr(factor_cycle, "_newest_cycle_day", lambda conn: max(w.rows, default=None))
    monkeypatch.setattr(factor_cycle, "_read_cycle", lambda conn, day: w.rows.get(day))
    monkeypatch.setattr(factor_cycle, "_save_cycle", save)
    monkeypatch.setattr(factor_cycle, "_daily_done", lambda conn, day: w.daily_done)
    monkeypatch.setattr(factor_cycle, "_ingest_running", lambda conn: w.ingesting)
    monkeypatch.setattr(factor_cycle, "_has_bars", lambda conn, day: day in w.bars)
    return w


class _Stages:
    """Three stub stages; `plan[name]` is a list of outcomes consumed per call (0, 1 or an Exception)."""

    def __init__(self, **plan):
        self.plan = {n: list(plan.get(n, [0])) for n in ("miner", "screener", "trader")}
        self.calls: list[str] = []

    def fn(self, name):
        def stage(url, day, state, p, th, log):
            self.calls.append(name)
            outcome = self.plan[name].pop(0) if len(self.plan[name]) > 1 else self.plan[name][0]
            if isinstance(outcome, Exception):
                raise outcome
            return outcome

        return stage

    @property
    def stages(self):
        return tuple((n, self.fn(n)) for n in ("miner", "screener", "trader"))


def _run(st, **kw):
    return factor_cycle.run_cycle(URL, p=P, th=TH, log=lambda *a: None, stages=st.stages, **kw)


def test_a_clean_cycle_runs_the_stages_in_order_books_one_run_and_marks_the_session_ok(db, world):
    st = _Stages()
    assert _run(st) == 0
    assert st.calls == ["miner", "screener", "trader"]
    assert world.rows[DAY]["status"] == "ok" and world.rows[DAY]["attempts"] == 1
    assert [s for s in world.rows[DAY]["stages"]] == ["miner", "screener", "trader"]
    ((job, _),) = _opened(db)
    assert job == "factors_cycle"
    ((_, status, _, rid),) = _finishes(db)[-1:]  # rows, status, error, id
    assert status == "ok" and rid == 7
    assert world.locks_taken == 1 and world.unlocked == 1  # the lock is released


def test_a_second_cycle_on_a_done_session_is_a_noop_and_books_nothing(db, world):
    st = _Stages()
    assert _run(st) == 0
    opened, finished, saved = len(_opened(db)), len(_finishes(db)), len(world.saved)
    st.calls.clear()
    assert _run(st) == 0
    assert st.calls == []
    assert (len(_opened(db)), len(_finishes(db)), len(world.saved)) == (opened, finished, saved)
    assert world.unlocked == world.locks_taken  # still unlocked after a no-op


def test_a_busy_lock_skips_without_booking_or_running_anything(db, world):
    world.lock_free = False
    st = _Stages()
    assert _run(st) == 0
    assert st.calls == [] and _opened(db) == [] and _finishes(db) == [] and world.saved == []
    assert not any(e.startswith("write:") for e in db.events)


def test_a_crashing_stage_stops_later_stages_and_is_retried_next_run_without_redoing_done_ones(db, world):
    st = _Stages(screener=[RuntimeError("db gone"), 0])
    assert _run(st) == 1
    assert st.calls == ["miner", "screener"]  # trader did not run
    assert world.rows[DAY]["status"] == "failed" and world.rows[DAY]["attempts"] == 1
    assert list(world.rows[DAY]["stages"]) == ["miner"]  # only the finished stage is remembered
    assert _finishes(db)[-1][1] == "failed"

    st.calls.clear()
    assert _run(st) == 0
    assert st.calls == ["screener", "trader"]  # miner is not re-run
    assert world.rows[DAY]["status"] == "ok" and world.rows[DAY]["attempts"] == 2


def test_a_stage_returning_1_is_final_and_later_stages_still_run(db, world):
    st = _Stages(miner=[1])
    assert _run(st) == 1
    assert st.calls == ["miner", "screener", "trader"]
    assert world.rows[DAY]["status"] == "failed"
    assert world.rows[DAY]["stages"]["miner"]["status"] == "failed"
    assert world.rows[DAY]["stages"]["trader"]["status"] == "ok"

    st.calls.clear()
    _run(st)
    assert st.calls == []  # a booked failure is not retried


def test_after_max_attempts_the_session_is_given_up(db, world):
    st = _Stages(miner=[RuntimeError("boom")])
    for _ in range(factor_cycle.MAX_ATTEMPTS):
        assert _run(st) == 1
    assert world.rows[DAY]["attempts"] == factor_cycle.MAX_ATTEMPTS
    assert st.calls == ["miner"] * factor_cycle.MAX_ATTEMPTS

    opened = len(_opened(db))
    assert _run(st) == 0
    assert st.calls == ["miner"] * factor_cycle.MAX_ATTEMPTS  # nothing more is tried
    assert len(_opened(db)) == opened  # and nothing is booked


def test_max_attempts_is_three():
    assert factor_cycle.MAX_ATTEMPTS == 3


def test_a_running_cycle_row_found_under_the_lock_counts_as_a_used_attempt(db, world):
    world.rows[DAY] = {"status": "running", "attempts": 1, "stages": {"miner": {"status": "ok"}}}
    st = _Stages()
    assert _run(st) == 0
    assert st.calls == ["screener", "trader"]
    assert world.rows[DAY]["attempts"] == 2  # the dead run was attempt 1, this one is attempt 2
    assert world.rows[DAY]["status"] == "ok"


def test_a_running_row_on_the_last_attempt_is_given_up(db, world):
    world.rows[DAY] = {"status": "running", "attempts": factor_cycle.MAX_ATTEMPTS, "stages": {}}
    st = _Stages()
    assert _run(st) == 0
    assert st.calls == []
    assert _opened(db) == []


def test_stale_ingestion_rows_older_than_6_hours_are_booked_failed_before_the_cycle_opens(db, world):
    assert factor_cycle.STALE_AFTER == "6 hours"
    st = _Stages()
    _run(st)
    stale = [
        (i, s, p)
        for i, (s, p) in enumerate(db.calls)
        if s.lower().startswith("update mkt.ingestion_runs") and "running" in s.lower()
    ]
    assert stale, "no UPDATE of stale running ingestion rows"
    i, sql, params = stale[0]
    text = sql + json.dumps(params, default=str)
    assert "failed" in text and "6 hours" in text
    for job in ("factors_cycle", "factors_maintain", "factors_screen", "factors_trade"):
        assert job in text
    opened_at = next(
        k for k, (s, _) in enumerate(db.calls) if s.lower().startswith("insert into mkt.ingestion_runs")
    )
    assert i < opened_at


def _refused(db, st, world, text):
    assert st.calls == [] and world.rows == world.rows_before
    ((job, _),) = _opened(db)
    assert job == "factors_cycle"
    ((_, status, error, _),) = _finishes(db)[-1:]
    assert status == "failed" and text in error
    assert not any(e == "write:mkt.factor_cycles" for e in db.events)


def test_a_date_before_the_newest_cycle_is_refused_and_booked(db, world):
    world.rows[DAY] = {"status": "ok", "attempts": 1, "stages": {}}
    world.rows_before = dict(world.rows)
    st = _Stages()
    assert _run(st, day=DAY - dt.timedelta(days=1)) == 1
    _refused(db, st, world, "before the newest cycle")
    assert list(world.rows) == [DAY]


def test_the_same_date_as_the_newest_cycle_is_allowed_and_a_later_one_runs(db, world):
    world.rows[DAY] = {"status": "ok", "attempts": 1, "stages": {}}
    st = _Stages()
    assert _run(st, day=DAY) == 0 and st.calls == []  # done: no-op, not a refusal
    later = DAY + dt.timedelta(days=1)
    world.session = later
    assert _run(st, day=later) == 0
    assert st.calls == ["miner", "screener", "trader"]
    assert world.rows[later]["status"] == "ok"


def test_a_date_after_the_latest_session_is_refused_before_anything_is_saved(db, world):
    world.rows_before = {}
    st = _Stages()
    assert _run(st, day=DAY + dt.timedelta(days=30)) == 1
    _refused(db, st, world, "after the latest session")
    assert world.saved == []


def test_a_date_without_bars_is_refused_before_anything_is_saved(db, world):
    world.rows_before = {}
    world.bars.discard(DAY - dt.timedelta(days=1))
    st = _Stages()
    assert _run(st, day=DAY - dt.timedelta(days=1)) == 1
    _refused(db, st, world, "no ohlcv_daily rows")
    assert world.saved == []


# R1: the cycle waits for the daily step and the EOD load
def test_the_default_day_waits_while_the_daily_step_has_not_written_it(db, world):
    world.daily_done = False
    st = _Stages()
    assert _run(st) == 0
    assert st.calls == [] and _opened(db) == [] and world.saved == []


def test_the_default_day_waits_while_an_ingest_job_is_running(db, world):
    world.ingesting = True
    st = _Stages()
    assert _run(st) == 0
    assert st.calls == [] and _opened(db) == [] and world.saved == []


def test_cycle_due_waits_for_the_daily_step_and_the_ingest(db, world):
    assert factor_cycle.cycle_due(db) == DAY
    world.daily_done = False
    assert factor_cycle.cycle_due(db) is None
    world.daily_done, world.ingesting = True, True
    assert factor_cycle.cycle_due(db) is None


def test_tick_runs_nothing_while_the_session_is_half_loaded(db, world, monkeypatch):
    ran = []
    monkeypatch.setattr(factor_cycle, "run_cycle", lambda *a, **k: ran.append(k))
    world.ingesting = True
    factor_cycle.tick(URL, log=lambda *a: None)
    assert ran == []
    world.ingesting = False
    factor_cycle.tick(URL, log=lambda *a: None)
    assert [k["day"] for k in ran] == [DAY]


def test_ready_checks_market_regime_and_running_ingest_jobs_in_sql(db, monkeypatch):
    calls = []
    monkeypatch.setattr(db, "execute", lambda sql, params=None: calls.append((sql, params)) or _Cursor(db))
    factor_cycle._daily_done(db, DAY)
    factor_cycle._ingest_running(db)
    text = " ".join(s for s, _ in calls)
    assert "mkt.market_regime" in text and "status = 'running'" in text
    assert "eod" in text and str(calls[-1][1]).count("flows_daily") == 1


# N1: an explicit --date equal to the latest session is gated like the default day
def test_an_explicit_date_equal_to_the_latest_session_waits_while_the_session_is_half_loaded(db, world):
    world.daily_done = False
    st = _Stages()
    assert _run(st, day=DAY) == 0
    assert st.calls == [] and _opened(db) == [] and world.saved == []
    world.daily_done, world.ingesting = True, True
    assert _run(st, day=DAY) == 0
    assert st.calls == [] and _opened(db) == [] and world.saved == []


def test_an_explicit_past_date_is_not_gated_by_the_load_state(db, world):
    world.daily_done = False  # only the latest session can be half loaded
    st = _Stages()
    assert _run(st, day=DAY - dt.timedelta(days=1)) == 0
    assert st.calls == ["miner", "screener", "trader"]


# S7: say why the watch waits, once per (day, reason)
def test_tick_logs_the_reason_once_per_day_and_reason(db, world):
    world.session = dt.date(2026, 3, 3)  # a day no other test uses: the memo is per process
    lines: list[str] = []
    log = lambda *a: lines.append(" ".join(str(x) for x in a))  # noqa: E731
    world.daily_done = False
    factor_cycle.tick(URL, log=log)
    factor_cycle.tick(URL, log=log)
    assert len([m for m in lines if "daily step has not run for 2026-03-03" in m]) == 1
    world.daily_done, world.ingesting = True, True
    factor_cycle.tick(URL, log=log)
    factor_cycle.tick(URL, log=log)
    assert len([m for m in lines if "an ingest job is still running" in m]) == 1
    assert len(lines) == 2


def test_the_lock_is_released_when_a_stage_crashes(db, world):
    st = _Stages(trader=[RuntimeError("x")])
    _run(st)
    assert world.unlocked == world.locks_taken == 1


# --- T7: trader stage -----------------------------------------------------------------------------
def _ffill(x):
    idx = np.where(np.isfinite(x), np.arange(x.shape[1]), 0)
    np.maximum.accumulate(idx, axis=1, out=idx)
    return np.take_along_axis(x, idx, axis=1)


_CTX: dict = {}


def trade_ctx() -> wf.Context:
    if "ctx" not in _CTX:
        pnl = pf_synth.make_panel(80, 300, 0)
        factors = {"FNET": parse("$fnet")}
        exch = pf_synth.exchanges(pnl)
        close = pnl.field("close")
        ceiling, floor = pf_sim.limit_flags(close, exch, P)
        _CTX["ctx"] = wf.Context(
            panel=pnl, factors=factors, series=factor_select.series_all(pnl, factors, P),
            info=pf_market.market_info(pnl, P), exchange=exch, adv=pf_sim.adv(pnl.field("value"), P),
            ceiling=ceiling, floor=floor, close_ff=_ffill(close),
        )  # fmt: skip
    return _CTX["ctx"]


def _d(pos: int) -> dt.date:
    return trade_ctx().panel.dates[pos].astype(dt.date)


PANEL_END_POS = 150
START_POS = 160


class _Trade:
    """Everything the trader reads, behind the seams; everything it writes, recorded."""

    def __init__(self, db, monkeypatch, *, books=None, state=(None, None, None), feedback=()):
        self.db = db
        self.upserts: list[tuple[str, tuple, tuple, list]] = []
        self.saved: list[tuple[dt.date, dict]] = []
        self.feedback_args: list = []
        ctx = trade_ctx()
        config = wf.grid(P)[0]
        self.books = books if books is not None else [
            {
                "backtest_id": 5, "use_regime": False, "choice": dataclasses.asdict(config),
                "panel_end": _d(PANEL_END_POS), "params": dataclasses.asdict(P),
                "picks": {5: [{"name": "FNET", "direction": 1, "rank_icir": 0.5}]},
            }
        ]  # fmt: skip
        self.config = config
        self.state = {"ctx": ctx}
        self.members = [("FNET", 1.0, 1)]
        mp = monkeypatch
        mp.setattr(pf_runner, "frozen_books", lambda conn: self.books, raising=False)
        mp.setattr(factor_cycle, "_book_state", lambda conn, bid: state)
        mp.setattr(
            factor_cycle,
            "_load_members",
            lambda conn, h, day: self.members,
        )
        mp.setattr(
            factor_cycle,
            "_fingerprint",
            lambda conn, panel_end: {"panel_end": str(panel_end), "sha": "abc", "n": 1},
        )
        mp.setattr(factor_cycle, "_last_validated", lambda conn: {"FNET": dt.date(2019, 1, 1)})
        mp.setattr(factor_cycle, "_skipped_sessions", lambda conn, day: [], raising=False)
        mp.setattr(factor_cycle, "_save_cycle", lambda conn, day, **f: self.saved.append((day, f)))
        self.feedback = list(feedback)

        def fb(*a, **k):
            self.feedback_args.append((a, k))
            return self.feedback

        mp.setattr(factor_cycle.paper, "feedback", fb)

        def upsert(conn, table, keys, cols, rows):
            self.upserts.append((table, tuple(keys), tuple(cols), rows))
            if rows:
                db.events.append(f"write:{table}")
            return len(rows)

        mp.setattr(factor_cycle.db, "_upsert", upsert)

    def run(self, pos: int, p=P) -> int:
        return factor_cycle.trade_stage(URL, _d(pos), self.state, p, TH, lambda *a: None)

    def book_rows(self):
        return [r for t, _, _, rows in self.upserts if t == "paper_book_daily" for r in rows]

    def flag_updates(self):
        return [(s, p) for s, p in self.db.calls if s.lower().startswith("update mkt.factors")]


def test_the_trader_refuses_a_session_on_or_before_the_frozen_panel_end_and_writes_nothing(db, monkeypatch):
    t = _Trade(db, monkeypatch, feedback=[{"factor": "FNET", "flagged": True}])
    for pos in (PANEL_END_POS - 3, PANEL_END_POS):
        assert t.run(pos) == 1
    assert t.book_rows() == [] and t.saved == [] and t.flag_updates() == []
    assert not any(e.startswith("write:") for e in db.events)
    assert [p[0] for p in _opened(db)] == ["factors_trade"] * 2
    assert all(f[1] == "failed" for f in _finishes(db))


def test_the_first_session_after_panel_end_is_accepted(db, monkeypatch):
    t = _Trade(db, monkeypatch)
    assert t.run(PANEL_END_POS + 1) == 0
    assert [r["d"] for r in t.book_rows()] == [_d(PANEL_END_POS + 1)]


def test_the_trader_refuses_when_params_differ_from_the_frozen_params(db, monkeypatch):
    t = _Trade(db, monkeypatch)
    drifted = dataclasses.replace(P, screen_top=P.screen_top + 1)
    assert t.run(START_POS, p=drifted) == 1
    assert t.book_rows() == [] and t.saved == [] and t.flag_updates() == []
    assert not any(e.startswith("write:") for e in db.events)


def test_the_trader_fails_when_there_is_no_frozen_book(db, monkeypatch):
    t = _Trade(db, monkeypatch, books=[])
    assert t.run(START_POS) == 1
    assert t.book_rows() == []


def test_the_trader_writes_only_sessions_after_the_last_stored_row(db, monkeypatch):
    last = START_POS + 5
    t = _Trade(db, monkeypatch, state=(_d(START_POS), _d(last), 10e9))
    assert t.run(last + 3) == 0
    rows = t.book_rows()
    assert [r["d"] for r in rows] == [_d(last + 1), _d(last + 2), _d(last + 3)]
    assert {r["backtest_id"] for r in rows} == {5}
    assert all(r["d"] > _d(PANEL_END_POS) for r in rows)
    assert all(np.isfinite(r["nav"]) and r["nav"] > 0 for r in rows)


def test_the_trader_writes_nothing_when_no_session_is_new(db, monkeypatch):
    last = START_POS + 5
    t = _Trade(db, monkeypatch, state=(_d(START_POS), _d(last), 10e9))
    assert t.run(last) == 1  # zero new rows is a failure (no zero-output success)
    assert t.book_rows() == []


def test_a_new_book_starts_on_its_first_cycle_day_at_nav0(db, monkeypatch):
    t = _Trade(db, monkeypatch)  # no stored rows
    assert t.run(START_POS) == 0
    (row,) = t.book_rows()
    assert row["d"] == _d(START_POS) and row["nav"] == pytest.approx(P.nav0)


def test_targets_are_recorded_on_decision_days_only(db, monkeypatch):
    t = _Trade(db, monkeypatch, state=(_d(START_POS), None, None))
    with_targets, without = 0, 0
    for pos in range(START_POS + 1, START_POS + 12):
        t.upserts.clear()
        assert t.run(pos) == 0
        last = t.book_rows()[-1]
        assert last["d"] == _d(pos)
        if last["targets"]:
            with_targets += 1
            assert all(int(v) > 0 for v in dict(last["targets"]).values())
        else:
            without += 1
    assert with_targets >= 1 and without >= 1  # R = 5: some days are decisions, most are not
    earlier = [r for r in t.book_rows()[:-1]]
    assert all(not r["targets"] for r in earlier)  # targets only on the session itself


def test_the_cycle_record_carries_versions_fingerprint_choice_regime_and_feedback(db, monkeypatch):
    fb = [{"factor": "FNET", "horizon": 5, "direction": 1, "realized": 0.2, "flagged": False}]
    t = _Trade(db, monkeypatch, state=(_d(START_POS), None, None), feedback=fb)
    pos = START_POS + 4
    assert t.run(pos) == 0
    ((day, rec),) = t.saved
    assert day == _d(pos)
    assert rec["model_version"] == MODEL_VERSION and rec["factors_version"] == FACTORS_VERSION
    assert rec["method_version"] == pf_runner.METHOD_VERSION
    assert rec["fingerprint"] == {"panel_end": str(_d(PANEL_END_POS)), "sha": "abc", "n": 1}
    assert rec["regime_state"] == trade_ctx().info.state[pos]
    assert rec["exposure_pct"] is not None
    assert rec["feedback"] == fb
    assert t.config.label() in json.dumps(rec["choice"], default=str)
    for key in ("ensemble", "book", "result"):
        assert rec[key], key
    json.dumps({k: rec[k] for k in ("ensemble", "choice", "book", "result", "feedback")}, default=str)


def test_an_equal_weight_choice_is_recorded_as_such(db, monkeypatch):
    t = _Trade(db, monkeypatch)
    t.books[0]["choice"] = None
    assert t.run(START_POS) == 0
    ((_, rec),) = t.saved
    assert "equal weight" in json.dumps(rec["choice"]).lower()


def test_a_flagged_factor_gets_review_requested_at(db, monkeypatch):
    fb = [
        {"factor": "FNET", "horizon": 5, "direction": 1, "realized": -0.1, "flagged": True},
        {"factor": "OTHER", "horizon": 5, "direction": 1, "realized": 0.1, "flagged": False},
    ]
    t = _Trade(db, monkeypatch, feedback=fb)
    pos = START_POS + 2
    assert t.run(pos) == 0
    ((sql, params),) = t.flag_updates()
    assert "review_requested_at" in sql and "name = ANY" in sql
    assert _d(pos) in params and ["FNET"] in [list(x) for x in params if isinstance(x, (list, tuple))]
    assert "OTHER" not in json.dumps(params, default=str)


def test_no_flagged_factor_means_no_update(db, monkeypatch):
    t = _Trade(db, monkeypatch, feedback=[{"factor": "FNET", "flagged": False}])
    assert t.run(START_POS + 2) == 0
    assert t.flag_updates() == []


def test_the_cycle_never_calls_run_backtest(db, monkeypatch):
    def boom(*a, **k):
        raise AssertionError("the cycle must not run a backtest")

    monkeypatch.setattr(pf_runner, "run_backtest", boom)
    monkeypatch.setattr(pf_runner, "_backtest", boom)
    t = _Trade(db, monkeypatch)
    assert t.run(START_POS + 1) == 0
    src = inspect.getsource(factor_cycle)
    assert "run_backtest" not in src and "_backtest(" not in src


def test_the_default_stages_are_miner_screener_trader():
    assert [n for n, _ in factor_cycle.STAGES] == ["miner", "screener", "trader"]
    assert all(callable(f) for _, f in factor_cycle.STAGES)


# --- T8: CLI --------------------------------------------------------------------------------------
class _Calls:
    def __init__(self, code):
        self.code, self.calls = code, []

    def __call__(self, url, **kw):
        self.calls.append((url, kw))
        return self.code


def test_cli_factors_cycle_passes_date_and_returns_the_runs_exit_code(db, monkeypatch):
    rec = _Calls(0)
    monkeypatch.setattr(factor_cycle, "run_cycle", rec)
    assert cli.main(["factors", "cycle"]) == 0
    ((url, kw),) = rec.calls
    assert url == URL and kw["day"] is None

    rec.calls.clear()
    assert cli.main(["factors", "cycle", "--date", "2026-11-10"]) == 0
    ((_, kw),) = rec.calls
    assert kw["day"] == dt.date(2026, 11, 10)

    monkeypatch.setattr(factor_cycle, "run_cycle", _Calls(1))
    assert cli.main(["factors", "cycle"]) == 1


@pytest.mark.parametrize("bad", [["--date", "not-a-date"], ["--date", "2026-13-40"], ["--date"]])
def test_cli_factors_cycle_rejects_a_bad_date(db, monkeypatch, bad):
    rec = _Calls(0)
    monkeypatch.setattr(factor_cycle, "run_cycle", rec)
    with pytest.raises(SystemExit) as e:
        cli.main(["factors", "cycle", *bad])
    assert e.value.code not in (0, None)
    assert rec.calls == []


def test_cli_factors_help_lists_cycle(db, capsys):
    with pytest.raises(SystemExit):
        cli.main(["factors", "--help"])
    assert "cycle" in capsys.readouterr().out


# --- R4 / R5 -------------------------------------------------------------------------------------
def test_feedback_reads_the_stored_ensemble_of_the_session_only(db, monkeypatch):
    t = _Trade(db, monkeypatch, state=(_d(START_POS), None, None))
    asked = []
    monkeypatch.setattr(
        factor_cycle, "_load_members", lambda conn, h, day: asked.append((h, day)) or t.members
    )
    assert t.run(START_POS + 2) == 0
    assert asked == [(5, _d(START_POS + 2))]


def test_a_horizon_without_a_stored_ensemble_is_skipped_and_noted(db, monkeypatch):
    t = _Trade(db, monkeypatch, state=(_d(START_POS), None, None))
    t.members = []
    assert t.run(START_POS + 2) == 0
    ((_, rec),) = t.saved
    assert "no stored ensemble" in rec["notes"] and "horizon 5" in rec["notes"]
    (((_, members, *_), _),) = t.feedback_args
    assert [m[0] for m in members] == ["FNET"]  # only the frozen picks remain


@pytest.mark.parametrize("picks", [{}, {5: []}, {"5": [{"name": "GONE", "direction": 1}]}])
def test_the_trader_fails_when_no_frozen_pick_survives(db, monkeypatch, picks):
    t = _Trade(db, monkeypatch)
    t.books[0]["picks"] = picks
    assert t.run(START_POS) == 1
    assert t.book_rows() == [] and t.saved == [] and t.flag_updates() == []
    assert _finishes(db)[-1][1] == "failed"


def test_skipped_picks_are_noted_when_some_survive(db, monkeypatch):
    t = _Trade(db, monkeypatch, state=(_d(START_POS), None, None))
    t.books[0]["picks"] = {5: [{"name": "FNET", "direction": 1}, {"name": "GONE", "direction": 1}]}
    assert t.run(START_POS + 2) == 0
    assert "skipped factors GONE" in t.saved[0][1]["notes"]


def test_a_cycle_after_a_gap_notes_the_skipped_sessions(db, monkeypatch):
    # seam named by the test: _skipped_sessions(conn, day) -> sessions after the newest earlier cycle,
    # before `day`, with bars but no cycle row (oldest first)
    t = _Trade(db, monkeypatch, state=(_d(START_POS), None, None))
    gap = [_d(START_POS), _d(START_POS + 1)]
    monkeypatch.setattr(factor_cycle, "_skipped_sessions", lambda conn, day: gap, raising=False)
    assert t.run(START_POS + 2) == 0
    notes = t.saved[0][1]["notes"] or ""
    assert f"no cycle for: {gap[0]}, {gap[1]}" in notes


def test_a_cycle_without_a_gap_has_no_skipped_session_note(db, monkeypatch):
    t = _Trade(db, monkeypatch, state=(_d(START_POS), None, None))
    assert t.run(START_POS + 2) == 0
    assert "no cycle for" not in (t.saved[0][1]["notes"] or "")
