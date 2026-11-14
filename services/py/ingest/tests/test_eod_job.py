"""eod_bars and symbols jobs with an injected fake client (no network), plus the --symbols CLI flag."""

from __future__ import annotations

import asyncio
import json
import os
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest

from horsemoon_ingest import __main__ as cli
from horsemoon_ingest.jobs.eod import eod_bars
from horsemoon_ingest.jobs.symbols import symbols as symbols_job
from horsemoon_ingest.providers.vci.dto import BarsDaily, SymbolRow
from horsemoon_ingest.registry import Job, JobContext, JobResult
from horsemoon_ingest.schedule import SYMBOLS

FIX = Path(__file__).resolve().parents[4] / "packages" / "contracts" / "fixtures" / "vci"
NOW = datetime(2026, 11, 8, 2, 0, tzinfo=UTC)


class FakeClient:
    """Serves the recorded fixtures; unknown symbols get VCI's empty answer."""

    def __init__(self) -> None:
        self.bar_calls: list[tuple[str, int]] = []

    async def bars_daily(self, symbol: str, to: int, count_back: int) -> BarsDaily:
        self.bar_calls.append((symbol, count_back))
        path = FIX / "bars_daily" / f"{symbol}.json"
        if not path.exists():
            empty: dict[str, Any] = {"symbol": symbol, "o": [], "h": [], "l": [], "c": [], "v": [], "t": []}
            return BarsDaily.model_validate(empty)
        return BarsDaily.model_validate(json.loads(path.read_text(encoding="utf-8"))[0])

    async def symbols(self) -> list[SymbolRow]:
        raw = json.loads((FIX / "symbols" / "getAll.sample.json").read_text(encoding="utf-8"))
        return [SymbolRow.model_validate(r) for r in raw]

    async def search_bar(self) -> list[dict]:
        raw = json.loads((FIX / "symbols" / "getAll.sample.json").read_text(encoding="utf-8"))
        return [{"code": r["symbol"], "icbLv2": {"code": "1700"}} for r in raw]

    async def icb_codes(self) -> list[dict]:
        return []

    async def group(self, name: str) -> list[str]:
        return [f"V{i:02d}X" for i in range(30)]


class ExplodingEngine:
    """Any database access fails the test: dry-run must stay off the DB."""

    def __getattr__(self, name: str) -> Any:
        raise AssertionError(f"dry-run touched the engine ({name})")


def _ctx(symbols: tuple[str, ...], dry_run: bool = True, now: datetime = NOW) -> JobContext:
    return JobContext(job="eod_bars", started_at=now, dry_run=dry_run, symbols=symbols)


def test_job_context_symbols_default_empty():
    assert JobContext(job="x", started_at=NOW).symbols == ()


def test_eod_dry_run_counts_fixture_bars():
    client = FakeClient()
    result = asyncio.run(eod_bars(_ctx(("HPG", "FPT", "SSI")), client=client, engine=ExplodingEngine()))
    assert isinstance(result, JobResult)
    assert result.rows == 60  # 3 fixtures x 20 valid bars
    assert client.bar_calls == [("HPG", 2600), ("FPT", 2600), ("SSI", 2600)]  # ~10 years, one call per symbol


def test_eod_unknown_symbol_is_skipped_not_fatal():
    # Rewritten for R4: a symbol without bars still does not stop the others (HPG is counted),
    # but it is no longer silent: it is reported in notes (the run is marked failed, see below).
    client = FakeClient()
    result = asyncio.run(eod_bars(_ctx(("ZZZ", "HPG")), client=client, engine=ExplodingEngine()))
    assert result.rows == 20
    assert result.notes == ["ZZZ: no rows"]
    assert [s for s, _ in client.bar_calls] == ["ZZZ", "HPG"]


def test_eod_without_symbols_in_dry_run_needs_the_universe_from_the_db():
    # The default universe (listed symbols + indices) is read from mkt.symbols, so a dry run
    # without --symbols cannot stay off the database.
    with pytest.raises(ValueError, match="--symbols"):
        asyncio.run(eod_bars(_ctx(()), client=FakeClient(), engine=ExplodingEngine()))


