"""Per-factor evaluation series and point-in-time factor selection (docs/10 §15, task 2026-11-11-add-factor-
screener-and-portfolio-backtest). One pass per factor keeps per-date IC / coverage / turnover series and
float32 sampled ranks, never the (S, T) value grid; `window_metrics` then aggregates any window exactly as
`factor_eval.validate` does, and `select` applies the accept rule on a purged training window.
"""

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass

import numpy as np

from .factor_eval import (
    HORIZONS,
    MIN_CROSS_SECTION,
    THRESHOLDS,
    Metrics,
    Thresholds,
    _mean_ir,
    _pearson,
    coverage_daily,
    daily_ic,
    decide,
    forward_returns,
    turnover_steps,
)
from .factor_ops import cs_rank, evaluate
from .pf_params import PARAMS, Params


@dataclass(frozen=True)
class FactorSeries:
    name: str
    ic: dict[int, np.ndarray]  # horizon -> (T,)
    rank_ic: dict[int, np.ndarray]
    n: dict[int, np.ndarray]
    coverage: np.ndarray  # (T,)
    turn_step: np.ndarray  # (T,), step t-1 -> t
    sample_pos: np.ndarray
    sample_ranks: np.ndarray  # float32 (S, len(sample_pos))


def factor_series(name, values, panel, p: Params = PARAMS) -> FactorSeries:
    ic, rank_ic, n = {}, {}, {}
    for h in HORIZONS:
        d = daily_ic(values, forward_returns(panel, h), panel.universe)
        ic[h], rank_ic[h], n[h] = d.ic, d.rank_ic, d.n
    pos = np.arange(0, values.shape[1], p.dedup_every)
    ranks = cs_rank(values[:, pos], panel.universe[:, pos]).astype(np.float32)
    return FactorSeries(name, ic, rank_ic, n, coverage_daily(values, panel.universe),
                        turnover_steps(values, panel.universe), pos, ranks)  # fmt: skip


def series_all(panel, factors, p: Params = PARAMS, log: Callable[[str], None] | None = None):
    """One FactorSeries per factor, evaluated one at a time so no value grid outlives its factor."""
    out = {}
    for i, (name, node) in enumerate(factors.items(), 1):
        out[name] = factor_series(name, evaluate(node, panel), panel, p)
        if log and i % 20 == 0:
            log(f"  evaluated {i}/{len(factors)} factors")
    if log:
        log(f"  evaluated {len(out)}/{len(factors)} factors")
    return out


def window_metrics(fs: FactorSeries, dates, horizon: int, lo: int, hi: int) -> Metrics:
    """Metrics over positions lo..hi inclusive; equal to `factor_eval.validate` on the same sessions."""
    ic, rank_ic = fs.ic[horizon][lo : hi + 1], fs.rank_ic[horizon][lo : hi + 1]
    ok = np.isfinite(ic) & np.isfinite(rank_ic)
    m_ic, icir = _mean_ir(ic[ok])
    m_rank, rank_icir = _mean_ir(rank_ic[ok])
    hit = float(np.mean(rank_ic[ok] > 0)) if ok.any() else np.nan
    cover = fs.coverage[lo : hi + 1]
    cover = cover[np.isfinite(cover)]
    step = fs.turn_step[lo + 1 : hi + 1]
    step = step[np.isfinite(step)]
    signs = np.sign([m_ic, m_rank, icir, rank_icir])
    direction = int(signs[0]) if np.all(signs == signs[0]) and signs[0] != 0 else 0
    return Metrics(
        horizon, dates[lo].astype("datetime64[D]").item(), dates[hi].astype("datetime64[D]").item(),
        m_ic, m_rank, icir, rank_icir, hit,
        float(cover.mean()) if cover.size else np.nan,
        float(step.mean()) if step.size else np.nan,
        int(ok.sum()), direction,
    )  # fmt: skip


@dataclass(frozen=True)
class Pick:
    name: str
    direction: int
    rank_icir: float
    metrics: Metrics


@dataclass(frozen=True)
class Selection:
    horizon: int
    lo: int  # IC positions used; hi is the purged end
    hi: int
    picks: tuple[Pick, ...]  # after de-dup and cap, by |RankICIR| desc
    accepted: tuple[str, ...]  # before de-dup
    dropped: tuple[tuple[str, str, float], ...]  # (name, duplicate of, mean |corr|)
    unevaluable: tuple[str, ...]
    evaluable: int


def _mean_abs_corr(a: FactorSeries, b: FactorSeries, cols: np.ndarray) -> float:
    x, y = a.sample_ranks[:, cols].astype(np.float64), b.sample_ranks[:, cols].astype(np.float64)
    r = np.abs(_pearson(x, y, np.isfinite(x) & np.isfinite(y)))  # NaN under 30 pairs
    r = r[np.isfinite(r)]
    return float(r.mean()) if r.size else np.nan


def dedup(cands: Sequence[Pick], series: Mapping[str, FactorSeries], lo: int, hi: int, p: Params = PARAMS):
    """Greedy in the given order: drop a candidate whose mean |Spearman| with a kept factor is >= dedup_corr
    (sampled dates in [lo, hi]); a NaN correlation is not a duplicate. Stops at max_factors."""
    kept: list[Pick] = []
    dropped: list[tuple[str, str, float]] = []
    for c in cands:
        if len(kept) >= p.max_factors:
            break
        cols = np.flatnonzero((series[c.name].sample_pos >= lo) & (series[c.name].sample_pos <= hi))
        for k in kept:
            corr = _mean_abs_corr(series[c.name], series[k.name], cols)
            if corr >= p.dedup_corr:
                dropped.append((c.name, k.name, corr))
                break
        else:
            kept.append(c)
    return tuple(kept), tuple(dropped)


def select(series, dates, train_start, train_end, horizon, th: Thresholds = THRESHOLDS, p: Params = PARAMS):
    """Factors accepted on the training window, labels realised by train_end (last h+1 IC rows purged)."""
    if horizon not in HORIZONS:
        raise ValueError(f"horizon {horizon} not in {HORIZONS}")
    lo = int(np.searchsorted(dates, np.datetime64(train_start, "D"), side="left"))
    hi = int(np.searchsorted(dates, np.datetime64(train_end, "D"), side="right")) - 1 - (horizon + 1)
    if hi < lo:
        raise ValueError(f"training window {train_start}..{train_end} is empty after the h+1 purge")
    unevaluable, cands = [], []
    for name, fs in series.items():
        if int((fs.n[horizon][lo : hi + 1] >= MIN_CROSS_SECTION).sum()) < p.min_eval_days:
            unevaluable.append(name)
            continue
        m = window_metrics(fs, dates, horizon, lo, hi)
        if decide(m, th):
            cands.append(Pick(name, m.direction, m.rank_icir, m))
    cands.sort(key=lambda c: -abs(c.rank_icir))  # stable: ties keep the mapping order
    picks, dropped = dedup(cands, series, lo, hi, p)
    return Selection(horizon, lo, hi, picks, tuple(c.name for c in cands), dropped, tuple(unevaluable),
                     len(series) - len(unevaluable))  # fmt: skip
