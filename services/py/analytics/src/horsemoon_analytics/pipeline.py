"""The nightly DAG of docs/10 §0 over in-memory inputs, for the last `days` sessions up to `end`.

1 indicators → 2 bases → 3 stage + flags → 4 sector waves (weekly) → 5 regime → 6 trade plan
→ 7 analysts ×6 → 8 convergence + verdict → 9 early score → 10 rows for scores_daily,
plus breadth, brief and signals. Pure: `db.py` loads `Inputs` and writes `Outputs`.
"""

from __future__ import annotations

import math
import re
from bisect import bisect_right
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta, timezone
from statistics import median

import numpy as np

from horsemoon_common.enums import Analyst, Flag, Regime, SectorPhase, Verdict

from . import MODEL_VERSION
from . import analysts as an
from . import rationale as rt
from . import screener as scr
from ._math import num
from .base_pivot import Base, StageInputs, classify_stage, tightness, walk_bases
from .breadth import BreadthItem, breadth_day
from .brief import SectorLine, brief_lines, regime_rationale
from .convergence import VerdictInputs, convergence, verdict
from .early_score import early_score
from .indicators import compute_symbol, percentile_rank, sma
from .model_params import get
from .regime import REGIME_MULT
from .regime import run as run_regime
from .sectors_rrg import (
    ROC_WEEKS,
    SMA_WEEKS,
    Z_WEEKS,
    classify_series,
    rs_ratio_and_momentum,
    sector_index,
    sector_score,
    week_ends,
)
from .trade_plan import Plan, build_plan, plan_rows

INDEX_CODE = "VNINDEX"
MIN_SESSIONS = 60  # universe: ≥ 60 sessions (§2)
SHORT_HISTORY = 200
LIQ_MIN_VALUE = float(get("liq.min_value"))
LIQ_MIN_PRICE = int(get("liq.min_price"))
FLOW_SHORT = int(get("flow.window_short"))
FLOW_LONG = int(get("flow.window_long"))
BASE_WARMUP = 300  # sessions replayed before the window so base state is settled
MIN_SECTOR_MEMBERS = 5
WEEKLY_HISTORY = 104
STOCK_TAIL_WEEKS = 12  # weeks of ticker RRG written per run
# Weeks the maths looks back: SMA → z of RS-Ratio → ROC → z of the ROC, plus the tail itself.
STOCK_MATH_WEEKS = (SMA_WEEKS - 1) + (Z_WEEKS - 1) + ROC_WEEKS + (Z_WEEKS - 1) + STOCK_TAIL_WEEKS
RATIO_LAG_DAYS = 45  # quarterly ratios are usable 45 days after quarter end (point-in-time proxy)
VN_TZ = timezone(timedelta(hours=7))
SIGNAL_TYPES = ("breakout", "verdict_change")
BANK_L2 = {"8300"}
BROKER_INSURER_L2 = {"8500", "8700"}
DIVIDEND_TYPES = {"cash_dividend", "stock_dividend", "bonus", "bonus_shares"}
DILUTION_TYPES = {"rights", "rights_issue", "issue", "private_placement"}


# --- inputs / outputs ----------------------------------------------------------------------------
@dataclass
class SymbolInfo:
    symbol: str
    name: str
    exchange: str
    icb_l1: str | None
    icb_l2: str | None
    icb_l3: str | None
    sector_code: str | None
    status: str
    shares_out: int | None
    free_float: float | None


@dataclass
class Bars:
    d: np.ndarray  # datetime64[D]
    o: np.ndarray
    h: np.ndarray
    l: np.ndarray  # noqa: E741
    c: np.ndarray
    v: np.ndarray
    value: np.ndarray


@dataclass
class Flows:
    d: np.ndarray
    foreign: np.ndarray  # foreign_net_val, đồng (NaN = null)
    prop: np.ndarray


@dataclass
class RatioRow:
    period: str
    pe: float | None = None
    pb: float | None = None
    roe: float | None = None
    eps: float | None = None
    eps_yoy: float | None = None
    rev_yoy: float | None = None
    debt_equity: float | None = None
    published_at: date | None = None  # statements' publication date (0005); else quarter end + 45 days


@dataclass
class NewsItem:
    symbol: str
    published: date
    title: str
    sentiment: float | None
    impact: int | None


@dataclass
class CorporateAction:
    symbol: str
    ex_date: date
    type: str
    ratio: float | None
    cash: float | None


@dataclass
class Inputs:
    symbols: dict[str, SymbolInfo]
    bars: dict[str, Bars]  # stocks and indices (INDEX_CODE)
    flows: dict[str, Flows]
    ratios: dict[str, list[RatioRow]]
    news: list[NewsItem] | None  # None = no news feed at all
    actions: list[CorporateAction] | None  # None = no corporate-action feed at all
    sector_names: dict[str, str]
    prev_verdicts: dict[str, Verdict]  # verdict on the session before the window


@dataclass
class Outputs:
    days: list[date] = field(default_factory=list)
    indicators: list[dict] = field(default_factory=list)
    scores: list[dict] = field(default_factory=list)
    sector_waves: list[dict] = field(default_factory=list)
    stock_waves: list[dict] = field(default_factory=list)
    regime: list[dict] = field(default_factory=list)
    breadth: list[dict] = field(default_factory=list)
    brief: list[dict] = field(default_factory=list)
    signals: list[dict] = field(default_factory=list)
    screener: list[dict] = field(default_factory=list)
    missing: dict[str, str] = field(default_factory=dict)
    notes: list[str] = field(default_factory=list)
    partial: bool = (
        False  # scored a symbol subset: market-wide rows (regime, breadth, brief, waves) not final
    )

    TABLES = (
        "indicators",
        "scores",
        "sector_waves",
        "stock_waves",
        "regime",
        "breadth",
        "brief",
        "signals",
        "screener",
    )


