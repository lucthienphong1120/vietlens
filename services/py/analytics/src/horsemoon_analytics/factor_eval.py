"""Factor validation: forward returns, per-date IC / RankIC, summary metrics and the accept rule
(docs/10 §15, AlphaCrafter Algorithm 1). Vectorised over dates: one pass over (S, T) grids, no date loop.
"""

from dataclasses import dataclass

import numpy as np

from .factor_ops import avg_ranks

HORIZONS = (5, 10, 20)
MIN_CROSS_SECTION = 30  # a date counts only with at least this many names carrying both factor and label
_DEGENERATE = 1e-20  # share of the sum of squares below which a centred side is float noise (constant)


@dataclass(frozen=True)
class Daily:
    dates: np.ndarray  # datetime64[D]
    ic: np.ndarray
    rank_ic: np.ndarray
    n: np.ndarray


@dataclass(frozen=True)
class Metrics:
    horizon: int
    start: object  # datetime.date
    end: object
    ic: float
    rank_ic: float
    icir: float
    rank_icir: float
    hit: float
    coverage: float
    turnover: float
    n_days: int
    direction: int  # +1 / -1 when ic, rank_ic, icir, rank_icir share a sign, else 0


@dataclass(frozen=True)
class Thresholds:
    # CALIBRATED on 2017-01-01..2026-11-11 VN data, set B (task 2026-11-11-add-factor-screener-and-
    # portfolio-backtest, 01-findings.md). The Pearson IC/ICIR gates are 0: they still veto on sign
    # (`direction`) but add no magnitude test.
    ic: float = 0.0
    rank_ic: float = 0.02
    icir: float = 0.0
    rank_icir: float = 0.15
    hit_margin: float = 0.05
    coverage: float = 0.9
    turnover: float = 0.4


THRESHOLDS = Thresholds()
PAPER_THRESHOLDS = Thresholds(0.025, 0.025, 0.25, 0.25, 0.1, 0.9, 0.4)  # paper h=5 values (CSI300/S&P500)


def describe(th: Thresholds) -> str:
    """One line naming the threshold set, for reports."""
    if th == THRESHOLDS:
        return (
            f"calibrated set B (|RankIC|>{th.rank_ic:g}, |RankICIR|>{th.rank_icir:g},"
            f" |hit-0.5|>{th.hit_margin:g}, coverage>={th.coverage:g}, turnover<={th.turnover:g};"
            " IC/ICIR sign only)"
        )
    body = (
        f"(|IC|>{th.ic:g}, |RankIC|>{th.rank_ic:g}, |ICIR|>{th.icir:g}, |RankICIR|>{th.rank_icir:g},"
        f" |hit-0.5|>{th.hit_margin:g}, coverage>={th.coverage:g}, turnover<={th.turnover:g})"
    )
    return f"{'paper' if th == PAPER_THRESHOLDS else 'custom'} {body}"


def forward_returns(panel, h):
    """close[t+1+h] / close[t+1] - 1; NaN if t+1 is not tradable (no close, v = 0) or t+1+h is missing."""
    close, vol = panel.field("close"), panel.field("volume")
    out = np.full(close.shape, np.nan)
    if close.shape[1] > h + 1:
        end = close.shape[1] - h  # t + 1 runs over 1 .. T-1-h
        c1, c2, v1 = close[:, 1:end], close[:, 1 + h :], vol[:, 1:end]
        with np.errstate(all="ignore"):
            ok = np.isfinite(c1) & (c1 > 0) & (v1 > 0) & np.isfinite(c2)
            out[:, : c1.shape[1]] = np.where(ok, c2 / c1 - 1, np.nan)
    return out


def _pearson(x, y, mask):
    """Per-column Pearson over the masked cells; NaN under MIN_CROSS_SECTION or when a side is constant."""
    n = mask.sum(axis=0)
    with np.errstate(all="ignore"):
        dx = np.where(mask, x - np.where(mask, x, 0.0).sum(axis=0) / n, 0.0)
        dy = np.where(mask, y - np.where(mask, y, 0.0).sum(axis=0) / n, 0.0)
        sxx, syy, sxy = (dx * dx).sum(axis=0), (dy * dy).sum(axis=0), (dx * dy).sum(axis=0)
        qx = np.where(mask, x, 0.0)
        qy = np.where(mask, y, 0.0)
        live = (
            (n >= MIN_CROSS_SECTION)
            & (sxx > _DEGENERATE * (qx * qx).sum(axis=0))
            & (syy > _DEGENERATE * (qy * qy).sum(axis=0))
        )
        r = np.clip(sxy / np.sqrt(sxx * syy), -1.0, 1.0)
    return np.where(live, r, np.nan)


