"""pf_runner: `factors screen` (T19) and `factors backtest` (T20), DB-free.

`pf_runner.load_context` (the only SQL reader) is monkeypatched to return a `Context` built from a
pf_synth panel, `db._upsert` is replaced by a recorder, and psycopg's connection by a stub that has
only the methods a real psycopg connection has: `execute`, `cursor()` (whose cursor has
`execute` / `executemany` / `fetchone` / `fetchall`), `commit`, `rollback`, and the context-manager
protocol. The connection itself has NO `executemany` (task 1 shipped a bug because its stub did).
"""

import dataclasses
import datetime as dt
import json
import math
import re

import numpy as np
import pf_synth
import pytest

from horsemoon_analytics import (
    FACTORS_VERSION,
    factor_select,
    pf_market,
    pf_params,
    pf_report,
    pf_runner,
    pf_sim,
)
from horsemoon_analytics import __main__ as cli
from horsemoon_analytics import pf_walkforward as wf
from horsemoon_analytics.factor_dsl import parse
from horsemoon_analytics.factor_eval import Thresholds
from horsemoon_analytics.panel import FIELDS, Panel

URL = "postgresql://stub/none"
TH = Thresholds(0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0)  # permissive: the planted $fnet always passes
P = pf_params.Params(
    train_sessions=150, test_sessions=60, step_sessions=60, holdout_sessions=80, min_test_sessions=40,
    suitability_sessions=60, paper_suitability_sessions=10,
    grid_top_k=(5,), grid_horizons=(5,), screen_top=5, grid_schedule=((5, 5),),
)  # fmt: skip
P_SCREEN = dataclasses.replace(P, grid_horizons=(5, 10, 20))
STATES = {"confirmed_uptrend", "uptrend_pressure", "correction", "downtrend"}


# --- contexts (built once; every test reads them) -------------------------------------------------
def _ffill(x: np.ndarray) -> np.ndarray:
    idx = np.where(np.isfinite(x), np.arange(x.shape[1]), 0)
    np.maximum.accumulate(idx, axis=1, out=idx)
    return np.take_along_axis(x, idx, axis=1)


def _context(pnl: Panel, factors: dict, p: pf_params.Params) -> wf.Context:
    exch = pf_synth.exchanges(pnl)
    close = pnl.field("close")
    ceiling, floor = pf_sim.limit_flags(close, exch, p)
    return wf.Context(
        panel=pnl,
        factors=factors,
        series=factor_select.series_all(pnl, factors, p),
        info=pf_market.market_info(pnl, p),
        exchange=exch,
        adv=pf_sim.adv(pnl.field("value"), p),
        ceiling=ceiling,
        floor=floor,
        close_ff=_ffill(close),
    )


FNET = {"FNET": parse("$fnet")}
MIXED = {"FNET": parse("$fnet"), "PE": parse("$pe")}
_CACHE: dict = {}


def _cached(key, build):
    if key not in _CACHE:
        _CACHE[key] = build()
    return _CACHE[key]


def screen_ctx() -> wf.Context:
    return _cached("screen", lambda: _context(pf_synth.make_panel(80, 300, 0), FNET, P_SCREEN))


def bt_ctx() -> wf.Context:
    return _cached("bt", lambda: _context(pf_synth.make_panel(80, 500, 0), MIXED, P))


def short_ctx() -> wf.Context:  # 200 sessions: fewer than train 150 + min_test 40 + hold-out 80 = 270
    return _cached("short", lambda: _context(pf_synth.make_panel(80, 200, 0), MIXED, P))


def dead_ctx(n_dates: int) -> wf.Context:  # `$fnet` is all-NaN: the only factor is not evaluable anywhere
    def build():
        pnl = pf_synth.make_panel(80, n_dates, 0)
        nan = np.full_like(pnl.field("fnet"), np.nan)
        return _context(dataclasses.replace(pnl, fields={**pnl.fields, "fnet": nan}), FNET, P_SCREEN)

    return _cached(("dead", n_dates), build)


def nobench_ctx() -> wf.Context:
    return _cached("nobench", lambda: _context(pf_synth.make_panel(80, 300, 0, bench=False), FNET, P_SCREEN))


def empty_ctx() -> wf.Context:
    pnl = Panel(
        symbols=(),
        dates=np.array([], dtype="datetime64[D]"),
        fields={name: np.empty((0, 0)) for name in FIELDS},
        universe=np.empty((0, 0), dtype=bool),
        bench=np.empty(0),
    )
    z = np.empty(0)
    info = pf_market.MarketInfo(
        dates=pnl.dates, trend=z, volatility=z, correlation=z, breadth=z, state=(), exposure=z
    )
    e = np.empty((0, 0))
    return wf.Context(
        panel=pnl, factors={}, series={}, info=info, exchange=(), adv=e,
        ceiling=e.astype(bool), floor=e.astype(bool), close_ff=e,
    )  # fmt: skip


def _loaded(ctx: wf.Context, **kw) -> pf_runner.LoadedContext:
    """The same context as the real loader returns it (with its extra fields)."""
    return pf_runner.LoadedContext(**{f.name: getattr(ctx, f.name) for f in dataclasses.fields(ctx)}, **kw)


def _day(ctx, pos) -> dt.date:
    return ctx.panel.dates[pos].astype(dt.date)


# --- DB-free connection stub --------------------------------------------------------------------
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
    """Records every statement and an ordered event list ("commit", "rollback", "finish", "write:<table>").
    Answers INSERT INTO ingestion_runs with id 7 and INSERT INTO portfolio_backtests with 101, 102, ..."""

    def __init__(self):
        self.calls: list[tuple[str, object]] = []
        self.events: list[str] = []
        self.read_only = False
        self.bt_ids: list[int] = []
        self.holdout_ids: list[int] = []  # ids a "kind = 'holdout'" look-up finds (earlier hold-out runs)

    def record(self, sql, params):
        s = " ".join(str(sql).split())
        self.calls.append((s, params))
        low = s.lower()
        if low.startswith("insert into mkt.ingestion_runs"):
            return [(7,)]
        if low.startswith("select id from mkt.portfolio_backtests"):
            return [(i,) for i in self.holdout_ids]
        if low.startswith("update mkt.ingestion_runs"):
            self.events.append("finish")
        elif re.match(r"insert into mkt\.portfolio_backtests\b", low):
            self.bt_ids.append(101 + len(self.bt_ids))
            self.events.append("write:portfolio_backtests")
            return [(self.bt_ids[-1],)]
        elif low.startswith(("insert", "update", "delete")):
            self.events.append("write:" + s.split()[2])
        return []

    def execute(self, sql, params=None):  # psycopg: Connection.execute returns a cursor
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


def _install(monkeypatch, cls=None) -> _Db:
    stub = (cls or _Db)()
    monkeypatch.setenv("ANALYTICS_DATABASE_URL", URL)
    monkeypatch.setattr("psycopg.connect", lambda *a, **k: stub)
    return stub


@pytest.fixture
def db(monkeypatch):
    return _install(monkeypatch)


def _flat(x):
    if isinstance(x, dict):
        x = list(x.values())
    if isinstance(x, (list, tuple, set)):
        return [leaf for item in x for leaf in _flat(item)]
    return [x]


def _capture_upserts(monkeypatch, db):
    """Replace db._upsert with a recorder of (table, keys, cols, rows); every call is also a write event."""
    seen = []

    def fake(conn, table, keys, cols, rows):
        seen.append((table, tuple(keys), tuple(cols), rows))
        if rows:
            db.events.append(f"write:{table}")
        return len(rows)

    monkeypatch.setattr(pf_runner.db, "_upsert", fake)
    return seen


def _rows(seen, table):
    return [r for t, _, _, rows in seen if t == table for r in rows]


def _opened(db):
    return [p for s, p in db.calls if s.upper().startswith("INSERT INTO MKT.INGESTION_RUNS")]


def _finishes(db):
    return [p for s, p in db.calls if s.lower().startswith("update mkt.ingestion_runs")]


def _booked_once(db, job):
    opened = _opened(db)
    assert len(opened) == 1 and job in _flat(opened[0]), f"expected exactly one {job} run, got {opened}"
    assert len(_finishes(db)) == 1, "the run must be closed exactly once"
    return _finishes(db)[0]  # (rows, status, error, id)


def _failed_once(db, job, *needles):
    rows, status, error, rid = _booked_once(db, job)
    assert status == "failed" and rid == 7
    assert error, "a failed run carries the cause in `error`"
    for needle in needles:
        assert re.search(needle, error, re.I), f"{needle!r} not in error {error!r}"
    return rows, error


