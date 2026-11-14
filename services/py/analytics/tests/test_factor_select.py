"""Factor series, window metrics, point-in-time selection and de-duplication (T6, T7, T8).

DB-free: panels come from the shared synthetic helper `pf_synth` (a persistent planted signal in `$fnet`,
noise in the other fundamentals, `$roe` constant across names on each date). Custom factors are handed to
`factor_series` as value grids, so every edge case is built from arrays, not from the DSL.

Names: tests of T7 carry "select" and tests of T8 carry "dedup" in their name, so the plan's `-k` filters
pick them out; T6 tests carry neither word.
"""

import dataclasses
import datetime as dt

import numpy as np
import pf_synth
import pytest
from numpy.testing import assert_allclose

from horsemoon_analytics import factor_eval, factor_select, pf_params
from horsemoon_analytics.factor_dsl import parse
from horsemoon_analytics.factor_eval import HORIZONS, daily_ic, forward_returns
from horsemoon_analytics.factor_ops import cs_rank, evaluate

FactorSeries, Pick, Selection = factor_select.FactorSeries, factor_select.Pick, factor_select.Selection
dedup, factor_series, select = factor_select.dedup, factor_select.factor_series, factor_select.select
series_all, window_metrics = factor_select.series_all, factor_select.window_metrics
PARAMS = pf_params.PARAMS

N_SYM, N_DATES = 80, 500
TE = 399  # train_end position used by most tests (train window = positions 0..399)
NODES = {
    "UP": parse("$fnet"),
    "DOWN": parse("-$fnet"),
    "NOISE": parse("$pe"),
    "ROE": parse("$roe"),
    "REV": parse("-delta($close, 5) / $close"),
}


# --- fixtures and builders -----------------------------------------------------------------------
@pytest.fixture(scope="module")
def panel():
    return pf_synth.make_panel(N_SYM, N_DATES, seed=0)


@pytest.fixture(scope="module")
def series(panel):
    return series_all(panel, NODES)


def _day(panel, i) -> dt.date:
    return panel.dates[i].astype("datetime64[D]").item()


def _ser(panel, name, values) -> FactorSeries:
    return factor_series(name, values, panel)


def _only(fs: FactorSeries) -> dict:
    return {fs.name: fs}


def _sel(panel, series, h=5, te=TE, ts=0, **kw) -> Selection:
    return select(series, panel.dates, _day(panel, ts), _day(panel, te), h, **kw)


def _keep(values, a, b):
    """`values` on positions a..b inclusive, NaN elsewhere."""
    out = np.full_like(values, np.nan)
    out[:, a : b + 1] = values[:, a : b + 1]
    return out


def _mix(panel, k, seed):
    """fnet + k * fresh noise: a weaker, partly correlated copy of the planted signal."""
    z = panel.fields["fnet"]
    return z + k * np.random.default_rng(seed).standard_normal(z.shape)


def _pick(panel, fs, h=5, lo=0, hi=TE - 6, direction=1) -> Pick:
    m = window_metrics(fs, panel.dates, h, lo, hi)
    return Pick(fs.name, direction, m.rank_icir, m)


def _arrays(fs: FactorSeries):
    for f in dataclasses.fields(fs):
        v = getattr(fs, f.name)
        for x in v.values() if isinstance(v, dict) else [v]:
            if isinstance(x, np.ndarray):
                yield f.name, x


# =================================================================================================
# T6 -- factor_eval helpers, FactorSeries, series_all, window_metrics
# =================================================================================================
def test_coverage_daily_is_the_share_of_universe_names_with_a_value_nan_when_universe_empty():
    values = np.array([[1.0, np.nan, 1.0, 1.0], [2.0, 2.0, np.nan, 2.0], [3.0, np.nan, np.nan, 3.0]])
    universe = np.array([[1, 1, 1, 0], [1, 1, 1, 0], [1, 1, 1, 0]], dtype=bool)  # column 3 has no universe
    out = factor_eval.coverage_daily(values, universe)
    assert out.shape == (4,)
    assert_allclose(out[:3], [1.0, 1 / 3, 1 / 3])
    assert np.isnan(out[3])


