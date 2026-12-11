"""Trade plan: buy zone, trigger, SL, TP1/TP2, R:R, position size (docs/10-analytics-methodology.md §9)."""

from __future__ import annotations

from dataclasses import dataclass

from horsemoon_common.enums import Stage

from ._math import clamp, round_down_tick, round_up_tick, tick_size
from .model_params import get

RISK_PCT = 0.01  # default risk per trade
MAX_POSITION_PCT = 0.20
SL_MIN_PCT = float(get("sl.min_pct"))
SL_MAX_PCT = {Stage.BASE_EARLY: float(get("sl.max_pct.base_early"))}
SL_MAX_DEFAULT = float(get("sl.max_pct.default"))
K = {  # TP multiples of R by stage
    Stage.BREAKOUT: (2.5, 4.0),
    Stage.NEAR_PIVOT: (2.5, 4.0),
    Stage.BASE_EARLY: (3.0, 4.5),
    Stage.EXTENDED: (1.5, 3.0),
}
ZONE = {Stage.BREAKOUT: (1.0, 1.05), Stage.NEAR_PIVOT: (1.0, 1.03), Stage.BASE_EARLY: (0.98, 1.03)}


@dataclass(frozen=True)
class Plan:
    stage: Stage
    lo: int
    hi: int
    trig: int
    entry: int
    sl: int
    tp1: int
    tp2: int
    rr: float
    sl_pct: float
    weight: float | None  # fraction of capital; None when the regime is unknown


def build_plan(
    *,
    stage: Stage,
    close: float,
    pivot: float | None,
    ma20: float | None,
    atr14: float | None,
    low10: float,
    high252: float | None,
    exchange: str,
    regime_mult: float | None,
) -> Plan | None:
    """None for stages without a plan (sideways, weakening, downtrend) or missing inputs."""
    if stage not in K or atr14 is None:
        return None
    if stage is Stage.EXTENDED:
        if ma20 is None:
            return None
        lo, hi = ma20 - 0.5 * atr14, ma20 + 0.5 * atr14
    else:
        if pivot is None:
            return None
        a, b = ZONE[stage]
        lo, hi = pivot * a, pivot * b
    lo, hi = round_up_tick(lo, exchange), round_down_tick(hi, exchange)
    hi = max(hi, lo)
    trig = round_up_tick(lo * 1.01, exchange) if stage in (Stage.NEAR_PIVOT, Stage.BASE_EARLY) else lo
    trig = min(trig, hi)
    entry = int(clamp(round(close), trig, hi))
    max_pct = SL_MAX_PCT.get(stage, SL_MAX_DEFAULT)
    sl0 = max(low10 - tick_size(low10, exchange), entry - 1.5 * atr14)
    sl = round_down_tick(clamp(sl0, entry * (1 - max_pct), entry * (1 - SL_MIN_PCT)), exchange)
    r = entry - sl
    if r <= 0:
        return None
    k1, k2 = K[stage]
    tp1 = entry + k1 * r
    if high252 is not None and entry + 1.5 * r < high252 < tp1:
        tp1 = high252
    tp1 = round_down_tick(tp1, exchange)
    tp2 = max(round_down_tick(entry + k2 * r, exchange), tp1)
    sl_pct = r / entry
    weight = None if regime_mult is None else min(RISK_PCT * regime_mult / sl_pct, MAX_POSITION_PCT)
    return Plan(stage, lo, hi, trig, entry, sl, tp1, tp2, (tp1 - entry) / r, sl_pct, weight)


def _px(p: int) -> str:
    return f"{p / 1000:.2f}"


def _pct(x: float) -> str:
    return f"{x * 100:+.1f}%"


def plan_rows(p: Plan) -> list[dict[str, str]]:
    """Display rows in the scores_daily.plan shape (db/seed/dev.sql); every % is against E."""
    return [
        {"label": "Vùng mua", "value": f"{_px(p.lo)} – {_px(p.hi)}"},
        {"label": "Dừng lỗ", "value": f"{_px(p.sl)}{_pct(p.sl / p.entry - 1)}"},
        {"label": "Mục tiêu 1", "value": f"{_px(p.tp1)}{_pct(p.tp1 / p.entry - 1)}"},
        {"label": "Mục tiêu 2", "value": f"{_px(p.tp2)}{_pct(p.tp2 / p.entry - 1)}"},
        {"label": "Tỷ lệ R:R", "value": f"1 : {p.rr:.2f}"},
        {"label": "Tỷ trọng gợi ý", "value": "—" if p.weight is None else f"{round(p.weight * 100)}% vốn"},
    ]
