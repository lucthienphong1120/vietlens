"""Sector waves / RRG (docs/10-analytics-methodology.md §1, §10).

RS-Ratio and RS-Mom are centred on 100. The phase is the quadrant:

    improving  Khởi sóng   RS-Ratio < 100, RS-Mom ≥ 100
    leading    Sóng mạnh   RS-Ratio ≥ 100, RS-Mom ≥ 100
    weakening  Cuối sóng   RS-Ratio ≥ 100, RS-Mom < 100
    lagging    Ngoài sóng  RS-Ratio < 100, RS-Mom < 100

With a previous phase, each axis has a ±0.5 dead band: an axis that was
below 100 only flips up at ≥ 100.5, one that was above only flips down
below 99.5. Inside the band the previous side is kept, so the label does
not flicker week to week.
"""

from __future__ import annotations

import numpy as np

from horsemoon_common.enums import SectorPhase

from ._math import ramp
from .model_params import get

CENTER = 100.0
HYSTERESIS = float(get("rrg.hysteresis"))

# (rs_ratio_high, rs_mom_high) → phase
_QUADRANT: dict[tuple[bool, bool], SectorPhase] = {
    (False, True): SectorPhase.IMPROVING,
    (True, True): SectorPhase.LEADING,
    (True, False): SectorPhase.WEAKENING,
    (False, False): SectorPhase.LAGGING,
}
_SIDES: dict[SectorPhase, tuple[bool, bool]] = {v: k for k, v in _QUADRANT.items()}


def _side(value: float, was_high: bool | None, band: float) -> bool:
    if was_high is None:
        return value >= CENTER
    if was_high:
        return value >= CENTER - band
    return value >= CENTER + band


def classify_phase(
    rs_ratio: float,
    rs_mom: float,
    previous: SectorPhase | None = None,
    band: float = HYSTERESIS,
) -> SectorPhase:
    """Return the RRG phase for one sector-week, honouring hysteresis if `previous` is given."""
    if band < 0:
        raise ValueError("band must be ≥ 0")
    prev_ratio, prev_mom = _SIDES[previous] if previous is not None else (None, None)
    return _QUADRANT[(_side(rs_ratio, prev_ratio, band), _side(rs_mom, prev_mom, band))]


def classify_series(points: list[tuple[float, float]], band: float = HYSTERESIS) -> list[SectorPhase]:
    """Classify a weekly tail oldest → newest; each week uses the previous week's phase."""
    out: list[SectorPhase] = []
    for rs_ratio, rs_mom in points:
        out.append(classify_phase(rs_ratio, rs_mom, out[-1] if out else None, band))
    return out


def sector_score(rs_ratio: float, rs_mom: float, breadth50: float, value_share_ratio: float) -> int:
    """Sector wave score 0–100 (§10). breadth50 ∈ [0, 1]; value_share_ratio = share TB5 / share TB20."""
    score = (
        25 * ramp(rs_ratio, 90, 110)
        + 50 * ramp(rs_mom, 94, 106)
        + 15 * min(max(breadth50, 0.0), 1.0)
        + 10 * ramp(value_share_ratio - 1, -0.20, 0.20)
    )
    return round(score)


CAP = 0.15  # max weight of one stock in a sector index
Z_WEEKS = 52
SMA_WEEKS = 10
ROC_WEEKS = 4


def cap_weights(w: np.ndarray, cap: float = CAP) -> np.ndarray:
    """Normalise to 1 with no weight above `cap` (excess redistributed); equal weights if infeasible."""
    w = np.clip(np.nan_to_num(np.asarray(w, dtype=float)), 0, None)
    n = len(w)
    if n == 0:
        return w
    if w.sum() <= 0 or n * cap <= 1:
        return np.full(n, 1.0 / n)
    w = w / w.sum()
    for _ in range(n):
        over = w > cap + 1e-12
        if not over.any():
            break
        excess = (w[over] - cap).sum()
        w[over] = cap
        free = ~over & (w < cap)
        base = w[free].sum()
        w[free] += excess * w[free] / base if base > 0 else excess / free.sum()
    return w


def sector_index(closes: np.ndarray, weights: np.ndarray, base: float = 100.0) -> np.ndarray:
    """Chain-linked index from member closes (members × days, NaN = no bar) and weights
    (members, or members × days). Each day uses the members priced on both days, capped at 15%."""
    c = np.asarray(closes, dtype=float)
    w = np.asarray(weights, dtype=float)
    days = c.shape[1]
    out = np.full(days, np.nan)
    if days == 0:
        return out
    out[0] = base
    for t in range(1, days):
        ok = ~np.isnan(c[:, t]) & ~np.isnan(c[:, t - 1]) & (c[:, t - 1] > 0)
        if not ok.any():
            out[t] = out[t - 1]
            continue
        wt = cap_weights(w[ok] if w.ndim == 1 else w[ok, t - 1])
        out[t] = out[t - 1] * (1 + float(wt @ (c[ok, t] / c[ok, t - 1] - 1)))
    return out


def week_ends(dates: np.ndarray) -> np.ndarray:
    """Indices of the last session of each calendar week (Mon–Sun), oldest first."""
    d = np.asarray(dates, dtype="datetime64[D]")
    if len(d) == 0:
        return np.array([], dtype=int)
    week = (d.astype("int64") - 4) // 7  # 1970-01-01 was a Thursday → weeks start on Monday
    return np.flatnonzero(np.append(week[1:] != week[:-1], True))


def _rolling_z(x: np.ndarray, n: int) -> np.ndarray:
    out = np.full(len(x), np.nan)
    for t in range(n - 1, len(x)):
        win = x[t - n + 1 : t + 1]
        if np.isnan(win).any():
            continue
        sd = win.std()
        out[t] = 0.0 if sd < 1e-12 else (x[t] - win.mean()) / sd
    return out


def rs_ratio_and_momentum(
    sector_index: list[float], benchmark_index: list[float]
) -> tuple[list[float], list[float]]:
    """RS-Ratio = 100 + 10·z52(100·RS/SMA10(RS)); RS-Mom = 100 + 10·z52(ROC4(RS-Ratio)). Weekly closes."""
    s = np.asarray(sector_index, dtype=float)
    b = np.asarray(benchmark_index, dtype=float)
    with np.errstate(divide="ignore", invalid="ignore"):
        rs = 100 * s / b
    sma = np.full(len(rs), np.nan)
    for t in range(SMA_WEEKS - 1, len(rs)):
        sma[t] = rs[t - SMA_WEEKS + 1 : t + 1].mean()
    with np.errstate(divide="ignore", invalid="ignore"):
        x = 100 * rs / sma
    ratio = 100 + 10 * _rolling_z(x, Z_WEEKS)
    roc = np.full(len(ratio), np.nan)
    with np.errstate(divide="ignore", invalid="ignore"):
        roc[ROC_WEEKS:] = ratio[ROC_WEEKS:] / ratio[:-ROC_WEEKS] - 1
    mom = 100 + 10 * _rolling_z(roc, Z_WEEKS)
    return ratio.tolist(), mom.tolist()
