"""Postgres write layer: table declarations vs the migration, upsert SQL, optional live round trip."""

from __future__ import annotations

import os
import re
from datetime import date
from pathlib import Path

import pytest
from sqlalchemy.dialects import postgresql

from horsemoon_common.models import OhlcvBar
from horsemoon_ingest import db

REPO = Path(__file__).resolve().parents[4]
MIGRATION = REPO / "db" / "migrations" / "0001_init.sql"
LIVE_URL = os.environ.get("HM_TEST_DATABASE_URL")


def _bar(d: date, c: int = 21200) -> OhlcvBar:
    return OhlcvBar(symbol="HPG", t=d, o=21150, h=21400, l=21050, c=c, v=22_105_200, value=468_685_315_000)


def _migration_columns(table: str) -> set[str]:
    text = re.sub(r"--[^\n]*", "", MIGRATION.read_text(encoding="utf-8"))
    m = re.search(rf"CREATE\s+TABLE\s+mkt\.{table}\s*\((.*?)\n\)\s*;", text, re.I | re.S)
    assert m, f"mkt.{table} not found in {MIGRATION}"
    cols: set[str] = set()
    for line in m.group(1).splitlines():
        first = line.strip().split(None, 1)[0].strip('",') if line.strip() else ""
        if first and first.upper() not in {"PRIMARY", "CHECK", "CONSTRAINT", "UNIQUE", "FOREIGN"}:
            cols.add(first)
    return cols


@pytest.mark.parametrize(
    ("table", "name"),
    [(db.ohlcv_daily, "ohlcv_daily"), (db.ingestion_runs, "ingestion_runs")],  # symbols: test_db_tables.py
)
def test_tables_match_migration_columns(table, name: str):
    assert table.schema == "mkt"
    assert table.name == name
    assert set(table.c.keys()) == _migration_columns(name)


def test_upsert_bars_compiles_on_conflict_update():
    stmt = db.build_bars_upsert([_bar(date(2026, 11, 6)), _bar(date(2026, 11, 5), c=20950)], source="vci")
    compiled = stmt.compile(dialect=postgresql.dialect())
    sql = " ".join(str(compiled).split())
    assert sql.startswith("INSERT INTO mkt.ohlcv_daily")
    assert "ON CONFLICT (symbol, d) DO UPDATE SET" in sql
    update = sql.split("DO UPDATE SET", 1)[1]
    for col in ("o", "h", "l", "c", "v", "value", "adj_factor", "source"):
        assert re.search(rf"\b{col} = excluded\.{col}\b", update), col
    assert "symbol = excluded" not in update and " d = excluded" not in update  # key columns stay
    params = list(compiled.params.values())
    assert date(2026, 11, 6) in params and date(2026, 11, 5) in params
    assert "vci" in params
    assert 20950 in params


def test_upsert_symbols_compiles_on_conflict_update():
    from horsemoon_common.enums import Exchange
    from horsemoon_common.models import Symbol

    sym = Symbol(symbol="HPG", name="Hòa Phát", exchange=Exchange.HOSE, icb_l2="1700")
    stmt = db.build_symbols_upsert([sym])
    sql = " ".join(str(stmt.compile(dialect=postgresql.dialect())).split())
    assert sql.startswith("INSERT INTO mkt.symbols")
    assert "ON CONFLICT (symbol) DO UPDATE SET" in sql
    update = sql.split("DO UPDATE SET", 1)[1]
    assert "name = excluded.name" in update and "exchange = excluded.exchange" in update
    # is_vn30 comes from another source (snapshot/VN30 group), so a symbols refresh must not reset it.
    assert "is_vn30" not in update


def test_upsert_with_no_rows_does_not_touch_the_database():
    assert db.upsert_bars(None, [], source="vci") == 0
    assert db.upsert_symbols(None, []) == 0


@pytest.mark.parametrize("raw", ["postgres://u:p@h:5432/d", "postgresql://u:p@h:5432/d"])
def test_engine_from_env_uses_psycopg_driver(monkeypatch: pytest.MonkeyPatch, raw: str):
    monkeypatch.setenv("DATABASE_URL", raw)
    engine = db.engine_from_env()
    assert engine.url.drivername == "postgresql+psycopg"
    assert (engine.url.host, engine.url.port, engine.url.database) == ("h", 5432, "d")


@pytest.mark.skipif(not LIVE_URL, reason="HM_TEST_DATABASE_URL not set")
def test_upsert_roundtrip(monkeypatch: pytest.MonkeyPatch):
    import sqlalchemy as sa

    monkeypatch.setenv("DATABASE_URL", LIVE_URL or "")
    engine = db.engine_from_env()
    sym = "ZZTEST"
    d = date(2026, 11, 6)
    first = OhlcvBar(symbol=sym, t=d, o=1, h=3, l=1, c=2, v=10)
    second = first.model_copy(update={"c": 3, "value": 30})
    try:
        assert db.upsert_bars(engine, [first], source="vci") == 1
        assert db.upsert_bars(engine, [second], source="vci") == 1  # same key: update, not a duplicate
        with engine.connect() as conn:
            rows = conn.execute(sa.select(db.ohlcv_daily).where(db.ohlcv_daily.c.symbol == sym)).all()
        assert len(rows) == 1
        assert (rows[0].c, rows[0].value, rows[0].source, rows[0].adj_factor) == (3, 30, "vci", 1.0)

        run_id = db.start_run(engine, job="eod_bars", source="vci")
        db.finish_run(engine, run_id, rows=1)
        with engine.connect() as conn:
            run = conn.execute(sa.select(db.ingestion_runs).where(db.ingestion_runs.c.id == run_id)).one()
        assert (run.job, run.source, run.rows, run.status) == ("eod_bars", "vci", 1, "ok")
        assert run.finished_at is not None
    finally:
        with engine.begin() as conn:
            conn.execute(sa.delete(db.ohlcv_daily).where(db.ohlcv_daily.c.symbol == sym))