def _nothing_written(db, seen):
    assert seen == []
    assert [e for e in db.events if e.startswith("write")] == []


def _no_nan(rows):
    for r in rows:
        for k, v in r.items():
            assert not (isinstance(v, float) and math.isnan(v)), f"{k} is NaN in {r}"


def _screen(monkeypatch, db, ctx, **kw):
    seen_ctx = []

    def fake_load(conn, *, end, p, log, statuses=None):
        seen_ctx.append({"end": end, "p": p, "statuses": statuses})
        return ctx

    monkeypatch.setattr(pf_runner, "load_context", fake_load)
    ups = _capture_upserts(monkeypatch, db)
    lines: list[str] = []
    kw.setdefault("th", TH)
    kw.setdefault("p", P_SCREEN)
    code = pf_runner.run_screen(URL, log=lines.append, **kw)
    return code, "\n".join(lines), ups, seen_ctx


# ===================================================================================================
# T19 -- factors screen
# ===================================================================================================
def test_screen_stores_market_info_and_the_ensemble_for_each_horizon_and_prints_the_top_names(
    db, monkeypatch
):
    ctx = screen_ctx()
    pos = len(ctx.panel.dates) - 1
    day = _day(ctx, pos)
    code, out, ups, _ = _screen(monkeypatch, db, ctx)
    assert code == 0

    # market_info_daily: one row for the latest session, equal to what the context computed there
    assert {t for t, *_ in ups} == {"market_info_daily", "factor_ensemble_daily"}
    (mi,) = _rows(ups, "market_info_daily")
    table, keys, cols, _ = next(u for u in ups if u[0] == "market_info_daily")
    assert (
        keys == ("d",) and set(cols) <= set(mi) and {"d", "trend", "volatility", "correlation"} <= set(cols)
    )
    assert {"breadth", "regime_state", "exposure_pct", "factors_version"} <= set(cols)
    assert mi["d"] == day and mi["factors_version"] == FACTORS_VERSION
    info = ctx.info
    assert mi["trend"] == pytest.approx(float(info.trend[pos])) and 0.0 < mi["trend"] < 1.0
    assert mi["regime_state"] == info.state[pos] and mi["regime_state"] in STATES | {None}
    exp = info.exposure[pos]
    assert mi["exposure_pct"] == (None if math.isnan(exp) else round(float(exp)))
    _no_nan([mi])

    # factor_ensemble_daily: the single planted factor, once per horizon, positive direction, weight 1
    table, keys, cols, _ = next(u for u in ups if u[0] == "factor_ensemble_daily")
    assert keys == ("d", "horizon", "factor")
    rows = _rows(ups, "factor_ensemble_daily")
    assert all(set(cols) <= set(r) for r in rows)
    assert {"weight", "direction", "suitability", "rank_icir", "train_start", "train_end"} <= set(cols)
    assert {r["horizon"] for r in rows} == {5, 10, 20}
    assert len({(r["d"], r["horizon"], r["factor"]) for r in rows}) == len(rows)
    train_start = _day(ctx, pos - P_SCREEN.train_sessions + 1)
    for r in rows:
        assert (r["d"], r["factor"], r["direction"]) == (day, "FNET", 1)
        assert r["weight"] == pytest.approx(1.0) and r["suitability"] > 0 and r["rank_icir"] > 0
        assert (r["train_start"], r["train_end"], r["factors_version"]) == (train_start, day, FACTORS_VERSION)
    _no_nan(rows)

    # the run is booked ok once, rows = what was written
    written = 1 + len(rows)
    assert _booked_once(db, "factors_screen") == (written, "ok", None, 7)
    assert "commit" in db.events[db.events.index("write:market_info_daily") :]

    # the report: market line, the ensemble per horizon, and the top names by composite score
    assert re.search(r"trend", out, re.I) and re.search(r"β|beta|exposure", out, re.I)
    assert out.count("FNET") >= 3 and re.search(r"top", out, re.I)
    fnet = ctx.panel.field("fnet")[:, pos]
    inside = np.where(ctx.panel.universe[:, pos])[0]
    order = inside[np.argsort(-fnet[inside])]
    for i in order[: P_SCREEN.screen_top]:
        assert ctx.panel.symbols[i] in out
    assert ctx.panel.symbols[order[-1]] not in out  # only screen_top names are listed


def test_screen_at_an_earlier_session_stores_that_date_and_asks_the_loader_for_it(db, monkeypatch):
    ctx = screen_ctx()
    day = _day(ctx, 250)
    code, _, ups, seen = _screen(monkeypatch, db, ctx, day=day)
    assert code == 0
    assert seen[0]["end"] == day and seen[0]["p"] == P_SCREEN
    assert {r["d"] for r in _rows(ups, "market_info_daily") + _rows(ups, "factor_ensemble_daily")} == {day}
    (mi,) = _rows(ups, "market_info_daily")
    assert mi["trend"] == pytest.approx(float(ctx.info.trend[250]))
    assert {r["train_end"] for r in _rows(ups, "factor_ensemble_daily")} == {day}


def test_screen_with_one_horizon_stores_only_that_horizon(db, monkeypatch):
    code, _, ups, _ = _screen(monkeypatch, db, screen_ctx(), horizon=10)
    assert code == 0
    assert {r["horizon"] for r in _rows(ups, "factor_ensemble_daily")} == {10}
    assert len(_rows(ups, "market_info_daily")) == 1
    assert _booked_once(db, "factors_screen")[1:3] == ("ok", None)


def test_screen_on_a_non_session_date_fails_and_writes_nothing(db, monkeypatch):
    ctx = screen_ctx()
    sat = _day(ctx, 200)
    sat += dt.timedelta(days=(5 - sat.weekday()) % 7)  # the Saturday after a session
    assert np.datetime64(sat, "D") not in ctx.panel.dates
    code, out, ups, _ = _screen(monkeypatch, db, ctx, day=sat)
    assert code == 1 and out
    _nothing_written(db, ups)
    _failed_once(db, "factors_screen", str(sat), "session")


def test_screen_too_early_in_the_history_fails_and_writes_nothing(db, monkeypatch):
    ctx = screen_ctx()
    code, _, ups, _ = _screen(monkeypatch, db, ctx, day=_day(ctx, 50))  # < min_eval_days labelled dates
    assert code == 1
    _nothing_written(db, ups)
    _failed_once(db, "factors_screen")


@pytest.mark.parametrize("ctx_name", ["empty", "no_vnindex"])
def test_screen_with_an_empty_panel_fails(db, monkeypatch, ctx_name):
    ctx = empty_ctx() if ctx_name == "empty" else nobench_ctx()
    code, out, ups, _ = _screen(monkeypatch, db, ctx)
    assert code == 1 and out
    _nothing_written(db, ups)
    _failed_once(db, "factors_screen", r"empty|VNINDEX|benchmark")


def test_screen_with_no_evaluable_factor_fails_and_writes_nothing(db, monkeypatch):
    code, out, ups, _ = _screen(monkeypatch, db, dead_ctx(300))
    assert code == 1 and out
    _nothing_written(db, ups)
    _failed_once(db, "factors_screen", "evaluable")


def test_screen_with_no_pick_at_one_horizon_writes_the_rest_and_fails_naming_it(db, monkeypatch):
    real = factor_select.select

    def select(*a, **k):
        sel = real(*a, **k)
        return dataclasses.replace(sel, picks=()) if sel.horizon == 20 else sel

    monkeypatch.setattr(factor_select, "select", select)
    monkeypatch.setattr(pf_runner, "select", select, raising=False)
    code, out, ups, _ = _screen(monkeypatch, db, screen_ctx())
    assert code == 1 and out
    assert len(_rows(ups, "market_info_daily")) == 1  # market information is still stored
    assert {r["horizon"] for r in _rows(ups, "factor_ensemble_daily")} == {5, 10}
    rows, error = _failed_once(db, "factors_screen", r"\b20\b")
    assert rows == 1 + len(_rows(ups, "factor_ensemble_daily"))  # `rows` = what was written
    assert "commit" in db.events[db.events.index("write:market_info_daily") :]


def test_screen_with_every_member_suspended_stores_zero_weights_and_exits_0(db, monkeypatch):
    p = dataclasses.replace(P_SCREEN, suit_theta=10.0)  # |suitability| >= theta never holds: weight 0
    code, out, ups, _ = _screen(monkeypatch, db, screen_ctx(), p=p)
    assert code == 0
    rows = _rows(ups, "factor_ensemble_daily")
    assert {r["horizon"] for r in rows} == {5, 10, 20} and {r["factor"] for r in rows} == {"FNET"}
    assert {r["weight"] for r in rows} == {0.0}
    assert len(_rows(ups, "market_info_daily")) == 1
    assert "cash" in out.lower() and not re.search(r"\bS\d{3}\b", out)  # no name is ranked
    assert _booked_once(db, "factors_screen") == (1 + len(rows), "ok", None, 7)


