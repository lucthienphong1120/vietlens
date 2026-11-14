"""Portfolio simulator (pf_sim): inputs T11, core T12, invariants / analytic / look-ahead T13, metrics T14.

Pure numpy, DB-free. Most tests build a tiny `SimInput` by hand (3-6 names x 8-40 sessions) with the local
`_inp(...)` builder. Test names carry the `-k` words of their task heading:
  T11 "adv or limit or cost"; T12 "simulate or lock or ceiling or floor or lot or cash or exposure";
  T13 "invariant or analytic or lookahead";  T14 "metric or sharpe or annual or turnover or hit or benchmark".
Names of tests that call `simulate` never contain a T11 word, so each task's filter only needs its own code.

Conventions the tests pin (beyond the plan text, see the tester's report):
  * `SimInput.ceiling` / `.floor` are boolean (S, T) flags (what `limit_flags` returns); `score` is (S, T),
    `exposure` (T,) in percent, `adv` / `close` / `close_ff` / `volume` are (S, T).
  * `SimResult.dates == inp.dates[start:end + 1]`; the arrays are aligned to it; nav[0] == p.nav0.
  * `Fill.price` is the raw close at the fill; `Fill.cost` is the friction in dong (fees + tax + slippage).
    A buy moves cash by -(shares * price + cost), a sell by +(shares * price - cost).
"""

import dataclasses
import math
from dataclasses import replace

import numpy as np
import pytest

from horsemoon_analytics import _math
from horsemoon_analytics.backtest import ROUND_TRIP_FEES, SLIPPAGE_PER_SIDE
from horsemoon_analytics.breadth import PRICE_BAND
from horsemoon_analytics.pf_params import PARAMS
from horsemoon_analytics.pf_sim import (
    BLOCK_REASONS,
    Fill,
    Period,
    SimInput,
    SimResult,
    adv,
    check_invariants,
    ew_benchmark,
    limit_flags,
    metrics,
    nav_metrics,
    simulate,
)

NAN = float("nan")
LOT = PARAMS.lot


# --- helpers ------------------------------------------------------------------------------------
def _ffill(a: np.ndarray) -> np.ndarray:
    out = np.array(a, dtype=float, copy=True)
    for i in range(out.shape[0]):
        last = NAN
        for t in range(out.shape[1]):
            if np.isfinite(out[i, t]):
                last = out[i, t]
            else:
                out[i, t] = last
    return out


def _dates(n: int) -> np.ndarray:
    return np.busday_offset(np.datetime64("2026-01-05", "D"), np.arange(n), roll="forward").astype(
        "datetime64[D]"
    )


def _inp(close, *, score=None, exposure=None, volume=None, adv_=None, ceiling=None, floor=None,
         start=0, end=None, symbols=None) -> SimInput:  # fmt: skip
    close = np.array(close, dtype=float, copy=True)
    s, t = close.shape
    symbols = tuple(symbols) if symbols is not None else tuple("ABCDEFGHIJKLMNOP"[:s])
    if volume is None:
        volume = np.where(np.isfinite(close), 1e6, NAN)
    if adv_ is None:
        adv_ = np.full((s, t), 1e15)
    if score is None:
        score = np.repeat(np.arange(s, 0, -1, dtype=float)[:, None], t, axis=1)
    if exposure is None:
        exposure = np.full(t, 100.0)
    return SimInput(
        dates=_dates(t), symbols=symbols, close=close, close_ff=_ffill(close),
        volume=np.array(volume, dtype=float), adv=np.array(adv_, dtype=float),
        ceiling=np.zeros((s, t), bool) if ceiling is None else np.array(ceiling, dtype=bool),
        floor=np.zeros((s, t), bool) if floor is None else np.array(floor, dtype=bool),
        score=np.array(score, dtype=float), exposure=np.array(exposure, dtype=float),
        start=start, end=t - 1 if end is None else end,
    )  # fmt: skip


def _flat(s: int, t: int, level: float = 10_000.0) -> np.ndarray:
    return np.full((s, t), level)


def _fills(res: SimResult, symbol: str | None = None, side: str | None = None) -> list[Fill]:
    return [
        f for f in res.fills if (symbol is None or f.symbol == symbol) and (side is None or f.side == side)
    ]


def _replay(res: SimResult, inp: SimInput, p) -> tuple[np.ndarray, np.ndarray]:
    """Independent rebuild of (shares (S, L), cash (L,)) from the fills alone."""
    ix = {s: i for i, s in enumerate(inp.symbols)}
    shares = np.zeros((len(inp.symbols), len(res.dates)))
    cash = np.full(len(res.dates), float(p.nav0))
    for f in res.fills:
        j = f.pos - inp.start
        sign = 1 if f.side == "buy" else -1
        shares[ix[f.symbol], j:] += sign * f.shares
        cash[j:] -= sign * f.shares * f.price + f.cost
    return shares, cash


def _independent_check(res: SimResult, inp: SimInput, p) -> list[str]:
    """Every invariant of T13 re-derived here, without `check_invariants`."""
    bad: list[str] = []
    shares, cash = _replay(res, inp, p)
    ff = inp.close_ff[:, inp.start : inp.end + 1]
    if not np.array_equal(res.dates, inp.dates[inp.start : inp.end + 1]):
        bad.append("dates")
    if np.any(shares < 0):
        bad.append("negative shares")
    if np.any(shares % p.lot != 0):
        bad.append("shares not whole lots")
    if not np.allclose(cash, res.cash, rtol=1e-12, atol=1e-3):
        bad.append("cash differs from the fills")
    if np.any(cash < -1e-6 * p.nav0):
        bad.append("negative cash")
    held = np.where(shares > 0, shares * ff, 0.0).sum(axis=0)
    if not np.allclose(res.nav, cash + held, rtol=1e-9, atol=1e-3):
        bad.append("nav != cash + shares * close_ff")
    ix = {s: i for i, s in enumerate(inp.symbols)}
    for sym in inp.symbols:
        bought = [(f.pos, f.shares) for f in _fills(res, sym, "buy")]
        for f in _fills(res, sym, "sell"):
            sold = sum(g.shares for g in _fills(res, sym, "sell") if g.pos <= f.pos)
            free = sum(n for pos, n in bought if pos <= f.pos - p.sell_lock)
            if sold > free:
                bad.append(f"sale inside the lock: {sym} at {f.pos}")
    for f in res.fills:
        i = ix[f.symbol]
        if not (np.isfinite(inp.close[i, f.pos]) and inp.volume[i, f.pos] > 0):
            bad.append(f"fill without a bar: {f.symbol} at {f.pos}")
        if f.side == "buy" and inp.ceiling[i, f.pos]:
            bad.append(f"buy at a ceiling: {f.symbol} at {f.pos}")
        if not math.isclose(f.price, inp.close[i, f.pos], rel_tol=1e-12):
            bad.append("fill price is not the close")
    cap = p.max_gross * (1 + 1e-9 if p.max_gross == 1.0 else 1.003)
    for j in sorted({f.pos - inp.start for f in res.fills if f.side == "buy"}):
        if held[j] / res.nav[j] > cap:
            bad.append(f"gross {held[j] / res.nav[j]:.4f} above the cap after a buy at {j}")
    return bad


# --- T11: adv ------------------------------------------------------------------------------------
def test_adv_is_mean_of_last_20_finite_values_including_t():
    value = np.arange(1.0, 41.0)[None, :]  # value[t] = t + 1
    a = adv(value)
    assert a.shape == value.shape
    assert a[0, 30] == pytest.approx(np.mean(value[0, 11:31]))  # positions t-19..t -> 21.5
    assert a[0, 9] == pytest.approx(np.mean(value[0, :10]))  # exactly 10 observations: first defined
    assert np.all(np.isnan(a[0, :9]))  # fewer than 10 observations


def test_adv_needs_ten_finite_sessions_in_the_window():
    value = np.full((2, 30), NAN)
    value[0, 7:16] = np.arange(1.0, 10.0)  # 9 finite values
    a = adv(value)
    assert np.isnan(a[0, 25])  # 9 < 10: undefined, even though some values exist
    value[0, 16] = 100.0  # a tenth finite value inside the window
    a = adv(value)
    assert a[0, 25] == pytest.approx(np.mean([*range(1, 10), 100.0]))  # mean of the finite ones only
    assert np.all(np.isnan(a[1]))  # a name without any value session has no adv


def test_adv_forgets_values_older_than_20_sessions():
    value = np.full((1, 60), NAN)
    value[0, :12] = 1e9  # old burst, finite
    value[0, 40:50] = 5.0
    a = adv(value)
    assert a[0, 49] == pytest.approx(5.0)  # the 1e9 values are 28+ sessions old