def exit_code(out: Outputs) -> int:
    return 1 if out.missing else 0


# --- helpers -------------------------------------------------------------------------------------
_ETF = re.compile(r"\b(ETF|quỹ|fund)\b", re.I)


def eligible(info: SymbolInfo) -> bool:
    """Stocks only: 3-character tickers, no ETFs / fund certificates / warrants (§2)."""
    return len(info.symbol) == 3 and info.symbol.isalnum() and not _ETF.search(info.name or "")


def icb_levels(info: SymbolInfo) -> list[tuple[int, str]]:
    """(level, code) for ICB 1–3; L1 derived from the code's first digit when absent (ICB nesting)."""
    l1 = info.icb_l1 or (info.icb_l2[0] + "000" if info.icb_l2 and info.icb_l2[:1].isdigit() else None)
    return [(lvl, code) for lvl, code in ((1, l1), (2, info.icb_l2), (3, info.icb_l3)) if code]


def fund_kind(info: SymbolInfo) -> str:
    if info.icb_l2 in BANK_L2:
        return "bank"
    if info.icb_l2 in BROKER_INSURER_L2:
        return "broker_insurer"
    return "nonfin"


def _period_available(period: str) -> date | None:
    m = re.fullmatch(r"(\d{4})Q([1-4])", period or "")
    if not m:
        return None
    y, q = int(m.group(1)), int(m.group(2))
    end = date(y, 12, 31) if q == 4 else date(y, 3 * q + 1, 1) - timedelta(days=1)
    return end + timedelta(days=RATIO_LAG_DAYS)


def _f(x) -> float | None:
    return num(x)


def _ts(d: date) -> datetime:
    return datetime.combine(d, time(15, 0), VN_TZ)


@dataclass
class _Sym:
    info: SymbolInfo
    bars: Bars
    ind: dict[str, np.ndarray]
    bases: list[Base | None]  # aligned to bars from `base_start`
    base_start: int
    pos: dict  # np.datetime64 → index


def _bench_aligned(sym_d: np.ndarray, bench: Bars | None) -> np.ndarray | None:
    if bench is None:
        return None
    idx = np.searchsorted(bench.d, sym_d)
    idx = np.clip(idx, 0, len(bench.d) - 1)
    return np.where(bench.d[idx] == sym_d, bench.c[idx], np.nan)


# --- step 1–2: per symbol ------------------------------------------------------------------------
def _prepare(inputs: Inputs, end: np.datetime64, days: int) -> tuple[dict[str, _Sym], Bars | None]:
    bench = inputs.bars.get(INDEX_CODE)
    if bench is not None:
        k = int(np.searchsorted(bench.d, end, side="right"))
        bench = Bars(*(getattr(bench, f)[:k] for f in ("d", "o", "h", "l", "c", "v", "value")))
        if len(bench.d) == 0:
            bench = None
    out: dict[str, _Sym] = {}
    for sym, info in inputs.symbols.items():
        b = inputs.bars.get(sym)
        if b is None or not eligible(info):
            continue
        k = int(np.searchsorted(b.d, end, side="right"))
        if k < MIN_SESSIONS:
            continue
        b = Bars(*(getattr(b, f)[:k] for f in ("d", "o", "h", "l", "c", "v", "value")))
        # Ingest drops VCI's traded value before ~04/2025 (unit mismatch); use close × volume there.
        b.value = np.where(np.isnan(b.value), b.c * b.v, b.value)
        ind = compute_symbol(h=b.h, l=b.l, c=b.c, v=b.v, value=b.value, bench=_bench_aligned(b.d, bench))
        start = max(0, k - days - BASE_WARMUP)
        bases = walk_bases(b.h[start:], b.l[start:], b.c[start:], ind["vol_ratio20"][start:], info.exchange)
        out[sym] = _Sym(info, b, ind, bases, start, {d: i for i, d in enumerate(b.d[start:].tolist(), start)})
    return out, bench


def _base_at(s: _Sym, t: int) -> Base | None:
    b = s.bases[t - s.base_start]
    if b is None:
        return None
    # Indices inside Base are relative to base_start; shift them back to bar indices.
    shift = s.base_start
    return Base(
        b.status,
        b.high_idx + shift,
        b.high,
        b.pivot,
        b.low,
        b.depth,
        None if b.breakout_idx is None else b.breakout_idx + shift,
        b.bo_vol_ratio,
        None if b.failed_idx is None else b.failed_idx + shift,
        b.s_bo,
    )


# --- step 4: sector waves ------------------------------------------------------------------------
@dataclass
class _Wave:
    phase: SectorPhase
    score: int
    rs_ratio: float
    rs_mom: float


def _ffill(x: np.ndarray) -> np.ndarray:
    idx = np.where(~np.isnan(x), np.arange(len(x)), 0)
    np.maximum.accumulate(idx, out=idx)
    out = x[idx]
    return out


