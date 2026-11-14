"""Factor runner: validate_all / rows / report / run_validate / CLI (T13) and maintain (T14).

DB-free: panels are built directly from the frozen `Panel` dataclass with a planted factor, and the
runner's connection is a recording stub (the `_Conn` / `no_db` pattern of test_backtest_runner.py).
"""

import datetime as dt
import math
import re

import numpy as np
import pytest

import horsemoon_analytics
from horsemoon_analytics import __main__ as cli
from horsemoon_analytics import factors_runner
from horsemoon_analytics.factor_dsl import canonical, parse
from horsemoon_analytics.factor_eval import decide
from horsemoon_analytics.panel import FIELDS, Panel

S, T = 200, 400
HORIZONS = (5, 10, 20)
TODAY = dt.date(2026, 11, 11)


# --- synthetic panel with a planted factor ------------------------------------------------------
def _planted_panel() -> Panel:
    """200 names x 400 sessions. `$fnet` is a signal z[t]; the log return of day t+2 carries 0.02*z[t].

    So close[t+1+h]/close[t+1]-1 contains 0.02*z[t] for every h >= 1: `$fnet` predicts the forward
    return, `-$fnet` predicts it with the opposite sign, `$volume` is independent noise and `$pe` is
    all NaN. z is iid so the rank turnover is about 1/3, under the 0.4 limit.
    """
    rng = np.random.default_rng(11)
    z = rng.standard_normal((S, T))
    noise = rng.standard_normal((S, T))
    logret = 0.01 * noise
    logret[:, 2:] += 0.02 * z[:, :-2]
    close = 10000.0 * np.exp(np.cumsum(logret, axis=1))
    volume = np.exp(rng.standard_normal((S, T))) * 1e5
    fields = {name: np.full((S, T), np.nan) for name in FIELDS}
    fields.update(
        open=close, high=close, low=close, close=close, vwap=close,
        volume=volume, value=close * volume, fnet=z,
    )  # fmt: skip
    dates = np.busday_offset("2021-01-04", np.arange(T), roll="forward").astype("datetime64[D]")
    return Panel(
        symbols=tuple(f"S{i:03d}" for i in range(S)),
        dates=dates,
        fields=fields,
        universe=np.ones((S, T), dtype=bool),
        bench=np.full(T, 1000.0),
    )


def _empty_panel() -> Panel:
    return Panel(
        symbols=(),
        dates=np.array([], dtype="datetime64[D]"),
        fields={name: np.empty((0, 0)) for name in FIELDS},
        universe=np.empty((0, 0), dtype=bool),
        bench=np.empty(0),
    )


FACTORS = {
    "UP5": parse("$fnet"),
    "DOWN5": parse("-$fnet"),
    "NOISE": parse("$volume"),
    "EMPTY": parse("$pe"),
}


@pytest.fixture(scope="module")
def panel():
    return _planted_panel()


@pytest.fixture(scope="module")
def window(panel):
    return panel.dates[0].astype(dt.date), panel.dates[-1].astype(dt.date)


@pytest.fixture(scope="module")
def results(panel, window):
    return factors_runner.validate_all(panel, FACTORS, *window)


def _by_name(rs):
    return {r.name: r for r in rs}


# --- DB-free connection stub --------------------------------------------------------------------
class _Cursor:
    def __init__(self, rows=()):
        self.rows = list(rows)

    def fetchone(self):
        return self.rows[0] if self.rows else None

    def fetchall(self):
        return list(self.rows)

    def __iter__(self):
        return iter(self.rows)


class _Db:
    """Records every statement. Answers INSERT INTO ingestion_runs with id 7 and the mkt.factors SELECT
    with `factor_rows`; every other statement returns no rows."""

    def __init__(self, factor_rows=()):
        self.calls: list[tuple[str, object]] = []
        self.factor_rows = factor_rows
        self.read_only = False

    def execute(self, sql, params=None):
        s = " ".join(str(sql).split())
        self.calls.append((s, params))
        if s.upper().startswith("INSERT INTO MKT.INGESTION_RUNS"):
            return _Cursor([(7,)])
        if s.lower().startswith("select") and "mkt.factors" in s.lower():
            return _Cursor(self.factor_rows)
        return _Cursor()

    def executemany(self, sql, seq):
        for params in seq:
            self.execute(sql, params)

    def cursor(self):
        return self

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def commit(self):
        pass

    def rollback(self):
        pass

    def close(self):
        pass

    def sql(self):
        return [s for s, _ in self.calls]


def _flat(x):
    """Every leaf of nested params (lists, tuples, dicts) as a flat list."""
    if isinstance(x, dict):
        x = list(x.values())
    if isinstance(x, (list, tuple, set)):
        return [leaf for item in x for leaf in _flat(item)]
    return [x]


def _finish_params(db):
    """Params of the UPDATE mkt.ingestion_runs that closes the run: (rows, status, error, id)."""
    done = [p for s, p in db.calls if s.lower().startswith("update mkt.ingestion_runs")]
    assert done, "the run was never closed in mkt.ingestion_runs"
    return done[-1]


@pytest.fixture
def db(monkeypatch):
    stub = _Db()
    monkeypatch.setenv("ANALYTICS_DATABASE_URL", "postgresql://stub/none")
    monkeypatch.setattr("psycopg.connect", lambda *a, **k: stub)
    return stub


def _capture_upserts(monkeypatch):
    """Replace db._upsert with a recorder; returns the list of (table, rows)."""
    seen = []

    def fake(conn, table, keys, cols, rows):
        seen.append((table, rows))
        return len(rows)

    monkeypatch.setattr(factors_runner.db, "_upsert", fake)
    return seen


def _booked(db, job):
    """True when a run of `job` was opened in mkt.ingestion_runs."""
    opened = [p for s, p in db.calls if s.upper().startswith("INSERT INTO MKT.INGESTION")]
    return any(job in _flat(p) for p in opened)


def _no_nan(rows):
    for r in rows:
        for k, v in r.items():
            assert not (isinstance(v, float) and math.isnan(v)), f"{k} is NaN in {r}"


# --- version ------------------------------------------------------------------------------------
def test_validate_factors_version_is_a_package_constant():
    assert horsemoon_analytics.FACTORS_VERSION == "1.1.0"  # calibrated thresholds (T2)


# --- validate_all -------------------------------------------------------------------------------
def test_validate_all_accepts_the_planted_factor_and_gives_one_result_per_factor(results):
    assert [r.name for r in results] == list(FACTORS)
    by = _by_name(results)
    assert by["UP5"].accepted and by["DOWN5"].accepted
    assert not by["NOISE"].accepted
    assert not by["EMPTY"].accepted


def test_validate_all_result_carries_canonical_form_metrics_and_daily_per_horizon(results):
    by = _by_name(results)
    for name, node in FACTORS.items():
        r = by[name]
        assert r.canonical == canonical(node)
        assert set(r.metrics) == set(HORIZONS)
        assert set(r.daily) == set(HORIZONS)
    assert len(by["UP5"].daily[5].ic) > 300


