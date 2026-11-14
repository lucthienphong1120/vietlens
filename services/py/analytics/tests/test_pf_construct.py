"""pf_construct (T2): the pure construction / target-weight rules of the portfolio backtest.

DB-free, numpy only. `target_weights(score, eligible, held, c, beta, max_weight)` reads one decision column:
(S,) score, (S,) bool eligible, (S,) bool held. Hand examples use 6 eligible names A..F (indexes 0..5,
so symbol order == index order) with scores .6 .5 .4 .3 .2 .1, beta = 1.

Conventions the tests pin beyond the plan text:
  * `eligible` is passed consistent with the score (False wherever the score is NaN), as `simulate` will.
  * Symbol order for ties == index order (lower index is the earlier symbol).
  * `label()` of a topk with buffer 1 is not pinned; the others are the plan's examples.
"""

import dataclasses

import numpy as np
import pytest

from horsemoon_analytics.pf_construct import (
    EQUAL_WEIGHT,
    METHODS,
    Construction,
    book_size,
    target_weights,
    validate,
)

A, B, C, D, E, F = range(6)
SCORE6 = np.array([0.6, 0.5, 0.4, 0.3, 0.2, 0.1])
NONE_HELD = np.zeros(6, dtype=bool)

TOPK2 = Construction("topk", k=2)
EXCL4 = Construction("exclude_bottom", q=0.4)
TILT5 = Construction("tilt", f=0.5, lam=1.0)


def _held(*idx, size=6):
    h = np.zeros(size, dtype=bool)
    h[list(idx)] = True
    return h


def _w(c, score=SCORE6, *, eligible=None, held=None, beta=1.0, cap=1.0):
    score = np.asarray(score, dtype=float)
    if eligible is None:
        eligible = np.isfinite(score)
    if held is None:
        held = np.zeros(len(score), dtype=bool)
    return target_weights(score, np.asarray(eligible, dtype=bool), held, c, beta, cap)


def _book(w):
    return set(np.flatnonzero(w > 0).tolist())


# --- the dataclass ------------------------------------------------------------------------------
def test_methods_equal_weight_and_labels():
    assert METHODS == ("topk", "exclude_bottom", "tilt")
    assert Construction("exclude_bottom") == EQUAL_WEIGHT
    assert EQUAL_WEIGHT.q == 0.0 and EQUAL_WEIGHT.buffer == 1.0
    assert Construction("topk", k=20, buffer=2.0).label() == "topk k=20 b=2"
    assert Construction("exclude_bottom", q=0.2).label() == "exclude_bottom q=0.2"
    assert Construction("tilt", f=0.3, lam=1.0).label() == "tilt f=0.3 lam=1"
    validate(EQUAL_WEIGHT)


def test_construction_is_frozen_and_ordered_by_method_then_fields():
    c = Construction("topk", k=20)
    with pytest.raises(dataclasses.FrozenInstanceError):
        c.k = 3  # type: ignore[misc]
    assert Construction("exclude_bottom", q=0.2) < Construction("topk", k=20)  # method name first
    assert Construction("topk", k=20) < Construction("topk", k=30)
    assert Construction("topk", k=20) < Construction("topk", k=20, buffer=2.0)
    assert sorted([Construction("tilt", f=0.5), Construction("topk", k=1)])[0].method == "tilt"


# --- hand examples (6 names A..F, beta 1) ------------------------------------------------------------
def test_topk_holds_the_k_best_at_beta_over_k():
    w = _w(TOPK2)
    assert w.shape == (6,)
    assert w == pytest.approx([0.5, 0.5, 0, 0, 0, 0])
    assert w.sum() == pytest.approx(1.0)


def test_exclude_bottom_drops_the_bottom_fraction_and_weights_the_rest_equally():
    assert _w(EXCL4) == pytest.approx([0.25, 0.25, 0.25, 0.25, 0, 0])  # floor(2.4) = 2 dropped
    capped = _w(EXCL4, cap=0.05)
    assert capped == pytest.approx([0.05, 0.05, 0.05, 0.05, 0, 0])
    assert capped.sum() == pytest.approx(0.2)  # 0.8 stays in cash, not redistributed