def daily_ic(values, labels, universe):
    """Per-date Pearson IC and Spearman RankIC (average ties) under universe & finite(f) & finite(label).

    `dates` is a placeholder 0..T-1 here; `validate` fills in the real sessions.
    """
    mask = universe & np.isfinite(values) & np.isfinite(labels)
    ic = _pearson(values, labels, mask)
    rank_ic = _pearson(avg_ranks(values, mask), avg_ranks(labels, mask), mask)
    return Daily(np.arange(values.shape[1]).astype("datetime64[D]"), ic, rank_ic, mask.sum(axis=0))


def coverage_daily(values, universe):
    """Per-date share of universe names carrying a value; NaN where the universe is empty."""
    with np.errstate(all="ignore"):
        return (universe & np.isfinite(values)).sum(axis=0) / universe.sum(axis=0)


def turnover_steps(values, universe):
    """Per-date sum|q_t - q_{t-1}| / N, q = fractional cross-sectional rank r / n; NaN at 0 / no pair."""
    valid = universe & np.isfinite(values)
    out = np.full(values.shape[1], np.nan)
    with np.errstate(all="ignore"):
        q = avg_ranks(values, valid) / valid.sum(axis=0)
        both = valid[:, 1:] & valid[:, :-1]
        out[1:] = np.where(both, np.abs(q[:, 1:] - q[:, :-1]), 0.0).sum(axis=0) / both.sum(axis=0)
    return out


def _turnover(values, universe):
    """Mean over days of the rank step (see `turnover_steps`)."""
    step = turnover_steps(values, universe)
    step = step[np.isfinite(step)]
    return float(step.mean()) if step.size else np.nan


def _mean_ir(x):
    if not x.size:
        return np.nan, np.nan
    sd = np.std(x, ddof=1) if x.size > 1 else np.nan
    with np.errstate(all="ignore"):
        return float(np.mean(x)), float(np.mean(x) / sd)


def validate(values, panel, horizon, start, end):
    """Metrics and per-date series of a factor on sessions in [start, end]; labels may reach past `end`."""
    lo = np.searchsorted(panel.dates, np.datetime64(start, "D"), side="left")
    hi = np.searchsorted(panel.dates, np.datetime64(end, "D"), side="right")
    win = slice(lo, hi)
    uni = panel.universe[:, win]
    f = values[:, win]
    raw = daily_ic(f, forward_returns(panel, horizon)[:, win], uni)
    daily = Daily(panel.dates[win], raw.ic, raw.rank_ic, raw.n)

    ok = np.isfinite(daily.ic) & np.isfinite(daily.rank_ic)
    ic, icir = _mean_ir(daily.ic[ok])
    rank_ic, rank_icir = _mean_ir(daily.rank_ic[ok])
    hit = float(np.mean(daily.rank_ic[ok] > 0)) if ok.any() else np.nan

    cover = coverage_daily(f, uni)
    cover = cover[np.isfinite(cover)]
    coverage = float(cover.mean()) if cover.size else np.nan

    signs = np.sign([ic, rank_ic, icir, rank_icir])  # NaN stays NaN
    direction = int(signs[0]) if np.all(signs == signs[0]) and signs[0] != 0 else 0
    return (
        Metrics(horizon, start, end, ic, rank_ic, icir, rank_icir, hit, coverage, _turnover(f, uni),
                int(ok.sum()), direction),
        daily,
    )  # fmt: skip


def decide(m, th=THRESHOLDS):
    """Accept when every absolute metric clears its threshold; any NaN or mixed sign rejects."""
    vals = (m.ic, m.rank_ic, m.icir, m.rank_icir, m.hit, m.coverage, m.turnover)
    if m.direction == 0 or not np.all(np.isfinite(vals)):
        return False
    return bool(
        abs(m.ic) > th.ic
        and abs(m.rank_ic) > th.rank_ic
        and abs(m.icir) > th.icir
        and abs(m.rank_icir) > th.rank_icir
        and abs(m.hit - 0.5) > th.hit_margin
        and m.coverage >= th.coverage
        and m.turnover <= th.turnover
    )


def half_years(daily):
    """[(label '2021H1', mean IC, mean RankIC, days)] per calendar half, counting dates with a finite IC."""
    ok = np.isfinite(daily.ic) & np.isfinite(daily.rank_ic)
    d = daily.dates[ok]
    key = d.astype("datetime64[M]").astype(int)  # months since 1970-01
    key = (key // 12) * 2 + (key % 12) // 6
    out = []
    for k in np.unique(key):
        sel = key == k
        out.append((f"{1970 + k // 2}H{k % 2 + 1}", float(daily.ic[ok][sel].mean()),
                    float(daily.rank_ic[ok][sel].mean()), int(sel.sum())))  # fmt: skip
    return out
