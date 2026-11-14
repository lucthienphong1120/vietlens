"""pf_walkforward (T15 folds / grid / choice, T16 run_fold / run / chain).

T15 is pure (hand-made date arrays and metric dicts). T16 builds a real `Context` on a small synthetic
panel through the functions named in the plan's "Shared signatures" and runs the pipeline.

Task 2026-11-12 (construction redesign): the grid is 32 configs of (construction, R, h); a fold chooses by
train information ratio against equal weight (IR > 0) or holds the equal-weight book; there are two
exposure variants (use_regime False / True) instead of two suitability windows; the hold-out only runs
with `holdout=True`; every fold also reports the best config per method family.

Test names: T15 tests contain one of "fold", "grid", "choose" (the T15 `-k` filter); T16 tests
deliberately avoid those three words.
"""

import dataclasses
import math

import numpy as np
import pf_synth
import pytest

from horsemoon_analytics import pf_sim, pf_walkforward
from horsemoon_analytics.factor_dsl import parse
from horsemoon_analytics.factor_eval import THRESHOLDS
from horsemoon_analytics.factor_select import series_all
from horsemoon_analytics.pf_construct import Construction
from horsemoon_analytics.pf_market import market_info
from horsemoon_analytics.pf_params import PARAMS
from horsemoon_analytics.pf_sim import SimInput, SimResult, adv, limit_flags
from horsemoon_analytics.pf_walkforward import (
    VARIANTS,
    Config,
    Context,
    FamilyResult,
    Fold,
    chain,
    chain_sim,
    choose,
    folds,
    grid,
    oos,
    run,
    run_fold,
)

NAN = float("nan")
FAMILIES = {"topk", "exclude_bottom", "tilt"}


def _dates(n: int) -> np.ndarray:
    return np.busday_offset("2010-01-01", np.arange(n), roll="forward").astype("datetime64[D]")


# --- T15: folds --------------------------------------------------------------------------------
def test_folds_on_2450_sessions_give_5_tuned_folds_and_a_504_session_hold_out():
    tuned, hold = folds(_dates(2450), 0)
    assert [f.index for f in tuned] == [0, 1, 2, 3, 4]
    assert [f.train for f in tuned] == [(252 * k, 252 * k + 755) for k in range(5)]
    # test starts on the session after the train end (embargo == purge, no test days lost)
    assert [f.test for f in tuned[:4]] == [(252 * k + 756, 252 * k + 1007) for k in range(4)]
    # the last test is cut at the session before the hold-out (2450 - 504 = 1946) -> 1764..1945, 182 sessions
    assert tuned[4].test == (1764, 1945)
    assert hold == Fold(-1, (1946 - 756, 1945), (1946, 2449))
    assert hold.test[1] - hold.test[0] + 1 == 504


def test_folds_are_fold_objects_and_start_at_the_first_session():
    tuned, hold = folds(_dates(2650), 137)
    assert all(isinstance(f, Fold) for f in [*tuned, hold])
    assert tuned[0].train == (137, 137 + 755)
    assert tuned[0].test[0] == 137 + 756
    # hold-out is always the last 504 sessions of the data
    assert hold.test == (2650 - 504, 2649)


def test_folds_test_windows_never_overlap_and_never_reach_the_hold_out():
    small = dataclasses.replace(
        PARAMS,
        train_sessions=200,
        test_sessions=80,
        step_sessions=80,
        holdout_sessions=100,
        min_test_sessions=40,
    )
    for n, first, p in [
        (2450, 0, PARAMS),
        (2999, 31, PARAMS),
        (2388, 0, PARAMS),
        (520, 0, small),
        (610, 7, small),
    ]:
        tuned, hold = folds(_dates(n), first, p)
        assert tuned, (n, first)
        for a, b in zip(tuned, tuned[1:], strict=False):
            assert a.test[1] < b.test[0]  # no overlap
        for f in tuned:
            assert f.test[1] < hold.test[0]  # never reaches the hold-out
            assert f.train[1] < f.test[0]  # train ends before test starts
            assert f.train[1] + 1 == f.test[0]  # and the test starts on the very next session
            assert f.train[1] - f.train[0] + 1 == p.train_sessions
            assert f.test[1] - f.test[0] + 1 <= p.test_sessions
        assert hold.train[1] < hold.test[0]
        assert hold.train[1] + 1 == hold.test[0]
        assert hold.test[1] == n - 1


def test_folds_step_between_train_starts_is_step_sessions():
    small = dataclasses.replace(
        PARAMS,
        train_sessions=200,
        test_sessions=80,
        step_sessions=60,
        holdout_sessions=100,
        min_test_sessions=40,
    )
    tuned, _ = folds(_dates(700), 0, small)
    assert len(tuned) >= 3
    assert [b.train[0] - a.train[0] for a, b in zip(tuned, tuned[1:], strict=False)] == [60] * (
        len(tuned) - 1
    )
    # every full test window has test_sessions sessions
    assert tuned[0].test == (200, 279)


def test_a_last_test_window_under_120_sessions_is_dropped():
    # 2387 sessions: hold-out starts at 1883, the 5th test would be 1764..1882 = 119 sessions -> dropped
    tuned, hold = folds(_dates(2387), 0)
    assert [f.index for f in tuned] == [0, 1, 2, 3]
    assert tuned[-1].test == (1512, 1763)
    assert hold.test == (1883, 2386)


def test_a_last_test_window_of_exactly_120_sessions_is_kept():
    tuned, _ = folds(_dates(2388), 0)  # 5th test = 1764..1883 = 120 sessions
    assert len(tuned) == 5
    assert tuned[4].test == (1764, 1883)


