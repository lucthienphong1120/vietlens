"""Signal backtests: T+1 fills, T+2 earliest exit, 0.4% round-trip fees + 0.1% slippage
per side, walk-forward (docs/10-analytics-methodology.md §11).

Rules the spec leaves open (also written in docs/10 §11):
- The caller supplies the signals (fixed đồng levels trig / sl / tp); this module knows no scores.
- "T+1" is the symbol's own next bar. No bar for T or no later bar -> skipped "no_bar".
- Limit orders (`Signal.limit`, pullback plans): from T+1 and for `valid` bars, the first bar with volume
  and `l <= trig` fills at min(o, trig); none -> "no_fill"; a fill at or below sl -> "below_stop".
- Ceiling-lock skip: on the entry bar `o >= ceil and h == l` (checked before the trigger).
- Exits are checked from T+2, per bar: gap at the open through sl / tp, then sl, then tp (SL first when
  one bar touches both), then the time stop at the close after `max_hold` bars. Data ending first
  closes the trade at the last close ("end").
- ret = exit·(1-slip)·(1-fees) / (entry·(1+slip)) - 1 and r = ret / ((entry - sl) / entry);
  for a limit fill the risk is the planned (trig - sl) / trig; with `Signal.entry` set, the risk is
  (entry - sl) / entry for every order type.
- Equity: equal weight over the trades open each day, cash (0) otherwise. Sharpe uses ddof=1, sqrt(252),
  rf 0. Max drawdown is measured from a start equity of 1. Turnover is the annualised one-sided
  weight turnover, including the step out of the last position.
- Walk-forward windows are half-open [start, end) in calendar years.
"""

from __future__ import annotations

import datetime as dt
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

import numpy as np

from ._math import round_down_tick
from .breadth import PRICE_BAND
from .screener import ref_at

if TYPE_CHECKING:
    from .pipeline import Bars

ROUND_TRIP_FEES = 0.004
SLIPPAGE_PER_SIDE = 0.001
MAX_HOLD = 20
TRADING_DAYS = 252
GATE_MIN_SIGNALS = 200
GATE_MIN_R = 0.3
GATE_MAX_DROP = 0.05


@dataclass(frozen=True)
class Signal:
    symbol: str
    d: np.datetime64  # EOD signal date T (a datetime.date is accepted)
    exchange: str  # "HOSE" | "HNX" | "UPCOM"
    trig: int  # đồng
    sl: int
    tp: int  # = Plan.tp1; full exit there
    tags: dict[str, str] = field(default_factory=dict)
    limit: bool = False  # True: resting limit buy at `trig` (pullback plans) instead of a stop order
    valid: int = 1  # sessions a limit order stays open, from T+1
    entry: int | None = None  # the plan's entry price; when set, R is measured against (entry - sl) / entry


@dataclass(frozen=True)
class Trade:
    symbol: str
    signal_d: np.datetime64
    entry_d: np.datetime64
    exit_d: np.datetime64
    entry: float  # raw fill: max(o, trig) for a stop order, min(o, trig) for a limit order
    exit: float  # raw exit price
    reason: str  # "sl" | "tp" | "time" | "end"
    sessions: int  # bars after the entry bar
    ret: float  # net of fees and slippage
    r: float  # ret / initial risk
    tags: dict[str, str]


@dataclass(frozen=True)
class Skip:
    symbol: str
    d: np.datetime64
    reason: str  # "no_bar" | "ceiling_lock" | "no_trigger" | "no_fill" | "below_stop"


