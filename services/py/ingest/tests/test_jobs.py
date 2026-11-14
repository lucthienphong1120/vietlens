"""Universe jobs against a fake VCI client serving the trimmed live fixtures; DB writes are recorded."""

from __future__ import annotations

import asyncio
import json
from collections import defaultdict
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any

import pytest

from horsemoon_ingest import db
from horsemoon_ingest.jobs import actions, company, eod, financials, flows
from horsemoon_ingest.jobs import symbols as symbols_mod
from horsemoon_ingest.providers.vci.dto import BarsDaily, SymbolRow
from horsemoon_ingest.registry import JobContext

FIX = Path(__file__).parent / "fixtures" / "vci"
NOW = datetime(2026, 11, 8, 19, 0, tzinfo=UTC)  # Monday 02:00 ICT


def _data(name: str) -> Any:
    return json.loads((FIX / name).read_text(encoding="utf-8"))["data"]


class FakeVci:
    def __init__(self) -> None:
        self.calls: list[tuple[str, Any]] = []

    async def symbols(self) -> list[SymbolRow]:
        return [
            SymbolRow(symbol="HPG", type="STOCK", board="HSX", organShortName="Hòa Phát"),
            SymbolRow(symbol="VCB", type="STOCK", board="HSX", organShortName="Vietcombank"),
            SymbolRow(symbol="E1VFVN30", type="ETF", board="HSX"),
        ]

    async def search_bar(self) -> list[dict]:
        return _data("search_bar.json")

    async def icb_codes(self) -> list[dict]:
        return _data("icb_codes.json")

    async def group(self, name: str) -> list[str]:
        self.calls.append(("group", name))
        return ["HPG", *(f"Z{i:02d}X" for i in range(29))]  # VN30 has 30 members

    async def bars_daily(self, symbol: str, *, to: int, count_back: int) -> BarsDaily:
        self.calls.append(("bars", (symbol, count_back)))
        return BarsDaily.model_validate(
            {
                "symbol": symbol,
                "t": ["1793923200"],
                "o": [21150.0],
                "h": [21400.0],
                "l": [21050.0],
                "c": [21200.0],
                "v": [22105200],
                "accumulatedValue": [468685.315],
            }
        )

    async def price_history(self, symbol: str, *, size: int) -> list[dict]:
        self.calls.append(("price_history", (symbol, size)))
        return _data("price_history_HPG.json")["content"] if symbol == "HPG" else []

    async def statement(self, symbol: str, section: str) -> dict:
        return _data(f"fs_{symbol}_{section}.json")

    async def ratios(self, symbol: str) -> list[dict]:
        return _data(f"ratios_{symbol}.json")

    async def company(self, symbol: str) -> dict:
        return _data("company_HPG.json")

    async def shareholders(self, symbol: str) -> list[dict]:
        return _data(f"shareholder_{symbol}.json")

    async def events(self, symbol: str, start: date, end: date) -> list[dict]:
        self.calls.append(("events", (symbol, start, end)))
        return [e for e in _data("events.json")["content"] if e["ticker"] == symbol]


@pytest.fixture
def written(monkeypatch: pytest.MonkeyPatch) -> dict[str, list[dict]]:
    out: dict[str, list[dict]] = defaultdict(list)

    def upsert_rows(
        engine: Any, table: Any, rows: list[dict], key: list[str], skip: Any = (), chunk: int = 1000
    ):
        out[table.name].extend(rows)
        return len(rows)

    monkeypatch.setattr(db, "upsert_rows", upsert_rows)
    monkeypatch.setattr(db, "start_run", lambda engine, job, source: 1)
    monkeypatch.setattr(db, "finish_run", lambda engine, run_id, **kw: out["_runs"].append(kw))
    monkeypatch.setattr(db, "listed_symbols", lambda engine: ["HPG", "VCB"])
    monkeypatch.setattr(db, "set_listing", lambda engine, **kw: (0, 0), raising=False)
    monkeypatch.setattr(db, "last_dates", lambda engine, table: {"HPG": date(2026, 11, 6)})
    monkeypatch.setattr(db, "latest_periods", lambda engine: {"VCB": "2026Q3"})
    monkeypatch.setattr(db, "holder_pcts", lambda engine, symbol: {})  # name -> (pct, chg, as_of)
    monkeypatch.setattr(db, "symbols_with_actions", lambda engine: {"VCB"})
    monkeypatch.setattr(db, "ex_symbols_between", lambda engine, start, end: {})
    monkeypatch.setattr(db, "closes_on", lambda engine, symbol, dates: {})

    def update_symbol_facts(engine: Any, rows: list[dict]) -> int:
        out["symbol_facts"].extend(rows)
        return len(rows)

    def replace_shareholders(engine: Any, symbol: str, rows: list[dict]) -> int:
        out["shareholders"].extend(rows)
        return len(rows)

    monkeypatch.setattr(db, "update_symbol_facts", update_symbol_facts)
    monkeypatch.setattr(db, "replace_shareholders", replace_shareholders)
    return out


