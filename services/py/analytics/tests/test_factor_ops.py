"""factor_ops: numpy operators over (S symbols, T dates) float64 grids, time on axis 1 (docs/10 §15).

Reference values come from brute-force loops and np.polyfit / np.corrcoef / np.quantile / np.std(ddof=1)
on seeded random data. Strict warm-up: NaN until the window is full, NaN if any input in it is NaN.
Test names are chosen so the plan's `-k` selectors work: T7 "rolling or shift or ols or corr",
T8 "window or rank or zscore", T9 "evaluate".
"""

import numpy as np
import pytest

from horsemoon_analytics import factor_ops as ops

NAN = np.nan


# --- helpers ------------------------------------------------------------------------------------
def _walk(s, t, seed=7, scale=1e5, step=200.0):
    """Price-like random walk around `scale` (S, T)."""
    rng = np.random.default_rng(seed)
    return scale + np.cumsum(rng.normal(0.0, step, size=(s, t)), axis=1)


def _brute(x, n, fn):
    """fn(window 1-D) for every full, all-finite window; NaN elsewhere."""
    out = np.full(x.shape, NAN)
    for s in range(x.shape[0]):
        for t in range(n - 1, x.shape[1]):
            w = x[s, t - n + 1 : t + 1]
            if np.all(np.isfinite(w)):
                out[s, t] = fn(w)
    return out


def _poly(w):
    n = len(w)
    b, a = np.polyfit(np.arange(1, n + 1), w, 1)
    return b, a


def _same(got, want, rtol=1e-9, atol=0.0):
    np.testing.assert_allclose(got, want, rtol=rtol, atol=atol, equal_nan=True)


# --- T7: ref / delta (shift) --------------------------------------------------------------------
def test_shift_ref_moves_values_by_n_with_nan_head():
    x = np.arange(1.0, 13.0).reshape(2, 6)
    got = ops.ref(x, 2)
    assert got.shape == x.shape
    assert np.isnan(got[:, :2]).all()
    np.testing.assert_array_equal(got[:, 2:], x[:, :-2])


def test_shift_ref_keeps_nan_and_is_all_nan_when_n_reaches_length():
    x = np.array([[1.0, NAN, 3.0, 4.0]])
    np.testing.assert_array_equal(ops.ref(x, 1), [[NAN, 1.0, NAN, 3.0]])
    assert np.isnan(ops.ref(x, 4)).all()
    assert np.isnan(ops.ref(x, 10)).all()


def test_shift_delta_is_x_minus_ref_and_nan_when_either_side_missing():
    x = np.array([[1.0, 4.0, NAN, 11.0, 16.0, 22.0]])
    np.testing.assert_array_equal(ops.delta(x, 2), [[NAN, NAN, NAN, 7.0, NAN, 11.0]])


def test_shift_ref_does_not_mutate_input():
    x = np.arange(10.0).reshape(1, 10)
    keep = x.copy()
    ops.ref(x, 3)
    ops.delta(x, 3)
    np.testing.assert_array_equal(x, keep)


# --- T7: ts_sum / ts_mean / ts_std (rolling) ----------------------------------------------------
def test_rolling_mean_is_nan_until_window_full_and_when_any_input_is_nan():
    x = np.array([[1.0, 2.0, 3.0, NAN, 5.0, 6.0, 7.0, 8.0]])
    got = ops.ts_mean(x, 3)
    # windows: t=2 -> ok; t=3,4,5 contain the NaN at index 3; t=6 is the first clean window again
    np.testing.assert_allclose(got[0, 2], 2.0)
    assert np.isnan(got[0, :2]).all()
    assert np.isnan(got[0, 3:6]).all()
    np.testing.assert_allclose(got[0, 6:], [6.0, 7.0])


def test_rolling_sum_and_mean_match_brute_force_and_recover_after_nan_and_inf():
    rng = np.random.default_rng(1)
    x = rng.normal(100.0, 5.0, size=(4, 80))
    x[0, 10] = NAN
    x[1, 30] = np.inf
    x[2, 5:8] = NAN
    for n in (1, 5, 20):
        _same(ops.ts_sum(x, n), _brute(x, n, np.sum), rtol=1e-10)
        _same(ops.ts_mean(x, n), _brute(x, n, np.mean), rtol=1e-10)


