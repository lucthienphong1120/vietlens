"""pf_market (T4, T5): market trend / volatility / correlation, regime path, breadth and `market_info`.

DB-free: panels come from pf_synth (a Panel built directly) or from small hand-made arrays. Everything
here is causal: the value at position t may only depend on data at positions <= t.
"""

import dataclasses
import math

import numpy as np
import pf_synth
import pytest

from horsemoon_analytics import pf_market, regime
from horsemoon_analytics.indicators import sma
from horsemoon_analytics.pf_market import MarketInfo, bench_filled, market_info
from horsemoon_analytics.pf_params import PARAMS


# --- helpers ------------------------------------------------------------------------------------
def _walk(n, seed=1, start=1000.0, sigma=0.01, drift=0.0):
    rng = np.random.default_rng(seed)
    return start * np.exp(np.cumsum(drift + sigma * rng.standard_normal(n)))


def _regime_bench(n=500, seed=3):
    """A benchmark whose drift flips sign every 80 sessions, so the regime machine changes state."""
    rng = np.random.default_rng(seed)
    drift = 0.004 * np.sign(np.sin(np.arange(n) / 80.0 * math.pi))
    close = 1000.0 * np.exp(np.cumsum(drift + 0.008 * rng.standard_normal(n)))
    value = np.exp(rng.standard_normal(n)) * 1e12
    breadth = np.clip(0.5 + 0.4 * np.sign(drift) + 0.1 * rng.standard_normal(n), 0.0, 1.0)
    return close, value, breadth


def _states(days):
    return tuple(d.state.value for d in days)


def _same_up_to(a, b, t):
    """Every array and the state tuple of two MarketInfo agree on positions <= t (NaN == NaN)."""
    for name in ("trend", "volatility", "correlation", "breadth", "exposure"):
        np.testing.assert_array_equal(getattr(a, name)[: t + 1], getattr(b, name)[: t + 1], err_msg=name)
    assert tuple(a.state[: t + 1]) == tuple(b.state[: t + 1])
    np.testing.assert_array_equal(a.dates[: t + 1], b.dates[: t + 1])


def _repeat_close(returns, n_names):
    """(n_names, len(returns)+1) closes whose simple returns are `returns` (the same row for every name)."""
    row = 100.0 * np.concatenate([[1.0], np.cumprod(1.0 + returns)])
    return np.tile(row, (n_names, 1))


# --- T4: bench_filled ---------------------------------------------------------------------------
def test_a_missing_benchmark_day_is_carried_forward():
    x = np.array([np.nan, np.nan, 10.0, np.nan, np.nan, 12.0, 13.0, np.nan])
    y = bench_filled(x)
    np.testing.assert_array_equal(y, [np.nan, np.nan, 10.0, 10.0, 10.0, 12.0, 13.0, 13.0])
    assert np.isnan(y[:2]).all()  # a leading NaN stays NaN: nothing to carry
    assert np.isfinite(y[2:]).all()  # and never NaN again after the first finite value
    assert np.isnan(x[3])  # the input is not mutated


def test_bench_filled_of_an_all_nan_or_complete_series():
    assert np.isnan(bench_filled(np.full(7, np.nan))).all()
    x = _walk(30)
    np.testing.assert_array_equal(bench_filled(x), x)
    assert bench_filled(np.array([])).shape == (0,)


# --- T4: trend ----------------------------------------------------------------------------------
def test_trend_is_0_5_on_a_flat_index_and_matches_the_formula_on_a_hand_series():
    flat = np.full(120, 1234.0)
    tr = pf_market.trend(flat, PARAMS)
    assert tr.shape == (120,)
    np.testing.assert_allclose(tr[60:], 0.5, rtol=0, atol=1e-12)

    # one hand value: +10% over 60 sessions, sigma = 0.2 * sqrt(60 / 252)
    b = np.full(80, 100.0)
    b[60:] = 110.0
    z = math.log(110.0 / 100.0) / (0.2 * math.sqrt(60 / 252))
    np.testing.assert_allclose(pf_market.trend(b, PARAMS)[60], 1 / (1 + math.exp(-z)), rtol=1e-12)

    # general series, formula spelled out
    w = _walk(200, seed=5)
    got = pf_market.trend(w, PARAMS)
    for t in (60, 61, 130, 199):
        zt = math.log(w[t] / w[t - 60]) / (0.2 * math.sqrt(60 / 252))
        np.testing.assert_allclose(got[t], 1 / (1 + math.exp(-zt)), rtol=1e-12, err_msg=str(t))


