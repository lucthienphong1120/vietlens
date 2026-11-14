"""Factor validation: forward returns, per-date IC / RankIC, summary metrics and the accept rule
(docs/10 §15, AlphaCrafter Algorithm 1)."""

import dataclasses
import datetime as dt

import numpy as np
import pytest

from horsemoon_analytics import factor_eval, panel
from horsemoon_analytics.factor_eval import (
    HORIZONS,
    MIN_CROSS_SECTION,
    THRESHOLDS,
    Daily,
    Metrics,
    Thresholds,
    daily_ic,
    decide,
    forward_returns,
    half_years,
    validate,
)

NAN = np.nan


# --- helpers ------------------------------------------------------------------------------------
def _dates(t):
    return np.busday_offset("2020-01-01", np.arange(t)).astype("datetime64[D]")


def _panel(close, volume=None, universe=None):
    """A Panel with only close/volume filled (other fields NaN); all names in the universe by default."""
    close = np.asarray(close, dtype=float)
    s, t = close.shape
    volume = np.full((s, t), 1e6) if volume is None else np.asarray(volume, dtype=float)
    fields = {k: np.full((s, t), NAN) for k in panel.FIELDS}
    fields["close"], fields["volume"] = close, volume
    return panel.Panel(
        symbols=tuple(f"S{i:03d}" for i in range(s)),
        dates=_dates(t),
        fields=fields,
        universe=np.ones((s, t), dtype=bool) if universe is None else universe,
        bench=np.full(t, NAN),
    )


def _market(s=200, t=300, seed=5, universe=None):
    rng = np.random.default_rng(seed)
    close = 10_000 * np.cumprod(1 + rng.normal(0, 0.02, (s, t)), axis=1)
    return _panel(close, universe=universe)


def _day(p, i):
    return p.dates[i].astype(object)  # datetime.date


def _planted(p, h=5, noise=1.0, seed=11):
    """label + noise (noise in units of the label's own spread), filled where the label is NaN."""
    lab = forward_returns(p, h)
    rng = np.random.default_rng(seed)
    z = rng.normal(0, noise * np.nanstd(lab), lab.shape)
    return np.where(np.isnan(lab), z, lab + z)


def _avg_rank(x):
    out = np.empty(len(x))
    for v in np.unique(x):
        pos = np.flatnonzero(x == v)
        out[pos] = np.sum(x < v) + (pos.size + 1) / 2
    return out


GOOD = Metrics(
    horizon=5,
    start=dt.date(2021, 1, 4),
    end=dt.date(2021, 12, 31),
    ic=0.05,
    rank_ic=0.05,
    icir=0.5,
    rank_icir=0.5,
    hit=0.65,
    coverage=0.95,
    turnover=0.3,
    n_days=200,
    direction=1,
)


# --- constants ----------------------------------------------------------------------------------
def test_horizons_and_minimum_cross_section():
    assert HORIZONS == (5, 10, 20)
    assert MIN_CROSS_SECTION == 30


# --- forward returns ----------------------------------------------------------------------------
def test_forward_return_is_measured_from_the_t_plus_1_close():
    close = [[10.0, 11.0, 13.0, 12.0, 15.0, 14.0, 18.0, 17.0], [5.0, 5.5, 5.0, 6.0, 7.0, 6.0, 8.0, 9.0]]
    got = forward_returns(_panel(close), 2)
    c = np.array(close)
    want = np.full_like(c, NAN)
    for t in range(0, 8 - 3):  # needs t + 3 <= 7
        want[:, t] = c[:, t + 3] / c[:, t + 1] - 1
    assert got.shape == c.shape
    np.testing.assert_allclose(got, want, rtol=1e-12)
    assert got[0, 0] == pytest.approx(12.0 / 11.0 - 1)  # not close[0], not close[t+h]/close[t]


def test_forward_return_ignores_the_close_at_t():
    close = np.array([[10.0, 11.0, 13.0, 12.0, 15.0, 14.0]])
    base = forward_returns(_panel(close), 1)
    moved = close.copy()
    moved[0, 2] *= 3
    after = forward_returns(_panel(moved), 1)
    assert after[0, 2] == base[0, 2]  # label[2] starts at close[3]
    assert after[0, 1] != base[0, 1]  # label[1] starts at close[2]
    assert after[0, 0] != base[0, 0]  # label[0] ends at close[2]


