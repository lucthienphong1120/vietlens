"""VCI HTTP client: browser headers, one symbol per call, <=max_rps per host, retry on 5xx/429/timeout.

Two hosts: `trading.vietcap.com.vn` (prices, symbol lists) and `iq.vietcap.com.vn` (company,
statements, ratios, holders, events, daily price history). The iq host wraps every answer in
{"successful", "status", "data", "exception"}; `successful: false` raises VciError.
"""

from __future__ import annotations

import os
from datetime import date
from typing import Any, Self

import httpx
from aiolimiter import AsyncLimiter
from tenacity import retry, retry_if_exception, stop_after_attempt, wait_fixed

from .dto import BarsDaily, SymbolRow

BASE = "https://trading.vietcap.com.vn"
IQ = "https://iq.vietcap.com.vn/api/iq-insight-service"
HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"
    ),
    "Referer": f"{BASE}/",
    "Origin": BASE,
    "Accept": "application/json",
    "Accept-Encoding": "gzip",
}
SECTIONS = ("BALANCE_SHEET", "INCOME_STATEMENT", "CASH_FLOW")
PRICE_HISTORY_PAGE = 1000  # live API returns at most 1000 rows whatever `size` asks
MAX_RESPONSE_BYTES = 8 * 1024 * 1024  # reject an oversized answer before parsing it


class VciError(RuntimeError):
    """The iq envelope said the call failed (bad params, unknown symbol, …)."""


class HostBlocked(RuntimeError):
    """The host refused us (403/418) or hung BLOCK_AFTER_TIMEOUTS times in a row: this client
    sends it nothing more, so a job fails its remaining items at once instead of hammering it."""


# 403/418: how VCI turns a client away (iq answered 418 after a 30 s hang on 2026-11-13).
BLOCK_STATUSES = (403, 418)
BLOCK_AFTER_TIMEOUTS = 3  # consecutive, retries included
IQ_HOST = "iq.vietcap.com.vn"


def _transient(e: BaseException) -> bool:
    if isinstance(e, httpx.HTTPStatusError):
        return e.response.status_code >= 500 or e.response.status_code == 429
    return isinstance(e, httpx.TimeoutException | httpx.TransportError)