def test_validate_all_direction_follows_the_sign_of_the_signal(results):
    by = _by_name(results)
    assert by["UP5"].metrics[5].direction == 1
    assert by["DOWN5"].metrics[5].direction == -1
    assert by["UP5"].metrics[5].rank_ic > 0.3
    assert by["DOWN5"].metrics[5].rank_ic < -0.3


def test_validate_all_acceptance_is_decided_at_the_primary_horizon(results):
    for r in results:
        assert r.accepted == decide(r.metrics[5])


def test_validate_all_factor_with_no_data_is_rejected_not_an_error(results):
    m = _by_name(results)["EMPTY"].metrics[5]
    assert m.n_days == 0
    assert math.isnan(m.ic) and math.isnan(m.rank_ic)
    assert m.coverage == 0.0


def test_validate_all_window_limits_the_dates_used(panel, window, results):
    narrow = factors_runner.validate_all(
        panel, {"UP5": FACTORS["UP5"]}, dt.date(2021, 7, 1), dt.date(2021, 12, 31)
    )
    (r,) = narrow
    full = _by_name(results)["UP5"].metrics[5].n_days
    assert 100 < r.metrics[5].n_days < 140 < full
    assert r.accepted


def test_validate_all_with_no_factors_is_empty(panel, window):
    assert factors_runner.validate_all(panel, {}, *window) == []


# --- rows for db._upsert ------------------------------------------------------------------------
METRIC_KEYS = {
    "factor", "horizon", "window_start", "window_end", "ic", "rank_ic", "icir", "rank_icir",
    "hit", "coverage", "turnover", "n_days", "direction", "accepted", "factors_version",
}  # fmt: skip


def test_validate_metric_rows_carry_version_direction_and_none_for_nan(results):
    rows = factors_runner.metric_rows(results)
    assert len(rows) == len(FACTORS) * len(HORIZONS)
    assert all(set(r) >= METRIC_KEYS for r in rows)
    assert {r["factors_version"] for r in rows} == {horsemoon_analytics.FACTORS_VERSION}
    assert {(r["factor"], r["horizon"]) for r in rows} == {(n, h) for n in FACTORS for h in HORIZONS}
    _no_nan(rows)
    by = {(r["factor"], r["horizon"]): r for r in rows}
    assert by["UP5", 5]["direction"] == 1 and by["UP5", 5]["accepted"] is True
    assert by["DOWN5", 5]["direction"] == -1 and by["DOWN5", 5]["accepted"] is True
    assert by["NOISE", 5]["accepted"] is False
    empty = by["EMPTY", 5]
    assert all(empty[k] is None for k in ("ic", "rank_ic", "icir", "rank_icir"))
    assert empty["n_days"] == 0 and empty["accepted"] is False
    assert by["UP5", 5]["window_start"] is not None and by["UP5", 5]["window_end"] is not None


def test_validate_ic_rows_are_per_date_python_values_without_nan(results):
    rows = factors_runner.ic_rows(results)
    assert rows
    assert all({"factor", "horizon", "d", "ic", "rank_ic", "n"} <= set(r) for r in rows)
    _no_nan(rows)
    assert all(isinstance(r["d"], dt.date) for r in rows)
    assert all(isinstance(r["n"], int) for r in rows)
    keys = [(r["factor"], r["horizon"], r["d"]) for r in rows]
    assert len(keys) == len(set(keys)), "primary key (factor, horizon, d) must be unique"
    up5 = [r for r in rows if r["factor"] == "UP5" and r["horizon"] == 5]
    assert len(up5) > 300
    assert all(r["rank_ic"] is None or r["rank_ic"] > 0 for r in up5[:50])


def test_validate_store_factors_upserts_name_expression_version_and_spares_retired(results):
    conn = _Db()
    factors_runner.store_factors(conn, results, "seed")
    sql = " ".join(conn.sql())
    flat = [leaf for _, p in conn.calls for leaf in _flat(p)]
    assert "mkt.factors" in sql and "ON CONFLICT" in sql.upper()
    assert "retired" in sql.lower(), "the upsert must guard retired rows"
    for name, node in FACTORS.items():
        assert name in flat
        assert canonical(node) in flat or any(canonical(node) in str(x) for x in flat)
    assert horsemoon_analytics.FACTORS_VERSION in flat
    assert "seed" in flat


# --- report -------------------------------------------------------------------------------------
def test_report_contains_counts_top_factors_half_years_diversity_and_caveat(results, window):
    text = factors_runner.report(results, *window)
    low = text.lower()
    assert re.search(r"accepted\D*2\b", low) and re.search(r"rejected\D*1\b", low)
    for h in HORIZONS:
        assert re.search(rf"\b{h}\b", text)
    assert re.search(r"\bUP5\b", text) and re.search(r"\bDOWN5\b", text)
    assert "2021H1" in text and "2021H2" in text and "2022H1" in text
    assert re.search(r"diversity\D*(0?\.\d+|1(\.0+)?)\b", low)
    assert "survivorship" in low
    assert "thresholds calibrated on the full 2017–2026 sample" in low  # T2: no longer "provisional"


def test_report_ranks_by_absolute_rank_icir_and_shows_direction(results, window):
    lines = factors_runner.report(results, *window).splitlines()

    def first(name):
        return next(i for i, ln in enumerate(lines) if re.search(rf"\b{name}\b", ln))

    assert max(first("UP5"), first("DOWN5")) < first("NOISE")  # a strong negative outranks noise
    assert "-1" in lines[first("DOWN5")]
    assert "-1" not in lines[first("UP5")]


def test_report_with_only_rejected_factors_does_not_fail(panel, window):
    rs = factors_runner.validate_all(panel, {"NOISE": FACTORS["NOISE"]}, *window)
    text = factors_runner.report(rs, *window)
    assert re.search(r"accepted\D*0\b", text.lower())
    assert "survivorship" in text.lower()


# --- run_validate -------------------------------------------------------------------------------
def test_validate_run_loads_the_panel_with_a_warmup_and_stores_and_prints(db, panel, window, monkeypatch):
    seen = {}
    upserts = _capture_upserts(monkeypatch)

    def fake_load(conn, *, start, end):
        seen["args"] = (start, end)
        return panel

    monkeypatch.setattr(factors_runner.panel, "load", fake_load)
    monkeypatch.setattr(factors_runner.factor_library, "library", lambda: dict(FACTORS))
    lines: list[str] = []
    start, end = window
    code = factors_runner.run_validate("postgresql://stub/none", start=start, end=end, log=lines.append)
    assert code == 0
    assert seen["args"] == (start - dt.timedelta(days=200), end)
    tables = {t: rows for t, rows in upserts}
    assert len(tables["factor_metrics"]) == len(FACTORS) * len(HORIZONS)
    assert {r["factor"] for r in tables["factor_ic_daily"]} == set(FACTORS)
    assert any(s.lower().startswith("insert into mkt.factors") for s in db.sql())
    assert _booked(db, "factors_validate")
    rows, status, error, _ = _finish_params(db)
    assert (status, error) == ("ok", None) and rows > 0
    out = "\n".join(lines)
    assert "survivorship" in out.lower() and re.search(r"\bUP5\b", out)


