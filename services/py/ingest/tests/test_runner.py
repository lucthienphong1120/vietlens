"""Generic job runner: run bookkeeping, per-item isolation, zero output = failure."""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from typing import Any

import pytest

from horsemoon_ingest import db, runner
from horsemoon_ingest.registry import JobContext

NOW = datetime(2026, 11, 8, 2, 0, tzinfo=UTC)


@pytest.fixture
def runs(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    finished: list[dict[str, Any]] = []
    monkeypatch.setattr(db, "start_run", lambda engine, job, source: 42)
    monkeypatch.setattr(db, "finish_run", lambda engine, run_id, **kw: finished.append({"id": run_id, **kw}))
    return finished


def _ctx(symbols: tuple[str, ...] = (), dry_run: bool = False) -> JobContext:
    return JobContext(job="demo", started_at=NOW, dry_run=dry_run, symbols=symbols)


def _run(ctx: JobContext, items: list[str], handle: Any) -> Any:
    return asyncio.run(runner.run_items(ctx, engine=object(), source="vci", items=items, handle=handle))


def test_rows_are_summed_and_run_is_ok(runs):
    async def handle(item: str) -> int:
        return {"A": 3, "B": 2}[item]

    result = _run(_ctx(), ["A", "B"], handle)
    assert result.rows == 5 and result.notes == []
    assert runs == [{"id": 42, "rows": 5, "error": None, "status": "ok"}]


def test_zero_rows_marks_run_failed(runs):
    async def handle(item: str) -> int:
        return 0

    result = _run(_ctx(), ["A", "B"], handle)
    assert result.rows == 0
    assert result.failed
    assert runs[0]["status"] == "failed"
    assert "0 rows" in runs[0]["error"]


def test_no_items_marks_run_failed(runs):
    async def handle(item: str) -> int:  # pragma: no cover - never called
        return 1

    result = _run(_ctx(), [], handle)
    assert result.failed
    assert runs[0]["status"] == "failed"
    assert "no input" in runs[0]["error"]


def test_one_item_error_does_not_stop_the_others(runs):
    seen: list[str] = []

    async def handle(item: str) -> int:
        seen.append(item)
        if item == "B":
            raise RuntimeError("boom")
        return 1

    result = _run(_ctx(), ["A", "B", "C"], handle)
    assert seen == ["A", "B", "C", "B"]  # B fails, then gets its retry pass
    assert result.rows == 2
    assert result.failed
    assert any("B: RuntimeError" in n and "boom" in n for n in result.notes)
    assert runs[0]["status"] == "failed"


def test_requested_symbol_without_rows_fails_the_run(runs):
    async def handle(item: str) -> int:
        return 0 if item == "ZZZ" else 4

    result = _run(_ctx(symbols=("ZZZ", "HPG")), ["ZZZ", "HPG"], handle)
    assert result.rows == 4
    assert result.failed
    assert result.notes == ["ZZZ: no rows"]
    assert runs[0] == {"id": 42, "rows": 4, "error": "ZZZ: no rows", "status": "failed"}


def test_universe_item_without_rows_is_partial_not_failed(runs):
    async def handle(item: str) -> int:
        return 0 if item == "NEW" else 4

    result = _run(_ctx(), ["NEW", "HPG"], handle)
    assert not result.failed
    assert runs[0]["status"] == "partial"
    assert "1 item(s) without rows: NEW" in runs[0]["error"]


def test_dry_run_never_touches_the_run_table(monkeypatch: pytest.MonkeyPatch):
    def boom(*a: Any, **k: Any) -> None:
        raise AssertionError("dry run wrote ingestion_runs")

    monkeypatch.setattr(db, "start_run", boom)
    monkeypatch.setattr(db, "finish_run", boom)

    async def handle(item: str) -> int:
        return 1

    result = _run(_ctx(dry_run=True), ["A"], handle)
    assert result.rows == 1


def test_mostly_empty_universe_run_fails(runs):
    # review S3: 1 of 10 items with rows is not a partial success
    async def handle(item: str) -> int:
        return 5 if item == "I0" else 0

    result = _run(_ctx(), [f"I{i}" for i in range(10)], handle)
    assert result.failed
    assert runs[0]["status"] == "failed"


def test_sparse_jobs_may_allow_empty_items(runs):
    # corporate actions in a ±window: most symbols have no event, that is normal
    async def handle(item: str) -> int:
        return 3 if item == "I0" else 0

    result = asyncio.run(
        runner.run_items(
            _ctx(),
            engine=object(),
            source="vci",
            items=[f"I{i}" for i in range(10)],
            handle=handle,
            allow_empty=True,
        )
    )
    assert not result.failed and runs[0]["status"] == "partial"


def test_every_item_of_one_kind_empty_fails(runs):
    # review S3: macro items "vcb:*" all empty while World Bank rows exist -> the VCB parser broke
    async def handle(item: str) -> int:
        return 0 if item.startswith("vcb:") else 30

    items = ["vcb:0", "wb:a", "wb:b", "wb:c", "wb:d", "wb:e"]
    result = _run(_ctx(), items, handle)
    assert result.failed
    assert any("vcb" in n for n in result.notes)


def test_failed_items_get_one_retry_pass(runs):
    calls: dict[str, int] = {}

    async def handle(item: str) -> int:
        calls[item] = calls.get(item, 0) + 1
        if item == "B" and calls[item] == 1:
            raise RuntimeError("502 Bad Gateway")  # a burst: fine on the second pass
        if item == "C":
            raise RuntimeError("still down")
        return 2

    result = _run(_ctx(), ["A", "B", "C"], handle)
    assert calls == {"A": 1, "B": 2, "C": 2}
    assert result.rows == 4 and result.failed
    assert result.notes == ["C: RuntimeError: still down"]