def test_turnover_steps_is_the_rank_step_between_consecutive_sessions_nan_without_a_pair():
    # q = rank / n: column 0 = .25 .5 .75 1, column 1 = reversed, column 2 = column 1, column 3 all NaN
    values = np.array([[1.0, 4, 4, np.nan], [2.0, 3, 3, np.nan], [3.0, 2, 2, np.nan], [4.0, 1, 1, np.nan]])
    universe = np.ones(values.shape, dtype=bool)
    out = factor_eval.turnover_steps(values, universe)
    assert out.shape == (4,)
    assert np.isnan(out[0])  # no previous session
    assert_allclose(out[1], 0.5)  # (.75 + .25 + .25 + .75) / 4
    assert_allclose(out[2], 0.0)
    assert np.isnan(out[3])  # no name valid on both sessions


@pytest.mark.parametrize("horizon", HORIZONS)
def test_factor_series_holds_the_daily_ic_of_every_horizon(panel, horizon):
    values = panel.fields["fnet"]
    fs = _ser(panel, "UP", values)
    ref = daily_ic(values, forward_returns(panel, horizon), panel.universe)
    assert fs.name == "UP"
    assert set(fs.ic) == set(fs.rank_ic) == set(fs.n) == set(HORIZONS)
    assert_allclose(fs.ic[horizon], ref.ic, rtol=1e-12, equal_nan=True)
    assert_allclose(fs.rank_ic[horizon], ref.rank_ic, rtol=1e-12, equal_nan=True)
    assert np.array_equal(fs.n[horizon], ref.n)
    assert fs.ic[horizon].shape == (N_DATES,)


def test_factor_series_coverage_and_turnover_steps_come_from_the_factor_eval_helpers(panel):
    values = _keep(panel.fields["fnet"], 50, 450)
    fs = _ser(panel, "GAP", values)
    assert_allclose(fs.coverage, factor_eval.coverage_daily(values, panel.universe), equal_nan=True)
    assert_allclose(fs.turn_step, factor_eval.turnover_steps(values, panel.universe), equal_nan=True)
    assert fs.coverage.shape == fs.turn_step.shape == (N_DATES,)


def test_sample_ranks_are_cs_rank_at_every_20th_position(panel):
    values = panel.fields["pe"]
    fs = _ser(panel, "NOISE", values)
    assert np.array_equal(fs.sample_pos, np.arange(0, N_DATES, 20))
    assert fs.sample_ranks.dtype == np.float32
    assert fs.sample_ranks.shape == (N_SYM, len(fs.sample_pos))
    ref = cs_rank(values, panel.universe)[:, fs.sample_pos]
    assert_allclose(fs.sample_ranks, ref, atol=1e-6, equal_nan=True)


def test_series_all_keeps_one_factor_series_per_factor_and_no_value_grid(panel):
    got = series_all(panel, NODES)
    assert list(got) == list(NODES)
    for name, fs in got.items():
        assert isinstance(fs, FactorSeries) and fs.name == name
        for field, arr in _arrays(fs):  # nothing as large as the (S, T) grid is kept
            assert arr.size < N_SYM * N_DATES, field
    ref = _ser(panel, "UP", evaluate(NODES["UP"], panel))
    assert_allclose(got["UP"].rank_ic[5], ref.rank_ic[5], rtol=1e-12, equal_nan=True)
    assert np.array_equal(got["UP"].sample_pos, ref.sample_pos)


def test_series_all_logs_progress_and_runs_without_a_logger(panel):
    nodes = {f"F{i:02d}": parse("$fnet") for i in range(21)}
    lines = []
    got = series_all(panel, nodes, log=lines.append)
    assert len(got) == 21
    assert lines  # a progress line at least every 20 factors
    assert series_all(panel, {"A": parse("$fnet")}).keys() == {"A"}


def _grids(panel):
    z = panel.fields["fnet"]
    gappy = z.copy()
    gappy[np.random.default_rng(3).random(z.shape) < 0.25] = np.nan
    gappy[:, 120:140] = np.nan
    return {"UP": z, "NOISE": panel.fields["pe"], "GAPPY": gappy}


