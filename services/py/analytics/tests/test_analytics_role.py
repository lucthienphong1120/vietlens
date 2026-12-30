"""hm_analytics (ADR 0002) is enough to run analytics, and no more than that.

Applies every migration to a throwaway database, then runs the real write paths on connections whose role
is hm_analytics. SET ROLE from the test superuser drops its privileges and its RLS bypass, and the
cluster-wide role needs no password for it."""

from __future__ import annotations

import pytest
from analytics_synth import END, make_inputs
from test_db_integration import (
    ADMIN_URL,
    FACTOR_START,
    JOB_PARAMS,
    REPO,
    SEEDS,
    _pf_small,
    _rows,
    _scalar,
    _seed,
    _seed_wide,
    _sessions,
    _store_frozen,
    _with_db,
)

TEST_DB = "horsemoon_test_analytics_role"
QUIET = {"log": lambda *_: None}

pytestmark = pytest.mark.skipif(not ADMIN_URL, reason="HM_TEST_DATABASE_URL not set")


def _as(url: str, role: str) -> str:
    from psycopg.conninfo import make_conninfo

    return make_conninfo(url, options=f"-c role={role}")


@pytest.fixture(scope="module")
def admin_url():
    import psycopg

    from horsemoon_analytics import FACTORS_VERSION

    with psycopg.connect(ADMIN_URL, autocommit=True) as admin:
        admin.execute(f"DROP DATABASE IF EXISTS {TEST_DB}")
        admin.execute(f"CREATE DATABASE {TEST_DB}")
    url = _with_db(ADMIN_URL, TEST_DB)
    try:
        for m in sorted((REPO / "db" / "migrations").glob("*.sql")):
            with psycopg.connect(url) as conn:
                conn.execute(m.read_text(encoding="utf-8").split("-- +goose Down")[0])
        with psycopg.connect(url) as conn:
            _seed(conn, make_inputs(n=700))
            conn.execute(
                "INSERT INTO app.users (id, name, email) VALUES ('u-role-1', 'a', 'a@example.test'),"
                " ('u-role-2', 'b', 'b@example.test')"
            )
            for name, expr in SEEDS.items():
                conn.execute(
                    "INSERT INTO mkt.factors (name, expression, source, status, factors_version)"
                    " VALUES (%s, %s, 'seed', 'candidate', %s)",
                    (name, expr, FACTORS_VERSION),
                )
        _seed_wide(url)
        yield url
    finally:
        with psycopg.connect(ADMIN_URL, autocommit=True) as admin:
            admin.execute(f"DROP DATABASE IF EXISTS {TEST_DB} WITH (FORCE)")


@pytest.fixture(scope="module")
def role_url(admin_url):
    url = _as(admin_url, "hm_analytics")
    assert _rows(url, "SELECT current_user::text, current_setting('is_superuser')") == [
        ("hm_analytics", "off")
    ]
    return url


def test_daily_run_twice(role_url):
    from horsemoon_analytics import db

    for _ in range(2):  # the second run takes the ON CONFLICT and DELETE branches
        assert db.run_daily(role_url, end=END, days=5, **QUIET) == 0
    assert db.pending_days(_connect(role_url)) == 0
    assert _scalar(role_url, "SELECT count(*) FROM mkt.signals") > 0


def _connect(url):
    import psycopg

    return psycopg.connect(url, autocommit=True)


def test_factor_chain(role_url, monkeypatch):
    from horsemoon_analytics import factor_cycle, factor_dsl, factor_library, factors_runner

    lib = {k: factor_dsl.parse(v) for k, v in SEEDS.items()}
    monkeypatch.setattr(factor_library, "library", lambda: lib)
    monkeypatch.setattr(factors_runner, "library", lambda: lib, raising=False)
    p, th = _pf_small()

    assert factors_runner.run_validate(role_url, start=FACTOR_START, end=END, **QUIET) == 0
    _store_frozen(role_url, p, th)  # walk-forward backtest: portfolio_backtests and _nav
    day = _sessions(role_url)[-1]
    # maintain, screen and paper trade under the advisory lock
    assert factor_cycle.run_cycle(role_url, day=day, p=p, th=th, **QUIET) == 0
    for table in ("factor_cycles", "factor_ensemble_daily", "market_info_daily", "paper_book_daily"):
        assert _scalar(role_url, f"SELECT count(*) FROM mkt.{table}") > 0, table


def test_llm_ledger(role_url):
    from horsemoon_analytics import llm_client

    with _connect(role_url) as conn:
        reply = llm_client.Reply("ok", {"a": 1}, None, {}, None, None)
        call_id = llm_client._insert(conn, "screener", "h", {}, reply)
        llm_client.record_outcome(conn, call_id, {"b": 2})
        assert llm_client.used_today(conn, "screener") == 0


def test_job_queue_under_row_level_security(admin_url, role_url):
    from horsemoon_analytics import jobs

    with _connect(role_url) as conn:
        for owner in ("u-role-1", "u-role-2"):
            jobs.enqueue(conn, owner, "custom_backtest", JOB_PARAMS)
        first, second = jobs.claim(conn), jobs.claim(conn)  # 0023: the worker sees every owner's job
        assert {first[1], second[1]} == {"u-role-1", "u-role-2"}
        assert jobs.finish(conn, first[0], first[4], result={"ok": True})
        assert jobs.finish(conn, second[0], second[4], error="no")
        assert jobs.sweep(conn) == 0
    # the Gateway sees no job until it names the owner
    assert _scalar(_as(admin_url, "hm_gateway"), "SELECT count(*) FROM app.jobs") == 0


@pytest.mark.parametrize(
    "sql",
    [
        "SELECT email FROM app.users",
        "SELECT token FROM app.sessions",
        "SELECT password FROM app.accounts",
        "SELECT secret FROM app.notify_channels",
        "SELECT * FROM app.workspaces",
        "UPDATE app.users SET role = 'admin'",
        "INSERT INTO app.subscriptions (owner_id, plan_code, status) VALUES ('u-role-1', 'max', 'active')",
        "DELETE FROM app.jobs",
        "ALTER TABLE app.jobs DISABLE ROW LEVEL SECURITY",
        "UPDATE mkt.ohlcv_daily SET c = 1",
        "INSERT INTO mkt.symbols (symbol, name, exchange) VALUES ('XXX', 'x', 'HOSE')",
        "UPDATE mkt.symbols SET name = 'x'",
        "TRUNCATE mkt.scores_daily",
        "DROP TABLE mkt.scores_daily",
        "SELECT drop_chunks('mkt.ohlcv_daily', older_than => DATE '2100-01-01')",
        "CREATE TABLE mkt.x (a int)",
        "CREATE TABLE public.x (a int)",
        "CREATE ROLE hm_x",
        "COPY (SELECT 1) TO PROGRAM 'cat'",
    ],
)
def test_denied(role_url, sql):
    import psycopg

    with _connect(role_url) as conn, pytest.raises(psycopg.errors.InsufficientPrivilege):
        conn.execute(sql)