def test_tilt_weights_the_top_fraction_by_centred_rank_1_5_1_0_5_over_3():
    w = _w(TILT5)  # m = ceil(3) = 3, u = (.5, 0, -.5), w = (1 + u) / 3
    assert w == pytest.approx([0.5, 1 / 3, 1 / 6, 0, 0, 0])
    assert w[A] / w[C] == pytest.approx(3.0)  # lam = 1: best weighs 3x the worst
    assert w.sum() == pytest.approx(1.0)


def test_tilt_follows_the_score_not_the_index_order():
    score = np.array([0.1, 0.4, 0.6, 0.2, 0.5, 0.3])  # ranks: C(2) first, E(4), B(1)
    w = _w(TILT5, score)
    assert w[2] == pytest.approx(0.5) and w[4] == pytest.approx(1 / 3) and w[1] == pytest.approx(1 / 6)
    assert _book(w) == {1, 2, 4}


def test_tilt_with_lam_zero_is_equal_weight_inside_the_book():
    w = _w(Construction("tilt", f=0.5, lam=0.0))
    assert w == pytest.approx([1 / 3, 1 / 3, 1 / 3, 0, 0, 0])


def test_equal_weight_construction_holds_every_eligible_name_equally():
    w = _w(EQUAL_WEIGHT)
    assert w == pytest.approx([1 / 6] * 6)
    sparse = _w(EQUAL_WEIGHT, [0.6, np.nan, 0.4, np.nan, 0.2, 0.1])
    assert sparse == pytest.approx([0.25, 0, 0.25, 0, 0.25, 0.25])


def test_beta_scales_the_book_and_zero_beta_is_empty():
    assert _w(TILT5, beta=0.6) == pytest.approx(0.6 * _w(TILT5))
    assert _w(EXCL4, beta=0.6).sum() == pytest.approx(0.6)
    for c in (TOPK2, EXCL4, TILT5):
        assert not _w(c, beta=0.0).any()


# --- Outcome table: sizes, caps, small books ---------------------------------------------------------
def test_no_eligible_name_gives_an_empty_book():
    nan = np.full(6, np.nan)
    for c in (TOPK2, EXCL4, TILT5, EQUAL_WEIGHT, Construction("topk", k=2, buffer=2.0)):
        w = _w(c, nan)
        assert w.shape == (6,) and not w.any(), c
        # finite scores but nothing eligible (no ADV / price) is the same
        assert not _w(c, SCORE6, eligible=np.zeros(6, dtype=bool), held=_held(A, B)).any(), c
        assert book_size(c, 0) == 0


def test_one_eligible_name_gives_a_one_name_book_for_every_method():
    score = np.array([np.nan, np.nan, 0.3, np.nan, np.nan, np.nan])
    for c in (TOPK2, EXCL4, TILT5, EQUAL_WEIGHT):
        w = _w(c, score, beta=0.8, cap=1.0)
        assert _book(w) == {2} and w[2] == pytest.approx(0.8), c  # tilt: u = 0
        assert _w(c, score, beta=0.8, cap=0.05)[2] == pytest.approx(0.05), c  # min(beta, cap)
        assert book_size(c, 1) == 1


def test_topk_with_fewer_than_k_names_is_not_concentrated():
    c = Construction("topk", k=4)
    w = _w(c, [0.6, np.nan, 0.4, np.nan, np.nan, np.nan], cap=1 / 4)
    assert _book(w) == {0, 2}
    assert w[0] == w[2] == pytest.approx(0.25)  # min(beta / n = .5, 1/k), the rest is cash
    assert w.sum() == pytest.approx(0.5)
    assert book_size(c, 2) == 2 and book_size(c, 9) == 4


def test_a_small_universe_is_capped_at_max_weight_and_the_rest_is_cash():
    eq = _w(EXCL4, cap=0.05)
    assert eq.max() == pytest.approx(0.05) and eq.sum() < 1.0
    tilt = _w(TILT5, cap=0.2)
    assert tilt == pytest.approx([0.2, 0.2, 1 / 6, 0, 0, 0])  # only weights above the cap are cut
    assert tilt.sum() == pytest.approx(0.2 + 0.2 + 1 / 6)  # cut weight is not redistributed