# --- T11: limit flags ----------------------------------------------------------------------------
def test_limit_hose_plus_7_percent_is_ceiling_and_plus_6_5_is_not():
    close = np.array([[20_000.0, 21_400.0], [20_000.0, 21_300.0]])  # 21400 = round_down_tick(20000 * 1.07)
    ceil_f, floor_f = limit_flags(close, ["HOSE", "HOSE"])
    assert ceil_f.dtype == bool and floor_f.dtype == bool
    assert ceil_f.tolist() == [[False, True], [False, False]]
    assert not floor_f.any()


def test_limit_floor_hose_and_the_first_session_has_no_flags():
    close = np.array([[20_000.0, 18_600.0], [20_000.0, 18_700.0]])  # 18600 = round_up_tick(20000 * 0.93)
    ceil_f, floor_f = limit_flags(close, ["HOSE", "HOSE"])
    assert floor_f.tolist() == [[False, True], [False, False]]  # 18700 is above floor + 0.1% of prev
    assert not ceil_f.any()


def test_limit_hnx_and_upcom_bands_use_100_dong_ticks():
    prev = 15_130.0
    rows = [16_600.0, 16_500.0, 13_700.0, 13_800.0]  # HNX +-10%: ceil 16600 (down), floor 13700 (up)
    close = np.array([[prev, c] for c in rows])
    ceil_f, floor_f = limit_flags(close, ["HNX"] * 4)
    assert ceil_f[:, 1].tolist() == [True, False, False, False]
    assert floor_f[:, 1].tolist() == [False, False, True, False]
    rows = [
        17_300.0,
        17_200.0,
        12_900.0,
        13_000.0,
    ]  # UPCOM +-15%: ceil 17399.5 -> 17300, floor 12860.5 -> 12900
    close = np.array([[prev, c] for c in rows])
    ceil_f, floor_f = limit_flags(close, ["UPCOM"] * 4)
    assert ceil_f[:, 1].tolist() == [True, False, False, False]
    assert floor_f[:, 1].tolist() == [False, False, True, False]


def test_limit_vectorised_tick_equals_math_tick_size_on_random_prices():
    rng = np.random.default_rng(11)
    prev = np.concatenate(
        [rng.uniform(1_000, 9_500, 60), rng.uniform(11_000, 50_000, 60), rng.uniform(54_000, 99_000, 60)]
    )
    for exchange in ("HOSE", "HNX", "UPCOM"):
        band = PRICE_BAND[exchange]
        ceil_m = np.array([_math.round_down_tick(float(x) * (1 + band), exchange) for x in prev], dtype=float)
        floor_m = np.array([_math.round_up_tick(float(x) * (1 - band), exchange) for x in prev], dtype=float)
        tick_c = np.array([_math.tick_size(float(x), exchange) for x in ceil_m], dtype=float)
        tick_f = np.array([_math.tick_size(float(x), exchange) for x in floor_m], dtype=float)
        ex = [exchange] * len(prev)
        # every probe is at least one tick away from the neighbouring tick, and 0.1% of prev is below a tick,
        # so a ceiling / floor off by one tick flips one of the probes
        at_ceil, _ = limit_flags(np.column_stack([prev, ceil_m]), ex)
        below_ceil, _ = limit_flags(np.column_stack([prev, ceil_m - tick_c]), ex)
        _, at_floor = limit_flags(np.column_stack([prev, floor_m]), ex)
        _, above_floor = limit_flags(np.column_stack([prev, floor_m + tick_f]), ex)
        assert at_ceil[:, 1].all(), exchange
        assert not below_ceil[:, 1].any(), exchange
        assert at_floor[:, 1].all(), exchange
        assert not above_floor[:, 1].any(), exchange


def test_limit_uses_the_last_finite_close_before_t():
    close = np.array([[20_000.0, NAN, NAN, 21_400.0, 21_400.0]])
    ceil_f, floor_f = limit_flags(close, ["HOSE"])
    assert ceil_f[0].tolist() == [False, False, False, True, False]  # pos 3 vs 20000; pos 4 vs 21400 (+0%)
    assert not floor_f.any()
    ceil_f, floor_f = limit_flags(np.array([[NAN, 20_000.0, 21_400.0]]), ["HOSE"])
    assert ceil_f[0].tolist() == [False, False, True]  # leading NaN: no reference, no flag


def test_limit_unknown_exchange_raises_value_error():
    with pytest.raises(ValueError):
        limit_flags(np.array([[20_000.0, 21_000.0]]), ["NYSE"])


def test_limit_dataclasses_and_block_reasons_are_exposed():
    assert BLOCK_REASONS == (
        "buy_no_bar",
        "buy_ceiling",
        "buy_cash",
        "sell_no_bar",
        "sell_floor",
        "sell_locked",
    )
    f = Fill(pos=3, symbol="A", side="buy", shares=100, price=1.0, cost=0.0)
    assert (f.pos, f.symbol, f.side, f.shares) == (3, "A", "buy", 100)
    assert Period(start=1, end=6, holdings={"A": 100}).holdings == {"A": 100}
    assert {f_.name for f_ in dataclasses.fields(SimInput)} >= {
        "dates", "symbols", "close", "close_ff", "volume", "adv", "ceiling", "floor", "score", "exposure",
        "start", "end",
    }  # fmt: skip


def test_cost_split_sums_to_round_trip_fees_and_slippage_is_per_side():
    assert PARAMS.buy_fee + PARAMS.sell_fee + PARAMS.sell_tax == pytest.approx(ROUND_TRIP_FEES)
    assert PARAMS.slippage == SLIPPAGE_PER_SIDE
    assert PARAMS.lot == 100 and PARAMS.sell_lock == 2 and PARAMS.max_adv == 0.05


# --- T12: the hand-computed two-rebalance example ------------------------------------------------
def _hand():
    """3 names, 10 sessions, K=2, R=5, nav0=1e9, no regime, max_weight 0.4 (so cash covers every buy).

    Decision 0 (A>B>C) executes at pos 1; decision 5 (B>C>A) at pos 6. Sizing uses the decision close,
    the fill uses the next close. See the arithmetic next to each assertion below.
    """
    close = np.array([
        [10_000, 10_200, 10_200, 10_200, 10_200, 11_000, 11_000, 11_000, 11_000, 11_000],  # A
        [20_000, 20_000, 20_000, 20_000, 20_000, 22_000, 22_000, 22_000, 22_000, 22_000],  # B
        [5_000, 5_000, 5_000, 5_000, 5_000, 5_000, 5_100, 5_100, 5_100, 5_100],  # C
    ], dtype=float)  # fmt: skip
    score = np.empty((3, 10))
    score[:, :5] = np.array([[3.0], [2.0], [1.0]])
    score[:, 5:] = np.array([[1.0], [3.0], [2.0]])
    inp = _inp(close, score=score)
    p = replace(PARAMS, nav0=1e9)
    res = simulate(inp, 2, 5, use_regime=False, max_weight=0.4, p=p)
    return inp, res, p


def test_simulate_two_rebalances_hand_computed_to_the_dong():
    inp, res, p = _hand()
    assert np.array_equal(res.dates, inp.dates)
    # pos 1: A target floor(0.4e9 / 10000 / 100) * 100 = 40000, filled at 10200: 408,000,000 + 0.25%
    #        B target 20000 at 20000: 400,000,000 + 1,000,000 = 401,000,000   -> cash 189,980,000
    # pos 5: NAV = 189,980,000 + 40000*11000 + 20000*22000 = 1,069,980,000; 0.4 * NAV = 427,992,000
    #        B -> floor(427,992,000 / 22000 / 100) = 194 lots = 19,400 (sell 600); C -> 855 lots = 85,500
    # pos 6: sells (0.35% = 0.15 fee + 0.1 tax + 0.1 slippage): A 40000 @ 11000 -> 440,000,000 - 1,540,000
    #        B 600 @ 22000 -> 13,200,000 - 46,200;  buy C 85,500 @ 5100 -> 436,050,000 + 1,090,125
    expected = {
        (1, "A", "buy", 40_000): 1_020_000.0,
        (1, "B", "buy", 20_000): 1_000_000.0,
        (6, "A", "sell", 40_000): 1_540_000.0,
        (6, "B", "sell", 600): 46_200.0,
        (6, "C", "buy", 85_500): 1_090_125.0,
    }
    got = {(f.pos, f.symbol, f.side, f.shares): f.cost for f in res.fills}
    assert set(got) == set(expected)
    for key, cost in expected.items():
        assert got[key] == pytest.approx(cost, rel=1e-12), key
    for f in res.fills:
        assert f.price == pytest.approx(inp.close[inp.symbols.index(f.symbol), f.pos])
    cash = [1e9, *[189_980_000.0] * 5, *[204_453_675.0] * 4]
    nav = [1e9, *[997_980_000.0] * 4, 1_069_980_000.0, *[1_067_303_675.0] * 4]
    np.testing.assert_allclose(res.cash, cash, rtol=1e-12)
    np.testing.assert_allclose(res.nav, nav, rtol=1e-12)
    # per-session one-side traded value (buys + sells) / 2 and costs
    traded = [0.0, 404_000_000.0, *[0.0] * 4, 444_625_000.0, 0.0, 0.0, 0.0]
    costs = [0.0, 2_020_000.0, *[0.0] * 4, 2_676_325.0, 0.0, 0.0, 0.0]
    np.testing.assert_allclose(res.traded, traded, rtol=1e-12, atol=1e-6)
    np.testing.assert_allclose(res.costs, costs, rtol=1e-12, atol=1e-6)
    assert res.n_names[9] == 2 and res.n_names[0] == 0
    assert res.gross[6] == pytest.approx((19_400 * 22_000 + 85_500 * 5_100) / 1_067_303_675.0)
    assert res.gross[0] == 0.0 and res.stuck == 0
    assert len(res.periods) == 2
    p0, p1 = res.periods
    assert (p0.start, p0.end) == (1, 6)
    assert {k: v for k, v in p0.holdings.items() if v} == {"A": 40_000, "B": 20_000}
    assert p1.start == 6
    assert {k: v for k, v in p1.holdings.items() if v} == {"B": 19_400, "C": 85_500}
    assert _independent_check(res, inp, p) == []
    assert check_invariants(res, inp, p) == []


