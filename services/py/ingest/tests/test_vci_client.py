"""VCI HTTP client against httpx.MockTransport: headers, body shape, empty and error handling."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any

import httpx
import pytest

from horsemoon_ingest.providers.vci.client import BLOCK_AFTER_TIMEOUTS, HostBlocked, VciClient
from horsemoon_ingest.providers.vci.translate import to_bars

FIX = Path(__file__).resolve().parents[4] / "packages" / "contracts" / "fixtures" / "vci"
TO = 1794009600  # 2026-11-07T00:00:00Z


def _fixture(rel: str) -> Any:
    return json.loads((FIX / rel).read_text(encoding="utf-8"))


def _client(handler: Any, **kw: Any) -> VciClient:
    # max_rps is high so the limiter never slows the tests; retry_wait=0 keeps retries instant.
    return VciClient(transport=httpx.MockTransport(handler), max_rps=1000.0, retry_wait=0, **kw)


def test_sends_browser_headers_and_single_symbol_body():
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json=_fixture("bars_daily/HPG.json"))

    async def run():
        async with _client(handler) as c:
            return await c.bars_daily("HPG", to=TO, count_back=20)

    dto = asyncio.run(run())

    (req,) = seen
    assert req.method == "POST"
    assert req.url.host == "trading.vietcap.com.vn"
    assert req.url.path == "/api/chart/OHLCChart/gap-chart"
    assert json.loads(req.content) == {"timeFrame": "ONE_DAY", "symbols": ["HPG"], "to": TO, "countBack": 20}
    ua = req.headers["user-agent"]
    assert "Mozilla" in ua and "python-httpx" not in ua  # VCI answers 400 without a browser UA
    assert req.headers["referer"] == "https://trading.vietcap.com.vn/"
    assert req.headers["origin"] == "https://trading.vietcap.com.vn"
    # The parsed payload flows through translate unchanged.
    assert to_bars(dto)[-1].c == 21200


def test_one_call_per_symbol():
    bodies: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        bodies.append(body)
        return httpx.Response(200, json=_fixture(f"bars_daily/{body['symbols'][0]}.json"))

    async def run():
        async with _client(handler) as c:
            return [await c.bars_daily(s, to=TO, count_back=20) for s in ("HPG", "FPT")]

    a, b = asyncio.run(run())
    assert [x["symbols"] for x in bodies] == [["HPG"], ["FPT"]]
    assert (a.symbol, b.symbol) == ("HPG", "FPT")


def test_unknown_symbol_returns_empty():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=[])  # VCI answers 200 [] for an unknown symbol

    async def run():
        async with _client(handler) as c:
            return await c.bars_daily("ZZZ", to=TO, count_back=20)

    dto = asyncio.run(run())
    assert dto.t == [] and dto.c == [] and dto.v == []
    assert to_bars(dto) == []


def test_symbols_gets_get_all():
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json=_fixture("symbols/getAll.sample.json"))

    async def run():
        async with _client(handler) as c:
            return await c.symbols()

    rows = asyncio.run(run())
    (req,) = seen
    assert req.method == "GET" and req.url.path == "/api/price/symbols/getAll"
    assert req.headers["referer"] == "https://trading.vietcap.com.vn/"
    assert [r.symbol for r in rows][:3] == ["HPG", "FPT", "SSI"]
    assert len(rows) == 8


def test_5xx_is_retried_then_succeeds():
    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        if calls < 3:
            return httpx.Response(503)
        return httpx.Response(200, json=_fixture("bars_daily/HPG.json"))

    async def run():
        async with _client(handler) as c:
            return await c.bars_daily("HPG", to=TO, count_back=20)

    assert len(asyncio.run(run()).t) == 20
    assert calls == 3


def test_timeout_is_retried():
    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        if calls == 1:
            raise httpx.ReadTimeout("slow", request=request)
        return httpx.Response(200, json=_fixture("bars_daily/HPG.json"))

    async def run():
        async with _client(handler) as c:
            return await c.bars_daily("HPG", to=TO, count_back=20)

    assert len(asyncio.run(run()).t) == 20
    assert calls == 2


def test_4xx_is_not_retried():
    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return httpx.Response(400)

    async def run():
        async with _client(handler) as c:
            return await c.bars_daily("HPG", to=TO, count_back=20)

    with pytest.raises(httpx.HTTPStatusError):
        asyncio.run(run())
    assert calls == 1


# --- blocked host (iq.vietcap.com.vn answered 418 after a 30 s hang on 2026-11-13) -------------


def _iq_ok() -> httpx.Response:
    return httpx.Response(200, json={"successful": True, "status": 200, "data": {"symbol": "HPG"}})


@pytest.mark.parametrize("status", [403, 418])
def test_block_status_stops_all_calls_to_that_host(status: int):
    calls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request.url.host)
        if request.url.host == "iq.vietcap.com.vn":
            return httpx.Response(status)
        return httpx.Response(200, json=_fixture("bars_daily/HPG.json"))

    async def run():
        async with _client(handler) as c:
            with pytest.raises(HostBlocked):
                await c.company("HPG")
            with pytest.raises(HostBlocked):  # no second request: the host is marked blocked
                await c.company("FPT")
            return await c.bars_daily("HPG", to=TO, count_back=20)  # the other host still works

    assert len(asyncio.run(run()).t) == 20
    assert calls == ["iq.vietcap.com.vn", "trading.vietcap.com.vn"]


def test_consecutive_timeouts_block_the_host():
    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        raise httpx.ReadTimeout("hang", request=request)

    async def run():
        async with _client(handler) as c:
            with pytest.raises(HostBlocked):
                await c.company("HPG")
            with pytest.raises(HostBlocked):
                await c.company("FPT")

    asyncio.run(run())
    assert calls == BLOCK_AFTER_TIMEOUTS  # retries count; nothing is sent once blocked


def test_a_success_resets_the_timeout_count():
    seq = iter(["timeout", "timeout", "ok", "timeout", "timeout", "ok"])

    def handler(request: httpx.Request) -> httpx.Response:
        if next(seq) == "timeout":
            raise httpx.ReadTimeout("slow", request=request)
        return _iq_ok()

    async def run():
        async with _client(handler) as c:
            await c.company("HPG")
            await c.company("FPT")

    asyncio.run(run())


def test_iq_host_has_its_own_slower_rate(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("VCI_MAX_RPS", "1")
    monkeypatch.delenv("VCI_IQ_MAX_RPS", raising=False)
    c = VciClient(transport=httpx.MockTransport(lambda r: _iq_ok()))
    assert c._rps("iq.vietcap.com.vn") == 0.5
    assert c._rps("trading.vietcap.com.vn") == 1.0
    monkeypatch.setenv("VCI_IQ_MAX_RPS", "0.25")
    assert VciClient(transport=httpx.MockTransport(lambda r: _iq_ok()))._rps("iq.vietcap.com.vn") == 0.25


def test_a_rate_below_one_per_second_still_sends():
    # AsyncLimiter(0.5, 1) cannot admit a single request; the client must express 0.5 rps as 1 per 2 s.
    async def run():
        async with VciClient(transport=httpx.MockTransport(lambda r: _iq_ok()), max_rps=0.5) as c:
            return await c.company("HPG")

    assert asyncio.run(run()) == {"symbol": "HPG"}