def test_rolling_sum_of_length_one_is_identity_on_finite_values():
    x = np.array([[1.0, NAN, 3.0]])
    np.testing.assert_array_equal(ops.ts_sum(x, 1), x)


def test_rolling_std_matches_np_std_ddof1_on_random_windows():
    rng = np.random.default_rng(2)
    x = rng.normal(0.0, 3.0, size=(5, 90))
    x[3, 40] = NAN
    for n in (2, 5, 20):
        _same(ops.ts_std(x, n), _brute(x, n, lambda w: np.std(w, ddof=1)), rtol=1e-9)


def test_rolling_std_stays_accurate_at_price_scale_1e5():
    x = _walk(3, 120, seed=3, scale=1e5, step=50.0)
    for n in (5, 30):
        _same(ops.ts_std(x, n), _brute(x, n, lambda w: np.std(w, ddof=1)), rtol=1e-8)


def test_rolling_std_of_constant_window_is_zero_or_nan_never_negative_or_inf():
    x = np.full((1, 12), 123456.0)
    got = ops.ts_std(x, 5)
    assert np.isnan(got[0, :4]).all()
    ok = got[0, 4:]
    assert np.all(np.isnan(ok) | (np.abs(ok) < 1e-6))


def test_rolling_std_uses_only_past_data_so_appending_future_leaves_history_unchanged():
    x = _walk(2, 100, seed=4)
    full = ops.ts_std(x, 10)
    cut = ops.ts_std(x[:, :60], 10)
    _same(full[:, :60], cut, rtol=1e-12)


# --- T7: OLS family (slope / rsquare / resi) ----------------------------------------------------
@pytest.mark.parametrize("n", [5, 20])
def test_ols_slope_rsquare_resi_match_polyfit_at_price_scale_1e5(n):
    y = _walk(3, 70, seed=5, scale=1e5, step=300.0)
    slope = _brute(y, n, lambda w: _poly(w)[0])
    r2 = _brute(y, n, lambda w: np.corrcoef(np.arange(1, n + 1), w)[0, 1] ** 2)

    def resi(w):
        b, a = _poly(w)
        return w[-1] - (a + b * n)

    _same(ops.ts_slope(y, n), slope, rtol=1e-8, atol=1e-8)
    _same(ops.ts_rsquare(y, n), r2, rtol=1e-8, atol=1e-8)
    _same(ops.ts_resi(y, n), _brute(y, n, resi), rtol=1e-8, atol=1e-6)


def test_ols_on_a_perfect_line_gives_exact_slope_rsquare_one_resi_zero():
    t = np.arange(40.0)
    y = np.vstack([1e5 + 7.0 * t, 2e5 - 3.5 * t])
    np.testing.assert_allclose(ops.ts_slope(y, 10)[:, 9:], [[7.0] * 31, [-3.5] * 31], rtol=1e-8)
    np.testing.assert_allclose(ops.ts_rsquare(y, 10)[:, 9:], 1.0, atol=1e-8)
    np.testing.assert_allclose(ops.ts_resi(y, 10)[:, 9:], 0.0, atol=1e-5)


def test_ols_is_strictly_nan_during_warmup_and_for_windows_with_nan():
    rng = np.random.default_rng(6)
    y = rng.normal(50.0, 4.0, size=(2, 40))
    y[0, 15] = NAN
    for fn in (ops.ts_slope, ops.ts_rsquare, ops.ts_resi):
        got = fn(y, 6)
        assert np.isnan(got[:, :5]).all()
        assert np.isnan(got[0, 15:21]).all()  # every window holding the NaN
        assert np.isfinite(got[0, 21:]).all()  # and it recovers afterwards
        assert np.isfinite(got[1, 5:]).all()


def test_ols_rsquare_of_constant_window_is_nan_and_slope_is_zero_or_nan():
    y = np.vstack([np.full(15, 100000.0), np.linspace(1, 2, 15)])
    r2 = ops.ts_rsquare(y, 5)
    assert np.isnan(r2[0, 4:]).all()
    assert np.isfinite(r2[1, 4:]).all()
    sl = ops.ts_slope(y, 5)[0, 4:]
    assert np.all(np.isnan(sl) | (np.abs(sl) < 1e-8))


