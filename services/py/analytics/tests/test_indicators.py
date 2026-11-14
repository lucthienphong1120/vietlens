import math

import numpy as np
import pytest

from horsemoon_analytics import indicators as ind
from horsemoon_analytics._math import round_down_tick, round_up_tick, tick_size


def test_tick_size_by_exchange():
    assert tick_size(9_990, "HOSE") == 10
    assert tick_size(10_000, "HOSE") == 50
    assert tick_size(49_950, "HOSE") == 50
    assert tick_size(50_000, "HOSE") == 100
    assert tick_size(5_000, "HNX") == 100
    assert tick_size(80_000, "UPCOM") == 100


def test_tick_rounding():
    assert round_up_tick(33_160, "HOSE") == 33_200
    assert round_down_tick(33_160, "HOSE") == 33_150
    assert round_up_tick(33_200, "HOSE") == 33_200
    assert round_down_tick(9_995.5, "HOSE") == 9_990


def test_sma_and_vol_ratio_excludes_today():
    x = np.arange(1, 31, dtype=float)
    s = ind.sma(x, 20)
    assert math.isnan(s[18]) and s[19] == pytest.approx(10.5)
    v = np.full(30, 100.0)
    v[-1] = 300.0
    vr = ind.vol_ratio(v, 20)
    assert vr[-1] == pytest.approx(3.0)  # prior 20 sessions only
    assert math.isnan(vr[19])


def test_wilder_rsi_extremes():
    up = np.arange(100, 140, dtype=float)
    assert ind.rsi(up, 14)[-1] == pytest.approx(100.0)
    down = up[::-1].copy()
    assert ind.rsi(down, 14)[-1] == pytest.approx(0.0)
    zig = np.array([100, 101] * 20, dtype=float)
    assert 40 < ind.rsi(zig, 14)[-1] < 60


def test_atr_constant_range():
    n = 40
    h = np.full(n, 110.0)
    l = np.full(n, 100.0)  # noqa: E741
    c = np.full(n, 105.0)
    assert ind.atr(h, l, c, 14)[-1] == pytest.approx(10.0)


def test_macd_positive_in_uptrend():
    c = np.linspace(100, 200, 80)
    m, sig = ind.macd(c)
    assert m[-1] > 0 and sig[-1] > 0


def test_udv_and_dryup():
    c = np.array([100, 101, 100] * 20, dtype=float)
    v = np.array([0, 300, 100] * 20, dtype=float)
    assert ind.udv(c, v, 50)[-1] == pytest.approx(3.0, rel=0.05)
    v2 = np.concatenate([np.full(50, 100.0), np.full(10, 50.0)])
    assert ind.sma(v2, 10)[-1] / ind.sma(v2, 50)[-1] == pytest.approx(
        ind.compute_symbol(h=np.full(60, 10.0), l=np.full(60, 9.0), c=np.full(60, 9.5), v=v2, value=v2 * 9.5)[
            "dryup"
        ][-1]
    )


def test_rs_raw_weights_and_short_history():
    c = np.full(300, 100.0)
    c[-63:] = 110.0  # +10% on every horizon
    out = ind.rs_raw(c)
    assert out[-1] == pytest.approx(0.10, rel=1e-6)
    c2 = np.full(300, 110.0)
    c2[-64] = 100.0  # only the 63-session base is lower → 0.4·10%
    assert ind.rs_raw(c2)[-1] == pytest.approx(0.4 * 0.10, rel=1e-6)
    assert math.isnan(ind.rs_raw(np.full(120, 100.0))[-1])  # < 126 sessions → null
    short = ind.rs_raw(np.linspace(100, 120, 200))  # 189 available, 252 not → renormalised
    assert not math.isnan(short[-1])


def test_percentile_rank_1_to_99_ignores_nan():
    r = ind.percentile_rank(np.array([1.0, 2.0, np.nan, 3.0, 4.0]))
    assert math.isnan(r[2])
    assert r[0] == 1 and r[4] == 99
    assert r[1] < r[3]


def test_beta_against_benchmark():
    rng = np.random.default_rng(1)
    b = 100 * np.cumprod(1 + rng.normal(0, 0.01, 300))
    s = 100 * np.cumprod(1 + 2 * np.diff(np.log(b), prepend=0.0))
    assert ind.beta(s, b, 252)[-1] == pytest.approx(2.0, rel=0.05)


def test_compute_symbol_keys_and_slopes():
    n = 260
    c = np.linspace(10_000, 20_000, n)
    out = ind.compute_symbol(h=c * 1.01, l=c * 0.99, c=c, v=np.full(n, 1e6), value=c * 1e6, bench=c)
    for key in (
        "ma20",
        "ma50",
        "ma200",
        "rsi14",
        "macd",
        "macd_sig",
        "atr14",
        "vol_ratio20",
        "dryup",
        "udv50",
        "ma50_slope10",
        "ma200_slope20",
        "rs_line",
        "rs_raw",
        "rs_mom_raw",
        "beta252",
        "value20",
    ):
        assert key in out and len(out[key]) == n, key
    assert out["ma50_slope10"][-1] > 0 and out["ma200_slope20"][-1] > 0
    assert out["rs_line"][-1] == pytest.approx(100.0)  # same as benchmark
    no_bench = ind.compute_symbol(h=c, l=c, c=c, v=np.full(n, 1e6), value=c * 1e6, bench=None)
    assert np.isnan(no_bench["rs_mom_raw"]).all() and np.isnan(no_bench["beta252"]).all()
