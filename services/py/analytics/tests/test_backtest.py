import datetime as dt
from dataclasses import replace

import numpy as np
import pytest

from horsemoon_analytics.backtest import (
    GATE_MAX_DROP,
    GATE_MIN_R,
    GATE_MIN_SIGNALS,
    MAX_HOLD,
    TRADING_DAYS,
    Signal,
    Skip,
    Trade,
    Window,
    gate,
    run,
    simulate,
    summary,
    walk_forward,
)
from horsemoon_analytics.pipeline import Bars

ANN = np.sqrt(TRADING_DAYS)


# --- helpers ------------------------------------------------------------------------------------
def _bars(rows, start="2026-01-05"):
    """Bars from (o, h, l, c) tuples on consecutive business days; v = 1e6, value = v·c."""
    a = np.asarray(rows, dtype=float)
    n = len(a)
    d = np.busday_offset(np.datetime64(start, "D"), np.arange(n), roll="forward")
    v = np.full(n, 1e6)
    return Bars(d=d, o=a[:, 0], h=a[:, 1], l=a[:, 2], c=a[:, 3], v=v, value=v * a[:, 3])


def _flat(p):
    return (p, p, p, p)


def _sig(bars, k=0, **kw):
    base = {"symbol": "AAA", "exchange": "HOSE", "trig": 20000, "sl": 19000, "tp": 30000}
    base.update(kw)
    return Signal(d=bars.d[k], **base)


def _ret(entry, exit_):
    """Net return of the plan's A7 cost formula (0.1% slippage per side, 0.4% fees)."""
    return exit_ * 0.999 * 0.996 / (entry * 1.001) - 1


def _drift(n, first_close=20000):
    """A signal bar then n bars: open 20000, high 20500, low 19900, close 20000 + 10·k."""
    return _bars([_flat(first_close)] + [(20000, 20500, 19900, 20000 + 10 * k) for k in range(1, n + 1)])


# --- T1: entry rules, time stop, costs and R ----------------------------------------------------
def test_constants_match_plan():
    assert MAX_HOLD == 20
    assert TRADING_DAYS == 252
    assert GATE_MIN_SIGNALS == 200
    assert pytest.approx(0.3) == GATE_MIN_R
    assert pytest.approx(0.05) == GATE_MAX_DROP


def test_entry_fills_next_session_at_trigger_when_open_is_below():
    b = _bars([_flat(20000), (19900, 20300, 19800, 20100), (20100, 20400, 20000, 20200)])
    t = simulate(_sig(b), {"AAA": b})
    assert isinstance(t, Trade)
    assert t.entry == 20000  # open 19,900 < trig 20,000 → fills at the trigger
    assert t.symbol == "AAA"
    assert t.signal_d == b.d[0]
    assert t.entry_d == b.d[1]  # T+1, not the signal bar


def test_entry_fills_at_open_when_open_gaps_above_trigger():
    b = _bars([_flat(20000), (20500, 20800, 20400, 20600), (20600, 20900, 20500, 20700)])
    t = simulate(_sig(b), {"AAA": b})
    assert isinstance(t, Trade)
    assert t.entry == 20500  # max(open, trig)


def test_entry_fills_when_high_equals_trigger():
    b = _bars([_flat(20000), (19800, 20000, 19700, 19900), (19900, 20100, 19800, 20000)])
    t = simulate(_sig(b), {"AAA": b})
    assert isinstance(t, Trade)
    assert t.entry == 20000


def test_entry_skips_when_high_below_trigger():
    b = _bars([_flat(20000), (19800, 19990, 19700, 19900), (19900, 20100, 19800, 20000)])
    s = simulate(_sig(b), {"AAA": b})
    assert isinstance(s, Skip)
    assert s.reason == "no_trigger"
    assert s.symbol == "AAA"
    assert s.d == b.d[0]


def test_entry_skips_ceiling_locked_open():
    # ref 20,000 (HOSE ±7%) → ceil 21,400 (a valid 50đ tick); bar opens there with high == low
    b = _bars([_flat(20000), _flat(21400), (21400, 21600, 21200, 21500)])
    s = simulate(_sig(b), {"AAA": b})
    assert isinstance(s, Skip)
    assert s.reason == "ceiling_lock"


def test_entry_at_ceiling_open_with_range_is_not_locked():
    b = _bars([_flat(20000), (21400, 21400, 21000, 21400), (21400, 21600, 21200, 21500)])
    t = simulate(_sig(b), {"AAA": b})
    assert isinstance(t, Trade)
    assert t.entry == 21400  # h != l → sellers existed → fills at max(open, trig)


def test_entry_ceiling_band_depends_on_exchange():
    # 21,400 is the HOSE ceiling but only +7% on a HNX name whose ceiling is 22,000
    b = _bars([_flat(20000), _flat(21400), (21400, 21600, 21200, 21500)])
    t = simulate(_sig(b, exchange="HNX"), {"AAA": b})
    assert isinstance(t, Trade)
    assert t.entry == 21400
    b2 = _bars([_flat(20000), _flat(22000), (22000, 22200, 21800, 22100)])
    s = simulate(_sig(b2, exchange="HNX"), {"AAA": b2})
    assert isinstance(s, Skip) and s.reason == "ceiling_lock"