def test_book_size_uses_the_exact_fraction_0_3_of_10_is_3():
    assert book_size(Construction("tilt", f=0.3, lam=1.0), 10) == 3
    # floats that land just past an integer: 0.28 * 25 = 7.000000000000001, 0.58 * 50 = 28.999999999999996
    assert book_size(Construction("tilt", f=0.28, lam=1.0), 25) == 7
    assert book_size(Construction("exclude_bottom", q=0.58), 50) == 50 - 29
    assert book_size(Construction("exclude_bottom", q=0.7), 90) == 90 - 63
    w = _w(Construction("tilt", f=0.3, lam=1.0), np.linspace(1, 0, 10))
    assert int((w > 0).sum()) == 3
    w2 = _w(Construction("exclude_bottom", q=0.3), np.linspace(1, 0, 10))
    assert int((w2 > 0).sum()) == 7


def test_book_size_per_method():
    assert book_size(TOPK2, 6) == 2 and book_size(Construction("topk", k=9), 6) == 6
    assert book_size(EXCL4, 6) == 4 and book_size(EQUAL_WEIGHT, 6) == 6
    assert book_size(TILT5, 6) == 3 and book_size(TILT5, 7) == 4  # ceil
    assert book_size(Construction("tilt", f=0.1, lam=1.0), 3) == 1  # at least one
    assert book_size(Construction("exclude_bottom", q=0.99), 3) == 1  # floor(2.97) = 2 -> m = 1
    assert book_size(Construction("exclude_bottom", q=0.99), 3) >= 1


def test_ties_at_the_cutoff_go_to_the_earlier_symbol():
    score = np.array([0.9, 0.5, 0.5, 0.5, 0.1, 0.0])
    assert _book(_w(TOPK2, score)) == {0, 1}
    assert _book(_w(Construction("exclude_bottom", q=0.5), score)) == {0, 1, 2}
    rev = _w(Construction("exclude_bottom", q=0.5), score[::-1].copy())
    assert _book(rev) == {5, 2, 3}  # reversed: .9 first, then the tied .5s by index
    t = _w(TILT5, score)
    assert _book(t) == {0, 1, 2} and t[1] > t[2]  # ordinal ranks: the earlier symbol ranks higher


def test_nan_scores_are_ignored_by_ranking_and_never_held():
    score = np.array([np.nan, 0.5, np.nan, 0.4, 0.3, 0.2])
    w = _w(TOPK2, score)
    assert _book(w) == {1, 3}
    assert not np.isnan(w).any()
    e = _w(EXCL4, score)  # n = 4 -> drop floor(1.6) = 1 -> m = 3
    assert _book(e) == {1, 3, 4} and e[[0, 2, 5]].tolist() == [0, 0, 0]
    t = _w(TILT5, score)  # m = ceil(2) = 2: p = 1 -> u = .5, p = 2 -> u = -.5 -> weights .75, .25
    assert t[1] == pytest.approx(0.75) and t[3] == pytest.approx(0.25)


def test_ineligible_names_with_a_finite_score_are_skipped():
    elig = np.array([False, True, True, True, True, True])  # A has the best score but no ADV / price
    w = _w(TOPK2, eligible=elig)
    assert _book(w) == {1, 2}


# --- the rank buffer -------------------------------------------------------------------------------
def test_buffer_keeps_a_holding_ranked_within_b_times_the_cutoff_and_sells_one_beyond_it():
    buf = Construction("topk", k=2, buffer=2.0)  # limit floor(2 * 2) = 4
    w = _w(buf, held=_held(C, F))
    assert w == pytest.approx([0.5, 0, 0.5, 0, 0, 0])  # C (r3) kept, F (r6) sold, A takes the open slot
    assert w[F] == 0
    assert _w(TOPK2, held=_held(C, F)) == pytest.approx([0.5, 0.5, 0, 0, 0, 0])  # no buffer: {A, B}


def test_buffer_cutoff_is_inclusive_at_floor_b_times_m():
    buf = Construction("topk", k=2, buffer=2.0)
    assert _book(_w(buf, held=_held(D))) == {A, D}  # r4 = limit: kept
    assert _book(_w(buf, held=_held(E))) == {A, B}  # r5 > limit: sold, top-2 enter
    b15 = Construction("topk", k=2, buffer=1.5)  # floor(3.0) = 3
    assert _book(_w(b15, held=_held(C))) == {A, C}
    assert _book(_w(b15, held=_held(D))) == {A, B}


