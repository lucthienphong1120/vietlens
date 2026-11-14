import numpy as np

from horsemoon_analytics import regime as rg
from horsemoon_analytics.indicators import sma
from horsemoon_common.enums import Regime


def _run(close, value, breadth, initial=None):
    close = np.asarray(close, dtype=float)
    return rg.run(
        close,
        np.asarray(value, dtype=float),
        sma(close, 50),
        sma(close, 200),
        np.asarray(breadth, dtype=float),
        initial=initial,
    )


def test_exposure_formula_example_from_doc():
    assert rg.exposure(Regime.CONFIRMED_UPTREND, 0.62, 2) == 85
    assert rg.exposure(Regime.CORRECTION, 0.9, 0) == 30
    assert rg.exposure(Regime.DOWNTREND, 0.1, 9) == 0
    assert rg.exposure(Regime.UPTREND_PRESSURE, float("nan"), 0) == 40


def test_distribution_day_counting_and_expiry():
    c = np.array([100, 99.5, 99.0, 104.5], dtype=float)
    v = np.array([10, 11, 12, 5], dtype=float)
    assert rg.distribution_days(c, v, 2) == 2
    assert rg.distribution_days(c, v, 3) == 0  # both expire: 104.5 ≥ 99.5·1.05 and ≥ 99.0·1.05
    assert rg.distribution_days(np.array([100, 99.9]), np.array([1, 2.0]), 1) == 0  # −0.1% < 0.2%


def test_follow_through_day_ends_correction():
    close = [100.0] * 220 + [99, 98, 97, 97.5, 97.8, 98.0, 99.5]
    value = [10.0] * 226 + [20.0]
    days = _run(close, value, [0.6] * len(close), initial=Regime.CORRECTION)
    assert days[-2].state is Regime.CORRECTION
    assert days[-1].state is Regime.CONFIRMED_UPTREND and days[-1].ftd


def test_downtrend_needs_ftd_to_reach_pressure_first():
    n = 260
    close = list(np.linspace(150, 100, n)) + [99, 99.5, 99.8, 100.0, 101.5]
    value = [10.0] * (n + 4) + [20.0]
    breadth = [0.2] * n + [0.35] * 5
    days = _run(close, value, breadth)
    assert days[n - 1].state is Regime.DOWNTREND
    assert days[-1].state is Regime.UPTREND_PRESSURE


def test_confirmed_to_correction_on_ma50_break():
    close = list(np.linspace(80, 120, 250)) + [113, 112]
    days = _run(close, [10.0] * len(close), [0.7] * len(close), initial=Regime.CONFIRMED_UPTREND)
    assert days[249].state is Regime.CONFIRMED_UPTREND
    assert days[-1].state is Regime.CORRECTION


def test_pressure_hysteresis_band():
    close = list(np.linspace(80, 120, 250))
    breadth = [0.7] * 240 + [0.44] * 5 + [0.48] * 5
    days = _run(close, [10.0] * 250, breadth, initial=Regime.CONFIRMED_UPTREND)
    assert days[244].state is Regime.UPTREND_PRESSURE
    assert days[-1].state is Regime.UPTREND_PRESSURE  # 45–50% keeps pressure