def test_entry_ceiling_check_precedes_trigger_check():
    b = _bars([_flat(20000), _flat(21400), (21400, 21600, 21200, 21500)])
    s = simulate(_sig(b, trig=22000, sl=20000), {"AAA": b})  # high 21,400 < trig 22,000 as well
    assert isinstance(s, Skip)
    assert s.reason == "ceiling_lock"


def test_entry_skips_without_bar():
    b = _bars([_flat(20000), (20000, 20300, 19900, 20100), (20100, 20400, 20000, 20200)])
    unknown = simulate(_sig(b, symbol="ZZZ"), {"AAA": b})
    assert isinstance(unknown, Skip) and unknown.reason == "no_bar"
    missing_date = simulate(replace(_sig(b), d=np.datetime64("2026-03-02")), {"AAA": b})
    assert isinstance(missing_date, Skip) and missing_date.reason == "no_bar"
    last_bar = simulate(_sig(b, k=2), {"AAA": b})  # signal on the last bar: no T+1 yet
    assert isinstance(last_bar, Skip) and last_bar.reason == "no_bar"


def test_entry_accepts_python_date_as_signal_date():
    b = _bars([_flat(20000), (20000, 20300, 19900, 20100), (20100, 20400, 20000, 20200)])
    sig = Signal(symbol="AAA", d=dt.date(2026, 1, 5), exchange="HOSE", trig=20000, sl=19000, tp=30000)
    t = simulate(sig, {"AAA": b})
    assert isinstance(t, Trade)
    assert t.entry_d == b.d[1]


def test_entry_rejects_sl_above_trig():
    b = _bars([_flat(20000), (20000, 20300, 19900, 20100), (20100, 20400, 20000, 20200)])
    for sl in (20000, 20500):
        with pytest.raises(ValueError):
            simulate(_sig(b, sl=sl), {"AAA": b})


def test_entry_rejects_tp_not_above_trig():
    b = _bars([_flat(20000), (20000, 20300, 19900, 20100), (20100, 20400, 20000, 20200)])
    for tp in (20000, 19500):
        with pytest.raises(ValueError):
            simulate(_sig(b, tp=tp), {"AAA": b})


def test_time_stop_exits_at_close_after_max_hold():
    b = _drift(29)
    t = simulate(_sig(b), {"AAA": b})  # default max_hold = 20
    assert isinstance(t, Trade)
    assert t.reason == "time"
    assert t.sessions == 20
    assert t.entry_d == b.d[1]
    assert t.exit_d == b.d[21]  # entry bar i=1 → i + 20
    assert t.exit == b.c[21] == 20210


def test_time_stop_respects_custom_max_hold():
    b = _drift(29)
    t = simulate(_sig(b), {"AAA": b}, max_hold=3)
    assert isinstance(t, Trade)
    assert (t.reason, t.sessions) == ("time", 3)
    assert t.exit_d == b.d[4]
    assert t.exit == b.c[4] == 20040


def test_time_stop_end_of_data_marks_to_close():
    b = _drift(4)  # entry bar 1, data ends at bar 4 — long before 20 sessions
    t = simulate(_sig(b), {"AAA": b})
    assert isinstance(t, Trade)
    assert t.reason == "end"
    assert t.sessions == 3
    assert t.exit_d == b.d[4]
    assert t.exit == b.c[4] == 20040


def test_cost_and_r_multiple():
    b = _bars([_flat(20000), (20000, 22500, 19900, 21000), (21000, 22600, 20900, 22000)])
    t = simulate(_sig(b, sl=19000), {"AAA": b})
    assert isinstance(t, Trade)
    assert (t.entry, t.exit, t.reason) == (20000, 22000, "end")
    expected = 22000 * 0.999 * 0.996 / (20000 * 1.001) - 1
    assert t.ret == pytest.approx(expected)
    assert t.r == pytest.approx(expected / 0.05)  # risk (20,000 − 19,000) / 20,000 = 5%
    assert t.tags == {}


def test_cost_makes_a_flat_trade_a_loser():
    b = _bars([_flat(20000), (20000, 20100, 19900, 20000), (20000, 20100, 19900, 20000)])
    t = simulate(_sig(b), {"AAA": b})
    assert isinstance(t, Trade)
    assert t.ret == pytest.approx(0.999 * 0.996 / 1.001 - 1)
    assert t.ret < 0 and t.r < 0


def test_trade_carries_signal_tags():
    b = _drift(3)
    t = simulate(_sig(b, tags={"stage": "S2", "regime": "UP"}), {"AAA": b})
    assert isinstance(t, Trade)
    assert t.tags == {"stage": "S2", "regime": "UP"}


# --- T2: SL / TP exits --------------------------------------------------------------------------
def _exit_bars(*after_entry):
    """Signal bar, entry bar (open 20,000), then the given bars; sl 19,000 / tp 22,000 in the tests."""
    return _bars([_flat(20000), (20000, 20200, 19900, 20100), *after_entry])


def test_exit_stop_first_when_both_touched_in_one_bar():
    b = _exit_bars((20100, 22500, 18900, 20000), (20000, 20100, 19900, 20000))
    t = simulate(_sig(b, tp=22000), {"AAA": b})
    assert isinstance(t, Trade)
    assert (t.reason, t.exit) == ("sl", 19000)  # SL assumed first even though h >= tp
    assert t.sessions == 1
    assert t.exit_d == b.d[2]
    assert t.r < 0
    assert t.ret == pytest.approx(_ret(20000, 19000))
    assert t.r == pytest.approx(_ret(20000, 19000) / 0.05)