def _ctx(job: str, symbols: tuple[str, ...] = (), full: bool = False) -> JobContext:
    return JobContext(job=job, started_at=NOW, symbols=symbols, full=full)


def _run(coro: Any) -> Any:
    return asyncio.run(coro)


def test_symbols_job_writes_sectors_then_symbols_with_vn30(written):
    client = FakeVci()
    res = _run(symbols_mod.symbols(_ctx("symbols"), client=client, engine=object()))
    assert not res.failed
    syms = {r["symbol"]: r for r in written["symbols"]}
    assert set(syms) == {"HPG", "VCB"}
    assert syms["HPG"]["is_vn30"] and not syms["VCB"]["is_vn30"]
    assert syms["VCB"]["icb_l1"] == "8000" and syms["VCB"]["sector_code"] == "8300"
    assert {r["code"] for r in written["sectors"]} >= {"1000", "1700", "8300"}
    assert ("group", "VN30") in client.calls


def test_count_back_from_last_stored_date():
    assert eod.count_back_for(None, date(2026, 11, 9)) == eod.COUNT_BACK
    assert eod.count_back_for(date(2026, 11, 6), date(2026, 11, 9)) == 5  # 1 new weekday + 3 lookback + 1
    assert eod.count_back_for(date(2000, 1, 1), date(2026, 11, 9)) == eod.COUNT_BACK


def test_eod_default_universe_is_listed_symbols_plus_indices(written):
    client = FakeVci()
    res = _run(eod.eod_bars(_ctx("eod_bars"), client=client, engine=object()))
    asked = dict(p for k, p in client.calls if k == "bars")
    assert set(asked) == {"HPG", "VCB", "VNINDEX", "VN30", "HNXIndex", "HNX30", "HNXUpcomIndex"}
    assert asked["HPG"] < 10 and asked["VCB"] == eod.COUNT_BACK  # incremental vs first load
    stored = {r["symbol"]: r for r in written["ohlcv_daily"]}
    assert stored["UPCOMINDEX"]["c"] == 2120000  # index points ×100
    assert stored["HPG"]["c"] == 21200 and stored["HPG"]["source"] == "vci"
    assert res.rows == 7


def test_eod_full_flag_refetches_ten_years(written):
    client = FakeVci()
    _run(eod.eod_bars(_ctx("eod_bars", symbols=("HPG",), full=True), client=client, engine=object()))
    assert dict(p for k, p in client.calls if k == "bars") == {"HPG": eod.COUNT_BACK}


def test_flows_job_incremental_sizes_and_rows(written):
    client = FakeVci()
    res = _run(flows.flows_daily(_ctx("flows_daily"), client=client, engine=object()))
    sizes = dict(p for k, p in client.calls if k == "price_history")
    assert sizes["HPG"] < 10 and sizes["VCB"] == flows.FULL_SIZE
    assert len(written["flows_daily"]) == 3
    assert not res.failed  # VCB had no rows -> partial, universe run
    assert written["_runs"][0]["status"] == "partial"


def test_expected_period_lags_quarter_end_by_twenty_days():
    assert financials.expected_period(date(2026, 11, 8)) == "2026Q3"
    assert financials.expected_period(date(2026, 10, 15)) == "2026Q2"
    assert financials.expected_period(date(2026, 1, 25)) == "2025Q4"


def test_financials_skip_symbols_already_at_expected_quarter(written):
    res = _run(financials.financials(_ctx("financials"), client=FakeVci(), engine=object()))
    assert {r["symbol"] for r in written["financial_statements"]} == {"HPG"}  # VCB already has 2026Q3
    assert {r["symbol"] for r in written["ratios_quarterly"]} == {"HPG"}
    assert res.rows > 0


