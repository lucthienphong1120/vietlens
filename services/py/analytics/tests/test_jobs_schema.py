"""Migration 0016 (app.jobs): documented, granted, one active job per owner, and re-runnable."""

from __future__ import annotations

import re
from pathlib import Path

SQL = Path(__file__).resolve().parents[4] / "db" / "migrations" / "0016_jobs.sql"

COLUMNS = [
    "id",
    "owner_id",
    "kind",
    "params",
    "status",
    "attempts",
    "max_attempts",
    "lease_until",
    "created_at",
    "started_at",
    "finished_at",
    "result",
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
    m = re.search(r"CREATE TABLE IF NOT EXISTS\s+app\.jobs\s*\(", sql, re.I)
    assert m, "CREATE TABLE IF NOT EXISTS app.jobs ( ... ) not found"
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


def test_app_jobs_is_documented_granted_to_hm_analytics_and_hm_gateway_and_has_the_one_active_job_index():
    t = _items()
    assert list(t) == COLUMNS

    sql = _no_comments(_parts()[0])
    documented = {
        c.lower() for c in re.findall(r"COMMENT\s+ON\s+COLUMN\s+app\.jobs\.(\w+)\s+IS\s+'", sql, re.I)
    }
    assert set(COLUMNS) <= documented, sorted(set(COLUMNS) - documented)

    grants = {
        (role.lower(), frozenset(p.strip().upper() for p in privs.split(",")))
        for privs, role in re.findall(
            r"GRANT\s+([A-Za-z, ]+?)\s+ON\s+(?:TABLE\s+)?app\.jobs\s+TO\s+(\w+)", sql, re.I
        )
    }
    assert ("hm_analytics", frozenset({"SELECT", "INSERT", "UPDATE"})) in grants
    assert ("hm_gateway", frozenset({"SELECT"})) in grants
    assert not any("DELETE" in privs for _, privs in grants), "nobody deletes jobs"
    flat = _flat(_parts()[0])
    for role in ("hm_analytics", "hm_gateway"):
        assert re.search(rf"GRANT\s+USAGE\s+ON\s+SCHEMA\s+app\s+TO\s+{role}\b", flat, re.I), role

    uniq = re.search(
        r"CREATE\s+UNIQUE\s+INDEX\s+IF NOT EXISTS\s+\w+\s+ON\s+app\.jobs\s*\(\s*owner_id\s*\)\s*"
        r"WHERE\s+status\s+IN\s*\(\s*'queued'\s*,\s*'running'\s*\)",
        flat,
        re.I,
    )
    assert uniq, "one active (queued|running) job per owner needs a partial unique index"
    assert re.search(
        r"CREATE\s+INDEX\s+IF NOT EXISTS\s+\w+\s+ON\s+app\.jobs\s*\(\s*created_at\s*\)\s*"
        r"WHERE\s+status\s+IN\s*\(\s*'queued'\s*,\s*'running'\s*\)",
        flat,
        re.I,
    ), "the claim index"
    assert re.search(
        r"CREATE\s+INDEX\s+IF NOT EXISTS\s+jobs_owner_recent\s+ON\s+app\.jobs"
        r"\s*\(\s*owner_id\s*,\s*id\s+DESC\s*\)",
        flat,
        re.I,
    ), "the latest-job-per-owner index"


def test_columns_keys_checks_and_defaults():
    t = _items()
    assert re.search(r"BIGINT\s+GENERATED\s+ALWAYS\s+AS\s+IDENTITY\s+PRIMARY\s+KEY", t["id"], re.I)
    assert re.search(r"REFERENCES\s+app\.users\s*\(\s*id\s*\)\s+ON\s+DELETE\s+CASCADE", t["owner_id"], re.I)
    assert _not_null(t["owner_id"])
    assert re.search(r"CHECK\s*\(.*'custom_backtest'", t["kind"], re.I) and _not_null(t["kind"])
    assert re.search(r"\bJSONB\b", t["params"], re.I) and _not_null(t["params"])
    assert re.search(r"CHECK\s*\(.*'queued'.*'running'.*'ok'.*'failed'", t["status"], re.I)
    assert re.search(r"DEFAULT\s+'queued'", t["status"], re.I) and _not_null(t["status"])
    assert re.search(r"\bSMALLINT\b.*DEFAULT\s+0\b", t["attempts"], re.I)
    assert re.search(r"\bSMALLINT\b.*DEFAULT\s+2\b", t["max_attempts"], re.I)
    assert _not_null(t["created_at"]) and re.search(r"DEFAULT\s+now\(\)", t["created_at"], re.I)
    assert re.search(r"\bJSONB\b", t["result"], re.I)
    for col in ("lease_until", "started_at", "finished_at", "result", "error"):
        assert not _not_null(t[col]), col


def test_up_is_re_runnable_and_down_drops_the_table():
    up = _no_comments(_parts()[0])
    creates = re.findall(r"\bCREATE\s+(?:UNIQUE\s+)?(TABLE|INDEX)\b(\s+IF NOT EXISTS)?", up, re.I)
    assert len(creates) >= 4, "the table and three indexes"
    assert all(ine for _, ine in creates), "CREATE without IF NOT EXISTS is not re-runnable"
    assert not re.search(r"\bDROP\b", up, re.I)
    down = _flat(_parts()[1])
    assert re.search(r"DROP\s+TABLE\s+IF\s+EXISTS\s+app\.jobs\b", down, re.I)


def test_gateway_may_insert_only_owner_kind_params_and_max_attempts_is_bounded():
    flat = _flat(_parts()[0])
    column_insert = r"GRANT\s+INSERT\s*\(\s*owner_id\s*,\s*kind\s*,\s*params\s*\)\s+ON\s+app\.jobs\s+TO\s+hm_gateway"  # noqa: E501
    assert re.search(column_insert, flat, re.I)
    table_insert = r"GRANT\s+[A-Z, ]*\bINSERT\b(?!\s*\()[A-Z, ]*\s+ON\s+app\.jobs\s+TO\s+hm_gateway"
    assert not re.search(table_insert, flat, re.I)
    assert re.search(r"max_attempts\s+BETWEEN\s+1\s+AND\s+5", flat, re.I)
    assert "never deleted" not in _parts()[0]