def test_exit_target_first_touch_fills_at_tp():
    b = _exit_bars((20100, 22100, 19900, 22000), (22000, 22100, 21900, 22000))
    t = simulate(_sig(b, tp=22000), {"AAA": b})
    assert isinstance(t, Trade)
    assert (t.reason, t.exit, t.sessions) == ("tp", 22000, 1)
    assert t.ret == pytest.approx(_ret(20000, 22000))
    assert t.r > 0


def test_exit_stop_first_touch_fills_at_sl():
    b = _exit_bars((20100, 20300, 20000, 20200), (20200, 20300, 18950, 19000))
    t = simulate(_sig(b, tp=22000), {"AAA": b})
    assert isinstance(t, Trade)
    assert (t.reason, t.exit, t.sessions) == ("sl", 19000, 2)
    assert t.exit_d == b.d[3]


def test_exit_gap_below_stop_fills_at_open():
    b = _exit_bars((18500, 18800, 18400, 18600), (18600, 18700, 18500, 18600))
    t = simulate(_sig(b, tp=22000), {"AAA": b})
    assert isinstance(t, Trade)
    assert (t.reason, t.exit) == ("sl", 18500)  # gapped through 19,000 → the open, not the level


def test_exit_gap_above_target_fills_at_open():
    b = _exit_bars((22500, 22800, 22400, 22600), (22600, 22700, 22500, 22600))
    t = simulate(_sig(b, tp=22000), {"AAA": b})
    assert isinstance(t, Trade)
    assert (t.reason, t.exit) == ("tp", 22500)


def test_exit_not_on_entry_session():
    # the entry bar spans both levels (l < sl, h >= tp) but T+1 has no exit; the stop hits on bar 3
    b = _bars(
        [
            _flat(20000),
            (20000, 23000, 18000, 20100),
            (20100, 20300, 20000, 20200),
            (20200, 20300, 18900, 19000),
        ]
    )
    t = simulate(_sig(b, tp=22000), {"AAA": b})
    assert isinstance(t, Trade)
    assert t.entry_d == b.d[1]
    assert (t.reason, t.exit, t.sessions) == ("sl", 19000, 2)
    assert t.exit_d == b.d[3]


def test_exit_stop_beats_time_stop_on_last_session():
    b = _exit_bars((20100, 20300, 18900, 19500), (19500, 19600, 19400, 19500))
    t = simulate(_sig(b, tp=22000), {"AAA": b}, max_hold=1)
    assert isinstance(t, Trade)
    assert (t.reason, t.exit) == ("sl", 19000)


def test_exit_time_stop_when_no_level_touched():
    b = _exit_bars((20100, 20300, 20000, 20200), (20200, 20300, 20100, 20250), (20250, 20300, 20100, 20260))
    t = simulate(_sig(b, tp=22000), {"AAA": b}, max_hold=2)
    assert isinstance(t, Trade)
    assert (t.reason, t.exit, t.sessions) == ("time", 20250, 2)


# --- T3: run, summary, grouping -----------------------------------------------------------------
def _run_bars():
    a = _bars(
        [
            _flat(20000),
            (20000, 20200, 19900, 20100),
            (20100, 20500, 20000, 20400),
            (20400, 22300, 20300, 22200),
        ]
    )
    b = _bars(
        [
            _flat(20000),
            (20000, 20200, 19900, 20100),
            (20100, 20100, 18900, 19000),
            (19000, 19100, 18900, 19000),
        ]
    )
    return a, b


def test_run_summary_and_group_by_tag():
    a, b = _run_bars()
    signals = [
        _sig(a, symbol="AAA", tp=22000, tags={"stage": "S1"}),  # tp on bar 3: sessions 2
        _sig(b, symbol="BBB", tp=22000, tags={"stage": "S2"}),  # sl on bar 2: sessions 1
        _sig(a, symbol="AAA", trig=25000, tp=26000, tags={"stage": "S1"}),  # high 20,200 < 25,000
    ]
    out = run(signals, {"AAA": a, "BBB": b}, {"group_by": ("stage",)})
    r_tp = _ret(20000, 22000) / 0.05
    r_sl = _ret(20000, 19000) / 0.05
    assert [t.symbol for t in out["trades"]] == ["AAA", "BBB"]
    assert [t.reason for t in out["trades"]] == ["tp", "sl"]
    assert [s.reason for s in out["skipped"]] == ["no_trigger"]
    assert out["skipped"][0].symbol == "AAA"
    s = out["summary"]
    assert s["n"] == 2
    assert s["win_rate"] == pytest.approx(0.5)
    assert s["mean_r"] == pytest.approx((r_tp + r_sl) / 2)
    assert s["mean_sessions"] == pytest.approx(1.5)
    by = out["by"]["stage"]
    assert set(by) == {"S1", "S2"}
    assert by["S1"]["n"] == 1 and by["S1"]["win_rate"] == pytest.approx(1.0)
    assert by["S1"]["mean_r"] == pytest.approx(r_tp)
    assert by["S1"]["mean_sessions"] == pytest.approx(2.0)
    assert by["S2"]["n"] == 1 and by["S2"]["win_rate"] == pytest.approx(0.0)
    assert by["S2"]["mean_r"] == pytest.approx(r_sl)
    assert by["S2"]["mean_sessions"] == pytest.approx(1.0)


