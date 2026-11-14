"""indicators_daily: MA20/50/200, RSI14/ATR14 (Wilder), MACD, vol_ratio20, dryup, udv50,
rs_line, rs_rating, rs_mom, beta252 (docs/10-analytics-methodology.md §3).

Every function takes one symbol's arrays (oldest → newest) and returns an array of the same
length with NaN where the window is not yet full. Cross-sectional ranks are `percentile_rank`.
"""

from __future__ import annotations

import numpy as np

RS_PERIODS = ((63, 0.4), (126, 0.2), (189, 0.2), (252, 0.2))
RS_MIN_SESSIONS = 126  # < 126 sessions → rs_rating null (§2)


def sma(x: np.ndarray, n: int) -> np.ndarray:
    x = np.asarray(x, dtype=float)
    out = np.full(len(x), np.nan)
    if len(x) >= n:
        c = np.cumsum(np.insert(x, 0, 0.0))
        out[n - 1 :] = (c[n:] - c[:-n]) / n
    return out


def ema(x: np.ndarray, n: int) -> np.ndarray:
    x = np.asarray(x, dtype=float)
    out = np.full(len(x), np.nan)
    if len(x) < n:
        return out
    a = 2.0 / (n + 1)
    out[n - 1] = x[:n].mean()
    for i in range(n, len(x)):
        out[i] = a * x[i] + (1 - a) * out[i - 1]
    return out


def _wilder(x: np.ndarray, n: int, start: int) -> np.ndarray:
    """Wilder smoothing of x[start:], seeded with the mean of the first n values."""
    out = np.full(len(x), np.nan)
    if len(x) - start < n:
        return out
    out[start + n - 1] = x[start : start + n].mean()
    for i in range(start + n, len(x)):
        out[i] = (out[i - 1] * (n - 1) + x[i]) / n
    return out


def rsi(close: np.ndarray, n: int = 14) -> np.ndarray:
    c = np.asarray(close, dtype=float)
    d = np.diff(c, prepend=c[0])
    up = _wilder(np.where(d > 0, d, 0.0), n, 1)
    dn = _wilder(np.where(d < 0, -d, 0.0), n, 1)
    with np.errstate(divide="ignore", invalid="ignore"):
        out = 100 - 100 / (1 + up / dn)
    out = np.where((dn == 0) & (up > 0), 100.0, out)
    return np.where((dn == 0) & (up == 0), 50.0, out) if len(c) else out


def atr(h: np.ndarray, lo: np.ndarray, c: np.ndarray, n: int = 14) -> np.ndarray:
    h, lo, c = (np.asarray(a, dtype=float) for a in (h, lo, c))
    prev = np.roll(c, 1)
    prev[0] = c[0]
    tr = np.maximum(h - lo, np.maximum(np.abs(h - prev), np.abs(lo - prev)))
    return _wilder(tr, n, 0)


def macd(close: np.ndarray, fast: int = 12, slow: int = 26, signal: int = 9) -> tuple[np.ndarray, np.ndarray]:
    line = ema(close, fast) - ema(close, slow)
    sig = np.full(len(line), np.nan)
    ok = ~np.isnan(line)
    if ok.sum() >= signal:
        first = int(np.argmax(ok))
        sig[first:] = ema(line[first:], signal)
    return line, sig


def vol_ratio(v: np.ndarray, n: int = 20) -> np.ndarray:
    """Volume / SMA(n) of the n sessions *before* today."""
    prior = np.roll(sma(v, n), 1)
    prior[0] = np.nan
    with np.errstate(divide="ignore", invalid="ignore"):
        return np.where(prior > 0, np.asarray(v, dtype=float) / prior, np.nan)


def udv(close: np.ndarray, v: np.ndarray, n: int = 50) -> np.ndarray:
    """Σ volume on up days / Σ volume on down days over n sessions."""
    c = np.asarray(close, dtype=float)
    v = np.asarray(v, dtype=float)
    d = np.diff(c, prepend=c[0])
    up = sma(np.where(d > 0, v, 0.0), n)
    dn = sma(np.where(d < 0, v, 0.0), n)
    with np.errstate(divide="ignore", invalid="ignore"):
        return np.where(dn > 0, up / dn, np.nan)


def slope(x: np.ndarray, n: int) -> np.ndarray:
    """x_t / x_{t−n} − 1."""
    out = np.full(len(x), np.nan)
    if len(x) > n:
        with np.errstate(divide="ignore", invalid="ignore"):
            out[n:] = x[n:] / x[:-n] - 1
    return out