def test_the_hold_out_fold_trains_on_the_756_sessions_before_it():
    n = 2450
    _, hold = folds(_dates(n), 0)
    assert hold.index == -1
    assert hold.train == (n - 504 - 756, n - 505)
    assert hold.train[1] - hold.train[0] + 1 == 756


def test_folds_raise_when_the_data_is_shorter_than_train_plus_test_plus_hold_out():
    need = 756 + 120 + 504  # 1380
    with pytest.raises(ValueError, match=rf"need {need} sessions, have {need - 1}"):
        folds(_dates(need - 1), 0)
    with pytest.raises(ValueError, match=rf"need {need}"):
        folds(_dates(need + 5), 10)  # only need - 1 sessions remain from `first`
    tuned, hold = folds(_dates(need), 0)  # the minimum: one fold with a 120-session test
    assert len(tuned) == 1
    assert tuned[0].test == (756, 875)
    assert hold.test == (876, 1379)


# --- T15: grid ---------------------------------------------------------------------------------
# Changed (was "27 configs in k r h order"): the plan's grid is 8 constructions x 4 (h, R) schedules.
def _topk(k: int, b: float) -> Construction:
    return Construction("topk", k=k, buffer=b)


def _excl(q: float) -> Construction:
    return Construction("exclude_bottom", q=q)


def _tilt(f: float, lam: float = 1.0) -> Construction:
    return Construction("tilt", f=f, lam=lam)


CONSTRUCTIONS = (_topk(20, 1.0), _topk(20, 2.0), _topk(30, 1.0), _topk(30, 2.0), _excl(0.2), _excl(0.4),
                 _tilt(0.3), _tilt(0.5))  # fmt: skip
SCHEDULES = ((10, 10), (10, 20), (20, 20), (20, 40))  # (h, R)


def test_grid_has_32_configs_over_8_constructions_and_4_schedules():
    g = grid()
    assert len(g) == 32 == len(set(g))
    expected = tuple(Config(c, r, h) for h, r in SCHEDULES for c in CONSTRUCTIONS)
    assert set(g) == set(expected)  # exact contents
    assert g == expected  # in schedule x construction order
    assert {c.construction for c in g} == set(CONSTRUCTIONS)
    assert {(c.horizon, c.rebalance_every) for c in g} == set(SCHEDULES)
    # R is the schedule's rebalance period, h its forecast horizon: R in {h, 2h}
    assert all(c.rebalance_every in (c.horizon, 2 * c.horizon) for c in g)


def test_config_label_names_the_construction_the_period_and_the_horizon():
    assert Config(_topk(20, 2.0), 20, 10).label() == "topk k=20 b=2 R=20 h=10"
    assert Config(_excl(0.2), 10, 10).label() == "exclude_bottom q=0.2 R=10 h=10"
    assert Config(_tilt(0.3), 40, 20).label() == "tilt f=0.3 lam=1 R=40 h=20"


def test_grid_follows_the_params():
    p = dataclasses.replace(
        PARAMS, grid_top_k=(7,), grid_buffer=(1.0, 1.5), grid_exclude_q=(0.5,), grid_tilt_f=(0.4,),
        tilt_lambda=0.5, grid_schedule=((5, 3), (10, 12)),
    )  # fmt: skip
    cons = (_topk(7, 1.0), _topk(7, 1.5), _excl(0.5), _tilt(0.4, 0.5))
    assert grid(p) == tuple(Config(c, r, h) for h, r in ((5, 3), (10, 12)) for c in cons)


# --- T15: choose -------------------------------------------------------------------------------
def _m(ir: float) -> dict:
    return {"information_ratio": ir}


A = Config(_topk(20, 1.0), 10, 10)
B = Config(_topk(30, 1.0), 20, 20)
C = Config(_excl(0.2), 20, 20)
D = Config(_tilt(0.3), 10, 10)


def test_choose_picks_the_highest_train_information_ratio():
    train = {A: _m(0.2), B: _m(0.9), C: _m(0.5), D: _m(-3.0)}
    assert choose(train) == B


def test_no_config_with_a_positive_train_ir_chooses_none():
    assert choose({A: _m(-0.1), B: _m(-2.0), C: _m(NAN)}) is None
    assert choose({}) is None


def test_an_ir_of_exactly_zero_is_not_chosen():
    assert choose({A: _m(0.0), B: _m(-0.0)}) is None
    assert choose({A: _m(0.0), B: _m(1e-9)}) == B


def test_a_nan_ir_is_never_chosen():
    assert choose({A: _m(NAN), B: _m(0.01)}) == B
    assert choose({A: _m(NAN), B: _m(NAN)}) is None
    assert choose({A: _m(math.inf)}) is None  # an infinite IR is not evidence either


def test_choose_needs_the_ir_to_beat_min_train_ir_strictly():
    p = dataclasses.replace(PARAMS, min_train_ir=0.5)
    assert choose({A: _m(0.5), B: _m(0.4)}, p) is None
    assert choose({A: _m(0.5), B: _m(0.51)}, p) == B


def test_choose_breaks_ir_ties_by_longer_rebalance_then_config_order():
    same = _m(1.0)
    short = Config(_topk(20, 1.0), 10, 10)
    long_ = Config(_topk(20, 1.0), 20, 10)
    assert choose({short: same, long_: same}) == long_  # larger R: lower turnover
    # equal IR and R: the smallest Config (dataclass order: method, k, q, f, lam, buffer) wins
    x, y = Config(_excl(0.2), 20, 20), Config(_tilt(0.3), 20, 20)
    z = Config(_topk(20, 1.0), 20, 20)
    assert choose({y: same, z: same, x: same}) == min(x, y, z) == x
    # R is decided before the construction
    assert choose({Config(_excl(0.2), 10, 10): same, Config(_tilt(0.3), 20, 20): same}) == Config(
        _tilt(0.3), 20, 20
    )