def test_screen_books_a_failure_and_re_raises(db, monkeypatch):
    def boom(conn, *, end, p, log, statuses=None):
        raise RuntimeError("db went away")

    monkeypatch.setattr(pf_runner, "load_context", boom)
    ups = _capture_upserts(monkeypatch, db)
    with pytest.raises(RuntimeError, match="db went away"):
        pf_runner.run_screen(URL, th=TH, p=P_SCREEN, log=lambda _: None)
    _nothing_written(db, ups)
    rows, error = _failed_once(db, "factors_screen", "db went away")
    assert rows == 0


# --- CLI: screen ---------------------------------------------------------------------------------
class _Calls:
    def __init__(self, code=0):
        self.code = code
        self.calls = []

    def __call__(self, url, **kw):
        self.calls.append((url, kw))
        return self.code


def test_cli_factors_screen_passes_date_and_horizon(db, monkeypatch):
    rec = _Calls(0)
    monkeypatch.setattr(pf_runner, "run_screen", rec)
    assert cli.main(["factors", "screen"]) == 0
    ((url, kw),) = rec.calls
    assert url == URL and kw["day"] is None and kw["horizon"] is None

    rec.calls.clear()
    assert cli.main(["factors", "screen", "--date", "2026-11-10", "--horizon", "10"]) == 0
    ((_, kw),) = rec.calls
    assert kw["day"] == dt.date(2026, 11, 10) and kw["horizon"] == 10


def test_cli_factors_screen_returns_the_exit_code_of_the_run(db, monkeypatch):
    monkeypatch.setattr(pf_runner, "run_screen", _Calls(1))
    assert cli.main(["factors", "screen"]) == 1


@pytest.mark.parametrize("bad", [["--date", "not-a-date"], ["--horizon", "7"], ["--horizon", "x"]])
def test_cli_factors_screen_rejects_bad_arguments(db, monkeypatch, bad):
    rec = _Calls(0)
    monkeypatch.setattr(pf_runner, "run_screen", rec)
    with pytest.raises(SystemExit) as e:
        cli.main(["factors", "screen", *bad])
    assert e.value.code not in (0, None)
    assert rec.calls == []


def test_cli_factors_help_lists_screen_and_its_options(db, capsys):
    with pytest.raises(SystemExit) as e:
        cli.main(["factors", "--help"])
    assert e.value.code == 0
    assert "screen" in capsys.readouterr().out
    with pytest.raises(SystemExit) as e:
        cli.main(["factors", "screen", "--help"])
    out = capsys.readouterr().out
    assert e.value.code == 0 and "--date" in out and "--horizon" in out


# ===================================================================================================
# T20 -- factors backtest
# ===================================================================================================
def _backtest(monkeypatch, db, ctx, **kw):
    seen_ctx = []

    def fake_load(conn, *, end, p, log, statuses=None):
        seen_ctx.append({"end": end, "p": p, "statuses": statuses})
        return ctx

    monkeypatch.setattr(pf_runner, "load_context", fake_load)
    ups = _capture_upserts(monkeypatch, db)
    lines: list[str] = []
    kw.setdefault("th", TH)
    kw.setdefault("p", P)
    code = pf_runner.run_backtest(URL, log=lines.append, **kw)
    return code, "\n".join(lines), ups, seen_ctx


def _inserts(db):
    """Params of every INSERT INTO mkt.portfolio_backtests, in execution order."""
    return [p for s, p in db.calls if re.match(r"insert into mkt\.portfolio_backtests\b", s.lower())]


def _json_leaves(params):
    """Every JSON document handed to the INSERT (psycopg Jsonb wrappers, or pre-dumped strings); a NaN
    token in a string document is an error: Postgres jsonb rejects NaN."""
    docs = []
    for leaf in _flat(params):
        if hasattr(leaf, "obj"):
            docs.append(leaf.obj)
        elif isinstance(leaf, str) and leaf[:1] in "{[":

            def bad(tok):
                raise AssertionError(f"{tok} in a JSON document sent to jsonb")

            docs.append(json.loads(leaf, parse_constant=bad))
    return docs


def _walk(x):
    if isinstance(x, dict):
        for v in x.values():
            yield from _walk(v)
    elif isinstance(x, (list, tuple)):
        for v in x:
            yield from _walk(v)
    else:
        yield x


def _expected_windows(ctx, first=0, p=P):
    tuned, hold = wf.folds(ctx.panel.dates, first, p)
    dates = ctx.panel.dates.astype(dt.date)
    oos = [dates[i] for f in tuned for i in range(f.test[0], f.test[1] + 1)]
    ho = [dates[i] for i in range(hold.test[0], hold.test[1] + 1)]
    return oos, ho


def _spy_run_fold(monkeypatch) -> list[int]:
    """Fold indexes `run_fold` is called with, in order (-1 is the hold-out)."""
    seen: list[int] = []
    real = wf.run_fold

    def spy(*a, **k):
        seen.extend(x.index for x in a if isinstance(x, wf.Fold))
        return real(*a, **k)

    monkeypatch.setattr(wf, "run_fold", spy)
    return seen


def _docs(params) -> tuple[dict, dict]:
    """(config, metrics) JSON documents of one INSERT INTO mkt.portfolio_backtests."""
    docs = _json_leaves(params)
    cfg = next(d for d in docs if isinstance(d, dict) and "folds" in d)
    met = next(d for d in docs if isinstance(d, dict) and "portfolio" in d)
    return cfg, met


def _kind(params) -> str:
    (kind,) = [x for x in _flat(params) if x in ("walk_forward", "holdout")]
    return kind


def _unparseable_of(cfg: dict):
    """R17 names the skipped factors in the stored config: `config.unparseable` (plan) or inside
    `config.factor_set` (brief); either spelling is accepted, absent or empty means none."""
    return cfg.get("unparseable") or cfg.get("factor_set", {}).get("unparseable") or []


def test_backtest_without_holdout_writes_no_holdout_row_and_never_runs_the_holdout_fold(db, monkeypatch):
    ctx = bt_ctx()
    folds_run = _spy_run_fold(monkeypatch)
    code, out, ups, seen = _backtest(monkeypatch, db, ctx)
    assert code == 0
    assert seen[0]["p"] == P
    assert folds_run and -1 not in folds_run  # the hold-out fold is never simulated
    assert re.search(r"hold-?out: not run", out, re.I)

    # two portfolio_backtests rows: walk_forward for the full-exposure and the regime-scaled variant
    ins = _inserts(db)
    assert len(ins) == 2
    variants = []
    for params in ins:
        flat = _flat(params)
        assert 7 in flat and FACTORS_VERSION in flat  # run_id groups the rows of one run
        assert _kind(params) == "walk_forward" and P.suitability_sessions in flat
        cfg, metrics = _docs(params)
        variants.append(cfg["use_regime"])
        assert {"portfolio", "vnindex", "equal_weight"} <= set(metrics)
    assert sorted(variants) == [False, True]

    # windows: only the chained out-of-sample span
    oos, ho = _expected_windows(ctx)
    for params in ins:
        assert oos[0] in _flat(params) and oos[-1] in _flat(params)

    # NAV rows: only that table is upserted, keyed by the ids the INSERT ... RETURNING gave back
    assert {t for t, *_ in ups} == {"portfolio_backtest_nav"}
    _, keys, cols, _ = ups[0]
    assert keys == ("backtest_id", "d")
    assert {"backtest_id", "d", "nav", "bench_nav", "ew_nav", "gross", "n_names"} <= set(cols)
    nav = _rows(ups, "portfolio_backtest_nav")
    assert all(set(cols) <= set(r) for r in nav)
    _no_nan(nav)
    assert db.bt_ids == [101, 102] and {r["backtest_id"] for r in nav} == set(db.bt_ids)
    assert len({(r["backtest_id"], r["d"]) for r in nav}) == len(nav)
    for r in nav:
        assert isinstance(r["d"], dt.date) and r["nav"] > 0
    for bid in db.bt_ids:
        got = sorted(r["d"] for r in nav if r["backtest_id"] == bid)
        assert got == oos  # no gaps, no overlap, and not one hold-out session
    assert not {r["d"] for r in nav} & set(ho)

    # one transaction: all writes, then exactly one commit, then the run is closed ok
    ev = db.events
    first = next(i for i, e in enumerate(ev) if e.startswith("write"))
    last = max(i for i, e in enumerate(ev) if e.startswith("write"))
    commits = [i for i in range(first, ev.index("finish")) if ev[i] == "commit"]
    assert len(commits) == 1 and commits[0] > last and "rollback" not in ev
    assert _booked_once(db, "factors_backtest") == (2 + len(nav), "ok", None, 7)
    assert out and "survivorship" in out.lower()  # the report was printed


