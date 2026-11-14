"""factor_ops: numpy operators over (S symbols, T dates) float64 grids, time on axis 1 (docs/10 §15).

Strict warm-up: NaN until the window is full and NaN if any input in the window is NaN or inf.
After every operator +-inf becomes NaN, and inputs are never mutated. Everything is vectorised
across symbols; the only Python loop is the symbol-chunk loop of the sliding-window operators.
Rolling sums use cumsum on a per-row offset by the first finite value (a constant from the past, so
the result at t depends only on data <= t) to avoid the cancellation of sum(x^2) at price level 1e5.
"""

import numpy as np
from numpy.lib.stride_tricks import sliding_window_view

from .factor_dsl import OPERATORS, Call, Field

_CHUNK_BYTES = 64e6  # budget for the (chunk, T, n) temporaries of the sliding-window operators
_DEGENERATE = 1e-12  # variance below this share of the running sum of squares is float noise


def _clean(a):
    """+-inf -> NaN."""
    return np.where(np.isfinite(a), a, np.nan)


def _wsum(a, n):
    """Window sums for t = n-1 .. T-1 of a zero-filled array: shape (S, T-n+1), or (S, 0)."""
    c = np.zeros((a.shape[0], a.shape[1] + 1))
    np.cumsum(a, axis=1, out=c[:, 1:])
    return c[:, n:] - c[:, :-n]


def _ok(x, n):
    """Compact (S, T-n+1) mask: the window ending at t = n-1+k holds only finite values."""
    return _wsum((~np.isfinite(x)).astype(float), n) == 0


def _short(x, n):
    """All-NaN of x's shape when the window is longer than the series, else None."""
    return np.full(x.shape, np.nan) if n > x.shape[1] else None


def _embed(core, ok, n):
    """Place compact window results back on the (S, T) grid: NaN head and NaN where not ok."""
    out = np.full((ok.shape[0], ok.shape[1] + n - 1), np.nan)
    out[:, n - 1 :] = np.where(ok, core, np.nan)
    return _clean(out)


def _centred(x):
    """(rows minus their first finite value with non-finite cells zero-filled, that first value)."""
    fin = np.isfinite(x)
    first = np.argmax(fin, axis=1)
    off = np.where(fin.any(axis=1), x[np.arange(x.shape[0]), first], 0.0)
    return np.where(fin, x - off[:, None], 0.0), off


def _tol(y, n):
    """Variance floor: float noise of the running sums scales with the cumulative sum of squares."""
    return _DEGENERATE * np.cumsum(y * y, axis=1)[:, n - 1 :]


# --- shifts -------------------------------------------------------------------------------------
def ref(x, n):
    out = np.full(x.shape, np.nan)
    if n < x.shape[1]:
        out[:, n:] = x[:, :-n]
    return _clean(out)


def delta(x, n):
    return sub(x, ref(x, n))


# --- rolling sums -------------------------------------------------------------------------------
def ts_sum(x, n):
    if (short := _short(x, n)) is not None:
        return short
    y, off = _centred(x)
    return _embed(_wsum(y, n) + n * off[:, None], _ok(x, n), n)


def ts_mean(x, n):
    return div(ts_sum(x, n), np.full(x.shape, float(n)))


def ts_std(x, n):
    if (short := _short(x, n)) is not None:
        return short
    y, _ = _centred(x)
    s1, s2 = _wsum(y, n), _wsum(y * y, n)
    var = np.maximum(s2 - s1 * s1 / n, 0.0) / (n - 1)
    return _embed(np.sqrt(var), _ok(x, n), n)


# --- OLS of y on x = 1..n -----------------------------------------------------------------------
def _ols(x, n):
    """Window sums for the regression: (ok, y, Sy, Syy, Sxy, slope, SStot), compact shape."""
    y, _ = _centred(x)
    t = x.shape[1]
    sy, syy = _wsum(y, n), _wsum(y * y, n)
    k = np.arange(sy.shape[1])  # window k ends at t = k + n - 1, so x = j - (t - n) = j - (k - 1)
    sxy = _wsum(y * np.arange(t), n) - (k - 1) * sy
    sx = n * (n + 1) / 2
    sxx = n * (n + 1) * (2 * n + 1) / 6
    with np.errstate(all="ignore"):
        slope = (n * sxy - sx * sy) / (n * sxx - sx * sx)
    return _ok(x, n), y, sy, syy, sxy, slope, syy - sy * sy / n


def ts_slope(x, n):
    if (short := _short(x, n)) is not None:
        return short
    ok, _, _, _, _, slope, _ = _ols(x, n)
    return _embed(slope, ok, n)


def ts_rsquare(x, n):
    if (short := _short(x, n)) is not None:
        return short
    ok, y, sy, _, sxy, slope, sstot = _ols(x, n)
    sx = n * (n + 1) / 2
    with np.errstate(all="ignore"):
        r2 = slope * (sxy - sx * sy / n) / sstot
    return _embed(np.where(sstot > _tol(y, n), r2, np.nan), ok, n)


def ts_resi(x, n):
    if (short := _short(x, n)) is not None:
        return short
    ok, y, sy, _, _, slope, _ = _ols(x, n)
    sx = n * (n + 1) / 2
    # fitted value at x = n is a + b*n with a = (Sy - b*Sx)/n; the offset cancels against y_t
    return _embed(y[:, n - 1 :] - (sy / n + slope * (n - sx / n)), ok, n)


