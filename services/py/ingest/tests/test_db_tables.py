"""Every SA table the ingest writes matches the migrations (CREATE + later ALTER ... ADD COLUMN)."""

from __future__ import annotations

import re
from datetime import date
from pathlib import Path

import pytest
from sqlalchemy.dialects import postgresql

from horsemoon_ingest import db

MIGRATIONS = Path(__file__).resolve().parents[4] / "db" / "migrations"


def _columns() -> dict[str, set[str]]:
    cols: dict[str, set[str]] = {}
    for f in sorted(MIGRATIONS.glob("*.sql")):
        text = re.sub(r"--[^\n]*", "", f.read_text(encoding="utf-8").split("+goose Down")[0])
        for m in re.finditer(r"CREATE\s+TABLE\s+mkt\.(\w+)\s*\((.*?)\n\)\s*;", text, re.I | re.S):
            names = cols.setdefault(m.group(1), set())
            for line in m.group(2).splitlines():
                first = line.strip().split(None, 1)[0].strip('",') if line.strip() else ""
                if first and first.upper() not in {"PRIMARY", "CHECK", "CONSTRAINT", "UNIQUE", "FOREIGN"}:
                    names.add(first)
        for m in re.finditer(r"ALTER\s+TABLE\s+mkt\.(\w+)(.*?);", text, re.I | re.S):
            for c in re.finditer(r"ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?(\w+)", m.group(2), re.I):
                cols.setdefault(m.group(1), set()).add(c.group(1))
    return cols


TABLES = [
    "symbols",
    "sectors",
    "indices",
    "trading_calendar",
    "ohlcv_daily",
    "ohlcv_1h",
    "flows_daily",
    "corporate_actions",
    "financial_statements",
    "ratios_quarterly",
    "company_profile",
    "shareholders",
    "news",
    "news_symbols",
    "macro_series",
    "macro_meta",
    "ingestion_runs",
]


@pytest.mark.parametrize("name", TABLES)
def test_tables_match_migrations_including_alters(name: str):
    table = db.TABLES[name]
    assert table.schema == "mkt" and table.name == name
    assert set(table.c.keys()) == _columns()[name]


def test_ratios_have_point_in_time_column():
    assert "published_at" in _columns()["ratios_quarterly"]


def test_upsert_rows_skips_columns_and_keys():
    rows = [{"symbol": "HPG", "name": "Hòa Phát", "exchange": "HOSE", "is_vn30": True}]
    stmt = db.build_upsert(db.symbols, rows, key=["symbol"], skip={"listed_at"})
    sql = " ".join(str(stmt.compile(dialect=postgresql.dialect())).split())
    update = sql.split("DO UPDATE SET", 1)[1]
    assert "ON CONFLICT (symbol) DO UPDATE SET" in sql
    assert "is_vn30 = excluded.is_vn30" in update and "name = excluded.name" in update
    assert "listed_at" not in update and "symbol = excluded" not in update
    # only the columns present in the rows are updated (no NULLing of other writers' columns)
    assert "free_float" not in update and "sector_code" not in update


def test_upsert_rows_chunks_large_batches(monkeypatch: pytest.MonkeyPatch):
    executed: list[int] = []

    class Conn:
        def execute(self, stmt):  # noqa: ANN001
            executed.append(len(stmt.compile().params) // 3)

    class Begin:
        def __enter__(self):
            return Conn()

        def __exit__(self, *a):
            return False

    class Engine:
        def begin(self):
            return Begin()

    rows = [{"series_code": "x", "d": date(2026, 1, 1), "value": i} for i in range(2500)]
    # same key twice in one chunk would fail ON CONFLICT; distinct dates
    for i, r in enumerate(rows):
        r["d"] = date.fromordinal(date(2020, 1, 1).toordinal() + i)
    n = db.upsert_rows(Engine(), db.TABLES["macro_series"], rows, key=["series_code", "d"], chunk=1000)
    assert n == 2500
    assert executed == [1000, 1000, 500]


def test_upsert_rows_dedupes_keys_within_a_batch():
    rows = [
        {"symbol": "HPG", "d": date(2026, 11, 6), "foreign_net_v": 1},
        {"symbol": "HPG", "d": date(2026, 11, 6), "foreign_net_v": 2},
    ]
    assert db.dedupe(rows, ["symbol", "d"]) == [{"symbol": "HPG", "d": date(2026, 11, 6), "foreign_net_v": 2}]


def test_upsert_rows_with_nothing_does_not_touch_the_engine():
    assert db.upsert_rows(None, db.TABLES["news"], [], key=["url"]) == 0
