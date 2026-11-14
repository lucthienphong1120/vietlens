"""Market information from the panel: trend, volatility, correlation, breadth and the regime path (plan A4).

All causal: the value at position t uses data at positions <= t only. Pure numpy, no DB.
"""

import math
from dataclasses import dataclass

import numpy as np

from . import factor_ops, regime
from .indicators import sma
from .panel import Panel
from .pf_params import PARAMS, Params


@dataclass(frozen=True)
class MarketInfo:
    dates: np.ndarray
    trend: np.ndarray
    volatility: np.ndarray
    correlation: np.ndarray
    breadth: np.ndarray
    state: tuple[str | None, ...]
    exposure: np.ndarray  # float, NaN = unknown


def bench_filled(x: np.ndarray) -> np.ndarray:
    """Forward-fill from the last finite value; a leading NaN stays NaN."""
    x = np.asarray(x, dtype=float)
    if not len(x):
        return x.copy()
    idx = np.maximum.accumulate(np.where(np.isfinite(x), np.arange(len(x)), -1))
    return np.where(idx >= 0, x[np.maximum(idx, 0)], np.nan)


def trend(b: np.ndarray, p: Params = PARAMS) -> np.ndarray:
    """Logistic of the n-session log change over its sigma (paper eq. 22, sigma_ann = 0.2)."""
    n = p.trend_sessions
    out = np.full(len(b), np.nan)
    if len(b) > n:
        with np.errstate(invalid="ignore", divide="ignore"):
            z = np.log(b[n:] / b[:-n]) / (p.trend_sigma_ann * math.sqrt(n / p.trading_days))
        out[n:] = 1 / (1 + np.exp(-z))
    return out


def volatility(b: np.ndarray, p: Params = PARAMS) -> np.ndarray:
    """Annualised std (ddof 1) of the last `vol_sessions` log returns; NaN under `vol_min_obs` finite ones."""
    w = p.vol_sessions
    r = np.full(len(b), np.nan)
    with np.errstate(invalid="ignore", divide="ignore"):
        r[1:] = np.log(b[1:] / b[:-1])
    win = np.lib.stride_tricks.sliding_window_view(np.concatenate([np.full(w - 1, np.nan), r]), w)
    ok = np.isfinite(win)
    cnt = ok.sum(1)
    x = np.where(ok, win, 0.0)
    with np.errstate(invalid="ignore", divide="ignore"):
        mean = x.sum(1) / cnt
        var = (np.where(ok, win - mean[:, None], 0.0) ** 2).sum(1) / (cnt - 1)
    return np.where(cnt >= p.vol_min_obs, np.sqrt(var) * math.sqrt(p.trading_days), np.nan)


def correlation(close: np.ndarray, universe: np.ndarray, p: Params = PARAMS) -> np.ndarray:
    """Mean |pairwise correlation| of the universe's `corr_sessions` daily returns, one matmul per date."""
    w = p.corr_sessions
    n_t = close.shape[1]
    out = np.full(n_t, np.nan)
    ret = np.full(close.shape, np.nan)
    with np.errstate(invalid="ignore", divide="ignore"):
        ret[:, 1:] = close[:, 1:] / close[:, :-1] - 1
    for t in range(w, n_t):
        r = ret[:, t - w + 1 : t + 1]
        keep = universe[:, t] & np.isfinite(r).all(1)
        r = r[keep]
        sd = r.std(1)
        r, sd = r[sd > 0], sd[sd > 0]
        n = len(r)
        if n < p.corr_min_names:
            continue
        z = (r - r.mean(1, keepdims=True)) / sd[:, None]
        out[t] = (np.abs(z @ z.T / w).sum() - n) / (n * (n - 1))
    return out


def breadth(panel: Panel) -> np.ndarray:
    """Share of universe names whose close is above their strict 50-session mean; NaN with no such name."""
    close = panel.field("close")
    mean = factor_ops.ts_mean(close, 50)
    with np.errstate(invalid="ignore"):
        counted = panel.universe & np.isfinite(mean)
        above = counted & (close > mean)
    n = counted.sum(0)
    return np.where(n > 0, above.sum(0) / np.maximum(n, 1), np.nan)


def regime_path(
    b_ff: np.ndarray, value_ff: np.ndarray, br: np.ndarray
) -> tuple[tuple[str | None, ...], np.ndarray]:
    """`regime.run` from the first finite benchmark position; earlier positions are None / NaN."""
    n = len(b_ff)
    states: list[str | None] = [None] * n
    expo = np.full(n, np.nan)
    finite = np.flatnonzero(np.isfinite(b_ff))
    if len(finite):
        s = int(finite[0])
        c = b_ff[s:]
        for i, d in enumerate(regime.run(c, value_ff[s:], sma(c, 50), sma(c, 200), br[s:])):
            states[s + i] = d.state.value
            expo[s + i] = d.exposure
    return tuple(states), expo


def market_info(panel: Panel, p: Params = PARAMS) -> MarketInfo:
    b = bench_filled(panel.bench)
    value = bench_filled(panel.bench_value if panel.bench_value is not None else np.full(len(b), np.nan))
    br = breadth(panel)
    state, expo = regime_path(b, value, br)
    return MarketInfo(
        panel.dates,
        trend(b, p),
        volatility(b, p),
        correlation(panel.field("close"), panel.universe, p),
        br,
        state,
        expo,
    )