def test_final_targets_of_a_window_ending_on_a_decision_day_equal_the_targets_executed_the_next_session():
    inp, full, p = _hand()  # decisions at pos 0 and 5; the pos-5 plan executes at pos 6
    res = simulate(replace(inp, end=5), 2, 5, use_regime=False, max_weight=0.4, p=p)
    executed = {k: v for k, v in full.periods[1].holdings.items() if v}
    assert executed == {"B": 19_400, "C": 85_500}
    assert res.final_targets is not None
    assert {k: v for k, v in res.final_targets.items() if v} == executed
    # the extra plan changes nothing else: the shorter window is a prefix of the long one
    assert [f for f in full.fills if f.pos <= 5] == list(res.fills)
    np.testing.assert_array_equal(res.nav, full.nav[:6])
    np.testing.assert_array_equal(res.cash, full.cash[:6])


def test_final_targets_is_none_when_the_last_session_is_not_a_decision_day_or_nothing_is_eligible():
    inp, full, p = _hand()
    assert full.final_targets is None  # end = 9 is not a decision session (0, 5)
    mid = simulate(replace(inp, end=3), 2, 5, use_regime=False, max_weight=0.4, p=p)
    assert mid.final_targets is None
    blind = replace(inp, score=np.full_like(inp.score, NAN), end=5)
    assert simulate(blind, 2, 5, use_regime=False, max_weight=0.4, p=p).final_targets is None


def test_a_one_session_window_returns_nav0_and_the_first_plan():
    inp, _, p = _hand()
    res = simulate(replace(inp, start=0, end=0), 2, 5, use_regime=False, max_weight=0.4, p=p)
    assert len(res.dates) == 1 and res.dates[0] == inp.dates[0]
    np.testing.assert_allclose(res.nav, [p.nav0])
    np.testing.assert_allclose(res.cash, [p.nav0])
    assert res.fills == () and res.periods == ()
    # A and B rank first; the plan is sized at the decision close (see _hand: 40,000 and 20,000 shares)
    assert res.final_targets == {"A": 40_000, "B": 20_000}
    assert check_invariants(res, replace(inp, start=0, end=0), p) == []


def test_metrics_turnover_drag_on_two_rebalance_example():
    _, res, _ = _hand()
    m = metrics(res)  # n = 9 daily returns
    turnover = (404_000_000 / 1e9 + 444_625_000 / 1_069_980_000) * 252 / 9
    drag = (2_020_000 / 1e9 + 2_676_325 / 1_069_980_000) * 252 / 9
    assert m["turnover"] == pytest.approx(turnover, rel=1e-12)
    assert m["cost_drag"] == pytest.approx(drag, rel=1e-12)
    assert m["total_return"] == pytest.approx(1_067_303_675 / 1e9 - 1, rel=1e-12)
    assert math.isnan(m["hit_rate"])  # no benchmark given
    assert m["avg_names"] == pytest.approx(np.mean(res.n_names))
    assert m["avg_gross"] == pytest.approx(np.mean(res.gross))


# --- T12: sell lock ------------------------------------------------------------------------------
def _top_switch(t: int, first_top: int, to: int, until: int, s: int = 3) -> np.ndarray:
    """Scores: `first_top` leads at positions < until, `to` leads from `until` on; the rest descend."""
    score = np.repeat(np.arange(s, 0, -1, dtype=float)[:, None], t, axis=1) * 0.1
    score[first_top, :until] = 5.0
    score[to, until:] = 5.0
    return score


def test_lock_shares_bought_at_j_are_first_sold_at_j_plus_2():
    # R=1, K=1: A is top at decision 0 only -> bought at pos 1; from decision 1 B leads, so the sale of A is
    # ordered at pos 2 = j + 1 (locked), retried, and fills at pos 3 = j + 2.
    inp = _inp(_flat(3, 8), score=_top_switch(8, 0, 1, 1))
    res = simulate(inp, 1, 1, use_regime=False, max_weight=0.4)
    buys = _fills(res, "A", "buy")
    assert [(f.pos, f.shares) for f in buys] == [(1, 400_000)]  # floor(0.4 * 1e10 / 1e4 / 100) * 100
    sells = _fills(res, "A", "sell")
    assert [(f.pos, f.shares) for f in sells] == [(3, 400_000)]  # nothing at pos 2
    shares, _ = _replay(res, inp, PARAMS)
    assert shares[0, 2] == 400_000 and shares[0, 3] == 0  # still held one session after the buy
    assert res.blocked.get("sell_locked", 0) >= 1
    assert set(res.blocked) <= set(BLOCK_REASONS)


def test_lock_sells_older_lots_first_and_retries_the_newer_lot():
    # A is bought at pos 1 (200,000 sized on a close of 20000) and topped up at pos 2 (price fell to 10000).
    # A leaves the top at decision 2 -> sale ordered at pos 3: the pos-1 lot is free (1 + 2 = 3), the pos-2
    # lot only from pos 4.
    close = _flat(3, 8)
    close[0, 0] = 20_000.0
    inp = _inp(close, score=_top_switch(8, 0, 1, 2))
    res = simulate(inp, 1, 1, use_regime=False, max_weight=0.4)
    buys = {f.pos: f.shares for f in _fills(res, "A", "buy")}
    assert buys[1] == 200_000 and buys[2] > 0
    sells = {f.pos: f.shares for f in _fills(res, "A", "sell")}
    assert sells == {3: 200_000, 4: buys[2]}
    assert res.blocked.get("sell_locked", 0) >= 1
    assert _independent_check(res, inp, PARAMS) == []


# --- T12: ceiling / floor / no bar ---------------------------------------------------------------
def test_ceiling_close_cancels_the_buy():
    ceiling = np.zeros((3, 10), bool)
    ceiling[0, 1] = True  # A closes at the ceiling on its execution session
    inp = _inp(_flat(3, 10), ceiling=ceiling)
    res = simulate(inp, 1, 10, use_regime=False, max_weight=0.4)  # a single decision, at pos 0
    assert _fills(res, "A") == []  # cancelled, and never chased on pos 2..9
    assert res.blocked.get("buy_ceiling", 0) >= 1
    np.testing.assert_allclose(res.nav, 1e10)
    np.testing.assert_allclose(res.cash, 1e10)


def test_ceiling_blocks_only_buys_and_floor_blocks_only_sells():
    ceiling = np.zeros((3, 8), bool)
    ceiling[0, 3] = True  # the sale of A at pos 3 happens on a ceiling close: allowed
    floor = np.zeros((3, 8), bool)
    floor[0, 1] = True  # the purchase of A at pos 1 happens on a floor close: allowed
    inp = _inp(_flat(3, 8), score=_top_switch(8, 0, 1, 2), ceiling=ceiling, floor=floor)
    res = simulate(inp, 1, 2, use_regime=False, max_weight=0.4)
    assert [f.pos for f in _fills(res, "A", "buy")] == [1]
    assert [f.pos for f in _fills(res, "A", "sell")] == [3]