def test_forward_return_is_nan_past_the_end_of_the_panel():
    close = np.arange(1.0, 13.0).reshape(1, 12) * 100
    for h in (1, 5, 10):
        got = forward_returns(_panel(close), h)[0]
        assert np.isfinite(got[: 12 - 1 - h]).all()
        assert np.isnan(got[12 - 1 - h :]).all()  # t + 1 + h must be inside the panel


def test_forward_return_is_nan_when_t_plus_1_has_no_bar_or_zero_volume():
    close = np.full((3, 8), 100.0) * np.arange(1, 9)
    volume = np.full((3, 8), 1e6)
    close[0, 3], volume[0, 3] = NAN, NAN  # row 0: no bar at 3
    volume[1, 3] = 0.0  # row 1: bar with v = 0 at 3 (close still printed)
    got = forward_returns(_panel(close, volume), 2)
    assert np.isnan(got[0, 2]) and np.isnan(got[1, 2])  # t + 1 = 3 is not tradable
    assert np.isfinite(got[2, 2])
    assert np.isnan(got[0, 0])  # t + 1 + h = 3 has no bar
    assert np.isfinite(got[0, 1]) and np.isfinite(got[1, 1]) and np.isfinite(got[2, 1])
    assert np.isfinite(got[0, 4]) and np.isfinite(got[1, 4])  # other dates unaffected


def test_forward_return_never_gives_inf_or_error_for_zero_volume_everywhere():
    close = np.full((2, 6), 100.0)
    got = forward_returns(_panel(close, np.zeros((2, 6))), 2)
    assert np.isnan(got).all()


# --- daily IC / RankIC --------------------------------------------------------------------------
def test_daily_ic_perfect_and_inverse_and_monotone_transform():
    rng = np.random.default_rng(1)
    lab = rng.normal(0, 0.05, (60, 5))
    uni = np.ones_like(lab, dtype=bool)
    d = daily_ic(lab, lab, uni)
    assert isinstance(d, Daily)
    np.testing.assert_allclose(d.ic, 1.0)
    np.testing.assert_allclose(d.rank_ic, 1.0)
    np.testing.assert_array_equal(d.n, 60)
    inv = daily_ic(-lab, lab, uni)
    np.testing.assert_allclose(inv.ic, -1.0)
    np.testing.assert_allclose(inv.rank_ic, -1.0)
    mono = daily_ic(np.exp(40 * lab), lab, uni)  # same order, very non-linear
    np.testing.assert_allclose(mono.rank_ic, 1.0)
    assert (mono.ic < 0.99).all()


def test_daily_rank_ic_equals_brute_force_spearman_with_average_ties_and_pairwise_nan_drop():
    rng = np.random.default_rng(2)
    s, t = 90, 14
    f = rng.integers(0, 8, (s, t)).astype(float)  # heavy ties
    r = rng.integers(0, 12, (s, t)).astype(float) + rng.normal(0, 0.2, (s, t)).round(0)
    f[rng.random((s, t)) < 0.1] = NAN
    r[rng.random((s, t)) < 0.1] = NAN
    uni = rng.random((s, t)) < 0.9
    got = daily_ic(f, r, uni)
    for j in range(t):
        m = uni[:, j] & np.isfinite(f[:, j]) & np.isfinite(r[:, j])
        assert m.sum() >= MIN_CROSS_SECTION
        assert got.n[j] == m.sum()
        a, b = f[m, j], r[m, j]
        want_ic = np.corrcoef(a, b)[0, 1]
        want_ric = np.corrcoef(_avg_rank(a), _avg_rank(b))[0, 1]
        assert got.ic[j] == pytest.approx(want_ic, abs=1e-12)
        assert got.rank_ic[j] == pytest.approx(want_ric, abs=1e-12)


