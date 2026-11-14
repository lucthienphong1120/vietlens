import datetime as dt
import re

import numpy as np
import pytest

from horsemoon_analytics import __main__ as cli
from horsemoon_analytics import backtest_runner
from horsemoon_analytics.backtest import Signal, Skip, Trade, run
from horsemoon_analytics.backtest_runner import (
    Data,
    Rule,
    ScoreRow,
    build_signals,
    gate_split,
    load,
    parse_rule,
    report,
    run_rule,
)
from horsemoon_analytics.pipeline import Bars
from horsemoon_analytics.trade_plan import build_plan
from horsemoon_common.enums import Stage

START = "2026-01-05"
CAL = np.busday_offset(np.datetime64(START, "D"), np.arange(15), roll="forward")  # VNINDEX-like sessions
BAR = (20000, 20400, 19900, 20300)  # o, h, l, c: stays between the default sl and tp


# --- helpers ------------------------------------------------------------------------------------
def _bars(rows, vol=None, drop=()):
    """Bars from (o, h, l, c) tuples on the CAL sessions; v = 1e6 unless `vol` {index: v}; `drop` indices."""
    a = np.asarray(rows, dtype=float)
    n = len(a)
    v = np.full(n, 1e6)
    for i, x in (vol or {}).items():
        v[i] = x
    keep = np.array([i for i in range(n) if i not in drop], dtype=int)
    d, v, a = CAL[:n][keep], v[keep], a[keep]
    return Bars(d=d, o=a[:, 0], h=a[:, 1], l=a[:, 2], c=a[:, 3], v=v, value=v * a[:, 3])


def _flat_bars(n=15, bar=BAR, **kw):
    return _bars([bar] * n, **kw)


def _row(symbol, k, verdict="entry", stage="breakout", convergence=0, early_score=0, pivot=20000.0,
         ma20=19800.0, atr14=400.0):  # fmt: skip
    return ScoreRow(symbol, CAL[k], verdict, stage, convergence, early_score, pivot, ma20, atr14)


def _data(rows, bars, regimes=None, exchanges=None):
    ex = exchanges if exchanges is not None else {s: "HOSE" for s in bars}
    return Data(rows=rows, bars=bars, exchanges=ex, regimes=regimes or {}, calendar=CAL)


def _keys(signals):
    return {(s.symbol, s.d) for s in signals}


def _skips(skipped):
    return {(s.symbol, s.d, s.reason) for s in skipped}


ENTRY = Rule("verdict", "entry")


# --- T1: rule parsing and transition candidates -------------------------------------------------
def test_parse_rule_accepts_the_three_forms():
    assert parse_rule("verdict=entry") == Rule("verdict", "entry")
    assert parse_rule("early>=70") == Rule("early_score", 70)
    assert parse_rule("convergence>=65") == Rule("convergence", 65)


@pytest.mark.parametrize("text", ["nonsense", "", "early>70", "early>=abc", "verdict=bogus", "foo>=3"])
def test_parse_rule_rejects_bad_rule(text):
    with pytest.raises(ValueError):
        parse_rule(text)


def test_transition_only_first_session_rule_becomes_true():
    rows = [
        _row("BBB", 0, verdict="out"),  # defines the first loaded session
        _row("AAA", 0, verdict="watch"),
        _row("AAA", 1, verdict="entry"),  # becomes true here
        _row("AAA", 2, verdict="entry"),  # still true: not a candidate
        _row("AAA", 3, verdict="entry"),
    ]
    signals, skipped = build_signals(_data(rows, {"AAA": _flat_bars()}), ENTRY)
    assert _keys(signals) == {("AAA", CAL[1])}
    assert skipped == []


def test_skip_illiquid_candidates_unless_included():
    # live check on the dev DB: 83% of score rows carry the "illiquid" flag and they dominated the trades
    from dataclasses import replace

    rows = [_row("BBB", 0, verdict="out"), _row("AAA", 0, verdict="watch"), _row("AAA", 1, verdict="entry")]
    rows[2] = replace(rows[2], illiquid=True)
    data = _data(rows, {"AAA": _flat_bars()})
    signals, skipped = build_signals(data, ENTRY)
    assert signals == []
    assert _skips(skipped) == {("AAA", CAL[1], "illiquid")}
    signals, skipped = build_signals(data, ENTRY, include_illiquid=True)
    assert _keys(signals) == {("AAA", CAL[1])}
    assert skipped == []
    assert run_rule(data, ENTRY)["candidates"] == 1
    assert len(run_rule(data, ENTRY, include_illiquid=True)["skipped"]) == 0