def _sector_waves(
    syms: dict[str, _Sym],
    bench: Bars | None,
    cal: np.ndarray,
    end: np.datetime64,
    names: dict[str, str],
    min_members: int,
    out: Outputs,
) -> dict[str, list[tuple[date, _Wave]]]:
    """Weekly RRG per ICB sector; returns code → [(week date, wave)] for the analysts."""
    groups: dict[tuple[int, str], list[str]] = defaultdict(list)
    for sym, s in syms.items():
        for lvl, code in icb_levels(s.info):
            groups[(lvl, code)].append(sym)
    waves: dict[str, list[tuple[date, _Wave]]] = {}
    if bench is None or len(cal) == 0:
        return waves
    n = len(cal)
    bench_c = _ffill(_bench_aligned(cal, bench))  # a missing index bar must not blank 62 weeks of z-scores
    total_value = np.zeros(n)
    mats: dict[str, tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]] = {}
    for sym, s in syms.items():
        idx = np.searchsorted(cal, s.bars.d)  # every bar date is in the calendar (union of bar dates)
        c, ma, v20 = np.full(n, np.nan), np.full(n, np.nan), np.full(n, np.nan)
        val = np.zeros(n)
        c[idx], ma[idx], v20[idx] = s.bars.c, s.ind["ma50"], s.ind["value20"]
        val[idx] = np.nan_to_num(s.bars.value)
        mats[sym] = (c, val, ma, v20)
        total_value += val
    ends = week_ends(cal)
    ends = ends[cal[ends] <= end]
    for (lvl, code), members in sorted(groups.items()):
        if len(members) < min_members:
            continue
        c = np.vstack([mats[m][0] for m in members])
        val = np.vstack([mats[m][1] for m in members])
        ma = np.vstack([mats[m][2] for m in members])
        info = [syms[m].info for m in members]
        if all(i.shares_out and i.free_float for i in info):
            w = c * np.array([[i.shares_out * float(i.free_float)] for i in info])
        else:  # documented fallback (docs/10 §10): weight by 20-session traded value
            w = np.vstack([mats[m][3] for m in members])
        w = np.nan_to_num(w)
        index = sector_index(c, w)
        ratio, mom = rs_ratio_and_momentum(list(index[ends]), list(bench_c[ends]))
        ok = [i for i in range(len(ends)) if not (math.isnan(ratio[i]) or math.isnan(mom[i]))]
        if not ok:
            continue
        phases = classify_series([(ratio[i], mom[i]) for i in ok])
        sec_val = val.sum(axis=0)
        with np.errstate(divide="ignore", invalid="ignore"):
            share = np.where(total_value > 0, sec_val / total_value, np.nan)
            above = np.nansum(c > ma, axis=0) / np.maximum((~np.isnan(ma)).sum(axis=0), 1)
        fl = [syms[m] for m in members]
        prev_score = None
        series = []
        for j, i in enumerate(ok):
            t = int(ends[i])
            s5 = np.nanmean(share[max(0, t - (FLOW_SHORT - 1)) : t + 1])
            s20 = np.nanmean(share[max(0, t - (FLOW_LONG - 1)) : t + 1])
            ratio_share = s5 / s20 if s20 and not math.isnan(s20) else 1.0
            score = sector_score(ratio[i], mom[i], float(above[t]), ratio_share)
            d = cal[t].astype(object)
            series.append((d, _Wave(phases[j], score, ratio[i], mom[i])))
            if j >= len(ok) - WEEKLY_HISTORY:
                foreign, prop = _sector_flows(fl, cal[max(0, t - 4)], cal[t])
                out.sector_waves.append(
                    {
                        "sector_code": code,
                        "d": d,
                        "rs_ratio": round(ratio[i], 2),
                        "rs_momentum": round(mom[i], 2),
                        "phase": phases[j].value,
                        "score": score,
                        "delta": None if prev_score is None else score - prev_score,
                        "share": round(float(s5) * 100, 2),
                        "index_value": round(float(index[t]), 2),
                        "index_change": round(float((index[t] / index[t - 1] - 1) * 100), 2) if t else None,
                        "foreign_net": foreign,
                        "prop_net": prop,
                        "level": lvl,
                        "members": len(members),
                    }
                )
            prev_score = score
        waves[code] = series
    return waves


def _stock_waves(
    syms: dict[str, _Sym], bench: Bars | None, cal: np.ndarray, end: np.datetime64, out: Outputs
) -> None:
    """Weekly RRG per ticker vs the index (same maths as sectors); last STOCK_TAIL_WEEKS valid weeks."""
    if bench is None or len(cal) == 0:
        return
    ends = week_ends(cal)
    ends = ends[cal[ends] <= end][-STOCK_MATH_WEEKS:]
    bench_w = list(_ffill(_bench_aligned(cal, bench))[ends])
    for sym, s in syms.items():
        c = np.full(len(cal), np.nan)
        c[np.searchsorted(cal, s.bars.d)] = s.bars.c
        c = _ffill(c)
        c[cal > s.bars.d[-1]] = np.nan  # forward-fill only inside the symbol's listed span
        ratio, mom = rs_ratio_and_momentum(list(c[ends]), bench_w)
        ok = [i for i in range(len(ends)) if not (math.isnan(ratio[i]) or math.isnan(mom[i]))]
        phases = classify_series([(ratio[i], mom[i]) for i in ok])
        for i, phase in list(zip(ok, phases, strict=True))[-STOCK_TAIL_WEEKS:]:
            out.stock_waves.append(
                {
                    "symbol": sym,
                    "d": cal[ends[i]].astype(object),
                    "rs_ratio": round(ratio[i], 2),
                    "rs_momentum": round(mom[i], 2),
                    "phase": phase.value,
                }
            )


def _sector_flows(
    members: list[_Sym], start: np.datetime64, stop: np.datetime64
) -> tuple[int | None, int | None]:
    f = p = None
    for s in members:
        fl = getattr(s, "flows", None)
        if fl is None:
            continue
        m = (fl.d >= start) & (fl.d <= stop)
        if m.any():
            fv, pv = fl.foreign[m], fl.prop[m]
            if not np.isnan(fv).all():
                f = (f or 0) + int(np.nansum(fv))
            if not np.isnan(pv).all():
                p = (p or 0) + int(np.nansum(pv))
    return f, p