def test_run_group_by_missing_tag_uses_none():
    a, b = _run_bars()
    signals = [
        _sig(a, symbol="AAA", tp=22000, tags={"stage": "S1"}),
        _sig(b, symbol="BBB", tp=22000),  # no "stage" tag
    ]
    out = run(signals, {"AAA": a, "BBB": b}, {"group_by": ("stage", "phase")})
    assert set(out["by"]["stage"]) == {"S1", None}
    assert out["by"]["stage"][None]["n"] == 1
    assert set(out["by"]["phase"]) == {None}  # nobody has a phase tag
    assert out["by"]["phase"][None]["n"] == 2


def test_run_without_group_by_has_empty_by():
    a, b = _run_bars()
    out = run([_sig(a, tp=22000)], {"AAA": a, "BBB": b}, {})
    assert out["by"] == {}
    assert out["summary"]["n"] == 1


def test_run_max_hold_param_overrides_default():
    b = _drift(29)
    out = run([_sig(b)], {"AAA": b}, {"max_hold": 3})
    assert out["trades"][0].sessions == 3
    out_default = run([_sig(b)], {"AAA": b}, {})
    assert out_default["trades"][0].sessions == 20


def test_run_empty_signals():
    out = run([], {}, {"group_by": ("stage",)})
    assert out["trades"] == [] and out["skipped"] == []
    assert out["summary"] == {"n": 0, "win_rate": None, "mean_r": None, "mean_sessions": None}
    assert out["by"] == {"stage": {}}
    assert len(out["equity"]["d"]) == 0 and len(out["equity"]["ret"]) == 0
    assert out["sharpe"] is None and out["mdd"] is None and out["turnover"] is None


def test_run_all_skipped_has_no_trades_and_no_error():
    a, _ = _run_bars()
    out = run([_sig(a, trig=25000, tp=26000), _sig(a, symbol="ZZZ")], {"AAA": a}, {})
    assert out["trades"] == []
    assert sorted(s.reason for s in out["skipped"]) == ["no_bar", "no_trigger"]
    assert out["summary"]["n"] == 0 and out["summary"]["mean_r"] is None


def test_run_summary_function_on_no_trades():
    assert summary([]) == {"n": 0, "win_rate": None, "mean_r": None, "mean_sessions": None}


# --- T4: equity curve, Sharpe, MDD, turnover ----------------------------------------------------
def test_equity_single_trade_compounds_to_trade_return():
    b = _bars(
        [
            _flat(20000),
            (20000, 20400, 19900, 20200),
            (20200, 20600, 20100, 20400),
            (20400, 20800, 20300, 20600),
        ]
    )
    out = run([_sig(b)], {"AAA": b}, {"max_hold": 2})  # entry bar 1, time stop at the close of bar 3
    (t,) = out["trades"]
    eq = out["equity"]
    assert np.array_equal(eq["d"], b.d[1:4])  # first entry date → last exit date
    expected = [20200 / 20020 - 1, 20400 / 20200 - 1, 20600 * 0.999 * 0.996 / 20400 - 1]
    assert eq["ret"] == pytest.approx(expected)
    assert np.prod(1 + eq["ret"]) - 1 == pytest.approx(t.ret)
    assert eq["equity"][-1] == pytest.approx(1 + t.ret)
    assert out["turnover"] == pytest.approx(168.0)  # (1 + 0 + 0 + 1) / 3 days × 252
    assert out["mdd"] == pytest.approx(0.0)  # the curve never falls
    arr = np.asarray(expected)
    assert out["sharpe"] == pytest.approx(arr.mean() / arr.std(ddof=1) * ANN)


def test_equity_two_overlapping_trades_equal_weight():
    x = _bars(
        [
            _flat(20000),
            (20000, 20200, 19900, 20100),
            (20100, 20300, 20000, 20200),
            (20200, 20400, 20100, 20300),
            (20300, 20400, 20200, 20300),
        ]
    )
    y = _bars(
        [
            _flat(10000),
            _flat(10000),
            (10000, 10100, 9950, 10050),
            (10050, 10150, 10000, 10100),
            (10100, 10200, 10050, 10150),
        ]
    )
    signals = [_sig(x, symbol="XXX"), _sig(y, k=1, symbol="YYY", trig=10000, sl=9500, tp=15000)]
    out = run(signals, {"XXX": x, "YYY": y}, {"max_hold": 2})
    # X is held on days 1-3 (bars 1..3), Y on days 2-4 (bars 2..4)
    rx = [20100 / 20020 - 1, 20200 / 20100 - 1, 20300 * 0.999 * 0.996 / 20200 - 1]
    ry = [10050 / 10010 - 1, 10100 / 10050 - 1, 10150 * 0.999 * 0.996 / 10100 - 1]
    expected = [rx[0], (rx[1] + ry[0]) / 2, (rx[2] + ry[1]) / 2, ry[2]]
    assert np.array_equal(out["equity"]["d"], x.d[1:5])
    assert out["equity"]["ret"] == pytest.approx(expected)
    # weights: 1 | .5 .5 | .5 .5 | 1 → turnover (1 + .5 + 0 + .5 + 1) / 4 days × 252
    assert out["turnover"] == pytest.approx(189.0)


