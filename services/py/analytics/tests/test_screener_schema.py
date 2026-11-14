"""Migration 0011 (mkt.screener_daily) matches what the writer will send, and can be applied twice."""

from __future__ import annotations

import re
from pathlib import Path

import pytest

from horsemoon_analytics import db

SQL = Path(__file__).resolve().parents[4] / "db" / "migrations" / "0011_screener_daily.sql"

# Storage contract of the plan ("Wire and storage contracts" -> mkt.screener_daily), in table order.
CONTRACT = [
    "symbol",
    "d",
    "c",
    "ref",
    "ceil",
    "floor",
    "r1",
    "r5",
    "r21",
    "r63",
    "rytd",
    "a5",
    "a21",
    "a63",
    "ytd_base",
    "ytd_n",
    "sigma63",
    "active20",
    "ceil5",
    "floor5",
    "locked3",
    "band_breach",
    "spark",
    "box_n",
    "box_from",
    "box_hh",
    "box_ll",
    "box_width",
    "er",
    "vol_boost",
    "cmf",
    "udv",
    "pre60",
    "fails",
    "trig_up",
    "chk_box",
    "chk_er",
    "chk_vol",
    "chk_fails",
    "dip5",
    "dip21",
    "dip63",
    "bounce5",
    "bounce21",
    "bounce63",
    "pos5",
    "pos21",
    "pos63",
    "swings",
    "sup_level",
    "sup_kind",
    "sup_touches",
    "sup_dist",
    "min_l5",
    "b_strength",
    "close_loc",
    "model_version",
]


def _up() -> str:
    assert SQL.exists(), f"{SQL.name} is missing"
    return SQL.read_text(encoding="utf-8").split("-- +goose Down")[0]


def _no_comments(sql: str) -> str:
    return "\n".join(line.split("--")[0] for line in sql.splitlines())


def _create_body(sql: str) -> str:
    m = re.search(r"CREATE TABLE IF NOT EXISTS\s+mkt\.screener_daily\s*\(", sql, re.I)
    assert m, "CREATE TABLE IF NOT EXISTS mkt.screener_daily ( ... ) not found"
    depth, i = 1, m.end()
    while depth:
        depth += {"(": 1, ")": -1}.get(sql[i], 0)
        i += 1
    return sql[m.end() : i - 1]


def _split_top(body: str) -> list[str]:
    parts, depth, cur = [], 0, ""
    for ch in body:
        depth += {"(": 1, ")": -1}.get(ch, 0)
        if ch == "," and depth == 0:
            parts.append(cur.strip())
            cur = ""
        else:
            cur += ch
    return [*parts, cur.strip()] if cur.strip() else parts


def _columns(sql: str) -> list[str]:
    items = _split_top(_create_body(_no_comments(sql)))
    return [
        i.split()[0]
        for i in items
        if i.split()[0].upper() not in {"PRIMARY", "CONSTRAINT", "CHECK", "UNIQUE"}
    ]


def test_screener_daily_migration_has_every_written_column():
    cols = _columns(_up())
    written = db.TABLES["screener"]
    assert written[0] == "screener_daily" and tuple(written[1]) == ("symbol", "d")
    assert set(written[2]) <= set(cols), sorted(set(written[2]) - set(cols))
    assert set(CONTRACT) <= set(cols), sorted(set(CONTRACT) - set(cols))
    assert len(cols) == len(set(cols)), "duplicate column"
    body = re.sub(r"\s+", " ", _no_comments(_create_body(_up())))
    assert re.search(r"PRIMARY KEY\s*\(\s*symbol\s*,\s*d\s*\)", body, re.I)
    assert re.search(
        r"(CHECK\s*\(\s*sup_kind|sup_kind\s+TEXT\s+CHECK\s*\()[^)]*'swing'[^)]*'ma50'[^)]*'ma200'", body, re.I
    )
    assert re.search(r"model_version\s+TEXT\s+NOT NULL", body, re.I)


def test_0011_is_rerunnable_and_grants_hm_analytics_and_gateway():
    sql = _no_comments(_up())
    creates = re.findall(r"\bCREATE\s+(?:UNIQUE\s+)?(TABLE|INDEX)\b(\s+IF NOT EXISTS)?", sql, re.I)
    assert creates, "no CREATE statements"
    assert all(ine for _, ine in creates), "CREATE without IF NOT EXISTS is not re-runnable"
    assert re.search(
        r"CREATE\s+INDEX\s+IF NOT EXISTS\s+\w+\s+ON\s+mkt\.screener_daily\s*\(\s*d\s*\)", sql, re.I
    )
    assert not re.search(r"\bADD\s+COLUMN\b(?!\s+IF NOT EXISTS)", sql, re.I)
    assert not re.search(r"\bDROP\b", sql, re.I), "the Up part must not drop anything"

    grants = {
        (role.lower(), frozenset(p.strip().upper() for p in privs.split(",")))
        for privs, role in re.findall(
            r"GRANT\s+([A-Za-z, ]+?)\s+ON\s+(?:TABLE\s+)?mkt\.screener_daily\s+TO\s+(\w+)", sql, re.I
        )
    }
    assert ("hm_analytics", frozenset({"SELECT", "INSERT", "UPDATE", "DELETE"})) in grants
    assert ("hm_gateway", frozenset({"SELECT"})) in grants
    assert not any(role == "hm_gateway" and privs != {"SELECT"} for role, privs in grants)
    down = SQL.read_text(encoding="utf-8").split("-- +goose Down")[1]
    assert re.search(r"DROP TABLE IF EXISTS mkt\.screener_daily", down, re.I)


@pytest.mark.parametrize("col", ["spark", "fails", "swings"])
def test_jsonb_columns_are_declared_jsonb(col: str):
    items = {i.split()[0]: i for i in _split_top(_create_body(_no_comments(_up())))}
    assert re.search(r"\bJSONB\b", items[col], re.I), items[col]