def test_validate_run_exits_1_when_the_panel_is_empty(db, monkeypatch):
    monkeypatch.setattr(factors_runner.panel, "load", lambda conn, *, start, end: _empty_panel())
    monkeypatch.setattr(factors_runner.factor_library, "library", lambda: dict(FACTORS))
    lines: list[str] = []
    code = factors_runner.run_validate(
        "postgresql://stub/none", start=dt.date(2021, 1, 1), end=None, log=lines.append
    )
    assert code == 1
    assert lines, "the reason is printed"
    assert _finish_params(db)[0] == 0


def test_validate_run_exits_1_when_no_factor_was_evaluated(db, panel, window, monkeypatch):
    monkeypatch.setattr(factors_runner.panel, "load", lambda conn, *, start, end: panel)
    monkeypatch.setattr(factors_runner.factor_library, "library", dict)
    start, end = window
    code = factors_runner.run_validate("postgresql://stub/none", start=start, end=end, log=lambda _: None)
    assert code == 1


def test_validate_run_books_a_failure_and_reraises(db, monkeypatch):
    def boom(conn, *, start, end):
        raise RuntimeError("db went away")

    monkeypatch.setattr(factors_runner.panel, "load", boom)
    with pytest.raises(RuntimeError, match="db went away"):
        factors_runner.run_validate(
            "postgresql://stub/none", start=dt.date(2021, 1, 1), end=None, log=lambda _: None
        )
    rows, status, error, _ = _finish_params(db)
    assert (rows, status) == (0, "failed") and "db went away" in error


# --- CLI ----------------------------------------------------------------------------------------
class _Calls:
    def __init__(self, code=0):
        self.code = code
        self.calls = []

    def __call__(self, url, **kw):
        self.calls.append((url, kw))
        return self.code


def test_cli_factors_validate_calls_run_validate_with_default_start(db, monkeypatch):
    rec = _Calls(0)
    monkeypatch.setattr(factors_runner, "run_validate", rec)
    assert cli.main(["factors", "validate"]) == 0
    ((url, kw),) = rec.calls
    assert url == "postgresql://stub/none"
    assert kw["start"] == dt.date(2017, 1, 1)
    assert kw["end"] is None


def test_cli_factors_validate_passes_parsed_dates(db, monkeypatch):
    rec = _Calls(0)
    monkeypatch.setattr(factors_runner, "run_validate", rec)
    assert cli.main(["factors", "validate", "--start", "2020-03-02", "--end", "2021-06-30"]) == 0
    ((_, kw),) = rec.calls
    assert (kw["start"], kw["end"]) == (dt.date(2020, 3, 2), dt.date(2021, 6, 30))


def test_cli_factors_validate_returns_the_exit_code_of_the_run(db, monkeypatch):
    monkeypatch.setattr(factors_runner, "run_validate", _Calls(1))
    assert cli.main(["factors", "validate"]) == 1


def test_cli_factors_validate_rejects_a_bad_date(db, monkeypatch):
    rec = _Calls(0)
    monkeypatch.setattr(factors_runner, "run_validate", rec)
    with pytest.raises(SystemExit) as e:
        cli.main(["factors", "validate", "--start", "not-a-date"])
    assert e.value.code not in (0, None)
    assert rec.calls == []


def test_cli_factors_needs_a_subcommand_and_help_lists_validate(db, capsys):
    with pytest.raises(SystemExit) as e:
        cli.main(["factors"])
    assert e.value.code not in (0, None)
    with pytest.raises(SystemExit) as e:
        cli.main(["factors", "--help"])
    assert e.value.code == 0
    assert "validate" in capsys.readouterr().out


# --- T14: maintain ------------------------------------------------------------------------------
def test_maintain_constants():
    assert factors_runner.REVALIDATE_DAYS == 90
    assert factors_runner.MAINTAIN_SESSIONS == 504


def _row(name, status="active", validated=None):
    return {"name": name, "status": status, "last_validated": validated}


def test_maintain_due_picks_active_factors_checked_90_or_more_days_ago_or_never():
    rows = [
        _row("NEVER", validated=None),
        _row("EXACT", validated=TODAY - dt.timedelta(days=90)),
        _row("OLD", validated=TODAY - dt.timedelta(days=400)),
        _row("FRESH", validated=TODAY - dt.timedelta(days=89)),
        _row("TODAY", validated=TODAY),
    ]
    assert factors_runner.due(rows, TODAY) == ["NEVER", "EXACT", "OLD"]


def test_maintain_due_skips_candidate_and_retired_rows():
    rows = [
        _row("CAND", status="candidate"),
        _row("DEAD", status="retired", validated=TODAY - dt.timedelta(days=500)),
        _row("LIVE"),
    ]
    assert factors_runner.due(rows, TODAY) == ["LIVE"]


def test_maintain_due_with_no_rows_is_empty():
    assert factors_runner.due([], TODAY) == []


def _flagged_row(name, status="active", validated=None, requested=None):
    return {**_row(name, status, validated), "review_requested_at": requested}


def test_maintain_due_includes_an_active_factor_flagged_after_its_last_validation_and_not_a_cleared_one():
    day = dt.timedelta
    rows = [
        _flagged_row("FLAGGED", validated=TODAY - day(days=10), requested=TODAY - day(days=1)),
        _flagged_row("SAME_DAY", validated=TODAY - day(days=3), requested=TODAY - day(days=3)),
        _flagged_row("NEVER_VALIDATED", validated=None, requested=TODAY - day(days=1)),
        _flagged_row("CLEARED", validated=TODAY - day(days=1), requested=TODAY - day(days=5)),
        _flagged_row("UNFLAGGED_FRESH", validated=TODAY - day(days=10), requested=None),
        _flagged_row("CAND", status="candidate", validated=None, requested=TODAY - day(days=1)),
        _flagged_row("DEAD", status="retired", validated=TODAY - day(days=10), requested=TODAY - day(days=1)),
    ]
    assert factors_runner.due(rows, TODAY) == ["FLAGGED", "SAME_DAY", "NEVER_VALIDATED"]


def test_maintain_due_flag_adds_to_the_age_rule_and_rows_without_the_column_still_work():
    rows = [
        _flagged_row(
            "OLD_CLEARED", validated=TODAY - dt.timedelta(days=200), requested=TODAY - dt.timedelta(days=300)
        ),
        _row("OLD_NO_COLUMN", validated=TODAY - dt.timedelta(days=200)),
        _row("FRESH_NO_COLUMN", validated=TODAY - dt.timedelta(days=5)),
    ]
    assert factors_runner.due(rows, TODAY) == ["OLD_CLEARED", "OLD_NO_COLUMN"]