def test_choose_does_not_depend_on_the_mapping_order():
    items = [(A, _m(1.0)), (Config(_topk(20, 2.0), 10, 10), _m(1.0)), (D, _m(1.0))]
    first = choose(dict(items))
    assert first == choose(dict(reversed(items))) == choose(dict(items[1:] + items[:1]))
    assert first == min(c for c, _ in items)  # same R everywhere -> config order


# --- T16: a small real pipeline ----------------------------------------------------------------
SMALL = dataclasses.replace(
    PARAMS,
    train_sessions=200,
    test_sessions=80,
    step_sessions=80,
    holdout_sessions=100,
    min_test_sessions=40,
    suitability_sessions=60,
    grid_top_k=(10, 20),
    grid_schedule=((10, 10), (20, 20)),
)  # 16 configs per fold and variant, horizons 10 and 20
HORIZONS = (10, 20)
EXPRS = {
    "fnet": "$fnet",
    "negfnet": "-$fnet",
    "noise_pe": "$pe",
    "noise_pb": "$pb",
    "const": "$fnet * 0 + 1",
}


def make_ctx(panel, p=SMALL) -> Context:
    factors = {k: parse(v) for k, v in EXPRS.items()}
    ex = pf_synth.exchanges(panel)
    close = panel.fields["close"]
    ceiling, floor = limit_flags(close, ex, p)
    return Context(
        panel=panel,
        factors=factors,
        series=series_all(panel, factors, p),
        info=market_info(panel, p),
        exchange=ex,
        adv=adv(panel.fields["value"], p),
        ceiling=ceiling,
        floor=floor,
        close_ff=close.copy(),  # the synthetic closes are all finite
    )


def _selection_view(sel) -> dict:
    return {
        "horizon": sel.horizon,
        "lo": sel.lo,
        "hi": sel.hi,
        "picks": [
            (
                p.name,
                p.direction,
                p.rank_icir,
                p.metrics.ic,
                p.metrics.rank_ic,
                p.metrics.icir,
                p.metrics.hit,
                p.metrics.coverage,
                p.metrics.turnover,
                p.metrics.n_days,
            )
            for p in sel.picks
        ],  # fmt: skip
        "accepted": sel.accepted,
        "dropped": [(n, d) for n, d, _ in sel.dropped],
        "unevaluable": sel.unevaluable,
        "evaluable": sel.evaluable,
    }


def _family_view(fr) -> dict:
    return {m: (f.choice, f.train_ir) for m, f in fr.families.items()}


def _ew_expected(ctx, fold: Fold, use_regime: bool, p=SMALL, rebalance: int | None = None) -> SimResult:
    """The equal-weight book on the fold's test window, built straight from pf_sim."""
    f = ctx.panel.fields
    inp = SimInput(
        dates=ctx.panel.dates, symbols=tuple(ctx.panel.symbols), close=f["close"], close_ff=ctx.close_ff,
        volume=f["volume"], adv=ctx.adv, ceiling=ctx.ceiling, floor=ctx.floor,
        score=np.full(ctx.panel.universe.shape, np.nan), exposure=ctx.info.exposure,
        start=fold.test[0], end=fold.test[1],
    )  # fmt: skip
    return pf_sim.ew_benchmark(
        inp,
        ctx.panel.universe,
        p.ew_rebalance if rebalance is None else rebalance,
        use_regime=use_regime,
        p=p,
    )


def _patch_ew(monkeypatch, mutate=None) -> list[tuple[int, bool, int]]:
    """Record every equal-weight benchmark built as (R, use_regime, last session); `mutate(res, inp)` may
    alter the result. Both the pf_sim name and the name imported into pf_walkforward are wrapped."""
    calls: list[tuple[int, bool, int]] = []
    real = pf_sim.ew_benchmark

    def spy(inp, universe, rebalance_every, **kw):
        calls.append((rebalance_every, bool(kw.get("use_regime", False)), inp.end))
        res = real(inp, universe, rebalance_every, **kw)
        return mutate(res, inp) if mutate else res

    monkeypatch.setattr(pf_sim, "ew_benchmark", spy)
    monkeypatch.setattr(pf_walkforward, "ew_benchmark", spy, raising=False)
    return calls


@pytest.fixture(scope="module")
def panel():
    return pf_synth.make_panel(n_symbols=60, n_dates=520, seed=3)


@pytest.fixture(scope="module")
def ctx(panel):
    return make_ctx(panel)


@pytest.fixture(scope="module")
def half_ctx(ctx):
    """Same market, but the regime exposure is 50% on every session (so the regime variant is visible)."""
    info = dataclasses.replace(ctx.info, exposure=np.full(ctx.info.exposure.shape, 50.0))
    return dataclasses.replace(ctx, info=info)


@pytest.fixture(scope="module")
def plan(panel):
    return folds(panel.dates, 0, SMALL)


@pytest.fixture(scope="module")
def wf(ctx):
    return run(ctx, 0, THRESHOLDS, SMALL)  # default: no hold-out


@pytest.fixture(scope="module")
def wf_h(ctx):
    return run(ctx, 0, THRESHOLDS, SMALL, holdout=True)