# --- T7: ts_corr (corr) -------------------------------------------------------------------------
def test_corr_matches_np_corrcoef_on_random_windows():
    rng = np.random.default_rng(8)
    x = rng.normal(0, 1, size=(4, 70))
    y = 0.5 * x + rng.normal(0, 1, size=(4, 70))
    y[1, 22] = NAN
    for n in (5, 20):
        want = np.full(x.shape, NAN)
        for s in range(4):
            for t in range(n - 1, 70):
                a, b = x[s, t - n + 1 : t + 1], y[s, t - n + 1 : t + 1]
                if np.isfinite(a).all() and np.isfinite(b).all():
                    want[s, t] = np.corrcoef(a, b)[0, 1]
        _same(ops.ts_corr(x, y, n), want, rtol=1e-8, atol=1e-10)


def test_corr_at_price_scale_matches_np_corrcoef():
    x = _walk(2, 60, seed=9, scale=1e5, step=100.0)
    y = _walk(2, 60, seed=10, scale=3e4, step=40.0)
    n = 10
    want = np.full(x.shape, NAN)
    for s in range(2):
        for t in range(n - 1, 60):
            want[s, t] = np.corrcoef(x[s, t - n + 1 : t + 1], y[s, t - n + 1 : t + 1])[0, 1]
    _same(ops.ts_corr(x, y, n), want, rtol=1e-7, atol=1e-8)


def test_corr_is_nan_for_a_constant_window_and_bounded_otherwise():
    rng = np.random.default_rng(11)
    x = rng.normal(size=(1, 30))
    x[0, 10:18] = 5.0  # an all-constant stretch
    y = rng.normal(size=(1, 30))
    got = ops.ts_corr(x, y, 5)
    assert np.isnan(got[0, 14:18]).all()  # windows lying entirely inside the constant stretch
    fin = got[np.isfinite(got)]
    assert fin.size > 0
    assert np.all(np.abs(fin) <= 1.0 + 1e-9)


def test_corr_nan_in_either_input_poisons_only_its_windows():
    rng = np.random.default_rng(12)
    x = rng.normal(size=(1, 30))
    y = rng.normal(size=(1, 30))
    y[0, 12] = NAN
    got = ops.ts_corr(x, y, 5)
    assert np.isnan(got[0, :4]).all()
    assert np.isnan(got[0, 12:17]).all()
    assert np.isfinite(got[0, 17:]).all()
    assert np.isfinite(got[0, 4:12]).all()


def test_corr_of_series_with_itself_is_one_and_with_its_negation_minus_one():
    x = _walk(2, 30, seed=13)
    np.testing.assert_allclose(ops.ts_corr(x, x, 10)[:, 9:], 1.0, atol=1e-8)
    np.testing.assert_allclose(ops.ts_corr(x, -x, 10)[:, 9:], -1.0, atol=1e-8)


# --- T7: elementwise operators ------------------------------------------------------------------
def test_rolling_elementwise_arithmetic_and_inf_becomes_nan():
    a = np.array([[1.0, 6.0, 0.0, NAN]])
    b = np.array([[2.0, 3.0, 0.0, 1.0]])
    np.testing.assert_array_equal(ops.add(a, b), [[3.0, 9.0, 0.0, NAN]])
    np.testing.assert_array_equal(ops.sub(a, b), [[-1.0, 3.0, 0.0, NAN]])
    np.testing.assert_array_equal(ops.mul(a, b), [[2.0, 18.0, 0.0, NAN]])
    np.testing.assert_array_equal(ops.div(a, b), [[0.5, 2.0, NAN, NAN]])  # 0/0 and x/0 never leak inf
    np.testing.assert_array_equal(ops.div(np.array([[1.0]]), np.array([[0.0]])), [[NAN]])
    np.testing.assert_array_equal(ops.neg(a), [[-1.0, -6.0, -0.0, NAN]])


