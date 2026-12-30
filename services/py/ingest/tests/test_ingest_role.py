"""hm_ingest (ADR 0002) is enough to run every ingest job, and no more than that.

Applies every migration to a throwaway database, then calls the real write layer on an engine whose role is
hm_ingest. SET ROLE from the test superuser drops its privileges, and the cluster-wide role needs no
password for it."""

from __future__ import annotations

import os
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

import pytest

from horsemoon_common.enums import Exchange
from horsemoon_common.models import OhlcvBar, Symbol
from horsemoon_ingest import db, runner

ADMIN_URL = os.environ.get("HM_TEST_DATABASE_URL")
MIGRATIONS = Path(__file__).resolve().parents[4] / "db" / "migrations"
TEST_DB = "horsemoon_test_ingest_role"
D = date(2026, 11, 6)

pytestmark = pytest.mark.skipif(not ADMIN_URL, reason="HM_TEST_DATABASE_URL not set")


@pytest.fixture(scope="module")
def admin_conninfo():
    import psycopg
    from psycopg.conninfo import make_conninfo

    with psycopg.connect(ADMIN_URL, autocommit=True) as admin:
        admin.execute(f"DROP DATABASE IF EXISTS {TEST_DB}")
        admin.execute(f"CREATE DATABASE {TEST_DB}")
    info = make_conninfo(ADMIN_URL, dbname=TEST_DB)
    try:
        for m in sorted(MIGRATIONS.glob("*.sql")):
            with psycopg.connect(info) as conn:
                conn.execute(m.read_text(encoding="utf-8").split("-- +goose Down")[0])
        yield info
    finally:
        with psycopg.connect(ADMIN_URL, autocommit=True) as admin:
            admin.execute(f"DROP DATABASE IF EXISTS {TEST_DB} WITH (FORCE)")


@pytest.fixture
def engine(admin_conninfo, monkeypatch: pytest.MonkeyPatch):
    import sqlalchemy as sa

    url = sa.make_url(ADMIN_URL).set(database=TEST_DB).update_query_dict({"options": "-c role=hm_ingest"})
    monkeypatch.setenv("INGEST_DATABASE_URL", url.render_as_string(hide_password=False))
    eng = runner.env_engine()  # the engine every job uses
    with eng.connect() as conn:
        who = conn.execute(sa.text("SELECT current_user::text, current_setting('is_superuser')")).one()
    assert tuple(who) == ("hm_ingest", "off")
    yield eng
    eng.dispose()


def test_every_write_path_twice(engine):
    """The second round takes the ON CONFLICT DO UPDATE and replace branches."""
    sym = Symbol(symbol="HPG", name="Hòa Phát", exchange=Exchange.HOSE)
    profile = {"symbol": "HPG", "overview": "thép"}
    action = {"symbol": "HPG", "ex_date": D, "type": "cash_dividend", "cash": 500, "source": "t"}
    item = {"symbol": "HPG", "period": "2026Q3", "statement": "income", "item_code": "rev"}
    news = {"source": "t", "url": "https://example.test/1", "title": "HPG", "published_at": datetime.now(UTC)}
    meta = {"series_code": "CPI", "name": "CPI", "unit": "%", "freq": "annual", "source": "t"}
    upserts = [
        (db.sectors, {"code": "1700", "level": 2, "name_vi": "Tài nguyên"}, ["code"]),
        (db.symbols, {"symbol": "HPG", "name": "Hòa Phát", "exchange": "HOSE"}, ["symbol"]),
        (db.indices, {"code": "VNINDEX", "name": "VN-Index", "exchange": "HOSE"}, ["code"]),
        (db.trading_calendar, {"d": D, "is_trading": True}, ["d"]),
        (db.flows_daily, {"symbol": "HPG", "d": D, "foreign_net_val": 1}, ["symbol", "d"]),
        (db.corporate_actions, action, ["symbol", "ex_date", "type"]),
        (db.financial_statements, {**item, "value": 1, "source": "t"}, list(item)),
        (db.ratios_quarterly, {"symbol": "HPG", "period": "2026Q3", "pe": 9}, ["symbol", "period"]),
        (db.company_profile, profile, ["symbol"]),
        (db.macro_meta, meta, ["series_code"]),
        (db.macro_series, {"series_code": "CPI", "d": D, "value": 3, "source": "t"}, ["series_code", "d"]),
    ]
    bar = OhlcvBar(symbol="HPG", t=D, o=1, h=3, l=1, c=2, v=10)
    for _ in range(2):
        run_id = db.start_run(engine, job="t", source="t")
        assert db.upsert_symbols(engine, [sym]) == 1
        for table, row, key in upserts:
            assert db.upsert_rows(engine, table, [row], key) == 1, table.name
        assert db.upsert_bars(engine, [bar], source="t") == 1
        assert db.update_symbol_facts(engine, [{"symbol": "HPG", "shares_out": 1}]) == 1
        assert (
            db.replace_shareholders(engine, "HPG", [{"symbol": "HPG", "name": "A", "type": "t", "pct": 1.0}])
            == 1
        )
        assert db.save_news(engine, [news], {news["url"]: {"HPG": 1.0}}) == 1
        assert db.set_listing(engine, retire=["HPG"], present=[], on=D)[0] == 1
        assert db.set_listing(engine, retire=[], present=["HPG"], on=D)[1] == 1
        db.finish_run(engine, run_id, rows=1)