def test_transition_first_loaded_session_is_never_a_candidate():
    rows = [_row("AAA", 0, verdict="entry"), _row("AAA", 1, verdict="entry")]
    signals, skipped = build_signals(_data(rows, {"AAA": _flat_bars()}), ENTRY)
    assert signals == []
    assert skipped == []


def test_transition_missing_row_on_previous_session_rearms_the_rule():
    rows = [
        _row("BBB", 0, verdict="out"),
        _row("CCC", 1, verdict="entry"),
        _row("CCC", 3, verdict="entry"),  # no row on session 2 -> not true -> true again
    ]
    signals, _ = build_signals(_data(rows, {"CCC": _flat_bars()}), ENTRY)
    assert _keys(signals) == {("CCC", CAL[1]), ("CCC", CAL[3])}


def test_transition_score_rules_use_thresholds():
    rows = [
        _row("BBB", 0, verdict="out"),
        _row("AAA", 1, early_score=60, convergence=40),
        _row("AAA", 2, early_score=75, convergence=72),  # crosses both 70 thresholds
        _row("AAA", 3, early_score=80, convergence=80),
    ]
    data = _data(rows, {"AAA": _flat_bars()})
    early, _ = build_signals(data, Rule("early_score", 70))
    conv, _ = build_signals(data, Rule("convergence", 70))
    assert _keys(early) == {("AAA", CAL[2])}
    assert _keys(conv) == {("AAA", CAL[2])}


# --- T2: levels, calendar T+1 and skips ---------------------------------------------------------
@pytest.mark.parametrize("stage", [Stage.BREAKOUT, Stage.NEAR_PIVOT])
def test_levels_match_build_plan_for_breakout(stage):
    b = _flat_bars()
    k = 2
    plan = build_plan(
        stage=stage,
        close=b.c[k],
        pivot=20000.0,
        ma20=19800.0,
        atr14=400.0,
        low10=b.l[max(0, k - 9) : k + 1].min(),
        high252=b.h[max(0, k - 251) : k + 1].max(),
        exchange="HOSE",
        regime_mult=None,
    )
    assert plan is not None and plan.sl < plan.trig < plan.tp1
    rows = [_row("BBB", 0, verdict="out"), _row("AAA", k, stage=stage.value)]
    signals, skipped = build_signals(_data(rows, {"AAA": b}), ENTRY)
    assert skipped == []
    assert len(signals) == 1
    s = signals[0]
    assert isinstance(s, Signal)
    assert (s.symbol, s.d, s.exchange) == ("AAA", CAL[k], "HOSE")
    assert (s.trig, s.sl, s.tp) == (plan.trig, plan.sl, plan.tp1)


def test_skip_no_plan_for_stage_without_plan():
    rows = [_row("BBB", 0, verdict="out"), _row("AAA", 2, stage="downtrend")]
    signals, skipped = build_signals(_data(rows, {"AAA": _flat_bars()}), ENTRY)
    assert signals == []
    assert _skips(skipped) == {("AAA", CAL[2], "no_plan")}


def test_skip_no_next_session_when_symbol_has_no_bar_on_next_calendar_date():
    rows = [_row("BBB", 0, verdict="out"), _row("AAA", 2)]
    b = _flat_bars(drop=(3,))  # AAA did not trade on CAL[3]
    signals, skipped = build_signals(_data(rows, {"AAA": b}), ENTRY)
    assert signals == []
    assert _skips(skipped) == {("AAA", CAL[2], "no_next_session")}