def test_maintain_plan_retires_rejected_and_keeps_accepted(results):
    retire, keep = factors_runner.maintain_plan(results)
    assert sorted(retire) == ["NOISE"]  # EMPTY is not evaluable: skipped, not retired
    assert sorted(keep) == ["DOWN5", "UP5"]


def test_maintain_plan_of_nothing_is_nothing():
    assert factors_runner.maintain_plan([]) == ([], [])


class _Row(tuple):
    """A mkt.factors row readable by position (name, expression, status, last_validated, review_requested_at)
    or by column; a 4-value row means review_requested_at is NULL, as run_maintain selects all five."""

    COLS = ("name", "expression", "status", "last_validated", "review_requested_at")

    def __new__(cls, values):
        return super().__new__(cls, tuple(values) + (None,) * (len(cls.COLS) - len(values)))

    def __getitem__(self, i):
        return super().__getitem__(self.COLS.index(i) if isinstance(i, str) else i)


def _factor_rows():
    old = TODAY - dt.timedelta(days=120)
    return [
        _Row(("UP5", "$fnet", "active", old)),
        _Row(("NOISE", "$volume", "active", None)),
        _Row(("REC", "$fnet", "active", TODAY - dt.timedelta(days=10))),
        _Row(("CAND", "$fnet", "candidate", None)),
    ]


def _assigned(db, column):
    """Flat params of the UPDATE mkt.factors statements that assign `column`."""
    out = []
    for s, p in db.calls:
        if s.lower().startswith("update mkt.factors") and re.search(rf"\b{column}\s*=", s, re.I):
            out.append((s, _flat(p)))
    return out


def test_maintain_retires_an_active_factor_that_now_fails_and_keeps_its_metrics_history(
    db, panel, monkeypatch
):
    db.factor_rows = _factor_rows()
    upserts = _capture_upserts(monkeypatch)
    loads = []

    def fake_load(conn, *, start, end):
        loads.append((start, end))
        return panel

    monkeypatch.setattr(factors_runner.panel, "load", fake_load)
    lines: list[str] = []
    assert factors_runner.run_maintain("postgresql://stub/none", today=TODAY, log=lines.append) == 0

    assert len(loads) == 1
    retired = _assigned(db, "retired_at")
    assert retired, "a failing factor must be retired"
    retired_flat = [x for _, flat in retired for x in flat]
    assert "NOISE" in retired_flat and TODAY in retired_flat
    assert "UP5" not in retired_flat and "REC" not in retired_flat and "CAND" not in retired_flat

    passed = [flat for s, flat in _assigned(db, "last_validated") if not re.search(r"retired_at\s*=", s)]
    passed_flat = [x for flat in passed for x in flat]
    assert "UP5" in passed_flat and TODAY in passed_flat
    assert "NOISE" not in passed_flat

    touched = [x for _, p in db.calls for x in _flat(p)]
    assert "REC" not in touched and "CAND" not in touched

    metrics = dict(upserts)["factor_metrics"]
    assert {r["factor"] for r in metrics} == {"UP5", "NOISE"}
    assert {r["horizon"] for r in metrics} == set(HORIZONS)
    assert {r["factors_version"] for r in metrics} == {horsemoon_analytics.FACTORS_VERSION}
    assert {r["factor"] for r in dict(upserts)["factor_ic_daily"]} == {"UP5", "NOISE"}

    out = "\n".join(lines)
    assert re.search(r"retired\D*NOISE|NOISE\D*retired", out, re.I | re.S)
    assert "survivorship" in out.lower()
    rows, status, error, _ = _finish_params(db)
    assert (status, error) == ("ok", None) and rows > 0
    assert _booked(db, "factors_maintain")


def test_maintain_uses_the_stored_expression_so_manual_rows_work(db, panel, monkeypatch):
    db.factor_rows = [_Row(("MANUAL1", "-$fnet", "active", None))]
    upserts = _capture_upserts(monkeypatch)
    monkeypatch.setattr(factors_runner.panel, "load", lambda conn, *, start, end: panel)
    assert factors_runner.run_maintain("postgresql://stub/none", today=TODAY, log=lambda _: None) == 0
    rows = [r for r in dict(upserts)["factor_metrics"] if r["factor"] == "MANUAL1" and r["horizon"] == 5]
    assert rows and rows[0]["direction"] == -1 and rows[0]["accepted"] is True
    assert _assigned(db, "retired_at") == []


def test_maintain_with_nothing_due_prints_books_ok_with_zero_rows_and_exits_0(db, monkeypatch):
    db.factor_rows = [_Row(("REC", "$fnet", "active", TODAY - dt.timedelta(days=10)))]

    def no_load(conn, *, start, end):
        raise AssertionError("nothing is due: the panel must not be loaded")

    monkeypatch.setattr(factors_runner.panel, "load", no_load)
    lines: list[str] = []
    assert factors_runner.run_maintain("postgresql://stub/none", today=TODAY, log=lines.append) == 0
    assert "nothing due" in "\n".join(lines).lower()
    rows, status, error, _ = _finish_params(db)
    assert (rows, status, error) == (0, "ok", None)
    assert not any(s.lower().startswith("update mkt.factors") for s in db.sql())


def test_maintain_with_an_empty_factor_table_exits_0(db, monkeypatch):
    monkeypatch.setattr(factors_runner.panel, "load", lambda conn, *, start, end: pytest.fail("loaded"))
    lines: list[str] = []
    assert factors_runner.run_maintain("postgresql://stub/none", today=TODAY, log=lines.append) == 0
    assert "nothing due" in "\n".join(lines).lower()


def test_maintain_books_a_failure_and_changes_no_status(db, monkeypatch):
    db.factor_rows = _factor_rows()

    def boom(conn, *, start, end):
        raise RuntimeError("load failed")

    monkeypatch.setattr(factors_runner.panel, "load", boom)
    with pytest.raises(RuntimeError, match="load failed"):
        factors_runner.run_maintain("postgresql://stub/none", today=TODAY, log=lambda _: None)
    rows, status, error, _ = _finish_params(db)
    assert (rows, status) == (0, "failed") and "load failed" in error
    assert _assigned(db, "retired_at") == []


def test_maintain_command_calls_run_maintain_and_returns_its_code(db, monkeypatch):
    rec = _Calls(0)
    monkeypatch.setattr(factors_runner, "run_maintain", rec)
    assert cli.main(["factors", "maintain"]) == 0
    ((url, _),) = rec.calls
    assert url == "postgresql://stub/none"
    monkeypatch.setattr(factors_runner, "run_maintain", _Calls(1))
    assert cli.main(["factors", "maintain"]) == 1