def _wave_at(
    waves: dict[str, list[tuple[date, _Wave]]], codes: list[str], d: date
) -> tuple[str | None, _Wave | None]:
    for code in codes:
        series = waves.get(code)
        if not series:
            continue
        i = bisect_right([x[0] for x in series], d) - 1
        if i >= 0:
            return code, series[i][1]
    return None, None


# --- step 7 inputs -------------------------------------------------------------------------------
class _Fund:
    """Point-in-time fundamentals with sector medians."""

    def __init__(self, inputs: Inputs, syms: dict[str, _Sym]):
        self.rows: dict[str, list[tuple[date, RatioRow]]] = {}
        for sym, rows in inputs.ratios.items():
            dated = [(r.published_at or _period_available(r.period), r) for r in rows]
            self.rows[sym] = sorted(((a, r) for a, r in dated if a), key=lambda x: x[0])
        self.members: dict[str | None, list[str]] = defaultdict(list)
        for sym, s in syms.items():
            self.members[s.info.icb_l2].append(sym)
        self._med: dict[tuple[str, date], dict[str, float | None]] = {}

    def history(self, sym: str, d: date) -> list[RatioRow]:
        return [r for a, r in self.rows.get(sym, []) if a <= d]

    def medians(self, sector: str | None, d: date) -> dict[str, float | None]:
        key = (sector or "", d)
        if key not in self._med:
            vals: dict[str, list[float]] = defaultdict(list)
            for sym in self.members.get(sector, []):
                h = self.history(sym, d)
                if h:
                    for f in ("roe", "pe", "pb"):
                        x = _f(getattr(h[-1], f))
                        if x is not None and (f == "roe" or x > 0):
                            vals[f].append(x)
            self._med[key] = {f: (median(v) if len(v) >= 3 else None) for f, v in vals.items()}
        return self._med[key]

    def inputs(self, info: SymbolInfo, d: date) -> tuple[an.FundInputs, dict, dict]:
        h = self.history(info.symbol, d)
        if not h:
            return an.FundInputs(kind=fund_kind(info)), {}, {}
        last = h[-1]
        med = self.medians(info.icb_l2, d)
        # Ingest stores TTM figures per quarter (eps = TTM profit / shares, eps_yoy = TTM vs TTM a year
        # earlier), so they feed the TTM growth component; a quarterly EPS series is not available.
        eps = [_f(r.eps) for r in h]
        prev_loss = curr_loss = None
        if eps and eps[-1] is not None:
            curr_loss = eps[-1] <= 0
            if len(eps) >= 5 and eps[-5] is not None:
                prev_loss = eps[-5] <= 0

        def pct(field_: str) -> float | None:
            xs = [_f(getattr(r, field_)) for r in h[-20:]]
            xs = [x for x in xs if x is not None and x > 0]
            cur = _f(getattr(last, field_))
            if len(xs) < 8 or cur is None or cur <= 0:
                return None
            return 100 * sum(1 for x in xs if x < cur) / (len(xs) - 1) if len(xs) > 1 else None

        fi = an.FundInputs(
            kind=fund_kind(info),
            eps_q_yoy=None,
            eps_ttm_yoy=_f(last.eps_yoy),
            ttm_prev_loss=prev_loss,
            ttm_curr_loss=curr_loss,
            roe=_f(last.roe),
            roe_sector_median=med.get("roe"),
            pe=_f(last.pe),
            pe_pct5y=pct("pe"),
            pe_sector_median=med.get("pe"),
            pb=_f(last.pb),
            pb_pct5y=pct("pb"),
            pb_sector_median=med.get("pb"),
            debt_equity=_f(last.debt_equity),
        )
        facts = {
            "pe": _f(last.pe),
            "pb": _f(last.pb),
            "roe": _f(last.roe),
            "eps_yoy": _f(last.eps_yoy),
            "rev_yoy": _f(last.rev_yoy),
            "de": _f(last.debt_equity),
        }
        return fi, facts, med


def _window_sum(
    fl: Flows | None,
    arr: str,
    start: np.datetime64,
    stop: np.datetime64,
    expected: np.ndarray,
) -> float | None:
    if fl is None:
        return None
    m = (fl.d >= start) & (fl.d <= stop)
    x = getattr(fl, arr)[m]
    dates = fl.d[m]
    if len(x) == 0 or len(x) != len(expected) or not np.array_equal(dates, expected) or np.isnan(x).any():
        return None
    return float(x.sum())