def test_train_selection_uses_only_the_training_window(ctx, plan):
    fold = plan[0][1]
    out = run_fold(ctx, fold, THRESHOLDS, SMALL)
    assert set(out) == set(VARIANTS) == {False, True}
    for v, fr in out.items():
        assert fr.fold == fold
        assert fr.use_regime is v
        assert set(fr.selections) == set(HORIZONS)  # the schedule's horizons only
        for h, sel in fr.selections.items():
            assert sel.horizon == h
            assert sel.lo == fold.train[0]
            assert sel.hi == fold.train[1] - (h + 1)  # labels realised by the train end (purge)
        with_picks = {h for h, sel in fr.selections.items() if sel.picks}
        assert with_picks  # non-vacuous: the planted signal is selected
        # a config is trained only when its horizon has picks
        assert {c for c in grid(SMALL) if c.horizon in with_picks} <= set(fr.train)
        assert all(c.horizon in with_picks for c in fr.train)


def test_train_choice_and_selection_are_unchanged_when_data_after_the_train_end_changes(panel, ctx, plan):
    fold = plan[0][1]
    e = fold.train[1]
    other = make_ctx(pf_synth.with_changes_after(panel, e, np.random.default_rng(5)))
    # non-vacuous: the perturbation is real and reaches the first IC row it is allowed to reach
    ic_a, ic_b = ctx.series["fnet"].rank_ic[10], other.series["fnet"].rank_ic[10]
    assert np.isfinite(ic_a[e]) and np.isfinite(ic_b[e]) and ic_a[e] != ic_b[e]
    np.testing.assert_array_equal(ic_a[: e - 10], ic_b[: e - 10])

    a = run_fold(ctx, fold, THRESHOLDS, SMALL)
    b = run_fold(other, fold, THRESHOLDS, SMALL)
    assert any(sel.picks for sel in a[False].selections.values())  # the planted signal is selected
    for v in VARIANTS:
        assert a[v].choice == b[v].choice
        assert a[v].reason == b[v].reason
        np.testing.assert_equal(a[v].train, b[v].train)
        np.testing.assert_equal(a[v].ew_train, b[v].ew_train)
        # the family bests are chosen on the same training data
        assert set(a[v].families) == set(b[v].families) == FAMILIES
        np.testing.assert_equal(_family_view(a[v]), _family_view(b[v]))
        for h in HORIZONS:
            np.testing.assert_equal(_selection_view(a[v].selections[h]), _selection_view(b[v].selections[h]))
    # the test window does see the new data
    assert not np.allclose(a[False].ew_test.nav, b[False].ew_test.nav)


def test_test_nav_starts_at_nav0_and_covers_the_test_window(ctx, plan):
    fold = plan[0][1]
    for fr in run_fold(ctx, fold, THRESHOLDS, SMALL).values():
        assert fr.test.nav[0] == SMALL.nav0
        assert fr.ew_test.nav[0] == pytest.approx(SMALL.nav0)
        assert fr.test.dates[0] == ctx.panel.dates[fold.test[0]]
        assert fr.test.dates[-1] == ctx.panel.dates[fold.test[1]]
        assert len(fr.test.nav) == fold.test[1] - fold.test[0] + 1
        assert len(fr.bench_nav) == len(fr.test.nav)
        assert fr.bench_nav[0] == pytest.approx(SMALL.nav0)
        for key in ("sharpe", "max_drawdown", "total_return"):
            assert key in fr.test_metrics and key in fr.ew_metrics and key in fr.bench_metrics
        for key in ("information_ratio", "tracking_error", "excess_return"):  # against the same-variant EW
            assert key in fr.test_metrics


def test_a_fold_chooses_the_config_with_the_highest_train_ir_above_zero(wf):
    for v in VARIANTS:
        for fr in wf.folds[v]:
            assert fr.choice == choose(fr.train, SMALL)
            if fr.choice is None:
                assert fr.reason.startswith("equal weight")
            else:
                ir = fr.train[fr.choice]["information_ratio"]
                assert ir > 0 and fr.reason == f"chosen: train IR {ir:.2f}"
                assert ir == max(
                    m["information_ratio"] for m in fr.train.values() if m["information_ratio"] > 0
                )


def test_the_best_train_ir_is_chosen_whatever_its_sign_when_the_floor_is_very_low(ctx, plan):
    low = dataclasses.replace(SMALL, min_train_ir=-1e9)
    for fr in run_fold(ctx, plan[0][1], THRESHOLDS, low).values():
        finite = [m["information_ratio"] for m in fr.train.values() if math.isfinite(m["information_ratio"])]
        assert finite  # non-vacuous
        assert fr.choice is not None
        assert fr.train[fr.choice]["information_ratio"] == max(finite)
        assert fr.reason == f"chosen: train IR {max(finite):.2f}"
        assert not np.array_equal(fr.test.nav, fr.ew_test.nav)  # the chosen book is not the equal-weight book


# Changed (was "a run that finds nothing passing the gate holds cash with a flat NAV"): the plan holds the
# equal-weight book, not cash, when no config has a positive train IR. The gate is forced with min_train_ir.
def test_no_config_with_a_positive_train_ir_holds_the_equal_weight_book(ctx, plan):
    impossible = dataclasses.replace(SMALL, min_train_ir=1e9)
    fold = plan[0][1]
    for v, fr in run_fold(ctx, fold, THRESHOLDS, impossible).items():
        assert fr.choice is None
        assert fr.reason.startswith("equal weight: best train IR")
        assert "n/a" not in fr.reason  # some IR is finite: this is negative evidence, not no evidence
        # the test result *is* the equal-weight test simulation: not cash, not a flat NAV
        np.testing.assert_array_equal(fr.test.nav, fr.ew_test.nav)
        assert fr.test.fills == fr.ew_test.fills and len(fr.test.fills) > 0
        assert fr.test_metrics["total_return"] == fr.ew_metrics["total_return"]
        assert not np.all(fr.test.nav == impossible.nav0)
        # ... and that book is one equal-weight book rebalanced every ew_rebalance sessions
        np.testing.assert_allclose(fr.ew_test.nav, _ew_expected(ctx, fold, v, impossible).nav)


