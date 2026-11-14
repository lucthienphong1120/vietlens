"""Migration 0014 (market_info_daily, factor_ensemble_daily, portfolio_backtests, portfolio_backtest_nav):
documented, granted, and re-runnable."""

from __future__ import annotations

import re
from pathlib import Path

import pytest

SQL = Path(__file__).resolve().parents[4] / "db" / "migrations" / "0014_factor_portfolio.sql"

CONTRACT = {
    "market_info_daily": [
        "d",
        "trend",
        "volatility",
        "correlation",
        "breadth",
        "regime_state",
        "exposure_pct",
        "factors_version",
        "computed_at",
    ],
    "factor_ensemble_daily": [
        "d",
        "horizon",
        "factor",
        "weight",
        "direction",
        "suitability",
        "rank_icir",
        "train_start",
        "train_end",
        "factors_version",
    ],
    "portfolio_backtests": [
        "id",
        "created_at",
        "run_id",
        "kind",
        "suitability_sessions",
        "window_start",
        "window_end",
        "config",
        "metrics",
        "factors_version",
    ],
    "portfolio_backtest_nav": ["backtest_id", "d", "nav", "bench_nav", "ew_nav", "gross", "n_names"],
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


def test_every_column_of_0014_has_a_comment():
    sql = _no_comments(_parts()[0])
    documented = {
        (t.lower(), c.lower())
        for t, c in re.findall(r"COMMENT\s+ON\s+COLUMN\s+mkt\.(\w+)\.(\w+)\s+IS\s+'", sql, re.I)
    }
    wanted = {(t, c) for t, cols in CONTRACT.items() for c in cols}
    assert wanted <= documented, sorted(wanted - documented)


def test_accepted_comment_names_the_factors_version_thresholds():
    sql = _no_comments(_parts()[0])
    m = re.search(r"COMMENT\s+ON\s+COLUMN\s+mkt\.factor_metrics\.accepted\s+IS\s+'((?:[^']|'')*)'", sql, re.I)
    assert m, "the 0013 comment on mkt.factor_metrics.accepted must be replaced"
    text = m.group(1)
    assert "factors_version" in text and "1.0.0" in text and "1.1.0" in text


def test_market_info_daily_keys_checks_and_not_nulls():
    t = _items("market_info_daily")
    assert re.search(r"\bPRIMARY KEY\b", t["d"], re.I)
    assert re.search(
        r"CHECK\s*\(.*'confirmed_uptrend'.*'uptrend_pressure'.*'correction'.*'downtrend'",
        t["regime_state"],
        re.I,
    )
    assert _not_null(t["factors_version"])
    assert _not_null(t["computed_at"]) and re.search(r"DEFAULT\s+now\(\)", t["computed_at"], re.I)
    for col in ("trend", "volatility", "correlation", "breadth", "regime_state", "exposure_pct"):
        assert not _not_null(t[col]), f"{col} is NULL when not computable"
    assert re.search(r"\bSMALLINT\b", t["exposure_pct"], re.I)


def test_factor_ensemble_daily_keys_and_not_nulls():
    t = _items("factor_ensemble_daily")
    assert re.search(r"REFERENCES\s+mkt\.factors\s*\(\s*name\s*\)", t["factor"], re.I)
    for col in ("weight", "direction", "train_start", "train_end", "factors_version"):
        assert _not_null(t[col]), col
    for col in ("suitability", "rank_icir"):
        assert not _not_null(t[col]), col
    assert re.search(r"PRIMARY KEY\s*\(\s*d\s*,\s*horizon\s*,\s*factor\s*\)", _flat(_parts()[0]), re.I)


def test_portfolio_backtests_keys_checks_and_not_nulls():
    t = _items("portfolio_backtests")
    assert re.search(r"BIGINT\s+GENERATED\s+ALWAYS\s+AS\s+IDENTITY\s+PRIMARY\s+KEY", t["id"], re.I)
    assert _not_null(t["created_at"]) and re.search(r"DEFAULT\s+now\(\)", t["created_at"], re.I)
    assert re.search(r"CHECK\s*\(.*'walk_forward'.*'holdout'", t["kind"], re.I)
    assert re.search(r"\bJSONB\b", t["config"], re.I) and re.search(r"\bJSONB\b", t["metrics"], re.I)
    for col in (
        "run_id",
        "kind",
        "suitability_sessions",
        "window_start",
        "window_end",
        "config",
        "metrics",
        "factors_version",
    ):
        assert _not_null(t[col]), col


def test_portfolio_backtest_nav_keys_cascade_and_not_nulls():
    t = _items("portfolio_backtest_nav")
    assert re.search(
        r"REFERENCES\s+mkt\.portfolio_backtests\s*\(\s*id\s*\)\s+ON\s+DELETE\s+CASCADE",
        t["backtest_id"],
        re.I,
    )
    assert re.search(r"DOUBLE PRECISION", t["nav"], re.I) and _not_null(t["nav"])
    for col in ("bench_nav", "ew_nav", "gross", "n_names"):
        assert not _not_null(t[col]), col
    assert re.search(r"PRIMARY KEY\s*\(\s*backtest_id\s*,\s*d\s*\)", _flat(_parts()[0]), re.I)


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


def test_identity_sequence_usage_is_granted_to_hm_analytics():
    sql = _flat(_parts()[0])
    assert re.search(
        r"GRANT\s+USAGE\s+ON\s+ALL\s+SEQUENCES\s+IN\s+SCHEMA\s+mkt\s+TO\s+hm_analytics\b", sql, re.I
    )


def test_up_uses_only_if_not_exists_forms():
    sql = _no_comments(_parts()[0])
    creates = re.findall(r"\bCREATE\s+(?:UNIQUE\s+)?(TABLE|INDEX)\b(\s+IF NOT EXISTS)?", sql, re.I)
    assert len(creates) >= 4, "four tables expected"
    assert all(ine for _, ine in creates), "CREATE without IF NOT EXISTS is not re-runnable"
    assert not re.search(r"\bADD\s+COLUMN\b(?!\s+IF NOT EXISTS)", sql, re.I)
    assert not re.search(r"\bDROP\b", sql, re.I), "the Up part must not drop anything"


def test_down_drops_all_four_tables_children_first():
    down = _no_comments(_parts()[1])
    dropped: list[str] = []
    for stmt in re.findall(r"DROP\s+TABLE\s+IF\s+EXISTS\s+([^;]+);", down, re.I):
        dropped += re.findall(r"mkt\.(\w+)", stmt)
    assert sorted(dropped) == sorted(CONTRACT), dropped
    assert len(set(dropped)) == len(dropped)
    pos = {t: i for i, t in enumerate(dropped)}
    assert pos["portfolio_backtest_nav"] < pos["portfolio_backtests"], "nav references backtests"
    assert not re.search(r"mkt\.factors\b", down), "mkt.factors belongs to 0013"
