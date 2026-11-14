import json
from pathlib import Path

import pytest

from horsemoon_analytics.convergence import VerdictInputs, agreement, convergence, dissent, verdict
from horsemoon_analytics.early_score import early_score
from horsemoon_common.enums import Analyst, Flag, Regime, SectorPhase, Stage, Verdict

SNAPSHOT = Path(__file__).resolve().parents[4] / "apps" / "web" / "src" / "data" / "stocks.json"
A = list(Analyst)


def _scores(*vals):
    return dict(zip(A, vals, strict=True))


def test_convergence_default_weights_and_null_renormalised():
    s = _scores(88, 75, 100, 80, 100, 95)
    assert convergence(s) == round(0.25 * 88 + 0.15 * 75 + 0.2 * 100 + 0.15 * 80 + 0.1 * 100 + 0.15 * 95)
    s2 = _scores(80, None, 60, None, None, 70)
    assert convergence(s2) == round((0.25 * 80 + 0.2 * 60 + 0.15 * 70) / 0.6)
    assert convergence(_scores(None, None, None, None, None, None)) is None


def test_snapshot_convergence_within_one_point():
    if not SNAPSHOT.exists():
        pytest.skip("no snapshot")
    rows = json.loads(SNAPSHOT.read_text(encoding="utf-8"))
    errs = [abs(convergence(_scores(*r["scores"])) - r["convergence"]) for r in rows]
    assert max(errs) <= 1


def test_agreement_and_dissent():
    s = _scores(88, 30, 100, 80, 100, 95)
    c = convergence(s)
    assert agreement(s) == 5
    assert dissent(s, c) == [Analyst.FUND]


def _vi(**kw):
    base = dict(
        convergence=80,
        scores=_scores(80, 70, 80, 70, 70, 80),
        stage=Stage.BREAKOUT,
        flags=[],
        rr=2.5,
        regime=Regime.CONFIRMED_UPTREND,
        pivot_dist=0.02,
        vol_ratio20=1.5,
        previous=None,
    )
    base.update(kw)
    return VerdictInputs(**base)


@pytest.mark.parametrize(
    ("kw", "expected"),
    [
        ({}, Verdict.EARLY),
        (dict(flags=[Flag.RESTRICTED]), Verdict.OUT),
        (dict(convergence=44), Verdict.OUT),
        (dict(stage=Stage.WEAKENING), Verdict.OUT),
        (dict(scores=_scores(80, 70, 80, 70, 70, 29)), Verdict.OUT),
        (dict(regime=Regime.DOWNTREND), Verdict.ENTRY),
        (dict(regime=None), Verdict.ENTRY),  # unknown regime never grants early
        (dict(rr=1.9), Verdict.ENTRY),
        (dict(flags=[Flag.ILLIQUID]), Verdict.ENTRY),
        (dict(convergence=71, regime=Regime.UPTREND_PRESSURE), Verdict.ENTRY),
        (dict(stage=Stage.BASE_EARLY, pivot_dist=-0.03), Verdict.ENTRY),
        (dict(stage=Stage.BASE_EARLY, pivot_dist=-0.01, vol_ratio20=1.3), Verdict.EARLY),
        (dict(stage=Stage.EXTENDED, convergence=60), Verdict.PULLBACK),
        (dict(stage=Stage.NEAR_PIVOT, convergence=55, scores=_scores(55, 55, 55, 55, 55, 55)), Verdict.ENTRY),
        (dict(stage=Stage.SIDEWAYS, convergence=70), Verdict.WATCH),
    ],
)
def test_verdict_table(kw, expected):
    assert verdict(_vi(**kw)) is expected


def test_hysteresis_keeps_early_within_three_points():
    assert verdict(_vi(convergence=68, previous=Verdict.EARLY)) is Verdict.EARLY
    assert verdict(_vi(convergence=66, previous=Verdict.EARLY)) is Verdict.ENTRY
    assert verdict(_vi(convergence=68, previous=Verdict.ENTRY)) is Verdict.ENTRY


def test_early_score_max_100_and_components():
    full = early_score(
        pivot_dist=0.0,
        dryup=0.5,
        vol_ratio=2.0,
        rs_rating=95,
        rs_mom=95,
        phase=SectorPhase.IMPROVING,
        tightness=0.05,
        regime=Regime.CONFIRMED_UPTREND,
    )
    assert full == 100
    none = early_score(
        pivot_dist=None,
        dryup=None,
        vol_ratio=None,
        rs_rating=None,
        rs_mom=None,
        phase=None,
        tightness=None,
        regime=None,
    )
    assert none == 0
    mid = early_score(
        pivot_dist=-0.075,
        dryup=1.0,
        vol_ratio=1.0,
        rs_rating=60,
        rs_mom=60,
        phase=SectorPhase.LEADING,
        tightness=0.15,
        regime=Regime.CORRECTION,
    )
    assert mid == round(15 + 0 + 0 + 12 + 0 + 1)