def test_equity_cash_day_between_trades_is_zero():
    x = _bars(
        [
            _flat(20000),
            (20000, 20200, 19900, 20100),
            (20100, 20300, 20000, 20200),
            *[(20200, 20300, 20100, 20200)] * 4,
        ]
    )
    y = _bars(
        [
            *[_flat(20000)] * 4,
            (20000, 20200, 19900, 20100),
            (20100, 20300, 20000, 20200),
            (20200, 20300, 20100, 20200),
        ]
    )
    signals = [_sig(x, symbol="XXX"), _sig(y, k=3, symbol="YYY")]
    out = run(signals, {"XXX": x, "YYY": y}, {"max_hold": 1})
    a = 20100 / 20020 - 1
    b = 20200 * 0.999 * 0.996 / 20100 - 1
    assert np.array_equal(out["equity"]["d"], x.d[1:6])
    assert out["equity"]["ret"] == pytest.approx([a, b, 0.0, a, b])  # day 3: nothing open → cash
    # weights 1 1 0 1 1 → steps 1 + 0 + 1 + 1 + 0, plus the final exit to cash 1 → 4 / 5 days × 252
    assert out["turnover"] == pytest.approx(201.6)


def test_equity_sharpe_ddof1_and_mdd():
    closes = [20500, 19600, 19800, 21000, 20800]
    opens = [20000, *closes[:-1]]
    rows = [_flat(20000)] + [
        (o, max(o, c) + 100, min(o, c) - 100, c) for o, c in zip(opens, closes, strict=True)
    ]
    b = _bars(rows)
    out = run([_sig(b, sl=18000)], {"AAA": b}, {"max_hold": 4})  # entry bar 1, exit at the close of bar 5
    (t,) = out["trades"]
    assert t.reason == "time" and t.exit == 20800
    cur = np.array([*closes[:-1], 20800 * 0.999 * 0.996])
    prev = np.array([20020, *closes[:-1]])
    rets = cur / prev - 1
    assert out["equity"]["ret"] == pytest.approx(rets)
    assert out["sharpe"] == pytest.approx(rets.mean() / rets.std(ddof=1) * ANN)
    # peak after day 1 (E = 20500 / 20020), trough after day 2 (19600 / 20020): drawdown = 1 − 19600 / 20500
    assert out["mdd"] == pytest.approx(1 - 19600 / 20500)
    assert out["mdd"] > 0


def test_equity_single_day_has_no_sharpe_and_full_turnover():
    # the entry bar is the last bar: marked to its close the same day (sessions 0, one calendar day)
    b = _bars([_flat(20000), (20000, 20100, 19900, 19900)])
    out = run([_sig(b)], {"AAA": b}, {})
    (t,) = out["trades"]
    assert (t.reason, t.sessions) == ("end", 0)
    assert t.ret == pytest.approx(_ret(20000, 19900))
    assert out["equity"]["ret"] == pytest.approx([t.ret])
    assert out["sharpe"] is None  # fewer than 2 days
    assert out["mdd"] == pytest.approx(-t.ret)
    assert out["turnover"] == pytest.approx(504.0)  # (1 + 1) / 1 day × 252


def test_equity_none_without_trades():
    out = run([], {}, {})
    assert len(out["equity"]["d"]) == 0
    assert len(out["equity"]["ret"]) == 0
    assert len(out["equity"]["equity"]) == 0
    assert out["sharpe"] is None
    assert out["mdd"] is None
    assert out["turnover"] is None


# --- T5: walk-forward splitter and release gate -------------------------------------------------
def _bdays(first, last):
    d = np.arange(np.datetime64(first, "D"), np.datetime64(last, "D") + np.timedelta64(1, "D"))
    return d[np.is_busday(d)]


def test_walk_forward_windows_and_holdout():
    dates = _bdays("2015-01-02", "2026-11-06")
    windows, holdout = walk_forward(dates)
    assert holdout == (dt.date(2024, 11, 6), dt.date(2026, 11, 6))  # (start exclusive, last inclusive)
    assert len(windows) == 4
    assert all(isinstance(w, Window) for w in windows)
    assert windows[0].train == (dt.date(2015, 1, 2), dt.date(2020, 1, 2))
    assert windows[0].test == (dt.date(2020, 1, 2), dt.date(2021, 1, 2))
    assert windows[1].train == (dt.date(2016, 1, 2), dt.date(2021, 1, 2))
    assert windows[3].train == (dt.date(2018, 1, 2), dt.date(2023, 1, 2))
    # a 5th fold would end 2025-01-02, after the hold-out start
    assert windows[3].test == (dt.date(2023, 1, 2), dt.date(2024, 1, 2))


def test_walk_forward_too_short_has_no_folds():
    windows, holdout = walk_forward(_bdays("2020-01-02", "2022-06-30"))
    assert windows == []
    assert holdout == (dt.date(2020, 6, 30), dt.date(2022, 6, 30))
    windows, holdout = walk_forward(_bdays("2025-03-03", "2026-03-02"))  # shorter than the hold-out
    assert windows == []
    assert holdout == (dt.date(2025, 3, 3), dt.date(2026, 3, 2))  # clamped to the first date


def test_walk_forward_custom_years():
    windows, holdout = walk_forward(
        _bdays("2018-01-01", "2023-06-30"), train_years=2, test_years=1, holdout_years=1
    )
    assert holdout == (dt.date(2022, 6, 30), dt.date(2023, 6, 30))
    assert [w.train for w in windows] == [
        (dt.date(2018, 1, 1), dt.date(2020, 1, 1)),
        (dt.date(2019, 1, 1), dt.date(2021, 1, 1)),
    ]
    assert [w.test for w in windows] == [
        (dt.date(2020, 1, 1), dt.date(2021, 1, 1)),
        (dt.date(2021, 1, 1), dt.date(2022, 1, 1)),
    ]