@pytest.mark.parametrize("horizon", HORIZONS)
@pytest.mark.parametrize("lo,hi", [(0, 499), (50, 349), (200, 230), (300, 480)])
def test_window_metrics_equals_validate_on_the_same_window(panel, horizon, lo, hi):
    for name, values in _grids(panel).items():
        fs = _ser(panel, name, values)
        got = window_metrics(fs, panel.dates, horizon, lo, hi)
        want, _ = factor_eval.validate(values, panel, horizon, _day(panel, lo), _day(panel, hi))
        assert got.horizon == want.horizon == horizon, name
        assert got.n_days == want.n_days, name
        assert got.direction == want.direction, name
        assert np.datetime64(got.start, "D") == panel.dates[lo], name
        assert np.datetime64(got.end, "D") == panel.dates[hi], name
        for field in ("ic", "rank_ic", "icir", "rank_icir", "hit", "coverage", "turnover"):
            assert_allclose(getattr(got, field), getattr(want, field), rtol=1e-12, atol=1e-15,
                            equal_nan=True, err_msg=f"{name} {field}")  # fmt: skip


def test_window_metrics_of_a_constant_factor_has_no_days_and_no_direction(panel):
    fs = _ser(panel, "ROE", panel.fields["roe"])
    m = window_metrics(fs, panel.dates, 5, 0, 393)
    assert m.n_days == 0 and m.direction == 0
    assert np.isnan(m.rank_icir)


# =================================================================================================
# T7 -- point-in-time selection on a training window
# =================================================================================================
@pytest.mark.parametrize("horizon", HORIZONS)
def test_select_for_a_training_window_is_unchanged_when_data_after_train_end_changes(panel, series, horizon):
    base = _sel(panel, series, horizon)
    changed = pf_synth.with_changes_after(panel, TE, np.random.default_rng(1))
    other = _sel(panel, series_all(changed, NODES), horizon)
    assert "UP" in [p.name for p in base.picks]  # non-vacuous: the planted factor is selected
    assert base.picks == other.picks  # names, directions and every metric
    assert base.accepted == other.accepted
    assert base.dropped == other.dropped
    assert base.unevaluable == other.unevaluable
    assert (base.lo, base.hi, base.evaluable) == (other.lo, other.hi, other.evaluable)
    assert base == other


def test_select_changes_when_data_before_the_purge_boundary_changes(panel, series):
    base = _sel(panel, series, 5)
    early = pf_synth.with_changes_after(panel, 150, np.random.default_rng(2))
    assert _sel(panel, series_all(early, NODES), 5).picks != base.picks  # data inside the window counts
    # the close at train_end is the realised label of the last purged-in row (hi + 1 + h == train_end)
    edge = pf_synth.with_changes_after(panel, TE - 1, np.random.default_rng(3))
    assert _sel(panel, series_all(edge, NODES), 5).picks != base.picks


@pytest.mark.parametrize("horizon", HORIZONS)
def test_select_last_ic_row_is_h_plus_1_sessions_before_train_end(panel, series, horizon):
    sel = _sel(panel, series, horizon, ts=100)
    assert sel.horizon == horizon
    assert sel.lo == 100
    assert sel.hi == TE - (horizon + 1)
    for pick in sel.picks:  # the stored metrics are the window metrics over exactly lo..hi
        want = window_metrics(series[pick.name], panel.dates, horizon, sel.lo, sel.hi)
        assert pick.metrics == want
        assert pick.metrics.horizon == horizon


def test_select_bounds_use_the_first_session_on_or_after_start_and_last_on_or_before_end(panel, series):
    gap = next(i for i in range(100, 300) if (panel.dates[i + 1] - panel.dates[i]).astype(int) == 3)
    saturday_end = _day(panel, gap) + dt.timedelta(days=1)  # last session <= that is position `gap`
    saturday_start = _day(panel, gap + 1) - dt.timedelta(days=2)  # first session >= that is gap + 1
    # two windows: one call with both bounds would have hi < lo, which select rejects
    sel = select(series, panel.dates, saturday_start, _day(panel, gap + 150), 5)
    assert sel.lo == gap + 1
    sel = select(series, panel.dates, _day(panel, gap - 80), saturday_end, 5)
    assert sel.lo == gap - 80
    assert sel.hi == gap - 6
    with pytest.raises(ValueError):  # lo > hi once the window is reversed
        select(series, panel.dates, saturday_start, saturday_end - dt.timedelta(days=60), 5)


