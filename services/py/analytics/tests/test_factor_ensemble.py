"""Factor ensemble: lagged suitability, weights, centred ranks and the composite score (T9, T10).

DB-free. The key property is the label lag: `rank_ic[d]` at horizon h uses closes up to pos(d)+1+h, so a
decision at the close of t may only use rows d <= t - 1 - h. Hand-built `FactorSeries` / `Selection`
objects pin the arithmetic; `pf_synth` panels prove the end-to-end no-look-ahead behaviour.
"""

import math

import numpy as np
import pf_synth
import pytest

from horsemoon_analytics.factor_dsl import parse
from horsemoon_analytics.factor_ensemble import (
    Weights,
    centred_rank,
    composite,
    scores,
    suitability,
    weights,
)
from horsemoon_analytics.factor_eval import Metrics
from horsemoon_analytics.pf_params import PARAMS

NAN = math.nan


# --- builders (Selection / Pick / FactorSeries come from factor_select, built from their fields) ---
def _fs(name, rank_ic_by_h):
    from horsemoon_analytics.factor_select import FactorSeries

    rank_ic_by_h = {h: np.asarray(x, dtype=float) for h, x in rank_ic_by_h.items()}
    n_dates = len(next(iter(rank_ic_by_h.values())))
    return FactorSeries(
        name=name,
        ic={h: np.full(n_dates, NAN) for h in rank_ic_by_h},
        rank_ic=rank_ic_by_h,
        n={h: np.full(n_dates, 50) for h in rank_ic_by_h},
        coverage=np.ones(n_dates),
        turn_step=np.full(n_dates, 0.1),
        sample_pos=np.arange(0, n_dates, 20),
        sample_ranks=np.zeros((1, len(range(0, n_dates, 20))), dtype=np.float32),
    )


def _pick(name, direction):
    from horsemoon_analytics.factor_select import Pick

    m = Metrics(5, None, None, NAN, 0.05, NAN, 0.3, 0.6, 1.0, 0.1, 100, direction)
    return Pick(name=name, direction=direction, rank_icir=0.3 * direction, metrics=m)


def _sel(picks, horizon=5):
    from horsemoon_analytics.factor_select import Selection

    return Selection(
        horizon=horizon, lo=0, hi=10, picks=tuple(picks), accepted=tuple(p.name for p in picks),
        dropped=(), unevaluable=(), evaluable=len(picks),
    )  # fmt: skip


def _weights_for(spec, horizon=5, window=10):
    """spec: {name: (direction, rank_ic array)} -> Weights from `weights`."""
    series = {n: _fs(n, {horizon: ric}) for n, (_, ric) in spec.items()}
    sel = _sel([_pick(n, d) for n, (d, _) in spec.items()], horizon)
    return weights(sel, series, window)


def _eq(a, b):
    np.testing.assert_array_equal(np.asarray(a, dtype=float), np.asarray(b, dtype=float))


# --- suitability -----------------------------------------------------------------------------------
def test_suitability_equals_hand_computed_mean_of_the_lagged_window():
    h, w = 5, 10
    ric = np.arange(60, dtype=float)
    suit = suitability(ric, h, w)
    assert suit.shape == (60,)
    # t = 30: rows t-h-W .. t-1-h = 15..24, mean 19.5
    assert suit[30] == pytest.approx(np.arange(15, 25).mean())
    # in general mean(arange(t-h-W, t-h)) = t - h - W + (W-1)/2
    for t in range(h + w, 60):
        assert suit[t] == pytest.approx(t - h - w + (w - 1) / 2)


def test_suitability_equals_a_brute_force_loop_with_gaps():
    rng = np.random.default_rng(3)
    ric = rng.normal(0.02, 0.1, 120)
    ric[rng.random(120) < 0.15] = NAN
    for h, w in ((5, 20), (10, 30), (20, 10)):
        suit = suitability(ric, h, w)
        need = math.ceil(PARAMS.suit_min_frac * w)
        for t in range(120):
            rows = ric[max(t - h - w, 0) : max(t - h, 0)]
            fin = rows[np.isfinite(rows)]
            if t - h <= 0 or fin.size < need:
                assert math.isnan(suit[t]), (h, w, t)
            else:
                assert suit[t] == pytest.approx(fin.mean()), (h, w, t)


