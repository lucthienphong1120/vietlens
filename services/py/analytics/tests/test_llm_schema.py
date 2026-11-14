"""Migration 0017 (mkt.llm_calls): documented, granted, indexed, and re-runnable."""
# ruff: noqa: E501

from __future__ import annotations

import re
from pathlib import Path

SQL = Path(__file__).resolve().parents[4] / "db" / "migrations" / "0017_llm_calls.sql"

COLUMNS = [
    "id",
    "created_at",
    "role",
    "model",
    "served_model",
    "prompt_hash",
    "status",
    "refusal",
    "input_tokens",
    "output_tokens",
    "cache_read_tokens",
    "cache_write_tokens",
    "request",
    "response",
    "outcome",
    "error",
]


def _parts() -> tuple[str, str]:
    assert SQL.exists(), f"{SQL.name} is missing"
    up, down = SQL.read_text(encoding="utf-8").split("-- +goose Down")
    return up, down


def _no_comments(sql: str) -> str:
    return "\n".join(line for line in sql.splitlines() if not line.lstrip().startswith("--"))


def _flat(sql: str) -> str:
    return re.sub(r"\s+", " ", _no_comments(sql))


def _items() -> dict[str, str]:
    sql = _no_comments(_parts()[0])
    m = re.search(r"CREATE TABLE IF NOT EXISTS\s+mkt\.llm_calls\s*\(", sql, re.I)
    assert m, "CREATE TABLE IF NOT EXISTS mkt.llm_calls ( ... ) not found"
    depth, i = 1, m.end()
    while depth:
        depth += {"(": 1, ")": -1}.get(sql[i], 0)
        i += 1
    parts, depth, cur = [], 0, ""
    for ch in sql[m.end() : i - 1]:
        depth += {"(": 1, ")": -1}.get(ch, 0)
        if ch == "," and depth == 0:
            parts.append(cur.strip())
            cur = ""
        else:
            cur += ch
    parts.append(cur.strip())
    skip = {"PRIMARY", "CONSTRAINT", "CHECK", "UNIQUE", "FOREIGN"}
    flat = [" ".join(p.split()) for p in parts if p]
    return {p.split()[0]: p for p in flat if p.split()[0].upper() not in skip}


def _not_null(item: str) -> bool:
    return "NOT NULL" in item.upper()


def test_every_column_of_llm_calls_is_commented_and_the_grants_are_hm_analytics_write_hm_gateway_select():
    t = _items()
    assert list(t) == COLUMNS

    sql = _no_comments(_parts()[0])
    documented = {
        c.lower() for c in re.findall(r"COMMENT\s+ON\s+COLUMN\s+mkt\.llm_calls\.(\w+)\s+IS\s+'", sql, re.I)
    }
    assert set(COLUMNS) <= documented, sorted(set(COLUMNS) - documented)

    grants = {
        (role.lower(), frozenset(p.strip().upper() for p in privs.split(",")))
        for privs, role in re.findall(
            r"GRANT\s+([A-Za-z, ]+?)\s+ON\s+(?:TABLE\s+)?mkt\.llm_calls\s+TO\s+(\w+)", sql, re.I
        )
    }
    assert ("hm_analytics", frozenset({"SELECT", "INSERT", "UPDATE", "DELETE"})) in grants
    assert ("hm_gateway", frozenset({"SELECT"})) in grants
    flat = _flat(_parts()[0])
    assert re.search(
        r"GRANT\s+USAGE\s+ON\s+ALL\s+SEQUENCES\s+IN\s+SCHEMA\s+mkt\s+TO\s+hm_analytics", flat, re.I
    ), "the identity sequence needs USAGE for hm_analytics"


def test_columns_keys_checks_defaults_and_indexes():
    t = _items()
    assert re.search(r"BIGINT\s+GENERATED\s+ALWAYS\s+AS\s+IDENTITY\s+PRIMARY\s+KEY", t["id"], re.I)
    assert re.search(r"TIMESTAMPTZ", t["created_at"], re.I) and _not_null(t["created_at"])
    assert re.search(r"DEFAULT\s+now\(\)", t["created_at"], re.I)
    assert re.search(r"CHECK\s*\(.*'miner'.*'screener'.*'trader'", t["role"], re.I) and _not_null(t["role"])
    for col in ("model", "prompt_hash"):
        assert _not_null(t[col]), col
    assert re.search(r"CHECK\s*\(.*'ok'.*'refused'.*'invalid'.*'error'", t["status"], re.I)
    assert _not_null(t["status"])
    for col in ("input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens"):
        assert re.search(r"\bINT(EGER)?\b", t[col], re.I) and _not_null(t[col]), col
        assert re.search(r"DEFAULT\s+0\b", t[col], re.I), col
    assert re.search(r"\bJSONB\b", t["request"], re.I) and _not_null(t["request"])
    for col in ("served_model", "refusal", "response", "outcome", "error"):
        assert not _not_null(t[col]), col
    for col in ("response", "outcome"):
        assert re.search(r"\bJSONB\b", t[col], re.I), col

    flat = _flat(_parts()[0])
    assert re.search(
        r"CREATE\s+INDEX\s+IF NOT EXISTS\s+llm_calls_prompt\s+ON\s+mkt\.llm_calls\s*\(\s*prompt_hash\s*,\s*id\s+DESC\s*\)",
        flat,
        re.I,
    )
    assert re.search(
        r"CREATE\s+INDEX\s+IF NOT EXISTS\s+llm_calls_role_day\s+ON\s+mkt\.llm_calls\s*\(\s*role\s*,\s*created_at\s*\)",
        flat,
        re.I,
    )


def test_the_down_section_drops_mkt_llm_calls():
    down = _flat(_parts()[1])
    assert re.search(r"DROP\s+TABLE\s+IF\s+EXISTS\s+mkt\.llm_calls\b", down, re.I)


def test_every_create_is_if_not_exists_and_up_drops_nothing():
    up = _no_comments(_parts()[0])
    creates = re.findall(r"\bCREATE\s+(?:UNIQUE\s+)?(TABLE|INDEX)\b(\s+IF NOT EXISTS)?", up, re.I)
    assert len(creates) >= 3, "the table and two indexes"
    assert all(ine for _, ine in creates), "CREATE without IF NOT EXISTS is not re-runnable"
    assert not re.search(r"\bDROP\b", up, re.I)