def test_select_raises_on_an_unknown_horizon_or_a_window_shorter_than_the_purge(panel, series):
    with pytest.raises(ValueError):
        _sel(panel, series, 7)
    with pytest.raises(ValueError):  # hi = 103 - 6 = 97 < lo = 100
        select(series, panel.dates, _day(panel, 100), _day(panel, 103), 5)


def test_select_picks_the_planted_factor_with_direction_plus_1_and_its_negation_with_minus_1(panel, series):
    up = _sel(panel, {"UP": series["UP"]})
    down = _sel(panel, {"DOWN": series["DOWN"]})
    assert [(p.name, p.direction) for p in up.picks] == [("UP", 1)]
    assert [(p.name, p.direction) for p in down.picks] == [("DOWN", -1)]
    assert up.picks[0].metrics.direction == 1 and down.picks[0].metrics.direction == -1
    assert_allclose(abs(up.picks[0].rank_icir), abs(down.picks[0].rank_icir), rtol=1e-9)
    both = _sel(panel, {"UP": series["UP"], "DOWN": series["DOWN"]})
    assert set(both.accepted) == {"UP", "DOWN"}  # both pass the accept rule before de-duplication
    assert len(both.picks) == 1  # and the pair collapses to one after it


def test_select_picks_come_by_abs_rank_icir_descending_and_noise_is_rejected(panel, series):
    mix = _ser(panel, "MIX", _mix(panel, 1.5, seed=7))
    sel = _sel(panel, {**series, "MIX": mix})
    names = [p.name for p in sel.picks]
    assert "UP" in names and "MIX" in names
    assert "NOISE" not in sel.accepted and "ROE" not in sel.accepted
    mags = [abs(p.rank_icir) for p in sel.picks]
    assert mags == sorted(mags, reverse=True)
    assert names.index("UP") < names.index("MIX")


def test_select_an_all_nan_factor_is_not_evaluable_not_rejected(panel, series):
    empty = _ser(panel, "EMPTY", np.full((N_SYM, N_DATES), np.nan))
    sel = _sel(panel, {"UP": series["UP"], "EMPTY": empty})
    assert sel.unevaluable == ("EMPTY",)
    assert sel.evaluable == 1  # only UP counts as evaluable; EMPTY is not a rejection
    assert "EMPTY" not in sel.accepted
    assert [p.name for p in sel.picks] == ["UP"]


def test_select_a_factor_with_59_counted_days_in_the_purged_window_is_not_evaluable(panel):
    values = panel.fields["fnet"]  # window 0..393 for h=5; every counted day has >= 30 names
    few = _ser(panel, "FEW59", _keep(values, 100, 158))  # 59 days
    enough = _ser(panel, "ENOUGH60", _keep(values, 100, 159))  # 60 days
    s59 = _sel(panel, _only(few))
    s60 = _sel(panel, _only(enough))
    assert s59.unevaluable == ("FEW59",) and s59.evaluable == 0
    # 60 days is evaluable (and then rejected on coverage)
    assert s60.unevaluable == () and s60.evaluable == 1
    assert s60.picks == () and s60.accepted == ()


def test_select_a_day_with_fewer_than_30_names_is_not_counted(panel):
    values = _keep(panel.fields["fnet"], 100, 200)  # 101 days with data ...
    values[25:, :] = np.nan  # ... but only 25 names carry a value on any of them
    sel = _sel(panel, _only(_ser(panel, "THIN", values)))
    assert sel.unevaluable == ("THIN",) and sel.evaluable == 0


@pytest.mark.parametrize("horizon", HORIZONS)
def test_select_the_h_plus_1_purge_a_factor_counted_only_through_the_tail_is_not_evaluable(panel, horizon):
    hi = TE - (horizon + 1)
    values = panel.fields["fnet"]
    inside_59 = _ser(panel, "TAIL", _keep(values, hi - 58, TE))  # 59 days <= hi, the rest in the purged tail
    sel = _sel(panel, _only(inside_59), horizon)
    assert sel.hi == hi
    assert sel.unevaluable == ("TAIL",)  # an unpurged window would count > 59 days and call it evaluable