def test_maintain_command_is_listed_in_factors_help(db, capsys):
    with pytest.raises(SystemExit) as e:
        cli.main(["factors", "--help"])
    assert e.value.code == 0
    assert "maintain" in capsys.readouterr().out


# --- R1: a factor that could not be evaluated is not a failed factor ------------------------------
def _writes(db):
    return [s for s in db.sql() if s.lower().startswith(("insert into mkt.factors", "update mkt.factors"))]


def _run_validate(monkeypatch, pnl, start, end, library=None):
    monkeypatch.setattr(factors_runner.panel, "load", lambda conn, *, start, end: pnl)
    monkeypatch.setattr(factors_runner.factor_library, "library", lambda: dict(library or FACTORS))
    lines: list[str] = []
    code = factors_runner.run_validate("postgresql://stub/none", start=start, end=end, log=lines.append)
    return code, lines


def test_validate_run_rejects_start_after_end_and_writes_nothing(db, monkeypatch):
    upserts = _capture_upserts(monkeypatch)
    monkeypatch.setattr(factors_runner.panel, "load", lambda conn, *, start, end: pytest.fail("loaded"))
    with pytest.raises(ValueError, match="start"):
        factors_runner.run_validate(
            "postgresql://stub/none", start=dt.date(2026, 1, 1), end=dt.date(2025, 1, 1), log=lambda _: None
        )
    assert upserts == [] and _writes(db) == []


def test_cli_factors_validate_rejects_start_after_end(db, monkeypatch):
    rec = _Calls(0)
    monkeypatch.setattr(factors_runner, "run_validate", rec)
    with pytest.raises(SystemExit) as e:
        cli.main(["factors", "validate", "--start", "2026-01-01", "--end", "2025-01-01"])
    assert e.value.code == 2
    assert rec.calls == []


def test_validate_run_with_no_session_in_the_window_is_booked_failed_and_writes_nothing(
    db, panel, monkeypatch
):
    upserts = _capture_upserts(monkeypatch)
    code, lines = _run_validate(monkeypatch, panel, dt.date(2030, 1, 1), dt.date(2030, 6, 30))
    assert code == 1 and lines
    assert upserts == [] and _writes(db) == []
    rows, status, error, _ = _finish_params(db)
    assert (rows, status) == (0, "failed") and error


def test_validate_all_marks_a_factor_with_no_counted_day_as_not_evaluable(results):
    by = _by_name(results)
    assert by["EMPTY"].evaluable is False
    assert all(by[n].evaluable for n in ("UP5", "DOWN5", "NOISE"))


def test_validate_all_treats_a_constant_factor_as_evaluable_and_rejected(panel):
    # it has values and labels on every date; its IC is undefined because it carries no information.
    # That is a verdict (reject, and retire in maintain), not missing data.
    start, end = panel.dates[0].astype(dt.date), panel.dates[-1].astype(dt.date)
    (flat,) = factors_runner.validate_all(panel, {"FLAT": parse("$close * 0 + 1")}, start, end)
    assert flat.metrics[5].n_days == 0
    assert flat.evaluable is True and flat.accepted is False
    assert factors_runner.maintain_plan([flat]) == (["FLAT"], [])


def test_validate_run_over_an_empty_universe_window_fails_and_leaves_active_factors_active(
    db, panel, monkeypatch
):
    import dataclasses

    empty_universe = dataclasses.replace(panel, universe=np.zeros_like(panel.universe))
    upserts = _capture_upserts(monkeypatch)
    start, end = panel.dates[0].astype(dt.date), panel.dates[-1].astype(dt.date)
    code, lines = _run_validate(monkeypatch, empty_universe, start, end)
    assert code == 1 and lines
    assert upserts == [] and _writes(db) == []  # no status change: an active factor stays active
    assert _finish_params(db)[1] == "failed"


def test_validate_store_factors_leaves_status_and_last_validated_of_a_not_evaluable_factor(results):
    conn = _Db()
    factors_runner.store_factors(conn, results, "seed")
    for sql, params in conn.calls:
        if "EMPTY" in _flat(params):
            assert not re.search(r"status\s*=\s*EXCLUDED", sql, re.I)
            assert not re.search(r"last_validated\s*=", sql, re.I)
            assert "'candidate'" in sql  # a brand-new row is still inserted as a candidate
            break
    else:
        pytest.fail("EMPTY was not stored")
    for sql, params in conn.calls:
        if "UP5" in _flat(params):
            assert re.search(r"status\s*=\s*EXCLUDED", sql, re.I)


def test_validate_report_lists_not_evaluable_names_apart_from_rejected(results, window):
    text = factors_runner.report(results, *window)
    assert re.search(r"not evaluable\D*EMPTY", text, re.I)
    assert re.search(r"rejected\D*1\b", text.lower())


def test_maintain_plan_skips_a_not_evaluable_factor(results):
    retire, keep = factors_runner.maintain_plan(results)
    assert "EMPTY" not in retire and "EMPTY" not in keep


def test_maintain_does_not_retire_a_factor_with_no_counted_day_and_logs_its_name(db, panel, monkeypatch):
    db.factor_rows = [_Row(("UP5", "$fnet", "active", None)), _Row(("GONE", "$pe", "active", None))]
    _capture_upserts(monkeypatch)
    monkeypatch.setattr(factors_runner.panel, "load", lambda conn, *, start, end: panel)
    lines: list[str] = []
    # R26: a partly not-evaluable run is flagged (exit 1), yet nothing is retired on missing data
    assert factors_runner.run_maintain("postgresql://stub/none", today=TODAY, log=lines.append) == 1
    touched = [x for _, flat in _assigned(db, "retired_at") + _assigned(db, "last_validated") for x in flat]
    assert "GONE" not in touched
    assert "not evaluable: GONE" in "\n".join(lines)


def test_validate_run_fails_when_every_factor_is_not_evaluable(db, panel, monkeypatch):
    upserts = _capture_upserts(monkeypatch)
    start, end = panel.dates[0].astype(dt.date), panel.dates[-1].astype(dt.date)
    code, _ = _run_validate(monkeypatch, panel, start, end, {"EMPTY": FACTORS["EMPTY"]})
    assert code == 1
    assert upserts == [] and _writes(db) == []
    assert _finish_params(db)[1] == "failed"


