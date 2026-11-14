"""Synthetic panels for the portfolio / screener tests (task 2026-11-11-add-factor-screener-...).

Shared by every new test file of the task. Builds a `panel.Panel` directly (not through `panel.build`)
and imports no module that is new in this task at import time.

Helpers
-------
make_panel(n_symbols=80, n_dates=500, seed=0, bench=True) -> Panel
    Sessions are business days from 2019-01-01 (`np.busday_offset`), symbols are "S000".."S079".
    Every `panel.FIELDS` grid is (n_symbols, n_dates) float64 and all are finite:
      close     20000 * exp(cumsum(0.01 * noise + A * z[t-2]))   (A = 0.0005; day t's return carries z[t-2])
      open      close * (1 + 0.002 * noise)
      high/low  max/min(open, close) widened by 0.3% * |noise|;   vwap = (high + low + close) / 3
      volume    lognormal * 1e5 (always > 0);  value = close * volume
      fnet      z, a persistent signal: AR(1) per name, rho = 0.95, unit variance. The next-5-session
                return (close[t+6] / close[t+1] - 1) loads on z[t]: mean RankIC at h = 5 is about +0.1
                (positive, well under 0.3). `fnet` is therefore also slow: rank turnover is low.
      pe        pure noise (lognormal);  pb, roa, eps_yoy, rev_yoy, debt_equity: independent noise
      roe       constant across names on each date (varies over dates only)
    universe: all True except a random 10% of cells (False). bench = mean close over names * 100, shape (T,).
    bench_value = mean traded value over names, shape (T,). bench=False makes bench and bench_value all NaN.
    The same (n_symbols, n_dates, seed, bench) always gives identical arrays.
    `bench_value` is passed to Panel as a keyword when the dataclass has that field (task T4); until then
    it is attached as a plain attribute, so tests can read `panel.bench_value` either way.

exchanges(panel) -> tuple[str, ...]
    One exchange per symbol, cycling "HOSE", "HNX", "UPCOM" by symbol index (S000 HOSE, S001 HNX, ...).

with_changes_after(panel, t, rng) -> Panel
    A copy where every field grid, universe, bench and bench_value at positions > t are replaced with random
    values (finite positive floats; universe random bool), `rng` = np.random.Generator. Positions <= t,
    symbols and dates are identical to the input. Use it for look-ahead tests: anything computed at a
    position <= t from the copy must equal the same thing computed from the original.
"""

from __future__ import annotations

import dataclasses

import numpy as np

from horsemoon_analytics.panel import FIELDS, Panel

EXCHANGES = ("HOSE", "HNX", "UPCOM")
START = "2019-01-01"
SIGNAL_LOAD = 0.0005
RHO = 0.95


def _panel(symbols, dates, fields, universe, bench, bench_value) -> Panel:
    if "bench_value" in {f.name for f in dataclasses.fields(Panel)}:
        return Panel(symbols, dates, fields, universe, bench, bench_value=bench_value)
    p = Panel(symbols, dates, fields, universe, bench)
    object.__setattr__(p, "bench_value", bench_value)  # Panel has no bench_value field yet
    return p


def make_panel(n_symbols: int = 80, n_dates: int = 500, seed: int = 0, bench: bool = True) -> Panel:
    rng = np.random.default_rng(seed)
    shape = (n_symbols, n_dates)
    z = np.empty(shape)
    z[:, 0] = rng.standard_normal(n_symbols)
    eps = rng.standard_normal(shape) * np.sqrt(1 - RHO**2)
    for t in range(1, n_dates):
        z[:, t] = RHO * z[:, t - 1] + eps[:, t]
    logret = 0.01 * rng.standard_normal(shape)
    logret[:, 2:] += SIGNAL_LOAD * z[:, :-2]
    close = 20000.0 * np.exp(np.cumsum(logret, axis=1))
    open_ = close * (1 + 0.002 * rng.standard_normal(shape))
    high = np.maximum(open_, close) * (1 + 0.003 * np.abs(rng.standard_normal(shape)))
    low = np.minimum(open_, close) * (1 - 0.003 * np.abs(rng.standard_normal(shape)))
    volume = np.exp(rng.standard_normal(shape)) * 1e5
    fields = {
        "open": open_, "high": high, "low": low, "close": close, "volume": volume,
        "value": close * volume, "vwap": (high + low + close) / 3, "fnet": z,
        "pe": np.exp(rng.standard_normal(shape)),
        "pb": np.exp(rng.standard_normal(shape)),
        "roe": np.broadcast_to(rng.standard_normal(n_dates), shape).copy(),
        "roa": rng.standard_normal(shape),
        "eps_yoy": rng.standard_normal(shape),
        "rev_yoy": rng.standard_normal(shape),
        "debt_equity": np.exp(rng.standard_normal(shape)),
    }  # fmt: skip
    assert set(fields) == set(FIELDS)
    universe = rng.random(shape) >= 0.1
    dates = np.busday_offset(START, np.arange(n_dates), roll="forward").astype("datetime64[D]")
    if bench:
        b, bv = close.mean(axis=0) * 100, fields["value"].mean(axis=0)
    else:
        b, bv = np.full(n_dates, np.nan), np.full(n_dates, np.nan)
    symbols = tuple(f"S{i:03d}" for i in range(n_symbols))
    return _panel(symbols, dates, fields, universe, b, bv)


def exchanges(panel: Panel) -> tuple[str, ...]:
    return tuple(EXCHANGES[i % 3] for i in range(len(panel.symbols)))


def with_changes_after(panel: Panel, t: int, rng: np.random.Generator) -> Panel:
    n_sym, n_dates = panel.universe.shape
    tail = slice(t + 1, None)
    width = max(n_dates - (t + 1), 0)

    def noisy(x: np.ndarray) -> np.ndarray:
        y = np.array(x, dtype=float, copy=True)
        y[..., tail] = rng.uniform(1e3, 1e5, size=y[..., tail].shape)
        return y

    fields = {name: noisy(panel.fields[name]) for name in panel.fields}
    universe = panel.universe.copy()
    universe[:, tail] = rng.random((n_sym, width)) < 0.5
    bv = getattr(panel, "bench_value", None)
    return _panel(
        panel.symbols,
        panel.dates.copy(),
        fields,
        universe,
        noisy(panel.bench),
        None if bv is None else noisy(bv),
    )