def test_rolling_elementwise_comparisons_give_one_zero_and_nan_if_either_side_nan():
    a = np.array([[1.0, 2.0, 3.0, NAN, 1.0]])
    b = np.array([[2.0, 2.0, 1.0, 1.0, NAN]])
    np.testing.assert_array_equal(ops.gt(a, b), [[0.0, 0.0, 1.0, NAN, NAN]])
    np.testing.assert_array_equal(ops.lt(a, b), [[1.0, 0.0, 0.0, NAN, NAN]])
    np.testing.assert_array_equal(ops.greater(a, b), [[2.0, 2.0, 3.0, NAN, NAN]])
    np.testing.assert_array_equal(ops.less(a, b), [[1.0, 2.0, 1.0, NAN, NAN]])


def test_rolling_elementwise_log_abs_sign_edge_values():
    x = np.array([[np.e, 1.0, 0.0, -2.0, NAN, np.inf]])
    got = ops.log(x)
    np.testing.assert_allclose(got[0, :2], [1.0, 0.0], atol=1e-12)
    assert np.isnan(got[0, 2:]).all()  # log <= 0 and inf are NaN, never -inf / +inf
    y = np.array([[-3.0, 0.0, 2.5, NAN]])
    np.testing.assert_array_equal(ops.abs(y), [[3.0, 0.0, 2.5, NAN]])
    np.testing.assert_array_equal(ops.sign(y), [[-1.0, 0.0, 1.0, NAN]])


# --- T8: window operators (ts_max / ts_min / argmax / argmin / quantile / rank) -----------------
def _window_ops():
    return {
        "ts_max": lambda x, n: ops.ts_max(x, n),
        "ts_min": lambda x, n: ops.ts_min(x, n),
        "ts_argmax": lambda x, n: ops.ts_argmax(x, n),
        "ts_argmin": lambda x, n: ops.ts_argmin(x, n),
        "ts_quantile": lambda x, n: ops.ts_quantile(x, n, 0.3),
        "ts_rank": lambda x, n: ops.ts_rank(x, n),
    }


def test_window_max_min_match_brute_force():
    rng = np.random.default_rng(20)
    x = rng.normal(size=(4, 60))
    for n in (1, 5, 20):
        _same(ops.ts_max(x, n), _brute(x, n, np.max), rtol=0)
        _same(ops.ts_min(x, n), _brute(x, n, np.min), rtol=0)


def test_window_argmax_argmin_are_one_based_from_the_oldest_bar():
    x = np.array([[1.0, 5.0, 2.0, 3.0, 0.5, 4.0]])
    # window 3 ending at t: [1,5,2] -> max at 2 ; [5,2,3] -> 1 ; [2,3,.5] -> 2 ; [3,.5,4] -> 3
    np.testing.assert_array_equal(ops.ts_argmax(x, 3), [[NAN, NAN, 2.0, 1.0, 2.0, 3.0]])
    # argmin: [1,5,2] -> 1 ; [5,2,3] -> 2 ; [2,3,.5] -> 3 ; [3,.5,4] -> 2
    np.testing.assert_array_equal(ops.ts_argmin(x, 3), [[NAN, NAN, 1.0, 2.0, 3.0, 2.0]])


def test_window_argmax_argmin_match_brute_force_and_stay_within_1_to_n():
    rng = np.random.default_rng(21)
    x = rng.normal(size=(3, 50))
    n = 7
    _same(ops.ts_argmax(x, n), _brute(x, n, lambda w: float(np.argmax(w) + 1)), rtol=0)
    _same(ops.ts_argmin(x, n), _brute(x, n, lambda w: float(np.argmin(w) + 1)), rtol=0)
    fin = ops.ts_argmax(x, n)[np.isfinite(ops.ts_argmax(x, n))]
    assert fin.min() >= 1 and fin.max() <= n


@pytest.mark.parametrize("q", [0.2, 0.5, 0.8])
def test_window_quantile_matches_np_quantile_linear(q):
    rng = np.random.default_rng(22)
    x = rng.normal(size=(3, 45))
    x[1, 20] = NAN
    for n in (4, 10):
        _same(ops.ts_quantile(x, n, q), _brute(x, n, lambda w: np.quantile(w, q)), rtol=1e-12, atol=1e-12)