def test_walk_forward_leap_day_rolls_to_28_feb():
    windows, holdout = walk_forward(
        _bdays("2016-02-29", "2020-02-28"), train_years=1, test_years=1, holdout_years=1
    )
    assert holdout == (dt.date(2019, 2, 28), dt.date(2020, 2, 28))
    assert len(windows) == 2  # the 2nd test ends exactly on the hold-out start (≤ is kept)
    assert windows[0].train == (dt.date(2016, 2, 29), dt.date(2017, 2, 28))
    assert windows[0].test == (dt.date(2017, 2, 28), dt.date(2018, 2, 28))
    assert windows[1].test == (dt.date(2018, 2, 28), dt.date(2019, 2, 28))


def _trade(r, signal_d):
    d = np.datetime64(signal_d, "D")
    return Trade(
        symbol="X",
        signal_d=d,
        entry_d=d + np.timedelta64(1, "D"),
        exit_d=d + np.timedelta64(2, "D"),
        entry=100.0,
        exit=100.0,
        reason="tp",
        sessions=1,
        ret=r * 0.05,
        r=r,
        tags={},
    )


def _cluster(r_first, r_second, n=100):
    """2n trades: n early ones (days 0-49) at r_first and n late ones (days 150-199) at r_second."""
    base = np.datetime64("2024-01-01", "D")
    day = np.timedelta64(1, "D")
    return [_trade(r_first, base + (k % 50) * day) for k in range(n)] + [
        _trade(r_second, base + (150 + k % 50) * day) for k in range(n)
    ]


def _oos(r, n=5):
    return [_trade(r, "2025-06-02") for _ in range(n)]


def test_gate_passes_all_four():
    out = gate(_cluster(0.4, 0.4), _oos(0.1), _cluster(0.4, 0.4))
    assert out == {"signals": True, "mean_r": True, "vs_old": True, "oos": True, "pass": True}


def test_gate_fails_on_too_few_signals():
    out = gate(_cluster(0.4, 0.4)[:199], _oos(0.1))
    assert out["signals"] is False
    assert out["pass"] is False
    assert out["mean_r"] and out["vs_old"] and out["oos"]


def test_gate_fails_on_low_mean_r():
    out = gate(_cluster(0.29, 0.29), _oos(0.1))
    assert out["mean_r"] is False
    assert out["pass"] is False
    assert out["signals"] and out["vs_old"] and out["oos"]


def test_gate_fails_when_second_half_is_worse_than_old_by_more_than_the_drop():
    # old 0.5 → tolerated floor 0.45; the new second half 0.44 is 0.06R worse
    out = gate(_cluster(0.5, 0.44), _oos(0.1), _cluster(0.5, 0.5))
    assert out["vs_old"] is False
    assert out["pass"] is False
    assert out["signals"] and out["mean_r"] and out["oos"]


def test_gate_fails_when_first_half_is_worse_than_old():
    out = gate(_cluster(0.44, 0.5), _oos(0.1), _cluster(0.5, 0.5))
    assert out["vs_old"] is False
    assert out["pass"] is False


def test_gate_tolerates_a_small_drop_against_old():
    out = gate(_cluster(0.5, 0.46), _oos(0.1), _cluster(0.5, 0.5))  # 0.04R worse ≤ 0.05
    assert out["vs_old"] is True
    assert out["pass"] is True


def test_gate_without_old_version_passes_vs_old():
    out = gate(_cluster(0.4, 0.4), _oos(0.1), None)
    assert out["vs_old"] is True
    assert out["pass"] is True
    assert gate(_cluster(0.4, 0.4), _oos(0.1)) == out


def test_gate_skips_a_half_that_is_empty_on_either_side():
    # old has only early trades: the late half is skipped even though the new late half is worse
    old_early_only = _cluster(0.5, 0.5)[:100]
    out = gate(_cluster(0.5, 0.35), _oos(0.1), old_early_only)
    assert out["vs_old"] is True
    # new has only early trades: the late half is skipped
    out = gate(_cluster(0.6, 0.6)[:100], _oos(0.1), _cluster(0.5, 0.9))
    assert out["vs_old"] is True


def test_gate_fails_on_negative_or_empty_oos():
    test = _cluster(0.4, 0.4)
    neg = gate(test, _oos(-0.1))
    assert neg["oos"] is False
    assert neg["pass"] is False
    assert neg["signals"] and neg["mean_r"] and neg["vs_old"]
    empty = gate(test, [])
    assert empty["oos"] is False
    assert empty["pass"] is False


def test_gate_zero_oos_is_not_negative():
    assert gate(_cluster(0.4, 0.4), _oos(0.0))["oos"] is True