@pytest.mark.parametrize("horizon", HORIZONS)
def test_select_the_h_plus_1_purge_a_factor_whose_only_signal_lies_in_the_purged_tail_is_not_selected(
    panel, horizon
):
    hi = TE - (horizon + 1)
    labels = forward_returns(panel, horizon)
    values = np.random.default_rng(9).standard_normal((N_SYM, N_DATES))  # noise ...
    values[:, hi + 1 : TE + 1] = labels[:, hi + 1 : TE + 1]  # ... a perfect predictor only in the tail
    fs = _ser(panel, "TAILSIG", values)
    assert window_metrics(fs, panel.dates, horizon, hi + 1, TE).rank_ic > 0.9  # the signal is real there
    sel = _sel(panel, _only(fs), horizon)
    assert sel.picks == () and sel.accepted == ()
    assert sel.evaluable == 1  # evaluable, rejected


def test_select_coverage_below_0_9_rejects(panel):
    z = panel.fields["fnet"]
    wide = _ser(panel, "GAP60", _drop_days(z, 100, 160))
    small = _ser(panel, "GAP20", _drop_days(z, 100, 120))
    s_wide = _sel(panel, _only(wide))
    s_small = _sel(panel, _only(small))
    assert s_wide.evaluable == 1 and s_wide.unevaluable == ()  # evaluable ...
    assert s_wide.accepted == () and s_wide.picks == ()  # ... but coverage ~0.85 rejects it
    # coverage ~0.95 passes: the gap, not the signal, decides
    assert [p.name for p in s_small.picks] == ["GAP20"]


def _drop_days(values, a, b):
    out = values.copy()
    out[:, a:b] = np.nan
    return out


def test_select_a_constant_factor_is_evaluable_and_rejected(panel, series):
    const = _ser(panel, "ONE", np.ones((N_SYM, N_DATES)))
    sel = _sel(panel, {"ONE": const, "ROE": series["ROE"]})
    assert sel.evaluable == 2  # enough names every day: evaluable
    assert sel.unevaluable == ()
    assert sel.accepted == () and sel.picks == ()  # IC is NaN: rejected


def test_select_mixed_ic_signs_reject(panel):
    labels = forward_returns(panel, 5)
    noisy = labels + np.nanstd(labels) * np.random.default_rng(4).standard_normal(labels.shape)
    ranks = cs_rank(noisy, panel.universe)  # noisy foresight, RankIC ~ 0.7 (test-only, never a real factor)
    clean = _ser(panel, "CLEAN", ranks)
    spiked = ranks.copy()
    masked = np.where(panel.universe & np.isfinite(labels), labels, -np.inf)
    for t in range(N_DATES):
        if np.isfinite(masked[:, t]).any():
            spiked[int(np.argmax(masked[:, t])), t] = -1e9  # the best name gets an extreme low value
    mixed = _ser(panel, "MIXED", spiked)
    m = window_metrics(mixed, panel.dates, 5, 0, TE - 6)
    assert m.rank_ic > 0 > m.ic and m.direction == 0  # precondition: the signs really disagree
    sel = _sel(panel, {"CLEAN": clean, "MIXED": mixed})
    assert sel.evaluable == 2
    assert "CLEAN" in sel.accepted  # the same factor without the spike passes
    assert "MIXED" not in sel.accepted and "MIXED" not in [p.name for p in sel.picks]


def test_select_no_accepted_factor_gives_an_empty_selection(panel, series):
    only_bad = {k: series[k] for k in ("NOISE", "ROE")}
    sel = _sel(panel, only_bad)
    assert sel.picks == () and sel.accepted == () and sel.dropped == ()
    assert sel.evaluable == 2 and sel.unevaluable == ()