def test_a_nan_equal_weight_benchmark_gives_nan_ir_and_the_equal_weight_fallback(ctx, plan, monkeypatch):
    fold = plan[0][1]

    def blank_train(res, inp):
        return (
            dataclasses.replace(res, nav=np.full_like(res.nav, np.nan)) if inp.end == fold.train[1] else res
        )

    _patch_ew(monkeypatch, blank_train)
    for fr in run_fold(ctx, fold, THRESHOLDS, SMALL).values():
        assert fr.train and all(math.isnan(m["information_ratio"]) for m in fr.train.values())
        assert fr.choice is None
        assert fr.reason.startswith("equal weight") and "n/a" in fr.reason
        np.testing.assert_array_equal(fr.test.nav, fr.ew_test.nav)


def test_a_fold_with_no_picks_at_any_horizon_holds_the_equal_weight_book(ctx, plan):
    # no factor can pass this bar: every horizon has evaluable factors and an empty selection
    strict = dataclasses.replace(THRESHOLDS, rank_icir=50.0)
    for fr in run_fold(ctx, plan[0][1], strict, SMALL).values():
        for sel in fr.selections.values():
            assert sel.picks == ()
            assert sel.evaluable > 0
        assert fr.choice is None
        assert fr.reason == "equal weight: no horizon has picks"
        np.testing.assert_array_equal(fr.test.nav, fr.ew_test.nav)
        assert not np.all(fr.test.nav == SMALL.nav0)  # not cash


def test_a_horizon_with_no_picks_cannot_be_chosen(wf):
    seen = 0
    for v in VARIANTS:
        for fr in wf.folds[v]:
            empty = {h for h, sel in fr.selections.items() if not sel.picks}
            assert all(c.horizon not in empty for c in fr.train)  # its configs are not even simulated
            if fr.choice is not None:
                assert fr.choice.horizon not in empty
            seen += 1
    assert seen > 0


def test_a_run_without_any_evaluable_factor_is_flagged_not_evaluable(panel, plan):
    empty = dataclasses.replace(panel, universe=np.zeros_like(panel.universe))
    out = run_fold(make_ctx(empty), plan[0][1], THRESHOLDS, SMALL)
    for fr in out.values():
        assert fr.reason == "not evaluable"
        assert fr.choice is None
        for sel in fr.selections.values():
            assert sel.evaluable == 0
            assert sel.picks == ()


def test_each_exposure_variant_chooses_against_an_equal_weight_with_the_same_exposure_rule(
    half_ctx, plan, monkeypatch
):
    fold = plan[0][1]
    calls = _patch_ew(monkeypatch)
    out = run_fold(half_ctx, fold, THRESHOLDS, SMALL)
    for v in VARIANTS:
        mine = [c for c in calls if c[1] is v]
        assert {r for r, _, _ in mine} == {SMALL.ew_rebalance}  # one book, rebalanced every 20 sessions
        assert {end for _, _, end in mine} >= {fold.train[1], fold.test[1]}  # its own train and test book
        fr = out[v]
        np.testing.assert_allclose(fr.ew_test.nav, _ew_expected(half_ctx, fold, v).nav)
    # with a 50% exposure the regime book is half invested, the other fully
    full, scaled = out[False].ew_metrics["avg_gross"], out[True].ew_metrics["avg_gross"]
    assert full > 0.8 and scaled < 0.7 * full
    assert not np.allclose(out[False].ew_test.nav, out[True].ew_test.nav)


def test_the_equal_weight_book_is_rebalanced_every_ew_rebalance_sessions(ctx, plan):
    seven = dataclasses.replace(SMALL, ew_rebalance=7)
    fold = plan[0][1]
    for v, fr in run_fold(ctx, fold, THRESHOLDS, seven).items():
        np.testing.assert_allclose(fr.ew_test.nav, _ew_expected(ctx, fold, v, seven, 7).nav)
        assert not np.allclose(fr.ew_test.nav, _ew_expected(ctx, fold, v, seven, 20).nav)


# --- families ----------------------------------------------------------------------------------
def test_every_fold_reports_the_best_config_of_each_method_family(wf):
    for v in VARIANTS:
        for fr in wf.folds[v]:
            assert set(fr.families) == FAMILIES
            for m, fam in fr.families.items():
                assert isinstance(fam, FamilyResult)
                if fam.choice is not None:
                    assert fam.choice.construction.method == m
                    assert fam.choice in fr.train
                    assert fam.train_ir == fr.train[fam.choice]["information_ratio"]
                assert len(fam.test.nav) == len(fr.test.nav) and fam.test.nav[0] == SMALL.nav0
                assert "information_ratio" in fam.test_metrics and "total_return" in fam.test_metrics


def test_family_bests_are_chosen_on_train_ir_without_the_positive_gate(ctx, plan):
    impossible = dataclasses.replace(SMALL, min_train_ir=1e9)  # the main procedure holds equal weight ...
    for fr in run_fold(ctx, plan[0][1], THRESHOLDS, impossible).values():
        assert fr.choice is None
        for m, fam in fr.families.items():  # ... but each family still shows its best config
            irs = {
                c: t["information_ratio"]
                for c, t in fr.train.items()
                if c.construction.method == m and math.isfinite(t["information_ratio"])
            }
            assert irs  # non-vacuous
            assert fam.choice in irs
            assert fam.train_ir == max(irs.values()) == irs[fam.choice]