# --- review round 1 regressions (F1–F4) ---------------------------------------------------------
def test_equity_held_trade_with_missing_bar_keeps_its_weight():
    # F1: AAA is open on days 1-4 but has no bar on day 3, while BBB (no trade) trades every day
    full = _bars([_flat(20000), *[(20000, 20300, 19900, 20100)] * 4])
    keep = np.array([0, 1, 2, 4])
    a = Bars(*(getattr(full, f)[keep] for f in ("d", "o", "h", "l", "c", "v", "value")))
    out = run([_sig(a)], {"AAA": a, "BBB": full}, {"max_hold": 2})  # entry day 1, time stop on day 4
    (t,) = out["trades"]
    assert (t.reason, t.exit_d) == ("time", full.d[4])
    assert np.array_equal(out["equity"]["d"], full.d[1:5])
    expected = [20100 / 20020 - 1, 0.0, 0.0, 20100 * 0.999 * 0.996 / 20100 - 1]
    assert out["equity"]["ret"] == pytest.approx(expected)  # day 3: still held, no price → 0
    assert np.prod(1 + out["equity"]["ret"]) - 1 == pytest.approx(t.ret)
    assert out["turnover"] == pytest.approx(126.0)  # (1 + 0 + 0 + 0 + 1) / 4 days × 252


def test_walk_forward_steps_by_test_years_without_overlap():
    # F2: with 2-year tests the folds must advance 2 years, so no test trade is counted twice
    windows, holdout = walk_forward(_bdays("2010-01-01", "2026-12-31"), train_years=5, test_years=2)
    assert holdout == (dt.date(2024, 12, 31), dt.date(2026, 12, 31))
    assert [w.test for w in windows] == [
        (dt.date(2015, 1, 1), dt.date(2017, 1, 1)),
        (dt.date(2017, 1, 1), dt.date(2019, 1, 1)),
        (dt.date(2019, 1, 1), dt.date(2021, 1, 1)),
        (dt.date(2021, 1, 1), dt.date(2023, 1, 1)),
    ]
    assert windows[1].train == (dt.date(2012, 1, 1), dt.date(2017, 1, 1))


def test_walk_forward_rejects_window_lengths_below_one():
    # review round 2 R1: test_years=0 never advanced the fold start and looped forever
    dates = _bdays("2010-01-01", "2026-12-31")
    for kw in ({"test_years": 0}, {"train_years": 0}, {"holdout_years": -1}):
        with pytest.raises(ValueError):
            walk_forward(dates, **kw)


def test_run_rejects_string_group_by():
    # review round 2 R2: "stage" was iterated as the keys "s", "t", "a", "g", "e"
    b = _drift(29)
    with pytest.raises(ValueError, match="group_by"):
        run([_sig(b)], {"AAA": b}, {"group_by": "stage"})


def test_simulate_rejects_max_hold_below_one():
    b = _drift(29)
    for bad in (0, -5):
        with pytest.raises(ValueError):
            simulate(_sig(b), {"AAA": b}, max_hold=bad)
        with pytest.raises(ValueError):
            run([_sig(b)], {"AAA": b}, {"max_hold": bad})


def test_run_rejects_unknown_param_keys():
    b = _drift(29)
    with pytest.raises(ValueError, match="maxhold"):
        run([_sig(b)], {"AAA": b}, {"maxhold": 5})


def test_simulate_rejects_unknown_exchange():
    # F4: "HSX" used to fall back to a 7% band with a 100đ tick and mis-skip as ceiling_lock
    b = _bars([_flat(9000), _flat(9600), (9600, 9700, 9500, 9600)])
    with pytest.raises(ValueError, match="HSX"):
        simulate(_sig(b, exchange="HSX", trig=9100, sl=8500, tp=12000), {"AAA": b})


# --- limit orders (pullback plans): buy when the session trades at or below the limit ------------
QUIET = (21000, 21100, 20500, 20800)  # stays above a 20,000 limit
CALM = (20000, 20200, 19900, 20100)  # after a fill: between sl 19,000 and tp 22,000


def _limit(bars, valid=1, **kw):
    return _sig(bars, limit=True, valid=valid, tp=22000, **kw)  # trig 20,000 is the limit price


def test_limit_fills_at_limit_when_low_reaches_it():
    b = _bars([_flat(21000), (20500, 20600, 19900, 20200), CALM, CALM])
    t = simulate(_limit(b), {"AAA": b})
    assert isinstance(t, Trade)
    assert t.entry == 20000  # opened above the limit, traded down through it → filled at the limit
    assert t.entry_d == b.d[1]
    assert (t.reason, t.exit_d) == ("end", b.d[3])
    assert t.ret == pytest.approx(_ret(20000, 20100))
    assert t.r == pytest.approx(_ret(20000, 20100) / 0.05)


def test_limit_fills_at_open_when_open_is_below_the_limit():
    b = _bars([_flat(21000), (19800, 20100, 19700, 19900), CALM])
    t = simulate(_limit(b), {"AAA": b})
    assert isinstance(t, Trade)
    assert t.entry == 19800  # min(open, limit)


def test_limit_does_not_fill_when_low_stays_above_it():
    b = _bars([_flat(21000), QUIET, (20500, 20600, 19900, 20200), CALM])
    s = simulate(_limit(b), {"AAA": b})  # valid = 1: only T+1 counts, and its low is 20,500
    assert isinstance(s, Skip)
    assert (s.reason, s.d) == ("no_fill", b.d[0])


def test_limit_waits_up_to_valid_sessions_then_exits_count_from_the_fill():
    rows = [_flat(21000), QUIET, QUIET, (20500, 20600, 19900, 20200), CALM, CALM, CALM]
    b = _bars(rows)
    assert simulate(_limit(b, valid=2), {"AAA": b}).reason == "no_fill"  # bars 1-2 never reach 20,000
    t = simulate(_limit(b, valid=3), {"AAA": b}, max_hold=2)
    assert isinstance(t, Trade)
    assert (t.entry, t.entry_d) == (20000, b.d[3])  # filled on the 3rd session of the order
    assert (t.reason, t.sessions, t.exit_d) == ("time", 2, b.d[5])  # max_hold counts from the fill bar