def test_skip_above_zone_when_next_session_opens_above_the_plan_buy_zone():
    # live check: without this, a gap open above the zone (even above tp1) was "filled" at the open
    rows = [_row("BBB", 0, verdict="out"), _row("AAA", 2)]  # breakout, pivot 20,000 → zone 20,000..21,000
    gap = [BAR] * 3 + [(21200, 21500, 21100, 21300)] + [BAR] * 11
    signals, skipped = build_signals(_data(rows, {"AAA": _bars(gap)}), ENTRY)
    assert signals == []
    assert _skips(skipped) == {("AAA", CAL[2], "above_zone")}
    at_top = [BAR] * 3 + [(21000, 21500, 20900, 21300)] + [BAR] * 11  # open == hi is still inside
    signals, skipped = build_signals(_data(rows, {"AAA": _bars(at_top)}), ENTRY)
    assert _keys(signals) == {("AAA", CAL[2])}
    assert skipped == []


def test_skip_no_volume_when_next_session_bar_has_zero_volume():
    rows = [_row("BBB", 0, verdict="out"), _row("AAA", 2)]
    b = _flat_bars(vol={3: 0})
    signals, skipped = build_signals(_data(rows, {"AAA": b}), ENTRY)
    assert signals == []
    assert _skips(skipped) == {("AAA", CAL[2], "no_volume")}


def test_skip_bad_levels_when_close_ran_far_above_pivot():
    # close 21000 vs pivot 20000: entry = 21000, sl clamps to 20350 > trig 20000 (checked via build_plan)
    b = _flat_bars(bar=(20900, 21100, 20900, 21000))
    plan = build_plan(
        stage=Stage.BREAKOUT, close=21000, pivot=20000.0, ma20=19800.0, atr14=400.0,
        low10=20900.0, high252=21100.0, exchange="HOSE", regime_mult=None,
    )  # fmt: skip
    assert plan is not None and plan.sl >= plan.trig
    rows = [_row("BBB", 0, verdict="out"), _row("AAA", 2)]
    signals, skipped = build_signals(_data(rows, {"AAA": b}), ENTRY)
    assert signals == []
    assert _skips(skipped) == {("AAA", CAL[2], "bad_levels")}


def test_tags_carry_stage_and_regime():
    rows = [
        _row("BBB", 0, verdict="out"),
        _row("AAA", 2, stage="breakout"),
        _row("DDD", 3, stage="near_pivot"),
    ]
    data = _data(rows, {"AAA": _flat_bars(), "DDD": _flat_bars()}, regimes={CAL[2]: "correction"})
    signals, _ = build_signals(data, ENTRY)
    tags = {s.symbol: s.tags for s in signals}
    assert tags["AAA"]["stage"] == "breakout"
    assert tags["AAA"]["regime"] == "correction"
    assert tags["DDD"]["stage"] == "near_pivot"
    assert tags["DDD"].get("regime") is None  # CAL[3] missing from regimes


# --- T3: one position per symbol and run_rule ---------------------------------------------------
def _two_signal_data():
    rows = [
        _row("BBB", 0, verdict="out"),
        _row("AAA", 1),  # signal 1: enters CAL[2], stays open to the end of the data
        _row("AAA", 2, verdict="watch"),
        _row("AAA", 3),  # signal 2 while the first trade is open
        _row("EEE", 1, stage="downtrend"),  # a candidate without a plan
    ]
    bars = {"AAA": _flat_bars(), "EEE": _flat_bars()}
    return _data(rows, bars, regimes={CAL[1]: "correction", CAL[3]: "correction"})


def test_position_open_blocks_second_signal_on_same_symbol():
    result = run_rule(_two_signal_data(), ENTRY)
    assert [t.signal_d for t in result["trades"]] == [CAL[1]]
    assert all(isinstance(x, Skip) for x in result["skipped"])
    assert ("AAA", CAL[3], "in_position") in _skips(result["skipped"])


def test_run_rule_counts_add_up():
    result = run_rule(_two_signal_data(), ENTRY)
    assert result["candidates"] == 3
    assert result["candidates"] == len(result["trades"]) + len(result["skipped"])
    assert _skips(result["skipped"]) == {("AAA", CAL[3], "in_position"), ("EEE", CAL[1], "no_plan")}


def test_run_rule_result_has_backtest_keys_and_groups():
    result = run_rule(_two_signal_data(), ENTRY)
    assert set(run([], {}, {})) | {"candidates"} <= set(result)
    assert set(result["by"]) == {"year", "stage", "regime"}
    assert result["by"]["year"]["2026"]["n"] == 1
    assert result["gate"] is None  # 15 sessions of scores: no 2-year hold-out
    assert result["by"]["stage"]["breakout"]["n"] == 1
    assert result["by"]["regime"]["correction"]["n"] == 1