def rs_raw(close: np.ndarray) -> np.ndarray:
    """0.4·r63 + 0.2·r126 + 0.2·r189 + 0.2·r252, weights renormalised over the periods available;
    NaN below 126 sessions (§2)."""
    c = np.asarray(close, dtype=float)
    n = len(c)
    num = np.zeros(n)
    den = np.zeros(n)
    for p, w in RS_PERIODS:
        if n <= p:
            continue
        base = c[:-p]
        with np.errstate(divide="ignore", invalid="ignore"):
            r = c[p:] / base - 1
        ok = (base > 0) & ~np.isnan(r)
        num[p:] += np.where(ok, w * r, 0.0)
        den[p:] += np.where(ok, w, 0.0)
    out = np.full(n, np.nan)
    sel = (np.arange(n) >= RS_MIN_SESSIONS) & (den > 0)
    out[sel] = num[sel] / den[sel]
    return out


def percentile_rank(values: np.ndarray) -> np.ndarray:
    """Cross-sectional percentile 1–99 (NaN stays NaN)."""
    v = np.asarray(values, dtype=float)
    out = np.full(len(v), np.nan)
    ok = ~np.isnan(v)
    m = int(ok.sum())
    if m == 0:
        return out
    if m == 1:
        out[ok] = 50.0
        return out
    ranks = v[ok].argsort().argsort()
    out[ok] = np.round(1 + 98 * ranks / (m - 1))
    return out


def _roll_sum(a: np.ndarray, n: int) -> np.ndarray:
    out = np.full(len(a), np.nan)
    if len(a) >= n:
        c = np.cumsum(np.insert(a, 0, 0.0))
        out[n - 1 :] = c[n:] - c[:-n]
    return out


def beta(close: np.ndarray, bench: np.ndarray, n: int = 252) -> np.ndarray:
    """OLS slope of daily log returns on the benchmark's over n sessions (≥ n/2 valid pairs)."""
    with np.errstate(divide="ignore", invalid="ignore"):
        rs = np.diff(np.log(np.asarray(close, dtype=float)), prepend=np.nan)
        rb = np.diff(np.log(np.asarray(bench, dtype=float)), prepend=np.nan)
    ok = ~(np.isnan(rs) | np.isnan(rb) | np.isinf(rs) | np.isinf(rb))
    x, y, k = np.where(ok, rb, 0.0), np.where(ok, rs, 0.0), ok.astype(float)
    sk, sx, sy = _roll_sum(k, n), _roll_sum(x, n), _roll_sum(y, n)
    sxy, sxx = _roll_sum(x * y, n), _roll_sum(x * x, n)
    with np.errstate(divide="ignore", invalid="ignore"):
        var = sxx / sk - (sx / sk) ** 2
        cov = sxy / sk - sx * sy / sk**2
        out = cov / var
    return np.where((sk >= n // 2) & (var > 1e-12), out, np.nan)


def compute_symbol(*, h, l, c, v, value, bench=None) -> dict[str, np.ndarray]:  # noqa: E741
    """All per-symbol series of §3. `bench` = VNINDEX closes aligned to the symbol's sessions, or None."""
    h, lo, c, v = (np.asarray(a, dtype=float) for a in (h, l, c, v))
    n = len(c)
    ma50 = sma(c, 50)
    ma200 = sma(c, 200)
    m, sig = macd(c)
    with np.errstate(divide="ignore", invalid="ignore"):
        dryup = sma(v, 10) / sma(v, 50)
    out = {
        "ma20": sma(c, 20), "ma50": ma50, "ma200": ma200, "rsi14": rsi(c, 14), "macd": m, "macd_sig": sig,
        "atr14": atr(h, lo, c, 14), "vol_ratio20": vol_ratio(v, 20), "dryup": dryup, "udv50": udv(c, v, 50),
        "ma50_slope10": slope(ma50, 10), "ma200_slope20": slope(ma200, 20), "rs_raw": rs_raw(c),
        "value20": sma(np.asarray(value, dtype=float), 20),
    }  # fmt: skip
    nan = np.full(n, np.nan)
    if bench is None:
        out.update(rs_line=nan, rs_mom_raw=nan.copy(), beta252=nan.copy())
        return out
    b = np.asarray(bench, dtype=float)
    with np.errstate(divide="ignore", invalid="ignore"):
        ratio = c / b
        base = np.roll(ratio, 252)
        base[: min(252, n)] = ratio[0] if n else np.nan  # normalise at the first session when < 252
        out["rs_line"] = 100 * ratio / base
        lag = np.roll(ratio, 20)
        mom = np.log(ratio / lag)
    mom[: min(20, n)] = np.nan
    out["rs_mom_raw"] = mom
    out["beta252"] = beta(c, b, 252)
    return out