def test_a_family_with_no_finite_train_ir_is_reported_as_equal_weight(ctx, plan):
    fold = plan[0][1]
    # (a) no horizon has picks: no config is simulated, so no family has a finite train IR
    strict = dataclasses.replace(THRESHOLDS, rank_icir=50.0)
    for fr in run_fold(ctx, fold, strict, SMALL).values():
        assert set(fr.families) == FAMILIES
        for fam in fr.families.values():
            assert fam.choice is None and math.isnan(fam.train_ir)
            np.testing.assert_array_equal(fam.test.nav, fr.ew_test.nav)
            assert fam.test_metrics["total_return"] == fr.ew_metrics["total_return"]
    # (b) one family without configs: only that family shows the equal-weight book
    no_tilt = dataclasses.replace(SMALL, grid_tilt_f=())
    for fr in run_fold(ctx, fold, THRESHOLDS, no_tilt).values():
        tilt = fr.families["tilt"]
        assert tilt.choice is None and math.isnan(tilt.train_ir)
        np.testing.assert_array_equal(tilt.test.nav, fr.ew_test.nav)
        for m in ("topk", "exclude_bottom"):
            assert fr.families[m].choice is not None
            assert not np.array_equal(fr.families[m].test.nav, fr.ew_test.nav)


def test_oos_metrics_carry_the_active_keys_and_one_entry_per_family(wf):
    active = {"information_ratio", "tracking_error", "excess_return"}
    for v in VARIANTS:
        o = oos(wf.folds[v], wf.oos_bench, SMALL)
        assert active <= set(o.metrics["portfolio"])
        assert set(o.metrics["families"]) == FAMILIES
        for m, fm in o.metrics["families"].items():
            assert active <= set(fm)
            path = chain_sim([fr.families[m].test for fr in wf.folds[v]], SMALL)
            want = pf_sim.active_metrics(
                path.nav, o.equal_weight.nav, SMALL
            )  # against the chained equal weight
            for k in active:
                assert fm[k] == pytest.approx(want[k], nan_ok=True)
        pm = o.metrics["portfolio"]
        want = pf_sim.active_metrics(o.portfolio.nav, o.equal_weight.nav, SMALL)
        for k in active:
            assert pm[k] == pytest.approx(want[k], nan_ok=True)
        assert math.isfinite(pm["information_ratio"]) and pm["tracking_error"] > 0
        assert pm["information_ratio"] == pytest.approx(pm["excess_return"] / pm["tracking_error"])


# --- run ---------------------------------------------------------------------------------------
def test_run_returns_both_exposure_variants_and_no_hold_out_by_default(plan, wf):
    tuned, _ = plan
    assert VARIANTS == (False, True)
    assert set(wf.folds) == {False, True} and wf.holdout == {}
    for v in VARIANTS:
        assert [fr.fold for fr in wf.folds[v]] == tuned
        assert all(fr.use_regime is v for fr in wf.folds[v])
    # selection does not depend on the exposure variant
    for a, b in zip(wf.folds[False], wf.folds[True], strict=True):
        for h in HORIZONS:
            assert [p.name for p in a.selections[h].picks] == [p.name for p in b.selections[h].picks]


def test_run_without_the_hold_out_never_runs_the_hold_out_fold(ctx, plan, monkeypatch):
    seen: list[int] = []
    real = pf_walkforward.run_fold

    def spy(c, fold, *a, **k):
        seen.append(fold.index)
        return real(c, fold, *a, **k)

    monkeypatch.setattr(pf_walkforward, "run_fold", spy)
    out = run(ctx, 0, THRESHOLDS, SMALL, holdout=False)
    assert seen == [f.index for f in plan[0]]
    assert -1 not in seen
    assert out.holdout == {}
    assert out.oos_bench is not None  # the tuned span still has its VNINDEX path
    hold_start = ctx.panel.dates[plan[1].test[0]]  # Fold.test holds positions; compare dates with dates
    assert all(fr.test.dates[-1] < hold_start for v in VARIANTS for fr in out.folds[v])


def test_the_hold_out_runs_for_both_variants_only_when_asked(plan, wf_h):
    tuned, hold = plan
    assert set(wf_h.holdout) == {False, True}
    for v in VARIANTS:
        assert [fr.fold for fr in wf_h.folds[v]] == tuned
        assert wf_h.holdout[v].fold == hold and wf_h.holdout[v].use_regime is v
        assert len(wf_h.holdout[v].test.nav) == SMALL.holdout_sessions
        assert wf_h.folds[v][-1].test.dates[-1] < wf_h.holdout[v].test.dates[0]  # tuned tests end before it


def test_the_hold_out_runs_the_full_procedure_on_its_own_training_window(wf_h, plan):
    hold = plan[1]
    for v in VARIANTS:
        fr = wf_h.holdout[v]
        assert set(fr.selections) == set(HORIZONS)
        for h, sel in fr.selections.items():
            assert sel.lo == hold.train[0]
            assert sel.hi == hold.train[1] - (h + 1)
        assert fr.choice == choose(fr.train, SMALL)
        assert fr.reason.startswith(("chosen", "equal weight")) or fr.reason == "not evaluable"
        assert set(fr.families) == FAMILIES