def test_eod_missing_symbol_marks_run_failed(monkeypatch: pytest.MonkeyPatch):
    from horsemoon_ingest import db

    finished: list[dict[str, Any]] = []
    monkeypatch.setattr(db, "start_run", lambda engine, job, source: 7)
    monkeypatch.setattr(db, "last_dates", lambda engine, table: {})
    monkeypatch.setattr(db, "upsert_bars", lambda engine, bars, source: len(bars))
    monkeypatch.setattr(db, "finish_run", lambda engine, run_id, **kw: finished.append({"id": run_id, **kw}))
    result = asyncio.run(eod_bars(_ctx(("ZZZ", "HPG"), dry_run=False), client=FakeClient(), engine=object()))
    assert result.rows == 20  # HPG still upserted
    assert finished == [{"id": 7, "rows": 20, "error": "ZZZ: no rows", "status": "failed"}]


def test_engine_requires_ingest_url(monkeypatch: pytest.MonkeyPatch):
    from horsemoon_ingest.jobs.eod import env_engine

    monkeypatch.delenv("INGEST_DATABASE_URL", raising=False)
    monkeypatch.setenv("DATABASE_URL", "postgresql://x@localhost/x")  # must not be used as a fallback
    with pytest.raises(RuntimeError, match="INGEST_DATABASE_URL"):
        env_engine()


def test_symbols_dry_run_counts_filtered_rows():
    ctx = JobContext(job="symbols", started_at=NOW, dry_run=True)
    result = asyncio.run(symbols_job(ctx, client=FakeClient(), engine=ExplodingEngine()))
    assert result.rows == 5  # 8 sample rows minus DELISTED, CW and ETF (search-bar/VN30 now enrich them)


def test_symbols_empty_marks_run_failed(monkeypatch: pytest.MonkeyPatch):
    from horsemoon_ingest import db

    class EmptyClient(FakeClient):
        async def symbols(self) -> list[SymbolRow]:
            return []

    finished: list[dict[str, Any]] = []
    monkeypatch.setattr(db, "start_run", lambda engine, job, source: 9)
    monkeypatch.setattr(db, "upsert_rows", lambda engine, table, rows, key, skip=(): len(rows))
    monkeypatch.setattr(db, "finish_run", lambda engine, run_id, **kw: finished.append({"id": run_id, **kw}))
    ctx = JobContext(job="symbols", started_at=NOW, dry_run=False)
    result = asyncio.run(symbols_job(ctx, client=EmptyClient(), engine=object()))
    assert result.failed
    assert finished[0]["id"] == 9 and finished[0]["rows"] == 0 and finished[0]["status"] == "failed"


def test_symbols_job_has_a_weekly_schedule():
    fields = SYMBOLS.cron.split()
    assert len(fields) == 5
    assert fields[2] == "*" and fields[3] == "*" and fields[4].isdigit()  # one day of the week


@pytest.mark.skipif(not os.environ.get("HM_TEST_DATABASE_URL"), reason="HM_TEST_DATABASE_URL not set")
def test_eod_writes_bars_and_a_run_row(monkeypatch: pytest.MonkeyPatch):
    import sqlalchemy as sa

    from horsemoon_ingest import db

    monkeypatch.setenv("DATABASE_URL", os.environ["HM_TEST_DATABASE_URL"])
    engine = db.engine_from_env()
    asyncio.run(eod_bars(_ctx(("HPG",), dry_run=False), client=FakeClient(), engine=engine))
    with engine.connect() as conn:
        last = conn.execute(
            sa.select(db.ohlcv_daily.c.c, db.ohlcv_daily.c.source).where(
                db.ohlcv_daily.c.symbol == "HPG", db.ohlcv_daily.c.d == datetime(2026, 11, 6).date()
            )
        ).one()
        runs = db.ingestion_runs
        run = conn.execute(sa.select(runs).order_by(runs.c.id.desc()).limit(1)).one()
    assert (last.c, last.source) == (21200, "vci")
    assert (run.job, run.source, run.status) == ("eod_bars", "vci", "ok")


