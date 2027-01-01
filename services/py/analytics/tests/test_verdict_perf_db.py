"""fill and publish on a throwaway database; same conditions as test_db_integration.py."""

import os

import pytest
import test_db_integration as base
from analytics_synth import make_inputs

from horsemoon_analytics import db
from horsemoon_analytics import verdict_perf as vp

pytestmark = pytest.mark.skipif(not base.ADMIN_URL, reason="HM_TEST_DATABASE_URL not set")
NAME = f"hm_verdict_perf_{os.getpid()}"


@pytest.fixture()
def url(monkeypatch):
    import psycopg

    monkeypatch.setattr(vp, "WARMUP", 600)  # 700 seeded sessions: the newest 100 are the target
    with psycopg.connect(base.ADMIN_URL, autocommit=True) as admin:
        admin.execute(f"CREATE DATABASE {NAME}")
    u = base._with_db(base.ADMIN_URL, NAME)
    try:
        with psycopg.connect(u) as conn:
            for m in (*base.MIGRATIONS, "0030_verdict_performance.sql"):
                sql = (base.REPO / "db" / "migrations" / m).read_text(encoding="utf-8")
                conn.execute(sql.split("-- +goose Down")[0])
            conn.commit()
            base._seed(conn, make_inputs(n=700))
        yield u
    finally:
        with psycopg.connect(base.ADMIN_URL, autocommit=True) as admin:
            admin.execute(f"DROP DATABASE IF EXISTS {NAME} WITH (FORCE)")


def _q(url, sql):
    import psycopg

    with psycopg.connect(url) as conn:
        return conn.execute(sql).fetchall()


RESULT = (
    "SELECT history, filled_to, scores_from, scores_to, target_from, trades, enough"
    " FROM mkt.verdict_performance"
    " WHERE computed_at = (SELECT max(computed_at) FROM mkt.verdict_performance) ORDER BY verdict"
)
GOOD_MEM = "MemAvailable: 900000 kB\nSwapFree: 1200000 kB\n"


def test_fill_then_publish(url, monkeypatch):
    assert vp.publish(url) == 0  # no scores at all: nothing stored
    assert _q(url, RESULT) == []
    db.run_daily(url, days=5)

    assert vp.fill(url, meminfo="MemAvailable: 1 kB\n") == 0  # low memory: no run is booked
    assert _q(url, "SELECT 1 FROM mkt.ingestion_runs WHERE job = 'verdict_fill'") == []

    assert vp.publish(url) == 0
    rows = _q(url, RESULT)
    assert len(rows) == 3 and {r[0] for r in rows} == {"filling"} and rows[0][1] is None

    assert vp.fill(url, meminfo=GOOD_MEM) == 0
    assert vp.publish(url) == 0
    filled, start, target = _q(url, RESULT)[0][1], _q(url, RESULT)[0][2], _q(url, RESULT)[0][4]
    assert target < filled < start  # the gap is not part of the statistics

    assert vp.fill(url, meminfo=GOOD_MEM) == 0
    assert vp.fill(url, meminfo=GOOD_MEM) == 0
    runs = _q(url, "SELECT status, rows FROM mkt.ingestion_runs WHERE job = 'verdict_fill' ORDER BY id")
    assert runs == [("ok", 30), ("ok", 30), ("ok", 30)]
    # A hole in the 10 newest sessions belongs to the daily job; until it is closed nothing is "complete".
    assert vp.publish(url) == 0
    assert {r[0] for r in _q(url, RESULT)} == {"filling"}
    db.run_daily(url, days=10)
    assert vp.fill(url, meminfo=GOOD_MEM) == 0  # complete: nothing to do, no run booked
    assert len(_q(url, "SELECT 1 FROM mkt.ingestion_runs WHERE job = 'verdict_fill'")) == 3
    assert vp.publish(url) == 0
    rows = _q(url, RESULT)
    assert {r[0] for r in rows} == {"complete"}
    assert all(r[2] == r[4] and r[6] is False for r in rows)  # whole target, but under 200 trades / 2 years
    assert sum(r[5] for r in rows) > 0

    # A new gap: the full result stays while it is being filled, and is replaced once filling gives up.
    before = _q(url, "SELECT count(*) FROM mkt.verdict_performance")
    gap = rows[0][4]
    import psycopg

    with psycopg.connect(url) as conn:
        conn.execute("DELETE FROM mkt.scores_daily WHERE d = %s", (gap,))
    assert vp.publish(url) == 0
    assert _q(url, "SELECT count(*) FROM mkt.verdict_performance") == before

    def boom(*a, **k):
        raise RuntimeError("no")

    with monkeypatch.context() as m:
        m.setattr(db, "run_daily", boom)
        assert vp.fill(url, meminfo=GOOD_MEM) == 1
        m.setattr(db, "run_daily", lambda *a, **k: 0)  # returns, but scores nothing
        assert vp.fill(url, meminfo=GOOD_MEM) == 1
        assert vp.fill(url, meminfo=GOOD_MEM) == 1
    assert vp.fill(url, meminfo=GOOD_MEM) == 1  # gave up: run_daily works again but is not called
    runs = _q(url, "SELECT status, error FROM mkt.ingestion_runs WHERE job = 'verdict_fill' ORDER BY id")
    assert [r[0] for r in runs[3:]] == ["failed"] * 3
    assert "RuntimeError" in runs[3][1] and "no progress" in runs[4][1]
    assert vp.publish(url) == 0
    assert {r[0] for r in _q(url, RESULT)} == {"stalled"}
    assert vp.fill(url, force=True, meminfo=GOOD_MEM) == 0
    assert vp.publish(url) == 0
    assert {r[0] for r in _q(url, RESULT)} == {"complete"}


def test_publish_failure_keeps_the_previous_result(url, monkeypatch):
    db.run_daily(url, days=5)
    assert vp.publish(url) == 0
    before = _q(url, RESULT)
    real = vp.backtest_runner.load

    def second_fails(conn, **k):
        if k["verdict"] == "entry":
            raise RuntimeError("broken")
        return real(conn, **k)

    monkeypatch.setattr(vp.backtest_runner, "load", second_fails)
    with pytest.raises(RuntimeError):
        vp.publish(url)
    assert _q(url, RESULT) == before
    runs = _q(url, "SELECT status FROM mkt.ingestion_runs WHERE job = 'verdict_performance' ORDER BY id")
    assert runs == [("ok",), ("failed",)]
