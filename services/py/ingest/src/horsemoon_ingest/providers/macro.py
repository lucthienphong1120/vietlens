"""Public macro sources (docs/13 D7). Each series records where it comes from in mkt.macro_meta.

- Vietcombank exchange-rate API (`/api/exchangerates?date=`, historical by day): USD/VND buy
  (transfer) and sell.
- SBV central rate page (`sbv.gov.vn/tỷ-giá`): today's USD/VND central rate only, history accumulates daily.
- World Bank API (annual): CPI inflation, GDP growth, domestic credit to private sector (% GDP).
Not reachable from this host on 08/11/2026: SBV interbank / policy rates (dttktt.sbv.gov.vn times out),
GSO monthly CPI (incomplete TLS chain). They are reported as gaps, not invented.
"""

from __future__ import annotations

import re
from datetime import date, datetime
from decimal import Decimal
from typing import Any, Self

import httpx
from aiolimiter import AsyncLimiter

VCB_URL = "https://www.vietcombank.com.vn/api/exchangerates"
SBV_URL = "https://sbv.gov.vn/t%E1%BB%B7-gi%C3%A1"
WB_URL = "https://api.worldbank.org/v2/country/VN/indicator/{}"
UA = {"User-Agent": "Mozilla/5.0 (compatible; VietLensBot/0.1; +https://github.com/lucthienphong1120/vietlens)"}

WORLD_BANK = {
    "cpi_yoy_annual": "FP.CPI.TOTL.ZG",
    "gdp_growth_annual": "NY.GDP.MKTP.KD.ZG",
    "credit_private_gdp_annual": "FS.AST.PRVT.GD.ZS",
}

META: list[dict] = [
    {
        "series_code": "usd_vnd_central",
        "name": "Tỷ giá trung tâm USD/VND",
        "unit": "VND",
        "freq": "daily",
        "source": "sbv",
        "sort": 1,
    },
    {
        "series_code": "usd_vnd_vcb_buy",
        "name": "USD/VND Vietcombank (mua chuyển khoản)",
        "unit": "VND",
        "freq": "daily",
        "source": "vietcombank",
        "sort": 2,
    },
    {
        "series_code": "usd_vnd_vcb_sell",
        "name": "USD/VND Vietcombank (bán)",
        "unit": "VND",
        "freq": "daily",
        "source": "vietcombank",
        "sort": 3,
    },
    {
        "series_code": "cpi_yoy_annual",
        "name": "Lạm phát CPI (năm)",
        "unit": "%",
        "freq": "annual",
        "source": "worldbank",
        "sort": 10,
    },
    {
        "series_code": "gdp_growth_annual",
        "name": "Tăng trưởng GDP (năm)",
        "unit": "%",
        "freq": "annual",
        "source": "worldbank",
        "sort": 11,
    },
    {
        "series_code": "credit_private_gdp_annual",
        "name": "Tín dụng khu vực tư nhân / GDP",
        "unit": "%",
        "freq": "annual",
        "source": "worldbank",
        "sort": 12,
    },
]


def parse_vcb(payload: dict) -> list[dict]:
    d = datetime.fromisoformat(payload["Date"][:10]).date() if payload.get("Date") else None
    usd = next((x for x in payload.get("Data") or [] if x.get("currencyCode") == "USD"), None)
    if d is None or usd is None:
        return []
    out = []
    for code, field in (("usd_vnd_vcb_buy", "transfer"), ("usd_vnd_vcb_sell", "sell")):
        raw = (usd.get(field) or "").replace(",", "").strip()
        if raw and Decimal(raw) > 0:
            out.append({"series_code": code, "d": d, "value": Decimal(raw), "source": "vietcombank"})
    return out


_SBV = re.compile(
    r"áp dụng cho ngày\s*(\d{2})/(\d{2})/(\d{4}).*?1\s*Đô la Mỹ\s*=\s*([\d.]+)\s*VND", re.S | re.I
)


def parse_sbv_central(html: str) -> list[dict]:
    text = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", html))
    m = _SBV.search(text)
    if not m:
        raise ValueError("SBV page: central rate block not found (layout changed?)")
    dd, mm, yyyy, val = m.groups()
    return [
        {
            "series_code": "usd_vnd_central",
            "d": date(int(yyyy), int(mm), int(dd)),
            "value": Decimal(val.replace(".", "")),
            "source": "sbv",
        }
    ]


def parse_world_bank(payload: list, series_code: str) -> list[dict]:
    rows = payload[1] if isinstance(payload, list) and len(payload) > 1 and payload[1] else []
    return [
        {
            "series_code": series_code,
            "d": date(int(r["date"]), 12, 31),
            "value": Decimal(str(r["value"])),
            "source": "worldbank",
        }
        for r in rows
        if r.get("value") is not None and str(r.get("date", "")).isdigit()
    ]


class MacroClient:
    def __init__(self, *, transport: httpx.AsyncBaseTransport | None = None, max_rps: float = 1.0) -> None:
        self._http = httpx.AsyncClient(headers=UA, transport=transport, timeout=30, follow_redirects=True)
        self._limiter = AsyncLimiter(max_rps, 1)

    async def __aenter__(self) -> Self:
        return self

    async def __aexit__(self, *exc: object) -> None:
        await self._http.aclose()

    async def _get(self, url: str, **params: Any) -> httpx.Response:
        async with self._limiter:
            r = await self._http.get(url, params=params or None)
        r.raise_for_status()
        return r

    async def vcb(self, d: date) -> dict:
        return (await self._get(VCB_URL, date=d.isoformat())).json()

    async def sbv_central(self) -> str:
        return (await self._get(SBV_URL)).text

    async def world_bank(self, indicator: str) -> list:
        return (await self._get(WB_URL.format(indicator), format="json", per_page=100)).json()