def test_suitability_mutation_spike_at_last_allowed_row_moves_t_and_first_disallowed_does_not():
    """Fails if the lag is 0 or h (spike leaks one or more rows early) or h+2 (spike arrives late)."""
    h, w, r = 5, 10, 30
    ric = np.zeros(80)
    ric[r] = 100.0
    suit = suitability(ric, h, w)
    # last allowed row for t is t - 1 - h  ->  t = r + 1 + h
    assert suit[r + 1 + h] == pytest.approx(100.0 / w)
    # r is the first DISALLOWED row for t = r + h (needs rows <= r - 1)
    assert suit[r + h] == 0.0
    assert suit[r] == 0.0 and suit[r + 1] == 0.0
    # it stays in the window until t - h - W > r
    assert suit[r + h + w] == pytest.approx(100.0 / w)
    assert suit[r + h + w + 1] == 0.0
    # the spike moves nothing before it is realised (the first sessions are NaN: under half a window)
    assert np.all(np.nan_to_num(suit[: r + h + 1]) == 0.0)
    assert np.all(suit[h + w : r + h + 1] == 0.0)


def test_suitability_lag_is_h_plus_one_for_every_horizon():
    for h in (5, 10, 20):
        ric = np.zeros(100)
        ric[40] = 1.0
        suit = suitability(ric, h, 10)
        assert suit[40 + h] == 0.0
        assert suit[40 + h + 1] > 0.0


def test_suitability_is_nan_with_fewer_than_half_the_window_realised():
    h, w = 5, 20  # need ceil(10) = 10 finite rows
    ric = np.full(80, 0.05)
    suit = suitability(ric, h, w)
    # at t, realised rows are 0..t-1-h  -> t-h rows
    assert math.isnan(suit[h + 9])  # 9 realised rows
    assert suit[h + 10] == pytest.approx(0.05)  # 10 realised rows
    assert math.isnan(suit[0]) and math.isnan(suit[h])  # t - h <= 0
    # a window full of gaps: only 9 finite of 20 -> NaN, 10 finite -> value
    gappy = np.full(80, 0.05)
    gappy[30:50] = NAN
    gappy[[40, 41, 42, 43, 44, 45, 46, 47, 48, 49]] = 0.05  # rows 40..49 finite, 30..39 NaN
    t = 49 + 1 + h  # window rows 30..49 -> 10 finite
    assert suit[t] == pytest.approx(0.05)
    gappy[49] = NAN
    assert math.isnan(suitability(gappy, h, w)[t])


def test_suitability_odd_window_needs_the_ceiling_of_half():
    h, w = 5, 7  # ceil(3.5) = 4
    ric = np.full(40, 0.1)
    suit = suitability(ric, h, w)
    assert math.isnan(suit[h + 3])
    assert suit[h + 4] == pytest.approx(0.1)


def test_suitability_ignores_nan_rows_instead_of_propagating_them():
    ric = np.full(60, 0.04)
    ric[25] = NAN
    suit = suitability(ric, 5, 10)
    assert suit[35] == pytest.approx(0.04)  # window rows 20..29 contains the NaN row


def test_suitability_of_an_all_nan_series_is_all_nan():
    assert np.isnan(suitability(np.full(50, NAN), 5, 10)).all()


def test_the_10_session_window_runs_through_the_same_function():
    ric = np.arange(60, dtype=float)
    short = suitability(ric, 5, PARAMS.paper_suitability_sessions)
    long = suitability(ric, 5, PARAMS.suitability_sessions)
    assert PARAMS.paper_suitability_sessions == 10 and PARAMS.suitability_sessions == 250
    assert short[30] == pytest.approx(np.arange(15, 25).mean())
    assert np.isnan(long).all()  # 60 rows cannot fill half of a 250 window


def test_suitability_at_t_is_unchanged_when_rank_ic_rows_after_t_minus_1_minus_h_change():
    rng = np.random.default_rng(1)
    h, w, t0 = 10, 40, 150
    ric = rng.normal(0.03, 0.1, 300)
    other = ric.copy()
    other[t0 - h :] = rng.normal(5.0, 1.0, 300 - (t0 - h))  # rows > t0 - 1 - h
    a, b = suitability(ric, h, w), suitability(other, h, w)
    _eq(a[: t0 + 1], b[: t0 + 1])
    assert np.isfinite(a[t0])  # non-vacuous
    assert a[t0 + 1] != b[t0 + 1]  # the first row that may use a changed label does move