# --- main ----------------------------------------------------------------------------------------
def compute(
    inputs: Inputs,
    *,
    end: date,
    days: int = 1,
    symbols: tuple[str, ...] | None = None,
    min_sector_members: int = MIN_SECTOR_MEMBERS,
) -> Outputs:
    out = Outputs(partial=bool(symbols))
    end64 = np.datetime64(end, "D")
    syms, bench = _prepare(inputs, end64, days)
    for sym, fl in inputs.flows.items():
        if sym in syms:
            syms[sym].flows = fl  # type: ignore[attr-defined]
    cal = (
        np.unique(np.concatenate([s.bars.d for s in syms.values()]))
        if syms
        else np.array([], "datetime64[D]")
    )
    cal = cal[cal <= end64]
    window = cal[-days:] if days > 0 else cal[:0]
    out.days = [d.astype(object) for d in window]
    if bench is None:
        out.notes.append(
            f"no {INDEX_CODE} bars: RS line/rs_mom, beta, regime and sector waves are unavailable"
        )

    # Cross-sectional ranks and liquidity on the window days.
    universe = list(syms)
    order = {sym: i for i, sym in enumerate(universe)}

    def matrix(key: str, dates: np.ndarray) -> np.ndarray:
        m = np.full((len(universe), len(dates)), np.nan)
        if len(dates) == 0:
            return m
        for sym, s in syms.items():
            src = getattr(s.bars, key) if key in ("c", "value") else s.ind[key]
            idx = np.clip(np.searchsorted(dates, s.bars.d), 0, len(dates) - 1)
            ok = dates[idx] == s.bars.d
            m[order[sym], idx[ok]] = src[ok]
        return m

    rs_rating = np.apply_along_axis(percentile_rank, 0, matrix("rs_raw", window)) if universe else None
    rs_mom = np.apply_along_axis(percentile_rank, 0, matrix("rs_mom_raw", window)) if universe else None

    # Step 4: sector waves (weekly).
    waves = _sector_waves(syms, bench, cal, end64, inputs.sector_names, min_sector_members, out)
    _stock_waves(syms, bench, cal, end64, out)

    # Step 5: regime on the benchmark's calendar; breadth = % liquid universe above MA50.
    regime_at: dict[date, tuple[Regime, int]] = {}
    if bench is not None and universe:
        bd = bench.d
        close_m, ma_m, v20_m = matrix("c", bd), matrix("ma50", bd), matrix("value20", bd)
        liquid = (v20_m >= LIQ_MIN_VALUE) & (close_m >= LIQ_MIN_PRICE) & ~np.isnan(ma_m)
        with np.errstate(divide="ignore", invalid="ignore"):
            breadth = np.where(liquid.sum(0) > 0, ((close_m > ma_m) & liquid).sum(0) / liquid.sum(0), np.nan)
        days_r = run_regime(bench.c, bench.value, sma(bench.c, 50), sma(bench.c, 200), breadth)
        flows_by_day = defaultdict(float)
        has_flows = False
        for sym in universe:
            fl = getattr(syms[sym], "flows", None)
            if fl is not None:
                for d, f in zip(fl.d.tolist(), fl.foreign.tolist(), strict=True):
                    if not math.isnan(f):
                        flows_by_day[d] += f
                        has_flows = True
        wset = set(window.tolist())
        for t, r in enumerate(days_r):
            d = bd[t].astype(object)
            regime_at[d] = (r.state, r.exposure)
            if d not in wset:
                continue
            fdays = [flows_by_day[x] for x in bd[max(0, t - 4) : t + 1].tolist()] if has_flows else None
            b = None if math.isnan(breadth[t]) else float(breadth[t])
            bp = None if t < 10 or math.isnan(breadth[t - 10]) else float(breadth[t - 10])
            out.regime.append(
                {
                    "d": d,
                    "state": r.state.value,
                    "exposure_pct": r.exposure,
                    "distribution_days": r.dd,
                    "breadth": None if b is None else round(b * 100, 1),
                    "rationale": regime_rationale(
                        since=bd[r.since].astype(object),
                        sessions=t - r.since + 1,
                        dd=r.dd,
                        breadth=b,
                        breadth_prev=bp,
                        foreign_days=fdays,
                    ),
                }
            )

    fund = _Fund(inputs, syms)
    news_by_sym: dict[str, list[NewsItem]] = defaultdict(list)
    for n in inputs.news or []:
        news_by_sym[n.symbol].append(n)
    acts_by_sym: dict[str, list[CorporateAction]] = defaultdict(list)
    for a in inputs.actions or []:
        acts_by_sym[a.symbol].append(a)
    # Each stock's share of its ICB L2 sector's traded value, on the full calendar (flow analyst).
    value_m = np.nan_to_num(matrix("value", cal))
    sec_total: dict[str, np.ndarray] = defaultdict(lambda: np.zeros(len(cal)))
    for sym in universe:
        sec_total[syms[sym].info.icb_l2 or ""] += value_m[order[sym]]
    cal_pos = {d: i for i, d in enumerate(cal.tolist())}
    targets = [s for s in universe if not symbols or s in symbols]
    prev_verdict = dict(inputs.prev_verdicts)
    early_today: dict[date, list[str]] = defaultdict(list)
    breakouts_today: dict[date, list[str]] = defaultdict(list)

    for j, d64 in enumerate(window):
        d = d64.astype(object)
        regime, exposure = regime_at.get(d, (None, None))
        mult = REGIME_MULT[regime] if regime is not None else None
        # Breadth items + sector traded value for the day.
        items: list[BreadthItem] = []
        rs_by_sector: dict[str, list[float]] = defaultdict(list)
        for sym in universe:
            s = syms[sym]
            t = s.pos.get(d64.item())
            if t is None:
                continue
            if t > 0:
                prior = s.bars.c[max(0, t - 252) : t]
                items.append(
                    BreadthItem(
                        s.info.exchange,
                        float(s.bars.c[t]),
                        float(s.bars.c[t - 1]),
                        num(s.ind["ma50"][t]),
                        float(prior.max()) if t >= 20 else None,
                        float(prior.min()) if t >= 20 else None,
                    )
                )
            rr = rs_rating[order[sym], j] if rs_rating is not None else np.nan
            if not math.isnan(rr):
                rs_by_sector[s.info.icb_l2 or ""].append(float(rr))
        for ex, r in breadth_day(items).items():
            out.breadth.append(
                {
                    "d": d,
                    "exchange": ex,
                    **{k: r[k] for k in ("adv", "dec", "unch", "ceil", "floor", "new_high", "new_low")},
                    "above_ma50": round(r["above_ma50"], 1),
                }
            )

        for sym in targets:
            s = syms[sym]
            t = s.pos.get(d64.item())
            if t is None:
                continue
            row, ind_row, sig = _score_symbol(
                s,
                t,
                d,
                inputs,
                fund,
                waves,
                regime,
                exposure,
                mult,
                rs_rating[order[sym], j],
                rs_mom[order[sym], j],
                news_by_sym,
                acts_by_sym,
                _share(value_m[order[sym]], sec_total[s.info.icb_l2 or ""], cal_pos[d]),
                rs_by_sector,
                prev_verdict.get(sym),
                with_rationale=(j == len(window) - 1),
            )
            out.scores.append(row)
            out.indicators.append(ind_row)
            out.screener.append(_screener_row(s, t, d, cal, cal_pos[d]))
            out.signals.extend(sig)
            if any(x["type"] == "breakout" for x in sig):
                breakouts_today[d].append(sym)
            if row["verdict"] == Verdict.EARLY.value and prev_verdict.get(sym) not in (None, Verdict.EARLY):
                early_today[d].append(sym)
            prev_verdict[sym] = Verdict(row["verdict"])

        if j == len(window) - 1:
            _note_band_breaches(out, d)

        # Brief.
        allb = next((b for b in out.breadth if b["d"] == d and b["exchange"] == "ALL"), None)
        if allb is not None:
            bi = None
            if bench is not None:
                k = int(np.searchsorted(bench.d, d64))
                if k < len(bench.d) and bench.d[k] == d64 and k > 0:
                    bi = (bench.c[k] / 100, bench.c[k] / bench.c[k - 1] - 1)
            lines = brief_lines(
                index_close=bi[0] if bi else None,
                index_change=bi[1] if bi else None,
                regime=regime,
                exposure=exposure,
                adv=allb["adv"],
                dec=allb["dec"],
                above_ma50=allb["above_ma50"],
                sectors=_sector_lines(out.sector_waves, d, inputs.sector_names),
                breakouts=breakouts_today[d],
                new_early=early_today[d],
            )
            out.brief.append({"d": d, "lines": lines, "model_version": MODEL_VERSION})

    for name in Outputs.TABLES:
        if not getattr(out, name) and name != "signals":
            out.missing[name] = _why(name, syms, bench, window)
    return out


