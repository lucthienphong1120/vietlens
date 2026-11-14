"""Migration 0015 (mkt.factors.review_requested_at, mkt.factor_cycles, mkt.paper_book_daily):
documented, granted, and re-runnable."""

from __future__ import annotations

import re
from pathlib import Path

import pytest

SQL = Path(__file__).resolve().parents[4] / "db" / "migrations" / "0015_factor_cycle.sql"

CONTRACT = {
    "factor_cycles": [
        "d",
        "run_id",
        "status",
        "attempts",
        "stages",
        "regime_state",
        "exposure_pct",
        "ensemble",
        "choice",
        "book",
        "result",
        "feedback",
        "model_version",
        "factors_version",
        "method_version",
        "fingerprint",
        "notes",
        "started_at",
        "finished_at",
        "error",
    ],
    "paper_book_daily": [
        "backtest_id",
        "d",
        "use_regime",
        "nav",
        "ew_nav",
        "bench_nav",
        "cash",
        "gross",
        "n_names",
        "holdings",
        "orders",
        "targets",
        "computed_at",
    ],
}
JSONB_COLS = {
    "factor_cycles": ("stages", "ensemble", "choice", "book", "result", "feedback", "fingerprint"),
    "paper_book_daily": ("holdings", "orders", "targets"),
}


def _parts() -> tuple[str, str]:
    assert SQL.exists(), f"{SQL.name} is missing"
    up, down = SQL.read_text(encoding="utf-8").split("-- +goose Down")
    return up, down


def _no_comments(sql: str) -> str:
    return "\n".join(line for line in sql.splitlines() if not line.lstrip().startswith("--"))


def _flat(sql: str) -> str:
    return re.sub(r"\s+", " ", _no_comments(sql))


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


def _not_null(item: str) -> bool:
    return "NOT NULL" in item.upper()


@pytest.mark.parametrize("table", list(CONTRACT))
def test_each_table_has_exactly_the_contract_columns(table: str):
    assert list(_items(table)) == CONTRACT[table]


def test_every_column_of_migration_0015_is_documented_and_granted():
    sql = _no_comments(_parts()[0])
    documented = {
        (t.lower(), c.lower())
        for t, c in re.findall(r"COMMENT\s+ON\s+COLUMN\s+mkt\.(\w+)\.(\w+)\s+IS\s+'", sql, re.I)
    }
    wanted = {(t, c) for t, cols in CONTRACT.items() for c in cols} | {("factors", "review_requested_at")}
    assert wanted <= documented, sorted(wanted - documented)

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


def test_review_flag_is_a_nullable_date_added_idempotently():
    sql = _flat(_parts()[0])
    assert re.search(
        r"ALTER TABLE\s+mkt\.factors\s+ADD COLUMN IF NOT EXISTS\s+review_requested_at\s+DATE\b"
        r"(?!\s+NOT NULL)",
        sql,
        re.I,
    )


def test_factor_cycles_keys_checks_and_json_columns():
    t = _items("factor_cycles")
    assert re.search(r"\bDATE\b", t["d"], re.I) and re.search(r"\bPRIMARY KEY\b", t["d"], re.I)
    assert re.search(r"CHECK\s*\(.*'running'.*'ok'.*'failed'", t["status"], re.I)
    assert _not_null(t["status"]) and _not_null(t["attempts"])
    assert re.search(r"\bSMALLINT\b", t["attempts"], re.I)
    assert re.search(r"\bSMALLINT\b", t["method_version"], re.I)
    for col in JSONB_COLS["factor_cycles"]:
        assert re.search(r"\bJSONB\b", t[col], re.I), col
    assert re.search(r"\bTEXT\b", t["notes"], re.I) and re.search(r"\bTEXT\b", t["error"], re.I)
    assert not _not_null(t["error"])


def test_paper_book_daily_keys_references_and_not_nulls():
    t = _items("paper_book_daily")
    assert re.search(r"REFERENCES\s+mkt\.portfolio_backtests\s*\(\s*id\s*\)", t["backtest_id"], re.I)
    assert re.search(r"BOOLEAN", t["use_regime"], re.I)
    assert re.search(r"DOUBLE PRECISION", t["nav"], re.I) and _not_null(t["nav"])
    for col in JSONB_COLS["paper_book_daily"]:
        assert re.search(r"\bJSONB\b", t[col], re.I), col
    assert _not_null(t["computed_at"]) and re.search(r"DEFAULT\s+now\(\)", t["computed_at"], re.I)
    assert re.search(r"PRIMARY KEY\s*\(\s*backtest_id\s*,\s*d\s*\)", _flat(_parts()[0]), re.I)


def test_up_is_re_runnable():
    sql = _no_comments(_parts()[0])
    creates = re.findall(r"\bCREATE\s+(?:UNIQUE\s+)?(TABLE|INDEX)\b(\s+IF NOT EXISTS)?", sql, re.I)
    assert len([c for c in creates if c[0].upper() == "TABLE"]) == 2, "two tables expected"
    assert all(ine for _, ine in creates), "CREATE without IF NOT EXISTS is not re-runnable"
    assert not re.search(r"\bADD\s+COLUMN\b(?!\s+IF NOT EXISTS)", sql, re.I)
    assert not re.search(r"\bDROP\b", sql, re.I), "the Up part must not drop anything"


def test_down_drops_both_tables_and_the_column():
    down = _no_comments(_parts()[1])
    dropped: list[str] = []
    for stmt in re.findall(r"DROP\s+TABLE\s+IF\s+EXISTS\s+([^;]+);", down, re.I):
        dropped += re.findall(r"mkt\.(\w+)", stmt)
    assert sorted(dropped) == sorted(CONTRACT), dropped
    assert re.search(
        r"ALTER TABLE\s+mkt\.factors\s+DROP COLUMN IF EXISTS\s+review_requested_at", _flat(down), re.I
    )
    assert not re.search(
        r"\bDROP\s+TABLE\s+(?:IF EXISTS\s+)?mkt\.(?:factors|portfolio_backtests)\b", down, re.I
    )
