"""VCI iq-insight payloads -> canonical rows. Fixtures are trimmed live responses (08/11/2026)."""

from __future__ import annotations

import json
from datetime import date
from pathlib import Path
from typing import Any

import httpx
import pytest

from horsemoon_ingest.providers.vci import translate as tr
from horsemoon_ingest.providers.vci.client import VciClient, VciError
from horsemoon_ingest.providers.vci.dto import BarsDaily, SymbolRow

FIX = Path(__file__).parent / "fixtures" / "vci"


def _data(name: str) -> Any:
    return json.loads((FIX / name).read_text(encoding="utf-8"))["data"]


# --- universe / sectors ------------------------------------------------------


def _get_all() -> list[SymbolRow]:
    rows = [("HPG", "HSX"), ("VCB", "HSX"), ("SSI", "HSX"), ("PVS", "HNX"), ("GMD", "HSX"), ("VIC", "HSX")]
    out = [SymbolRow(symbol=s, type="STOCK", board=b, organShortName=s) for s, b in rows]
    out.append(SymbolRow(symbol="E1VFVN30", type="ETF", board="HSX"))
    out.append(SymbolRow(symbol="NOSB", type="STOCK", board="UPCOM", organShortName=None))
    return out


def test_universe_joins_getall_stocks_with_search_bar():
    rows = {r["symbol"]: r for r in tr.to_universe(_get_all(), _data("search_bar.json"), vn30={"HPG", "VCB"})}
    assert set(rows) == {"HPG", "VCB", "SSI", "PVS", "GMD", "VIC", "NOSB"}  # ETF dropped
    hpg = rows["HPG"]
    assert hpg["name"] == "Công ty Cổ phần Tập đoàn Hòa Phát"
    assert hpg["short_name"] == "Hòa Phát"
    assert (hpg["exchange"], hpg["icb_l1"], hpg["icb_l2"], hpg["icb_l3"]) == ("HOSE", "1000", "1700", "1750")
    assert hpg["sector_code"] == "1700"
    assert hpg["is_vn30"] is True and rows["SSI"]["is_vn30"] is False


def test_bank_custom_icb_level1_8301_is_normalised_to_8000():
    rows = {r["symbol"]: r for r in tr.to_universe(_get_all(), _data("search_bar.json"), vn30=set())}
    assert rows["VCB"]["icb_l1"] == "8000"
    assert rows["VCB"]["icb_l2"] == "8300"
    assert rows["PVS"]["icb_l1"] == "0001"  # oil & gas industry code keeps its ICB code


def test_symbol_missing_from_search_bar_keeps_board_and_no_icb():
    rows = {r["symbol"]: r for r in tr.to_universe(_get_all(), _data("search_bar.json"), vn30=set())}
    nosb = rows["NOSB"]
    assert (nosb["name"], nosb["exchange"], nosb["icb_l2"], nosb["sector_code"]) == (
        "NOSB",
        "UPCOM",
        None,
        None,
    )


def test_sectors_tree_levels_parents_and_slugs():
    rows = tr.to_sectors(_data("icb_codes.json"))
    by = {r["code"]: r for r in rows}
    assert "8301" not in by  # VCI's custom bank level-1 is not an ICB node
    assert by["1700"] == {
        "code": "1700",
        "level": 2,
        "name_vi": "Tài nguyên Cơ bản",
        "parent": "1000",
        "slug": "steel",
        "short": "Thép",
    }
    assert by["8300"]["parent"] == "8000" and by["8300"]["slug"] == "bank"
    assert by["1750"]["parent"] == "1700" and by["1750"]["slug"] is None
    assert by["1000"]["parent"] is None and by["1000"]["level"] == 1
    # parents are written before children (FK on mkt.sectors.parent)
    order = [r["code"] for r in rows]
    for r in rows:
        if r["parent"]:
            assert order.index(r["parent"]) < order.index(r["code"])
    slugs = [r["slug"] for r in rows if r["slug"]]
    assert len(slugs) == len(set(slugs))
    assert all(r["slug"] for r in rows if r["level"] == 2)


# --- indices -----------------------------------------------------------------