def test_suitability_at_t_is_unchanged_when_prices_after_t_change():
    """Real rank_ic from `series_all` on a panel and on a copy with everything after t randomised."""
    from horsemoon_analytics.factor_select import series_all

    h, w, t0 = 5, 60, 250
    panel = pf_synth.make_panel(n_symbols=60, n_dates=360, seed=4)
    changed = pf_synth.with_changes_after(panel, t0, np.random.default_rng(9))
    factors = {"FNET": parse("$fnet")}
    a = suitability(series_all(panel, factors)["FNET"].rank_ic[h], h, w)
    b = suitability(series_all(changed, factors)["FNET"].rank_ic[h], h, w)
    _eq(a[: t0 + 1], b[: t0 + 1])
    assert np.isfinite(a[t0])
    assert np.any(a[t0 + 1 :] != b[t0 + 1 :])  # the change is visible once its labels are realised


# --- weights ---------------------------------------------------------------------------------------
def test_weights_shapes_and_fields():
    ric = np.full(60, 0.04)
    wt = _weights_for({"A": (1, ric), "B": (-1, -ric)})
    assert isinstance(wt, Weights)
    assert wt.names == ("A", "B")
    assert list(wt.direction) == [1, -1]
    assert wt.suit.shape == (2, 60) and wt.weight.shape == (2, 60)


def test_weights_are_proportional_to_abs_suitability_and_sum_to_one():
    wt = _weights_for({"A": (1, np.full(60, 0.04)), "B": (1, np.full(60, 0.02))})
    t = 40
    assert wt.suit[0, t] == pytest.approx(0.04) and wt.suit[1, t] == pytest.approx(0.02)
    assert wt.weight[:, t] == pytest.approx([2 / 3, 1 / 3])
    live = wt.weight.sum(axis=0) > 0
    assert live.any()
    assert wt.weight.sum(axis=0)[live] == pytest.approx(1.0)


def test_weights_sum_to_one_or_are_all_zero_on_every_date():
    rng = np.random.default_rng(5)
    spec = {f"F{i}": (1 if i % 2 else -1, rng.normal(0.0, 0.05, 200)) for i in range(5)}
    wt = _weights_for(spec, window=20)
    total = wt.weight.sum(axis=0)
    assert np.all(np.isfinite(wt.weight)) and np.all(wt.weight >= 0)
    assert np.all(np.isclose(total, 1.0) | (total == 0.0))
    assert (total == 0.0).any() and np.isclose(total, 1.0).any()  # both kinds occur


def test_weights_negative_direction_uses_negative_suitability_positively():
    ric = np.full(60, -0.03)
    wt = _weights_for({"NEG": (-1, ric), "POS": (1, np.full(60, 0.03))})
    t = 40
    assert wt.suit[0, t] == pytest.approx(-0.03)
    assert wt.weight[:, t] == pytest.approx([0.5, 0.5])


def test_a_factor_whose_suitability_sign_flips_gets_weight_0():
    ric = np.full(80, 0.04)
    ric[50:] = -0.04  # flips against the training direction +1
    wt = _weights_for({"A": (1, ric), "KEEP": (1, np.full(80, 0.04))}, window=10)
    # at t = 90 the window rows 75..84 are all negative
    assert wt.suit[0, 70] < 0 or wt.suit[0, 75] < 0
    assert wt.weight[0, 79] == 0.0 and wt.weight[1, 79] == pytest.approx(1.0)
    assert wt.weight[0, 40] == pytest.approx(0.5)  # before the flip it participates
    # a direction -1 factor with a positive suitability is also suspended
    wt2 = _weights_for({"B": (-1, np.full(60, 0.04)), "C": (1, np.full(60, 0.04))})
    assert np.all(wt2.weight[0] == 0.0) and wt2.weight[1, 40] == pytest.approx(1.0)


def test_suitability_below_theta_gets_weight_0():
    wt = _weights_for(
        {"TINY": (1, np.full(60, 0.009)), "ZERO": (1, np.zeros(60)), "OK": (1, np.full(60, 0.02))}
    )
    t = 40
    assert wt.suit[0, t] == pytest.approx(0.009)
    assert wt.weight[0, t] == 0.0 and wt.weight[1, t] == 0.0
    assert wt.weight[2, t] == pytest.approx(1.0)
    # negative tiny with direction -1 is also under theta in absolute value
    wt2 = _weights_for({"NT": (-1, np.full(60, -0.009)), "OK": (-1, np.full(60, -0.02))})
    assert wt2.weight[0, t] == 0.0 and wt2.weight[1, t] == pytest.approx(1.0)