def test_window_ts_rank_matches_brute_force_loop_on_data_with_ties():
    rng = np.random.default_rng(23)
    x = rng.integers(0, 5, size=(4, 70)).astype(float)  # many ties
    x[2, 33] = NAN
    n = 9

    def pct(w):
        last = w[-1]
        less = np.sum(w < last)
        k = np.sum(w == last)  # includes the last value itself
        return (less + (k + 1) / 2) / len(w)

    got = ops.ts_rank(x, n)
    _same(got, _brute(x, n, pct), rtol=1e-12, atol=1e-12)
    fin = got[np.isfinite(got)]
    assert fin.min() >= 1 / n - 1e-12 and fin.max() <= 1.0 + 1e-12


def test_window_ts_rank_of_new_high_is_one_and_of_new_low_is_one_over_n():
    up = np.arange(1.0, 11.0).reshape(1, 10)
    np.testing.assert_allclose(ops.ts_rank(up, 5)[0, 4:], 1.0)
    down = up[:, ::-1].copy()
    np.testing.assert_allclose(ops.ts_rank(down, 5)[0, 4:], 1 / 5)
    flat = np.full((1, 8), 3.0)  # all tied: average rank (n+1)/2 / n
    np.testing.assert_allclose(ops.ts_rank(flat, 5)[0, 4:], (5 + 1) / 2 / 5)


@pytest.mark.parametrize("name", ["ts_max", "ts_min", "ts_argmax", "ts_argmin", "ts_quantile", "ts_rank"])
def test_window_ops_are_nan_until_full_and_for_any_nan_or_inf_inside(name):
    fn = _window_ops()[name]
    rng = np.random.default_rng(24)
    x = rng.normal(size=(2, 30))
    x[0, 12] = NAN
    x[1, 20] = np.inf
    n = 5
    got = fn(x, n)
    assert got.shape == x.shape
    assert np.isnan(got[:, : n - 1]).all()
    assert np.isnan(got[0, 12 : 12 + n]).all()
    assert np.isnan(got[1, 20 : 20 + n]).all()
    assert np.isfinite(got[0, 12 + n :]).all()
    assert np.isfinite(got[0, n - 1 : 12]).all()
    assert not np.isinf(got).any()


def test_window_chunked_result_equals_unchunked_when_chunk_is_one_symbol():
    # chunk = max(1, 64e6 // (T * n * 8)); T * n > 4e6 forces one symbol per chunk.
    rng = np.random.default_rng(25)
    t, n = 17000, 250
    x = rng.normal(size=(3, t))
    cols = np.sort(rng.choice(np.arange(n - 1, t), size=40, replace=False))
    for name in ("ts_max", "ts_argmin", "ts_rank", "ts_quantile"):
        got = _window_ops()[name](x, n)
        assert got.shape == x.shape
        for s in range(3):
            for c in cols:
                w = x[s, c - n + 1 : c + 1]
                want = {
                    "ts_max": w.max(),
                    "ts_argmin": float(np.argmin(w) + 1),
                    "ts_rank": (np.sum(w < w[-1]) + (np.sum(w == w[-1]) + 1) / 2) / n,
                    "ts_quantile": np.quantile(w, 0.3),
                }[name]
                assert got[s, c] == pytest.approx(want, rel=1e-12, abs=1e-12)
        assert np.isnan(got[:, : n - 1]).all()


# --- T8: cross-sectional ranks and zscore -------------------------------------------------------
def test_cs_rank_gives_average_ranks_for_ties_and_keeps_nan():
    # [3, 1, 3, nan]: finite n = 3; 1 -> rank 1; the two 3s share ranks 2 and 3 -> 2.5. r / n.
    x = np.array([[3.0], [1.0], [3.0], [NAN]])
    uni = np.ones_like(x, dtype=bool)
    got = ops.cs_rank(x, uni)
    np.testing.assert_allclose(got[:, 0], [2.5 / 3, 1 / 3, 2.5 / 3, NAN])