def test_floor_close_defers_the_sell_to_the_next_session():
    floor = np.zeros((3, 8), bool)
    floor[0, 3] = True  # A is ordered out at decision 2 (executes at pos 3) but closes at the floor
    inp = _inp(_flat(3, 8), score=_top_switch(8, 0, 1, 2), floor=floor)
    res = simulate(inp, 1, 2, use_regime=False, max_weight=0.4)
    assert [(f.pos, f.shares) for f in _fills(res, "A", "buy")] == [(1, 400_000)]
    assert [(f.pos, f.shares) for f in _fills(res, "A", "sell")] == [(4, 400_000)]
    assert res.blocked.get("sell_floor", 0) >= 1
    assert res.blocked.get("sell_locked", 0) == 0  # bought at 1, free from 3: the floor is the only blocker


@pytest.mark.parametrize("kind", ["nan bar", "zero volume"])
def test_simulate_sell_blocked_by_no_bar_is_retried_the_next_session(kind):
    close = _flat(3, 8)
    volume = np.full((3, 8), 1e6)
    if kind == "nan bar":
        close[0, 3] = NAN
        volume[0, 3] = NAN
    else:
        volume[0, 3] = 0.0
    inp = _inp(close, volume=volume, score=_top_switch(8, 0, 1, 2))
    res = simulate(inp, 1, 2, use_regime=False, max_weight=0.4)
    assert [(f.pos, f.shares) for f in _fills(res, "A", "sell")] == [(4, 400_000)]
    assert res.blocked.get("sell_no_bar", 0) >= 1
    assert _independent_check(res, inp, PARAMS) == []


@pytest.mark.parametrize("kind", ["nan bar", "zero volume"])
def test_simulate_buy_without_a_bar_is_cancelled_not_chased(kind):
    close = _flat(3, 10)
    volume = np.full((3, 10), 1e6)
    if kind == "nan bar":
        close[0, 1] = NAN
        volume[0, 1] = NAN
    else:
        volume[0, 1] = 0.0
    inp = _inp(close, volume=volume)
    res = simulate(inp, 1, 10, use_regime=False, max_weight=0.4)  # one decision only
    assert _fills(res, "A") == []
    assert res.blocked.get("buy_no_bar", 0) >= 1
    np.testing.assert_allclose(res.cash, 1e10)


def test_simulate_stuck_name_is_valued_at_its_last_close_and_counted():
    close = _flat(3, 8)
    close[0, 3:] = NAN  # A delists after pos 2: held, never sellable again
    inp = _inp(close, score=_top_switch(8, 0, 1, 2))
    res = simulate(inp, 1, 2, use_regime=False, max_weight=0.4)
    assert _fills(res, "A", "sell") == []
    assert res.stuck == 1
    assert res.blocked.get("sell_no_bar", 0) >= 1
    shares, cash = _replay(res, inp, PARAMS)
    assert shares[0, -1] == 400_000
    assert res.nav[-1] == pytest.approx(
        cash[-1] + shares[0, -1] * 10_000.0 + shares[1:, -1] @ np.full(2, 10_000.0)
    )


# --- T12: whole lots, cash, liquidity ------------------------------------------------------------
def test_lot_orders_are_whole_lots_and_cash_stays_non_negative():
    # K=1, weight 1, nav0 1e10, close 1e4: target 1,000,000 shares costs 1.0025e10 > cash -> affordable lots:
    # floor(1e10 / (1e4 * 1.0025) / 100) = 9975 lots. The NaN exposure is ignored with use_regime=False.
    inp = _inp(_flat(2, 4), exposure=np.full(4, NAN))
    res = simulate(inp, 1, 10, use_regime=False)
    assert [(f.pos, f.symbol, f.shares) for f in res.fills] == [(1, "A", 997_500)]
    assert res.cash[-1] == pytest.approx(1e10 - 997_500 * 10_000 * 1.0025)  # 62,500
    assert res.cash.min() >= 0


def test_lot_target_below_one_lot_places_no_order():
    p = replace(PARAMS, nav0=1e6)  # 1e6 / 20000 = 50 shares < 1 lot
    inp = _inp(_flat(2, 4, 20_000.0))
    res = simulate(inp, 1, 10, use_regime=False, p=p)
    assert res.fills == ()
    np.testing.assert_allclose(res.nav, 1e6)


@pytest.mark.parametrize(("adv_value", "shares"), [(1e9, 5_000), (1.234e9, 6_100)])
def test_simulate_liquidity_cap_scales_a_buy_to_five_percent_of_the_decision_day_volume(adv_value, shares):
    adv_ = np.full((2, 4), 1e12)
    adv_[:, 0] = adv_value  # the decision session's liquidity counts, not the execution session's
    inp = _inp(_flat(2, 4), adv_=adv_)
    res = simulate(inp, 1, 10, use_regime=False)
    # floor(0.05 * adv / 1e4 / 100) * 100, whereas the weight target would be ~1e6 shares
    assert [(f.pos, f.symbol, f.shares) for f in res.fills] == [(1, "A", shares)]


def test_simulate_name_without_ten_value_sessions_is_not_bought():
    adv_ = np.full((3, 4), 1e15)
    adv_[0, :] = NAN  # A ranks first but has no liquidity estimate
    inp = _inp(_flat(3, 4), adv_=adv_)
    res = simulate(inp, 1, 10, use_regime=False, max_weight=0.4)
    assert [f.symbol for f in res.fills] == ["B"]  # the best eligible name takes the slot


def test_simulate_ties_break_by_symbol_order():
    inp = _inp(_flat(3, 4), score=np.ones((3, 4)))
    res = simulate(inp, 1, 10, use_regime=False, max_weight=0.4)
    assert [f.symbol for f in res.fills] == ["A"]


# --- T12: exposure -------------------------------------------------------------------------------
def test_exposure_nan_means_cash():
    inp = _inp(_flat(3, 8), exposure=np.full(8, NAN))
    res = simulate(inp, 1, 1)  # use_regime defaults to True
    assert res.fills == ()
    np.testing.assert_allclose(res.nav, 1e10)
    np.testing.assert_allclose(res.cash, 1e10)
    assert res.gross.max() == 0.0


def test_exposure_is_read_at_the_decision_session():
    exposure = np.array([NAN, 100.0, 100.0, 100.0, 100.0, 100.0])
    inp = _inp(_flat(2, 6), exposure=exposure)
    res = simulate(inp, 1, 1, max_weight=0.4)
    assert min(f.pos for f in res.fills) == 2  # decision 0 had no exposure; decision 1 executes at pos 2


def test_exposure_scales_the_invested_share():
    exposure = np.full(4, 100.0)
    exposure[0] = 50.0
    inp = _inp(_flat(2, 4), exposure=exposure)
    res = simulate(inp, 1, 10)  # beta = 0.5, one name, max_weight 1 -> w = 0.5
    assert [(f.pos, f.shares) for f in res.fills] == [(1, 500_000)]  # floor(0.5e10 / 1e4 / 100) * 100


def test_exposure_max_gross_caps_beta_with_and_without_regime():
    inp = _inp(_flat(2, 4))  # exposure 100 everywhere
    assert [f.shares for f in simulate(inp, 1, 10, use_regime=False, max_gross=0.5).fills] == [500_000]
    assert [f.shares for f in simulate(inp, 1, 10, use_regime=True, max_gross=0.5).fills] == [500_000]


# --- T12: concentration and the equal-weight benchmark -------------------------------------------
def test_simulate_fewer_than_k_names_are_not_concentrated():
    score = np.repeat(np.arange(5, 0, -1, dtype=float)[:, None], 4, axis=1)
    score[2:, :] = NAN  # only A and B are scored; K = 5
    inp = _inp(_flat(5, 4), score=score)
    res = simulate(inp, 5, 10, use_regime=False)  # max_weight defaults to 1/K = 0.2
    assert sorted((f.symbol, f.shares) for f in res.fills) == [("A", 200_000), ("B", 200_000)]
    assert res.gross[-1] == pytest.approx(0.4, abs=0.002)  # the rest is cash, not 50% each


def test_simulate_equal_weight_holds_every_eligible_name():
    universe = np.ones((4, 6), bool)
    inp = _inp(_flat(4, 6), exposure=np.full(6, NAN))  # equal-weight ignores the regime
    res = ew_benchmark(inp, universe, 10)
    held = {k: v for k, v in res.periods[0].holdings.items() if v}
    assert set(held) == {"A", "B", "C", "D"}
    # target floor(2.5e9 / 1e4 / 100) * 100 = 250,000; the last buy is trimmed to the cash left after costs
    assert all(247_500 <= v <= 250_000 for v in held.values())
    out = ew_benchmark(inp, np.array([[True] * 6, [True] * 6, [True] * 6, [False] * 6]), 10)
    assert set(k for k, v in out.periods[0].holdings.items() if v) == {"A", "B", "C"}
    adv_ = np.full((4, 6), 1e15)
    adv_[1, :] = NAN  # no liquidity estimate -> not eligible even though in the universe
    out = ew_benchmark(_inp(_flat(4, 6), adv_=adv_), universe, 10)
    assert set(k for k, v in out.periods[0].holdings.items() if v) == {"A", "C", "D"}