def test_limit_zero_volume_session_cannot_fill():
    b = _bars([_flat(21000), (19900, 19900, 19900, 19900), CALM])
    b.v[1] = 0
    s = simulate(_limit(b), {"AAA": b})
    assert isinstance(s, Skip) and s.reason == "no_fill"


def test_limit_fill_at_or_below_the_stop_is_skipped():
    b = _bars([_flat(21000), (18500, 18800, 18400, 18600), CALM])
    s = simulate(_limit(b), {"AAA": b})  # gapped far below the zone: min(open, limit) = 18,500 <= sl 19,000
    assert isinstance(s, Skip) and s.reason == "below_stop"


def test_limit_without_a_next_bar_is_no_bar():
    b = _bars([_flat(21000)])
    s = simulate(_limit(b, valid=5), {"AAA": b})
    assert isinstance(s, Skip) and s.reason == "no_bar"


def test_limit_no_exit_on_the_fill_bar_then_stop_next_session():
    b = _bars([_flat(21000), (20500, 20600, 18800, 19500), (19500, 19600, 18900, 19000), CALM])
    t = simulate(_limit(b), {"AAA": b})
    assert isinstance(t, Trade)
    assert (t.entry, t.reason, t.exit, t.sessions) == (20000, "sl", 19000, 1)


def test_limit_validity_must_be_at_least_one_and_only_limit_orders_take_it():
    b = _bars([_flat(21000), CALM, CALM])
    with pytest.raises(ValueError):
        simulate(_limit(b, valid=0), {"AAA": b})
    with pytest.raises(ValueError):
        simulate(_sig(b, valid=2), {"AAA": b})  # a stop order with a validity would silently ignore it


def test_limit_r_uses_the_planned_risk_not_the_distance_from_the_fill_to_the_stop():
    # review L1: a fill just above the stop made (fill − sl) tiny and R explode (46R for this trade)
    b = _bars([_flat(21000), (19050, 19200, 19020, 19100), (19100, 22100, 19050, 22000), CALM])
    t = simulate(_limit(b), {"AAA": b})
    assert isinstance(t, Trade)
    assert (t.entry, t.reason, t.exit) == (19050, "tp", 22000)
    assert t.r == pytest.approx(_ret(19050, 22000) / 0.05)  # planned risk (20,000 − 19,000) / 20,000
    lost = _bars([_flat(21000), (19050, 19200, 19020, 19100), (19100, 19150, 18900, 18950), CALM])
    t = simulate(_limit(lost), {"AAA": lost})
    assert (t.reason, t.exit) == ("sl", 19000)
    assert t.r == pytest.approx(_ret(19050, 19000) / 0.05)
    assert -1 < t.r < 0  # a small loss in planned-risk units, not −3.3R


def test_limit_order_ignores_the_ceiling_lock_check():
    # review L4: HOSE ref 20,000 → ceiling 21,400; the bar is locked there, below a 22,000 limit
    b = _bars([_flat(20000), _flat(21400), (21400, 21500, 21300, 21400)])
    t = simulate(_sig(b, limit=True, trig=22000), {"AAA": b})
    assert isinstance(t, Trade) and t.entry == 21400
    s = simulate(_sig(b, trig=21000), {"AAA": b})  # the same bar as a stop order is still skipped
    assert isinstance(s, Skip) and s.reason == "ceiling_lock"


def test_planned_entry_sets_the_risk_for_a_stop_order():
    # the plan's entry (20,500) is above the trigger; the fill at 20,000 sits 0.5% above the stop
    b = _bars([_flat(20000), (19950, 20300, 19920, 20100), (20100, 21100, 20050, 21000), CALM])
    planned = simulate(_sig(b, sl=19900, tp=21000, entry=20500), {"AAA": b})
    assert isinstance(planned, Trade)
    assert (planned.entry, planned.reason, planned.exit) == (20000, "tp", 21000)
    assert planned.r == pytest.approx(_ret(20000, 21000) / (600 / 20500))  # about 1.5R, not 8.8R
    by_fill = simulate(_sig(b, sl=19900, tp=21000), {"AAA": b})
    assert by_fill.r == pytest.approx(_ret(20000, 21000) / (100 / 20000))  # no planned entry: unchanged
    limit = _bars([_flat(21000), (19050, 19200, 19020, 19100), (19100, 22100, 19050, 22000), CALM])
    t = simulate(_limit(limit, entry=20400), {"AAA": limit})
    assert t.r == pytest.approx(_ret(19050, 22000) / (1400 / 20400))  # planned entry beats the limit price


def test_planned_entry_must_be_above_the_stop():
    b = _bars([_flat(20000), CALM, CALM])
    for bad in (19000, 18500):
        with pytest.raises(ValueError):
            simulate(_sig(b, entry=bad), {"AAA": b})  # sl is 19,000


def test_limit_fields_default_to_a_stop_order():
    b = _bars([_flat(20000), (19900, 20300, 19800, 20100), CALM])
    sig = _sig(b)
    assert (sig.limit, sig.valid) == (False, 1)
    t = simulate(sig, {"AAA": b})
    assert isinstance(t, Trade) and t.entry == 20000  # unchanged breakout fill: max(open, trig)
