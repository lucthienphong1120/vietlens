"""Six analysts, each scoring 0–100 from components (docs/10-analytics-methodology.md §5).

Inputs are dataclasses whose `None` fields mean "no data". A missing component scores 50% of its
maximum and is listed in `missing`; when the missing maxima reach 50% of the analyst's total the
analyst returns `score=None` (excluded from convergence, symbol flagged `partial_analysts`).
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field

from horsemoon_common.enums import Analyst, SectorPhase

from ._math import clamp, ramp


@dataclass
class Component:
    code: str
    points: float
    max: float
    missing: bool = False
    params: dict = field(default_factory=dict)


@dataclass
class AnalystResult:
    key: Analyst
    score: int | None
    components: list[Component]

    @property
    def missing(self) -> list[str]:
        return [c.code for c in self.components if c.missing]

    def comp(self, code: str) -> Component | None:
        return next((c for c in self.components if c.code == code), None)


def _miss(code: str, mx: float) -> Component:
    return Component(code, mx / 2, mx, missing=True)


def finalize(key: Analyst, comps: list[Component]) -> AnalystResult:
    total = sum(c.max for c in comps)
    missing = sum(c.max for c in comps if c.missing)
    if total == 0 or missing >= 0.5 * total:
        return AnalystResult(key, None, comps)
    score = sum(c.points for c in comps)
    return AnalystResult(key, int(round(clamp(score, 0, 100))), comps)


# --- 5.1 Technical ---------------------------------------------------------------------------------
@dataclass
class TechInputs:
    close: float
    ma50: float | None
    ma200: float | None
    ma200_slope20: float | None
    rs_rating: float | None
    rs_mom: float | None
    base_valid: bool
    base_depth: float | None
    tightness: float | None
    pivot_dist: float | None
    dryup: float | None
    bo_vol_ratio: float | None
    rsi14: float | None


def tech(x: TechInputs) -> AnalystResult:
    comps: list[Component] = []
    if x.ma50 is None:
        comps.append(_miss("trend", 25))
    elif x.ma200 is None:  # short history: MA200 parts missing (8 + 7 → half)
        comps.append(
            Component(
                "trend",
                (10 if x.close > x.ma50 else 0) + 7.5,
                25,
                missing=False,
                params={"short_history": True},
            )
        )
    else:
        pts = (10 if x.close > x.ma50 else 0) + (8 if x.ma50 > x.ma200 else 0)
        pts += 7 if (x.ma200_slope20 or 0) > 0 else 0
        comps.append(Component("trend", pts, 25))
    if x.rs_rating is None and x.rs_mom is None:
        comps.append(_miss("rs", 25))
    else:
        a = ramp(x.rs_rating, 50, 95) if x.rs_rating is not None else 0.0
        b = 0.8 * ramp(x.rs_mom, 50, 95) if x.rs_mom is not None else 0.0
        comps.append(Component("rs", 25 * max(a, b), 25))
    if x.base_valid and x.base_depth is not None:
        t = 10 * ramp(x.tightness, 0.15, 0.06) if x.tightness is not None else 0.0
        comps.append(Component("base", 10 * ramp(x.base_depth, 0.35, 0.10) + t, 20))
    else:
        comps.append(Component("base", 0.0, 20))
    pd = x.pivot_dist
    if pd is None:
        comps.append(Component("pivot", 0.0, 15))
    elif -0.05 <= pd <= 0.05:
        comps.append(Component("pivot", 15.0, 15))
    elif pd < -0.05:
        comps.append(Component("pivot", 15 * ramp(pd, -0.15, -0.05), 15))
    else:
        comps.append(Component("pivot", 15 * ramp(pd, 0.10, 0.05), 15))
    if pd is not None and pd > 0:
        v = x.bo_vol_ratio
        comps.append(
            Component("volume", 15 * ramp(v, 1.0, 2.0), 15) if v is not None else _miss("volume", 15)
        )
    else:
        comps.append(
            Component("volume", 15 * ramp(x.dryup, 1.0, 0.6), 15)
            if x.dryup is not None
            else _miss("volume", 15)
        )
    penalty = -5.0 if (x.rsi14 is not None and x.rsi14 > 80 and pd is not None and pd > 0.03) else 0.0
    comps.append(Component("overbought", penalty, 0))
    return finalize(Analyst.TECH, comps)


# --- 5.2 Fundamental & valuation -------------------------------------------------------------------
@dataclass
class FundInputs:
    kind: str = "nonfin"  # nonfin | bank | broker_insurer
    eps_q_yoy: float | None = None
    eps_ttm_yoy: float | None = None
    eps_prev_loss: bool | None = None
    eps_curr_loss: bool | None = None
    ttm_prev_loss: bool | None = None  # TTM EPS a year ago ≤ 0
    ttm_curr_loss: bool | None = None  # TTM EPS now ≤ 0
    roe: float | None = None
    roe_sector_median: float | None = None
    margin_delta: float | None = None  # Δ gross margin (or NIM for banks) YoY, decimal points
    pe: float | None = None
    pe_pct5y: float | None = None  # percentile 0–100 of the stock's own 5-year P/E
    pe_sector_median: float | None = None
    pb: float | None = None
    pb_pct5y: float | None = None
    pb_sector_median: float | None = None
    debt_equity: float | None = None
    npl: float | None = None
    casa: float | None = None


def fund(x: FundInputs) -> AnalystResult:
    comps: list[Component] = []
    if x.eps_prev_loss and x.eps_curr_loss:
        comps.append(Component("growth_q", 0.0, 15))
    elif x.eps_prev_loss and x.eps_curr_loss is False:
        comps.append(Component("growth_q", 15.0, 15, params={"turnaround": True}))
    elif x.eps_q_yoy is not None:
        comps.append(Component("growth_q", 15 * ramp(x.eps_q_yoy, 0, 0.40), 15))
    else:
        comps.append(_miss("growth_q", 15))
    if x.ttm_prev_loss and x.ttm_curr_loss:
        comps.append(Component("growth_ttm", 0.0, 15))
    elif x.ttm_prev_loss and x.ttm_curr_loss is False:
        comps.append(Component("growth_ttm", 15.0, 15, params={"turnaround": True}))
    elif x.eps_ttm_yoy is not None:
        comps.append(Component("growth_ttm", 15 * ramp(x.eps_ttm_yoy, 0, 0.30), 15))
    else:
        comps.append(_miss("growth_ttm", 15))
    roe_max = 35 if x.kind == "broker_insurer" else 20
    if x.roe is not None and x.roe_sector_median is not None:
        comps.append(Component("roe", roe_max * ramp(x.roe - x.roe_sector_median, -0.05, 0.05), roe_max))
    else:
        comps.append(_miss("roe", roe_max))
    if x.kind == "nonfin":
        comps.append(
            Component("margin", 15 * ramp(x.margin_delta, -0.02, 0.02), 15)
            if x.margin_delta is not None
            else _miss("margin", 15)
        )
    elif x.kind == "bank":
        comps.append(
            Component("margin", 15 * ramp(x.margin_delta, -0.002, 0.002), 15)
            if x.margin_delta is not None
            else _miss("margin", 15)
        )
    use_pb = (
        x.kind != "nonfin"
        or x.eps_curr_loss is True
        or x.ttm_curr_loss is True
        or (x.pe is not None and x.pe <= 0)
    )
    val, pct, med = (
        (x.pb, x.pb_pct5y, x.pb_sector_median) if use_pb else (x.pe, x.pe_pct5y, x.pe_sector_median)
    )
    tag = "pb" if use_pb else "pe"
    comps.append(
        Component("val_hist", 12.5 * ramp(pct, 80, 20), 12.5, params={"metric": tag})
        if pct is not None
        else _miss("val_hist", 12.5)
    )
    if val is not None and med is not None and med > 0:
        comps.append(
            Component("val_peer", 12.5 * ramp(val / med - 1, 0.20, -0.20), 12.5, params={"metric": tag})
        )
    else:
        comps.append(_miss("val_peer", 12.5))
    if x.kind == "bank":
        comps.append(
            Component("npl", 5 * ramp(x.npl, 0.03, 0.01), 5) if x.npl is not None else _miss("npl", 5)
        )
        comps.append(
            Component("casa", 5 * ramp(x.casa, 0.15, 0.35), 5) if x.casa is not None else _miss("casa", 5)
        )
    else:
        comps.append(
            Component("leverage", 10 * ramp(x.debt_equity, 2.0, 0.5), 10)
            if x.debt_equity is not None
            else _miss("leverage", 10)
        )
    return finalize(Analyst.FUND, comps)


# --- 5.3 Money flow --------------------------------------------------------------------------------
@dataclass
class FlowInputs:
    foreign_net20: float | None
    prop_net20: float | None
    value20sum: float | None
    udv50: float | None
    share5: float | None  # stock's share of its sector's traded value, 5-session average
    share20: float | None


def flow(x: FlowInputs) -> AnalystResult:
    comps: list[Component] = []
    val = x.value20sum if x.value20sum else None
    comps.append(
        Component("foreign", 30 * ramp(x.foreign_net20 / val, -0.05, 0.05), 30)
        if x.foreign_net20 is not None and val
        else _miss("foreign", 30)
    )
    comps.append(
        Component("prop", 20 * ramp(x.prop_net20 / val, -0.03, 0.03), 20)
        if x.prop_net20 is not None and val
        else _miss("prop", 20)
    )
    comps.append(
        Component("udv", 30 * ramp(x.udv50, 0.8, 1.5), 30) if x.udv50 is not None else _miss("udv", 30)
    )
    if x.share5 is not None and x.share20:
        comps.append(Component("share", 20 * ramp(x.share5 / x.share20 - 1, -0.20, 0.20), 20))
    else:
        comps.append(_miss("share", 20))
    return finalize(Analyst.FLOW, comps)


# --- 5.4 Macro & sector ----------------------------------------------------------------------------
PHASE_POINTS = {
    SectorPhase.LEADING: 40,
    SectorPhase.IMPROVING: 30,
    SectorPhase.WEAKENING: 15,
    SectorPhase.LAGGING: 0,
}


@dataclass
class MacroInputs:
    phase: SectorPhase | None
    sector_score: int | None
    sensitivity: float | None = None  # mean of macro_sensitivity row, −1…+1; no table yet → 15


def macro(x: MacroInputs) -> AnalystResult:
    comps = [
        Component("phase", PHASE_POINTS[x.phase], 40) if x.phase is not None else _miss("phase", 40),
        Component("sector_score", 0.3 * x.sector_score, 30)
        if x.sector_score is not None
        else _miss("sector_score", 30),
        Component("sensitivity", 15 + 15 * clamp(x.sensitivity or 0.0, -1, 1), 30),
    ]
    return finalize(Analyst.MACRO, comps)


# --- 5.5 News --------------------------------------------------------------------------------------
@dataclass
class NewsInputs:
    items: list[tuple[float, int, float]] | None  # (sentiment, impact, age_days); None = no news feed
    dividend_or_bonus_upcoming: bool | None
    dilution_upcoming: bool | None
    insider_net90: float | None
    market_cap: float | None


def news(x: NewsInputs) -> AnalystResult:
    comps: list[Component] = []
    if x.items is None:
        comps.append(_miss("sentiment", 60))
    else:
        s = sum(si * mi * 0.5 ** (age / 7) for si, mi, age in x.items if age <= 30)
        comps.append(Component("sentiment", 30 + 30 * math.tanh(s / 3), 60, params={"n": len(x.items)}))
    if x.dividend_or_bonus_upcoming is None and x.dilution_upcoming is None:
        comps.append(_miss("events", 20))
    else:
        comps.append(
            Component(
                "events",
                10 + (10 if x.dividend_or_bonus_upcoming else 0) - (10 if x.dilution_upcoming else 0),
                20,
            )
        )
    if x.insider_net90 is not None and x.market_cap:
        comps.append(
            Component("insider", 10 + 10 * clamp(x.insider_net90 / (0.005 * x.market_cap), -1, 1), 20)
        )
    else:
        comps.append(_miss("insider", 20))
    return finalize(Analyst.NEWS, comps)


# --- 5.6 Risk --------------------------------------------------------------------------------------
@dataclass
class RiskInputs:
    sl_pct: float | None
    atr14: float | None
    close: float
    beta: float | None
    restricted: bool
    earnings_soon: bool | None
    dilution_upcoming: bool | None
    value20: float | None


def risk(x: RiskInputs) -> AnalystResult:
    comps: list[Component] = []
    sl = x.sl_pct if x.sl_pct is not None else (2 * x.atr14 / x.close if x.atr14 and x.close else None)
    comps.append(
        Component("stop", 30 * ramp(sl, 0.12, 0.05), 30, params={"from_plan": x.sl_pct is not None})
        if sl is not None
        else _miss("stop", 30)
    )
    comps.append(
        Component("volatility", 20 * ramp(x.atr14 / x.close, 0.05, 0.02), 20)
        if x.atr14 is not None and x.close
        else _miss("volatility", 20)
    )
    comps.append(
        Component("beta", 15 * ramp(x.beta, 1.6, 0.8), 15) if x.beta is not None else _miss("beta", 15)
    )
    # Event risk 20 = 10 (no results due in 5 sessions) + 10 (no dilution ahead); restricted → 0.
    if x.restricted:
        comps.append(Component("event_earnings", 0.0, 10, params={"restricted": True}))
        comps.append(Component("event_dilution", 0.0, 10, params={"restricted": True}))
    else:
        comps.append(
            Component("event_earnings", 0.0 if x.earnings_soon else 10.0, 10)
            if x.earnings_soon is not None
            else _miss("event_earnings", 10)
        )
        comps.append(
            Component("event_dilution", 0.0 if x.dilution_upcoming else 10.0, 10)
            if x.dilution_upcoming is not None
            else _miss("event_dilution", 10)
        )
    comps.append(
        Component("liquidity", 15 * ramp(x.value20, 5e9, 50e9), 15)
        if x.value20 is not None
        else _miss("liquidity", 15)
    )
    return finalize(Analyst.RISK, comps)
