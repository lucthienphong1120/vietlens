"""Early Score 0–100 for the Radar (docs/10-analytics-methodology.md §7). Missing inputs score 0."""

from __future__ import annotations

from horsemoon_common.enums import Regime, SectorPhase

from ._math import ramp

PHASE = {SectorPhase.IMPROVING: 15, SectorPhase.LEADING: 12, SectorPhase.WEAKENING: 4, SectorPhase.LAGGING: 0}
REGIME = {Regime.CONFIRMED_UPTREND: 5, Regime.UPTREND_PRESSURE: 3, Regime.CORRECTION: 1, Regime.DOWNTREND: 0}


def early_score(
    *,
    pivot_dist: float | None,
    dryup: float | None,
    vol_ratio: float | None,
    rs_rating: float | None,
    rs_mom: float | None,
    phase: SectorPhase | None,
    tightness: float | None,
    regime: Regime | None,
) -> int:
    s = 0.0
    if pivot_dist is not None:
        if -0.03 <= pivot_dist <= 0.05:
            s += 30
        elif pivot_dist < -0.03:
            s += 30 * ramp(pivot_dist, -0.12, -0.03)
        else:
            s += 30 * ramp(pivot_dist, 0.10, 0.05)
    s += max(
        12 * ramp(dryup, 1.0, 0.6) if dryup is not None else 0.0,
        20 * ramp(vol_ratio, 1.0, 1.8) if vol_ratio is not None else 0.0,
    )
    s += 20 * max(
        ramp(rs_rating, 60, 95) if rs_rating is not None else 0.0,
        ramp(rs_mom, 60, 95) if rs_mom is not None else 0.0,
    )
    s += PHASE.get(phase, 0) if phase is not None else 0
    s += 10 * ramp(tightness, 0.15, 0.06) if tightness is not None else 0.0
    s += REGIME.get(regime, 0) if regime is not None else 0
    return int(round(min(max(s, 0.0), 100.0)))
