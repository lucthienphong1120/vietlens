"""Stateful base detection, pivot and the 7-level stage (docs/10-analytics-methodology.md §4).

`walk_bases` replays the §4.1 lifecycle session by session (forming → broken_out → failed /
invalid), so after a breakout the old pivot and the breakout day are still known.
"""

from __future__ import annotations

from dataclasses import dataclass, replace

import numpy as np

from horsemoon_common.enums import Flag, Stage

from ._math import tick_size

BASE_MIN_LEN = 15  # ‹base.min_len›
BASE_MAX_LEN = 65  # ‹base.max_len›
BASE_MAX_DEPTH = 0.35  # ‹base.max_depth›
BO_FAIL_PCT = 0.02  # ‹bo.fail_pct›
BO_FAIL_WINDOW = 10  # sessions after breakout in which a failure counts; flag kept as long
BO_WINDOW = 10  # s_bo ≤ 10 for `breakout`
BO_VOL_MIN = 1.4  # ‹bo.vol_min›
EXTENDED_PCT = 0.05
EXTENDED_MA50 = 1.25


@dataclass(frozen=True)
class Base:
    status: str  # forming | broken_out | failed | invalid
    high_idx: int
    high: float  # H
    pivot: int  # H + 1 tick
    low: float  # base_low (frozen at breakout)
    depth: float
    breakout_idx: int | None = None
    bo_vol_ratio: float | None = None
    failed_idx: int | None = None
    s_bo: int | None = None  # sessions since breakout, filled per day

    @property
    def valid(self) -> bool:
        return self.status in ("forming", "broken_out")


def tightness(h: np.ndarray, lo: np.ndarray, t: int, n: int = 10) -> float:
    hi = float(np.max(h[max(0, t - n + 1) : t + 1]))
    return (hi - float(np.min(lo[max(0, t - n + 1) : t + 1]))) / hi if hi > 0 else float("nan")


def _candidate(h: np.ndarray, lo: np.ndarray, t: int, exchange: str, skip: int | None) -> Base | None:
    a, b = max(0, t - BASE_MAX_LEN), t - BASE_MIN_LEN
    if b < a:
        return None
    i = a + int(np.argmax(h[a : b + 1]))
    top = float(h[i])
    if i == skip or top <= 0 or float(np.max(h[i + 1 : t + 1])) > top:
        return None
    low = float(np.min(lo[i + 1 : t + 1]))
    depth = (top - low) / top
    if depth > BASE_MAX_DEPTH:
        return None
    # First valid price above the base high: adjusted highs are not always tick-aligned.
    tick = tick_size(top, exchange)
    pivot = int(top // tick) * tick + tick
    return Base("forming", i, top, pivot, low, depth)


def walk_bases(h, lo, c, vol_ratio, exchange: str) -> list[Base | None]:
    """The base record as of each session (None when there is none)."""
    h, lo, c, vr = (np.asarray(x, dtype=float) for x in (h, lo, c, vol_ratio))
    out: list[Base | None] = []
    cur: Base | None = None
    dead: int | None = None  # high_idx of the last invalidated base, never revived
    for t in range(len(c)):
        if cur is not None and cur.status == "forming":
            if c[t] > cur.pivot:
                bvr = float(vr[t]) if not np.isnan(vr[t]) else None
                cur = replace(cur, status="broken_out", breakout_idx=t, bo_vol_ratio=bvr)
            elif c[t] < cur.low:
                dead, cur = cur.high_idx, replace(cur, status="invalid")
            else:
                cur = _candidate(h, lo, t, exchange, dead)
        elif cur is not None and cur.status == "broken_out":
            if t - cur.breakout_idx <= BO_FAIL_WINDOW and c[t] < cur.pivot * (1 - BO_FAIL_PCT):
                cur = replace(cur, status="failed", failed_idx=t)
            elif c[t] < cur.low:
                dead, cur = cur.high_idx, replace(cur, status="invalid")
            else:
                new = _candidate(h, lo, t, exchange, dead)
                if new is not None and new.high_idx > cur.breakout_idx:
                    cur = new
        elif cur is not None and cur.status == "failed":
            new = _candidate(h, lo, t, exchange, cur.high_idx)
            if new is not None:
                cur = new
            elif t - cur.failed_idx > BO_FAIL_WINDOW:
                cur = None
        else:
            cur = _candidate(h, lo, t, exchange, dead)
        if cur is not None and cur.status == "broken_out":
            out.append(replace(cur, s_bo=t - cur.breakout_idx))
        else:
            out.append(cur)
        if cur is not None and cur.status == "invalid":
            cur = None
    return out


@dataclass(frozen=True)
class StageInputs:
    close: float
    ma50: float | None
    ma200: float | None
    ma50_slope10: float | None
    base_valid: bool
    base_status: str | None
    pivot: float | None
    pivot_dist: float | None
    s_bo: int | None
    bo_vol_ratio: float | None
    failed_recent: bool
    rs_rating: float | None
    rs_mom: float | None
    short_history: bool


def classify_stage(x: StageInputs) -> tuple[Stage, list[Flag]]:
    """First matching row of the §4.2 table, plus the flags it implies."""
    flags: list[Flag] = [Flag.SHORT_HISTORY] if x.short_history else []
    pd = x.pivot_dist
    if x.ma200 is not None and x.ma50 is not None and x.close < x.ma200 and x.ma50 < x.ma200:
        return Stage.DOWNTREND, flags
    if x.failed_recent:
        below = x.ma50 is not None and x.close < x.ma50
        return (Stage.WEAKENING if below else Stage.SIDEWAYS), [*flags, Flag.FAILED_BREAKOUT]
    if (
        x.base_valid
        and pd is not None
        and x.rs_rating is not None
        and x.rs_mom is not None
        and x.rs_rating < 50
        and x.rs_mom >= 75
        and -0.15 <= pd <= EXTENDED_PCT
    ):
        return Stage.BASE_EARLY, flags
    if pd is not None and 0 < pd <= EXTENDED_PCT and x.s_bo is not None:
        if x.s_bo <= BO_WINDOW and x.bo_vol_ratio is not None and x.bo_vol_ratio >= BO_VOL_MIN:
            return Stage.BREAKOUT, flags
        if x.bo_vol_ratio is None or x.bo_vol_ratio < BO_VOL_MIN:
            return Stage.NEAR_PIVOT, [*flags, Flag.UNCONFIRMED_BREAKOUT]
    if (
        x.pivot is not None
        and pd is not None
        and x.close > x.pivot
        and (
            pd > EXTENDED_PCT
            or (x.s_bo is not None and x.s_bo > BO_WINDOW)
            or (x.ma50 is not None and x.close > x.ma50 * EXTENDED_MA50)
        )
    ):
        return Stage.EXTENDED, flags
    if x.ma50 is not None and x.ma50_slope10 is not None and x.close < x.ma50 and x.ma50_slope10 < 0:
        return Stage.WEAKENING, flags
    if x.base_valid and pd is not None and -0.05 <= pd <= 0:
        return Stage.NEAR_PIVOT, flags
    return Stage.SIDEWAYS, flags