def test_cs_rank_ignores_cells_outside_the_universe():
    x = np.array([[10.0], [20.0], [30.0], [40.0]])
    uni = np.array([[True], [False], [True], [True]])
    got = ops.cs_rank(x, uni)
    # only 10, 30, 40 count: ranks 1, 2, 3 over n = 3; the excluded cell is NaN
    np.testing.assert_allclose(got[:, 0], [1 / 3, NAN, 2 / 3, 1.0])


def test_cs_rank_outsider_value_does_not_change_the_ranks_of_members():
    rng = np.random.default_rng(30)
    x = rng.normal(size=(8, 5))
    uni = np.ones_like(x, dtype=bool)
    uni[3] = False
    base = ops.cs_rank(x, uni)
    y = x.copy()
    y[3] = 1e9
    _same(ops.cs_rank(y, uni), base, rtol=0)


def test_cs_rank_works_per_date_and_matches_brute_force_with_ties():
    rng = np.random.default_rng(31)
    x = rng.integers(0, 6, size=(12, 9)).astype(float)
    x[2, 4] = NAN
    uni = rng.random((12, 9)) > 0.2
    got = ops.cs_rank(x, uni)
    want = np.full(x.shape, NAN)
    for t in range(x.shape[1]):
        m = uni[:, t] & np.isfinite(x[:, t])
        v = x[m, t]
        for i in np.flatnonzero(m):
            r = np.sum(v < x[i, t]) + (np.sum(v == x[i, t]) + 1) / 2
            want[i, t] = r / m.sum()
    _same(got, want, rtol=1e-12)
    assert np.isnan(got[~uni]).all()


def test_cs_rank_all_cells_missing_on_a_date_is_nan_column():
    x = np.array([[1.0, NAN], [2.0, NAN]])
    got = ops.cs_rank(x, np.ones_like(x, dtype=bool))
    assert np.isnan(got[:, 1]).all()
    np.testing.assert_allclose(got[:, 0], [0.5, 1.0])


def test_avg_ranks_matches_brute_force_and_marks_invalid_cells_nan():
    rng = np.random.default_rng(32)
    x = rng.integers(0, 4, size=(10, 6)).astype(float)
    valid = rng.random((10, 6)) > 0.25
    got = ops.avg_ranks(x, valid)
    assert got.shape == x.shape
    for t in range(6):
        v = x[valid[:, t], t]
        for i in range(10):
            if valid[i, t]:
                want = np.sum(v < x[i, t]) + (np.sum(v == x[i, t]) + 1) / 2
                assert got[i, t] == pytest.approx(want)
            else:
                assert np.isnan(got[i, t])


def test_avg_ranks_are_one_based_and_sum_to_n_times_n_plus_one_over_two():
    x = np.array([[5.0], [5.0], [5.0], [1.0]])
    got = ops.avg_ranks(x, np.ones_like(x, dtype=bool))
    np.testing.assert_allclose(got[:, 0], [3.0, 3.0, 3.0, 1.0])
    assert got.sum() == pytest.approx(4 * 5 / 2)


def test_avg_ranks_column_with_no_valid_cell_is_nan():
    x = np.array([[1.0, 2.0], [3.0, 4.0]])
    valid = np.array([[True, False], [True, False]])
    got = ops.avg_ranks(x, valid)
    np.testing.assert_allclose(got[:, 0], [1.0, 2.0])
    assert np.isnan(got[:, 1]).all()


def test_cs_zscore_matches_numpy_ddof0_over_universe_cells():
    rng = np.random.default_rng(33)
    x = rng.normal(5.0, 3.0, size=(15, 6))
    x[1, 2] = NAN
    uni = rng.random((15, 6)) > 0.2
    got = ops.cs_zscore(x, uni)
    for t in range(6):
        m = uni[:, t] & np.isfinite(x[:, t])
        v = x[m, t]
        _same(got[m, t], (v - v.mean()) / v.std(ddof=0), rtol=1e-10)
    assert np.isnan(got[~uni]).all()
    assert np.isnan(got[1, 2])