def test_index_bars_are_scaled_by_100_and_renamed():
    dto = BarsDaily.model_validate(
        {
            "symbol": "HNXUpcomIndex",
            "t": ["1793836800", "1793923200"],
            "o": [123.0, 122.76],
            "h": [123.5, 123.0],
            "l": [122.5, 121.5],
            "c": [123.14, 121.92],
            "v": [35043686, 30000000],
            "accumulatedValue": [472822.6408, None],
        }
    )
    bars = tr.to_index_bars(dto, "UPCOMINDEX")
    assert [b.symbol for b in bars] == ["UPCOMINDEX", "UPCOMINDEX"]
    assert bars[0].c == 12314 and bars[1].c == 12192
    assert bars[0].value == 472_822_640_800  # million đồng -> đồng
    assert bars[1].value is None
    assert bars[0].t == date(2026, 11, 5)


def test_index_code_map_covers_the_five_indices():
    assert set(tr.INDEX_CODES.values()) == {"VNINDEX", "VN30", "HNXINDEX", "HNX30", "UPCOMINDEX"}
    assert tr.INDEX_CODES["HNXUpcomIndex"] == "UPCOMINDEX"


# --- statements / ratios -----------------------------------------------------


def test_statements_long_format_with_pit_dates_and_no_zero_fillers():
    rows = tr.to_statements("HPG", "INCOME_STATEMENT", _data("fs_HPG_INCOME_STATEMENT.json"))
    q3 = {r["item_code"]: r for r in rows if r["period"] == "2026Q3"}
    assert q3["isa22"]["value"] == 8217339610974
    assert q3["isa22"]["statement"] == "IS"
    assert q3["isa22"]["published_at"] == date(2026, 10, 29)
    assert q3["isa22"]["source"] == "vci"
    assert "isa23" not in q3  # VCI sends 0.0 for "not reported"; zeros are not facts
    years = {r["period"] for r in rows if r["period"].endswith("Y")}
    assert years == {"2024Y", "2025Y"}
    assert len({r["period"] for r in rows if "Q" in r["period"]}) == 9
    keys = [(r["symbol"], r["period"], r["statement"], r["item_code"]) for r in rows]
    assert len(keys) == len(set(keys))


@pytest.mark.parametrize(("section", "code"), [("BALANCE_SHEET", "BS"), ("CASH_FLOW", "CF")])
def test_statement_codes(section: str, code: str):
    rows = tr.to_statements("VCB", section, _data(f"fs_VCB_{section}.json"))
    assert rows and {r["statement"] for r in rows} == {code}


def test_ratios_quarters_only_with_derived_eps_and_growth():
    rows = tr.to_ratios("HPG", _data("ratios_HPG.json"), _data("fs_HPG_INCOME_STATEMENT.json"))
    by = {r["period"]: r for r in rows}
    assert "2025Y" not in by and "2025Q5" not in by  # quarter=5 is VCI's annual row
    q = by["2026Q3"]
    assert q["pe"] == pytest.approx(6.5214582311)
    assert q["roe"] == pytest.approx(0.1968978548)  # decimals, as analytics expects
    assert q["debt_equity"] == pytest.approx(0.895118623)
    assert q["eps"] == pytest.approx(3250.81, abs=0.01)  # TTM parent profit / shares
    assert q["eps_yoy"] == pytest.approx(0.9063, abs=1e-4)
    assert q["rev_yoy"] == pytest.approx(0.4986, abs=1e-4)
    assert q["published_at"] == date(2026, 10, 29)
    assert by["2025Q3"]["eps_yoy"] is None  # fewer than 8 quarters of history in the fixture


def test_bank_revenue_growth_uses_total_operating_income():
    rows = tr.to_ratios("VCB", _data("ratios_VCB.json"), _data("fs_VCB_INCOME_STATEMENT.json"))
    q = {r["period"]: r for r in rows}["2026Q3"]
    assert q["rev_yoy"] == pytest.approx(0.3012, abs=1e-4)


# --- company / holders / actions / flows ------------------------------------