def test_the_hold_out_never_influences_any_choice(panel, wf_h, plan):
    hold = plan[1]
    # change every bar from the hold-out test start on; nothing chosen or trained may move
    other = make_ctx(pf_synth.with_changes_after(panel, hold.train[1], np.random.default_rng(11)))
    wf2 = run(other, 0, THRESHOLDS, SMALL, holdout=True)
    for v in VARIANTS:
        pairs = [*zip(wf_h.folds[v], wf2.folds[v], strict=True), (wf_h.holdout[v], wf2.holdout[v])]
        for a, b in pairs:
            assert a.choice == b.choice
            assert a.reason == b.reason
            np.testing.assert_equal(a.train, b.train)
            np.testing.assert_equal(_family_view(a), _family_view(b))
            for h in HORIZONS:
                np.testing.assert_equal(_selection_view(a.selections[h]), _selection_view(b.selections[h]))
        for a, b in zip(wf_h.folds[v], wf2.folds[v], strict=True):
            np.testing.assert_allclose(a.test.nav, b.test.nav)  # tuned tests end before the hold-out
        # non-vacuous: the hold-out test window really sees the new data
        assert not np.allclose(wf_h.holdout[v].ew_test.nav, wf2.holdout[v].ew_test.nav)


def test_run_chains_the_tuned_tests_into_one_out_of_sample_path(wf):
    for v in VARIANTS:
        dates, nav = chain([fr.test for fr in wf.folds[v]])
        assert nav[0] == SMALL.nav0
        assert np.all(np.isfinite(nav)) and np.all(nav > 0)
        assert np.all(np.diff(dates.astype("int64")) > 0)
        assert dates[0] == wf.folds[v][0].test.dates[0] and dates[-1] == wf.folds[v][-1].test.dates[-1]


def _sim(dates, nav, cash=None) -> SimResult:  # `cash` defaults to all cash (nothing to liquidate)
    n = len(nav)
    z = np.zeros(n)
    return SimResult(
        dates=np.asarray(dates, dtype="datetime64[D]"),
        nav=np.asarray(nav, dtype=float),
        cash=np.asarray(nav, dtype=float) if cash is None else np.asarray(cash, dtype=float),
        gross=z,
        n_names=z,
        traded=z,
        costs=z,
        fills=(),
        periods=(),
        blocked={},
        stuck=0,
    )


def test_chain_multiplies_daily_returns_across_windows():
    d = np.busday_offset("2022-01-03", np.arange(8), roll="forward").astype("datetime64[D]")
    a = _sim(d[:4], [100.0, 110.0, 99.0, 108.9])  # x1.089 overall
    b = _sim(d[4:], [100.0, 90.0, 99.0, 99.0])  # x0.99 overall, starts again from its own nav0
    dates, nav = chain([a, b])
    assert len(dates) == len(nav)
    assert dates[0] == d[0] and dates[-1] == d[-1]
    assert nav[0] == 100.0
    assert np.all(np.diff(dates.astype("int64")) > 0)
    by_date = dict(zip(dates.tolist(), nav.tolist(), strict=True))
    # inside the first window the path is the first NAV
    for i in range(4):
        assert by_date[d[i].item()] == pytest.approx(a.nav[i])
    # inside the second window the second path's returns apply on top of the first window's growth
    base = 108.9
    for i in range(1, 4):
        assert by_date[d[4 + i].item()] == pytest.approx(base * b.nav[i] / 100.0)
    assert nav[-1] == pytest.approx(100.0 * 1.089 * 0.99)


def test_chain_of_one_result_is_that_result_and_cash_windows_stay_flat():
    d = np.busday_offset("2022-01-03", np.arange(6), roll="forward").astype("datetime64[D]")
    a = _sim(d[:3], [50.0, 55.0, 60.5])
    flat = _sim(d[3:], [50.0, 50.0, 50.0])
    dates, nav = chain([a])
    np.testing.assert_allclose(nav, a.nav)
    np.testing.assert_array_equal(dates, a.dates)
    _, nav2 = chain([a, flat])
    assert nav2[-1] == pytest.approx(60.5)  # cash neither gains nor loses


# --- review round 2: chaining charges, whole-span benchmark, forward-fill once, train invariants ----
SELL_RATE = PARAMS.sell_fee + PARAMS.sell_tax + PARAMS.slippage


def test_chain_charges_the_sell_cost_of_the_holdings_left_at_a_boundary():  # R4
    d = np.busday_offset("2022-01-03", np.arange(6), roll="forward").astype("datetime64[D]")
    a = _sim(d[:3], [100.0, 110.0, 121.0], cash=[100.0, 50.0, 60.0])  # 61 of holdings at its last session
    b = _sim(d[3:], [100.0, 100.0, 120.0], cash=[100.0, 100.0, 120.0])
    level = 121.0 - SELL_RATE * 61.0
    dates, nav = chain([a, b])
    np.testing.assert_allclose(nav, [100.0, 110.0, 121.0, level, level, level * 1.2])
    np.testing.assert_array_equal(dates, d)
    # the same charge is in the chained traded / costs arrays (the liquidation sells 61)
    c = chain_sim([a, b])
    assert c.costs[3] == pytest.approx(SELL_RATE * 61.0) and c.traded[3] == pytest.approx(61.0 / 2)
    assert c.costs[:3].sum() == 0 and c.costs[4:].sum() == 0
    # the last window is not liquidated; an all-cash window is chained unchanged
    assert chain([b, a])[1][-1] == pytest.approx(120.0 * 1.21)  # all-cash first, the last window carries on