def ts_corr(x, y, n):
    if (short := _short(x, n)) is not None:
        return short
    ok = _ok(x, n) & _ok(y, n)
    a, b = _centred(x)[0], _centred(y)[0]
    sa, sb = _wsum(a, n), _wsum(b, n)
    vaa = _wsum(a * a, n) - sa * sa / n
    vbb = _wsum(b * b, n) - sb * sb / n
    cov = _wsum(a * b, n) - sa * sb / n
    good = (vaa > _tol(a, n)) & (vbb > _tol(b, n))
    with np.errstate(all="ignore"):
        r = np.clip(cov / np.sqrt(vaa * vbb), -1.0, 1.0)
    return _embed(np.where(good, r, np.nan), ok, n)


# --- sliding-window operators -------------------------------------------------------------------
def _chunked_windows(x, n, fn):
    """fn maps a (c, W, n) window view to (c, W); run over symbol chunks of <= ~64 MB temporaries."""
    if (short := _short(x, n)) is not None:
        return short
    s, t = x.shape
    ok = _ok(x, n)
    core = np.zeros(ok.shape)
    if t >= n:
        chunk = max(1, int(_CHUNK_BYTES // (t * n * 8)))
        with np.errstate(all="ignore"):
            for a in range(0, s, chunk):
                core[a : a + chunk] = fn(sliding_window_view(x[a : a + chunk], n, axis=1))
    return _embed(core, ok, n)


def ts_max(x, n):
    return _chunked_windows(x, n, lambda w: w.max(-1))


def ts_min(x, n):
    return _chunked_windows(x, n, lambda w: w.min(-1))


def ts_argmax(x, n):
    return _chunked_windows(x, n, lambda w: w.argmax(-1) + 1.0)


def ts_argmin(x, n):
    return _chunked_windows(x, n, lambda w: w.argmin(-1) + 1.0)


def ts_quantile(x, n, q):
    return _chunked_windows(x, n, lambda w: np.quantile(w, q, axis=-1))


def ts_rank(x, n):
    def pct(w):
        last = w[..., -1:]
        return ((w < last).sum(-1) + ((w == last).sum(-1) + 1) / 2) / n

    return _chunked_windows(x, n, pct)


# --- cross-sectional ----------------------------------------------------------------------------
def avg_ranks(x, valid):
    """1-based average-tie ranks down each column over the valid (and finite) cells; others NaN."""
    valid = valid & np.isfinite(x)
    n = x.shape[0]
    order = np.argsort(np.where(valid, x, np.inf), axis=0, kind="stable")
    s = np.take_along_axis(x, order, axis=0)
    s = np.where(np.take_along_axis(valid, order, axis=0), s, np.inf)
    i = np.arange(n)[:, None]
    first = np.ones(s.shape, dtype=bool)
    first[1:] = s[1:] != s[:-1]
    last = np.ones(s.shape, dtype=bool)
    last[:-1] = first[1:]
    start = np.maximum.accumulate(np.where(first, i, 0), axis=0)
    end = np.minimum.accumulate(np.where(last, i, n)[::-1], axis=0)[::-1]
    out = np.empty(x.shape)
    np.put_along_axis(out, order, (start + end) / 2 + 1, axis=0)
    return np.where(valid, out, np.nan)


def cs_rank(x, universe):
    valid = universe & np.isfinite(x)
    with np.errstate(all="ignore"):
        return avg_ranks(x, valid) / valid.sum(axis=0)


def cs_zscore(x, universe):
    valid = universe & np.isfinite(x)
    n = valid.sum(axis=0)
    with np.errstate(all="ignore"):
        mean = np.where(valid, x, 0.0).sum(axis=0) / n
        d = np.where(valid, x - mean, 0.0)
        std = np.sqrt((d * d).sum(axis=0) / n)
        z = d / std
    z[:, (n < 2) | ~(std > _DEGENERATE * np.abs(mean))] = np.nan
    return _clean(np.where(valid, z, np.nan))


# --- elementwise --------------------------------------------------------------------------------
def _elementwise(fn, a, b):
    with np.errstate(all="ignore"):
        return _clean(fn(a, b))


def add(a, b):
    return _elementwise(np.add, a, b)


def sub(a, b):
    return _elementwise(np.subtract, a, b)


def mul(a, b):
    return _elementwise(np.multiply, a, b)


def div(a, b):
    return _elementwise(np.divide, a, b)


def greater(a, b):
    return _elementwise(np.maximum, a, b)


def less(a, b):
    return _elementwise(np.minimum, a, b)


def _compare(fn, a, b):
    both = np.isfinite(a) & np.isfinite(b)
    return np.where(both, fn(a, b).astype(float), np.nan)


def gt(a, b):
    return _compare(np.greater, a, b)


def lt(a, b):
    return _compare(np.less, a, b)


def neg(x):
    return _clean(-x)


def log(x):
    with np.errstate(all="ignore"):
        return _clean(np.where(x > 0, np.log(x), np.nan))


def abs(x):  # noqa: A001 - the DSL operator is called abs
    return _clean(np.abs(x))


def sign(x):
    return _clean(np.sign(x))


# --- evaluate -----------------------------------------------------------------------------------
_CROSS_SECTIONAL = ("rank", "zscore")
IMPL = {name: globals()[name] for name in OPERATORS if name not in _CROSS_SECTIONAL}
IMPL |= {"rank": cs_rank, "zscore": cs_zscore}


def evaluate(node, panel):
    """Evaluate a factor_dsl AST over a Panel: an (S, T) float64 grid, NaN = no value."""
    if isinstance(node, Field):
        return panel.field(node.name)
    if not isinstance(node, Call):
        return np.full(panel.field("close").shape, node.value)
    spec = OPERATORS[node.op]
    args = [
        int(a.value) if i == spec.window_pos else a.value if i == spec.quantile_pos else evaluate(a, panel)
        for i, a in enumerate(node.args)
    ]
    if node.op in _CROSS_SECTIONAL:
        args.append(panel.universe)
    return IMPL[node.op](*args)