def test_weight_is_zero_where_suitability_is_nan():
    wt = _weights_for({"A": (1, np.full(60, 0.05))}, window=20)
    assert np.isnan(wt.suit[0, 3])
    assert wt.weight[0, 3] == 0.0 and not np.isnan(wt.weight[0, 3])


def test_all_weights_zero_gives_all_zero_weights_not_nan():
    wt = _weights_for({"A": (1, np.full(60, -0.05)), "B": (-1, np.full(60, 0.05))})
    assert np.all(wt.weight == 0.0)


def test_weights_use_the_series_of_the_selection_horizon():
    ric5, ric10 = np.full(60, 0.05), np.full(60, -0.05)
    series = {"A": _fs("A", {5: ric5, 10: ric10})}
    w5 = weights(_sel([_pick("A", 1)], horizon=5), series, 10)
    w10 = weights(_sel([_pick("A", 1)], horizon=10), series, 10)
    assert w5.weight[0, 40] == pytest.approx(1.0)
    assert w10.weight[0, 40] == 0.0  # h = 10 history is negative, against direction +1


def test_weights_at_t_ignore_rank_ic_rows_after_t_minus_1_minus_h():
    rng = np.random.default_rng(2)
    h, w, t0 = 5, 20, 120
    ric = {n: rng.normal(0.04, 0.05, 200) for n in "AB"}
    mod = {n: x.copy() for n, x in ric.items()}
    for x in mod.values():
        x[t0 - h :] = -9.0
    base = _weights_for_h(ric, h, w)
    chg = _weights_for_h(mod, h, w)
    _eq(base.suit[:, : t0 + 1], chg.suit[:, : t0 + 1])
    _eq(base.weight[:, : t0 + 1], chg.weight[:, : t0 + 1])
    assert base.weight[:, t0].sum() == pytest.approx(1.0)  # non-vacuous
    assert chg.weight[:, t0 + 1].sum() == 0.0  # the changed labels are used from t0 + 1 on


def _weights_for_h(ric, h, window):
    series = {n: _fs(n, {h: x}) for n, x in ric.items()}
    return weights(_sel([_pick(n, 1) for n in ric], h), series, window)


def test_weights_of_an_empty_selection_have_no_members():
    wt = weights(_sel([]), {}, 10)
    assert wt.names == () and wt.weight.shape[0] == 0 and wt.suit.shape[0] == 0


# --- centred rank ----------------------------------------------------------------------------------
def test_centred_rank_hand_example_with_ties_averaged():
    values = np.array([[1.0], [1.0], [2.0], [3.0]])
    r = centred_rank(values, np.ones((4, 1), dtype=bool))
    # average ranks 1.5, 1.5, 3, 4 over n = 4, centred by (n + 1) / (2n) = 0.625
    assert r[:, 0] == pytest.approx([-0.25, -0.25, 0.125, 0.375])


def test_centred_rank_range_mean_and_order():
    rng = np.random.default_rng(0)
    values = rng.normal(size=(50, 30))
    r = centred_rank(values, np.ones(values.shape, dtype=bool))
    assert np.all(np.abs(r) <= 0.5)
    assert r.mean(axis=0) == pytest.approx(np.zeros(30), abs=1e-12)
    order = np.argsort(values[:, 7])
    assert np.all(np.diff(r[order, 7]) > 0)


def test_centred_rank_is_nan_outside_the_universe_and_for_missing_values():
    values = np.array([[5.0, 1.0], [4.0, NAN], [3.0, 3.0], [2.0, 2.0]])
    universe = np.array([[True, True], [False, True], [True, True], [True, False]])
    r = centred_rank(values, universe)
    assert np.isnan(r[1, 0]) and np.isnan(r[1, 1]) and np.isnan(r[3, 1])
    # date 0: valid names 0, 2, 3 -> n = 3, ranks of (5, 3, 2) = 3, 2, 1 -> (r / 3) - 2/3
    assert r[[0, 2, 3], 0] == pytest.approx([1 / 3, 0.0, -1 / 3])
    # n counts only valid names: date 1 has names 0 and 2 -> n = 2, ranks 1, 2 -> -0.25, 0.25
    assert r[[0, 2], 1] == pytest.approx([-0.25, 0.25])