def test_new_names_enter_only_past_the_cutoff_inside_the_top_m():
    buf = Construction("topk", k=3, buffer=2.0)
    w = _w(buf, held=_held(D, E))  # both inside limit 6; one slot left: the best non-held name, A
    assert _book(w) == {A, D, E}
    assert w[B] == 0 and w[C] == 0  # B and C are not skipped over in favour of weaker names: only 1 slot


def test_a_held_name_without_a_score_is_sold_even_inside_the_buffer():
    buf = Construction("topk", k=2, buffer=2.0)
    score = np.array([0.6, np.nan, 0.4, 0.3, 0.2, 0.1])  # B held, score lost
    w = _w(buf, score, held=_held(B, C))
    assert w[B] == 0
    assert _book(w) == {A, C}  # C (r2) kept, slot to A


def test_a_held_name_that_leaves_the_universe_or_loses_its_adv_is_sold():
    buf = Construction("topk", k=2, buffer=2.0)
    elig = np.array([True, True, True, True, True, True])
    elig[C] = False  # finite score, but out of the universe / NaN ADV
    w = _w(buf, eligible=elig, held=_held(C, B))
    assert w[C] == 0
    assert _book(w) == {A, B}  # B (r2 among eligible) kept, slot to A
    # and a name that is not eligible does not take a rank away from the others
    w2 = _w(TOPK2, eligible=elig)
    assert _book(w2) == {A, B}
    w3 = _w(Construction("topk", k=3), eligible=elig)
    assert _book(w3) == {A, B, D}


def test_when_more_holdings_qualify_than_the_book_holds_the_best_ranked_are_kept():
    buf = Construction("topk", k=2, buffer=3.0)  # limit 6: A, B, C all qualify, m = 2
    w = _w(buf, held=_held(A, B, C))
    assert _book(w) == {A, B} and w.sum() == pytest.approx(1.0)
    w2 = _w(buf, held=_held(C, D, E))  # three qualifying holdings, none ranked in the top 2
    assert _book(w2) == {C, D}  # best two of them; A and B (not held) do not enter
    assert w2[C] == w2[D] == pytest.approx(0.5)


def test_buffer_1_gives_the_same_book_as_no_buffer():
    rng = np.random.default_rng(3)
    for c in (TOPK2, EXCL4, TILT5):
        base = _w(c)
        for _ in range(5):
            held = rng.random(6) < 0.5
            assert np.array_equal(_w(dataclasses.replace(c, buffer=1.0), held=held), base), (c, held)


def test_buffer_works_on_every_method():
    tilt = Construction("tilt", f=0.5, lam=1.0, buffer=1.5)  # m = 3, limit floor(4.5) = 4
    w = _w(tilt, held=_held(D))
    assert _book(w) == {A, B, D}
    # positions inside the book: A, B, D
    assert w[[A, B, D]] == pytest.approx([0.5, 1 / 3, 1 / 6])
    excl = Construction("exclude_bottom", q=0.5, buffer=1.5)  # m = 3
    w2 = _w(excl, held=_held(D))
    assert _book(w2) == {A, B, D} and w2[A] == pytest.approx(1 / 3)
    assert w2[C] == 0


# --- the output contract ---------------------------------------------------------------------------
@pytest.mark.parametrize("c", [TOPK2, EXCL4, TILT5, EQUAL_WEIGHT, Construction("topk", k=3, buffer=2.0)])
def test_weights_are_non_negative_finite_and_sum_to_beta_when_uncapped(c):
    rng = np.random.default_rng(11)
    for _ in range(20):
        score = rng.normal(size=30)
        score[rng.random(30) < 0.2] = np.nan
        held = rng.random(30) < 0.3
        w = _w(c, score, held=held, beta=0.7, cap=1.0)
        assert w.shape == (30,) and np.isfinite(w).all() and (w >= 0).all()
        assert not w[np.isnan(score)].any()
        n = int(np.isfinite(score).sum())
        assert w.sum() == pytest.approx(0.7)  # n >= 20 > k: always a full book
        assert int((w > 0).sum()) == book_size(c, n)