# --- R3: a stored expression that does not parse is skipped, not fatal ----------------------------
def test_maintain_skips_a_due_row_whose_expression_does_not_parse_still_validates_the_rest_and_fails_the_run(
    db, panel, monkeypatch
):
    db.factor_rows = [_Row(("BROKEN", "$close * (", "active", None)), _Row(("UP5", "$fnet", "active", None))]
    upserts = _capture_upserts(monkeypatch)
    monkeypatch.setattr(factors_runner.panel, "load", lambda conn, *, start, end: panel)
    lines: list[str] = []
    assert factors_runner.run_maintain("postgresql://stub/none", today=TODAY, log=lines.append) == 1
    assert any("BROKEN" in ln for ln in lines)
    rows, status, error, _ = _finish_params(db)  # R12: the run shows the broken row
    assert (status, error) == ("failed", "unparseable: BROKEN") and rows > 0
    assert {r["factor"] for r in dict(upserts)["factor_metrics"]} == {"UP5"}
    touched = [x for _, flat in _assigned(db, "retired_at") for x in flat]
    assert "BROKEN" not in touched
    assert "UP5" in [x for _, flat in _assigned(db, "last_validated") for x in flat]


# --- R11: a verdict needs MIN_EVAL_DAYS dates with enough pairs -----------------------------------
def _universe_on(panel, k):
    """The planted panel with the universe true on only `k` sessions (100 .. 100 + k)."""
    import dataclasses

    universe = np.zeros_like(panel.universe)
    universe[:, 100 : 100 + k] = True
    return dataclasses.replace(panel, universe=universe)


def _pb_on(panel, k):
    """The planted panel plus a strong factor `$pb` (= the signal) that exists on only `k` sessions."""
    import dataclasses

    pb = np.full_like(panel.fields["fnet"], np.nan)
    pb[:, 100 : 100 + k] = panel.fields["fnet"][:, 100 : 100 + k]
    return dataclasses.replace(panel, fields={**panel.fields, "pb": pb})


def test_min_eval_days_is_60():
    assert factors_runner.MIN_EVAL_DAYS == 60


@pytest.mark.parametrize(("k", "evaluable"), [(1, False), (59, False), (60, True)])
def test_validate_all_needs_60_dates_with_enough_pairs_for_a_verdict(panel, window, k, evaluable):
    (r,) = factors_runner.validate_all(_universe_on(panel, k), {"UP5": FACTORS["UP5"]}, *window)
    assert r.evaluable is evaluable


@pytest.mark.parametrize("k", [1, 59])
def test_maintain_does_not_retire_a_strong_factor_seen_on_too_few_dates_and_logs_it(
    db, panel, monkeypatch, k
):
    db.factor_rows = [_Row(("UP5", "$fnet", "active", None)), _Row(("THIN", "$pb", "active", None))]
    _capture_upserts(monkeypatch)
    monkeypatch.setattr(factors_runner.panel, "load", lambda conn, *, start, end: _pb_on(panel, k))
    lines: list[str] = []
    # R26: a not evaluable name now fails the run (exit 1), while the rest is still stored and stamped
    assert factors_runner.run_maintain("postgresql://stub/none", today=TODAY, log=lines.append) == 1
    touched = [x for _, flat in _assigned(db, "retired_at") + _assigned(db, "last_validated") for x in flat]
    assert "THIN" not in touched and "UP5" in touched
    assert "not evaluable: THIN" in "\n".join(lines)


def test_maintain_gives_a_verdict_to_a_factor_seen_on_60_dates(db, panel, monkeypatch):
    db.factor_rows = [_Row(("UP5", "$fnet", "active", None)), _Row(("THIN", "$pb", "active", None))]
    _capture_upserts(monkeypatch)
    monkeypatch.setattr(factors_runner.panel, "load", lambda conn, *, start, end: _pb_on(panel, 60))
    lines: list[str] = []
    # R20: a verdict, here "held": it exists on 60 of 400 sessions (coverage far under 0.9) and its
    # signal passes, so it is not retired, not stamped, and the run is flagged
    assert factors_runner.run_maintain("postgresql://stub/none", today=TODAY, log=lines.append) == 1
    assert "not evaluable" not in "\n".join(lines) and "held: THIN" in "\n".join(lines)
    touched = [x for _, flat in _assigned(db, "retired_at") + _assigned(db, "last_validated") for x in flat]
    assert "THIN" not in touched


def test_validate_run_over_a_window_shorter_than_60_sessions_fails_and_writes_nothing(db, panel, monkeypatch):
    upserts = _capture_upserts(monkeypatch)
    start, end = panel.dates[0].astype(dt.date), panel.dates[58].astype(dt.date)
    code, lines = _run_validate(monkeypatch, panel, start, end)
    assert code == 1 and lines
    assert upserts == [] and _writes(db) == []
    rows, status, error, _ = _finish_params(db)
    assert (rows, status) == (0, "failed") and "MIN_EVAL_DAYS" in error


# --- R10, R12: maintain failure rules -------------------------------------------------------------
def test_maintain_over_an_empty_universe_fails_and_writes_nothing(db, panel, monkeypatch):
    import dataclasses

    db.factor_rows = [_Row(("UP5", "$fnet", "active", None)), _Row(("NOISE", "$volume", "active", None))]
    upserts = _capture_upserts(monkeypatch)
    empty = dataclasses.replace(panel, universe=np.zeros_like(panel.universe))
    monkeypatch.setattr(factors_runner.panel, "load", lambda conn, *, start, end: empty)
    lines: list[str] = []
    assert factors_runner.run_maintain("postgresql://stub/none", today=TODAY, log=lines.append) == 1
    assert lines and upserts == [] and _writes(db) == []
    rows, status, error, _ = _finish_params(db)
    assert (rows, status) == (0, "failed") and "no due factor could be evaluated" in error


def test_maintain_names_every_unparseable_row_in_the_run_error(db, panel, monkeypatch):
    db.factor_rows = [
        _Row(("B1", "$close * (", "active", None)),
        _Row(("B2", "ref($close, -1)", "active", None)),
        _Row(("UP5", "$fnet", "active", None)),
    ]
    _capture_upserts(monkeypatch)
    monkeypatch.setattr(factors_runner.panel, "load", lambda conn, *, start, end: panel)
    assert factors_runner.run_maintain("postgresql://stub/none", today=TODAY, log=lambda _: None) == 1
    assert _finish_params(db)[2] == "unparseable: B1, B2"


# --- R9: the report is built before the commit ----------------------------------------------------
def _events(db):
    events: list[str] = []
    execute = db.execute

    def spy(sql, params=None):
        if " ".join(str(sql).split()).lower().startswith(("insert into mkt.factors", "update mkt.factors")):
            events.append("write")
        return execute(sql, params)

    db.execute = spy
    db.commit = lambda: events.append("commit")
    db.rollback = lambda: events.append("rollback")
    return events


def _assert_rolled_back_not_committed(events):
    after_write = events[events.index("write") :]
    assert "rollback" in after_write
    assert "commit" not in after_write[: after_write.index("rollback")]


def test_validate_run_with_a_failing_report_commits_nothing_and_books_failed(db, panel, monkeypatch):
    _capture_upserts(monkeypatch)
    events = _events(db)

    def boom(*a, **k):
        raise RuntimeError("report blew up")

    monkeypatch.setattr(factors_runner, "report", boom)
    start, end = panel.dates[0].astype(dt.date), panel.dates[-1].astype(dt.date)
    with pytest.raises(RuntimeError, match="report blew up"):
        _run_validate(monkeypatch, panel, start, end)
    _assert_rolled_back_not_committed(events)
    rows, status, error, _ = _finish_params(db)
    assert (rows, status) == (0, "failed") and "report blew up" in error