def test_company_profile_and_share_facts():
    c = _data("company_HPG.json")
    prof = tr.to_profile("HPG", c)
    assert prof["symbol"] == "HPG"
    assert "<" not in prof["overview"] and "&ocirc;" not in prof["overview"]
    assert prof["overview"].startswith("Công ty Cổ phần Tập")
    facts = tr.to_share_facts(c)
    assert facts == {"shares_out": 8442964520, "free_float": 0.6, "listed_at": date(2007, 11, 15)}


def test_shareholders_percent_type_and_change():
    rows = tr.to_shareholders(
        "HPG", _data("shareholder_HPG.json"), previous={"Trần Đình Long": (25.0, 0.0, date(2025, 12, 31))}
    )
    top = rows[0]
    assert top["name"] == "Trần Đình Long"
    assert top["pct"] == pytest.approx(25.796)  # fraction -> 0..100
    assert top["chg"] == pytest.approx(0.796)
    assert top["type"] == "insider"  # individual with a board position
    assert top["as_of"] == date(2026, 6, 30)
    vcb = {r["name"]: r for r in tr.to_shareholders("VCB", _data("shareholder_VCB.json"), previous={})}
    assert vcb["Ngân Hàng Nhà Nước Việt Nam"]["type"] == "state"
    assert vcb["Mizuho Bank Limited"]["type"] == "foreign"
    assert vcb["Mizuho Bank Limited"]["chg"] == 0


def test_corporate_actions_types_cash_and_dates():
    rows = tr.to_actions(_data("events.json")["content"])
    by = {(r["symbol"], r["ex_date"], r["type"]): r for r in rows}
    div = by[("HPG", date(2026, 5, 11), "cash_dividend")]
    assert div["cash"] == 500 and div["record_date"] == date(2026, 5, 12)
    assert div["detail"].startswith("Trả cổ tức bằng tiền mặt")
    stock = by[("HPG", date(2026, 5, 25), "stock_dividend")]
    assert float(stock["ratio"]) == pytest.approx(0.1)
    assert ("HPG", date(2026, 3, 17), "agm") in by
    types = {r["type"] for r in rows}
    assert types <= {"cash_dividend", "stock_dividend", "bonus", "rights", "issue", "agm", "listing"}
    # insider deals are not corporate actions; ISS without an ex-right date is not scheduled yet
    assert not any(r["symbol"] == "VCB" and r["type"] in ("bonus", "issue") for r in rows)
    keys = list(by)
    assert len(keys) == len(rows)


def test_flows_daily_foreign_net_in_dong():
    rows = tr.to_flows("HPG", _data("price_history_HPG.json")["content"])
    assert rows[0] == {
        "symbol": "HPG",
        "d": date(2026, 11, 6),
        "foreign_net_v": -1278523,
        "foreign_net_val": -27078256350,
        "prop_net_val": None,
    }
    assert len(rows) == 3


# --- client envelope ---------------------------------------------------------


def _client(handler: Any) -> VciClient:
    return VciClient(transport=httpx.MockTransport(handler), max_rps=1000, retry_wait=0)


def test_iq_envelope_is_unwrapped():
    def handler(req: httpx.Request) -> httpx.Response:
        assert req.url.host == "iq.vietcap.com.vn"
        assert req.url.path == "/api/iq-insight-service/v1/company/HPG/shareholder"
        return httpx.Response(200, json={"successful": True, "status": 200, "data": [{"ownerName": "X"}]})

    async def go() -> Any:
        async with _client(handler) as c:
            return await c.shareholders("HPG")

    import asyncio

    assert asyncio.run(go()) == [{"ownerName": "X"}]


def test_iq_unsuccessful_envelope_raises():
    def handler(req: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"successful": False, "status": 400, "exception": "Invalid datetime"})

    async def go() -> Any:
        async with _client(handler) as c:
            return await c.events("HPG", date(2016, 1, 1), date(2026, 11, 8))

    import asyncio

    with pytest.raises(VciError, match="Invalid datetime"):
        asyncio.run(go())