def test_hourly_bars_upsert_into_a_compressed_chunk(engine, admin_conninfo):
    """The 30-day compression policy runs as the table owner; a later --full run rewrites those rows."""
    import psycopg

    start = datetime.now(UTC).replace(minute=0, second=0, microsecond=0) - timedelta(days=90)
    bars = [OhlcvBar(symbol="HPG", t=start + timedelta(hours=i), o=1, h=9, l=1, c=2, v=1) for i in range(48)]
    assert db.upsert_bars_1h(engine, bars, "t") == 48
    with psycopg.connect(admin_conninfo) as conn:
        n = conn.execute("SELECT count(compress_chunk(c)) FROM show_chunks('mkt.ohlcv_1h') c").fetchone()[0]
    assert n > 0
    assert db.upsert_bars_1h(engine, [b.model_copy(update={"c": 5}) for b in bars], "t") == 48
    with psycopg.connect(admin_conninfo) as conn:
        assert conn.execute("SELECT count(*), min(c) FROM mkt.ohlcv_1h").fetchone() == (48, 5)


def test_reads_of_the_incremental_jobs(engine):
    db.listed_symbols(engine)
    for table in (db.ohlcv_daily, db.flows_daily):
        db.last_dates(engine, table)
    db.last_ts(engine, db.ohlcv_1h)
    db.session_dates(engine, "VNINDEX")
    db.closes_on(engine, "HPG", [D])
    db.ex_symbols_between(engine, D, D)
    db.latest_periods(engine)
    db.symbols_with_actions(engine)
    db.holder_pcts(engine, "HPG")
    db.last_series_dates(engine)


def test_every_table_of_the_write_layer_is_granted(engine):
    import sqlalchemy as sa

    q = sa.text("SELECT has_table_privilege(:t, p) FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) p")
    with engine.connect() as conn:
        for name in db.TABLES:
            assert all(conn.execute(q, {"t": f"mkt.{name}"}).scalars()), name


@pytest.mark.parametrize(
    "sql",
    [
        "SELECT email FROM app.users",
        "SELECT token FROM app.sessions",
        "SELECT password FROM app.accounts",
        "SELECT * FROM app.jobs",
        "UPDATE app.users SET role = 'admin'",
        "UPDATE mkt.scores_daily SET convergence = 1",
        "DELETE FROM mkt.signals",
        "TRUNCATE mkt.ohlcv_daily",
        "DROP TABLE mkt.ohlcv_daily",
        "SELECT drop_chunks('mkt.ohlcv_daily', older_than => DATE '2100-01-01')",
        "CREATE TABLE mkt.x (a int)",
        "CREATE TABLE public.x (a int)",
        "CREATE ROLE hm_x",
        "COPY (SELECT 1) TO PROGRAM 'cat'",
    ],
)
def test_denied(engine, sql):
    import sqlalchemy as sa
    from psycopg.errors import InsufficientPrivilege

    with engine.connect() as conn, pytest.raises(sa.exc.ProgrammingError) as e:
        conn.execute(sa.text(sql))
    assert isinstance(e.value.orig, InsufficientPrivilege), e.value
