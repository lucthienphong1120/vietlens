"""paper (T3 pure paper book, T4 feedback rule) of task 2026-11-12-add-factor-cycle-memory-...

Interpretation 1 = B: the paper book trades the frozen fold's own picks, scored exactly as
pf_walkforward.run_fold scores that fold's test window, extended forward to later sessions.

Signatures the coder must follow (module `horsemoon_analytics.paper`; positions are indexes into
`ctx.panel.dates`, `lo`/`hi` inclusive):

    FEEDBACK_SESSIONS = 60  # PROVISIONAL

    ensemble_score(panel, factors, series, picks, horizon, lo, hi, p=PARAMS) -> (score, skipped)
        picks    : sequence of (factor_name, direction) - the frozen fold's picks at `horizon`
        score    : (S, T) float array, NaN outside positions lo..hi; inside, the very array
                   `factor_ensemble.scores(panel, sel, series, factors, (p.suitability_sessions,), p)[win][0]`
                   gives for a Selection with those picks (weights = lagged suitability, centred ranks)
        skipped  : list[str] of pick names missing from `factors` (they are left out and named)

    run_book(ctx, score, lo, hi, choice, use_regime, p=PARAMS) -> Book
        ctx      : pf_walkforward.Context;  choice : pf_walkforward.Config | None (None = equal-weight book)
        Book (dataclass) attributes:
            dates (datetime64[D] array, lo..hi), nav, ew_nav, bench_nav (float arrays, length hi-lo+1;
            bench_nav = VNINDEX forward-filled over the full series, scaled to p.nav0 at lo),
            violations: list[str]  (pf_sim.check_invariants on both sims),
            rows: list[dict], one per session, keys
                d (datetime.date), nav, ew_nav, bench_nav, cash, gross, n_names (python numbers),
                holdings {symbol: cumulative shares at that session's close},
                orders [{"symbol", "side", "shares", "price"}] (fills of that session),
                targets {symbol: shares} | None  (SimResult.final_targets, only on the last row, else None)

    feedback(series, members_today, dates, pos, last_validated, n) -> list[dict]
        series         : {factor: object with .rank_ic = {horizon: (T,) array}} (FactorSeries)
        members_today  : sequence of (factor, horizon, direction)
        dates          : (T,) datetime64[D];  pos : session index being judged
        last_validated : {factor: datetime.date | None}
        one dict per member: factor, horizon, direction, realized, flagged
            realized = factor_ensemble.suitability(rank_ic[h], h, n)[pos] * direction
            flagged  = realized < 0 and (last_validated is None or last_validated < dates[pos - n])
"""

import dataclasses
import datetime as dt

import numpy as np
import pf_synth
import pytest

from horsemoon_analytics import paper, pf_sim
from horsemoon_analytics.factor_dsl import parse
from horsemoon_analytics.factor_ensemble import scores
from horsemoon_analytics.factor_eval import THRESHOLDS
from horsemoon_analytics.factor_select import series_all
from horsemoon_analytics.pf_construct import Construction
from horsemoon_analytics.pf_market import bench_filled, market_info
from horsemoon_analytics.pf_params import PARAMS
from horsemoon_analytics.pf_sim import SimInput, adv, limit_flags
from horsemoon_analytics.pf_walkforward import Config, Context, folds, run_fold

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
)
EXPRS = {"fnet": "$fnet", "negfnet": "-$fnet", "noise_pe": "$pe", "noise_pb": "$pb", "const": "$fnet * 0 + 1"}
CFG = Config(Construction("topk", k=10, buffer=1.0), 10, 10)


def make_ctx(panel, p=SMALL) -> Context:
    factors = {k: parse(v) for k, v in EXPRS.items()}
    ex = pf_synth.exchanges(panel)
    close = panel.fields["close"]
    ceiling, floor = limit_flags(close, ex, p)
    return Context(
        panel=panel, factors=factors, series=series_all(panel, factors, p), info=market_info(panel, p),
        exchange=ex, adv=adv(panel.fields["value"], p), ceiling=ceiling, floor=floor, close_ff=close.copy(),
    )  # fmt: skip