def test_simulate_rejects_bad_arguments():
    inp = _inp(_flat(3, 8))
    with pytest.raises(ValueError):
        simulate(inp, 0, 1)
    with pytest.raises(ValueError):
        simulate(inp, 1, 0)
    with pytest.raises(ValueError):
        simulate(inp, 1, 1, max_gross=0.0)
    with pytest.raises(ValueError):
        simulate(inp, 1, 1, max_gross=1.2)
    with pytest.raises(ValueError):
        simulate(replace(inp, start=6, end=5), 1, 1)  # start > end is still refused
    assert len(simulate(replace(inp, start=5, end=5), 1, 1).nav) == 1  # start == end is one session
    with pytest.raises(ValueError):
        simulate(replace(inp, score=inp.score[:, :-1]), 1, 1)


# --- T13: invariants on random markets -----------------------------------------------------------
def _market(seed: int, calm: bool = False):
    """A random market: limit days, zero volumes, missing bars, leading NaN names, NaN scores, exposure."""
    rng = np.random.default_rng(seed)
    s, t = int(rng.integers(4, 12)), int(rng.integers(50, 90))
    ret = rng.normal(0.0, 0.02, (s, t))
    lim = rng.random((s, t)) < 0.05
    ret = np.where(lim, np.sign(rng.standard_normal((s, t))) * 0.07, ret)
    close = rng.uniform(5_000, 150_000, s)[:, None] * np.exp(np.cumsum(ret, axis=1))
    ceiling = (lim & (ret > 0)) | (rng.random((s, t)) < 0.03)
    floor = lim & (ret < 0)
    nobar = rng.random((s, t)) < 0.06
    for i in np.flatnonzero(rng.random(s) < 0.25):
        nobar[i, : int(rng.integers(1, 15))] = True
    vol = rng.uniform(1e5, 1e6, (s, t))
    vol[rng.random((s, t)) < 0.04] = 0.0
    score = np.empty((s, t))
    score[:, 0] = rng.standard_normal(s)
    for j in range(1, t):
        score[:, j] = 0.8 * score[:, j - 1] + rng.standard_normal(s)
    score[rng.random((s, t)) < 0.2] = NAN
    exposure = rng.choice([NAN, 0.0, 30.0, 60.0, 100.0], size=t, p=[0.1, 0.05, 0.15, 0.2, 0.5])
    if calm:
        nobar[:] = False
        vol = rng.uniform(1e5, 1e6, (s, t))
        ceiling[:] = False
        floor[:] = False
        score = rng.standard_normal((s, t))
        exposure = np.full(t, 100.0)
    close[nobar] = NAN
    vol[nobar] = NAN
    adv_ = np.full((s, t), 1e12) if calm else adv(close * vol)
    p = replace(PARAMS, nav0=float(rng.uniform(1e8, 1e10)), max_gross=float(rng.choice([1.0, 0.7])))
    k, r = int(rng.choice([1, 3, 10])), int(rng.choice([1, 2, 5]))
    kw = {"use_regime": bool(rng.integers(2)), "max_weight": rng.choice([None, 0.5])}
    start = int(rng.integers(0, 6))
    inp = _inp(
        close,
        score=score,
        exposure=exposure,
        volume=vol,
        adv_=adv_,
        ceiling=ceiling,
        floor=floor,
        start=start,
    )
    inp = replace(inp, floor=floor)
    return inp, k, r, kw, p


@pytest.mark.parametrize("seed", range(50))
def test_invariants_hold_on_random_markets(seed):
    inp, k, r, kw, p = _market(seed)
    res = simulate(inp, k, r, p=p, **kw)
    assert _independent_check(res, inp, p) == []
    assert check_invariants(res, inp, p) == []


def test_invariants_random_markets_actually_trade_and_get_blocked():
    fills = blocked = sells = 0
    for seed in range(50):
        inp, k, r, kw, p = _market(seed)
        res = simulate(inp, k, r, p=p, **kw)
        fills += len(res.fills)
        sells += len(_fills(res, side="sell"))
        blocked += sum(res.blocked.values())
    assert fills > 200 and sells > 50  # a market that never trades would pass the invariants vacuously
    assert blocked > 0


# the six constructions of the plan as (method, fields); built lazily in `_construction`
CONSTRUCTION_SPECS = {
    "topk k=3 b=1": ("topk", {"k": 3}),
    "topk k=3 b=2": ("topk", {"k": 3, "buffer": 2.0}),
    "exclude_bottom q=0.4": ("exclude_bottom", {"q": 0.4}),
    "exclude_bottom q=0.2 b=1.5": ("exclude_bottom", {"q": 0.2, "buffer": 1.5}),
    "tilt f=0.5": ("tilt", {"f": 0.5, "lam": 1.0}),
    "tilt f=0.5 b=2": ("tilt", {"f": 0.5, "lam": 1.0, "buffer": 2.0}),
}


def _construction(name: str):
    from horsemoon_analytics.pf_construct import Construction  # inside, so the other tests still collect

    method, fields = CONSTRUCTION_SPECS[name]
    return Construction(method, **fields)


@pytest.mark.parametrize("seed", range(50))
def test_invariants_hold_on_random_markets_for_every_construction(seed):
    inp, _, r, kw, p = _market(seed)
    kw = {**kw, "max_weight": 0.5}
    for name in CONSTRUCTION_SPECS:
        res = simulate(inp, _construction(name), r, p=p, **kw)
        assert _independent_check(res, inp, p) == [], name
        assert check_invariants(res, inp, p) == [], name


@pytest.mark.parametrize("name", list(CONSTRUCTION_SPECS))
def test_invariants_every_construction_actually_trades_and_gets_blocked(name):
    c = _construction(name)
    fills = blocked = sells = 0
    for seed in range(50):
        inp, _, r, kw, p = _market(seed)
        res = simulate(inp, c, r, p=p, **{**kw, "max_weight": 0.5})
        fills += len(res.fills)
        sells += len(_fills(res, side="sell"))
        blocked += sum(res.blocked.values())
    assert fills > 150 and sells > 40  # a construction that never trades would pass the invariants vacuously
    assert blocked > 0


def _lock_case():
    inp = _inp(_flat(3, 8), score=_top_switch(8, 0, 1, 1))
    return inp, simulate(inp, 1, 1, use_regime=False, max_weight=0.4), PARAMS


def _bad_lock():
    inp, res, p = _lock_case()
    moved = tuple(replace(f, pos=2) if (f.symbol == "A" and f.side == "sell") else f for f in res.fills)
    return inp, replace(res, fills=moved), p


def _bad_cash():
    inp, res, p = _hand()
    return inp, replace(res, cash=res.cash - 5e9), p


def _bad_nav():
    inp, res, p = _hand()
    return inp, replace(res, nav=res.nav * 1.01), p


def _bad_lot():
    inp, res, p = _hand()
    return inp, replace(res, fills=(*res.fills, Fill(7, "C", "buy", 150, 5_100.0, 0.0))), p


def _bad_short():
    inp, res, p = _hand()
    return inp, replace(res, fills=(*res.fills, Fill(7, "C", "sell", 1_000_000, 5_100.0, 0.0))), p


def _bad_ceiling():
    inp, res, p = _hand()
    return replace(inp, ceiling=np.ones_like(inp.ceiling)), res, p


def _bad_no_bar():
    inp, res, p = _hand()
    return replace(inp, volume=np.zeros_like(inp.volume)), res, p


def _bad_gross():
    inp, res, p = _hand()
    return inp, res, replace(p, max_gross=0.5)  # the hand example holds 80% after its first buys


@pytest.mark.parametrize(
    "make", [_bad_lock, _bad_cash, _bad_nav, _bad_lot, _bad_short, _bad_ceiling, _bad_no_bar, _bad_gross]
)
def test_invariants_report_a_planted_violation(make):
    inp, res, p = make()
    out = check_invariants(res, inp, p)
    assert out and all(isinstance(m, str) for m in out)


def test_invariants_clean_results_report_nothing():
    for case in (_hand, _lock_case):
        inp, res, p = case()
        assert check_invariants(res, inp, p) == []