def simulate(sig: Signal, bars: dict[str, Bars], max_hold: int = MAX_HOLD) -> Trade | Skip:
    if sig.sl >= sig.trig or sig.tp <= sig.trig:
        raise ValueError(f"bad levels for {sig.symbol}: need sl < trig < tp")
    if max_hold < 1:
        raise ValueError(f"max_hold must be >= 1, got {max_hold}")
    if sig.exchange not in PRICE_BAND:
        raise ValueError(f"unknown exchange {sig.exchange!r} for {sig.symbol}")
    if sig.entry is not None and sig.entry <= sig.sl:
        raise ValueError(f"planned entry must be above sl for {sig.symbol}")
    if sig.valid < 1 or (not sig.limit and sig.valid != 1):
        raise ValueError(f"valid must be >= 1, and 1 for a stop order; got {sig.valid}")
    d = np.datetime64(sig.d, "D")
    b = bars.get(sig.symbol)
    if b is None:
        return Skip(sig.symbol, d, "no_bar")
    i = int(np.searchsorted(b.d, d))
    n = len(b.d)
    if i >= n or b.d[i] != d or i + 1 >= n:
        return Skip(sig.symbol, d, "no_bar")
    i += 1
    if sig.limit:  # first session of the order's life that trades at or below the limit
        fill = next((k for k in range(i, min(i + sig.valid, n)) if b.v[k] > 0 and b.l[k] <= sig.trig), None)
        if fill is None:
            return Skip(sig.symbol, d, "no_fill")
        i = fill
        entry = float(min(b.o[i], sig.trig))
        if entry <= sig.sl:  # gapped below the stop: the plan is void
            return Skip(sig.symbol, d, "below_stop")
    else:
        ceil = round_down_tick(ref_at(b, i, sig.exchange) * (1 + PRICE_BAND[sig.exchange]), sig.exchange)
        if b.o[i] >= ceil and b.h[i] == b.l[i]:
            return Skip(sig.symbol, d, "ceiling_lock")
        if b.h[i] < sig.trig:
            return Skip(sig.symbol, d, "no_trigger")
        entry = float(max(b.o[i], sig.trig))
    j, px, reason = n - 1, float(b.c[n - 1]), "end"
    for k in range(i + 1, min(i + max_hold, n - 1) + 1):
        if b.o[k] <= sig.sl:
            px, reason = b.o[k], "sl"
        elif b.o[k] >= sig.tp:
            px, reason = b.o[k], "tp"
        elif b.l[k] <= sig.sl:
            px, reason = sig.sl, "sl"
        elif b.h[k] >= sig.tp:
            px, reason = sig.tp, "tp"
        elif k - i == max_hold:
            px, reason = b.c[k], "time"
        else:
            continue
        j, px = k, float(px)
        break
    ret = px * (1 - SLIPPAGE_PER_SIDE) * (1 - ROUND_TRIP_FEES) / (entry * (1 + SLIPPAGE_PER_SIDE)) - 1
    # A fill can sit just above sl, so prefer the planned risk; without a planned entry: trig or the fill.
    base = sig.entry if sig.entry is not None else (sig.trig if sig.limit else entry)
    r = ret / ((base - sig.sl) / base)
    return Trade(sig.symbol, d, b.d[i], b.d[j], entry, px, reason, j - i, ret, r, sig.tags)


def summary(trades: list[Trade]) -> dict:
    if not trades:
        return {"n": 0, "win_rate": None, "mean_r": None, "mean_sessions": None}
    return {
        "n": len(trades),
        "win_rate": float(np.mean([t.r > 0 for t in trades])),
        "mean_r": float(np.mean([t.r for t in trades])),
        "mean_sessions": float(np.mean([t.sessions for t in trades])),
    }


def _equity(trades: list[Trade], bars: dict[str, Bars]) -> dict:
    if not trades:
        return {
            "equity": {"d": np.array([], "datetime64[D]"), "ret": np.array([]), "equity": np.array([])},
            "sharpe": None,
            "mdd": None,
            "turnover": None,
        }
    cal = np.unique(np.concatenate([b.d for b in bars.values()]))
    cal = cal[(cal >= min(t.entry_d for t in trades)) & (cal <= max(t.exit_d for t in trades))]
    m = np.full((len(trades), len(cal)), np.nan)
    held = np.zeros(m.shape, dtype=bool)  # entry..exit, including dates the symbol has no bar
    for row, t in enumerate(trades):
        held[row, np.searchsorted(cal, t.entry_d) : np.searchsorted(cal, t.exit_d) + 1] = True
        b = bars[t.symbol]
        i, j = int(np.searchsorted(b.d, t.entry_d)), int(np.searchsorted(b.d, t.exit_d))
        last = t.exit * (1 - SLIPPAGE_PER_SIDE) * (1 - ROUND_TRIP_FEES)
        p = np.concatenate([[t.entry * (1 + SLIPPAGE_PER_SIDE)], b.c[i:j], [last]])
        m[row, np.searchsorted(cal, b.d[i : j + 1])] = p[1:] / p[:-1] - 1
    cnt = held.sum(axis=0)
    ret = np.where(cnt > 0, np.nansum(m, axis=0) / np.maximum(cnt, 1), 0.0)
    curve = np.cumprod(1 + ret)
    path = np.concatenate([[1.0], curve])
    mdd = float(np.max(1 - path / np.maximum.accumulate(path)))
    std = float(ret.std(ddof=1)) if len(ret) > 1 else 0.0
    w = np.where(held, 1 / np.maximum(cnt, 1), 0.0)
    w = np.vstack([w, 1 - w.sum(axis=0)])  # last row = cash
    w = np.pad(w, ((0, 0), (1, 1)))
    w[-1, [0, -1]] = 1.0  # all cash before the first and after the last day
    return {
        "equity": {"d": cal, "ret": ret, "equity": curve},
        "sharpe": float(ret.mean() / std * np.sqrt(TRADING_DAYS)) if std > 0 else None,
        "mdd": mdd,
        "turnover": float(0.5 * np.abs(np.diff(w, axis=1)).sum() / len(cal) * TRADING_DAYS),
    }