def _capture(monkeypatch: pytest.MonkeyPatch) -> list[JobContext]:
    seen: list[JobContext] = []

    async def handler(ctx: JobContext) -> JobResult:
        seen.append(ctx)
        return JobResult(rows=0)

    job = Job("eod_bars", SYMBOLS, ("vci",), handler)
    monkeypatch.setattr(cli, "load_jobs", lambda: {"eod_bars": job})
    return seen


def test_cli_parses_symbols(monkeypatch: pytest.MonkeyPatch):
    seen = _capture(monkeypatch)
    assert cli.main(["run", "eod_bars", "--symbols", "HPG,FPT,SSI", "--dry-run"]) == 0
    (ctx,) = seen
    assert ctx.symbols == ("HPG", "FPT", "SSI")
    assert ctx.dry_run is True


def test_cli_without_symbols_leaves_context_empty(monkeypatch: pytest.MonkeyPatch):
    seen = _capture(monkeypatch)
    assert cli.main(["run", "eod_bars"]) == 0
    assert seen[0].symbols == ()


def test_cli_prints_notes_and_fails(monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]):
    async def handler(ctx: JobContext) -> JobResult:
        return JobResult(rows=20, notes=["ZZZ: no rows"], failed=True)

    monkeypatch.setattr(cli, "load_jobs", lambda: {"eod_bars": Job("eod_bars", SYMBOLS, ("vci",), handler)})
    assert cli.main(["run", "eod_bars", "--symbols", "ZZZ,HPG"]) == 1
    out = capsys.readouterr().out
    assert "ZZZ: no rows" in out and "20 rows" in out


def test_cli_partial_run_prints_notes_but_succeeds(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
):
    async def handler(ctx: JobContext) -> JobResult:
        return JobResult(rows=20, notes=["1 item(s) without rows: NEW"])

    monkeypatch.setattr(cli, "load_jobs", lambda: {"eod_bars": Job("eod_bars", SYMBOLS, ("vci",), handler)})
    assert cli.main(["run", "eod_bars"]) == 0
    assert "without rows" in capsys.readouterr().out


# --- P0: VCI re-adjusts the whole history on an ex-date; the incremental fetch must notice --------------

TODAY = datetime(2026, 11, 8).date()  # NOW is Sunday 09:00 ICT
EX_DAY = datetime(2026, 11, 6).date()  # the Friday the 20% stock dividend goes ex


def _sessions(n: int, last: Any) -> list[Any]:
    from datetime import timedelta

    out, d = [], last
    while len(out) < n:
        if d.weekday() < 5:
            out.append(d)
        d -= timedelta(days=1)
    return out[::-1]  # oldest -> newest


class SeriesClient(FakeClient):
    """Serves `series[symbol]` (date -> close, oldest first) like VCI: the last `count_back` sessions."""

    def __init__(self, series: dict[str, dict[Any, int]]) -> None:
        super().__init__()
        self.series = series

    async def bars_daily(self, symbol: str, to: int, count_back: int) -> BarsDaily:
        self.bar_calls.append((symbol, count_back))
        rows = list(self.series[symbol].items())[-count_back:]
        epoch = [str(int(datetime(d.year, d.month, d.day, tzinfo=UTC).timestamp())) for d, _ in rows]
        closes = [float(c) for _, c in rows]
        return BarsDaily.model_validate(
            {
                "symbol": symbol,
                "t": epoch,
                "o": closes,
                "h": closes,
                "l": closes,
                "c": closes,
                "v": [1_000_000] * len(rows),
                "accumulatedValue": [c for c in closes],
            }
        )