def test_trend_rises_with_the_index_and_stays_in_the_open_unit_interval():
    up = 1000.0 * np.exp(0.002 * np.arange(150))
    down = 1000.0 * np.exp(-0.002 * np.arange(150))
    tu, td = pf_market.trend(up, PARAMS)[60:], pf_market.trend(down, PARAMS)[60:]
    assert (tu > 0.5).all() and (td < 0.5).all()
    np.testing.assert_allclose(tu + td, 1.0, rtol=1e-12)  # sigmoid symmetry: log-ratios are opposite
    assert ((tu > 0) & (tu < 1)).all()


def test_trend_is_nan_before_60_sessions_of_benchmark():
    b = _walk(100)
    tr = pf_market.trend(b, PARAMS)
    assert np.isnan(tr[:60]).all()  # B[t-60] does not exist for t < 60
    assert np.isfinite(tr[60:]).all()

    shorter = pf_market.trend(b[:60], PARAMS)  # 60 positions: still not enough
    assert shorter.shape == (60,) and np.isnan(shorter).all()

    lead = b.copy()
    lead[:10] = np.nan  # leading NaN: the first finite position is 10, so trend starts at 70
    tl = pf_market.trend(bench_filled(lead), PARAMS)
    assert np.isnan(tl[:70]).all()
    assert np.isfinite(tl[70:]).all()


def test_trend_uses_the_params_window_and_sigma():
    b = _walk(80, seed=9)
    p = dataclasses.replace(PARAMS, trend_sessions=10, trend_sigma_ann=0.4)
    got = pf_market.trend(b, p)
    assert np.isnan(got[:10]).all() and np.isfinite(got[10:]).all()
    z = math.log(b[30] / b[20]) / (0.4 * math.sqrt(10 / 252))
    np.testing.assert_allclose(got[30], 1 / (1 + math.exp(-z)), rtol=1e-12)


# --- T4: volatility -----------------------------------------------------------------------------
def _vol_ref(b, t, window=20, need=15):
    r = np.log(b[1:] / b[:-1])  # r[s-1] is the return at position s
    lo = max(1, t - window + 1)
    w = r[lo - 1 : t]
    w = w[np.isfinite(w)]
    return np.nan if len(w) < need else float(np.std(w, ddof=1) * np.sqrt(252))


def test_volatility_needs_15_finite_returns_and_matches_np_std_ddof1_times_sqrt_252():
    b = _walk(120, seed=2, sigma=0.012)
    got = pf_market.volatility(b, PARAMS)
    assert got.shape == (120,)
    assert np.isnan(got[:15]).all()  # 14 returns at t = 14
    assert np.isfinite(got[15:]).all()  # 15 returns at t = 15
    for t in (15, 19, 20, 60, 119):
        np.testing.assert_allclose(got[t], _vol_ref(b, t), rtol=1e-12, err_msg=str(t))
    r = np.log(b[1:] / b[:-1])
    np.testing.assert_allclose(got[60], np.std(r[40:60], ddof=1) * np.sqrt(252), rtol=1e-12)


def test_volatility_with_a_leading_nan_benchmark_counts_only_finite_returns():
    b = _walk(80, seed=4)
    b[:5] = np.nan  # first finite return is at position 6
    got = pf_market.volatility(b, PARAMS)
    assert np.isnan(got[:20]).all()  # returns at 6..19 are 14
    assert np.isfinite(got[20])  # 6..20 are 15: the window is positions 1..20 with 5 NaN returns
    for t in (20, 21, 30, 79):
        np.testing.assert_allclose(got[t], _vol_ref(b, t), rtol=1e-12, err_msg=str(t))


def test_volatility_of_a_flat_index_is_zero_and_of_nothing_is_nan():
    np.testing.assert_allclose(pf_market.volatility(np.full(60, 500.0), PARAMS)[15:], 0.0, atol=1e-12)
    assert np.isnan(pf_market.volatility(np.full(60, np.nan), PARAMS)).all()
    assert np.isnan(pf_market.volatility(_walk(10), PARAMS)).all()  # too short for 15 returns


def test_volatility_uses_the_params_window_and_minimum():
    b = _walk(60, seed=6)
    p = dataclasses.replace(PARAMS, vol_sessions=10, vol_min_obs=8)
    got = pf_market.volatility(b, p)
    assert np.isnan(got[:8]).all() and np.isfinite(got[8:]).all()
    np.testing.assert_allclose(got[40], _vol_ref(b, 40, window=10, need=8), rtol=1e-12)