# --- T13: analytic check -------------------------------------------------------------------------
def test_analytic_nav_equals_weighted_return_without_frictions():
    rng = np.random.default_rng(5)
    s, t, k, r, beta = 6, 31, 3, 3, 0.9
    ret = rng.normal(0.0, 0.02, (s, t))
    ret[:, 1::r] = (
        0.0  # no move on execution sessions (1, 4, 7, ...): the decision close equals the fill close
    )
    close = rng.uniform(1_000, 9_000, s)[:, None] * np.exp(np.cumsum(ret, axis=1))
    score = rng.standard_normal((s, t))
    inp = _inp(close, score=score)
    p = replace(PARAMS, nav0=1e13, lot=1, buy_fee=0.0, sell_fee=0.0, sell_tax=0.0, slippage=0.0)
    res = simulate(inp, k, r, use_regime=False, max_gross=beta, p=p)
    assert res.fills != ()
    w = beta / k  # 0.3 each, below max_weight = 1/K
    expected = np.full(t, 1e13)
    base, e = 1e13, 1
    held = np.argsort(-score[:, 0])[:k]
    for j in range(2, t):
        val = base * (1 - beta + sum(w * close[i, j] / close[i, e] for i in held))
        if (j - 1) % r == 0:  # execution session: rebalance at the same close, no cost, no value change
            base, e, held = val, j, np.argsort(-score[:, j - 1])[:k]
        expected[j] = val
    np.testing.assert_allclose(res.nav, expected, rtol=1e-6)
    assert check_invariants(res, inp, p) == []


# --- T13: look-ahead -----------------------------------------------------------------------------
@pytest.mark.parametrize("name", list(CONSTRUCTION_SPECS))
def test_lookahead_nav_cash_and_fills_up_to_t_are_unchanged_for_every_construction(name):
    construction = _construction(name)
    for seed in range(4):
        inp, _, _, _, p = _market(seed, calm=True)
        s, t_all = inp.close.shape
        t = inp.start + 25
        rng = np.random.default_rng(100 + seed)
        n_after = t_all - (t + 1)
        close = inp.close.copy()
        close[:, t + 1 :] = rng.uniform(5_000, 150_000, (s, n_after))
        volume = inp.volume.copy()
        volume[:, t + 1 :] = rng.uniform(1e5, 1e6, (s, n_after))
        ceiling, floor = inp.ceiling.copy(), inp.floor.copy()
        ceiling[:, t + 1 :] = rng.random((s, n_after)) < 0.2
        floor[:, t + 1 :] = rng.random((s, n_after)) < 0.2
        adv_, score, exposure = inp.adv.copy(), inp.score.copy(), inp.exposure.copy()
        adv_[:, t:] = rng.uniform(1e9, 1e11, (s, n_after + 1))  # data read at decision t executes at t + 1
        score[:, t:] = rng.standard_normal((s, n_after + 1))
        exposure[t:] = rng.uniform(0, 100, n_after + 1)
        other = replace(inp, close=close, close_ff=_ffill(close), volume=volume, ceiling=ceiling, floor=floor,
                        adv=adv_, score=score, exposure=exposure)  # fmt: skip
        a = simulate(inp, construction, 2, use_regime=False, max_weight=0.5, p=p)
        b = simulate(other, construction, 2, use_regime=False, max_weight=0.5, p=p)
        i = t - inp.start
        np.testing.assert_allclose(a.nav[: i + 1], b.nav[: i + 1], rtol=1e-12)
        np.testing.assert_allclose(a.cash[: i + 1], b.cash[: i + 1], rtol=1e-12)
        early_a = [(f.pos, f.symbol, f.side, f.shares) for f in a.fills if f.pos <= t]
        early_b = [(f.pos, f.symbol, f.side, f.shares) for f in b.fills if f.pos <= t]
        assert early_a == early_b
        assert early_a  # non-vacuous: something was bought before t
        assert not np.allclose(
            a.nav[i + 1 :], b.nav[i + 1 :]
        )  # and the perturbation did change the later path


# --- T14: nav metrics ----------------------------------------------------------------------------
def test_metrics_nav_metrics_keys_and_basic_values():
    rng = np.random.default_rng(1)
    r = rng.normal(0.0005, 0.01, 120)
    nav = 100.0 * np.cumprod(1 + np.concatenate([[0.0], r]))
    m = nav_metrics(nav)
    assert set(m) == {"sessions", "total_return", "annual_return", "volatility", "sharpe", "max_drawdown"}
    rets = nav[1:] / nav[:-1] - 1
    assert m["total_return"] == pytest.approx(nav[-1] / nav[0] - 1)
    assert m["annual_return"] == pytest.approx((nav[-1] / nav[0]) ** (252 / len(rets)) - 1)
    assert m["volatility"] == pytest.approx(np.std(rets, ddof=1) * math.sqrt(252))
    assert m["sharpe"] == pytest.approx(np.mean(rets) / np.std(rets, ddof=1) * math.sqrt(252))


def test_sharpe_of_a_flat_nav_is_nan_not_inf():
    m = nav_metrics(np.full(100, 1e9))
    assert math.isnan(m["sharpe"])
    assert m["max_drawdown"] == 0.0 and m["total_return"] == 0.0
    near_flat = 1e9 * (1 + 1e-14 * (np.arange(100) % 2))  # std ~ 1e-14 <= 1e-12 still counts as a cash path
    assert math.isnan(nav_metrics(near_flat)["sharpe"])
    assert math.isnan(nav_metrics(np.array([100.0, 101.0]))["sharpe"])  # one return: n < 2
    assert math.isnan(nav_metrics(np.array([100.0, 101.0]))["volatility"])


def test_annual_return_is_nan_under_60_sessions():
    rng = np.random.default_rng(2)
    nav = 100 * np.cumprod(1 + rng.normal(0.001, 0.01, 80))
    assert math.isnan(nav_metrics(nav[:60])["annual_return"])  # 59 daily returns
    assert math.isfinite(nav_metrics(nav[:61])["annual_return"])  # 60 daily returns
    assert math.isfinite(nav_metrics(nav[:59])["total_return"])  # the others stay defined


def test_annual_return_of_a_252_session_doubling_is_one():
    nav = 100.0 * 2.0 ** (np.arange(253) / 252)  # 252 returns, ends at 2x
    assert nav_metrics(nav)["annual_return"] == pytest.approx(1.0)


def test_metrics_max_drawdown_of_a_ten_percent_dip_is_minus_point_one():
    assert nav_metrics(np.array([100.0, 110.0, 99.0, 105.0]))["max_drawdown"] == pytest.approx(-0.1)
    assert nav_metrics(np.array([100.0, 101.0, 102.0]))["max_drawdown"] == 0.0


def test_sharpe_rf_shifts_by_the_daily_rate():
    rng = np.random.default_rng(3)
    nav = 100.0 * np.cumprod(1 + np.concatenate([[0.0], rng.normal(0.001, 0.01, 100)]))
    rets = nav[1:] / nav[:-1] - 1
    rf_d = 1.05 ** (1 / 252) - 1
    got = nav_metrics(nav, replace(PARAMS, rf=0.05))["sharpe"]
    assert got == pytest.approx(np.mean(rets - rf_d) / np.std(rets, ddof=1) * math.sqrt(252))
    assert got < nav_metrics(nav, replace(PARAMS, rf=0.0))["sharpe"]


def _res(nav, *, traded=None, costs=None, n_names=None, gross=None, periods=()) -> SimResult:
    nav = np.array(nav, dtype=float)
    n = len(nav)
    z = np.zeros(n)
    return SimResult(
        dates=_dates(n), nav=nav, cash=z.copy(), gross=z.copy() if gross is None else np.array(gross, float),
        n_names=z.copy() if n_names is None else np.array(n_names, float),
        traded=z.copy() if traded is None else np.array(traded, float),
        costs=z.copy() if costs is None else np.array(costs, float),
        fills=(), periods=tuple(periods), blocked={}, stuck=0,
    )  # fmt: skip


def test_turnover_counts_half_of_buys_plus_sells_over_the_previous_nav():
    res = _res([100.0] * 5, traded=[0, 10, 0, 20, 0], costs=[0, 1, 0, 2, 0])  # n = 4 returns
    m = metrics(res)
    assert m["turnover"] == pytest.approx((10 / 100 + 20 / 100) * 252 / 4)
    assert m["cost_drag"] == pytest.approx((1 / 100 + 2 / 100) * 252 / 4)
    changing = _res([100.0, 200.0, 200.0, 200.0, 200.0], traded=[0, 10, 0, 20, 0])
    assert metrics(changing)["turnover"] == pytest.approx(
        (10 / 100 + 20 / 200) * 252 / 4
    )  # previous NAV, not current


def test_turnover_with_a_zero_nav_is_nan():
    m = metrics(_res([100.0, 100.0, 0.0, 0.0, 0.0], traded=[0, 5, 0, 0, 0], costs=[0, 1, 0, 0, 0]))
    assert math.isnan(m["turnover"])
    assert math.isnan(m["cost_drag"])