def test_backtest_with_holdout_stores_the_holdout_rows_for_both_exposure_variants(db, monkeypatch):
    ctx = bt_ctx()
    folds_run = _spy_run_fold(monkeypatch)
    code, out, ups, _ = _backtest(monkeypatch, db, ctx, holdout=True)
    assert code == 0
    assert -1 in folds_run  # the hold-out fold ran

    ins = _inserts(db)
    assert len(ins) == 4
    got = sorted((_kind(params), _docs(params)[0]["use_regime"]) for params in ins)
    assert got == [("holdout", False), ("holdout", True), ("walk_forward", False), ("walk_forward", True)]

    oos, ho = _expected_windows(ctx)
    nav = _rows(ups, "portfolio_backtest_nav")
    _no_nan(nav)
    assert db.bt_ids == [101, 102, 103, 104]
    for params, bid in zip(ins, db.bt_ids, strict=True):
        days = sorted(r["d"] for r in nav if r["backtest_id"] == bid)
        assert days == (oos if _kind(params) == "walk_forward" else ho)
    assert max(oos) < min(ho)  # the hold-out is after every tuned fold
    assert not re.search(r"hold-?out: not run", out, re.I)

    # still one booking and one data commit: all writes, then exactly one commit, then the run is closed ok
    # (db._start_run / _finish_run commit the run row on their own)
    ev = db.events
    first = next(i for i, e in enumerate(ev) if e.startswith("write"))
    last = max(i for i, e in enumerate(ev) if e.startswith("write"))
    commits = [i for i in range(first, ev.index("finish")) if ev[i] == "commit"]
    assert len(commits) == 1 and commits[0] > last and "rollback" not in ev
    assert _booked_once(db, "factors_backtest") == (4 + len(nav), "ok", None, 7)


def test_backtest_rows_carry_method_version_2_the_exposure_variant_and_the_per_fold_choice(db, monkeypatch):
    ctx = bt_ctx()
    code, _, _, _ = _backtest(monkeypatch, db, ctx, holdout=True)
    assert code == 0 and pf_runner.METHOD_VERSION == 2
    tuned, _ = wf.folds(ctx.panel.dates, 0, P)
    methods = {"topk", "exclude_bottom", "tilt"}
    seen = set()
    for params in _inserts(db):
        cfg, metrics = _docs(params)
        assert cfg["method_version"] == 2 and isinstance(cfg["use_regime"], bool)
        seen.add((_kind(params), cfg["use_regime"]))
        grid = cfg["grid"]  # the configs the choice was made from, as labels
        assert grid and all(isinstance(g, str) and g for g in grid) and len(set(grid)) == len(grid)
        folds = cfg["folds"]
        assert len(folds) == (1 if _kind(params) == "holdout" else len(tuned))
        for f in folds:
            ch, reason = f["choice"], f["reason"]
            assert isinstance(reason, str)
            if ch is None:  # no config with a positive train IR: the equal-weight book, with its reason
                assert reason.startswith("equal weight")
            else:
                assert reason.startswith("chosen")
                assert ch["construction"]["method"] in methods
                assert ch["rebalance_every"] > 0 and ch["horizon"] > 0
            assert isinstance(f["families"], dict) and set(f["families"]) <= methods
        # the stored metrics carry the active metrics against equal weight, and one entry per family
        for key in ("information_ratio", "tracking_error", "excess_return"):
            assert key in metrics["portfolio"], key
        assert isinstance(metrics["families"], dict) and metrics["families"]
        assert set(metrics["families"]) <= methods
    assert seen == {
        ("walk_forward", False), ("walk_forward", True), ("holdout", False), ("holdout", True),
    }  # fmt: skip


def test_a_dry_run_with_the_holdout_is_refused(db, monkeypatch):
    real = pf_runner.run_backtest
    # the CLI: argparse error, exit 2, the runner is never called
    rec = _Calls(0)
    monkeypatch.setattr(pf_runner, "run_backtest", rec)
    with pytest.raises(SystemExit) as e:
        cli.main(["factors", "backtest", "--dry-run", "--holdout"])
    assert e.value.code == 2 and rec.calls == []
    # the runner called directly: it fails before reading or running anything and books nothing
    monkeypatch.setattr(pf_runner, "run_backtest", real)
    folds_run = _spy_run_fold(monkeypatch)
    code, out, ups, seen = _backtest(monkeypatch, db, bt_ctx(), dry_run=True, holdout=True)
    assert code == 1 and "holdout" in out.lower().replace("-", "")
    assert seen == [] and folds_run == []
    _nothing_written(db, ups)
    assert _opened(db) == [] and _finishes(db) == [] and _inserts(db) == []


def test_backtest_replaces_nav0_with_the_nav_option(db, monkeypatch):
    code, _, ups, seen = _backtest(monkeypatch, db, bt_ctx(), nav=5e9)
    assert code == 0 and seen[0]["p"].nav0 == 5e9
    assert seen[0]["p"] == dataclasses.replace(P, nav0=5e9)
    assert _rows(ups, "portfolio_backtest_nav")


def test_backtest_passes_end_to_the_loader(db, monkeypatch):
    ctx = bt_ctx()
    end = _day(ctx, 480)
    _, _, _, seen = _backtest(monkeypatch, db, ctx, end=end, dry_run=True)
    assert seen[0]["end"] == end


def test_backtest_starts_at_the_first_session_on_or_after_start(db, monkeypatch):
    ctx = bt_ctx()
    start = _day(ctx, 19) + dt.timedelta(days=1)  # after session 19: the first session >= it is 20
    code, _, ups, _ = _backtest(monkeypatch, db, ctx, start=start)
    assert code == 0
    oos, ho = _expected_windows(ctx, first=20)
    got = sorted({r["d"] for r in _rows(ups, "portfolio_backtest_nav")})
    assert got == sorted(set(oos))  # no hold-out unless asked for
    assert oos[0] > _day(ctx, 20 + P.train_sessions - 1)


def test_backtest_dry_run_books_nothing_and_writes_nothing(db, monkeypatch):
    ctx = bt_ctx()
    code, out, ups, _ = _backtest(monkeypatch, db, ctx, dry_run=True)
    assert code == 0 and db.read_only is True
    _nothing_written(db, ups)
    assert _opened(db) == [] and _finishes(db) == [] and _inserts(db) == []
    assert "survivorship" in out.lower()  # the whole report is printed
    m = re.search(r"would write: 2 backtest rows, (\d+) NAV rows", out)
    assert m, out

    real = _install(monkeypatch)  # the same run for real: the announced NAV count is the true one
    _, _, real_ups, _ = _backtest(monkeypatch, real, ctx)
    assert int(m.group(1)) == len(_rows(real_ups, "portfolio_backtest_nav"))


def test_backtest_dry_run_fails_like_a_real_run_without_booking(db, monkeypatch):
    code, out, ups, _ = _backtest(monkeypatch, db, short_ctx(), dry_run=True)
    assert code == 1 and out
    _nothing_written(db, ups)
    assert _opened(db) == [] and _finishes(db) == []


def test_backtest_dry_run_re_raises_without_booking(db, monkeypatch):
    def boom(conn, *, end, p, log, statuses=None):
        raise RuntimeError("db went away")

    monkeypatch.setattr(pf_runner, "load_context", boom)
    with pytest.raises(RuntimeError, match="db went away"):
        pf_runner.run_backtest(URL, dry_run=True, th=TH, p=P, log=lambda _: None)
    assert _opened(db) == [] and _finishes(db) == []


def test_backtest_with_too_little_history_fails(db, monkeypatch):
    code, out, ups, _ = _backtest(monkeypatch, db, short_ctx())
    assert code == 1 and out
    _nothing_written(db, ups)
    _failed_once(db, "factors_backtest", r"need \d+ sessions, have 200")


def test_backtest_with_a_start_after_the_data_fails(db, monkeypatch):
    code, _, ups, _ = _backtest(monkeypatch, db, bt_ctx(), start=dt.date(2035, 1, 1))
    assert code == 1
    _nothing_written(db, ups)
    _failed_once(db, "factors_backtest")