def _screener_row(s: _Sym, t: int, d: date, cal: np.ndarray, J: int) -> dict:
    ex = s.info.exchange
    return {
        "symbol": s.info.symbol,
        "d": d,
        **scr.perf_fields(s.bars, s.ind, t, cal, J, ex),
        **scr.accumulation(s.bars, t, ex),
        **scr.bounce(s.bars, s.ind, t),
        "model_version": scr.SCREENER_VERSION,
    }


def _note_band_breaches(out: Outputs, d: date) -> None:
    bad = [r for r in out.screener if r["d"] == d and r["band_breach"]]
    if bad:
        names = ", ".join(f"{r['symbol']} {r['r1'] * 100:+.2f}%" for r in bad[:20])
        out.notes.append(f"screener: {len(bad)} rows beyond the daily band, excluded: {names}")


def _why(name: str, syms: dict, bench, window) -> str:
    if not len(window):
        return "no trading sessions on or before the run date"
    if not syms:
        return "no symbol with ≥ 60 sessions of bars"
    if name in ("regime", "sector_waves", "stock_waves") and bench is None:
        return f"no {INDEX_CODE} bars"
    if name == "sector_waves":
        return f"no ICB sector with ≥ {MIN_SECTOR_MEMBERS} members and ≥ 116 weeks of history"
    if name == "stock_waves":
        return "no symbol with ≥ 116 weeks of history"
    return "no rows produced"


def _sector_lines(rows: list[dict], d: date, names: dict[str, str]) -> list[SectorLine]:
    out = []
    for r in rows:
        if r["d"] == d and r["level"] == 2:
            out.append(
                SectorLine(
                    names.get(r["sector_code"], r["sector_code"]),
                    SectorPhase(r["phase"]),
                    r["score"],
                    r["delta"],
                    r["foreign_net"],
                )
            )
    return out


def _share(mine: np.ndarray, sector: np.ndarray, k: int) -> tuple[float | None, float | None]:
    """(TB5, TB20) of the stock's share in its sector's traded value up to calendar index k."""
    with np.errstate(divide="ignore", invalid="ignore"):
        sh = np.where(
            sector[max(0, k - 19) : k + 1] > 0,
            mine[max(0, k - 19) : k + 1] / sector[max(0, k - 19) : k + 1],
            np.nan,
        )
    s5 = (
        float(np.nanmean(sh[-FLOW_SHORT:]))
        if len(sh) >= FLOW_SHORT and not np.isnan(sh[-FLOW_SHORT:]).all()
        else None
    )
    s20 = (
        float(np.nanmean(sh))
        if len(sh) >= FLOW_LONG and not np.isnan(sh).all()
        else None
    )
    return s5, s20


