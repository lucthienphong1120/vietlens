"""Static checks on db/migrations/0001_init.sql (ADR 0002: schemas mkt/app, one role per service)."""

from __future__ import annotations

import re
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[4]
MIGRATION = REPO / "db" / "migrations" / "0001_init.sql"

SOURCE_TABLES = [
    "symbols",
    "ohlcv_daily",
    "flows_daily",
    "corporate_actions",
    "financial_statements",
    "ratios_quarterly",
    "news",
    "news_symbols",
    "macro_series",
    "ingestion_runs",
    "provider_health",
    "data_quality_issues",
]


@pytest.fixture(scope="module")
def sql() -> str:
    assert MIGRATION.is_file(), f"{MIGRATION} missing (git mv services/gateway/migrations db/migrations)"
    text = MIGRATION.read_text(encoding="utf-8")
    return re.sub(r"--[^\n]*", "", text)  # drop comments so words in prose do not count


def _statements(sql: str) -> list[str]:
    return [s.strip() for s in sql.split(";") if s.strip()]


def test_every_table_is_schema_qualified(sql: str):
    assert re.search(r"CREATE\s+SCHEMA\s+(IF\s+NOT\s+EXISTS\s+)?mkt\b", sql, re.I)
    assert re.search(r"CREATE\s+SCHEMA\s+(IF\s+NOT\s+EXISTS\s+)?app\b", sql, re.I)

    tables = re.findall(r"CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(\S+)", sql, re.I)
    assert len(tables) >= 20, tables
    unqualified = [t for t in tables if not re.match(r"(mkt|app)\.", t)]
    assert unqualified == []

    # Hypertable / policy / alter / index statements must point at qualified names too.
    for fn in ("create_hypertable", "add_compression_policy", "add_retention_policy"):
        calls = re.findall(rf"{fn}\(\s*'([^']+)'", sql)
        assert calls, fn
        assert all(c.startswith("mkt.") for c in calls), (fn, calls)
    alters = re.findall(r"ALTER\s+TABLE\s+(\S+)", sql, re.I)
    assert all(re.match(r"(mkt|app)\.", a) for a in alters), alters
    index_targets = re.findall(r"CREATE\s+(?:UNIQUE\s+)?INDEX\s+\S+\s+ON\s+(\S+)", sql, re.I)
    assert index_targets
    assert all(re.match(r"(mkt|app)\.", t) for t in index_targets), index_targets


def test_outbox_and_subscriptions_live_in_app(sql: str):
    tables = {t.lower() for t in re.findall(r"CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(\S+)", sql, re.I)}
    assert "app.outbox" in tables
    assert "mkt.outbox" not in tables
    assert "app.subscriptions" in tables

    m = re.search(r"CREATE\s+TABLE\s+app\.subscriptions\s*\((.*?)\n\)\s*;", sql, re.I | re.S)
    assert m, "app.subscriptions definition not found"
    body = m.group(1)
    for col in ("id", "owner_id", "plan_code", "status", "period_end"):
        assert re.search(rf"^\s*{col}\s", body, re.M), col
    assert re.search(r"owner_id\s+BIGINT\s+NOT\s+NULL", body, re.I)
    assert re.search(r"period_end\s+TIMESTAMPTZ", body, re.I)
    plan_check = re.search(r"plan_code[^,]*?IN\s*\(([^)]*)\)", body, re.I | re.S)
    assert plan_check, "plan_code CHECK missing"
    assert set(re.findall(r"'(\w+)'", plan_check.group(1))) == {"free", "pro", "max", "team"}
    status_check = re.search(r"status[^,]*?IN\s*\(([^)]*)\)", body, re.I | re.S)
    assert status_check, "status CHECK missing"
    assert set(re.findall(r"'(\w+)'", status_check.group(1))) == {"active", "past_due", "canceled"}
    assert re.search(r"CREATE\s+INDEX\s+\S+\s+ON\s+app\.subscriptions\s*\(\s*owner_id\s*\)", sql, re.I)


def test_roles_and_grants_declared(sql: str):
    for role in ("hm_gateway", "hm_ingest"):
        create = [s for s in _statements(sql) if re.search(rf"CREATE\s+ROLE\s+{role}\b", s, re.I)]
        assert create, f"CREATE ROLE {role} missing"
        assert re.search(r"NOLOGIN", create[0], re.I), f"{role} must be NOLOGIN (password is set by the seed)"
    assert re.search(r"pg_roles|IF\s+NOT\s+EXISTS|EXCEPTION", sql, re.I), "role creation must be re-runnable"

    # The DO blocks are wrapped for goose.
    assert "+goose StatementBegin" in MIGRATION.read_text(encoding="utf-8")

    grants = [s for s in _statements(sql) if re.match(r"GRANT\b", s, re.I)]
    gw = [g for g in grants if re.search(r"\bTO\s+hm_gateway\b", g, re.I)]
    ing = [g for g in grants if re.search(r"\bTO\s+hm_ingest\b", g, re.I)]

    # Gateway: read-only on mkt.
    assert any(re.search(r"USAGE\s+ON\s+SCHEMA\s+mkt", g, re.I) for g in gw)
    assert any(re.search(r"SELECT\s+ON\s+ALL\s+TABLES\s+IN\s+SCHEMA\s+mkt", g, re.I) for g in gw)
    assert not any(re.search(r"INSERT|UPDATE|DELETE|\bALL\s+PRIVILEGES", g, re.I) for g in gw)
    defaults = [s for s in _statements(sql) if re.match(r"ALTER\s+DEFAULT\s+PRIVILEGES", s, re.I)]
    assert any("hm_gateway" in d and "SELECT" in d.upper() for d in defaults)

    # Ingest: write on source tables, usage on sequences.
    assert any(re.search(r"USAGE\s+ON\s+SCHEMA\s+mkt", g, re.I) for g in ing)
    write_grants = " ".join(g for g in ing if re.search(r"INSERT", g, re.I) and re.search(r"UPDATE", g, re.I))
    for t in SOURCE_TABLES:
        assert re.search(rf"\bmkt\.{t}\b", write_grants), f"hm_ingest has no write grant on mkt.{t}"
    assert any(re.search(r"USAGE\s+ON\s+(ALL\s+)?SEQUENCES", g, re.I) for g in ing)


MIGRATION_0005 = REPO / "db" / "migrations" / "0005_ingest.sql"


def test_0005_is_additive_and_rerunnable():
    text = re.sub(r"--[^\n]*", "", MIGRATION_0005.read_text(encoding="utf-8").split("+goose Down")[0])
    assert not re.search(r"\b(DROP\s+TABLE|TRUNCATE|DELETE\s+FROM)\b", text, re.I)
    pit = r"ALTER\s+TABLE\s+mkt\.ratios_quarterly\s+ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+published_at\s+DATE"
    assert re.search(pit, text, re.I)
    # annual macro series (World Bank) need 'annual' in the freq CHECK
    assert re.search(r"macro_meta.*CHECK\s*\(\s*freq\s+IN\s*\([^)]*'annual'", text, re.I | re.S)
    assert "+goose Up" in MIGRATION_0005.read_text(encoding="utf-8")
