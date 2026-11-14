"""Daily market breadth per exchange and for ALL (mkt.market_breadth)."""

from __future__ import annotations

from dataclasses import dataclass

from ._math import round_down_tick, round_up_tick

PRICE_BAND = {"HOSE": 0.07, "HNX": 0.10, "UPCOM": 0.15}  # daily limit vs reference (previous close)


@dataclass(frozen=True)
class BreadthItem:
    exchange: str
    close: float
    prev_close: float
    ma50: float | None
    prior_high252: float | None  # highest close of the 252 sessions before today
    prior_low252: float | None


def _empty() -> dict:
    return {
        "adv": 0,
        "dec": 0,
        "unch": 0,
        "ceil": 0,
        "floor": 0,
        "new_high": 0,
        "new_low": 0,
        "_ma": 0,
        "_above": 0,
    }


def breadth_day(items: list[BreadthItem]) -> dict[str, dict]:
    out: dict[str, dict] = {}
    for it in items:
        for key in ("ALL", it.exchange):
            r = out.setdefault(key, _empty())
            if it.close > it.prev_close:
                r["adv"] += 1
            elif it.close < it.prev_close:
                r["dec"] += 1
            else:
                r["unch"] += 1
            band = PRICE_BAND.get(it.exchange, 0.07)
            if it.close > it.prev_close and it.close >= round_down_tick(
                it.prev_close * (1 + band), it.exchange
            ):
                r["ceil"] += 1
            if it.close < it.prev_close and it.close <= round_up_tick(
                it.prev_close * (1 - band), it.exchange
            ):
                r["floor"] += 1
            if it.prior_high252 is not None and it.close > it.prior_high252:
                r["new_high"] += 1
            if it.prior_low252 is not None and it.close < it.prior_low252:
                r["new_low"] += 1
            if it.ma50 is not None:
                r["_ma"] += 1
                r["_above"] += it.close > it.ma50
    for r in out.values():
        r["above_ma50"] = 100 * r.pop("_above") / r["_ma"] if r["_ma"] else 0.0
        r.pop("_ma")
    return out