# --- T4: text report ----------------------------------------------------------------------------
def test_report_shows_funnel_summary_and_groups():
    result = run_rule(_two_signal_data(), ENTRY)
    text = report(result, "verdict=entry", dt.date(2026, 1, 6), dt.date(2026, 1, 22))
    assert isinstance(text, str)
    assert "verdict=entry" in text
    assert re.search(r"candidates\D*3", text, re.I)
    assert re.search(r"trades\D*1\b", text, re.I)
    assert re.search(r"in_position\D*1\b", text)
    assert re.search(r"no_plan\D*1\b", text)
    assert "breakout" in text
    assert "correction" in text
    low = text.lower()
    for word in ("sharpe", "mdd", "turnover"):
        assert word in low


def test_report_with_no_trades():
    rows = [_row("BBB", 0, verdict="out"), _row("AAA", 2, stage="downtrend")]
    result = run_rule(_data(rows, {"AAA": _flat_bars()}), ENTRY)
    assert result["trades"] == []
    text = report(result, "verdict=entry", dt.date(2026, 1, 5), dt.date(2026, 1, 21))
    assert "verdict=entry" in text
    assert re.search(r"no_plan\D*1\b", text)


# --- T5: loader and CLI -------------------------------------------------------------------------
class _Conn:
    """Stands in for a psycopg connection: the CLI may set read_only and close it."""

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def close(self):
        pass


@pytest.fixture
def no_db(monkeypatch):
    """No DB: ANALYTICS_DATABASE_URL set, psycopg.connect a stub; `backtest_runner.load` patched per test."""
    monkeypatch.setenv("ANALYTICS_DATABASE_URL", "postgresql://stub/none")
    monkeypatch.setattr("psycopg.connect", lambda *a, **k: _Conn())


def test_load_is_the_public_loader():
    assert callable(load)


def test_cli_backtest_prints_report_from_loaded_data(no_db, monkeypatch, capsys):
    seen = {}

    def fake_load(conn, *, start, end):
        seen["args"] = (start, end)
        return _two_signal_data()

    monkeypatch.setattr(backtest_runner, "load", fake_load)
    assert cli.main(["backtest", "--rule", "verdict=entry"]) == 0
    assert seen["args"] == (None, None)
    out = capsys.readouterr().out
    assert "verdict=entry" in out
    assert re.search(r"candidates\D*3", out, re.I)


def test_cli_backtest_exits_1_without_rows(no_db, monkeypatch, capsys):
    empty = Data(rows=[], bars={}, exchanges={}, regimes={}, calendar=np.array([], dtype="datetime64[D]"))
    monkeypatch.setattr(backtest_runner, "load", lambda conn, *, start, end: empty)
    assert cli.main(["backtest", "--rule", "verdict=entry"]) == 1


def test_cli_backtest_rejects_bad_rule(no_db, monkeypatch):
    monkeypatch.setattr(backtest_runner, "load", lambda conn, *, start, end: _two_signal_data())
    try:
        code = cli.main(["backtest", "--rule", "nonsense"])
    except SystemExit as e:
        code = e.code
    assert code not in (0, None)


# --- limit orders for pullback (extended) plans --------------------------------------------------
def _extended_plan():
    # BAR closes 20,300 above the zone ma20 ± 0.5·atr14 = 19,600..20,000; low10 19,900, high252 20,400
    return build_plan(
        stage=Stage.EXTENDED, close=20300.0, pivot=None, ma20=19800.0, atr14=400.0,
        low10=19900.0, high252=20400.0, exchange="HOSE", regime_mult=None,
    )  # fmt: skip


def test_extended_plan_becomes_limit_signal_at_zone_top():
    plan = _extended_plan()
    assert plan is not None and plan.sl < plan.hi < plan.tp1
    rows = [_row("BBB", 0, verdict="out"), _row("AAA", 2, verdict="pullback", stage="extended", pivot=None)]
    signals, skipped = build_signals(_data(rows, {"AAA": _flat_bars()}), Rule("verdict", "pullback"))
    assert skipped == []
    (s,) = signals
    assert (s.limit, s.valid) == (True, 5)
    assert (s.trig, s.sl, s.tp) == (plan.hi, plan.sl, plan.tp1)
    (s3,) = build_signals(_data(rows, {"AAA": _flat_bars()}), Rule("verdict", "pullback"), limit_days=3)[0]
    assert s3.valid == 3