class VciClient:
    def __init__(
        self,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
        max_rps: float | None = None,  # None: VCI_MAX_RPS (iq host: VCI_IQ_MAX_RPS), see _rps
        retry_wait: float = 2.0,
        attempts: int = 3,
    ) -> None:
        self._http = httpx.AsyncClient(base_url=BASE, headers=HEADERS, transport=transport, timeout=30.0)
        self._limiters: dict[str, AsyncLimiter] = {}
        self._max_rps = max_rps
        self._blocked: set[str] = set()
        self._timeouts: dict[str, int] = {}
        self._send = retry(
            retry=retry_if_exception(_transient),
            wait=wait_fixed(retry_wait),
            stop=stop_after_attempt(attempts),
            reraise=True,
        )(self._request)

    async def __aenter__(self) -> Self:
        return self

    async def __aexit__(self, *exc: object) -> None:
        await self._http.aclose()

    def _rps(self, host: str) -> float:
        """An explicit max_rps wins; else VCI_MAX_RPS (1.0), and the iq host, which is the one
        that blocks, gets VCI_IQ_MAX_RPS (default half of that)."""
        if self._max_rps is not None:
            return self._max_rps
        base = float(os.environ.get("VCI_MAX_RPS") or 1.0)
        if host == IQ_HOST:
            return float(os.environ.get("VCI_IQ_MAX_RPS") or base / 2)
        return base

    async def _request(self, method: str, path: str, **kw: Any) -> Any:
        host = httpx.URL(path).host or httpx.URL(BASE).host
        if host in self._blocked:
            raise HostBlocked(f"{host} is blocking this client; not calling it again this run")
        limiter = self._limiters.get(host)
        if limiter is None:
            rps = self._rps(host)
            # AsyncLimiter(rate, period) needs rate >= 1 to admit one request: below 1 rps, use 1 per 1/rps s.
            limiter = self._limiters[host] = AsyncLimiter(rps, 1) if rps >= 1 else AsyncLimiter(1, 1 / rps)
        try:
            async with limiter:
                r = await self._http.request(method, path, **kw)
        except httpx.TimeoutException:
            self._timeouts[host] = self._timeouts.get(host, 0) + 1
            if self._timeouts[host] >= BLOCK_AFTER_TIMEOUTS:
                self._blocked.add(host)
                raise HostBlocked(f"{host}: {BLOCK_AFTER_TIMEOUTS} timeouts in a row") from None
            raise
        self._timeouts[host] = 0
        if r.status_code in BLOCK_STATUSES:
            self._blocked.add(host)
            raise HostBlocked(f"{host} answered {r.status_code}")
        if len(r.content) > MAX_RESPONSE_BYTES:
            raise VciError(f"{path}: response over {MAX_RESPONSE_BYTES} bytes")
        r.raise_for_status()
        return r.json()

    async def _iq(self, path: str, **params: Any) -> Any:
        body = await self._send("GET", f"{IQ}{path}", params=params or None)
        if not isinstance(body, dict) or not body.get("successful"):
            msg = body.get("exception") or body.get("msg") if isinstance(body, dict) else body
            raise VciError(f"{path}: {msg}")
        return body.get("data")

    # --- trading host ------------------------------------------------------------

    async def bars_daily(self, symbol: str, *, to: int, count_back: int) -> BarsDaily:
        body = {"timeFrame": "ONE_DAY", "symbols": [symbol], "to": to, "countBack": count_back}
        data = await self._send("POST", "/api/chart/OHLCChart/gap-chart", json=body)
        if not data:  # unknown symbol: 200 []
            return BarsDaily(symbol=symbol, t=[], o=[], h=[], l=[], c=[], v=[], accumulatedValue=[])
        return BarsDaily.model_validate(data[0])

    async def bars_1h(self, symbol: str, *, to: int, count_back: int) -> BarsDaily:
        body = {"timeFrame": "ONE_HOUR", "symbols": [symbol], "to": to, "countBack": count_back}
        data = await self._send("POST", "/api/chart/OHLCChart/gap-chart", json=body)
        if not data:
            return BarsDaily(symbol=symbol, t=[], o=[], h=[], l=[], c=[], v=[], accumulatedValue=[])
        return BarsDaily.model_validate(data[0])

    async def symbols(self) -> list[SymbolRow]:
        data = await self._send("GET", "/api/price/symbols/getAll")
        return [SymbolRow.model_validate(r) for r in data]

    async def group(self, name: str) -> list[str]:
        data = await self._send("GET", "/api/price/symbols/getByGroup", params={"group": name})
        return [r["symbol"] for r in data]

    # --- iq host -------------------------------------------------------------------

    async def search_bar(self) -> list[dict]:
        return await self._iq("/v2/company/search-bar", language=1)

    async def icb_codes(self) -> list[dict]:
        return await self._iq("/v1/sectors/icb-codes")

    async def company(self, symbol: str) -> dict:
        return await self._iq(f"/v1/company/{symbol}")

    async def statement(self, symbol: str, section: str) -> dict:
        return await self._iq(f"/v1/company/{symbol}/financial-statement", section=section)

    async def ratios(self, symbol: str) -> list[dict]:
        return await self._iq(f"/v1/company/{symbol}/statistics-financial") or []

    async def shareholders(self, symbol: str) -> list[dict]:
        return await self._iq(f"/v1/company/{symbol}/shareholder") or []

    async def events(self, symbol: str, start: date, end: date, size: int = 100) -> list[dict]:
        out: list[dict] = []
        page = 0
        while True:
            data = await self._iq(
                "/v1/events",
                ticker=symbol,
                fromDate=start.strftime("%Y%m%d"),
                toDate=end.strftime("%Y%m%d"),
                page=page,
                size=size,
            )
            out += data.get("content") or []
            if data.get("last", True) or not data.get("content"):
                return out
            page += 1

    async def price_history(self, symbol: str, *, size: int) -> list[dict]:
        """Newest first, `size` daily rows (flows, ceilings, shares). VCI caps a page at 1000 rows."""
        out: list[dict] = []
        page, per = 0, min(size, PRICE_HISTORY_PAGE)
        while len(out) < size:
            data = await self._iq(
                f"/v1/company/{symbol}/price-history", timeFrame="ONE_DAY", page=page, size=per
            )
            content = (data or {}).get("content") or []
            out += content
            if not content or (data or {}).get("last", True):
                break
            page += 1
        return out[:size]