def test_maintain_with_a_failing_report_commits_nothing_and_books_failed(db, panel, monkeypatch):
    db.factor_rows = [_Row(("UP5", "$fnet", "active", None))]
    _capture_upserts(monkeypatch)
    events = _events(db)
    monkeypatch.setattr(factors_runner.panel, "load", lambda conn, *, start, end: panel)

    def boom(*a, **k):
        raise RuntimeError("report blew up")

    monkeypatch.setattr(factors_runner, "report", boom)
    with pytest.raises(RuntimeError, match="report blew up"):
        factors_runner.run_maintain("postgresql://stub/none", today=TODAY, log=lambda _: None)
    _assert_rolled_back_not_committed(events)
    rows, status, error, _ = _finish_params(db)
    assert (rows, status) == (0, "failed") and "report blew up" in error


# --- R20: low coverage alone is a data problem, not a verdict on the signal -----------------------
def _with_field(panel, name, values):
    import dataclasses

    return dataclasses.replace(panel, fields={**panel.fields, name: values})


def _gap_early(panel):
    """`$fnet` (the strong planted signal) is NaN on the first 45 of 400 sessions."""
    fnet = panel.fields["fnet"].copy()
    fnet[:, :45] = np.nan
    return _with_field(panel, "fnet", fnet)


def _gap_names(panel):
    """`$fnet` is missing for 30 of the 200 names on every date."""
    fnet = panel.fields["fnet"].copy()
    fnet[:30, :] = np.nan
    return _with_field(panel, "fnet", fnet)


@pytest.mark.parametrize("gap", [_gap_early, _gap_names])
def test_held_names_a_signal_that_passes_except_for_coverage(panel, window, gap):
    gapped = gap(panel)
    rs = factors_runner.validate_all(gapped, {"UP5": FACTORS["UP5"], "NOISE": FACTORS["NOISE"]}, *window)
    r = _by_name(rs)["UP5"]
    assert r.evaluable and not r.accepted and r.metrics[5].coverage < 0.9
    assert factors_runner.held(rs) == ["UP5"]
    assert factors_runner.maintain_plan(rs) == (["NOISE"], [])


def test_held_is_empty_for_accepted_failing_and_not_evaluable_results(results):
    assert factors_runner.held(results) == []


@pytest.mark.parametrize("gap", [_gap_early, _gap_names])
def test_maintain_holds_a_strong_factor_with_a_data_gap_and_flags_the_run(db, panel, monkeypatch, gap):
    db.factor_rows = [_Row(("UP5", "$fnet", "active", None)), _Row(("NOISE", "$volume", "active", None))]
    upserts = _capture_upserts(monkeypatch)
    monkeypatch.setattr(factors_runner.panel, "load", lambda conn, *, start, end: gap(panel))
    lines: list[str] = []
    assert factors_runner.run_maintain("postgresql://stub/none", today=TODAY, log=lines.append) == 1
    touched = [x for _, flat in _assigned(db, "retired_at") + _assigned(db, "last_validated") for x in flat]
    assert "UP5" not in touched and "NOISE" in touched
    assert {r["factor"] for r in dict(upserts)["factor_metrics"]} == {"UP5", "NOISE"}
    assert {r["factor"] for r in dict(upserts)["factor_ic_daily"]} == {"UP5", "NOISE"}
    out = "\n".join(lines)
    assert re.search(r"held: UP5 \(coverage 0\.\d{3} < 0\.9\)", out)  # R28: 3 decimals, floored
    assert re.search(r"held\D*UP5", out.split("Caveat")[0])  # the report lists them on a line
    rows, status, error, _ = _finish_params(db)
    assert (status, error) == ("failed", "coverage below threshold: UP5") and rows > 0


def test_maintain_error_joins_unparseable_and_held_names(db, panel, monkeypatch):
    db.factor_rows = [_Row(("BROKEN", "$close * (", "active", None)), _Row(("UP5", "$fnet", "active", None))]
    _capture_upserts(monkeypatch)
    monkeypatch.setattr(factors_runner.panel, "load", lambda conn, *, start, end: _gap_names(panel))
    assert factors_runner.run_maintain("postgresql://stub/none", today=TODAY, log=lambda _: None) == 1
    assert _finish_params(db)[2] == "unparseable: BROKEN; coverage below threshold: UP5"


def test_maintain_still_retires_a_factor_that_fails_coverage_and_a_signal_test(db, panel, monkeypatch):
    noise = np.random.default_rng(3).standard_normal(panel.fields["fnet"].shape)
    noise[:30, :] = np.nan
    db.factor_rows = [_Row(("THINNOISE", "$pb", "active", None)), _Row(("NOISE", "$volume", "active", None))]
    _capture_upserts(monkeypatch)
    monkeypatch.setattr(
        factors_runner.panel, "load", lambda conn, *, start, end: _with_field(panel, "pb", noise)
    )
    lines: list[str] = []
    assert factors_runner.run_maintain("postgresql://stub/none", today=TODAY, log=lines.append) == 0
    retired = [x for _, flat in _assigned(db, "retired_at") for x in flat]
    assert "THINNOISE" in retired and "NOISE" in retired
    assert "held:" not in "\n".join(lines)
    assert _finish_params(db)[1:3] == ("ok", None)


# --- R22: accepted never contradicts evaluable ------------------------------------------------------
def test_a_factor_on_too_few_dates_is_not_accepted_in_results_rows_report_and_plan(panel, window):
    (r,) = factors_runner.validate_all(_universe_on(panel, 59), {"UP5": FACTORS["UP5"]}, *window)
    assert r.evaluable is False and r.accepted is False
    assert {row["accepted"] for row in factors_runner.metric_rows([r])} == {False}
    assert factors_runner.maintain_plan([r]) == ([], []) and factors_runner.held([r]) == []
    text = factors_runner.report([r], *window)
    assert not re.search(r"\s-\d", text.split("Top")[0])
    assert "accepted 0, rejected 0" in text


# --- R24: the unparseable names survive a run with nothing to evaluate ----------------------------
def test_maintain_with_nothing_evaluable_still_names_the_unparseable_rows(db, panel, monkeypatch):
    db.factor_rows = [_Row(("BROKEN", "$close * (", "active", None)), _Row(("GONE", "$pe", "active", None))]
    _capture_upserts(monkeypatch)
    monkeypatch.setattr(factors_runner.panel, "load", lambda conn, *, start, end: panel)
    assert factors_runner.run_maintain("postgresql://stub/none", today=TODAY, log=lambda _: None) == 1
    rows, status, error, _ = _finish_params(db)
    assert (rows, status) == (0, "failed")
    assert error == "no due factor could be evaluated; unparseable: BROKEN"