class MemoryDb:
    """In-memory stand-in for the three db calls the job makes; `store` is symbol -> date -> close."""

    def __init__(self, store: dict[str, dict[Any, int]], ex: dict[str, list[Any]]) -> None:
        self.store, self.ex = store, ex
        self.closes_calls: list[str] = []
        self.ex_calls: list[Any] = []

    def install(self, monkeypatch: pytest.MonkeyPatch) -> None:
        from horsemoon_ingest import db

        monkeypatch.setattr(db, "start_run", lambda engine, job, source: 1)
        monkeypatch.setattr(db, "finish_run", lambda engine, run_id, **kw: None)
        monkeypatch.setattr(
            db, "last_dates", lambda engine, table: {s: max(rows) for s, rows in self.store.items() if rows}
        )
        monkeypatch.setattr(db, "upsert_bars", self._upsert)
        monkeypatch.setattr(db, "closes_on", self._closes_on, raising=False)
        monkeypatch.setattr(db, "ex_symbols_between", self._ex_between, raising=False)

    def _upsert(self, engine: Any, bars: Any, source: str) -> int:
        for b in bars:
            self.store.setdefault(b.symbol, {})[b.t] = b.c
        return len(bars)

    def _closes_on(self, engine: Any, symbol: str, dates: Any) -> dict[Any, int]:
        self.closes_calls.append(symbol)
        return {d: self.store[symbol][d] for d in dates if d in self.store.get(symbol, {})}

    def _ex_between(self, engine: Any, start: Any, end: Any) -> dict[str, list[Any]]:
        self.ex_calls.append((start, end))
        found = {s: [d for d in ds if start < d <= end] for s, ds in self.ex.items()}
        return {s: ds for s, ds in found.items() if ds}


def _old_basis(n: int = 30) -> dict[Any, int]:
    """n sessions up to Thu 05/11 as stored before the ex-date: a gentle drift around 12,000."""
    days = _sessions(n, EX_DAY.replace(day=5))
    return {d: 12_000 + 10 * i for i, d in enumerate(days)}


def _max_jump(series: dict[Any, int]) -> float:
    xs = [series[d] for d in sorted(series)]
    return max(abs(b / a - 1) for a, b in zip(xs, xs[1:], strict=False))


def test_eod_dividend_refetch_leaves_no_unexplained_jump(monkeypatch: pytest.MonkeyPatch):
    # 20% stock dividend, ex 06/11. VCI now serves every earlier close divided by 1.2; the DB still holds
    # the old basis. Merging only the last few sessions would leave a ~16.7% step in the middle of history.
    old = _old_basis()
    vci = {d: round(c / 1.2) for d, c in old.items()}
    vci[EX_DAY] = vci[max(old)] + 5  # ex-day close continues from the adjusted level
    db_mem = MemoryDb({"HPG": dict(old)}, ex={})
    db_mem.install(monkeypatch)
    client = SeriesClient({"HPG": vci})
    assert _max_jump(db_mem.store["HPG"] | {EX_DAY: vci[EX_DAY]}) > 0.15  # the fixture is a real trap

    asyncio.run(eod_bars(_ctx(("HPG",), dry_run=False), client=client, engine=object()))

    merged = db_mem.store["HPG"]
    assert EX_DAY in merged
    assert _max_jump(merged) < 0.15, "history still mixes pre- and post-adjustment closes"
    assert client.bar_calls[-1] == ("HPG", 2600)  # the repair is a full-history fetch


def test_eod_matching_overlap_stays_incremental(monkeypatch: pytest.MonkeyPatch):
    from horsemoon_ingest.jobs.eod import count_back_for

    old = _old_basis()
    vci = {**old, EX_DAY: old[max(old)] + 10}  # same basis, one new session
    db_mem = MemoryDb({"HPG": dict(old)}, ex={})
    db_mem.install(monkeypatch)
    client = SeriesClient({"HPG": vci})

    asyncio.run(eod_bars(_ctx(("HPG",), dry_run=False), client=client, engine=object()))

    assert client.bar_calls == [("HPG", count_back_for(max(old), TODAY))]  # one small call, no refetch
    assert db_mem.closes_calls == ["HPG"]  # the overlap really was compared with the stored closes
    assert db_mem.store["HPG"][EX_DAY] == vci[EX_DAY]