def test_extended_limit_signal_is_not_skipped_when_next_session_opens_above_the_zone():
    rows = [_row("BBB", 0, verdict="out"), _row("AAA", 2, verdict="pullback", stage="extended", pivot=None)]
    above = [BAR] * 3 + [(20600, 20800, 20500, 20700)] * 2 + [(20500, 20600, 19950, 20100)] + [BAR] * 9
    data = _data(rows, {"AAA": _bars(above)})
    signals, skipped = build_signals(data, Rule("verdict", "pullback"))
    assert _keys(signals) == {("AAA", CAL[2])}
    assert skipped == []
    result = run_rule(data, Rule("verdict", "pullback"))
    (t,) = result["trades"]
    assert (t.entry, t.entry_d) == (_extended_plan().hi, CAL[5])  # 3rd session of the order: low 19,950


def test_extended_limit_is_the_plan_entry_when_the_close_is_inside_the_zone():
    # review L2: sl / tp1 hang off plan.entry = clamp(close, lo, hi), which is < hi for a close in the zone
    plan = build_plan(
        stage=Stage.EXTENDED, close=20300.0, pivot=None, ma20=20300.0, atr14=800.0,
        low10=19900.0, high252=20400.0, exchange="HOSE", regime_mult=None,
    )  # fmt: skip
    assert plan is not None and plan.entry < plan.hi and plan.sl < plan.entry < plan.tp1
    rows = [
        _row("BBB", 0, verdict="out"),
        _row("AAA", 2, verdict="pullback", stage="extended", pivot=None, ma20=20300.0, atr14=800.0),
    ]
    (s,) = build_signals(_data(rows, {"AAA": _flat_bars()}), Rule("verdict", "pullback"))[0]
    assert (s.limit, s.trig, s.sl, s.tp) == (True, plan.entry, plan.sl, plan.tp1)


def test_extended_limit_signal_survives_a_zero_volume_next_session():
    # review L3: the order is valid for several sessions; simulate itself passes over zero-volume bars
    rows = [_row("BBB", 0, verdict="out"), _row("AAA", 2, verdict="pullback", stage="extended", pivot=None)]
    data = _data(rows, {"AAA": _flat_bars(vol={3: 0})})
    signals, skipped = build_signals(data, Rule("verdict", "pullback"))
    assert _keys(signals) == {("AAA", CAL[2])}
    assert skipped == []
    (t,) = run_rule(data, Rule("verdict", "pullback"))["trades"]
    assert t.entry_d == CAL[4]  # CAL[3] had no volume; BAR's low 19,900 is under the 20,000 limit


def test_run_rule_rejects_limit_days_below_one():
    with pytest.raises(ValueError):
        run_rule(_two_signal_data(), ENTRY, limit_days=0)


# --- full-history fixes: session setting, planned-risk R, by-year table, gate line ----------------
class _Recorder:
    """A connection stub that records every statement and returns no rows."""

    def __init__(self):
        self.sql = []

    def execute(self, sql, params=None):
        self.sql.append(" ".join(sql.split()))
        return iter(())


def test_load_disables_parallel_query_before_reading():
    # the dev Postgres container's /dev/shm is too small for parallel workers on the 2.2M-row join
    conn = _Recorder()
    data = load(conn, start=None, end=None)
    assert data.rows == []
    assert conn.sql[0].lower() == "set max_parallel_workers_per_gather = 0"
    assert "mkt.scores_daily" in conn.sql[1]