def test_chain_scales_the_later_windows_costs_and_traded_to_the_chained_nav():  # R3
    d = np.busday_offset("2022-01-03", np.arange(6), roll="forward").astype("datetime64[D]")
    a = _sim(d[:3], [100.0, 110.0, 110.0])  # all cash: level 110 for the next window
    b = dataclasses.replace(
        _sim(d[3:], [100.0, 100.0, 100.0]),
        traded=np.array([0.0, 10.0, 0.0]), costs=np.array([0.0, 1.0, 0.0]),
        gross=np.array([0.0, 0.5, 0.5]), n_names=np.array([0.0, 3.0, 3.0]),
    )  # fmt: skip
    c = chain_sim([a, b])
    np.testing.assert_allclose(c.traded, [0, 0, 0, 0, 11.0, 0])
    np.testing.assert_allclose(c.costs, [0, 0, 0, 0, 1.1, 0])
    np.testing.assert_allclose(c.gross, [0, 0, 0, 0, 0.5, 0.5])
    np.testing.assert_allclose(c.n_names, [0, 0, 0, 0, 3, 3])


def _bench_ctx(panel, bench):
    return make_ctx(dataclasses.replace(panel, bench=bench))


def test_the_oos_benchmark_is_the_index_over_the_whole_chained_span(panel):  # R4
    rng = np.random.default_rng(2)
    bench = 1000.0 * np.cumprod(1 + 0.01 * rng.standard_normal(len(panel.dates)))
    ctx = _bench_ctx(panel, bench)
    out = run(ctx, 0, THRESHOLDS, SMALL)
    tuned, _ = folds(panel.dates, 0, SMALL)
    lo, hi = tuned[0].test[0], tuned[-1].test[1]
    dates, nav = out.oos_bench
    np.testing.assert_array_equal(dates, panel.dates[lo : hi + 1])
    assert nav[0] == pytest.approx(SMALL.nav0)
    assert nav[-1] / nav[0] - 1 == pytest.approx(bench[hi] / bench[lo] - 1)  # no boundary return is lost
    for v in VARIANTS:
        o = oos(out.folds[v], out.oos_bench, SMALL)
        assert o.metrics["vnindex"]["total_return"] == pytest.approx(bench[hi] / bench[lo] - 1)
        assert o.bench[0] == pytest.approx(SMALL.nav0) and len(o.bench) == len(o.portfolio.nav)


def test_oos_metrics_carry_the_simulator_keys_on_the_chained_series(wf):  # R3
    keys = {"sharpe", "annual_return", "total_return", "volatility", "max_drawdown", "turnover", "cost_drag",
            "avg_gross", "avg_names", "hit_rate", "sessions"}  # fmt: skip
    for v in VARIANTS:
        o = oos(wf.folds[v], wf.oos_bench, SMALL)
        assert keys <= set(o.metrics["portfolio"]) and keys <= set(o.metrics["equal_weight"])
        n = sum(len(fr.test.nav) for fr in wf.folds[v])
        assert o.metrics["portfolio"]["sessions"] == n - 1 == len(o.portfolio.nav) - 1
        assert o.metrics["equal_weight"]["avg_gross"] == pytest.approx(np.mean(o.equal_weight.gross))
        assert o.metrics["portfolio"]["avg_names"] == pytest.approx(np.mean(o.portfolio.n_names))


def test_the_benchmark_is_filled_once_over_the_full_series(panel, plan):  # R9
    bench = np.array(panel.bench, dtype=float)
    fold = plan[0][1]
    t0 = fold.test[0]
    bench[t0] = np.nan  # the index is missing on a test start
    for fr in run_fold(_bench_ctx(panel, bench), fold, THRESHOLDS, SMALL).values():
        assert fr.bench_nav[0] == pytest.approx(SMALL.nav0)  # carried from the session before the window
        assert fr.bench_nav[1] == pytest.approx(SMALL.nav0 * bench[t0 + 1] / bench[t0 - 1])
        assert np.all(np.isfinite(fr.bench_nav)) and np.isfinite(fr.bench_metrics["sharpe"])


def test_train_simulations_are_checked_for_invariants_and_returned(ctx, plan, monkeypatch):  # R7
    fold = plan[0][1]
    assert all(fr.violations == () for fr in run_fold(ctx, fold, THRESHOLDS, SMALL).values())

    def train_only(res, inp, p=PARAMS):
        return ["planted"] if inp.end == fold.train[1] else []

    monkeypatch.setattr(pf_sim, "check_invariants", train_only)
    for fr in run_fold(ctx, fold, THRESHOLDS, SMALL).values():
        assert fr.violations and all("train" in v and "planted" in v for v in fr.violations)
        assert any(v.startswith("equal-weight") and "train" in v for v in fr.violations)
        # changed: a config is simulated only when its horizon has picks (was: every config of the grid)
        with_picks = {h for h, sel in fr.selections.items() if sel.picks}
        assert sum(v.startswith("train") for v in fr.violations) == sum(
            c.horizon in with_picks for c in grid(SMALL)
        )


def test_test_simulations_are_checked_for_invariants_too(ctx, plan, monkeypatch):  # R7
    fold = plan[0][1]
    bad_on_test = lambda res, inp, p=PARAMS: ["bad"] if inp.end == fold.test[1] else []  # noqa: E731
    monkeypatch.setattr(pf_sim, "check_invariants", bad_on_test)
    for fr in run_fold(ctx, fold, THRESHOLDS, SMALL).values():
        # changed: the family test simulations are checked too, so more than {test, equal-weight test}
        starts = {v.split(" (")[0].split(":")[0] for v in fr.violations}
        assert "test" in starts and "equal-weight test" in starts
        assert all("bad" in v and not v.startswith(("train", "equal-weight train")) for v in fr.violations)