def test_daily_ic_ignores_cells_outside_the_universe():
    rng = np.random.default_rng(3)
    s, t = 80, 6
    f, r = rng.normal(size=(s, t)), rng.normal(size=(s, t))
    uni = np.zeros((s, t), dtype=bool)
    uni[:50] = True
    clean = daily_ic(f, r, uni)
    f2, r2 = f.copy(), r.copy()
    f2[50:], r2[50:] = rng.normal(0, 1e6, (30, t)), r2[50:] + 1e3  # wild values outside
    dirty = daily_ic(f2, r2, uni)
    np.testing.assert_allclose(dirty.ic, clean.ic, atol=1e-12)
    np.testing.assert_allclose(dirty.rank_ic, clean.rank_ic, atol=1e-12)
    np.testing.assert_array_equal(clean.n, 50)


def test_a_date_with_fewer_than_30_names_has_nan_ic():
    rng = np.random.default_rng(4)
    f, r = rng.normal(size=(40, 3)), rng.normal(size=(40, 3))
    uni = np.zeros((40, 3), dtype=bool)
    uni[:30, 0] = True  # exactly 30: counted
    uni[:29, 1] = True  # 29: not enough
    uni[:, 2] = True
    got = daily_ic(f, r, uni)
    assert np.isfinite(got.ic[0]) and np.isfinite(got.rank_ic[0]) and got.n[0] == 30
    assert np.isnan(got.ic[1]) and np.isnan(got.rank_ic[1])
    assert np.isfinite(got.ic[2]) and got.n[2] == 40


def test_the_pairwise_drop_can_push_a_date_under_30():
    rng = np.random.default_rng(6)
    f, r = rng.normal(size=(50, 2)), rng.normal(size=(50, 2))
    f[:21, 1] = NAN  # leaves 29 names with both finite
    got = daily_ic(f, r, np.ones((50, 2), dtype=bool))
    assert np.isfinite(got.ic[0])
    assert np.isnan(got.ic[1]) and np.isnan(got.rank_ic[1])


def test_daily_ic_is_nan_not_an_error_when_the_factor_is_constant_on_a_date():
    rng = np.random.default_rng(7)
    f, r = rng.normal(size=(40, 2)), rng.normal(size=(40, 2))
    f[:, 0] = 3.0
    got = daily_ic(f, r, np.ones((40, 2), dtype=bool))
    assert np.isnan(got.ic[0]) and np.isnan(got.rank_ic[0])
    assert np.isfinite(got.ic[1])


# --- validate: the planted factor ---------------------------------------------------------------
def test_a_planted_factor_is_accepted_and_a_random_factor_is_rejected():
    p = _market()
    start, end = _day(p, 0), _day(p, -1)
    m, daily = validate(_planted(p), p, 5, start, end)
    assert isinstance(m, Metrics) and isinstance(daily, Daily)
    assert m.horizon == 5
    assert m.ic > 0.3 and m.rank_ic > 0.3
    assert m.icir > 1 and m.rank_icir > 1
    assert m.hit > 0.95
    assert m.coverage == pytest.approx(1.0)
    assert m.direction == 1
    assert decide(m) is True

    rng = np.random.default_rng(12)
    noise = rng.normal(size=p.field("close").shape)
    mr, _ = validate(noise, p, 5, start, end)
    assert abs(mr.ic) < 0.025 and abs(mr.rank_ic) < 0.025
    assert decide(mr) is False


def test_the_negated_planted_factor_is_accepted_with_direction_minus_one():
    p = _market()
    m, _ = validate(-_planted(p), p, 5, _day(p, 0), _day(p, -1))
    assert m.ic < -0.3 and m.rank_ic < -0.3
    assert m.hit < 0.05  # share of dates with RankIC > 0
    assert m.direction == -1
    assert decide(m) is True