def test_cs_zscore_has_mean_zero_and_unit_std_per_date():
    rng = np.random.default_rng(34)
    x = rng.normal(size=(40, 4))
    got = ops.cs_zscore(x, np.ones_like(x, dtype=bool))
    np.testing.assert_allclose(got.mean(axis=0), 0.0, atol=1e-12)
    np.testing.assert_allclose(got.std(axis=0), 1.0, rtol=1e-12)


def test_cs_zscore_single_name_or_constant_column_is_nan():
    x = np.array([[1.0, 7.0, 4.0], [NAN, 7.0, 9.0], [NAN, 7.0, 1.0]])
    uni = np.ones_like(x, dtype=bool)
    got = ops.cs_zscore(x, uni)
    assert np.isnan(got[:, 0]).all()  # only one finite name
    assert np.isnan(got[:, 1]).all()  # zero std
    assert np.isfinite(got[:, 2]).all()


# --- T9: evaluate ---------------------------------------------------------------------------------
def _panel(close, universe=None, **extra):
    from horsemoon_analytics import panel

    s, t = close.shape
    fields = {f: np.full((s, t), NAN) for f in panel.FIELDS}
    fields["close"] = close
    fields.update(extra)
    dates = np.busday_offset(np.datetime64("2026-01-05", "D"), np.arange(t))
    uni = np.ones((s, t), dtype=bool) if universe is None else universe
    return panel.Panel(
        symbols=tuple(f"S{i:02d}" for i in range(s)),
        dates=dates,
        fields=fields,
        universe=uni,
        bench=np.full(t, NAN),
    )


def _ev(expr, pnl):
    from horsemoon_analytics import factor_dsl

    return ops.evaluate(factor_dsl.parse(expr), pnl)


def test_evaluate_five_day_return_equals_hand_computed_value():
    close = _walk(4, 30, seed=40, scale=20000.0, step=150.0)
    pnl = _panel(close)
    got = _ev("$close / ref($close, 5) - 1", pnl)
    want = np.full(close.shape, NAN)
    want[:, 5:] = close[:, 5:] / close[:, :-5] - 1
    assert got.shape == close.shape
    assert got.dtype == np.float64
    _same(got, want, rtol=1e-12)


def test_evaluate_every_dsl_operator_has_an_implementation():
    from horsemoon_analytics import factor_dsl

    assert set(ops.IMPL) == set(factor_dsl.OPERATORS)
    assert all(callable(f) for f in ops.IMPL.values())


def test_evaluate_field_returns_the_panel_array_and_number_fills_a_full_grid():
    close = _walk(3, 12, seed=41, scale=10000.0)
    pnl = _panel(close)
    np.testing.assert_array_equal(_ev("$close", pnl), close)
    const = _ev("2.5", pnl)
    assert const.shape == close.shape
    np.testing.assert_array_equal(const, np.full(close.shape, 2.5))


def test_evaluate_passes_integer_windows_to_time_series_operators():
    close = _walk(3, 40, seed=42, scale=50000.0, step=100.0)
    pnl = _panel(close)
    _same(_ev("ts_mean($close, 7)", pnl), _brute(close, 7, np.mean), rtol=1e-10)
    _same(_ev("ts_std($close, 10)", pnl), _brute(close, 10, lambda w: np.std(w, ddof=1)), rtol=1e-9)
    _same(_ev("ts_quantile($close, 8, 0.25)", pnl), _brute(close, 8, lambda w: np.quantile(w, 0.25)), 1e-12)
    _same(_ev("ts_argmax($close, 6)", pnl), _brute(close, 6, lambda w: float(np.argmax(w) + 1)), rtol=0)


def test_evaluate_two_field_expression_uses_both_panel_fields():
    close = _walk(2, 25, seed=43, scale=30000.0, step=80.0)
    vol = np.random.default_rng(43).uniform(1e5, 2e5, size=close.shape)
    pnl = _panel(close, volume=vol)
    _same(_ev("ts_corr($close, $volume, 10)", pnl), ops.ts_corr(close, vol, 10), rtol=1e-12)
    _same(_ev("$close * $volume", pnl), close * vol, rtol=1e-12)


