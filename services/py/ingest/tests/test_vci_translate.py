"""VCI raw payload -> canonical rows, against the recorded fixtures (ADR 0004 ACL)."""

from __future__ import annotations

import json
from datetime import date
from pathlib import Path
from typing import Any

import pytest

from horsemoon_common.enums import Exchange
from horsemoon_common.models import OhlcvBar
from horsemoon_ingest.providers.vci.dto import BarsDaily, SymbolRow
from horsemoon_ingest.providers.vci.translate import SOURCE, to_bars, to_symbols, valid_bar

FIX = Path(__file__).resolve().parents[4] / "packages" / "contracts" / "fixtures" / "vci"
BAR_NAMES = ["HPG", "FPT", "SSI", "HPG-2008"]


def _load(rel: str) -> Any:
    return json.loads((FIX / rel).read_text(encoding="utf-8"))


def _dto(name: str) -> BarsDaily:
    raw = _load(f"bars_daily/{name}.json")
    assert len(raw) == 1  # one symbol per call
    return BarsDaily.model_validate(raw[0])


def _dto_from(**cols: Any) -> BarsDaily:
    n = len(cols["t"])
    base: dict[str, Any] = {
        "symbol": "HPG",
        "o": [100.0] * n,
        "h": [110.0] * n,
        "l": [90.0] * n,
        "c": [105.0] * n,
        "v": [1000] * n,
        "accumulatedValue": [None] * n,
    }
    base.update(cols)
    return BarsDaily.model_validate(base)


def _as_dict(b: OhlcvBar) -> dict[str, Any]:
    t = b.t
    return {
        "symbol": b.symbol,
        "t": t.isoformat(),
        "o": b.o,
        "h": b.h,
        "l": b.l,
        "c": b.c,
        "v": b.v,
        "value": b.value,
        "adj_factor": b.adj_factor,
    }


@pytest.mark.parametrize("name", BAR_NAMES)
def test_bars_fixture_matches_expected(name: str):
    expected = _load(f"bars_daily/{name}.expected.json")
    bars = to_bars(_dto(name))
    assert SOURCE == expected["source"] == "vci"
    assert [_as_dict(b) for b in bars] == expected["bars"]
    assert all(type(b.o) is int and type(b.c) is int and type(b.v) is int for b in bars)


def test_epoch_is_ict_trading_date():
    # 1214265600 = 2008-06-24T00:00:00Z; the trading date is that calendar date, not shifted by a zone.
    bars = to_bars(_dto("HPG-2008"))
    assert bars[0].t == date(2008, 6, 24)
    assert bars[-1].t == date(2008, 6, 30)
    last = to_bars(_dto("HPG"))[-1]
    assert last.t == date(2026, 11, 6)
    assert last.c == 21200
    # Strictly increasing dates, no duplicates.
    dates = [b.t for b in to_bars(_dto("HPG"))]
    assert dates == sorted(set(dates))


def test_old_fractional_prices_round_to_int():
    raw = _dto("HPG-2008")
    assert any(x != int(x) for x in raw.o)  # the fixture really is fractional
    bars = to_bars(raw)
    assert [b.o for b in bars] == [657, 676, 696, 697, 733]
    assert [b.c for b in bars] == [657, 676, 696, 711, 733]
    assert all(b.adj_factor == 1.0 for b in bars)


def test_value_million_to_dong_and_null():
    old = to_bars(_dto("HPG-2008"))
    assert [b.value for b in old] == [None] * 5
    recent = to_bars(_dto("HPG"))[-1]
    assert recent.value == 468_685_315_000  # accumulatedValue 468685.315 million VND
    # Float noise must not leak: 622449.45 million -> exactly 622_449_450_000 dong.
    assert to_bars(_dto("FPT"))[-1].value == 622_449_450_000


def test_half_dong_rounds_up():
    dto = _dto_from(t=["1794009600"], o=[100.5], h=[101.5], l=[99.5], c=[100.5])
    (bar,) = to_bars(dto)
    assert (bar.o, bar.h, bar.l, bar.c) == (101, 102, 100, 101)


def test_invalid_bars_are_dropped():
    dto = _dto_from(
        t=["1794009600", "1794096000", "1794182400", "1794268800"],
        o=[100.0, 100.0, 100.0, 100.0],
        h=[110.0, 99.0, 110.0, 110.0],  # row 1: high below open/close
        l=[90.0, 90.0, 101.0, 90.0],  # row 2: low above open
        c=[105.0, 105.0, 105.0, 105.0],
        v=[1000, 1000, 1000, -5],  # row 3: negative volume
    )
    bars = to_bars(dto)
    assert [b.t for b in bars] == [date(2026, 11, 7)]


def test_valid_bar_rules():
    ok = OhlcvBar(symbol="HPG", t=date(2026, 11, 6), o=100, h=110, l=90, c=105, v=0)
    assert valid_bar(ok)
    assert not valid_bar(ok.model_copy(update={"h": 104}))  # high < close
    assert not valid_bar(ok.model_copy(update={"l": 101}))  # low > open
    assert not valid_bar(ok.model_copy(update={"v": -1}))


def test_empty_payload_gives_no_bars():
    assert to_bars(_dto_from(t=[], o=[], h=[], l=[], c=[], v=[], accumulatedValue=[])) == []


def test_symbols_drop_delisted_and_non_stock():
    rows = [SymbolRow.model_validate(r) for r in _load("symbols/getAll.sample.json")]
    assert {r.symbol for r in rows} >= {"XDC", "CVRE2614", "FUEVN50G"}  # junk is in the input
    out = to_symbols(rows)
    expected = _load("symbols/getAll.sample.expected.json")
    assert [s.symbol for s in out] == [e["symbol"] for e in expected]
    assert not {"XDC", "CVRE2614", "FUEVN50G"} & {s.symbol for s in out}
    for s, e in zip(out, expected, strict=True):
        assert (s.name, s.exchange.value, s.icb_l2) == (e["name"], e["exchange"], e["icb_l2"])
        assert s.status == "listed"


def test_hsx_maps_to_hose():
    rows = [SymbolRow.model_validate(r) for r in _load("symbols/getAll.sample.json")]
    out = {s.symbol: s for s in to_symbols(rows)}
    assert out["HPG"].exchange is Exchange.HOSE
    assert out["SHS"].exchange is Exchange.HNX
    assert out["ACV"].exchange is Exchange.UPCOM


def test_symbol_without_short_name_falls_back_to_symbol():
    # Live getAll rows can carry organShortName = null (seen 2026-11-08).
    row = SymbolRow.model_validate(
        {"symbol": "ABC", "type": "STOCK", "board": "HNX", "organShortName": None, "icbCode2": None}
    )
    assert [s.name for s in to_symbols([row])] == ["ABC"]


def test_bars_payload_without_accumulated_value():
    # An empty/unknown-symbol payload may omit accumulatedValue entirely.
    dto = BarsDaily.model_validate({"symbol": "ZZZZ", "t": [], "o": [], "h": [], "l": [], "c": [], "v": []})
    assert to_bars(dto) == []