def run(signals, bars, params: dict) -> dict:
    unknown = set(params) - {"max_hold", "group_by"}
    if unknown:
        raise ValueError(f"unknown params: {sorted(unknown)}")
    max_hold = params.get("max_hold", MAX_HOLD)
    if max_hold < 1:  # checked here too: with no signals simulate never runs
        raise ValueError(f"max_hold must be >= 1, got {max_hold}")
    out = [simulate(s, bars, max_hold) for s in signals]
    trades = [x for x in out if isinstance(x, Trade)]
    group_by = params.get("group_by", ())
    if isinstance(group_by, str):
        raise ValueError(f"group_by must be a tuple of tag names, got the string {group_by!r}")
    by = {}
    for key in group_by:
        groups: dict = {}
        for t in trades:
            groups.setdefault(t.tags.get(key), []).append(t)
        by[key] = {v: summary(g) for v, g in groups.items()}
    return {
        "trades": trades,
        "skipped": [x for x in out if isinstance(x, Skip)],
        "summary": summary(trades),
        "by": by,
        **_equity(trades, bars),
    }


@dataclass(frozen=True)
class Window:
    train: tuple[dt.date, dt.date]  # half-open [start, end)
    test: tuple[dt.date, dt.date]


def _add_years(d: dt.date, n: int) -> dt.date:
    try:
        return d.replace(year=d.year + n)
    except ValueError:  # 29 Feb -> 28 Feb
        return d.replace(year=d.year + n, day=28)


def walk_forward(
    dates, train_years: int = 5, test_years: int = 1, holdout_years: int = 2
) -> tuple[list[Window], tuple[dt.date, dt.date]]:
    if train_years < 1 or test_years < 1 or holdout_years < 0:
        raise ValueError("need train_years >= 1, test_years >= 1 and holdout_years >= 0")
    first, last = (np.datetime64(x, "D").astype(dt.date) for x in (np.min(dates), np.max(dates)))
    hold = max(first, _add_years(last, -holdout_years))
    windows = []
    k = 0
    while True:
        s = _add_years(first, k * test_years)  # step by the test length so test windows never overlap
        train_end = _add_years(s, train_years)
        test_end = _add_years(train_end, test_years)
        if test_end > hold:
            return windows, (hold, last)
        windows.append(Window((s, train_end), (train_end, test_end)))
        k += 1


def _mean_r(trades: list[Trade]) -> float | None:
    return float(np.mean([t.r for t in trades])) if trades else None


def gate(test: list[Trade], oos: list[Trade], old: list[Trade] | None = None) -> dict:
    mean = _mean_r(test)
    vs_old = True
    if old:
        days = [t.signal_d for t in (*test, *old)]
        lo, hi = min(days), max(days)
        mid = lo + (hi - lo) // 2
        for early in (True, False):
            new_h = [t for t in test if (t.signal_d < mid) == early]
            old_h = [t for t in old if (t.signal_d < mid) == early]
            if new_h and old_h and _mean_r(new_h) < _mean_r(old_h) - GATE_MAX_DROP:
                vs_old = False
    oos_mean = _mean_r(oos)
    checks = {
        "signals": len(test) >= GATE_MIN_SIGNALS,
        "mean_r": mean is not None and mean >= GATE_MIN_R,
        "vs_old": vs_old,
        "oos": oos_mean is not None and oos_mean >= 0,
    }
    return {**checks, "pass": all(checks.values())}