def test_backtest_with_a_not_evaluable_fold_fails_and_writes_nothing(db, monkeypatch):
    code, out, ups, _ = _backtest(monkeypatch, db, dead_ctx(500))
    assert code == 1 and out
    _nothing_written(db, ups)
    _failed_once(db, "factors_backtest", "not evaluable", r"fold\s+-?\d")


def test_backtest_fails_on_an_invariant_violation(db, monkeypatch):
    calls = []

    def planted(*a, **k):
        calls.append(a)
        return ["cash below zero on 2020-03-02"]

    monkeypatch.setattr(pf_sim, "check_invariants", planted)
    monkeypatch.setattr(pf_runner, "check_invariants", planted, raising=False)
    code, out, ups, _ = _backtest(monkeypatch, db, bt_ctx())
    assert code == 1 and "cash below zero" in out
    assert calls, "check_invariants must run on the simulation results"
    _nothing_written(db, ups)
    _failed_once(db, "factors_backtest", "cash below zero on 2020-03-02")


def test_backtest_checks_invariants_on_every_test_result(db, monkeypatch):
    calls = []
    real = pf_sim.check_invariants

    def spy(*a, **k):
        calls.append(a)
        return real(*a, **k)

    monkeypatch.setattr(pf_sim, "check_invariants", spy)
    monkeypatch.setattr(pf_runner, "check_invariants", spy, raising=False)
    ctx = bt_ctx()
    tuned, _ = wf.folds(ctx.panel.dates, 0, P)
    code, *_ = _backtest(monkeypatch, db, ctx)
    assert code == 0
    assert len(calls) >= 2 * len(tuned)  # a test result per tuned fold and exposure variant (no hold-out)


def test_backtest_with_no_positive_train_ir_holds_equal_weight_and_is_stored_plainly(db, monkeypatch):
    p = dataclasses.replace(P, min_train_ir=1e9)  # no config ever has a high enough train IR
    code, out, ups, _ = _backtest(monkeypatch, db, bt_ctx(), p=p)
    assert code == 0
    assert len(_inserts(db)) == 2
    nav = _rows(ups, "portfolio_backtest_nav")
    assert nav and any(r["n_names"] > 0 for r in nav)  # the equal-weight book is invested, not in cash
    assert all(r["nav"] == pytest.approx(r["ew_nav"]) for r in nav)  # the test window *is* the EW book
    assert any(r["nav"] != pytest.approx(p.nav0) for r in nav)
    assert "equal weight" in out.lower() and not re.search(r"\bnan\b", out, re.I)  # n/a, never "nan"
    for params in _inserts(db):
        cfg, _ = _docs(params)
        assert all(f["choice"] is None and f["reason"].startswith("equal weight") for f in cfg["folds"])
        for doc in _json_leaves(params):  # NaN is not valid jsonb: unknown metrics are null
            for leaf in _walk(doc):
                assert not (isinstance(leaf, float) and not math.isfinite(leaf)), leaf
    assert _booked_once(db, "factors_backtest") == (2 + len(nav), "ok", None, 7)


def test_backtest_report_is_built_before_the_commit(db, monkeypatch):
    def boom(*a, **k):
        raise RuntimeError("report blew up")

    monkeypatch.setattr(pf_report, "report", boom)
    monkeypatch.setattr(pf_runner, "report", boom, raising=False)
    with pytest.raises(RuntimeError, match="report blew up"):
        _backtest(monkeypatch, db, bt_ctx())
    ev = db.events
    if any(e.startswith("write") for e in ev):  # if anything was written, it was rolled back, not committed
        after = ev[next(i for i, e in enumerate(ev) if e.startswith("write")) :]
        assert "rollback" in after and "commit" not in after[: after.index("rollback")]
    rows, error = _failed_once(db, "factors_backtest", "report blew up")
    assert rows == 0


def test_backtest_books_a_failure_and_re_raises(db, monkeypatch):
    def boom(conn, *, end, p, log, statuses=None):
        raise RuntimeError("db went away")

    monkeypatch.setattr(pf_runner, "load_context", boom)
    ups = _capture_upserts(monkeypatch, db)
    with pytest.raises(RuntimeError, match="db went away"):
        pf_runner.run_backtest(URL, th=TH, p=P, log=lambda _: None)
    _nothing_written(db, ups)
    rows, _ = _failed_once(db, "factors_backtest", "db went away")
    assert rows == 0


# --- CLI: backtest ---------------------------------------------------------------------------------
def test_cli_factors_backtest_defaults(db, monkeypatch):
    rec = _Calls(0)
    monkeypatch.setattr(pf_runner, "run_backtest", rec)
    assert cli.main(["factors", "backtest"]) == 0
    ((url, kw),) = rec.calls
    assert url == URL
    assert kw["start"] == dt.date(2017, 1, 1) and kw["end"] is None and kw["dry_run"] is False
    assert kw["nav"] in (None, 10e9)


def test_cli_factors_backtest_parses_nav_dates_and_dry_run(db, monkeypatch):
    rec = _Calls(0)
    monkeypatch.setattr(pf_runner, "run_backtest", rec)
    argv = [
        "factors",
        "backtest",
        "--start",
        "2018-02-01",
        "--end",
        "2025-06-30",
        "--nav",
        "5e9",
        "--dry-run",
    ]
    assert cli.main(argv) == 0
    ((_, kw),) = rec.calls
    assert (kw["start"], kw["end"]) == (dt.date(2018, 2, 1), dt.date(2025, 6, 30))
    assert kw["nav"] == 5e9 and kw["dry_run"] is True


def test_cli_factors_backtest_returns_the_exit_code_of_the_run(db, monkeypatch):
    monkeypatch.setattr(pf_runner, "run_backtest", _Calls(1))
    assert cli.main(["factors", "backtest"]) == 1


@pytest.mark.parametrize(
    "bad",
    [
        ["--start", "nope"],
        ["--end", "nope"],
        ["--nav", "lots"],
        ["--start", "2026-01-01", "--end", "2025-01-01"],
    ],
)
def test_cli_factors_backtest_rejects_bad_arguments(db, monkeypatch, bad):
    rec = _Calls(0)
    monkeypatch.setattr(pf_runner, "run_backtest", rec)
    with pytest.raises(SystemExit) as e:
        cli.main(["factors", "backtest", *bad])
    assert e.value.code == 2
    assert rec.calls == []


def test_cli_factors_help_lists_backtest_and_its_options(db, capsys):
    with pytest.raises(SystemExit) as e:
        cli.main(["factors", "--help"])
    assert e.value.code == 0 and "backtest" in capsys.readouterr().out
    with pytest.raises(SystemExit) as e:
        cli.main(["factors", "backtest", "--help"])
    out = capsys.readouterr().out
    assert e.value.code == 0
    assert all(opt in out for opt in ("--start", "--end", "--nav", "--dry-run", "--holdout"))


# ===================================================================================================
# Review round 2
# ===================================================================================================
class _FactorConn:
    """`execute(...).fetchall()` answers the mkt.factors read with (name, expression, status) rows."""

    def __init__(self, rows):
        self.rows = rows

    def execute(self, sql, params=None):
        return self

    def fetchall(self):
        return list(self.rows)


ROWS = [("A", "$fnet", "active"), ("B", "$pe", "candidate"), ("R", "-$fnet", "retired")]


def test_the_factor_pool_depends_on_the_run_backtest_all_statuses_screen_without_retired():  # R1
    quiet = lambda *_: None  # noqa: E731
    got, bad = pf_runner._factor_set(_FactorConn(ROWS), None, quiet)
    assert set(got) == {"A", "B", "R"} and bad == ()  # a later retirement must not leave the historical folds
    got, bad = pf_runner._factor_set(_FactorConn(ROWS), pf_runner.SCREEN_STATUSES, quiet)
    assert set(got) == {"A", "B"} and bad == ()


def test_each_run_asks_the_loader_for_its_own_pool_and_the_backtest_stores_the_rule(db, monkeypatch):  # R1
    _, out, _, seen = _screen(monkeypatch, db, screen_ctx())
    assert seen[0]["statuses"] == pf_runner.SCREEN_STATUSES and "retired" in out and "1 factors" in out
    db2 = _install(monkeypatch)
    _, _, _, seen = _backtest(monkeypatch, db2, bt_ctx())
    assert seen[0]["statuses"] is None
    for params in _inserts(db2):
        cfg = next(d for d in _json_leaves(params) if isinstance(d, dict) and "folds" in d)
        assert cfg["factor_set"] == {"rule": "all rows of mkt.factors (any status)", "count": 2}