def test_validate_metrics_follow_the_per_date_series():
    p = _market(s=120, t=200)
    m, daily = validate(_planted(p, noise=6.0), p, 5, _day(p, 0), _day(p, -1))
    ok = np.isfinite(daily.ic) & np.isfinite(daily.rank_ic)
    assert m.n_days == ok.sum() > 150
    assert m.ic == pytest.approx(np.mean(daily.ic[ok]))
    assert m.rank_ic == pytest.approx(np.mean(daily.rank_ic[ok]))
    assert m.icir == pytest.approx(np.mean(daily.ic[ok]) / np.std(daily.ic[ok], ddof=1))
    assert m.rank_icir == pytest.approx(np.mean(daily.rank_ic[ok]) / np.std(daily.rank_ic[ok], ddof=1))
    assert m.hit == pytest.approx(np.mean(daily.rank_ic[ok] > 0))
    assert 0.03 < m.rank_ic < 0.5  # a weak but real signal, so the numbers above are not 0 or 1


def test_validate_horizon_changes_the_label():
    p = _market(s=120, t=200)
    values = _planted(p, h=5)
    m5, _ = validate(values, p, 5, _day(p, 0), _day(p, -1))
    m20, _ = validate(values, p, 20, _day(p, 0), _day(p, -1))
    assert m5.horizon == 5 and m20.horizon == 20
    assert m5.rank_ic > 1.3 * m20.rank_ic  # planted on the 5-day label: it fades at 20


def test_ic_and_rank_ic_of_opposite_signs_reject():
    p = _market()
    lab = forward_returns(p, 5)
    # RankIC about -1, but one huge outlier on the best-return name each day makes Pearson positive
    values = np.where(np.isfinite(lab), -lab, 0.0)
    for j in range(lab.shape[1]):
        if np.isfinite(lab[:, j]).any():
            values[np.nanargmax(lab[:, j]), j] = 1000.0
    m, _ = validate(values, p, 5, _day(p, 0), _day(p, -1))
    assert m.ic > 0 > m.rank_ic
    assert m.direction == 0
    assert decide(m) is False


# --- validate: turnover, coverage, NaN, window --------------------------------------------------
def test_turnover_of_an_unchanged_ranking_is_zero():
    p = _market(s=200, t=60)
    base = np.random.default_rng(8).normal(size=(200, 1))
    values = base * (1 + 0.01 * np.arange(60))  # same order every day
    m, _ = validate(values, p, 5, _day(p, 0), _day(p, -1))
    assert m.turnover == pytest.approx(0.0, abs=1e-12)


def test_turnover_of_a_fully_reversed_ranking_is_mean_abs_two_q_minus_one():
    n, t = 200, 40
    p = _market(s=n, t=t)
    base = np.random.default_rng(9).normal(size=(n, 1))
    sign = np.where(np.arange(t) % 2 == 0, 1.0, -1.0)
    m, _ = validate(base * sign, p, 5, _day(p, 0), _day(p, -1))
    r = np.arange(1, n + 1)
    want = np.mean(np.abs(2 * r - n - 1)) / n  # fractional ranks q = r / n
    assert want == pytest.approx(0.5, abs=0.01)
    assert m.turnover == pytest.approx(want, abs=1e-9)


def test_turnover_of_an_independent_daily_ranking_is_about_one_third():
    p = _market(s=200, t=80)
    values = np.random.default_rng(10).normal(size=(200, 80))
    m, _ = validate(values, p, 5, _day(p, 0), _day(p, -1))
    assert 0.31 < m.turnover < 0.355


def test_coverage_counts_only_universe_cells():
    s, t = 200, 60
    uni = np.zeros((s, t), dtype=bool)
    uni[:100] = True
    p = _market(s=s, t=t, universe=uni)
    values = np.random.default_rng(13).normal(size=(s, t))
    values[:25] = NAN  # 25 of the 100 universe names have no value
    values[150:] = NAN  # NaN outside the universe must not lower coverage
    m, _ = validate(values, p, 5, _day(p, 0), _day(p, -1))
    assert m.coverage == pytest.approx(0.75)
    values[:25] = np.random.default_rng(14).normal(size=(25, t))
    full, _ = validate(values, p, 5, _day(p, 0), _day(p, -1))
    assert full.coverage == pytest.approx(1.0)


def test_a_factor_with_no_values_has_nan_metrics_and_is_rejected():
    p = _market(s=100, t=60)
    m, daily = validate(np.full((100, 60), NAN), p, 5, _day(p, 0), _day(p, -1))
    assert np.isnan(m.ic) and np.isnan(m.rank_ic)
    assert m.coverage == 0
    assert m.n_days == 0
    assert m.direction == 0
    assert np.isnan(daily.ic).all()
    assert decide(m) is False