def test_select_an_empty_universe_makes_every_factor_not_evaluable(panel):
    empty = dataclasses.replace(panel, universe=np.zeros_like(panel.universe))
    got = series_all(empty, NODES)
    sel = select(got, panel.dates, _day(panel, 0), _day(panel, TE), 5)
    assert sel.evaluable == 0
    assert set(sel.unevaluable) == set(NODES)
    assert sel.picks == () and sel.accepted == ()


def test_select_an_empty_mapping_selects_nothing(panel):
    sel = _sel(panel, {})
    assert sel == dataclasses.replace(sel, picks=(), accepted=(), dropped=(), unevaluable=(), evaluable=0)
    assert sel.picks == () and sel.evaluable == 0


def _twelve(panel):
    return {f"M{i:02d}": _ser(panel, f"M{i:02d}", _mix(panel, 1.0, seed=100 + i)) for i in range(12)}


def test_select_the_ensemble_is_capped_at_max_factors(panel):
    many = _twelve(panel)
    sel = _sel(panel, many)
    assert len(sel.accepted) == 12  # all pass and are pairwise < 0.7 correlated, so nothing is dropped
    assert len(sel.picks) == PARAMS.max_factors == 10
    assert {p.name for p in sel.picks} <= set(sel.accepted)
    mags = [abs(p.rank_icir) for p in sel.picks]
    assert mags == sorted(mags, reverse=True)
    all_mags = sorted((abs(window_metrics(many[n], panel.dates, 5, 0, TE - 6).rank_icir) for n in many),
                      reverse=True)  # fmt: skip
    assert_allclose(mags, all_mags[:10])  # the 10 strongest survive
    small = dataclasses.replace(PARAMS, max_factors=4)
    assert len(_sel(panel, many, p=small).picks) == 4


# =================================================================================================
# T8 -- correlation de-duplication and the cap
# =================================================================================================
def test_dedup_drops_a_negated_duplicate_abs_corr_1(panel, series):
    cands = [_pick(panel, series["UP"]), _pick(panel, series["DOWN"], direction=-1)]
    kept, dropped = dedup(cands, series, 0, TE - 6)
    assert [p.name for p in kept] == ["UP"]
    assert len(dropped) == 1
    name, dup_of, corr = dropped[0]
    assert (name, dup_of) == ("DOWN", "UP")
    assert corr == pytest.approx(1.0, abs=1e-5)  # mean |Spearman| of a ranking and its reverse


def test_dedup_is_greedy_in_the_given_order(panel, series):
    cands = [_pick(panel, series["DOWN"], direction=-1), _pick(panel, series["UP"])]
    kept, dropped = dedup(cands, series, 0, TE - 6)
    assert [p.name for p in kept] == ["DOWN"]
    assert [(d[0], d[1]) for d in dropped] == [("UP", "DOWN")]


def test_dedup_keeps_two_independent_factors(panel, series):
    cands = [_pick(panel, series["UP"]), _pick(panel, series["NOISE"])]
    kept, dropped = dedup(cands, series, 0, TE - 6)
    assert [p.name for p in kept] == ["UP", "NOISE"]
    assert dropped == ()


def test_dedup_threshold_drops_a_strongly_correlated_copy_and_keeps_a_moderate_one(panel, series):
    strong = _ser(panel, "STRONG", _mix(panel, 0.5, seed=11))  # rank corr with UP about 0.88
    moderate = _ser(panel, "MODERATE", _mix(panel, 1.7, seed=12))  # about 0.5
    pool = {**series, "STRONG": strong, "MODERATE": moderate}
    cands = [_pick(panel, pool["UP"]), _pick(panel, strong), _pick(panel, moderate)]
    kept, dropped = dedup(cands, pool, 0, TE - 6)
    assert [p.name for p in kept] == ["UP", "MODERATE"]
    assert [(d[0], d[1]) for d in dropped] == [("STRONG", "UP")]
    assert 0.7 <= dropped[0][2] < 1.0