def test_an_unparseable_stored_expression_is_skipped_and_named_and_an_empty_set_fails():  # R6
    quiet = lambda *_: None  # noqa: E731
    got, bad = pf_runner._factor_set(_FactorConn([*ROWS, ("BAD", "$nope(", "active")]), None, quiet)
    assert set(got) == {"A", "B", "R"} and bad == ("BAD",)
    for rows in ([], [("BAD", "$nope(", "active")], [("R", "$fnet", "retired")]):
        with pytest.raises(pf_runner._Fail, match=r"no parseable factor"):
            pf_runner._factor_set(_FactorConn(rows), pf_runner.SCREEN_STATUSES, quiet)


@pytest.mark.parametrize("job", ["screen", "backtest"])
def test_an_empty_factor_set_fails_the_run_books_it_and_writes_nothing(db, monkeypatch, job):  # R6
    ctx = screen_ctx() if job == "screen" else bt_ctx()
    monkeypatch.setattr(pf_runner.panel, "load", lambda conn, *, start, end: ctx.panel)
    ups = _capture_upserts(monkeypatch, db)  # the real load_context runs: the factor read returns no row
    run = pf_runner.run_screen if job == "screen" else pf_runner.run_backtest
    p = P_SCREEN if job == "screen" else P
    assert run(URL, th=TH, p=p, log=lambda *_: None) == 1
    _nothing_written(db, ups)
    _failed_once(db, f"factors_{job}", "no parseable factor")


def test_screen_with_an_unparseable_factor_stores_the_rest_then_fails_naming_it(db, monkeypatch):  # R6
    ctx = _loaded(screen_ctx(), unparseable=("BAD1", "BAD2"))
    code, out, ups, _ = _screen(monkeypatch, db, ctx)
    assert code == 1 and "unparseable: BAD1, BAD2" in out
    assert len(_rows(ups, "market_info_daily")) == 1 and _rows(ups, "factor_ensemble_daily")
    _, error = _failed_once(db, "factors_screen", r"unparseable: BAD1, BAD2")


def test_backtest_with_an_unparseable_factor_stores_the_results_then_fails_naming_it(db, monkeypatch):  # R6
    ctx = _loaded(bt_ctx(), unparseable=("BAD1", "BAD2"))
    code, out, ups, _ = _backtest(monkeypatch, db, ctx)
    assert code == 1 and "unparseable: BAD1, BAD2" in out
    assert len(_inserts(db)) == 2 and _rows(ups, "portfolio_backtest_nav")
    _failed_once(db, "factors_backtest", r"unparseable: BAD1, BAD2")


def test_dry_run_backtest_with_an_unparseable_factor_prints_the_line_and_returns_1(db, monkeypatch):  # R6
    code, out, ups, _ = _backtest(monkeypatch, db, _loaded(bt_ctx(), unparseable=("BAD1",)), dry_run=True)
    assert code == 1 and "unparseable: BAD1" in out
    _nothing_written(db, ups)
    assert _opened(db) == [] and _finishes(db) == []


class _StoreDb(_Db):
    """Keeps the ensemble rows of (d, horizon, factor) and applies the runner's DELETE to them."""

    def __init__(self):
        super().__init__()
        self.store: dict = {}

    def record(self, sql, params):
        if " ".join(str(sql).split()).lower().startswith("delete from mkt.factor_ensemble_daily"):
            day, horizons = params
            for k in [k for k in self.store if k[0] == day and k[1] in horizons]:
                del self.store[k]
        return super().record(sql, params)


def _screen_twice(monkeypatch):
    stub = _install(monkeypatch, _StoreDb)
    ctx = _cached("screen_mixed", lambda: _context(pf_synth.make_panel(80, 300, 0), MIXED, P_SCREEN))

    def upsert(conn, table, keys, cols, rows):
        if table == "factor_ensemble_daily":
            stub.store.update({(r["d"], r["horizon"], r["factor"]): r for r in rows})
        return len(rows)

    monkeypatch.setattr(pf_runner.db, "_upsert", upsert)
    monkeypatch.setattr(pf_runner, "load_context", lambda conn, **k: ctx)
    lines: list[str] = []
    assert pf_runner.run_screen(URL, th=TH, p=P_SCREEN, log=lines.append) == 0
    assert {k[2] for k in stub.store} == {"FNET", "PE"} and len(stub.store) == 6
    real = factor_select.select

    def narrowed(*a, **k):
        sel = real(*a, **k)
        if sel.horizon == 5:
            return dataclasses.replace(sel, picks=tuple(x for x in sel.picks if x.name == "FNET"))
        if sel.horizon == 10:
            return dataclasses.replace(sel, picks=(), evaluable=0)  # nothing evaluable
        return dataclasses.replace(sel, picks=())  # evaluable, but nothing accepted

    monkeypatch.setattr(factor_select, "select", narrowed)
    stub.calls.clear()
    stub.events.clear()
    lines.clear()
    return stub, ctx.panel.dates[-1].astype(dt.date), lines


def test_screen_rerun_leaves_exactly_the_new_members_and_clears_a_horizon_with_no_pick(monkeypatch):  # R2
    stub, day, lines = _screen_twice(monkeypatch)
    assert pf_runner.run_screen(URL, th=TH, p=P_SCREEN, log=lines.append) == 1  # horizons 10 and 20: no pick
    assert set(stub.store) == {(day, 5, "FNET")}
    deletes = [p for s, p in stub.calls if s.lower().startswith("delete from mkt.factor_ensemble_daily")]
    assert deletes == [(day, [5, 10, 20])]  # every horizon the run evaluated, the ones without a pick too
    ev = stub.events  # same transaction: the delete is followed by the commit, which comes before the booking
    after = ev[ev.index("write:mkt.factor_ensemble_daily") + 1 :]
    assert after.index("commit") < after.index("finish") and "rollback" not in ev


def test_a_horizon_with_nothing_evaluable_is_worded_apart_from_a_rejection(monkeypatch):  # R5
    stub, _, lines = _screen_twice(monkeypatch)
    assert pf_runner.run_screen(URL, th=TH, p=P_SCREEN, log=lines.append) == 1
    out = "\n".join(lines)
    nothing = f"h=10: not evaluable (no factor has {P_SCREEN.min_eval_days} sessions of evidence)"
    assert nothing in out and "h=20: none accepted (2 evaluable)" in out
    assert "no factor passes" not in out
    (_, status, error, _) = _finishes(stub)[0]
    assert status == "failed" and nothing in error and "h=20: none accepted (2 evaluable)" in error


def test_backtest_stores_the_full_oos_metrics_and_the_index_over_the_whole_span(db, monkeypatch):  # R3, R4
    ctx = bt_ctx()
    _, _, ups, _ = _backtest(monkeypatch, db, ctx)
    keys = {"sharpe", "annual_return", "total_return", "volatility", "max_drawdown", "turnover", "cost_drag",
            "avg_gross", "avg_names", "hit_rate", "sessions"}  # fmt: skip
    tuned, _ = wf.folds(ctx.panel.dates, 0, P)
    lo, hi = tuned[0].test[0], tuned[-1].test[1]
    bench = np.asarray(ctx.panel.bench, dtype=float)
    seen = 0
    for params, bid in zip(_inserts(db), db.bt_ids, strict=True):
        m = next(d for d in _json_leaves(params) if isinstance(d, dict) and "portfolio" in d)
        assert keys <= set(m["portfolio"]) and keys <= set(m["equal_weight"])
        if "walk_forward" in _flat(params):
            seen += 1
            assert m["vnindex"]["total_return"] == pytest.approx(bench[hi] / bench[lo] - 1)
            nav = [r for r in _rows(ups, "portfolio_backtest_nav") if r["backtest_id"] == bid]
            assert nav[-1]["bench_nav"] / nav[0]["bench_nav"] - 1 == pytest.approx(bench[hi] / bench[lo] - 1)
    assert seen == 2


def test_backtest_fails_on_a_train_simulation_invariant_violation(db, monkeypatch):  # R7
    ctx = bt_ctx()
    tuned, hold = wf.folds(ctx.panel.dates, 0, P)
    ends = {f.train[1] for f in (*tuned, hold)}
    monkeypatch.setattr(
        pf_sim, "check_invariants", lambda res, inp, p=P: ["planted"] if inp.end in ends else []
    )
    code, out, ups, _ = _backtest(monkeypatch, db, ctx)
    assert code == 1 and "planted" in out and "train" in out
    _nothing_written(db, ups)
    _failed_once(db, "factors_backtest", "invariant", "train", "planted")


@pytest.mark.parametrize("nav", [0, -5e9, float("nan"), float("inf")])
def test_backtest_with_a_bad_nav_fails_clearly_and_writes_nothing(db, monkeypatch, nav):  # R8
    code, out, ups, _ = _backtest(monkeypatch, db, bt_ctx(), nav=nav)
    assert code == 1 and "nav" in out.lower()
    _nothing_written(db, ups)
    _failed_once(db, "factors_backtest", "nav")