def test_events_are_paged_until_last():
    pages: list[str] = []

    def handler(req: httpx.Request) -> httpx.Response:
        page = int(req.url.params["page"])
        pages.append(req.url.params["fromDate"])
        content = [{"id": str(page)}]
        return httpx.Response(200, json={"successful": True, "data": {"content": content, "last": page == 1}})

    async def go() -> Any:
        async with _client(handler) as c:
            return await c.events("HPG", date(2016, 1, 1), date(2026, 11, 8))

    import asyncio

    assert [e["id"] for e in asyncio.run(go())] == ["0", "1"]
    assert pages == ["20160101", "20160101"]


# --- live quirks found on the first full run (08/11/2026) ------------------------------


def test_index_value_switches_from_dong_to_million_mid_series():
    # VNINDEX history: rows before ~2025 carry accumulatedValue in đồng (1.75e12), recent rows in
    # million đồng (18,799,442). Scaling both by 1e6 overflowed BIGINT on the first live run.
    dto = BarsDaily.model_validate(
        {
            "symbol": "VNINDEX",
            "t": ["1465948800", "1793923200"],
            "o": [600.0, 1730.0],
            "h": [610.0, 1741.0],
            "l": [598.0, 1720.0],
            "c": [605.0, 1725.36],
            "v": [103691960, 984184812],
            "accumulatedValue": [1755233810000.0, 18799442.969401],
        }
    )
    bars = tr.to_index_bars(dto, "VNINDEX")
    assert [b.value for b in bars] == [1_755_233_810_000, 18_799_442_969_401]


def test_stock_value_inconsistent_with_price_times_volume_is_dropped():
    # HPG 2022-09-15: c 15,961 x v 13,756,661 ≈ 2.2e11 đồng, but VCI says 2,827 (million) -> 2.8e9.
    dto = BarsDaily.model_validate(
        {
            "symbol": "HPG",
            "t": ["1663200000", "1793923200"],
            "o": [16000.0, 21150.0],
            "h": [16100.0, 21400.0],
            "l": [15900.0, 21050.0],
            "c": [15961.0, 21200.0],
            "v": [13756661, 22105200],
            "accumulatedValue": [2827.0, 468685.315],
        }
    )
    bars = tr.to_bars(dto)
    assert bars[0].value is None
    assert bars[1].value == 468_685_315_000


def test_price_history_pages_because_vci_caps_size_at_1000():
    asked: list[tuple[int, int]] = []

    def handler(req: httpx.Request) -> httpx.Response:
        page, size = int(req.url.params["page"]), int(req.url.params["size"])
        asked.append((page, size))
        size = min(size, 1000)  # what the live API does with size=2600
        start = page * size
        rows = [{"i": i} for i in range(start, min(start + size, 2600))]
        return httpx.Response(
            200, json={"successful": True, "data": {"content": rows, "last": start + size >= 2600}}
        )

    async def go() -> Any:
        async with _client(handler) as c:
            return await c.price_history("HPG", size=2600)

    import asyncio

    rows = asyncio.run(go())
    assert len(rows) == 2600 and rows[-1] == {"i": 2599}
    assert asked == [(0, 1000), (1, 1000), (2, 1000)]


def test_same_disclosure_twice_keeps_the_stored_change():
    # review R3: a weekly re-read of an unchanged disclosure must not reset chg to 0
    first = tr.to_shareholders(
        "HPG", _data("shareholder_HPG.json"), previous={"Trần Đình Long": (25.0, 0.0, None)}
    )
    top = first[0]
    again = tr.to_shareholders(
        "HPG", _data("shareholder_HPG.json"), previous={top["name"]: (top["pct"], top["chg"], top["as_of"])}
    )
    assert again[0]["chg"] == pytest.approx(0.796)


def test_bar_with_null_high_low_is_dropped_not_fatal():
    # live 08/11 (SCC): gap-chart sent h/l = null for one session; the whole symbol failed validation
    dto = BarsDaily.model_validate(
        {
            "symbol": "SCC",
            "t": ["1793836800", "1793923200"],
            "o": [10000.0, 10100.0],
            "h": [None, 10200.0],
            "l": [None, 10000.0],
            "c": [10050.0, 10150.0],
            "v": [1000, 2000],
            "accumulatedValue": [10.05, 20.3],
        }
    )
    bars = tr.to_bars(dto)
    assert [b.t for b in bars] == [date(2026, 11, 6)]