def test_signals_carry_the_plan_entry_and_a_year_tag():
    plan = _extended_plan()
    rows = [
        _row("BBB", 0, verdict="out"),
        _row("AAA", 2, verdict="pullback", stage="extended", pivot=None),
        _row("CCC", 2, verdict="pullback"),  # a breakout plan: pivot 20,000, close 20,300 inside the zone
    ]
    bars = {"AAA": _flat_bars(), "CCC": _flat_bars()}
    signals, _ = build_signals(_data(rows, bars), Rule("verdict", "pullback"))
    by = {s.symbol: s for s in signals}
    assert by["AAA"].entry == plan.entry
    breakout = build_plan(
        stage=Stage.BREAKOUT, close=20300.0, pivot=20000.0, ma20=19800.0, atr14=400.0,
        low10=19900.0, high252=20400.0, exchange="HOSE", regime_mult=None,
    )  # fmt: skip
    assert breakout.entry > breakout.trig  # the planned entry is the close, above the trigger
    assert (by["CCC"].trig, by["CCC"].entry) == (breakout.trig, breakout.entry)
    assert by["AAA"].tags["year"] == by["CCC"].tags["year"] == "2026"


def _t(r, day):
    d = np.datetime64(day, "D")
    one = np.timedelta64(1, "D")
    return Trade("X", d, d + one, d + 2 * one, 100.0, 100.0, "tp", 1, r * 0.05, r, {})


def test_gate_split_uses_the_last_two_years_as_hold_out():
    first, last = dt.date(2020, 1, 2), dt.date(2026, 11, 10)
    test = [_t(0.5, "2022-03-01")] * 150 + [_t(0.5, "2024-11-10")] * 60  # the split date itself is test
    oos = [_t(-0.1, "2024-11-11")] * 40
    g = gate_split(test + oos, first, last)
    assert g["split"] == dt.date(2024, 11, 10)
    assert (g["n_test"], g["n_oos"]) == (210, 40)
    assert g["mean_r_test"] == pytest.approx(0.5) and g["mean_r_oos"] == pytest.approx(-0.1)
    assert (g["signals"], g["mean_r"], g["oos"], g["pass"]) == (True, True, False, False)
    assert gate_split(test + [_t(0.1, "2025-06-02")] * 40, first, last)["pass"] is True


def test_gate_split_is_none_for_a_short_history():
    assert gate_split([_t(0.5, "2026-03-02")], dt.date(2025, 10, 22), dt.date(2026, 11, 10)) is None
    assert gate_split([], dt.date(2024, 11, 10), dt.date(2026, 11, 10)) is None  # exactly 2 years


def test_report_prints_by_year_and_the_gate_line():
    result = run_rule(_two_signal_data(), ENTRY)
    text = report(result, "verdict=entry", dt.date(2026, 1, 6), dt.date(2026, 1, 22))
    assert re.search(r"by year", text, re.I) and "2026" in text
    assert text.lower().index("by year") < text.lower().index("by stage")
    assert re.search(r"gate.*n/a", text, re.I)
    assert "one-year window" not in text
    trades = [_t(0.5, "2022-03-01")] * 210 + [_t(-0.1, "2025-06-02")] * 40
    result["gate"] = gate_split(trades, dt.date(2020, 1, 2), dt.date(2026, 11, 10))
    text = report(result, "verdict=entry", dt.date(2020, 1, 2), dt.date(2026, 11, 10))
    gate_line = next(line for line in text.splitlines() if line.lower().startswith("gate"))
    assert "2024-11-10" in gate_line and "210" in gate_line and "40" in gate_line
    assert "FAIL" in gate_line


def test_breakout_plan_stays_a_stop_order():
    rows = [_row("BBB", 0, verdict="out"), _row("AAA", 2)]
    (s,) = build_signals(_data(rows, {"AAA": _flat_bars()}), ENTRY)[0]
    assert (s.limit, s.valid) == (False, 1)


def test_cli_backtest_passes_limit_days(no_db, monkeypatch, capsys):
    seen = {}
    real = backtest_runner.run_rule

    def spy(data, rule, max_hold, include_illiquid=False, limit_days=None):
        seen["limit_days"] = limit_days
        return real(data, rule, max_hold, include_illiquid, limit_days)

    monkeypatch.setattr(backtest_runner, "load", lambda conn, *, start, end: _two_signal_data())
    monkeypatch.setattr(backtest_runner, "run_rule", spy)
    assert cli.main(["backtest", "--rule", "verdict=entry", "--limit-days", "3"]) == 0
    assert seen["limit_days"] == 3
    assert re.search(r"limit\D*3", capsys.readouterr().out, re.I)