@pytest.mark.parametrize("nav", ["0", "-1e9", "nan", "inf", "-inf"])
def test_cli_factors_backtest_rejects_a_non_finite_or_non_positive_nav(db, monkeypatch, nav):  # R8
    rec = _Calls(0)
    monkeypatch.setattr(pf_runner, "run_backtest", rec)
    with pytest.raises(SystemExit) as e:
        cli.main(["factors", "backtest", "--nav", nav])
    assert e.value.code == 2 and rec.calls == []


# ===================================================================================================
# Task 3 -- portfolio construction: --holdout, method_version 2, R17, R19
# ===================================================================================================
def test_cli_factors_backtest_parses_holdout_and_defaults_it_off(db, monkeypatch):
    rec = _Calls(0)
    monkeypatch.setattr(pf_runner, "run_backtest", rec)
    assert cli.main(["factors", "backtest"]) == 0
    ((_, kw),) = rec.calls
    assert kw["holdout"] is False and kw["dry_run"] is False

    rec.calls.clear()
    assert cli.main(["factors", "backtest", "--holdout"]) == 0
    ((_, kw),) = rec.calls
    assert kw["holdout"] is True and kw["dry_run"] is False


def test_the_holdout_fold_failing_its_invariants_fails_the_whole_run_and_writes_nothing(db, monkeypatch):
    ctx = bt_ctx()
    _, hold = wf.folds(ctx.panel.dates, 0, P)  # train (270, 419), test (420, 499); tuned folds end at 389
    monkeypatch.setattr(
        pf_sim,
        "check_invariants",
        lambda res, inp, p=P: ["planted in holdout"] if inp.end == hold.train[1] else [],
    )
    code, out, ups, _ = _backtest(monkeypatch, db, ctx, holdout=True)
    assert code == 1 and "planted in holdout" in out
    _nothing_written(db, ups)  # no tuned row is stored either
    _failed_once(db, "factors_backtest", "invariant", "planted in holdout")
    # the same violation sits in a fold that a run without --holdout never simulates
    db2 = _install(monkeypatch)
    code, _, ups2, _ = _backtest(monkeypatch, db2, ctx)
    assert code == 0 and len(_inserts(db2)) == 2 and _rows(ups2, "portfolio_backtest_nav")


def test_backtest_rows_carry_the_unparseable_factor_names(db, monkeypatch):  # R17
    code, _, _, _ = _backtest(monkeypatch, db, _loaded(bt_ctx(), unparseable=("BAD1", "BAD2")))
    assert code == 1  # the run is booked failed, naming them (above), but the rows are stored
    ins = _inserts(db)
    assert len(ins) == 2
    for params in ins:
        cfg, _ = _docs(params)
        assert _unparseable_of(cfg) == ["BAD1", "BAD2"]
        assert cfg["factor_set"]["count"] == 2  # the parsed factors; the names are listed apart


def test_backtest_rows_of_a_clean_run_list_no_unparseable_name(db, monkeypatch):  # R17
    code, *_ = _backtest(monkeypatch, db, _loaded(bt_ctx()))
    assert code == 0
    for params in _inserts(db):
        assert _unparseable_of(_docs(params)[0]) == []


@pytest.mark.parametrize("why", ["short history", "not evaluable"])
def test_a_failing_backtest_names_the_unparseable_factors_in_its_error(db, monkeypatch, why):  # R19
    ctx = short_ctx() if why == "short history" else dead_ctx(500)
    needle = r"need \d+ sessions" if why == "short history" else "not evaluable"
    code, out, ups, _ = _backtest(monkeypatch, db, _loaded(ctx, unparseable=("BAD1", "BAD2")))
    assert code == 1
    _nothing_written(db, ups)
    _, error = _failed_once(db, "factors_backtest", needle)
    assert error.endswith("; unparseable: BAD1, BAD2") and error.count("unparseable") == 1
    assert "unparseable: BAD1, BAD2" in out


def test_a_backtest_that_raises_after_loading_still_names_the_unparseable_factors(db, monkeypatch):  # R19
    def boom(*a, **k):
        raise RuntimeError("report blew up")

    monkeypatch.setattr(pf_report, "report", boom)
    with pytest.raises(RuntimeError, match="report blew up"):
        _backtest(monkeypatch, db, _loaded(bt_ctx(), unparseable=("BAD1",)))
    _, error = _failed_once(db, "factors_backtest", "report blew up")
    assert error.endswith("; unparseable: BAD1")


def test_a_failing_screen_names_the_unparseable_factors_in_its_error(db, monkeypatch):  # R19
    ctx = _loaded(screen_ctx(), unparseable=("BAD1", "BAD2"))
    sat = _day(ctx, 200) + dt.timedelta(days=(5 - _day(ctx, 200).weekday()) % 7)
    code, out, ups, _ = _screen(monkeypatch, db, ctx, day=sat)  # not a session: fails before any write
    assert code == 1
    _nothing_written(db, ups)
    _, error = _failed_once(db, "factors_screen", "session")
    assert error.endswith("; unparseable: BAD1, BAD2") and error.count("unparseable") == 1
    assert "unparseable: BAD1, BAD2" in out

    db2 = _install(monkeypatch)  # a second failure path: nothing evaluable
    code, _, ups2, _ = _screen(monkeypatch, db2, _loaded(dead_ctx(300), unparseable=("BAD1", "BAD2")))
    assert code == 1
    _nothing_written(db2, ups2)
    _, error = _failed_once(db2, "factors_screen", "evaluable")
    assert error.endswith("; unparseable: BAD1, BAD2")


# --- round 2: hold-out looked at once (R2), panel end stored (R3) ------------------------------------
def _lookups(db):
    return [(s, p) for s, p in db.calls if s.lower().startswith("select id from mkt.portfolio_backtests")]


def test_a_second_holdout_of_the_same_method_is_refused_before_anything_is_loaded(db, monkeypatch):  # R2
    db.holdout_ids = [9, 10]
    ctx = bt_ctx()
    loaded = []
    monkeypatch.setattr(pf_runner, "load_context", lambda *a, **k: loaded.append(1) or ctx)
    ups = _capture_upserts(monkeypatch, db)
    lines: list[str] = []
    code = pf_runner.run_backtest(URL, holdout=True, th=TH, p=P, log=lines.append)
    assert code == 1 and loaded == []
    _nothing_written(db, ups)
    _failed_once(db, "factors_backtest", r"\b9\b.*\b10\b", "already")
    ((sql, params),) = _lookups(db)
    assert "kind = 'holdout'" in sql and "method_version" in sql
    assert list(params) == [str(pf_runner.METHOD_VERSION)]  # ->> is text


def test_a_repeat_holdout_runs_when_asked_and_is_recorded(db, monkeypatch):  # R2
    db.holdout_ids = [9, 10]
    code, out, ups, _ = _backtest(monkeypatch, db, bt_ctx(), holdout=True, allow_repeat_holdout=True)
    assert code == 0 and "repeat" in out.lower()
    kinds = {}
    for params in _inserts(db):
        cfg, _ = _docs(params)
        kinds[_kind(params)] = cfg.get("repeat_holdout")
    assert kinds == {"walk_forward": True, "holdout": True}


def test_a_first_holdout_and_a_run_without_one_are_not_marked_as_repeats(db, monkeypatch):  # R2
    code, *_ = _backtest(monkeypatch, db, bt_ctx(), holdout=True)
    assert code == 0 and len(_lookups(db)) == 1
    assert all("repeat_holdout" not in _docs(p)[0] for p in _inserts(db))
    db2 = _install(monkeypatch)
    db2.holdout_ids = [9]
    code, *_ = _backtest(monkeypatch, db2, bt_ctx())  # no hold-out asked: no look-up, no refusal
    assert code == 0 and _lookups(db2) == []


def test_a_holdout_run_that_stores_rows_but_books_failed_says_it_was_the_look(db, monkeypatch):  # R2
    ctx = _loaded(bt_ctx(), unparseable=("BAD1",))
    code, out, ups, _ = _backtest(monkeypatch, db, ctx, holdout=True)
    assert code == 1 and len(_inserts(db)) == 4
    _, error = _failed_once(
        db, "factors_backtest", r"hold-out rows stored \(ids 102, 104\): this was the look"
    )
    assert "unparseable: BAD1" in error and "this was the look" in out


