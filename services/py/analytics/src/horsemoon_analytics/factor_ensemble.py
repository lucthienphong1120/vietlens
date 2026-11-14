"""Factor ensemble: lagged suitability, weights, centred ranks and the composite score.

DB-free. The key property is the label lag: `rank_ic[d]` at horizon h uses closes up to pos(d)+1+h, so a
decision at the close of t may only use rows d <= t - 1 - h.
"""

import math
from dataclasses import dataclass

import numpy as np

from .factor_ops import avg_ranks, evaluate
from .pf_params import PARAMS, Params


def suitability(rank_ic: np.ndarray, horizon: int, window: int, p: Params = PARAMS) -> np.ndarray:
    """(T,) mean of the finite rank_ic rows d with t-h-W <= d <= t-1-h; NaN under ceil(frac*W) rows."""
    x = np.asarray(rank_ic, dtype=float)
    T = len(x)
    ok = np.isfinite(x)
    # prefix[k] = sum / count of rows 0..k-1, so rows lo..hi inclusive = prefix[hi + 1] - prefix[lo]
    psum = np.concatenate([[0.0], np.cumsum(np.where(ok, x, 0.0))])
    pcnt = np.concatenate([[0], np.cumsum(ok)])
    t = np.arange(T)
    hi_excl = np.maximum(t - horizon, 0)  # hi + 1 with hi = t - 1 - h: the label of d is known at d + 1 + h
    lo = np.maximum(t - horizon - window, 0)
    cnt = pcnt[hi_excl] - pcnt[lo]
    need = math.ceil(p.suit_min_frac * window)
    with np.errstate(all="ignore"):
        mean = (psum[hi_excl] - psum[lo]) / cnt
    return np.where((t - horizon > 0) & (cnt >= need), mean, np.nan)


@dataclass(frozen=True)
class Weights:
    names: tuple[str, ...]
    direction: np.ndarray  # (F,)
    suit: np.ndarray  # (F, T)
    weight: np.ndarray  # (F, T), per date sums to 1 or is all 0


def weights(sel, series, window: int, p: Params = PARAMS) -> Weights:
    names = tuple(pk.name for pk in sel.picks)
    direction = np.array([pk.direction for pk in sel.picks], dtype=int)
    if not names:
        return Weights(names, direction, np.zeros((0, 0)), np.zeros((0, 0)))
    suit = np.stack([suitability(series[n].rank_ic[sel.horizon], sel.horizon, window, p) for n in names])
    with np.errstate(invalid="ignore"):
        live = np.isfinite(suit) & (np.sign(suit) == direction[:, None]) & (np.abs(suit) >= p.suit_theta)
    raw = np.where(live, np.abs(suit), 0.0)
    total = raw.sum(axis=0)
    with np.errstate(all="ignore"):
        w = np.where(total > 0, raw / total, 0.0)
    return Weights(names, direction, suit, w)


def centred_rank(values: np.ndarray, universe: np.ndarray) -> np.ndarray:
    """Average-tie rank over the valid names of each date, minus (n+1)/(2n); NaN elsewhere."""
    valid = universe & np.isfinite(values)
    n = valid.sum(axis=0)
    with np.errstate(all="ignore"):
        return avg_ranks(values, valid) / n - (n + 1) / (2 * n)


def composite(ranks, w: Weights, p: Params = PARAMS) -> np.ndarray:
    """(S, T) sum(w*d*r) / sum(w over finite r); NaN where the covered weight is < min_score_weight."""
    if not len(ranks):
        return np.empty((0, w.weight.shape[1]))
    num = np.zeros(ranks[0].shape)
    cov = np.zeros(ranks[0].shape)
    for r, d, wt in zip(ranks, w.direction, w.weight, strict=True):
        fin = np.isfinite(r)
        num += np.where(fin, r, 0.0) * (wt * d)
        cov += np.where(fin, wt, 0.0)
    with np.errstate(all="ignore"):
        return np.where((cov > 0) & (cov >= p.min_score_weight), num / cov, np.nan)


def scores(panel, sel, series, factors, windows, p: Params = PARAMS):
    """{window: (score (S, T), Weights)}; each picked factor is evaluated and ranked once."""
    ranks = [centred_rank(evaluate(factors[pk.name], panel), panel.universe) for pk in sel.picks]
    out = {}
    for win in windows:
        w = weights(sel, series, win, p)
        score = composite(ranks, w, p) if ranks else np.full(panel.universe.shape, np.nan)
        out[win] = (score, w)
    return out
