"""Convergence and the 5-level verdict (docs/10-analytics-methodology.md §6)."""

from __future__ import annotations

from dataclasses import dataclass

from horsemoon_common.enums import Analyst, Flag, Regime, Stage, Verdict

from .model_params import get

_weights = get("weights.default")
DEFAULT_WEIGHTS: dict[Analyst, float] = {
    Analyst.TECH: float(_weights["tech"]),
    Analyst.FUND: float(_weights["fund"]),
    Analyst.FLOW: float(_weights["flow"]),
    Analyst.MACRO: float(_weights["macro"]),
    Analyst.NEWS: float(_weights["news"]),
    Analyst.RISK: float(_weights["risk"]),
}
_early = get("verdict.early_min")
EARLY_MIN: dict[Regime, int | None] = {
    Regime.CONFIRMED_UPTREND: int(_early["confirmed"]),
    Regime.UPTREND_PRESSURE: int(_early["pressure"]),
    Regime.CORRECTION: int(_early["correction"]),
    Regime.DOWNTREND: None,
}
HYSTERESIS = int(get("verdict.hysteresis"))
POSITIVE, NEUTRAL = 60, 45  # tích cực ≥ 60 · trung lập 45–59 · tiêu cực < 45 (§1)
DISSENT = 25
ENTRY_STAGES = {Stage.BASE_EARLY, Stage.NEAR_PIVOT, Stage.BREAKOUT}


def convergence(
    scores: dict[Analyst, int | None], weights: dict[Analyst, float] = DEFAULT_WEIGHTS
) -> int | None:
    pairs = [(weights[a], s) for a, s in scores.items() if s is not None]
    total = sum(w for w, _ in pairs)
    if not pairs or total == 0:
        return None
    return int(round(sum(w * s for w, s in pairs) / total))


def agreement(scores: dict[Analyst, int | None]) -> int:
    return sum(1 for s in scores.values() if s is not None and s >= POSITIVE)


def dissent(scores: dict[Analyst, int | None], conv: int | None) -> list[Analyst]:
    if conv is None:
        return []
    return [a for a, s in scores.items() if s is not None and abs(s - conv) >= DISSENT]


@dataclass
class VerdictInputs:
    convergence: int | None
    scores: dict[Analyst, int | None]
    stage: Stage
    flags: list[Flag]
    rr: float | None
    regime: Regime | None
    pivot_dist: float | None
    vol_ratio20: float | None
    previous: Verdict | None


def _early_ok(x: VerdictInputs, threshold: int) -> bool:
    if x.convergence is None or x.convergence < threshold:
        return False
    if agreement(x.scores) < 4 or x.rr is None or x.rr < 2.0:
        return False
    if Flag.ILLIQUID in x.flags or Flag.FAILED_BREAKOUT in x.flags:
        return False
    if x.stage in (Stage.BREAKOUT, Stage.NEAR_PIVOT):
        return True
    return (
        x.stage is Stage.BASE_EARLY
        and x.pivot_dist is not None
        and x.pivot_dist >= -0.02
        and x.vol_ratio20 is not None
        and x.vol_ratio20 >= 1.3
    )


def verdict(x: VerdictInputs) -> Verdict:
    conv = x.convergence
    risk = x.scores.get(Analyst.RISK)
    if (
        Flag.RESTRICTED in x.flags
        or conv is None
        or conv < 45
        or x.stage in (Stage.WEAKENING, Stage.DOWNTREND)
        or (risk is not None and risk < 30)
    ):
        return Verdict.OUT
    t = EARLY_MIN.get(x.regime) if x.regime is not None else None
    if t is not None:
        if x.previous is Verdict.EARLY:
            t -= HYSTERESIS
        if _early_ok(x, t):
            return Verdict.EARLY
    if conv >= 60 and x.stage is Stage.EXTENDED:
        return Verdict.PULLBACK
    if conv >= 55 and x.stage in ENTRY_STAGES:
        return Verdict.ENTRY
    return Verdict.WATCH