def test_metrics_dict_has_exactly_the_documented_keys():
    m = metrics(_res([100.0, 101.0, 102.0]))
    assert set(m) == {
        "sessions", "total_return", "annual_return", "volatility", "sharpe", "max_drawdown",
        "turnover", "cost_drag", "avg_names", "avg_gross", "hit_rate",
        "information_ratio", "tracking_error", "excess_return",
    }  # fmt: skip
    assert math.isnan(m["information_ratio"])  # no equal-weight path given
    assert m["avg_names"] == 0.0 and m["avg_gross"] == 0.0
    res = _res([100.0] * 4, n_names=[3] * 4, gross=[0.5] * 4)
    assert metrics(res)["avg_names"] == pytest.approx(3.0)
    assert metrics(res)["avg_gross"] == pytest.approx(0.5)


def test_hit_rate_is_the_share_of_periods_that_beat_the_benchmark():
    nav = [100.0, 100.0, 102.0, 102.0, 104.0, 104.0]
    bench = [100.0, 100.0, 101.0, 101.0, 105.0, 105.0]
    periods = (Period(1, 2, {}), Period(2, 4, {}))  # +2% vs +1% beats it; +1.96% vs +3.96% does not
    m = metrics(_res(nav, periods=periods), np.array(bench))
    assert m["hit_rate"] == pytest.approx(0.5)


def test_hit_rate_with_no_benchmark_period_is_nan():
    nav = [100.0, 100.0, 102.0, 102.0, 104.0, 104.0]
    periods = (Period(1, 2, {}), Period(2, 4, {}))
    res = _res(nav, periods=periods)
    assert math.isnan(metrics(res)["hit_rate"])  # no benchmark at all
    assert math.isnan(metrics(res, np.full(6, NAN))["hit_rate"])  # benchmark never finite
    assert math.isnan(metrics(_res(nav), np.array(nav))["hit_rate"])  # no periods


def test_benchmark_starting_at_the_first_finite_value_only_counts_periods_after_it():
    nav = [100.0, 100.0, 102.0, 102.0, 104.0, 104.0]
    bench = [NAN, 100.0, 101.0, 101.0, 105.0, 105.0]  # the index is only known from position 1
    periods = (Period(0, 1, {}), Period(1, 2, {}), Period(2, 4, {}))  # the first has no benchmark return
    m = metrics(_res(nav, periods=periods), np.array(bench))
    assert m["hit_rate"] == pytest.approx(0.5)  # 1 of the 2 comparable periods, not 1 of 3
    assert math.isfinite(m["total_return"])  # the portfolio metrics do not depend on the index


def test_metrics_nav_metrics_under_two_points_are_nan_not_an_error():  # review R8
    for nav in (np.array([100.0]), np.array([])):
        m = nav_metrics(nav)
        assert m["sessions"] == 0
        assert all(math.isnan(v) for k, v in m.items() if k != "sessions")
        assert {"total_return", "annual_return", "volatility", "sharpe", "max_drawdown"} <= set(m)


# --- T1: active metrics vs the equal-weight path (information ratio, tracking error, excess) ----------
def _path(returns) -> np.ndarray:
    return 100.0 * np.cumprod(1 + np.concatenate([[0.0], returns]))


def test_information_ratio_equals_excess_over_tracking_error_on_a_hand_series():
    from horsemoon_analytics.pf_sim import active_metrics

    nav, ew = _path([0.01, -0.01, 0.02]), _path([0.0, 0.0, 0.01])
    # a = [.01, -.01, .01]: mean .003333, std (ddof 1) .011547
    m = active_metrics(nav, ew)
    assert set(m) == {"information_ratio", "tracking_error", "excess_return"}
    assert m["information_ratio"] == pytest.approx(4.583, abs=1e-3)  # .28868 * sqrt(252)
    assert m["tracking_error"] == pytest.approx(0.1833, abs=1e-4)  # .011547 * sqrt(252)
    assert m["excess_return"] == pytest.approx(0.84, abs=1e-9)  # .003333 * 252
    assert m["information_ratio"] == pytest.approx(m["excess_return"] / m["tracking_error"], rel=1e-12)


def test_information_ratio_with_zero_tracking_error_is_nan():
    from horsemoon_analytics.pf_sim import active_metrics

    nav = _path(np.random.default_rng(4).normal(0.0005, 0.01, 40))
    m = active_metrics(nav, nav.copy())  # identical books: no active risk
    assert math.isnan(m["information_ratio"])
    assert m["tracking_error"] == pytest.approx(0.0, abs=1e-12)
    assert m["excess_return"] == pytest.approx(0.0, abs=1e-12)


def test_metrics_without_an_equal_weight_path_give_nan_active_metrics():
    m = metrics(_res([100.0, 101.0, 102.0, 101.0]))
    assert all(math.isnan(m[k]) for k in ("information_ratio", "tracking_error", "excess_return"))
    assert math.isfinite(m["total_return"])  # the rest of the metrics do not depend on it


def test_metrics_with_an_equal_weight_path_merge_the_active_metrics():
    from horsemoon_analytics.pf_sim import active_metrics

    nav, ew = _path([0.01, -0.01, 0.02, 0.0]), _path([0.0, 0.0, 0.01, 0.005])
    m = metrics(_res(nav), ew_nav=ew)
    want = active_metrics(nav, ew)
    for k, v in want.items():
        assert m[k] == pytest.approx(v, rel=1e-12), k
    assert m["information_ratio"] > 0 and m["total_return"] == pytest.approx(nav[-1] / nav[0] - 1)


@pytest.mark.parametrize("bad", ["nan", "zero", "negative"])
@pytest.mark.parametrize("which", ["ew", "portfolio"])
def test_information_ratio_is_nan_when_a_nav_has_a_nan_or_a_zero(bad, which):
    from horsemoon_analytics.pf_sim import active_metrics

    nav, ew = _path([0.01, -0.01, 0.02, 0.01]), _path([0.0, 0.01, 0.01, 0.0])
    target = ew if which == "ew" else nav
    target[2] = {"nan": NAN, "zero": 0.0, "negative": -5.0}[bad]
    m = active_metrics(nav, ew)
    assert all(math.isnan(v) for v in m.values()), m


def test_active_metrics_on_paths_of_different_length_raise():
    from horsemoon_analytics.pf_sim import active_metrics

    with pytest.raises(ValueError):
        active_metrics(np.full(5, 100.0), np.full(6, 100.0))
    with pytest.raises(ValueError):
        metrics(_res([100.0, 101.0, 102.0]), ew_nav=np.array([100.0, 101.0]))


@pytest.mark.parametrize("length", [1, 2])
def test_active_metrics_need_two_active_returns(length):
    from horsemoon_analytics.pf_sim import active_metrics

    m = active_metrics(np.array([100.0, 101.0][:length]), np.array([100.0, 100.5][:length]))
    assert all(math.isnan(v) for v in m.values())  # n < 2 returns: no standard deviation


def test_metrics_on_a_one_session_result_are_nan_not_a_division_error():  # review R15
    for ew in (None, np.array([100.0])):
        m = metrics(_res([100.0]), ew_nav=ew)
        assert m["sessions"] == 0
        for k in ("turnover", "cost_drag", "information_ratio", "tracking_error", "excess_return"):
            assert math.isnan(m[k]), k
        assert m["avg_names"] == 0.0


# --- T3: the book comes from pf_construct.target_weights --------------------------------------------
def _no_order_inputs(kind: str):
    """Score (or ADV) defined at decision 0 only; K=2, R=2, so decisions 2, 4, 6, 8 see no eligible name."""
    score = np.repeat(np.array([[3.0], [2.0], [1.0]]), 10, axis=1)
    adv_ = np.full((3, 10), 1e15)
    if kind == "nan score":
        score[:, 2:] = NAN
    else:
        adv_[:, 2:] = NAN
    return _inp(_flat(3, 10), score=score, adv_=adv_)


@pytest.mark.parametrize("kind", ["nan score", "no adv"])
def test_a_decision_date_with_no_scored_name_places_no_order_and_keeps_the_holdings(kind):
    inp = _no_order_inputs(kind)
    res = simulate(inp, 2, 2, use_regime=False, max_weight=0.4)
    assert sorted((f.pos, f.symbol, f.side, f.shares) for f in res.fills) == [
        (1, "A", "buy", 400_000),
        (1, "B", "buy", 400_000),
    ]  # decision 0 bought; decisions 2, 4, 6, 8 had nothing to rank, so nothing was sold to cash
    assert res.n_names[-1] == 2
    assert res.gross[-1] == pytest.approx(0.8, abs=0.002)
    assert res.stuck == 0 and _independent_check(res, inp, PARAMS) == []