@pytest.mark.parametrize("c", [TOPK2, EXCL4, TILT5, Construction("topk", k=3, buffer=2.0)])
def test_the_cap_binds_every_weight_and_never_adds_weight(c):
    rng = np.random.default_rng(5)
    score = rng.normal(size=40)
    held = rng.random(40) < 0.3
    full = _w(c, score, held=held, cap=1.0)
    capped = _w(c, score, held=held, cap=0.02)
    assert capped.max() <= 0.02 + 1e-12
    assert capped == pytest.approx(np.minimum(full, 0.02))


def test_target_weights_is_pure_same_inputs_same_output_and_inputs_untouched():
    rng = np.random.default_rng(9)
    score = rng.normal(size=25)
    score[[3, 7]] = np.nan
    eligible = np.isfinite(score)
    held = rng.random(25) < 0.4
    s0, e0, h0 = score.copy(), eligible.copy(), held.copy()
    for c in (TOPK2, EXCL4, TILT5, Construction("topk", k=4, buffer=2.0)):
        w1 = target_weights(score, eligible, held, c, 0.9, 0.2)
        w2 = target_weights(score, eligible, held, c, 0.9, 0.2)
        assert np.array_equal(w1, w2)
        assert np.array_equal(score, s0, equal_nan=True)
        assert np.array_equal(eligible, e0) and np.array_equal(held, h0)
        assert score.dtype == s0.dtype and eligible.dtype == bool and held.dtype == bool
        assert not np.shares_memory(w1, score) and not np.shares_memory(w1, held)
        w1[:] = -1  # mutating a result must not change a later call
        assert np.array_equal(target_weights(score, eligible, held, c, 0.9, 0.2), w2)


def test_the_book_does_not_depend_on_names_outside_the_decision_column():
    # only the (S,) column is an input: an unrelated ineligible name with a huge score changes nothing
    score = np.append(SCORE6, 99.0)
    elig = np.append(np.ones(6, dtype=bool), False)
    w = _w(TOPK2, score, eligible=elig, held=np.zeros(7, dtype=bool))
    assert w[:6] == pytest.approx(_w(TOPK2)) and w[6] == 0


# --- validation ------------------------------------------------------------------------------------
BAD = [
    (Construction("momentum"), "method"),
    (Construction("topk", k=0), r"\bk\b"),
    (Construction("topk", k=-3), r"\bk\b"),
    (Construction("exclude_bottom", q=-0.1), r"\bq\b"),
    (Construction("exclude_bottom", q=1.0), r"\bq\b"),
    (Construction("tilt", f=0.0, lam=1.0), r"\bf\b"),
    (Construction("tilt", f=1.5, lam=1.0), r"\bf\b"),
    (Construction("tilt", f=0.5, lam=2.0), "lam"),
    (Construction("tilt", f=0.5, lam=-0.1), "lam"),
    (Construction("topk", k=2, buffer=0.9), "buffer"),
    (Construction("exclude_bottom", q=0.2, buffer=0.0), "buffer"),
    (Construction("topk", k=2, buffer=float("nan")), "buffer"),  # review R6
    (Construction("topk", k=2, buffer=float("inf")), "buffer"),
    (Construction("topk", k=2.5), r"\bk\b"),
    (Construction("topk", k=True), r"\bk\b"),
]


@pytest.mark.parametrize(("c", "field"), BAD)
def test_constructions_with_bad_parameters_raise(c, field):
    with pytest.raises(ValueError, match=field):
        validate(c)
    with pytest.raises(ValueError, match=field):
        _w(c)


def test_boundary_parameters_are_valid():
    for c in (
        Construction("exclude_bottom", q=0.0),
        Construction("exclude_bottom", q=0.999),
        Construction("tilt", f=1.0, lam=0.0),
        Construction("tilt", f=0.01, lam=1.999),
        Construction("topk", k=1, buffer=1.0),
    ):
        validate(c)
    assert _w(Construction("tilt", f=1.0, lam=0.0)) == pytest.approx([1 / 6] * 6)