def test_financials_explicit_symbols_are_always_fetched(written):
    _run(financials.financials(_ctx("financials", symbols=("VCB",)), client=FakeVci(), engine=object()))
    assert {r["symbol"] for r in written["ratios_quarterly"]} == {"VCB"}
    periods = {r["period"] for r in written["ratios_quarterly"]}
    assert len(periods) >= 5


def test_company_job_profile_facts_and_holders(written):
    _run(company.company(_ctx("company", symbols=("HPG",)), client=FakeVci(), engine=object()))
    assert written["company_profile"][0]["symbol"] == "HPG"
    assert written["symbol_facts"] == [
        {"symbol": "HPG", "shares_out": 8442964520, "free_float": 0.6, "listed_at": date(2007, 11, 15)}
    ]
    assert written["shareholders"][0]["name"] == "Trần Đình Long"


def test_corporate_actions_window_and_rows(written):
    client = FakeVci()
    _run(
        actions.corporate_actions(_ctx("corporate_actions", symbols=("HPG",)), client=client, engine=object())
    )
    (sym, start, end) = next(p for k, p in client.calls if k == "events")
    assert sym == "HPG" and start < date(2026, 11, 9) < end
    types = {r["type"] for r in written["corporate_actions"]}
    assert {"cash_dividend", "stock_dividend", "agm"} <= types