# --- T4: correlation ----------------------------------------------------------------------------
def _corr_ref(close, universe, t, window=20, min_names=30):
    rows = []
    for i in range(close.shape[0]):
        if t < window or not universe[i, t]:
            continue
        c = close[i, t - window : t + 1]
        if not np.isfinite(c).all():
            continue
        r = c[1:] / c[:-1] - 1
        if np.std(r) > 0:
            rows.append(r)
    n = len(rows)
    if n < min_names:
        return np.nan
    c = np.corrcoef(np.array(rows))
    return float((np.abs(c).sum() - n) / (n * (n - 1)))


def test_correlation_of_identical_return_series_is_1_and_of_a_plus_minus_1_pair_set_is_1_in_absolute_value():
    rng = np.random.default_rng(0)
    r = 0.02 * rng.standard_normal(60)
    uni = np.ones((40, 61), dtype=bool)

    same = _repeat_close(r, 40)
    got = pf_market.correlation(same, uni, PARAMS)
    assert got.shape == (61,)
    assert np.isnan(got[:20]).all()  # t - 20 must exist
    np.testing.assert_allclose(got[20:], 1.0, atol=1e-9)

    mixed = same.copy()
    mixed[20:] = _repeat_close(-r, 20)  # half the names move exactly opposite: C = -1 for those pairs
    np.testing.assert_allclose(pf_market.correlation(mixed, uni, PARAMS)[20:], 1.0, atol=1e-9)


def test_correlation_matches_a_corrcoef_reference_on_a_noisy_panel():
    rng = np.random.default_rng(8)
    n, t_len = 70, 90
    logret = 0.02 * rng.standard_normal((n, t_len)) + 0.01 * rng.standard_normal(t_len)  # + a market factor
    close = 100.0 * np.exp(np.cumsum(logret, axis=1))
    close[3, 40] = np.nan  # a hole: this name drops out of every window that contains day 40 or 39
    close[10:14, 60:] = np.nan  # four names stop
    universe = rng.random((n, t_len)) > 0.1
    got = pf_market.correlation(close, universe, PARAMS)
    assert np.isfinite(got[20:]).all()
    assert ((got[20:] > 0) & (got[20:] < 1)).all()  # non-trivial: a market factor, not all identical
    for t in (20, 21, 39, 40, 41, 59, 60, 70, 89):
        np.testing.assert_allclose(got[t], _corr_ref(close, universe, t), rtol=1e-9, err_msg=str(t))


def test_correlation_is_nan_under_30_names_and_ignores_constant_series():
    rng = np.random.default_rng(1)
    r = 0.02 * rng.standard_normal(40)
    good = _repeat_close(r, 30)
    const = np.full((10, 41), 100.0)  # constant closes: zero return variance, no correlation defined
    uni = np.ones((40, 41), dtype=bool)

    ok = pf_market.correlation(np.vstack([good, const]), uni, PARAMS)
    np.testing.assert_allclose(ok[20:], 1.0, atol=1e-9)  # the 10 constant names are left out

    short = pf_market.correlation(np.vstack([good[:29], const]), uni[:39], PARAMS)  # 29 usable + 10 constant
    assert np.isnan(short).all()

    exact = pf_market.correlation(good[:30], uni[:30], PARAMS)
    assert np.isfinite(exact[20:]).all()  # exactly 30 names is enough


def test_correlation_only_counts_names_in_the_universe_with_a_complete_window():
    rng = np.random.default_rng(2)
    r = 0.02 * rng.standard_normal(70)
    close = _repeat_close(r, 40)
    uni = np.ones((40, 71), dtype=bool)

    uni[:11, 30:] = False  # 29 names in the universe from day 30 on
    got = pf_market.correlation(close, uni, PARAMS)
    assert np.isfinite(got[20:30]).all() and np.isnan(got[30:]).all()

    uni = np.ones((40, 71), dtype=bool)
    gap = close.copy()
    gap[:11, 35] = np.nan  # 11 names lack a close on day 35: every window containing it loses them
    got = pf_market.correlation(gap, uni, PARAMS)
    assert np.isfinite(got[20:35]).all()
    assert np.isnan(got[35:56]).all()  # windows of days t-20..t that contain day 35: t = 35 .. 55
    assert np.isfinite(got[56:]).all()


