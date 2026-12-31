"""RSI14, ATR14 and MACD(12, 26, 9) against answers that do not come from indicators.py.

test_indicators.py checks extremes and signs; a wrong period or smoothing factor passes those.
Conditions held here:
  1. Every value equals the reference below, which sums explicit weights instead of recursing.
  2. NaN exactly until the window is full (RSI 14, ATR 13, MACD 25, signal 33 leading NaN), also
     when the history is shorter than the window.
  3. RSI and ATR reproduce the worked examples published by StockCharts.
  4. compute_symbol stores these same series under rsi14, atr14, macd and macd_sig.
"""

import numpy as np
import pytest

from horsemoon_analytics import indicators as ind

# StockCharts ChartSchool worked examples: QQQQ closes 2009-12-14..2010-02-01 (cs-rsi) and
# high/low/close 2010-04-01..2010-05-13 (cs-atr).
RSI_CLOSE = [
    44.3389, 44.0902, 44.1497, 43.6124, 44.3278, 44.8264, 45.0955, 45.4245, 45.8433, 46.0826, 45.8931,
    46.0328, 45.6140, 46.2820, 46.2820, 46.0028, 46.0328, 46.4116, 46.2222, 45.6439, 46.2122, 46.2521,
    45.7137, 46.4515, 45.7835, 45.3548, 44.0288, 44.1783, 44.2181, 44.5672, 43.4205, 42.6628, 43.1314,
]  # fmt: skip
ATR_HLC = [
    (48.70, 47.79, 48.16), (48.72, 48.14, 48.61), (48.90, 48.39, 48.75), (48.87, 48.37, 48.63),
    (48.82, 48.24, 48.74), (49.05, 48.635, 49.03), (49.20, 48.94, 49.07), (49.35, 48.86, 49.32),
    (49.92, 49.50, 49.91), (50.19, 49.87, 50.13), (50.12, 49.20, 49.53), (49.66, 48.90, 49.50),
    (49.88, 49.43, 49.75), (50.19, 49.725, 50.03), (50.36, 49.26, 50.31), (50.57, 50.09, 50.52),
    (50.65, 50.30, 50.41), (50.43, 49.21, 49.34), (49.63, 48.98, 49.37), (50.33, 49.61, 50.23),
    (50.29, 49.20, 49.2375), (50.17, 49.43, 49.93), (49.32, 48.08, 48.43), (48.50, 47.64, 48.18),
    (48.3201, 41.55, 46.57), (46.80, 44.2833, 45.41), (47.80, 47.31, 47.77), (48.39, 47.20, 47.72),
    (48.66, 47.90, 48.62), (48.79, 47.7301, 47.85),
]  # fmt: skip


def _random_bars(n_series: int = 25) -> list[tuple[np.ndarray, np.ndarray, np.ndarray]]:
    """Seeded (high, low, close) on a 50 VND tick, with overnight gaps and unchanged closes."""
    rng = np.random.default_rng(20261231)
    out = []
    for _ in range(n_series):
        n = int(rng.integers(60, 160))
        c = np.round(20_000 * np.exp(np.cumsum(rng.normal(0, 0.02, n))) / 50) * 50
        out.append((c * (1 + rng.uniform(0, 0.02, n)), c * (1 - rng.uniform(0, 0.02, n)), c))
    return out


BARS = _random_bars()


def _smooth(x: np.ndarray, n: int, a: float) -> np.ndarray:
    """Seed = mean of the first n values, then a weighted sum: a·(1−a)^age for each later value."""
    x = np.asarray(x, dtype=float)
    return np.array(
        [
            (1 - a) ** t * x[:n].mean() + sum(a * (1 - a) ** (t - j) * x[n - 1 + j] for j in range(1, t + 1))
            for t in range(len(x) - n + 1)
        ]
    )


def _ref_rsi(c: np.ndarray) -> np.ndarray:
    d = np.diff(c)
    gain, loss = _smooth(d.clip(min=0), 14, 1 / 14), _smooth((-d).clip(min=0), 14, 1 / 14)
    return np.r_[[np.nan] * 14, 100 * gain / (gain + loss)]


def _ref_atr(h: np.ndarray, lo: np.ndarray, c: np.ndarray) -> np.ndarray:
    # true range = the day's range stretched to include yesterday's close
    tr = np.r_[h[0] - lo[0], np.maximum(h[1:], c[:-1]) - np.minimum(lo[1:], c[:-1])]
    return np.r_[[np.nan] * 13, _smooth(tr, 14, 1 / 14)]


def _ref_macd(c: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    line = _smooth(c, 12, 2 / 13)[14:] - _smooth(c, 26, 2 / 27)
    return np.r_[[np.nan] * 25, line], np.r_[[np.nan] * 33, _smooth(line, 9, 2 / 10)]


def _same(got: np.ndarray, want: np.ndarray) -> None:
    np.testing.assert_allclose(got, want, rtol=1e-8, atol=1e-6)  # also requires NaN in the same places


def test_random_bars_cover_gaps_and_unchanged_closes():
    assert any((lo[1:] > c[:-1]).any() for _, lo, c in BARS)
    assert any((h[1:] < c[:-1]).any() for h, _, c in BARS)
    assert any((np.diff(c) == 0).any() for _, _, c in BARS)


def test_rsi_matches_reference():
    for _, _, c in BARS:
        _same(ind.rsi(c), _ref_rsi(c))


def test_atr_matches_reference():
    for h, lo, c in BARS:
        _same(ind.atr(h, lo, c), _ref_atr(h, lo, c))


def test_macd_matches_reference():
    for _, _, c in BARS:
        for got, want in zip(ind.macd(c), _ref_macd(c), strict=True):
            _same(got, want)


def test_rsi_matches_published_example():
    r = ind.rsi(np.array(RSI_CLOSE))
    assert np.isnan(r[:14]).all()
    assert r[[14, 31, 32]] == pytest.approx([70.53, 33.08, 37.77], abs=0.005)


def test_atr_matches_published_example():
    a = ind.atr(*np.array(ATR_HLC).T)
    assert np.isnan(a[:13]).all()
    assert a[[13, 14, 24, 29]] == pytest.approx([0.555, 0.5939285714, 1.209229133, 1.316482269], abs=1e-8)


def test_rsi_flat_and_one_way_prices():
    flat = np.full(40, 20_000.0)
    step = np.arange(40) * 50.0
    for c, want in ((flat, 50.0), (flat + step, 100.0), (flat - step, 0.0)):
        _same(ind.rsi(c), np.r_[[np.nan] * 14, [want] * 26])


@pytest.mark.parametrize(("name", "first"), [("rsi", 15), ("atr", 14), ("macd", 26), ("signal", 34)])
def test_first_value_needs_a_full_window(name, first):
    h, lo, c = BARS[0]

    def run(k):
        line, sig = ind.macd(c[:k])
        atr = ind.atr(h[:k], lo[:k], c[:k])
        return {"rsi": ind.rsi(c[:k]), "atr": atr, "macd": line, "signal": sig}[name]

    assert np.isnan(run(first - 1)).all()
    assert np.isnan(run(first)).sum() == first - 1


def test_compute_symbol_stores_the_reference_series():
    h, lo, c = BARS[0]
    v = np.full(len(c), 1e6)
    out = ind.compute_symbol(h=h, l=lo, c=c, v=v, value=c * v)
    line, sig = _ref_macd(c)
    want = {"rsi14": _ref_rsi(c), "atr14": _ref_atr(h, lo, c), "macd": line, "macd_sig": sig}
    for key, series in want.items():
        _same(out[key], series)