def test_every_backtest_row_stores_the_panel_end(db, monkeypatch):  # R3
    ctx = bt_ctx()
    code, *_ = _backtest(monkeypatch, db, ctx, holdout=True)
    assert code == 0
    for params in _inserts(db):
        assert _docs(params)[0]["panel_end"] == _day(ctx, len(ctx.panel.dates) - 1).isoformat()


def test_cli_factors_backtest_passes_repeat_holdout(db, monkeypatch):  # R2
    rec = _Calls(0)
    monkeypatch.setattr(pf_runner, "run_backtest", rec)
    assert cli.main(["factors", "backtest", "--holdout"]) == 0
    assert rec.calls[0][1]["allow_repeat_holdout"] is False
    rec.calls.clear()
    assert cli.main(["factors", "backtest", "--holdout", "--repeat-holdout"]) == 0
    assert rec.calls[0][1]["allow_repeat_holdout"] is True


# ===================================================================================================
# Factor cycle (T5): screen_in, screen_ctx, frozen_books
# ===================================================================================================
def test_screen_in_with_a_supplied_context_loads_nothing_itself(db, monkeypatch):
    ctx = screen_ctx()
    day = _day(ctx, 250)

    def no_load(*a, **k):
        raise AssertionError("screen_in must take its context from ctx_fn, not load one")

    monkeypatch.setattr(pf_runner, "load_context", no_load)
    monkeypatch.setattr(pf_runner.panel, "load", no_load)
    ups = _capture_upserts(monkeypatch, db)
    asked, lines = [], []

    def ctx_fn(*a, **k):
        asked.append((a, k))
        return ctx

    code = pf_runner.screen_in(URL, db, ctx_fn, day, None, TH, P_SCREEN, lines.append)
    assert code == 0 and len(asked) == 1
    assert {r["d"] for r in _rows(ups, "market_info_daily") + _rows(ups, "factor_ensemble_daily")} == {day}
    assert _rows(ups, "factor_ensemble_daily")
    _booked_once(db, "factors_screen")
    assert "commit" in db.events
    assert any("Factor ensemble at" in ln for ln in lines)


def test_run_screen_is_screen_in_over_load_context(db, monkeypatch):
    ctx = screen_ctx()
    code, _, ups, seen = _screen(monkeypatch, db, ctx)
    assert code == 0 and len(seen) == 1 and seen[0]["statuses"] == pf_runner.SCREEN_STATUSES
    assert _rows(ups, "factor_ensemble_daily")
    assert hasattr(pf_runner, "screen_in")


def test_screen_ctx_drops_retired_factors_from_factors_and_series_and_nothing_else():
    ctx = _loaded(bt_ctx(), unparseable=("BAD",))
    assert set(ctx.factors) == {"FNET", "PE"} and set(ctx.series) == {"FNET", "PE"}
    out = pf_runner.screen_ctx(ctx, {"PE"})
    assert set(out.factors) == {"FNET"} and set(out.series) == {"FNET"}
    assert out.series["FNET"] is ctx.series["FNET"]
    assert out.panel is ctx.panel and out.info is ctx.info
    assert isinstance(out, pf_runner.LoadedContext) and out.unparseable == ("BAD",)
    assert set(ctx.factors) == {"FNET", "PE"} and set(ctx.series) == {"FNET", "PE"}  # input untouched
    both = pf_runner.screen_ctx(ctx, set())
    assert set(both.factors) == {"FNET", "PE"}
    assert set(pf_runner.screen_ctx(ctx, {"PE", "FNET", "NOT_THERE"}).factors) == set()


def _wf_config(use_regime, choice, *, method=2, panel_end="2026-11-10", picks=None):
    return {
        "method_version": method, "use_regime": use_regime, "panel_end": panel_end,
        "params": {"nav0": 1e9, "lot": 100},
        "folds": [
            {"index": 0, "choice": {"k": 99, "horizon": 5, "rebalance_every": 5}, "picks": {"5": []}},
            {"index": 1, "choice": choice, "picks": picks if picks is not None else {"5": [{"name": "A"}]}},
        ],
    }  # fmt: skip


class _BookDb(_Db):
    """Answers the frozen-run look-up from a small table by applying the filters the SQL mentions.

    Contract assumed of the query: it selects `id, config` (in that order) from mkt.portfolio_backtests;
    the filters are recognised by their words: `walk_forward`, `ingestion_runs` with `'ok'`, `method_version`.
    The result is newest id first. The stub never filters by anything the SQL does not ask for.
    """

    def __init__(self, rows):
        super().__init__()
        self.table = rows  # (id, run_id, kind, config)
        self.run_status = {1: "ok", 2: "ok", 3: "failed", 4: "ok", 5: "running"}

    def record(self, sql, params):
        low = " ".join(str(sql).split()).lower()
        if low.startswith("select") and "portfolio_backtests" in low and "portfolio_backtest_nav" not in low:
            self.calls.append((low, params))
            rows = list(self.table)
            if "walk_forward" in low:
                rows = [r for r in rows if r[2] == "walk_forward"]
            if "ingestion_runs" in low and "'ok'" in low:
                rows = [r for r in rows if self.run_status.get(r[1]) == "ok"]
            if "method_version" in low:
                rows = [r for r in rows if str(r[3].get("method_version")) == "2"]
            return [(r[0], r[3]) for r in sorted(rows, key=lambda r: -r[0])]
        return super().record(sql, params)


C1 = {"k": 5, "horizon": 5, "rebalance_every": 5}
C2 = {"k": 10, "horizon": 10, "rebalance_every": 10}
PICKS2 = {"5": [{"name": "FNET", "direction": 1, "rank_icir": 0.4}]}


def _book_rows():
    return [
        (101, 1, "walk_forward", _wf_config(False, C1)),
        (102, 1, "walk_forward", _wf_config(True, C1)),
        (201, 2, "walk_forward", _wf_config(False, C2, picks=PICKS2)),
        (202, 2, "walk_forward", _wf_config(True, None)),
        (203, 2, "holdout", _wf_config(False, C1)),
        (204, 2, "holdout", _wf_config(True, C1)),
        (301, 3, "walk_forward", _wf_config(False, C1)),
        (302, 3, "walk_forward", _wf_config(True, C1)),
        (401, 4, "walk_forward", _wf_config(False, C1, method=1)),
        (402, 4, "walk_forward", _wf_config(True, C1, method=1)),
        (501, 5, "walk_forward", _wf_config(False, C1)),
    ]


def test_frozen_books_takes_the_newest_ok_method_2_walk_forward_row_per_variant_ignoring_failed_and_holdout():
    books = pf_runner.frozen_books(_BookDb(_book_rows()))
    by = {b["use_regime"]: b for b in books}
    assert len(books) == 2 and set(by) == {False, True}
    # 301/302 are a failed run, 401/402 are method 1, 203/204 are hold-out rows, 501 is a running run
    assert by[False]["backtest_id"] == 201 and by[True]["backtest_id"] == 202
    assert by[False]["choice"] == C2  # the LAST fold's choice, not the first fold's
    assert by[True]["choice"] is None  # a null choice is the equal-weight book
    assert by[False]["picks"] == PICKS2  # config.folds[-1].picks
    assert str(by[False]["panel_end"]) == "2026-11-10"
    assert by[False]["params"] == {"nav0": 1e9, "lot": 100}
    for b in books:
        assert {"backtest_id", "use_regime", "choice", "panel_end", "params", "picks"} <= set(b)


def test_frozen_books_ignores_older_rows_written_before_panel_end_was_stored():
    # live dev DB: method-2 ids 9/10 predate `panel_end` (and picks); only the newest row per variant is read
    strip = lambda cfg: {k: v for k, v in cfg.items() if k != "panel_end"}  # noqa: E731
    old = [(r[0] - 100, r[1], r[2], strip(r[3])) for r in _book_rows()[:4]]
    books = pf_runner.frozen_books(_BookDb(_book_rows() + old))
    assert sorted(b["backtest_id"] for b in books) == [201, 202]


def test_frozen_books_asks_the_database_for_ok_method_2_walk_forward_rows_only():
    stub = _BookDb(_book_rows())
    pf_runner.frozen_books(stub)
    sql = [s for s, _ in stub.calls if "portfolio_backtests" in s]
    assert sql and all(w in sql[0] for w in ("walk_forward", "ingestion_runs", "'ok'", "method_version"))


def test_frozen_books_with_no_ok_method_2_run_fails():
    only_bad = [r for r in _book_rows() if r[1] in (3, 4, 5) or r[2] == "holdout"]
    with pytest.raises(pf_runner._Fail):
        pf_runner.frozen_books(_BookDb(only_bad))
    with pytest.raises(pf_runner._Fail):
        pf_runner.frozen_books(_BookDb([]))