def test_the_window_limits_the_dates_used():
    p = _market(s=200, t=300)
    lab = forward_returns(p, 5)
    rng = np.random.default_rng(15)
    values = rng.normal(0, np.nanstd(lab), lab.shape)
    signal = np.nan_to_num(lab) + values
    values[:, :150] = signal[:, :150]  # signal only in the first half
    first, d1 = validate(values, p, 5, _day(p, 20), _day(p, 119))
    second, _ = validate(values, p, 5, _day(p, 170), _day(p, 269))
    assert first.n_days == 100 and second.n_days == 100
    assert decide(first) is True
    assert decide(second) is False
    inside = (d1.dates >= p.dates[20]) & (d1.dates <= p.dates[119])
    assert inside.all() and len(d1.dates) == 100


def test_validate_labels_near_the_window_end_use_closes_after_it():
    p = _market(s=120, t=100)
    values = _planted(p, noise=0.5)
    m, daily = validate(values, p, 5, _day(p, 0), _day(p, 49))
    assert m.n_days == 50  # label at date 49 comes from closes 50 and 55, which exist
    assert np.isfinite(daily.ic).all()


# --- decide -------------------------------------------------------------------------------------
def test_default_thresholds_are_the_calibrated_set_b_and_the_paper_set_is_kept():
    th = Thresholds()
    assert th == THRESHOLDS
    assert (th.ic, th.rank_ic, th.icir, th.rank_icir) == (0.0, 0.02, 0.0, 0.15)
    assert (th.hit_margin, th.coverage, th.turnover) == (0.05, 0.9, 0.4)
    paper = factor_eval.PAPER_THRESHOLDS
    assert paper == Thresholds(0.025, 0.025, 0.25, 0.25, 0.1, 0.9, 0.4)
    assert paper != THRESHOLDS
    with pytest.raises(dataclasses.FrozenInstanceError):
        th.ic = 0.0  # type: ignore[misc]
    with pytest.raises(dataclasses.FrozenInstanceError):
        paper.ic = 0.0  # type: ignore[misc]
    with pytest.raises(dataclasses.FrozenInstanceError):
        GOOD.ic = 0.0  # type: ignore[misc]
    assert factor_eval.THRESHOLDS is THRESHOLDS


def test_a_factor_with_rank_icir_0_2_and_hit_0_56_passes_set_b_and_fails_the_paper_set():
    m = dataclasses.replace(GOOD, rank_icir=0.2, hit=0.56)
    assert decide(m) is True
    assert decide(m, factor_eval.PAPER_THRESHOLDS) is False


def test_ic_and_icir_gates_are_0_but_a_negative_ic_still_rejects_a_positive_rank_ic():
    tiny = dataclasses.replace(GOOD, ic=0.001, icir=0.01)  # far under the paper's 0.025 / 0.25
    assert decide(tiny) is True
    assert decide(tiny, factor_eval.PAPER_THRESHOLDS) is False
    p = _market()
    lab = forward_returns(p, 5)
    values = np.where(np.isfinite(lab), lab, 0.0)  # RankIC about +1 ...
    for j in range(lab.shape[1]):
        if np.isfinite(lab[:, j]).any():
            values[np.nanargmin(lab[:, j]), j] = 1000.0  # ... but an outlier on the worst name flips Pearson
    m, _ = validate(values, p, 5, _day(p, 0), _day(p, -1))
    assert m.rank_ic > 0.3 and m.rank_icir > 0.15 and m.ic < 0
    assert m.direction == 0
    assert decide(m) is False


@pytest.mark.parametrize(
    "change",
    [
        {"rank_ic": 0.015},
        {"rank_icir": 0.1},
        {"hit": 0.53},  # |hit - 0.5| must exceed 0.05
        {"hit": 0.47},
        {"coverage": 0.85},
        {"turnover": 0.45},
        {"direction": 0},
    ],
)
def test_set_b_rejects_when_a_rank_gate_coverage_or_turnover_fails(change):
    assert decide(dataclasses.replace(GOOD, **change)) is False


