"""Shared helpers (docs/10-analytics-methodology.md §0)."""

from __future__ import annotations

import math


def clamp(x: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, x))


def ramp(x: float, a: float, b: float) -> float:
    """clamp((x − a) / (b − a), 0, 1); decreasing when a > b."""
    if a == b:
        raise ValueError("ramp: a and b must differ")
    return clamp((x - a) / (b - a), 0.0, 1.0)


def is_num(x) -> bool:
    """True for a real, finite number (None and NaN are 'missing')."""
    return x is not None and not (isinstance(x, float) and math.isnan(x))


def num(x) -> float | None:
    """Normalise NaN/None to None, numpy scalars to float."""
    if x is None:
        return None
    f = float(x)
    return None if math.isnan(f) else f


def tick_size(price: float, exchange: str) -> int:
    """Bước giá: HOSE 10/50/100đ by price band; HNX and UPCOM 100đ."""
    if exchange != "HOSE":
        return 100
    if price < 10_000:
        return 10
    if price < 50_000:
        return 50
    return 100


def round_up_tick(price: float, exchange: str) -> int:
    t = tick_size(price, exchange)
    return int(math.ceil(round(price / t, 9)) * t)


def round_down_tick(price: float, exchange: str) -> int:
    t = tick_size(price, exchange)
    return int(math.floor(round(price / t, 9)) * t)