def sim_input(ctx, score, lo, hi) -> SimInput:
    f = ctx.panel.fields
    return SimInput(
        dates=ctx.panel.dates, symbols=tuple(ctx.panel.symbols), close=f["close"], close_ff=ctx.close_ff,
        volume=f["volume"], adv=ctx.adv, ceiling=ctx.ceiling, floor=ctx.floor, score=score,
        exposure=ctx.info.exposure, start=lo, end=hi,
    )  # fmt: skip


def same(a, b):
    np.testing.assert_allclose(np.asarray(a, float), np.asarray(b, float), rtol=0, atol=0, equal_nan=True)


@pytest.fixture(scope="module")
def panel():
    return pf_synth.make_panel(n_symbols=60, n_dates=520, seed=3)


@pytest.fixture(scope="module")
def ctx(panel):
    return make_ctx(panel)


@pytest.fixture(scope="module")
def fold1(ctx):
    """Tuned fold 1: it chooses topk h=10 R=10 on this panel, with fnet picked at h=10."""
    tuned, _ = folds(ctx.panel.dates, 0, SMALL)
    fold = tuned[1]
    return fold, run_fold(ctx, fold, THRESHOLDS, SMALL)


def picks_of(fr, h):
    return [(pk.name, pk.direction) for pk in fr.selections[h].picks]


# --- T3: ensemble_score ---------------------------------------------------------------------------
def test_ensemble_score_of_the_frozen_picks_equals_the_walk_forwards_own_test_window_score(ctx, fold1):
    fold, out = fold1
    fr = out[False]
    h = fr.choice.horizon
    picks = picks_of(fr, h)
    assert picks  # non-vacuous
    lo, hi = fold.test
    score, skipped = paper.ensemble_score(ctx.panel, ctx.factors, ctx.series, picks, h, lo, hi, SMALL)
    assert skipped == []
    win = SMALL.suitability_sessions
    expected = scores(ctx.panel, fr.selections[h], ctx.series, ctx.factors, (win,), SMALL)[win][0]
    assert np.isfinite(expected[:, lo : hi + 1]).any()
    same(score[:, lo : hi + 1], expected[:, lo : hi + 1])
    assert np.isnan(score[:, :lo]).all()
    assert np.isnan(score[:, hi + 1 :]).all()


def test_ensemble_score_extends_forward_with_the_same_rule(ctx, fold1):
    fold, out = fold1
    fr = out[False]
    h = fr.choice.horizon
    picks = picks_of(fr, h)
    lo, hi = fold.test
    later = hi + 30
    score, _ = paper.ensemble_score(ctx.panel, ctx.factors, ctx.series, picks, h, lo, later, SMALL)
    win = SMALL.suitability_sessions
    expected = scores(ctx.panel, fr.selections[h], ctx.series, ctx.factors, (win,), SMALL)[win][0]
    same(score[:, lo : later + 1], expected[:, lo : later + 1])
    assert np.isfinite(score[:, hi + 1 : later + 1]).any()


def test_ensemble_score_names_a_pick_that_is_not_in_the_library(ctx):
    picks = [("fnet", 1), ("GONE", 1)]
    score, skipped = paper.ensemble_score(ctx.panel, ctx.factors, ctx.series, picks, 10, 300, 330, SMALL)
    assert skipped == ["GONE"]
    only, _ = paper.ensemble_score(ctx.panel, ctx.factors, ctx.series, [("fnet", 1)], 10, 300, 330, SMALL)
    same(score, only)


def test_ensemble_score_data_after_the_session_never_changes_that_session_score(panel):
    t = 350
    changed = pf_synth.with_changes_after(panel, t, np.random.default_rng(11))
    a, b = make_ctx(panel), make_ctx(changed)
    kw = dict(picks=[("fnet", 1)], horizon=10, lo=300, hi=400, p=SMALL)
    sa, _ = paper.ensemble_score(a.panel, a.factors, a.series, **kw)
    sb, _ = paper.ensemble_score(b.panel, b.factors, b.series, **kw)
    assert np.isfinite(sa[:, 300 : t + 1]).any()
    same(sa[:, 300 : t + 1], sb[:, 300 : t + 1])