@pytest.mark.parametrize("k", [1, 3])
def test_an_empty_book_retries_the_decision_each_session_until_a_name_is_scored(k):  # review R1
    score = _top_switch(14, 0, 1, k + 5)  # A leads, B leads from pos k + 5
    score[:, :k] = NAN  # the first k sessions have no scored name
    inp = _inp(_flat(3, 14), score=score)
    res = simulate(inp, 1, 5, use_regime=False, max_weight=0.4)
    # decision k is the first with a name, so the first buy fills at k + 1 (not at the R boundary 5 + 1)
    assert [(f.pos, f.shares) for f in _fills(res, "A", "buy")][:1] == [(k + 1, 400_000)]
    # the rebalance clock restarts at k: the next decision is k + 5, filled at k + 6
    assert [f.pos for f in _fills(res, "B", "buy")] == [k + 6]
    assert _independent_check(res, inp, PARAMS) == []


def test_a_decision_date_with_no_scored_name_keeps_retrying_earlier_pending_sells():
    score = _top_switch(8, 0, 1, 1)  # A leads at decision 0, B from decision 1 on
    score[:, 2:] = NAN  # decision 2 onwards: nothing to rank
    inp = _inp(_flat(3, 8), score=score)
    res = simulate(inp, 1, 1, use_regime=False, max_weight=0.4)
    # the sale of A is ordered at pos 2, locked, retried and filled at pos 3
    assert [(f.pos, f.shares) for f in _fills(res, "A", "sell")] == [(3, 400_000)]
    # B is sized on the NAV after the fees of A's purchase
    assert [(f.pos, f.shares) for f in _fills(res, "B", "buy")] == [(2, 399_600)]
    assert _fills(res, "B", "sell") == []  # the empty decision 2 does not sell the new book
    assert res.n_names[-1] == 1
    assert _independent_check(res, inp, PARAMS) == []


def test_simulate_equal_weight_is_the_exclude_bottom_case_with_q_zero():
    from horsemoon_analytics.pf_construct import EQUAL_WEIGHT, Construction

    assert Construction("exclude_bottom", q=0.0) == EQUAL_WEIGHT
    score = np.repeat(np.array([[4.0], [3.0], [2.0], [1.0]]), 6, axis=1)  # distinct: all four still held
    inp = _inp(_flat(4, 6), score=score, exposure=np.full(6, NAN))
    res = simulate(inp, EQUAL_WEIGHT, 10, use_regime=False, max_gross=1.0, max_weight=1.0)
    held = {k: v for k, v in res.periods[0].holdings.items() if v}
    assert set(held) == {"A", "B", "C", "D"}
    assert all(247_500 <= v <= 250_000 for v in held.values())  # the same sizes as the equal-weight benchmark
    ew = ew_benchmark(inp, np.ones((4, 6), bool), 10)
    assert [(f.pos, f.symbol, f.side, f.shares) for f in ew.fills] == [
        (f.pos, f.symbol, f.side, f.shares) for f in res.fills
    ]
    np.testing.assert_allclose(ew.nav, res.nav, rtol=1e-12)


def test_simulate_exclude_bottom_holds_all_but_the_bottom_fraction_equally():
    from horsemoon_analytics.pf_construct import Construction

    inp = _inp(_flat(5, 6, 12_345.0))
    c = Construction("exclude_bottom", q=0.4)
    res = simulate(inp, c, 10, use_regime=False, max_gross=0.9, max_weight=1.0)
    # n = 5, floor(0.4 * 5) = 2 dropped (D, E); w = 0.9 / 3 = 0.3 -> floor(0.3e10 / 12345 / 100) = 2430 lots;
    # the last buy is trimmed by the fees of the earlier ones (gross room = beta * NAV after fees)
    _assert_book(res, {"A": 243_000, "B": 243_000, "C": 243_000})


def test_simulate_tilt_book_is_weighted_one_and_a_half_to_one_to_a_half():
    from horsemoon_analytics.pf_construct import Construction

    inp = _inp(_flat(5, 6, 12_345.0))
    c = Construction("tilt", f=0.6, lam=1.0)
    res = simulate(inp, c, 10, use_regime=False, max_gross=0.9, max_weight=1.0)
    # m = 3, w = 0.9 * (1.5, 1, 0.5) / 3 = 0.45, 0.30, 0.15 of 1e10 at 12345 per share, whole lots
    _assert_book(res, {"A": 364_500, "B": 243_000, "C": 121_500})


def _assert_book(res, target):
    """Bought names are the target's, in whole lots, never above target. The total shortfall in value is at
    most the fees paid plus one lot per name (the gross room is beta * NAV after the earlier buys' fees)."""
    buys = [f for f in res.fills if f.side == "buy"]
    got = {f.symbol: f.shares for f in buys}
    assert set(got) == set(target)
    assert all(got[s] % 100 == 0 and got[s] <= want for s, want in target.items()), got
    price = buys[0].price
    short = sum((want - got[s]) * price for s, want in target.items())
    assert short <= sum(f.cost for f in buys) + 100 * price * len(target), (got, short)


def test_simulate_non_topk_constructions_default_to_the_broad_weight_cap():
    from horsemoon_analytics.pf_construct import Construction

    assert PARAMS.broad_max_weight == 0.05
    inp = _inp(_flat(4, 6))
    c = Construction("exclude_bottom", q=0.0)  # w = 0.25 per name, capped at 0.05
    res = simulate(inp, c, 10, use_regime=False)
    assert sorted((f.symbol, f.shares) for f in res.fills) == [(s, 50_000) for s in "ABCD"]
    assert res.gross[-1] == pytest.approx(0.2, abs=0.001)  # the rest of the weight stays in cash


def test_simulate_with_an_int_k_equals_topk_k():
    from horsemoon_analytics.pf_construct import Construction

    inp, res, p = _hand()
    same = simulate(inp, Construction("topk", k=2), 5, use_regime=False, max_weight=0.4, p=p)
    assert same.fills == res.fills
    np.testing.assert_array_equal(same.nav, res.nav)
    np.testing.assert_array_equal(same.cash, res.cash)


def test_simulate_rejects_an_invalid_construction():
    from horsemoon_analytics.pf_construct import Construction

    inp = _inp(_flat(3, 8))
    for bad in (
        Construction("topk", k=0),
        Construction("nope"),
        Construction("exclude_bottom", q=1.0),
        Construction("tilt", f=0.0, lam=1.0),
        Construction("topk", k=2, buffer=0.5),
    ):
        with pytest.raises(ValueError):
            simulate(inp, bad, 1)


def test_a_buffer_lowers_turnover_on_a_market_where_ranks_two_and_three_swap():
    from horsemoon_analytics.pf_construct import Construction

    t = 12
    score = np.empty((4, t))
    score[0], score[3] = 10.0, 1.0  # A always first, D always last
    score[1] = np.where(np.arange(t) % 2 == 0, 5.0, 4.0)  # B and C trade 2nd / 3rd every decision
    score[2] = np.where(np.arange(t) % 2 == 0, 4.0, 5.0)
    inp = _inp(_flat(4, t, 12_345.0), score=score)
    # flat prices and no costs keep the NAV constant, so no trim sells blur the count
    p = replace(PARAMS, buy_fee=0.0, sell_fee=0.0, sell_tax=0.0, slippage=0.0)
    plain = simulate(inp, Construction("topk", k=2), 1, use_regime=False, p=p)
    kept = simulate(inp, Construction("topk", k=2, buffer=2.0), 1, use_regime=False, p=p)
    assert _fills(plain, side="sell")  # non-vacuous: without the buffer the 2nd slot swaps
    assert _fills(kept, side="sell") == []  # b = 2: floor(2 * 2) = 4, both holdings stay inside the cutoff
    assert {f.pos for f in kept.fills} == {1}  # only the first buys
    assert metrics(kept, p=p)["turnover"] < metrics(plain, p=p)["turnover"]
    assert _independent_check(kept, inp, p) == [] and _independent_check(plain, inp, p) == []


def test_the_regime_equal_weight_benchmark_is_scaled_by_exposure():
    inp = _inp(_flat(4, 6), exposure=np.full(6, 50.0))
    universe = np.ones((4, 6), bool)
    scaled = ew_benchmark(inp, universe, 10, use_regime=True)
    full = ew_benchmark(inp, universe, 10)  # default: no regime
    assert scaled.gross[-1] == pytest.approx(0.5, abs=0.003)
    assert full.gross[-1] == pytest.approx(1.0, abs=0.003)
    # floor(0.5 / 4 * 1e10 / 1e4 / 100) * 100 = 125,000; the last buy may be trimmed by earlier fees (< 1%)
    assert all(f.shares % 100 == 0 and 123_750 <= f.shares <= 125_000 for f in scaled.fills)
    assert sum(f.shares == 125_000 for f in scaled.fills) >= 3
    assert check_invariants(scaled, inp, PARAMS) == []