def test_evaluate_infix_operators_comparisons_and_unary_minus():
    close = np.array([[1.0, 2.0, 3.0, NAN]])
    pnl = _panel(close)
    np.testing.assert_array_equal(_ev("-$close", pnl), [[-1.0, -2.0, -3.0, NAN]])
    np.testing.assert_array_equal(_ev("$close > 1.5", pnl), [[0.0, 1.0, 1.0, NAN]])
    np.testing.assert_array_equal(_ev("$close < 2", pnl), [[1.0, 0.0, 0.0, NAN]])
    np.testing.assert_array_equal(_ev("1 + 2 * $close", pnl), [[3.0, 5.0, 7.0, NAN]])


def test_evaluate_never_returns_infinities():
    close = _walk(2, 10, seed=44, scale=1000.0)
    pnl = _panel(close)
    out = _ev("1 / ($close - $close)", pnl)
    assert np.isnan(out).all()
    out = _ev("log($close - $close)", pnl)
    assert np.isnan(out).all()


def test_evaluate_rank_is_nan_outside_the_universe_and_pct_inside():
    rng = np.random.default_rng(45)
    close = rng.uniform(10000, 50000, size=(6, 5))
    uni = np.ones((6, 5), dtype=bool)
    uni[2, :] = False
    uni[4, 3] = False
    pnl = _panel(close, universe=uni)
    got = _ev("rank($close)", pnl)
    assert np.isnan(got[~uni]).all()
    _same(got, ops.cs_rank(close, uni), rtol=0)
    for t in range(5):
        n = uni[:, t].sum()
        assert np.nanmax(got[:, t]) == pytest.approx(1.0)
        assert np.nansum(got[:, t]) == pytest.approx((n + 1) / 2)  # sum of r / n for r = 1..n


def test_evaluate_zscore_uses_the_panel_universe():
    rng = np.random.default_rng(46)
    close = rng.normal(100, 10, size=(8, 4))
    uni = np.ones((8, 4), dtype=bool)
    uni[0, :] = False
    pnl = _panel(close, universe=uni)
    got = _ev("zscore($close)", pnl)
    assert np.isnan(got[0]).all()
    np.testing.assert_allclose(np.nanmean(got, axis=0), 0.0, atol=1e-12)


def test_evaluate_nested_cross_sectional_over_time_series_keeps_warmup_nan():
    close = _walk(5, 30, seed=47, scale=20000.0, step=100.0)
    pnl = _panel(close)
    got = _ev("rank(ts_mean($close, 5) / $close)", pnl)
    assert np.isnan(got[:, :4]).all()
    assert np.isfinite(got[:, 4:]).all()


def test_evaluate_does_not_mutate_panel_fields():
    close = _walk(3, 20, seed=48, scale=15000.0)
    keep = close.copy()
    pnl = _panel(close)
    _ev("-($close / ref($close, 2) - 1)", pnl)
    _ev("rank($close) + zscore($close)", pnl)
    np.testing.assert_array_equal(pnl.fields["close"], keep)


# --- R4: a window longer than the series is all NaN of the input's shape ---------------------------
@pytest.mark.parametrize(
    "call",
    [
        lambda x: ops.ts_sum(x, 10),
        lambda x: ops.ts_mean(x, 10),
        lambda x: ops.ts_std(x, 10),
        lambda x: ops.ts_slope(x, 10),
        lambda x: ops.ts_rsquare(x, 10),
        lambda x: ops.ts_resi(x, 10),
        lambda x: ops.ts_corr(x, x * 2 + 1, 10),
        lambda x: ops.ts_max(x, 10),
        lambda x: ops.ts_min(x, 10),
        lambda x: ops.ts_argmax(x, 10),
        lambda x: ops.ts_argmin(x, 10),
        lambda x: ops.ts_quantile(x, 10, 0.3),
        lambda x: ops.ts_rank(x, 10),
    ],
    ids=[
        "sum",
        "mean",
        "std",
        "slope",
        "rsquare",
        "resi",
        "corr",
        "max",
        "min",
        "argmax",
        "argmin",
        "quantile",
        "rank",
    ],
)
def test_window_longer_than_the_series_is_all_nan_of_the_input_shape(call):
    x = _walk(3, 5)
    got = call(x)
    assert got.shape == x.shape
    assert np.isnan(got).all()