# --- T3: run_book ---------------------------------------------------------------------------------
def test_run_book_reproduces_the_walk_forwards_test_window_book(ctx, fold1):
    fold, out = fold1
    for v, fr in out.items():
        h = fr.choice.horizon
        lo, hi = fold.test
        score, _ = paper.ensemble_score(ctx.panel, ctx.factors, ctx.series, picks_of(fr, h), h, lo, hi, SMALL)
        book = paper.run_book(ctx, score, lo, hi, fr.choice, v, SMALL)
        same(book.nav, fr.test.nav)
        same(book.ew_nav, fr.ew_test.nav)
        same(book.bench_nav, fr.bench_nav)
        assert book.violations == []


def test_run_book_nav_equals_simulate_over_the_same_days(ctx):
    lo, hi = 300, 360
    score, _ = paper.ensemble_score(ctx.panel, ctx.factors, ctx.series, [("fnet", 1)], 10, lo, hi, SMALL)
    book = paper.run_book(ctx, score, lo, hi, CFG, False, SMALL)
    ref = pf_sim.simulate(
        sim_input(ctx, score, lo, hi), CFG.construction, CFG.rebalance_every, use_regime=False, p=SMALL
    )
    same(book.nav, ref.nav)
    assert len(book.rows) == hi - lo + 1 == len(book.nav)
    same([r["nav"] for r in book.rows], ref.nav)
    assert book.rows[0]["d"] == ctx.panel.dates[lo].astype("datetime64[D]").item()
    assert book.dates[0] == ctx.panel.dates[lo] and book.dates[-1] == ctx.panel.dates[hi]
    # bench: forward-filled VNINDEX scaled to nav0 at the first session
    b = bench_filled(np.asarray(ctx.panel.bench, float))[lo : hi + 1]
    same(book.bench_nav, SMALL.nav0 * b / b[0])
    assert book.rows[0]["bench_nav"] == pytest.approx(SMALL.nav0)


def test_run_book_first_paper_buy_lands_at_start_plus_one(ctx):
    lo, hi = 300, 330
    score, _ = paper.ensemble_score(ctx.panel, ctx.factors, ctx.series, [("fnet", 1)], 10, lo, hi, SMALL)
    book = paper.run_book(ctx, score, lo, hi, CFG, False, SMALL)
    assert book.rows[0]["orders"] == [] and book.rows[0]["holdings"] == {}
    assert book.rows[0]["nav"] == pytest.approx(SMALL.nav0)
    first = book.rows[1]
    assert first["orders"] and all(o["side"] == "buy" for o in first["orders"])
    assert set(first["orders"][0]) >= {"symbol", "side", "shares", "price"}
    assert first["holdings"] == {o["symbol"]: o["shares"] for o in first["orders"]}


def test_run_book_with_no_choice_trades_the_equal_weight_book(ctx):
    lo, hi = 300, 360
    score, _ = paper.ensemble_score(ctx.panel, ctx.factors, ctx.series, [("fnet", 1)], 10, lo, hi, SMALL)
    book = paper.run_book(ctx, score, lo, hi, None, True, SMALL)
    ew = pf_sim.ew_benchmark(
        sim_input(ctx, np.full(ctx.panel.universe.shape, np.nan), lo, hi), ctx.panel.universe,
        SMALL.ew_rebalance, use_regime=True, p=SMALL,
    )  # fmt: skip
    same(book.nav, ew.nav)
    same(book.ew_nav, ew.nav)
    assert len(book.rows[-1]["holdings"]) > SMALL.grid_top_k[-1]  # the whole universe, not a top-k


def test_run_book_replaying_one_more_session_leaves_the_earlier_rows_unchanged(ctx):
    lo, hi = 300, 340
    s1, _ = paper.ensemble_score(ctx.panel, ctx.factors, ctx.series, [("fnet", 1)], 10, lo, hi, SMALL)
    s2, _ = paper.ensemble_score(ctx.panel, ctx.factors, ctx.series, [("fnet", 1)], 10, lo, hi + 1, SMALL)
    a = paper.run_book(ctx, s1, lo, hi, CFG, False, SMALL)
    b = paper.run_book(ctx, s2, lo, hi + 1, CFG, False, SMALL)
    assert len(b.rows) == len(a.rows) + 1

    def strip(r):
        return {k: v for k, v in r.items() if k != "targets"}

    assert [strip(r) for r in a.rows] == [strip(r) for r in b.rows[:-1]]