def test_centred_rank_single_name_is_zero_and_empty_date_is_nan():
    values = np.array([[1.0, 2.0], [NAN, 3.0]])
    universe = np.array([[True, False], [True, False]])
    r = centred_rank(values, universe)
    assert r[0, 0] == 0.0 and np.isnan(r[1, 0])
    assert np.isnan(r[:, 1]).all()


# --- composite -------------------------------------------------------------------------------------
def _w(names, direction, weight):
    weight = np.asarray(weight, dtype=float)
    return Weights(tuple(names), np.asarray(direction), np.zeros_like(weight), weight)


def test_a_single_plus_1_factor_scores_in_its_rank_order_and_a_minus_1_factor_in_reverse():
    rng = np.random.default_rng(6)
    values = rng.normal(size=(20, 4))
    r = centred_rank(values, np.ones(values.shape, dtype=bool))
    up = composite([r], _w(["A"], [1], np.ones((1, 4))))
    down = composite([r], _w(["A"], [-1], np.ones((1, 4))))
    assert up.shape == (20, 4)
    assert up == pytest.approx(r)
    assert down == pytest.approx(-r)
    assert np.all(np.argsort(up[:, 0]) == np.argsort(values[:, 0]))
    assert np.all(np.argsort(down[:, 0]) == np.argsort(-values[:, 0]))


def test_composite_is_the_weighted_signed_average_of_ranks():
    r1 = np.array([[0.4], [0.0], [-0.4]])
    r2 = np.array([[-0.4], [0.1], [0.3]])
    w = _w(["A", "B"], [1, -1], [[0.6], [0.4]])
    out = composite([r1, r2], w)
    expected = 0.6 * r1 - 0.4 * r2  # covered weight is 1
    assert out == pytest.approx(expected)


def test_covered_weight_is_renormalised():
    r1 = np.array([[0.3], [0.3]])
    r2 = np.array([[0.2], [NAN]])
    w = _w(["A", "B"], [1, 1], [[0.6], [0.4]])
    out = composite([r1, r2], w)
    assert out[0, 0] == pytest.approx(0.6 * 0.3 + 0.4 * 0.2)
    assert out[1, 0] == pytest.approx(0.3)  # only A covers it: 0.6 * 0.3 / 0.6


def test_covered_weight_of_exactly_half_is_enough_and_below_half_is_nan():
    r1 = np.array([[0.3], [NAN]])
    r2 = np.array([[NAN], [0.2]])
    out = composite([r1, r2], _w(["A", "B"], [1, 1], [[0.5], [0.5]]))
    assert out[0, 0] == pytest.approx(0.3) and out[1, 0] == pytest.approx(0.2)


def test_a_name_with_values_for_under_half_the_weight_has_no_score():
    w = _w(["A", "B"], [1, 1], [[0.6], [0.4]])
    # name 0 has only B (0.4 < 0.5): no score. name 1 has only A (0.6): scored.
    out = composite([np.array([[NAN], [0.3]]), np.array([[0.1], [NAN]])], w)
    assert math.isnan(out[0, 0])
    assert out[1, 0] == pytest.approx(0.3)
    # a name with no value in any factor has no score either
    none = composite([np.array([[NAN]]), np.array([[NAN]])], w)
    assert math.isnan(none[0, 0])


def test_all_weights_zero_gives_no_score_that_date():
    r = np.array([[0.2, 0.2], [-0.2, -0.2]])
    w = _w(["A"], [1], [[1.0, 0.0]])
    out = composite([r], w)
    assert np.isfinite(out[:, 0]).all()
    assert np.isnan(out[:, 1]).all()


def test_composite_with_no_members_scores_nothing():
    out = composite([], Weights((), np.zeros(0), np.zeros((0, 3)), np.zeros((0, 3))))
    assert out.size == 0 or np.isnan(out).all()


# --- scores (end to end) ---------------------------------------------------------------------------
H, W_SUIT = 5, 60