def test_dedup_keeps_a_pair_whose_correlation_is_undefined(panel):
    z = panel.fields["fnet"]
    left, right = z.copy(), -z  # right is the exact reverse of left on the names it covers
    left[40:, :] = np.nan  # names 0..39
    right[:40, :] = np.nan  # names 40..79: no name carries both, so no sampled date has 30 pairs
    pool = {"LEFT": _ser(panel, "LEFT", left), "RIGHT": _ser(panel, "RIGHT", right)}
    kept, dropped = dedup([_pick(panel, pool["LEFT"]), _pick(panel, pool["RIGHT"])], pool, 0, TE - 6)
    assert [p.name for p in kept] == ["LEFT", "RIGHT"]
    assert dropped == ()


def test_dedup_a_pair_overlapping_on_under_30_names_is_not_a_duplicate(panel):
    z = panel.fields["fnet"]
    left, right = z.copy(), -z
    left[50:, :] = np.nan  # names 0..49
    right[:25, :] = np.nan  # names 25..79: overlap 25..49 = 25 names (< 30)
    pool = {"LEFT": _ser(panel, "LEFT", left), "RIGHT": _ser(panel, "RIGHT", right)}
    kept, dropped = dedup([_pick(panel, pool["LEFT"]), _pick(panel, pool["RIGHT"])], pool, 0, TE - 6)
    assert len(kept) == 2 and dropped == ()
    full = {"LEFT": _ser(panel, "LEFT", z), "RIGHT": _ser(panel, "RIGHT", -z)}  # contrast: full overlap drops
    kept, dropped = dedup([_pick(panel, full["LEFT"]), _pick(panel, full["RIGHT"])], full, 0, TE - 6)
    assert len(kept) == 1 and len(dropped) == 1


def test_dedup_the_ensemble_is_capped_at_max_factors(panel):
    rng = np.random.default_rng(21)
    pool = {f"N{i:02d}": _ser(panel, f"N{i:02d}", rng.standard_normal((N_SYM, N_DATES))) for i in range(14)}
    cands = [_pick(panel, fs) for fs in pool.values()]  # independent noise: nothing is a duplicate
    kept, dropped = dedup(cands, pool, 0, TE - 6)
    assert [p.name for p in kept] == [p.name for p in cands[: PARAMS.max_factors]]
    assert len(kept) == 10 and dropped == ()
    small = dataclasses.replace(PARAMS, max_factors=3)
    kept3, _ = dedup(cands, pool, 0, TE - 6, small)
    assert [p.name for p in kept3] == [p.name for p in cands[:3]]


def test_dedup_only_uses_sampled_dates_inside_the_window(panel):
    z = panel.fields["fnet"]
    other = np.random.default_rng(31).standard_normal(z.shape)
    inside = np.zeros(N_DATES, dtype=bool)
    inside[100:300] = True  # 10 of the 25 sampled positions (100, 120, ..., 280)
    twin = _ser(panel, "TWIN", np.where(inside, z, other))  # equal to UP inside the window, noise outside
    up = _ser(panel, "UP", z)
    pool = {"UP": up, "TWIN": twin}
    cands = [_pick(panel, up, lo=100, hi=299), _pick(panel, twin, lo=100, hi=299)]
    kept, dropped = dedup(cands, pool, 100, 299)
    assert [p.name for p in kept] == ["UP"]  # corr 1 on the window's sampled dates
    assert dropped[0][:2] == ("TWIN", "UP") and dropped[0][2] == pytest.approx(1.0, abs=1e-5)
    kept_all, dropped_all = dedup(cands, pool, 0, N_DATES - 1)  # over all sampled dates the mean is < 0.7
    assert [p.name for p in kept_all] == ["UP", "TWIN"] and dropped_all == ()


def test_dedup_of_no_candidates_is_empty(panel, series):
    assert dedup([], series, 0, TE - 6) == ((), ())


def test_dedup_inside_select_records_the_duplicate_and_leaves_the_accepted_list_whole(panel, series):
    sel = _sel(panel, {"UP": series["UP"], "DOWN": series["DOWN"], "NOISE": series["NOISE"]})
    assert set(sel.accepted) == {"UP", "DOWN"}
    assert len(sel.picks) == 1
    ((name, dup_of, corr),) = sel.dropped
    assert {name, dup_of} == {"UP", "DOWN"} and name != sel.picks[0].name and dup_of == sel.picks[0].name
    assert corr == pytest.approx(1.0, abs=1e-5)