def test_run_book_targets_only_on_the_last_session_of_a_decision_day(ctx):
    lo = 300
    hi = lo + CFG.rebalance_every  # decision days are lo, lo + R, ...
    score, _ = paper.ensemble_score(ctx.panel, ctx.factors, ctx.series, [("fnet", 1)], 10, lo, hi, SMALL)
    book = paper.run_book(ctx, score, lo, hi, CFG, False, SMALL)
    assert all(r["targets"] is None for r in book.rows[:-1])
    last = book.rows[-1]["targets"]
    assert last and all(isinstance(k, str) and v > 0 for k, v in last.items())
    off = paper.run_book(ctx, score, lo, hi - 3, CFG, False, SMALL)
    assert off.rows[-1]["targets"] is None


# --- T4: feedback ---------------------------------------------------------------------------------
class _S:
    def __init__(self, rank_ic):
        self.rank_ic = rank_ic


T, H, N, POS = 220, 5, 20, 150
DATES = np.busday_offset("2019-01-01", np.arange(T), roll="forward").astype("datetime64[D]")
OLD = DATES[POS - N].astype("datetime64[D]").item() - dt.timedelta(days=30)
RECENT = DATES[POS - N + 5].astype("datetime64[D]").item()


def _series(known, later):
    """rank_ic rows <= POS-1-H are `known`; every later row (its label is not yet known at POS) is `later`."""
    x = np.full(T, later, float)
    x[: POS - H] = known
    return {"F": _S({H: x})}


def _fb(series, direction=1, validated=None, pos=POS):
    out = paper.feedback(series, [("F", H, direction)], DATES, pos, {"F": validated}, N)
    assert len(out) == 1
    return out[0]


def test_feedback_flags_a_member_with_negative_realized_rankic():
    r = _fb(_series(-0.05, -0.05))
    assert r["factor"] == "F" and r["horizon"] == H and r["direction"] == 1
    assert r["realized"] == pytest.approx(-0.05)
    assert r["flagged"] is True


def test_feedback_realized_is_direction_signed():
    pos = _fb(_series(0.05, 0.05), direction=1)
    neg = _fb(_series(0.05, 0.05), direction=-1)
    assert pos["realized"] == pytest.approx(0.05) and pos["flagged"] is False
    assert neg["realized"] == pytest.approx(-0.05) and neg["flagged"] is True


def test_feedback_uses_only_labels_known_by_the_session():
    base = _fb(_series(-0.05, 0.9))  # later labels are very positive but not yet known
    flipped = _fb(_series(-0.05, -0.9))
    assert base == flipped
    assert base["flagged"] is True
    good = _fb(_series(0.05, -0.9))  # and later negative labels cannot flag a healthy member
    assert good["flagged"] is False and good["realized"] == pytest.approx(0.05)


def test_feedback_label_landing_exactly_at_t_minus_h_does_not_count():
    s = _series(-0.05, 0.9)
    s["F"].rank_ic[H][POS - H] = 0.9  # row POS-H: its label is known only at POS+1
    s["F"].rank_ic[H][POS - H - 1] = -0.05  # row POS-1-H is the last usable one
    assert _fb(s)["realized"] == pytest.approx(-0.05)


def test_feedback_a_factor_validated_inside_the_cooldown_is_not_flagged():
    s = _series(-0.05, -0.05)
    inside = _fb(s, validated=RECENT)
    assert inside["realized"] == pytest.approx(-0.05) and inside["flagged"] is False
    assert _fb(s, validated=OLD)["flagged"] is True
    assert _fb(s, validated=None)["flagged"] is True


def test_feedback_without_enough_labels_is_not_flagged():
    r = _fb(_series(-0.05, -0.05), pos=H + 2)
    assert np.isnan(r["realized"]) and r["flagged"] is False


def test_feedback_reports_every_member_in_order():
    s = {"A": _S({5: np.full(T, -0.1), 10: np.full(T, 0.1)}), "B": _S({5: np.full(T, 0.1)})}
    out = paper.feedback(s, [("A", 5, 1), ("A", 10, 1), ("B", 5, -1)], DATES, POS, {}, N)
    assert [(r["factor"], r["horizon"]) for r in out] == [("A", 5), ("A", 10), ("B", 5)]
    assert [r["flagged"] for r in out] == [True, False, True]


def test_feedback_default_window_is_provisional_sixty():
    assert paper.FEEDBACK_SESSIONS == 60