def _score_symbol(
    s: _Sym,
    t: int,
    d: date,
    inputs: Inputs,
    fund: _Fund,
    waves,
    regime,
    exposure,
    mult,
    rs_r,
    rs_m,
    news_by_sym,
    acts_by_sym,
    share: tuple[float | None, float | None],
    rs_by_sector,
    prev: Verdict | None,
    with_rationale: bool,
):
    info, b, ind = s.info, s.bars, s.ind
    g = {k: num(v[t]) for k, v in ind.items()}
    g["rs_rating"], g["rs_mom"] = num(rs_r), num(rs_m)
    close = float(b.c[t])
    base = _base_at(s, t)
    valid = base is not None and base.valid
    pivot = base.pivot if base is not None and base.status in ("forming", "broken_out", "failed") else None
    pdist = (close - pivot) / pivot if valid and pivot else None
    tight = tightness(b.h, b.l, t)
    short = t + 1 < SHORT_HISTORY
    failed_recent = base is not None and base.status == "failed"
    stage, flags = classify_stage(
        StageInputs(
            close=close,
            ma50=g["ma50"],
            ma200=None if short else g["ma200"],
            ma50_slope10=g["ma50_slope10"],
            base_valid=valid,
            base_status=base.status if base else None,
            pivot=pivot if valid else None,
            pivot_dist=pdist,
            s_bo=base.s_bo if base is not None and base.status == "broken_out" else None,
            bo_vol_ratio=base.bo_vol_ratio if base is not None else None,
            failed_recent=failed_recent,
            rs_rating=g["rs_rating"],
            rs_mom=g["rs_mom"],
            short_history=short,
        )
    )
    flags = list(flags)
    if (g["value20"] is not None and g["value20"] < LIQ_MIN_VALUE) or close < LIQ_MIN_PRICE:
        flags.append(Flag.ILLIQUID)
    if info.status != "listed":
        flags.append(Flag.RESTRICTED)

    # Step 6: provisional plan (risk needs the stop distance).
    low10 = float(b.l[max(0, t - 9) : t + 1].min())
    high252 = float(b.h[max(0, t - 251) : t + 1].max())
    plan: Plan | None = build_plan(
        stage=stage,
        close=close,
        pivot=pivot if valid else None,
        ma20=g["ma20"],
        atr14=g["atr14"],
        low10=low10,
        high252=high252,
        exchange=info.exchange,
        regime_mult=mult,
    )

    # Step 7: analysts.
    t5, t19 = max(0, t - (FLOW_SHORT - 1)), max(0, t - (FLOW_LONG - 1))
    fl = getattr(s, "flows", None)
    d0_20, d0_5, dt = b.d[t19], b.d[t5], b.d[t]
    foreign20 = _window_sum(fl, "foreign", d0_20, dt, b.d[t19 : t + 1])
    prop20 = _window_sum(fl, "prop", d0_20, dt, b.d[t19 : t + 1])
    foreign5 = _window_sum(fl, "foreign", d0_5, dt, b.d[t5 : t + 1])
    prop5 = _window_sum(fl, "prop", d0_5, dt, b.d[t5 : t + 1])
    value20sum = float(np.nansum(b.value[t19 : t + 1]))
    value5 = float(np.nansum(b.value[t5 : t + 1]))
    share5, share20 = share
    fi, facts, med = fund.inputs(info, d)
    codes = [c for _, c in icb_levels(info) if c]
    wave_code, wave = _wave_at(
        waves, ([info.sector_code] if info.sector_code else []) + codes[1:2] + codes[:1], d
    )
    items = None
    news_rows = []
    if inputs.news is not None:
        rel = [n for n in news_by_sym.get(info.symbol, []) if 0 <= (d - n.published).days <= 30]
        rel.sort(key=lambda n: n.published, reverse=True)
        items = [(n.sentiment or 0.0, n.impact or 1, float((d - n.published).days)) for n in rel]
        news_rows = [(n.title, n.sentiment or 0.0) for n in rel]
    div = dil = None
    events: list[str] = []
    if inputs.actions is not None:
        div = dil = False
        for a in acts_by_sym.get(info.symbol, []):
            if 0 < (a.ex_date - d).days <= 30:
                if a.type in DIVIDEND_TYPES and (a.type != "cash_dividend" or (a.cash or 0) >= 0.05 * close):
                    div = True
                    events.append(f"Sự kiện quyền sắp tới ({a.type}) ngày {a.ex_date:%d/%m}.")
                if a.type in DILUTION_TYPES:
                    dil = True
                    events.append(f"Phát hành thêm cổ phiếu ngày {a.ex_date:%d/%m}: rủi ro pha loãng.")
    cap = close * info.shares_out if info.shares_out else None
    results = {
        Analyst.TECH: an.tech(
            an.TechInputs(
                close=close,
                ma50=g["ma50"],
                ma200=None if short else g["ma200"],
                ma200_slope20=g["ma200_slope20"],
                rs_rating=g["rs_rating"],
                rs_mom=g["rs_mom"],
                base_valid=valid,
                base_depth=base.depth if valid else None,
                tightness=tight,
                pivot_dist=pdist,
                dryup=g["dryup"],
                bo_vol_ratio=base.bo_vol_ratio if base is not None and base.status == "broken_out" else None,
                rsi14=g["rsi14"],
            )
        ),
        Analyst.FUND: an.fund(fi),
        Analyst.FLOW: an.flow(
            an.FlowInputs(
                foreign_net20=foreign20,
                prop_net20=prop20,
                value20sum=value20sum,
                udv50=g["udv50"],
                share5=share5,
                share20=share20,
            )
        ),
        Analyst.MACRO: an.macro(
            an.MacroInputs(phase=wave.phase if wave else None, sector_score=wave.score if wave else None)
        ),
        Analyst.NEWS: an.news(
            an.NewsInputs(
                items=items,
                dividend_or_bonus_upcoming=div,
                dilution_upcoming=dil,
                insider_net90=None,
                market_cap=cap,
            )
        ),
        Analyst.RISK: an.risk(
            an.RiskInputs(
                sl_pct=plan.sl_pct if plan else None,
                atr14=g["atr14"],
                close=close,
                beta=g["beta252"],
                restricted=Flag.RESTRICTED in flags,
                earnings_soon=None,
                dilution_upcoming=dil,
                value20=g["value20"],
            )
        ),
    }
    scores = {a: r.score for a, r in results.items()}
    if any(v is None for v in scores.values()):
        flags.append(Flag.PARTIAL_ANALYSTS)
    conv = convergence(scores)
    v = verdict(
        VerdictInputs(
            convergence=conv,
            scores=scores,
            stage=stage,
            flags=flags,
            rr=plan.rr if plan else None,
            regime=regime,
            pivot_dist=pdist,
            vol_ratio20=g["vol_ratio20"],
            previous=prev,
        )
    )
    es = early_score(
        pivot_dist=pdist,
        dryup=g["dryup"],
        vol_ratio=g["vol_ratio20"],
        rs_rating=g["rs_rating"],
        rs_mom=g["rs_mom"],
        phase=wave.phase if wave else None,
        tightness=tight,
        regime=regime,
    )
    rationale = None
    if with_rationale:
        hi120, lo120 = float(b.h[max(0, t - 119) : t + 1].max()), float(b.l[max(0, t - 119) : t + 1].min())
        sec_rs = rs_by_sector.get(info.icb_l2 or "")
        ctx = rt.Context(
            symbol=info.symbol,
            close=close,
            prev_close=float(b.c[t - 1]) if t else None,
            ind={
                **g,
                "macd_prev": num(ind["macd"][t - 1]) if t else None,
                "macd_sig_prev": num(ind["macd_sig"][t - 1]) if t else None,
            },
            base=base,
            pivot_dist=pdist,
            stage=stage,
            flags=flags,
            plan=plan,
            results=results,
            convergence=conv,
            verdict=v,
            regime=regime,
            exposure=exposure,
            sector_name=inputs.sector_names.get(wave_code or "", None),
            sector_phase=wave.phase if wave else None,
            sector_score=wave.score if wave else None,
            sector_rs_avg=float(np.mean(sec_rs)) if sec_rs and len(sec_rs) >= 3 else None,
            foreign5=foreign5,
            prop5=prop5,
            value5=value5,
            fundamentals=facts,
            pe_median=med.get("pe"),
            roe_median=med.get("roe"),
            market_cap=cap,
            news=news_rows,
            events=events,
            hi120=hi120,
            lo120=lo120,
        )
        rationale = rt.build(ctx)
    vol_x = g["vol_ratio20"]
    row = {
        "symbol": info.symbol,
        "d": d,
        **{a.value: scores[a] for a in Analyst},
        "convergence": conv,
        "early_score": es,
        "verdict": v.value,
        "stage": stage.value,
        "flags": sorted({f.value for f in flags}),
        "plan": plan_rows(plan) if plan else None,
        "rationale": rationale,
        "model_version": MODEL_VERSION,
        "rs_ratio": g["rs_rating"],
        "rs_momentum": g["rs_mom"],
        "vol_x": None if vol_x is None else round(vol_x, 2),
        "pivot_dist": None if pdist is None else round(pdist * 100, 2),
    }

    def rnd(x, k=None):
        return None if x is None else (int(round(x)) if k is None else round(x, k))

    ind_row = {
        "symbol": info.symbol,
        "d": d,
        "ma20": rnd(g["ma20"]),
        "ma50": rnd(g["ma50"]),
        "ma200": rnd(g["ma200"]),
        "rsi14": rnd(g["rsi14"], 2),
        "macd": rnd(g["macd"], 2),
        "macd_sig": rnd(g["macd_sig"], 2),
        "atr14": rnd(g["atr14"]),
        "vol_ratio20": rnd(g["vol_ratio20"], 3),
        "rs_rating": rnd(g["rs_rating"]),
        "base_depth": round(base.depth, 4) if valid else None,
        "pivot": pivot,
        "rs_mom": rnd(g["rs_mom"]),
        "dryup": rnd(g["dryup"], 3),
        "udv50": rnd(g["udv50"], 3),
        "tightness": round(tight, 4) if not math.isnan(tight) else None,
        "beta252": rnd(g["beta252"], 3),
        "ma50_slope10": rnd(g["ma50_slope10"], 4),
        "ma200_slope20": rnd(g["ma200_slope20"], 4),
        "base_status": base.status if base else None,
        "breakout_date": b.d[base.breakout_idx].astype(object)
        if base and base.breakout_idx is not None
        else None,
        "value20": rnd(g["value20"]),
    }
    sig = []
    if base is not None and base.status == "broken_out" and base.s_bo == 0:
        sig.append(
            {
                "symbol": info.symbol,
                "ts": _ts(d),
                "type": "breakout",
                "payload": {
                    "d": d.isoformat(),
                    "pivot": pivot,
                    "close": int(close),
                    "volX": row["vol_x"],
                    "confirmed": (base.bo_vol_ratio or 0) >= 1.4,
                    "stage": stage.value,
                    "source": "analytics",
                },
            }
        )
    if prev is not None and prev.value != v.value:
        sig.append(
            {
                "symbol": info.symbol,
                "ts": _ts(d),
                "type": "verdict_change",
                "payload": {
                    "d": d.isoformat(),
                    "from": prev.value,
                    "to": v.value,
                    "convergence": conv,
                    "stage": stage.value,
                    "source": "analytics",
                },
            }
        )
    return row, ind_row, sig