def test_correlation_uses_the_params_window_and_name_minimum():
    rng = np.random.default_rng(12)
    close = _repeat_close(0.02 * rng.standard_normal(30), 8)
    uni = np.ones((8, 31), dtype=bool)
    assert np.isnan(pf_market.correlation(close, uni, PARAMS)).all()  # 8 < 30 names
    p = dataclasses.replace(PARAMS, corr_sessions=10, corr_min_names=5)
    got = pf_market.correlation(close, uni, p)
    assert np.isnan(got[:10]).all()
    np.testing.assert_allclose(got[10:], 1.0, atol=1e-9)


# --- T5: regime_path ----------------------------------------------------------------------------
@pytest.mark.parametrize("lead", [0, 40])
def test_regime_path_equals_regime_run_on_the_same_inputs_after_the_first_finite_bench(lead):
    close, value, br = _regime_bench()
    close, value = close.copy(), value.copy()
    close[:lead] = np.nan
    value[:lead] = np.nan
    n = len(close)
    states, expo = pf_market.regime_path(close, value, br)
    assert len(states) == n and expo.shape == (n,)

    c, v, b = close[lead:], value[lead:], br[lead:]
    want = regime.run(c, v, sma(c, 50), sma(c, 200), b)
    assert tuple(states[lead:]) == _states(want)
    np.testing.assert_array_equal(expo[lead:], [d.exposure for d in want])
    assert len(set(states[lead:])) >= 2  # not vacuous: the state machine actually moves
    assert np.isfinite(expo[lead:]).all()
    assert all(isinstance(s, str) for s in states[lead:])

    assert states[:lead] == (None,) * lead  # nothing before the first finite benchmark
    assert np.isnan(expo[:lead]).all()


def test_no_benchmark_gives_no_regime():
    n = 90
    states, expo = pf_market.regime_path(np.full(n, np.nan), np.full(n, np.nan), np.full(n, 0.5))
    assert states == (None,) * n
    assert expo.shape == (n,) and np.isnan(expo).all()

    info = market_info(pf_synth.make_panel(n_symbols=40, n_dates=120, seed=4, bench=False))
    assert info.state == (None,) * 120
    assert np.isnan(info.exposure).all()
    assert np.isnan(info.trend).all()
    assert np.isnan(info.volatility).all()


# --- T5: breadth --------------------------------------------------------------------------------
def _flat_panel(close, universe):
    base = pf_synth.make_panel(n_symbols=close.shape[0], n_dates=close.shape[1], seed=0)
    return dataclasses.replace(base, fields={**base.fields, "close": close}, universe=universe)


def test_breadth_is_the_share_of_universe_names_above_their_50_session_mean():
    n_t = 80
    t = np.arange(n_t)
    up = 100.0 + t  # rising: close above its 50-session mean
    down = 200.0 - t  # falling: below
    close = np.vstack([up, up, up, down, up + 5, down - 1])
    uni = np.ones(close.shape, dtype=bool)
    uni[4:, :] = False  # the last two names are outside the universe on every date
    uni[3, :60] = False  # the falling name joins at day 60
    br = pf_market.breadth(_flat_panel(close, uni))
    assert br.shape == (n_t,)
    assert np.isnan(br[:49]).all()  # no strict 50-session mean yet
    np.testing.assert_allclose(br[49:60], 1.0)  # 3 rising names in the universe
    np.testing.assert_allclose(br[60:], 3 / 4)  # one of four is below its mean


def test_breadth_counts_only_names_with_a_finite_mean_and_is_nan_without_any():
    n_t = 70
    t = np.arange(n_t)
    close = np.vstack([100.0 + t, 100.0 + t, 300.0 - t, 300.0 - t]).astype(float)
    close[1, 55] = np.nan  # strict mean: name 1 has no mean for windows touching day 55 (t = 55 .. 104)
    uni = np.ones(close.shape, dtype=bool)
    br = pf_market.breadth(_flat_panel(close, uni))
    assert br[54] == pytest.approx(2 / 4)
    assert br[60] == pytest.approx(1 / 3)  # name 1 is neither above nor counted: 1 above of 3 with a mean
    uni2 = uni.copy()
    uni2[:, 65:] = False  # empty universe: no share to compute
    br2 = pf_market.breadth(_flat_panel(close, uni2))
    assert np.isnan(br2[65:]).all() and np.isfinite(br2[64])


def test_breadth_matches_a_direct_reference_on_a_synthetic_panel():
    panel = pf_synth.make_panel(n_symbols=60, n_dates=140, seed=5)
    br = pf_market.breadth(panel)
    close = panel.field("close")
    for t in (49, 50, 90, 139):
        mean = close[:, t - 49 : t + 1].mean(axis=1)
        m = panel.universe[:, t]
        want = (close[m, t] > mean[m]).mean()
        np.testing.assert_allclose(br[t], want, err_msg=str(t))
    assert 0 < br[90] < 1


