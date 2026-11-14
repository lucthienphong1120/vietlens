"""Synthetic universe for pipeline and DB tests: 30 stocks in 3 ICB sectors, VNINDEX, flows,
ratios, news, corporate actions. HPG is built to break out of a base on the last session."""

from __future__ import annotations

from datetime import date, timedelta

import numpy as np

from horsemoon_analytics.pipeline import (
    Bars,
    CorporateAction,
    Flows,
    Inputs,
    NewsItem,
    RatioRow,
    SymbolInfo,
)

END = date(2026, 11, 6)  # a Friday
SECTORS = {"2300": ("2000", "2350"), "5300": ("5000", "5370"), "8300": ("8000", "8350")}


def _sessions(n: int) -> np.ndarray:
    days = np.busday_offset(np.datetime64(END), -np.arange(n)[::-1], roll="backward")
    return days.astype("datetime64[D]")


def _bars(d, c, v, rng) -> Bars:
    c = np.asarray(c, dtype=float).round(-1)
    o = c * (1 + rng.normal(0, 0.003, len(c)))
    h = np.maximum(c, o) * (1 + np.abs(rng.normal(0, 0.004, len(c))))
    lo = np.minimum(c, o) * (1 - np.abs(rng.normal(0, 0.004, len(c))))
    v = np.asarray(v, dtype=float).round()
    return Bars(d=d, o=o.round(), h=h.round(), l=lo.round(), c=c, v=v, value=(v * c).round())


def _hpg(d, rng) -> Bars:
    n = len(d)
    pre = n - 100
    c = np.concatenate(
        [
            np.linspace(12_000, 15_000, pre),
            np.linspace(15_000, 19_900, 59),
            [19_950],
            np.linspace(19_000, 19_700, 39),
            [20_600],
        ]
    )
    v = np.concatenate([np.full(n - 41, 2e7), np.linspace(1.6e7, 1.0e7, 40), [4.5e7]])
    b = _bars(d, c, v, rng)
    b.h[: pre + 59] = np.minimum(b.h[: pre + 59], 19_990)
    b.h[pre + 59] = 20_000  # base high H
    b.h[pre + 60 : -1] = np.minimum(b.h[pre + 60 : -1], 19_900)
    b.l[-1], b.h[-1], b.o[-1] = 19_800, 20_700, 19_850
    return b


def make_inputs(n: int = 900, with_index: bool = True, seed: int = 7) -> Inputs:
    rng = np.random.default_rng(seed)
    d = _sessions(n)
    symbols: dict[str, SymbolInfo] = {}
    bars: dict[str, Bars] = {}
    flows: dict[str, Flows] = {}
    ratios: dict[str, list[RatioRow]] = {}
    k = 0
    for l2, (l1, l3) in SECTORS.items():
        for j in range(10):
            sym = "HPG" if (l2 == "2300" and j == 0) else f"S{k:02d}"
            k += 1
            symbols[sym] = SymbolInfo(
                sym, f"Công ty {sym}", "HOSE", l1, l2, l3, None, "listed", 1_000_000_000, 0.5
            )
            if sym == "HPG":
                bars[sym] = _hpg(d, rng)
            else:
                drift = rng.normal(0.0004, 0.0004)
                c = 20_000 * np.cumprod(1 + rng.normal(drift, 0.015, n))
                bars[sym] = _bars(d, c, rng.uniform(5e5, 3e6, n), rng)
            last = d[-60:]
            flows[sym] = Flows(
                d=last, foreign=rng.normal(0, 2e9, 60).round(), prop=rng.normal(0, 1e9, 60).round()
            )
            if j % 2 == 0:
                ratios[sym] = [
                    RatioRow(
                        f"{y}Q{q}",
                        pe=float(rng.uniform(8, 20)),
                        pb=float(rng.uniform(1, 3)),
                        roe=float(rng.uniform(0.05, 0.25)),
                        eps=float(rng.uniform(500, 4000)),
                        eps_yoy=float(rng.normal(0.1, 0.2)),
                        rev_yoy=float(rng.normal(0.1, 0.1)),
                        debt_equity=float(rng.uniform(0.2, 2.5)),
                    )
                    for y in (2024, 2025, 2026)
                    for q in (1, 2, 3, 4)
                    if (y, q) <= (2026, 2)
                ]
    if with_index:
        idx = 120_000 * np.cumprod(1 + rng.normal(0.0003, 0.01, n))
        bars["VNINDEX"] = _bars(d, idx, rng.uniform(5e8, 9e8, n), rng)
    news = [
        NewsItem("HPG", END - timedelta(days=2), "Hòa Phát đưa lò cao mới vào vận hành", 0.7, 3),
        NewsItem("S01", END - timedelta(days=5), "Lợi nhuận quý giảm mạnh", -0.6, 2),
    ]
    actions = [CorporateAction("HPG", END + timedelta(days=10), "cash_dividend", None, 1_500)]
    names = {
        "2000": "Công nghiệp",
        "2300": "Xây dựng và Vật liệu",
        "2350": "Thép và Vật liệu",
        "5000": "Dịch vụ tiêu dùng",
        "5300": "Bán lẻ",
        "5370": "Bán lẻ chuyên dụng",
        "8000": "Tài chính",
        "8300": "Ngân hàng",
        "8350": "Ngân hàng thương mại",
    }
    return Inputs(
        symbols=symbols,
        bars=bars,
        flows=flows,
        ratios=ratios,
        news=news,
        actions=actions,
        sector_names=names,
        prev_verdicts={},
    )