# --- R25: the validate report and the maintain report word a coverage hold differently ----------------
def test_validate_report_says_failed_on_coverage_only_set_to_candidate_not_kept_active(panel, window):
    rs = factors_runner.validate_all(_gap_names(panel), {"UP5": FACTORS["UP5"]}, *window)
    assert factors_runner.held(rs) == ["UP5"]
    text = factors_runner.report(rs, *window)  # validate is the default mode
    assert re.search(r"failed on coverage only: UP5 \(set to candidate\)", text)
    assert "kept active" not in text and "held on coverage" not in text
    assert text == factors_runner.report(rs, *window, mode="validate")


def test_maintain_report_says_held_on_coverage_kept_active(panel, window):
    rs = factors_runner.validate_all(_gap_names(panel), {"UP5": FACTORS["UP5"]}, *window)
    text = factors_runner.report(rs, *window, mode="maintain")
    assert "held on coverage: UP5 (kept active; a data gap, not a verdict)" in text
    assert "failed on coverage only" not in text and "set to candidate" not in text


def test_maintain_run_prints_the_maintain_wording(db, panel, monkeypatch):
    db.factor_rows = [_Row(("UP5", "$fnet", "active", None))]
    _capture_upserts(monkeypatch)
    monkeypatch.setattr(factors_runner.panel, "load", lambda conn, *, start, end: _gap_names(panel))
    lines: list[str] = []
    factors_runner.run_maintain("postgresql://stub/none", today=TODAY, log=lines.append)
    out = "\n".join(lines)
    assert "held on coverage: UP5 (kept active; a data gap, not a verdict)" in out
    assert "set to candidate" not in out


# --- R26: a not evaluable name fails the maintain run, the evaluable rows are still stored ----------
def test_maintain_with_one_not_evaluable_and_one_evaluable_factor_books_failed_naming_it_and_exits_1(
    db, panel, monkeypatch
):
    db.factor_rows = [_Row(("UP5", "$fnet", "active", None)), _Row(("THIN", "$pb", "active", None))]
    upserts = _capture_upserts(monkeypatch)
    monkeypatch.setattr(factors_runner.panel, "load", lambda conn, *, start, end: _pb_on(panel, 59))
    lines: list[str] = []
    assert factors_runner.run_maintain("postgresql://stub/none", today=TODAY, log=lines.append) == 1
    rows, status, error, _ = _finish_params(db)
    assert (status, error) == ("failed", "not evaluable: THIN") and rows > 0
    assert {r["factor"] for r in dict(upserts)["factor_metrics"]} == {"UP5", "THIN"}
    touched = [x for _, flat in _assigned(db, "retired_at") + _assigned(db, "last_validated") for x in flat]
    assert "UP5" in touched and "THIN" not in touched


def test_maintain_error_names_every_not_evaluable_factor(db, panel, monkeypatch):
    db.factor_rows = [
        _Row(("UP5", "$fnet", "active", None)),
        _Row(("GONE", "$pe", "active", None)),
        _Row(("THIN", "$pb", "active", None)),
    ]
    _capture_upserts(monkeypatch)
    monkeypatch.setattr(factors_runner.panel, "load", lambda conn, *, start, end: _pb_on(panel, 59))
    assert factors_runner.run_maintain("postgresql://stub/none", today=TODAY, log=lambda _: None) == 1
    error = _finish_params(db)[2]
    assert error.startswith("not evaluable: ") and {"GONE", "THIN"} == set(error[15:].split(", "))


# --- R27: a NaN turnover is a data gap, not a verdict ------------------------------------------------
def _every_other_session(panel):
    """`$fnet` exists on even sessions only: half the coverage, and no two consecutive valid sessions."""
    fnet = panel.fields["fnet"].copy()
    fnet[:, 1::2] = np.nan
    return _with_field(panel, "fnet", fnet)


def test_held_covers_a_factor_whose_turnover_is_nan_from_a_data_gap(panel, window):
    rs = factors_runner.validate_all(
        _every_other_session(panel), {"UP5": FACTORS["UP5"], "NOISE": FACTORS["NOISE"]}, *window
    )
    r = _by_name(rs)["UP5"]
    m = r.metrics[5]
    assert math.isnan(m.turnover) and m.coverage < 0.9  # the data gap
    assert r.evaluable and not r.accepted and m.direction == 1 and m.rank_icir > 0.15
    assert factors_runner.held(rs) == ["UP5"]
    assert factors_runner.maintain_plan(rs) == (["NOISE"], [])


def test_held_still_ignores_a_nan_turnover_factor_with_no_signal(panel, window):
    noise = np.random.default_rng(4).standard_normal(panel.fields["fnet"].shape)
    noise[:, 1::2] = np.nan
    rs = factors_runner.validate_all(_with_field(panel, "pb", noise), {"PB": parse("$pb")}, *window)
    assert math.isnan(rs[0].metrics[5].turnover) and rs[0].evaluable
    assert factors_runner.held(rs) == []


# --- R28: the held log never shows a coverage that rounds up to the threshold --------------------------
@pytest.mark.parametrize(("cov", "shown"), [(0.8996, "0.899"), (0.89999, "0.899"), (0.5, "0.500")])
def test_held_log_never_prints_a_coverage_that_rounds_up_to_the_threshold(
    db, panel, window, monkeypatch, cov, shown
):
    import dataclasses

    (real,) = factors_runner.validate_all(panel, {"UP5": FACTORS["UP5"]}, *window)
    thin = dataclasses.replace(real.metrics[5], coverage=cov)
    fake = dataclasses.replace(real, metrics={**real.metrics, 5: thin}, accepted=False)
    db.factor_rows = [_Row(("UP5", "$fnet", "active", None))]
    _capture_upserts(monkeypatch)
    monkeypatch.setattr(factors_runner.panel, "load", lambda conn, *, start, end: panel)
    monkeypatch.setattr(factors_runner, "validate_all", lambda *a, **k: [fake])
    lines: list[str] = []
    assert factors_runner.run_maintain("postgresql://stub/none", today=TODAY, log=lines.append) == 1
    assert f"held: UP5 (coverage {shown} < 0.9)" in "\n".join(lines)


# --- T2: the report names the threshold set ---------------------------------------------------------
def test_report_names_the_threshold_set(results, window):
    from horsemoon_analytics import factor_eval

    lines = factors_runner.report(results, *window).splitlines()
    assert lines[1] == f"Thresholds: {factor_eval.describe(factor_eval.THRESHOLDS)}"
    assert lines[1].startswith("Thresholds: calibrated set B")
    assert "provisional" not in "\n".join(lines).lower()
    with_universe = factors_runner.report(results, *window, universe=123.0).splitlines()
    assert lines[1] in with_universe[:3]