def _setup(n_dates=360, seed=4, picks=(("FNET", 1),)):
    from horsemoon_analytics.factor_select import series_all

    panel = pf_synth.make_panel(n_symbols=60, n_dates=n_dates, seed=seed)
    factors = {"FNET": parse("$fnet"), "NOISE": parse("$volume")}
    sel = _sel([_pick(n, d) for n, d in picks], horizon=H)
    return panel, factors, sel, series_all(panel, factors)


def test_composite_score_at_t_is_unchanged_when_prices_after_t_change():
    from horsemoon_analytics.factor_select import series_all

    t0 = 250
    panel, factors, sel, series = _setup(picks=(("FNET", 1), ("NOISE", 1)))
    changed = pf_synth.with_changes_after(panel, t0, np.random.default_rng(10))
    a, wa = scores(panel, sel, series, factors, (W_SUIT,))[W_SUIT]
    b, wb = scores(changed, sel, series_all(changed, factors), factors, (W_SUIT,))[W_SUIT]
    _eq(a[:, : t0 + 1], b[:, : t0 + 1])
    _eq(wa.weight[:, : t0 + 1], wb.weight[:, : t0 + 1])
    _eq(wa.suit[:, : t0 + 1], wb.suit[:, : t0 + 1])
    assert np.isfinite(a[:, t0]).any()  # non-vacuous
    assert np.any(np.isfinite(b[:, t0 + 1 :]) != np.isfinite(a[:, t0 + 1 :])) or np.any(
        np.nan_to_num(a[:, t0 + 1 :]) != np.nan_to_num(b[:, t0 + 1 :])
    )


def test_scores_returns_one_entry_per_window_with_its_weights():
    panel, factors, sel, series = _setup()
    out = scores(panel, sel, series, factors, (W_SUIT, 10))
    assert set(out) == {W_SUIT, 10}
    score, wt = out[10]
    assert score.shape == panel.universe.shape
    assert wt.names == ("FNET",)
    # the 10-session window is realised earlier than the 60-session window
    first = {k: int(np.argmax(np.isfinite(v[0]).any(axis=0))) for k, v in out.items()}
    assert first[10] < first[W_SUIT]


def test_a_single_plus_1_factor_scores_in_rank_order_through_scores():
    panel, factors, sel, series = _setup()
    score, wt = scores(panel, sel, series, factors, (W_SUIT,))[W_SUIT]
    r = centred_rank(panel.field("fnet"), panel.universe)
    live = np.flatnonzero(wt.weight[0] > 0)
    assert live.size > 50  # the planted signal keeps the factor live most of the time
    for t in live[::25]:
        np.testing.assert_allclose(score[:, t], r[:, t], equal_nan=True)


def test_names_outside_the_universe_are_not_scored():
    panel, factors, sel, series = _setup()
    score, wt = scores(panel, sel, series, factors, (W_SUIT,))[W_SUIT]
    live = wt.weight[0] > 0
    assert (~panel.universe[:, live]).any()
    assert np.isnan(score[:, live][~panel.universe[:, live]]).all()
    assert np.isfinite(score[:, live][panel.universe[:, live]]).all()


def test_an_empty_selection_scores_nothing():
    panel, factors, _, series = _setup()
    score, wt = scores(panel, _sel([]), series, factors, (W_SUIT,))[W_SUIT]
    assert score.shape == panel.universe.shape
    assert np.isnan(score).all()
    assert wt.names == ()


def test_scores_with_every_weight_zero_is_nan_on_those_dates():
    """A direction -1 pick on a factor with a positive history is suspended whenever suitability > 0."""
    panel, factors, sel, series = _setup(picks=(("FNET", -1),))
    score, wt = scores(panel, sel, series, factors, (W_SUIT,))[W_SUIT]
    suspended = wt.weight.sum(axis=0) == 0
    assert suspended.sum() > 100
    assert np.isnan(score[:, suspended]).all()
    assert np.all(wt.suit[0][suspended & np.isfinite(wt.suit[0])] > -PARAMS.suit_theta)


def test_scores_with_a_single_member_are_nan_before_the_window_is_realised():
    panel, factors, sel, series = _setup()
    score, _ = scores(panel, sel, series, factors, (W_SUIT,))[W_SUIT]
    # nothing realised (or under half the window) in the first ceil(W/2) + h sessions
    cut = math.ceil(PARAMS.suit_min_frac * W_SUIT) + H
    assert np.isnan(score[:, :cut]).all()