def test_eod_small_rounding_difference_is_not_an_adjustment(monkeypatch: pytest.MonkeyPatch):
    old = _old_basis()
    vci = {d: c + 1 for d, c in old.items()}  # +1 dong on 12,000 is 0.008%, far inside ADJ_MISMATCH
    vci[EX_DAY] = 12_400
    db_mem = MemoryDb({"HPG": dict(old)}, ex={})
    db_mem.install(monkeypatch)
    client = SeriesClient({"HPG": vci})

    asyncio.run(eod_bars(_ctx(("HPG",), dry_run=False), client=client, engine=object()))

    assert len(client.bar_calls) == 1 and client.bar_calls[0][1] < 2600
    assert db_mem.closes_calls == ["HPG"]


def test_eod_ex_date_since_last_stored_refetches_full_history(monkeypatch: pytest.MonkeyPatch):
    # VCI has not re-adjusted yet (overlap matches), but the symbol went ex after its last bar: refetch.
    old, other = _old_basis(), _old_basis()
    vci = {**old, EX_DAY: old[max(old)] + 10}
    db_mem = MemoryDb({"HPG": dict(old), "FPT": dict(other)}, ex={"HPG": [EX_DAY]})
    db_mem.install(monkeypatch)
    client = SeriesClient({"HPG": vci, "FPT": dict(vci)})

    asyncio.run(eod_bars(_ctx(("HPG", "FPT"), dry_run=False), client=client, engine=object()))

    hpg = [n for s, n in client.bar_calls if s == "HPG"]
    fpt = [n for s, n in client.bar_calls if s == "FPT"]
    assert hpg[-1] == 2600  # full refetch for the ex-date symbol
    assert len(fpt) == 1 and fpt[0] < 2600  # the others stay incremental
    assert db_mem.ex_calls == [(max(old), TODAY)]  # one lookup per run: oldest stored bar .. today (ICT)


ICT_0200 = {  # run time (02:00 ICT, loading the previous session) -> its ICT date
    "tue": datetime(2026, 11, 9, 19, 0, tzinfo=UTC),  # Tue 10/11 02:00 ICT, loads Mon 09/11
    "wed": datetime(2026, 11, 10, 19, 0, tzinfo=UTC),  # Wed 11/11 02:00 ICT, loads Tue 10/11
}


@pytest.mark.parametrize(
    ("run", "ex_date", "full"),
    [
        ("wed", datetime(2026, 11, 10).date(), True),  # ex-date == the session this run just loaded
        ("tue", datetime(2026, 11, 9).date(), True),  # Monday ex-date, checked by Tuesday's run
        ("tue", datetime(2026, 11, 11).date(), False),  # ex-date still in the future
        ("tue", datetime(2026, 11, 5).date(), False),  # ex-date == last stored bar: already adjusted
        ("tue", datetime(2026, 11, 3).date(), False),  # ex-date before the last stored bar
    ],
)
def test_eod_ex_date_window_at_0200_ict(monkeypatch: pytest.MonkeyPatch, run, ex_date, full):
    old = _old_basis()  # last stored bar Thu 05/11
    vci = {**old, EX_DAY: old[max(old)] + 10}
    db_mem = MemoryDb({"HPG": dict(old)}, ex={"HPG": [ex_date]})
    db_mem.install(monkeypatch)
    client = SeriesClient({"HPG": vci})

    asyncio.run(eod_bars(_ctx(("HPG",), dry_run=False, now=ICT_0200[run]), client=client, engine=object()))

    assert (client.bar_calls[-1][1] == 2600) is full


def test_eod_index_is_never_refetched(monkeypatch: pytest.MonkeyPatch):
    old = _old_basis()
    vci = {d: round(c / 1.2) for d, c in old.items()}  # an index has no adjustments: whatever VCI says wins
    vci[EX_DAY] = vci[max(old)]
    db_mem = MemoryDb({"VNINDEX": {d: c * 100 for d, c in old.items()}}, ex={"VNINDEX": [EX_DAY]})
    db_mem.install(monkeypatch)
    client = SeriesClient({"VNINDEX": vci})

    asyncio.run(eod_bars(_ctx(("VNINDEX",), dry_run=False), client=client, engine=object()))

    assert len(client.bar_calls) == 1 and client.bar_calls[0][1] < 2600
    assert db_mem.closes_calls == []
