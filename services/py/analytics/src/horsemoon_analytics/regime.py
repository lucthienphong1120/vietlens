"""Market regime state machine on VNINDEX, EOD (docs/10-analytics-methodology.md §8).

`run` replays the whole index history each night (cheap: one series), so the rally-attempt and
follow-through memory never has to be persisted.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np

from horsemoon_common.enums import Regime

from ._math import clamp, ramp
from .model_params import get

EXPOSURE_RANGE: dict[Regime, tuple[int, int]] = {
    Regime.CONFIRMED_UPTREND: (80, 100),
    Regime.UPTREND_PRESSURE: (40, 60),
    Regime.CORRECTION: (10, 30),
    Regime.DOWNTREND: (0, 10),
}
REGIME_MULT: dict[Regime, float] = {
    Regime.CONFIRMED_UPTREND: 1.0,
    Regime.UPTREND_PRESSURE: 0.75,
    Regime.CORRECTION: 0.5,
    Regime.DOWNTREND: 0.0,
}
DD_MIN_DROP = float(get("dd.min_drop"))
DD_WINDOW = int(get("dd.window"))
DD_EXPIRE = float(get("dd.expire"))
DD_PRESSURE = 4  # enter `pressure` at DD ∈ [4; 5]
DD_CORRECTION = 6
FTD_MIN_GAIN = float(get("ftd.min_gain"))
FTD_MIN_DAY = int(get("ftd.min_day"))


@dataclass(frozen=True)
class RegimeDay:
    state: Regime
    dd: int
    exposure: int
    ftd: bool
    since: int  # index of the session the current state started


def exposure(state: Regime, breadth: float, dd: int) -> int:
    lo, hi = EXPOSURE_RANGE[state]
    b = 0.0 if breadth is None or math.isnan(breadth) else ramp(breadth, 0.40, 0.80)
    x = clamp(lo + (hi - lo) * b - 5 * max(0, dd - 1), lo, hi)
    return int(5 * round(x / 5))


def distribution_days(close: np.ndarray, value: np.ndarray, t: int) -> int:
    """DD in the 25 sessions ending at t; a DD expires once a later close is ≥ 5% above it."""
    n = 0
    for i in range(max(1, t - DD_WINDOW + 1), t + 1):
        is_dd = close[i] <= close[i - 1] * (1 - DD_MIN_DROP) and value[i] > value[i - 1]
        if is_dd and (i == t or close[i + 1 : t + 1].max() < close[i] * (1 + DD_EXPIRE)):
            n += 1
    return n


def _initial(c: float, ma50: float, ma200: float, breadth: float) -> Regime:
    if not math.isnan(ma200) and c < ma200 and ma50 < ma200 and not (breadth >= 0.30):
        return Regime.DOWNTREND
    if not math.isnan(ma50) and c > ma50 and (math.isnan(ma200) or ma50 > ma200):
        return Regime.CONFIRMED_UPTREND
    return Regime.CORRECTION


def run(close, value, ma50, ma200, breadth, initial: Regime | None = None) -> list[RegimeDay]:
    c, v, m50, m200, br = (np.asarray(x, dtype=float) for x in (close, value, ma50, ma200, breadth))
    out: list[RegimeDay] = []
    state = initial
    since = 0
    rally_low = math.inf
    day1: int | None = None
    ftd_low: float | None = None
    for t in range(len(c)):
        if state is None:
            if math.isnan(m50[t]):
                out.append(RegimeDay(Regime.CORRECTION, 0, exposure(Regime.CORRECTION, br[t], 0), False, t))
                continue
            state, since = _initial(c[t], m50[t], m200[t], br[t]), t
            rally_low, day1 = c[t], None
        dd = distribution_days(c, v, t)
        # Rally attempt bookkeeping (only matters below an uptrend).
        ftd = False
        if state in (Regime.CORRECTION, Regime.DOWNTREND) and t > 0:
            if c[t] < rally_low:
                rally_low, day1 = c[t], None
            elif day1 is None and c[t] > c[t - 1]:
                day1 = t
            elif (
                day1 is not None
                and t - day1 + 1 >= FTD_MIN_DAY
                and c[t] >= c[t - 1] * (1 + FTD_MIN_GAIN)
                and v[t] > v[t - 1]
            ):
                ftd = True
        b = br[t]
        ma_break = (
            t > 0
            and not math.isnan(m50[t])
            and not math.isnan(m50[t - 1])
            and c[t] < m50[t] * 0.99
            and c[t - 1] < m50[t - 1] * 0.99
        )
        new = state
        if not math.isnan(m200[t]) and c[t] < m200[t] and m50[t] < m200[t] and b < 0.30:
            new = Regime.DOWNTREND
        elif state in (Regime.CONFIRMED_UPTREND, Regime.UPTREND_PRESSURE) and (
            dd >= DD_CORRECTION or ma_break or (ftd_low is not None and c[t] < ftd_low)
        ):
            new = Regime.CORRECTION
        elif state is Regime.CONFIRMED_UPTREND and (DD_PRESSURE <= dd < DD_CORRECTION or b < 0.45):
            new = Regime.UPTREND_PRESSURE
        elif state is Regime.UPTREND_PRESSURE and dd < DD_PRESSURE and b >= 0.50 and c[t] > m50[t]:
            new = Regime.CONFIRMED_UPTREND
        elif state is Regime.CORRECTION and ftd:
            new, ftd_low = Regime.CONFIRMED_UPTREND, rally_low
        elif state is Regime.DOWNTREND and ftd:
            new, ftd_low = Regime.UPTREND_PRESSURE, rally_low
        if new is not state:
            since = t
            if new in (Regime.CORRECTION, Regime.DOWNTREND):
                rally_low, day1 = c[t], None
                if state not in (Regime.CORRECTION, Regime.DOWNTREND):
                    ftd_low = None
        state = new
        out.append(RegimeDay(state, dd, exposure(state, b, dd), ftd, since))
    return out
