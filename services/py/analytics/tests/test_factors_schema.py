"""Migration 0013 (mkt.factors, factor_metrics, factor_ic_daily, symbols.delisted_at): documented, granted,
and re-runnable."""

from __future__ import annotations

import re
from pathlib import Path

import pytest

SQL = Path(__file__).resolve().parents[4] / "db" / "migrations" / "0013_factors.sql"

CONTRACT = {
    "factors": [
        "name",
        "expression",
        "source",
        "status",
        "created_at",
        "last_validated",
        "retired_at",
        "factors_version",
    ],
    "factor_metrics": [
        "factor",
        "horizon",
        "window_start",
        "window_end",
        "ic",
        "rank_ic",
        "icir",
        "rank_icir",
        "hit",
        "coverage",
        "turnover",
        "n_days",
        "direction",
        "accepted",
        "validated_at",
        "factors_version",
    ],
    "factor_ic_daily": ["factor", "horizon", "d", "ic", "rank_ic", "n"],
}


def _parts() -> tuple[str, str]:
    assert SQL.exists(), f"{SQL.name} is missing"
    up, down = SQL.read_text(encoding="utf-8").split("-- +goose Down")
    return up, down


def _no_comments(sql: str) -> str:
    return "\n".join(line for line in sql.splitlines() if not line.lstrip().startswith("--"))


def _create_body(sql: str, table: str) -> str:
    m = re.search(rf"CREATE TABLE IF NOT EXISTS\s+mkt\.{table}\s*\(", sql, re.I)
    assert m, f"CREATE TABLE IF NOT EXISTS mkt.{table} ( ... ) not found"
    depth, i = 1, m.end()
    while depth:
        depth += {"(": 1, ")": -1}.get(sql[i], 0)
        i += 1
    return sql[m.end() : i - 1]


def _split_top(body: str) -> list[str]:
    parts, depth, cur = [], 0, ""
    for ch in re.sub(r"--[^\n]*", "", body):
        depth += {"(": 1, ")": -1}.get(ch, 0)
        if ch == "," and depth == 0:
            parts.append(cur.strip())
            cur = ""
        else:
            cur += ch
    return [*parts, cur.strip()] if cur.strip() else parts


def _items(table: str) -> dict[str, str]:
    items = _split_top(_create_body(_no_comments(_parts()[0]), table))
    skip = {"PRIMARY", "CONSTRAINT", "CHECK", "UNIQUE", "FOREIGN"}
    flat = [" ".join(i.split()) for i in items]
    return {i.split()[0]: i for i in flat if i.split()[0].upper() not in skip}


@pytest.mark.parametrize("table", list(CONTRACT))
def test_each_table_has_exactly_the_contract_columns(table: str):
    assert list(_items(table)) == CONTRACT[table]


def test_every_column_of_0013_has_a_comment():
    sql = _no_comments(_parts()[0])
    documented = {
        (t.lower(), c.lower())
        for t, c in re.findall(r"COMMENT\s+ON\s+COLUMN\s+mkt\.(\w+)\.(\w+)\s+IS\s+'", sql, re.I)
    }
    wanted = {(t, c) for t, cols in CONTRACT.items() for c in cols} | {("symbols", "delisted_at")}
    assert wanted <= documented, sorted(wanted - documented)


def test_symbols_gets_a_nullable_delisted_date_column():
    sql = re.sub(r"\s+", " ", _no_comments(_parts()[0]))
    m = re.search(r"ALTER TABLE mkt\.symbols ADD COLUMN IF NOT EXISTS delisted_at (\w+)([^;]*);", sql, re.I)
    assert m, "ALTER TABLE mkt.symbols ADD COLUMN IF NOT EXISTS delisted_at DATE not found"
    assert m.group(1).upper() == "DATE" and "NOT NULL" not in m.group(2).upper()


def test_keys_checks_and_not_nulls():
    factors, metrics, daily = _items("factors"), _items("factor_metrics"), _items("factor_ic_daily")
    assert re.search(r"\bPRIMARY KEY\b", factors["name"], re.I)
    assert re.search(r"source TEXT NOT NULL CHECK\s*\(.*'seed'.*'llm'.*'manual'", factors["source"], re.I)
    assert re.search(r"CHECK\s*\(.*'candidate'.*'active'.*'retired'", factors["status"], re.I)
    assert re.search(r"DEFAULT\s+'candidate'", factors["status"], re.I)
    assert "NOT NULL" in factors["status"].upper()
    assert re.search(r"REFERENCES\s+mkt\.factors\s*\(\s*name\s*\)", metrics["factor"], re.I)
    for col in ("direction", "accepted", "validated_at", "factors_version"):
        assert "NOT NULL" in metrics[col].upper(), col
    assert "NOT NULL" in factors["factors_version"].upper() and "NOT NULL" in factors["expression"].upper()

    sql = re.sub(r"\s+", " ", _no_comments(_parts()[0]))
    assert re.search(
        r"mkt\.factor_metrics.*PRIMARY KEY\s*\(\s*factor\s*,\s*horizon\s*,\s*window_start\s*,"
        r"\s*window_end\s*\)",
        sql,
        re.I,
    )
    assert re.search(r"PRIMARY KEY\s*\(\s*factor\s*,\s*horizon\s*,\s*d\s*\)", sql, re.I)
    assert "factor" in daily and "d" in daily
    assert re.search(
        r"CREATE\s+INDEX\s+IF NOT EXISTS\s+\w+\s+ON\s+mkt\.factor_ic_daily\s*\(\s*factor\s*,\s*horizon\s*\)",
        sql,
        re.I,
    )


def test_grants_hm_analytics_write_and_hm_gateway_read_on_each_table():
    sql = _no_comments(_parts()[0])
    grants = {
        (table, role.lower(), frozenset(p.strip().upper() for p in privs.split(",")))
        for privs, table, role in re.findall(
            r"GRANT\s+([A-Za-z, ]+?)\s+ON\s+(?:TABLE\s+)?mkt\.(\w+)\s+TO\s+(\w+)", sql, re.I
        )
    }
    for table in CONTRACT:
        assert (table, "hm_analytics", frozenset({"SELECT", "INSERT", "UPDATE", "DELETE"})) in grants, table
        assert (table, "hm_gateway", frozenset({"SELECT"})) in grants, table
    assert not any(role == "hm_gateway" and privs != {"SELECT"} for _, role, privs in grants)


def test_up_uses_only_if_not_exists_forms():
    sql = _no_comments(_parts()[0])
    creates = re.findall(r"\bCREATE\s+(?:UNIQUE\s+)?(TABLE|INDEX)\b(\s+IF NOT EXISTS)?", sql, re.I)
    assert len(creates) >= 4, "three tables and the ic_daily index expected"
    assert all(ine for _, ine in creates), "CREATE without IF NOT EXISTS is not re-runnable"
    assert not re.search(r"\bADD\s+COLUMN\b(?!\s+IF NOT EXISTS)", sql, re.I)
    assert not re.search(r"\bDROP\b", sql, re.I), "the Up part must not drop anything"


def test_down_drops_the_tables_and_the_column():
    down = _parts()[1]
    for table in CONTRACT:
        assert re.search(rf"DROP TABLE IF EXISTS\s+(?:mkt\.\w+\s*,\s*)*mkt\.{table}\b", down, re.I), table
    assert re.search(r"DROP COLUMN IF EXISTS delisted_at", down, re.I)