def test_describe_names_the_set():
    assert factor_eval.describe(THRESHOLDS) == (
        "calibrated set B (|RankIC|>0.02, |RankICIR|>0.15, |hit-0.5|>0.05, coverage>=0.9, turnover<=0.4;"
        " IC/ICIR sign only)"
    )
    paper = factor_eval.describe(factor_eval.PAPER_THRESHOLDS)
    assert paper.startswith("paper") and "0.025" in paper
    custom = factor_eval.describe(Thresholds(ic=0.1))
    assert custom.startswith("custom")
    assert factor_eval.describe(Thresholds()).startswith("calibrated")


def test_decide_accepts_a_good_positive_and_a_good_negative_factor():
    assert decide(GOOD) is True
    neg = dataclasses.replace(GOOD, ic=-0.05, rank_ic=-0.04, icir=-0.4, rank_icir=-0.3, hit=0.3, direction=-1)
    assert decide(neg) is True


@pytest.mark.parametrize(
    "change",
    [
        {"ic": 0.02},
        {"rank_ic": 0.02},
        {"icir": 0.2},
        {"rank_icir": 0.2},
        {"hit": 0.55},  # |hit - 0.5| must exceed 0.1
        {"hit": 0.45},
        {"coverage": 0.85},
        {"turnover": 0.45},
        {"direction": 0},
    ],
)
def test_decide_rejects_when_any_single_criterion_fails(change):
    assert decide(dataclasses.replace(GOOD, **change), factor_eval.PAPER_THRESHOLDS) is False  # paper set


@pytest.mark.parametrize("field", ["ic", "rank_ic", "icir", "rank_icir", "hit", "coverage", "turnover"])
def test_a_nan_metric_rejects(field):
    assert decide(dataclasses.replace(GOOD, **{field: NAN})) is False


def test_decide_compares_absolute_values_for_a_negative_factor():
    neg = dataclasses.replace(GOOD, ic=-0.02, rank_ic=-0.05, icir=-0.5, rank_icir=-0.5, hit=0.3, direction=-1)
    paper = factor_eval.PAPER_THRESHOLDS
    assert decide(neg, paper) is False  # |ic| = 0.02 < 0.025
    weak_hit = dataclasses.replace(
        GOOD, ic=-0.05, rank_ic=-0.05, icir=-0.5, rank_icir=-0.5, hit=0.45, direction=-1
    )
    assert decide(weak_hit, paper) is False


def test_decide_takes_custom_thresholds():
    assert decide(GOOD, Thresholds(ic=0.1)) is False
    assert decide(GOOD, Thresholds(turnover=0.2)) is False
    assert decide(GOOD, Thresholds(ic=0.01, rank_ic=0.01, icir=0.1, rank_icir=0.1)) is True


# --- half years ---------------------------------------------------------------------------------
def test_half_years_splits_at_1_jan_and_1_jul():
    dates = np.array(
        ["2021-06-29", "2021-06-30", "2021-07-01", "2021-12-31", "2022-01-01", "2022-01-04"],
        dtype="datetime64[D]",
    )
    ic = np.array([0.1, 0.3, 0.5, 0.7, 0.2, 0.4])
    daily = Daily(dates=dates, ic=ic, rank_ic=ic * 2, n=np.full(6, 100))
    got = half_years(daily)
    assert [g[0] for g in got] == ["2021H1", "2021H2", "2022H1"]
    (_, ic1, ric1, n1), (_, ic2, ric2, n2), (_, ic3, ric3, n3) = got
    assert (ic1, ric1, n1) == (pytest.approx(0.2), pytest.approx(0.4), 2)
    assert (ic2, ric2, n2) == (pytest.approx(0.6), pytest.approx(1.2), 2)
    assert (ic3, ric3, n3) == (pytest.approx(0.3), pytest.approx(0.6), 2)


def test_half_years_of_nothing_is_empty():
    empty = Daily(
        dates=np.array([], dtype="datetime64[D]"), ic=np.array([]), rank_ic=np.array([]), n=np.array([])
    )
    assert half_years(empty) == []