# --- T5: market_info ----------------------------------------------------------------------------
def test_market_info_has_one_causal_row_per_session_and_agrees_with_its_parts():
    panel = pf_synth.make_panel(n_symbols=60, n_dates=300, seed=2)
    info = market_info(panel)
    assert isinstance(info, MarketInfo)
    n = len(panel.dates)
    np.testing.assert_array_equal(info.dates, panel.dates)
    for name in ("trend", "volatility", "correlation", "breadth", "exposure"):
        assert getattr(info, name).shape == (n,), name
    assert isinstance(info.state, tuple) and len(info.state) == n

    b, v = bench_filled(panel.bench), bench_filled(panel.bench_value)
    np.testing.assert_array_equal(info.trend, pf_market.trend(b, PARAMS))
    np.testing.assert_array_equal(info.volatility, pf_market.volatility(b, PARAMS))
    corr = pf_market.correlation(panel.field("close"), panel.universe, PARAMS)
    np.testing.assert_array_equal(info.correlation, corr)
    np.testing.assert_array_equal(info.breadth, pf_market.breadth(panel))
    states, expo = pf_market.regime_path(b, v, info.breadth)
    assert info.state == states
    np.testing.assert_array_equal(info.exposure, expo)

    assert np.isfinite(info.trend[60:]).all() and np.isfinite(info.volatility[15:]).all()
    assert np.isfinite(info.exposure).all()
    ex = info.exposure
    assert ((ex >= 0) & (ex <= 100)).all()
    assert all(s is not None for s in info.state)


def test_market_info_with_a_leading_nan_benchmark_has_no_regime_before_it():
    panel = pf_synth.make_panel(n_symbols=50, n_dates=200, seed=6)
    bench = panel.bench.copy()
    bench[:30] = np.nan
    bench[100] = np.nan  # a missing day later on: flat, not NaN
    bv = panel.bench_value.copy()
    bv[:30] = np.nan
    panel = dataclasses.replace(panel, bench=bench, bench_value=bv)
    info = market_info(panel)
    assert info.state[:30] == (None,) * 30 and all(s is not None for s in info.state[30:])
    assert np.isnan(info.exposure[:30]).all() and np.isfinite(info.exposure[30:]).all()
    assert np.isnan(info.trend[:90]).all()  # 60 sessions after the first finite position 30
    assert np.isfinite(info.trend[90:]).all()
    assert np.isfinite(info.trend[100]) and np.isfinite(info.exposure[100])  # the missing day is flat
    assert np.isfinite(info.volatility[45:]).all()  # 15 finite returns from position 31


@pytest.mark.parametrize("t", [70, 200, 330])
def test_market_info_at_t_is_unchanged_when_bars_after_t_change(t):
    panel = pf_synth.make_panel(n_symbols=60, n_dates=360, seed=3)
    changed = pf_synth.with_changes_after(panel, t, np.random.default_rng(100 + t))
    assert not np.array_equal(panel.bench[t + 1 :], changed.bench[t + 1 :])  # the future really differs

    a, b = market_info(panel), market_info(changed)
    for name in ("trend", "volatility", "correlation", "breadth", "exposure"):
        assert np.isfinite(getattr(a, name)[t]), name  # the compared values are real numbers
    assert a.state[t] is not None
    _same_up_to(a, b, t)

    for name in ("trend", "volatility", "correlation", "breadth"):  # and the tail does move
        assert not np.array_equal(getattr(a, name)[t + 1 :], getattr(b, name)[t + 1 :], equal_nan=True), name


def test_market_info_with_a_leading_nan_and_gappy_benchmark_is_unchanged_when_bars_after_t_change():
    t = 150
    panel = pf_synth.make_panel(n_symbols=60, n_dates=260, seed=7)
    bench, bv = panel.bench.copy(), panel.bench_value.copy()
    bench[:12] = bv[:12] = np.nan
    bench[[40, 41, 120]] = np.nan
    panel = dataclasses.replace(panel, bench=bench, bench_value=bv)
    changed = pf_synth.with_changes_after(panel, t, np.random.default_rng(5))
    a, b = market_info(panel), market_info(changed)
    assert np.isfinite(a.trend[t]) and np.isfinite(a.exposure[t]) and a.state[t] is not None
    assert a.state[0] is None
    _same_up_to(a, b, t)