def test_daily_corporate_actions_tolerate_symbols_without_events(written, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(db, "listed_symbols", lambda engine: ["HPG", *(f"Z{i:02d}X" for i in range(20))])
    res = _run(actions.corporate_actions(_ctx("corporate_actions"), client=FakeVci(), engine=object()))
    assert not res.failed and written["_runs"][0]["status"] == "partial"


def test_corporate_actions_backfill_history_for_symbols_without_any(written):
    client = FakeVci()
    _run(actions.corporate_actions(_ctx("corporate_actions"), client=client, engine=object()))
    starts = {p[0]: p[1] for k, p in client.calls if k == "events"}
    assert starts["HPG"] == actions.HISTORY_START  # nothing stored yet -> full history
    assert starts["VCB"] > date(2026, 9, 1)  # already has actions -> window around today


@pytest.fixture
def listing(written, monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    """Records db.set_listing calls; `written["symbols"]` shows whether the upsert happened."""
    calls: list[dict[str, Any]] = []

    def set_listing(engine: Any, *, retire: Any, present: Any, on: date) -> tuple[int, int]:
        calls.append({"retire": set(retire), "present": set(present), "on": on})
        return len(calls[-1]["retire"]), 0

    monkeypatch.setattr(db, "set_listing", set_listing, raising=False)
    return calls


def test_symbols_job_retires_a_stored_name_vci_no_longer_lists(listing, written, monkeypatch, caplog):
    caplog.set_level("INFO", logger="hm_ingest")
    monkeypatch.setattr(db, "listed_symbols", lambda engine: ["FLC", "HPG", "VCB"])
    monkeypatch.setattr(symbols_mod, "MAX_RETIRE", 0.5, raising=False)  # 1 of 3 is below the guard here
    res = _run(symbols_mod.symbols(_ctx("symbols"), client=FakeVci(), engine=object()))
    assert not res.failed
    assert len(listing) == 1
    assert listing[0]["retire"] == {"FLC"}
    assert listing[0]["on"] == date(2026, 11, 9)  # NOW is 2026-11-08 19:00 UTC = Monday 02:00 in Ho Chi Minh
    assert {r["symbol"] for r in written["symbols"]} == {"HPG", "VCB"}  # the upsert still happens
    assert any("FLC" in rec.getMessage() and "retired" in rec.getMessage() for rec in caplog.records)


def test_symbols_job_with_nothing_missing_retires_nobody(listing, written):
    res = _run(symbols_mod.symbols(_ctx("symbols"), client=FakeVci(), engine=object()))
    assert not res.failed
    assert len(listing) == 1 and listing[0]["retire"] == set()


def test_a_reappearing_name_is_passed_as_present(listing, written):
    # a name stored as delisted that VCI lists again: set_listing relists it (status delisted -> listed)
    _run(symbols_mod.symbols(_ctx("symbols"), client=FakeVci(), engine=object()))
    assert listing[0]["present"] == {"HPG", "VCB"}  # every name VCI returned; ETFs are not stocks


def test_symbols_job_fails_instead_of_retiring_more_than_five_percent(listing, written, monkeypatch):
    assert symbols_mod.MAX_RETIRE == 0.05
    monkeypatch.setattr(db, "listed_symbols", lambda engine: ["FLC", "HPG", "VCB"])  # 1 of 3 = 33%
    res = _run(symbols_mod.symbols(_ctx("symbols"), client=FakeVci(), engine=object()))
    assert res.failed
    assert listing == []  # nothing retired
    assert written["symbols"] == []  # and the check runs before any write
    assert written["sectors"] == []


def test_the_retirement_guard_allows_exactly_the_limit(listing, written, monkeypatch):
    monkeypatch.setattr(db, "listed_symbols", lambda engine: ["FLC", "HPG", "ROS", "VCB"])
    monkeypatch.setattr(symbols_mod, "MAX_RETIRE", 0.5, raising=False)  # 2 of 4 is not "more than"
    res = _run(symbols_mod.symbols(_ctx("symbols"), client=FakeVci(), engine=object()))
    assert not res.failed and listing[0]["retire"] == {"FLC", "ROS"}


def test_a_symbols_run_never_retires(listing, written, monkeypatch):
    monkeypatch.setattr(db, "listed_symbols", lambda engine: ["FLC", "HPG", "VCB"])
    monkeypatch.setattr(symbols_mod, "MAX_RETIRE", 0.5, raising=False)
    res = _run(symbols_mod.symbols(_ctx("symbols", symbols=("HPG",)), client=FakeVci(), engine=object()))
    assert not res.failed
    assert listing == []  # a partial run says nothing about names it did not ask for
    assert {r["symbol"] for r in written["symbols"]} == {"HPG"}


def test_a_dry_run_never_retires_or_writes(listing, written, monkeypatch):
    monkeypatch.setattr(db, "listed_symbols", lambda engine: ["FLC", "HPG", "VCB"])
    monkeypatch.setattr(symbols_mod, "MAX_RETIRE", 0.5, raising=False)
    ctx = JobContext(job="symbols", started_at=NOW, dry_run=True)
    res = _run(symbols_mod.symbols(ctx, client=FakeVci(), engine=object()))
    assert not res.failed
    assert listing == [] and written["symbols"] == []


def test_set_listing_has_the_planned_keyword_only_signature():
    import inspect

    params = inspect.signature(db.set_listing).parameters
    assert [p for p, v in params.items() if v.kind is inspect.Parameter.KEYWORD_ONLY] == [
        "retire",
        "present",
        "on",
    ]


def test_set_listing_runs_two_updates_in_one_transaction_and_never_deletes():
    seen: list[str] = []
    opened: list[str] = []

    class Result:
        def __init__(self, n: int) -> None:
            self.rowcount = n

    class Conn:
        def __enter__(self):
            return self

        def __exit__(self, *exc: Any) -> bool:
            return False

        def execute(self, stmt: Any, params: Any = None) -> Result:
            seen.append(" ".join(str(stmt).lower().split()))
            return Result(len(seen))

        def commit(self) -> None:
            pass

    class Engine:
        def begin(self) -> Conn:
            opened.append("begin")
            return Conn()

        def connect(self) -> Conn:
            opened.append("connect")
            return Conn()

    out = db.set_listing(Engine(), retire=["FLC"], present=["HPG"], on=date(2026, 11, 9))
    assert out == (1, 2)  # (retired, relisted) as counted by the two UPDATEs
    assert len(seen) == 2 and len(opened) == 1
    assert all(s.startswith("update") and "symbols" in s and "delisted_at" in s for s in seen)
    assert not any("delete" in s for s in seen)


@pytest.mark.parametrize("broken", ["search_bar", "group"])
def test_symbols_job_fails_instead_of_wiping_icb_or_vn30(written, broken: str):
    # review S2/R4: an empty enrichment response must not overwrite every symbol's ICB / VN30 flag
    client = FakeVci()

    async def empty(*a: Any, **k: Any) -> list:
        return []

    setattr(client, broken, empty)
    res = _run(symbols_mod.symbols(_ctx("symbols"), client=client, engine=object()))
    assert res.failed
    assert written["symbols"] == []
