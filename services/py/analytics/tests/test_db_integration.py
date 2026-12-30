"""End-to-end against a throwaway database (docs/13 §4.2). Runs when HM_TEST_DATABASE_URL points at a
Postgres+Timescale server with a role that may CREATE DATABASE; the shared `horsemoon` DB is never touched."""

from __future__ import annotations

import dataclasses
import os
import re
from datetime import date, timedelta
from pathlib import Path

import pytest
from analytics_synth import END, make_inputs

ADMIN_URL = os.environ.get("HM_TEST_DATABASE_URL")
REPO = Path(__file__).resolve().parents[4]
MIGRATIONS = [
    "0001_init.sql",
    "0002_app_auth.sql",
    "0003_mkt_mvp.sql",
    "0005_ingest.sql",
    "0006_analytics.sql",
    "0011_screener_daily.sql",
    "0013_factors.sql",
    "0014_factor_portfolio.sql",
    "0015_factor_cycle.sql",
    "0016_jobs.sql",
    "0019_stock_waves.sql",
]
TEST_DB = "horsemoon_test_analytics"

pytestmark = pytest.mark.skipif(not ADMIN_URL, reason="HM_TEST_DATABASE_URL not set")


def _with_db(url: str, name: str) -> str:
    from psycopg.conninfo import conninfo_to_dict, make_conninfo

    out = make_conninfo(url, dbname=name)
    assert conninfo_to_dict(out)["dbname"] == name  # never run migrations/seeds on the admin database
    return out


def _seed(conn, inputs) -> None:
    with conn.cursor() as cur:
        for s in inputs.symbols.values():
            cur.execute(
                "INSERT INTO mkt.symbols (symbol, name, exchange, icb_l1, icb_l2, icb_l3, status, shares_out,"
                " free_float) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                (
                    s.symbol,
                    s.name,
                    s.exchange,
                    s.icb_l1,
                    s.icb_l2,
                    s.icb_l3,
                    s.status,
                    s.shares_out,
                    s.free_float,
                ),
            )
        for code, name in inputs.sector_names.items():
            cur.execute(
                "INSERT INTO mkt.sectors (code, level, name_vi) VALUES (%s,%s,%s)",
                (code, 1 if code.endswith("000") else (2 if code.endswith("00") else 3), name),
            )
        with cur.copy("COPY mkt.ohlcv_daily (symbol, d, o, h, l, c, v, value, source) FROM STDIN") as cp:
            for sym, b in inputs.bars.items():
                for i in range(len(b.d)):
                    cp.write_row(
                        (
                            sym,
                            str(b.d[i]),
                            int(b.o[i]),
                            int(b.h[i]),
                            int(b.l[i]),
                            int(b.c[i]),
                            int(b.v[i]),
                            int(b.value[i]),
                            "test",
                        )
                    )
        for sym, f in inputs.flows.items():
            for i in range(len(f.d)):
                cur.execute(
                    "INSERT INTO mkt.flows_daily (symbol, d, foreign_net_val, prop_net_val) VALUES"
                    " (%s,%s,%s,%s)",
                    (sym, str(f.d[i]), int(f.foreign[i]), int(f.prop[i])),
                )
        for sym, rows in inputs.ratios.items():
            for r in rows:
                cur.execute(
                    "INSERT INTO mkt.ratios_quarterly (symbol, period, pe, pb, roe, eps, eps_yoy, rev_yoy,"
                    " debt_equity) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                    (sym, r.period, r.pe, r.pb, r.roe, r.eps, r.eps_yoy, r.rev_yoy, r.debt_equity),
                )
        for i, n in enumerate(inputs.news):
            cur.execute(
                "INSERT INTO mkt.news (source, url, title, published_at, sentiment, impact) VALUES"
                " ('test', %s, %s, %s, %s, %s) RETURNING id",
                (f"https://example.test/{i}", n.title, n.published, n.sentiment, n.impact),
            )
            nid = cur.fetchone()[0]
            cur.execute("INSERT INTO mkt.news_symbols (news_id, symbol) VALUES (%s, %s)", (nid, n.symbol))
        for a in inputs.actions:
            cur.execute(
                "INSERT INTO mkt.corporate_actions (symbol, ex_date, type, ratio, cash, source) VALUES"
                " (%s,%s,%s,%s,%s,'test')",
                (a.symbol, a.ex_date, a.type, a.ratio, a.cash),
            )
    conn.commit()


@pytest.fixture(scope="module")
def test_url():
    import psycopg

    with psycopg.connect(ADMIN_URL, autocommit=True) as admin:
        admin.execute(f"DROP DATABASE IF EXISTS {TEST_DB}")
        admin.execute(f"CREATE DATABASE {TEST_DB}")
    url = _with_db(ADMIN_URL, TEST_DB)
    try:
        with psycopg.connect(url) as conn:
            for m in MIGRATIONS:
                sql = (REPO / "db" / "migrations" / m).read_text(encoding="utf-8").split("-- +goose Down")[0]
                conn.execute(sql)
            conn.commit()
            _seed(conn, make_inputs(n=700))
        yield url
    finally:
        with psycopg.connect(ADMIN_URL, autocommit=True) as admin:
            admin.execute(f"DROP DATABASE IF EXISTS {TEST_DB} WITH (FORCE)")


def _counts(url):
    import psycopg

    with psycopg.connect(url) as conn:
        q = {
            t: conn.execute(f"SELECT count(*) FROM mkt.{t}").fetchone()[0]
            for t in (
                "indicators_daily",
                "scores_daily",
                "sector_waves",
                "market_regime",
                "market_breadth",
                "market_brief",
                "signals",
            )
        }
        run = conn.execute(
            "SELECT job, status, rows FROM mkt.ingestion_runs ORDER BY id DESC LIMIT 1"
        ).fetchone()
        hpg = conn.execute(
            "SELECT stage, rationale, plan FROM mkt.scores_daily WHERE symbol='HPG' AND d=%s", (END,)
        ).fetchone()
    return q, run, hpg


def test_run_daily_writes_every_table_and_is_idempotent(test_url):
    from horsemoon_analytics import db
    from horsemoon_analytics.rationale import check_shape

    assert db.run_daily(test_url, end=END, days=5) == 0
    first, run, hpg = _counts(test_url)
    assert all(v > 0 for v in first.values()), first
    assert run[0] == "analytics_daily" and run[1] == "ok" and run[2] > 0
    assert hpg[0] == "breakout" and hpg[2] is not None
    check_shape(hpg[1])

    assert db.run_daily(test_url, end=END, days=5) == 0
    second, _, _ = _counts(test_url)
    assert second == first  # upserts and own-signal replacement: no duplicates


def test_load_inputs_round_trip(test_url):
    import psycopg

    from horsemoon_analytics import db

    with psycopg.connect(test_url) as conn:
        inp = db.load_inputs(conn, end=END, sessions=300)
    assert "VNINDEX" in inp.bars and "HPG" in inp.bars
    assert len(inp.bars["HPG"].d) == 300
    assert inp.news is not None and inp.actions is not None
    assert inp.symbols["HPG"].icb_l2 == "2300"


def test_symbol_subset_run_leaves_market_rows_alone(test_url):  # review S1
    import psycopg

    from horsemoon_analytics import db

    assert db.run_daily(test_url, end=END, days=1) == 0
    with psycopg.connect(test_url) as conn:
        before = conn.execute("SELECT lines FROM mkt.market_brief WHERE d = %s", (END,)).fetchone()
    assert db.run_daily(test_url, end=END, days=1, symbols=("S01",)) == 0
    with psycopg.connect(test_url) as conn:
        after = conn.execute("SELECT lines FROM mkt.market_brief WHERE d = %s", (END,)).fetchone()
    assert after == before


def test_one_sector_row_per_week_after_past_date_run(test_url):  # review S2
    import psycopg

    from horsemoon_analytics import db

    assert db.run_daily(test_url, end=END, days=1) == 0
    wed = date(2026, 10, 28)  # a Wednesday whose week already has its Friday row
    assert db.run_daily(test_url, end=wed, days=1) == 0
    with psycopg.connect(test_url) as conn:
        dup = conn.execute(
            "SELECT count(*) FROM (SELECT sector_code, date_trunc('week', d) w FROM mkt.sector_waves"
            " GROUP BY 1, 2 HAVING count(*) > 1) x"
        ).fetchone()[0]
    assert dup == 0


def test_stock_waves_written(test_url):
    import psycopg

    from horsemoon_analytics import db

    assert db.run_daily(test_url, end=END, days=1) == 0
    wed = date(2026, 10, 28)  # a Wednesday whose week already has its Friday row
    assert db.run_daily(test_url, end=wed, days=1) == 0
    assert db.run_daily(test_url, end=END, days=1) == 0
    with psycopg.connect(test_url) as conn:
        total, symbols = conn.execute(
            "SELECT count(*), count(DISTINCT symbol) FROM mkt.stock_waves"
        ).fetchone()
        dup = conn.execute(
            "SELECT count(*) FROM (SELECT symbol, date_trunc('week', d) w FROM mkt.stock_waves"
            " GROUP BY 1, 2 HAVING count(*) > 1) x"
        ).fetchone()[0]
        newest = conn.execute("SELECT max(d) FROM mkt.stock_waves").fetchone()[0]
    assert symbols >= 30 and total <= symbols * 12 + symbols  # ~12 weeks each, never more rows than weeks
    assert dup == 0
    assert newest == END


def test_screener_daily_written_with_jsonb_columns(test_url):
    import psycopg

    from horsemoon_analytics import db
    from horsemoon_analytics.screener import SCREENER_VERSION

    assert db.run_daily(test_url, end=END, days=5) == 0
    with psycopg.connect(test_url) as conn:
        n, days, bad_version = conn.execute(
            "SELECT count(*), count(DISTINCT d), count(*) FILTER (WHERE model_version <> %s)"
            " FROM mkt.screener_daily",
            (SCREENER_VERSION,),
        ).fetchone()
        scored, scored_days = conn.execute(
            "SELECT count(*), count(DISTINCT d) FROM mkt.scores_daily"
        ).fetchone()  # the module DB also holds the day an earlier test wrote
        row = conn.execute(
            "SELECT c, r1, jsonb_typeof(spark), jsonb_array_length(spark), jsonb_typeof(fails),"
            " jsonb_typeof(swings), band_breach FROM mkt.screener_daily WHERE symbol='HPG' AND d=%s",
            (END,),
        ).fetchone()
    assert n == scored > 0 and days == scored_days >= 5 and bad_version == 0
    assert row[0] == 20_600 and row[1] > 0
    assert row[2:6] == ("array", 21, "object", "array") and row[6] is False

    assert db.run_daily(test_url, end=END, days=5) == 0  # idempotent: the upsert leaves no duplicates
    with psycopg.connect(test_url) as conn:
        assert conn.execute("SELECT count(*) FROM mkt.screener_daily").fetchone()[0] == n


# --- factor library (task 1 of the AlphaCrafter work): panel load, validate, maintain ---------------

FACTOR_START = date(2025, 3, 3)  # ~190 sessions inside the 700 seeded ones
SEEDS = {
    "REV5": "-($close / ref($close, 5) - 1)",
    "MOM60": "$close / ref($close, 60) - 1",
    "ROC5": "ref($close, 5) / $close",
    "KMID": "($close - $open) / $open",
    "VMA5": "ts_mean($volume, 5) / ($volume + 0.000000000001)",
}


def _seed_wide(url):
    """make_inputs has 30 stocks, fewer than panel.MIN_SESSION_BARS (100) and too few for a session grid:
    add 80 more 3-letter stocks (Z00..Z79) with random-walk bars on the same dates."""
    import numpy as np
    import psycopg

    rng = np.random.default_rng(11)
    with psycopg.connect(url) as conn:
        q = "SELECT d FROM mkt.ohlcv_daily WHERE symbol='VNINDEX' ORDER BY d"
        dates = [r[0] for r in conn.execute(q)]
        assert len(dates) == 700
        copy = "COPY mkt.ohlcv_daily (symbol, d, o, h, l, c, v, value, source) FROM STDIN"
        syms = [f"Z{i:02d}" for i in range(80)]
        for sym in syms:  # before the COPY: a query on a connection with an open COPY never returns
            conn.execute(
                "INSERT INTO mkt.symbols (symbol, name, exchange, icb_l1, icb_l2, icb_l3, status,"
                " shares_out, free_float) VALUES (%s,%s,'HOSE','2000','2300','2350','listed',"
                "1000000000, 0.5)",
                (sym, f"Cong ty {sym}"),
            )
        with conn.cursor() as cur, cur.copy(copy) as cp:
            for sym in syms:
                c = (20_000 * np.cumprod(1 + rng.normal(0.0003, 0.015, len(dates)))).round(-1)
                v = rng.uniform(5e5, 3e6, len(dates)).round()
                for j, d in enumerate(dates):
                    row = (int(c[j]), int(c[j] * 1.01), int(c[j] * 0.99), int(c[j]), int(v[j]))
                    cp.write_row((sym, str(d), *row, int(v[j] * c[j]), "test"))
        conn.commit()


@pytest.fixture(scope="module")
def wide_url(test_url):
    _seed_wide(test_url)
    return test_url


@pytest.fixture
def five_seeds(monkeypatch):
    from horsemoon_analytics import factor_dsl, factor_library, factors_runner

    lib = {k: factor_dsl.parse(v) for k, v in SEEDS.items()}
    monkeypatch.setattr(factor_library, "library", lambda: lib)
    monkeypatch.setattr(factors_runner, "library", lambda: lib, raising=False)  # if imported by name
    return lib


def _scalar(url, sql, *args):
    import psycopg

    with psycopg.connect(url) as conn:
        return conn.execute(sql, args).fetchone()[0]


def test_panel_load_keeps_a_delisted_symbol_for_the_dates_it_traded(wide_url):
    import numpy as np
    import psycopg

    from horsemoon_analytics import panel

    with psycopg.connect(wide_url) as conn:
        conn.execute("UPDATE mkt.symbols SET status='delisted', delisted_at=%s WHERE symbol='Z00'", (END,))
        conn.commit()
        p = panel.load(conn, start=FACTOR_START, end=END)
    assert "Z00" in p.symbols and "VNINDEX" not in p.symbols
    i = p.symbols.index("Z00")
    assert np.isfinite(p.field("close")[i]).sum() > 100  # all its bars
    assert p.universe[i].sum() > 100  # status is not a filter: it is in the research universe
    assert p.bench.shape == p.dates.shape and np.isfinite(p.bench).all()


def test_factors_validate_writes_metrics_and_is_idempotent(wide_url, five_seeds):
    from horsemoon_analytics import FACTORS_VERSION, factors_runner

    lines: list[str] = []
    assert factors_runner.run_validate(wide_url, start=FACTOR_START, end=END, log=lines.append) == 0
    names = sorted(five_seeds)

    def counts():
        return tuple(
            _scalar(wide_url, f"SELECT count(*) FROM mkt.{t} WHERE {col} = ANY(%s)", names)
            for t, col in (("factors", "name"), ("factor_metrics", "factor"), ("factor_ic_daily", "factor"))
        )

    first = counts()
    assert first[0] == 5 and first[1] == 5 * 3 and first[2] > 5 * 3 * 50  # 3 horizons, daily IC rows
    assert {r[0] for r in _rows(wide_url, "SELECT DISTINCT horizon FROM mkt.factor_metrics")} == {5, 10, 20}
    wrong = "SELECT count(*) FROM mkt.factors WHERE factors_version <> %s"
    assert _scalar(wide_url, wrong, FACTORS_VERSION) == 0
    assert _scalar(wide_url, "SELECT count(*) FROM mkt.factors WHERE source <> 'seed'") == 0
    assert _scalar(wide_url, "SELECT count(*) FROM mkt.factors WHERE status = 'retired'") == 0
    assert any("survivorship" in line for line in lines)  # the report was printed

    run = _rows(wide_url, "SELECT status, rows FROM mkt.ingestion_runs WHERE job='factors_validate'")[-1]
    assert run[0] == "ok" and run[1] > 0

    assert factors_runner.run_validate(wide_url, start=FACTOR_START, end=END, log=lambda *_: None) == 0
    assert counts() == first  # upserts: no duplicates on a re-run
    assert _scalar(wide_url, "SELECT count(*) FROM mkt.ingestion_runs WHERE job='factors_validate'") == 2


def _rows(url, sql, *args):
    import psycopg

    with psycopg.connect(url) as conn:
        return conn.execute(sql, args).fetchall()


def test_factors_maintain_retires_a_failing_factor_and_keeps_its_history(wide_url):
    from horsemoon_analytics import factors_runner

    today = date(2026, 11, 12)
    old = date(2026, 1, 1)  # more than 90 days before `today`
    import psycopg

    with psycopg.connect(wide_url) as conn:
        for name, expr, validated in (
            ("NOISE", "$close * 0 + 1", old),  # constant: IC is NaN, so it can never pass
            ("OLDREV", "-($close / ref($close, 5) - 1)", old),
            ("FRESH", "-($close / ref($close, 5) - 1)", date(2026, 11, 2)),
        ):
            conn.execute(
                "INSERT INTO mkt.factors (name, expression, source, status, last_validated, factors_version)"
                " VALUES (%s,%s,'manual','active',%s,'0') ON CONFLICT (name) DO UPDATE SET status='active',"
                " last_validated=EXCLUDED.last_validated, retired_at=NULL, expression=EXCLUDED.expression",
                (name, expr, validated),
            )
        conn.execute(
            "INSERT INTO mkt.factor_metrics (factor, horizon, window_start, window_end, direction, accepted,"
            " validated_at, factors_version) VALUES ('NOISE', 5, %s, %s, 1, true, now(), '0')",
            (date(2024, 1, 1), date(2024, 12, 31)),
        )
        conn.commit()
    history = _scalar(wide_url, "SELECT count(*) FROM mkt.factor_metrics WHERE factor='NOISE'")

    lines: list[str] = []
    assert factors_runner.run_maintain(wide_url, today=today, log=lines.append) == 0

    rows = _rows(wide_url, "SELECT name, status, retired_at, last_validated FROM mkt.factors")
    status = {r[0]: r[1:] for r in rows}
    assert status["NOISE"][0] == "retired" and status["NOISE"][1] == today
    assert any("retired" in line and "NOISE" in line for line in lines)
    assert status["OLDREV"][0] == "retired" or status["OLDREV"][2] == today  # re-validated either way
    assert status["FRESH"] == ("active", None, date(2026, 11, 2))  # validated 10 days ago: not due
    assert _scalar(wide_url, "SELECT count(*) FROM mkt.factor_metrics WHERE factor='NOISE'") > history
    assert _scalar(wide_url, "SELECT count(*) FROM mkt.factor_metrics WHERE factor='FRESH'") == 0
    runs = _rows(wide_url, "SELECT status FROM mkt.ingestion_runs WHERE job='factors_maintain' ORDER BY id")
    assert runs[-1][0] == "ok"

    lines.clear()  # whatever is still active was validated today: nothing is due any more
    assert factors_runner.run_maintain(wide_url, today=today, log=lines.append) == 0
    assert any("nothing due" in line for line in lines)


# --- factor screener and portfolio backtest (task 2): pf_runner on the throwaway DB --------------------


def _pf_small():
    """Small Params (a walk-forward over the 700 seeded sessions in seconds) and permissive thresholds."""
    from horsemoon_analytics import pf_params
    from horsemoon_analytics.factor_eval import Thresholds

    p = pf_params.Params(
        train_sessions=150,
        test_sessions=60,
        step_sessions=60,
        holdout_sessions=80,
        min_test_sessions=40,
        suitability_sessions=60,
        paper_suitability_sessions=10,
        grid_top_k=(5,),
        grid_horizons=(5,),
        grid_schedule=((5, 5),),
    )
    return p, Thresholds(0, 0, 0, 0, 0, 0, 1)


@pytest.fixture
def pf_seeds(wide_url, five_seeds):
    """The five seed factors present in mkt.factors as candidates (the screen and the backtest read that
    table only: no fallback to the library). Inserted directly, so this does not depend on
    test_factors_validate having run first and does not add a factors_validate run to the books."""
    import psycopg

    from horsemoon_analytics import FACTORS_VERSION

    with psycopg.connect(wide_url) as conn:
        for name, expr in SEEDS.items():
            conn.execute(
                "INSERT INTO mkt.factors (name, expression, source, status, factors_version)"
                " VALUES (%s, %s, 'seed', 'candidate', %s) ON CONFLICT (name) DO NOTHING",
                (name, expr, FACTORS_VERSION),
            )
        conn.commit()
    return wide_url


def _pf_counts(url):
    return tuple(
        _scalar(url, f"SELECT count(*) FROM mkt.{t}")
        for t in (
            "market_info_daily",
            "factor_ensemble_daily",
            "portfolio_backtests",
            "portfolio_backtest_nav",
        )
    )


def _runs(url, job):
    return _scalar(url, "SELECT count(*) FROM mkt.ingestion_runs WHERE job = %s", job)


def test_factors_screen_stores_market_info_and_the_ensemble_and_is_idempotent(pf_seeds):
    from horsemoon_analytics import FACTORS_VERSION, pf_runner

    url = pf_seeds
    p, th = _pf_small()
    lines: list[str] = []
    assert pf_runner.run_screen(url, day=END, th=th, p=p, log=lines.append) == 0

    def counts():
        return (
            _scalar(url, "SELECT count(*) FROM mkt.market_info_daily WHERE d = %s", END),
            _scalar(url, "SELECT count(*) FROM mkt.factor_ensemble_daily WHERE d = %s", END),
        )

    info, ens = counts()
    assert info == 1 and 1 <= ens <= len(SEEDS)  # one horizon (grid_horizons=(5,)), at most one row per seed
    mi = _rows(url, "SELECT trend, regime_state, exposure_pct, factors_version FROM mkt.market_info_daily")[0]
    assert 0 < mi[0] < 1 and mi[3] == FACTORS_VERSION
    members = _rows(
        url,
        "SELECT horizon, factor, weight, direction, train_end, factors_version"
        " FROM mkt.factor_ensemble_daily WHERE d = %s",
        END,
    )
    # the screen reads every non-retired row of mkt.factors (earlier tests in this module add a few)
    known = {r[0] for r in _rows(url, "SELECT name FROM mkt.factors WHERE status <> 'retired'")}
    assert {m[0] for m in members} == {5} and {m[1] for m in members} <= known
    assert all(m[2] >= 0 and m[3] in (1, -1) and m[4] == END and m[5] == FACTORS_VERSION for m in members)
    total = sum(m[2] for m in members)
    assert total == pytest.approx(1.0, abs=1e-5) or total == 0
    fk = (
        "SELECT count(*) FROM mkt.factor_ensemble_daily e"
        " JOIN mkt.factors f ON f.name = e.factor WHERE e.d = %s"
    )
    assert _scalar(url, fk, END) == ens  # the foreign key holds
    assert lines, "the report is printed"

    run = _rows(
        url, "SELECT status, rows, error FROM mkt.ingestion_runs WHERE job='factors_screen' ORDER BY id"
    )[-1]
    assert run == ("ok", info + ens, None)

    assert pf_runner.run_screen(url, day=END, th=th, p=p, log=lambda *_: None) == 0
    assert counts() == (info, ens)  # upserts: no duplicates on a re-run
    assert _runs(url, "factors_screen") == 2

    # a stricter re-run on the same date accepts nothing: the earlier members are gone, not left behind
    strict = dataclasses.replace(th, rank_icir=50.0)
    assert pf_runner.run_screen(url, day=END, th=strict, p=p, log=lambda *_: None) == 1
    assert counts() == (1, 0)
    assert pf_runner.run_screen(url, day=END, th=th, p=p, log=lambda *_: None) == 0
    assert counts() == (info, ens)  # and the original set comes back


def test_factors_screen_on_a_sunday_fails_is_booked_and_writes_nothing(pf_seeds):
    from horsemoon_analytics import pf_runner

    url = pf_seeds
    p, th = _pf_small()
    sunday = END - timedelta(days=END.weekday() + 1)
    assert sunday.weekday() == 6
    before, runs = _pf_counts(url), _runs(url, "factors_screen")
    assert pf_runner.run_screen(url, day=sunday, th=th, p=p, log=lambda *_: None) == 1
    assert _pf_counts(url) == before
    assert _scalar(url, "SELECT count(*) FROM mkt.market_info_daily WHERE d = %s", sunday) == 0
    assert _runs(url, "factors_screen") == runs + 1
    status, error = _rows(
        url, "SELECT status, error FROM mkt.ingestion_runs WHERE job='factors_screen' ORDER BY id"
    )[-1]
    assert status == "failed" and error


def test_factors_backtest_dry_run_writes_nothing(pf_seeds):
    from horsemoon_analytics import pf_runner

    url = pf_seeds
    p, th = _pf_small()
    before, runs = _pf_counts(url), _runs(url, "factors_backtest")
    lines: list[str] = []
    assert pf_runner.run_backtest(url, dry_run=True, th=th, p=p, log=lines.append) == 0
    assert _pf_counts(url) == before  # nothing in portfolio_*, market_info_daily or the ensemble
    assert _runs(url, "factors_backtest") == runs  # and no run is booked
    out = "\n".join(lines)
    assert re.search(r"would write: 2 backtest rows, \d+ NAV rows", out)


_BT_COLS = (
    "SELECT id, kind, suitability_sessions, window_start, window_end, factors_version,"
    " jsonb_typeof(metrics -> 'portfolio'), jsonb_typeof(config), config ->> 'method_version',"
    " config ->> 'use_regime', metrics -> 'portfolio' -> 'information_ratio' IS NOT NULL"
    " FROM mkt.portfolio_backtests WHERE run_id = %s ORDER BY id"
)


def _last_backtest_run(url):
    return _rows(
        url, "SELECT id, status, rows, error FROM mkt.ingestion_runs WHERE job='factors_backtest' ORDER BY id"
    )[-1]


def _nav_by_backtest(url, bts):
    return {
        r[0]: r[1:]
        for r in _rows(
            url,
            "SELECT backtest_id, count(*), count(DISTINCT d), min(d), max(d), min(nav)"
            " FROM mkt.portfolio_backtest_nav WHERE backtest_id = ANY(%s) GROUP BY 1",
            [b[0] for b in bts],
        )
    }


def test_factors_backtest_stores_two_variant_rows_with_method_version_2_and_no_holdout(pf_seeds):
    from horsemoon_analytics import FACTORS_VERSION, pf_runner

    url = pf_seeds
    p, th = _pf_small()
    old_ids = {r[0] for r in _rows(url, "SELECT id FROM mkt.portfolio_backtests")}
    lines: list[str] = []
    assert pf_runner.run_backtest(url, th=th, p=p, log=lines.append) == 0

    run_id, status, rows, error = _last_backtest_run(url)
    assert (status, error) == ("ok", None)
    bts = _rows(url, _BT_COLS, run_id)
    assert len(bts) == 2 and not {b[0] for b in bts} & old_ids
    assert {b[1] for b in bts} == {"walk_forward"}  # no hold-out row without --holdout
    assert {b[2] for b in bts} == {
        p.suitability_sessions
    }  # one suitability window; the variant is the config
    assert {b[9] for b in bts} == {"false", "true"}  # config.use_regime: full exposure and regime-scaled
    assert all(b[8] == "2" for b in bts)  # config.method_version
    assert all(b[5] == FACTORS_VERSION and b[6] == "object" and b[7] == "object" for b in bts)
    assert all(b[10] for b in bts)  # the active metrics (information ratio) are stored

    nav = _nav_by_backtest(url, bts)
    assert set(nav) == {b[0] for b in bts}
    for bid, _, _, start, end, *_ in bts:  # id, kind, suitability_sessions, window_start, window_end, …
        n, distinct, lo, hi, lowest = nav[bid]
        assert n == distinct and (lo, hi) == (start, end) and lowest > 0
        assert hi < END  # the last sessions are the hold-out span, which was not run
    assert nav[bts[0][0]][0] == nav[bts[1][0]][0] > 0  # both variants cover the same sessions
    assert rows == 2 + sum(v[0] for v in nav.values())  # the run books every row it wrote
    assert any("survivorship" in line.lower() for line in lines)


def test_factors_backtest_with_holdout_stores_four_rows(pf_seeds):
    from horsemoon_analytics import pf_runner

    url = pf_seeds
    p, th = _pf_small()
    assert pf_runner.run_backtest(url, th=th, p=p, holdout=True, log=lambda *_: None) == 0

    run_id, status, rows, error = _last_backtest_run(url)
    assert (status, error) == ("ok", None)
    bts = _rows(url, _BT_COLS, run_id)
    assert len(bts) == 4
    assert sorted((b[1], b[9]) for b in bts) == [
        ("holdout", "false"),
        ("holdout", "true"),
        ("walk_forward", "false"),
        ("walk_forward", "true"),
    ]
    assert all(b[8] == "2" and b[2] == p.suitability_sessions for b in bts)
    nav = _nav_by_backtest(url, bts)
    for bid, kind, _, start, end, *_ in bts:  # id, kind, suitability_sessions, window_start, window_end, …
        n, distinct, lo, hi, _lowest = nav[bid]
        assert n == distinct and (lo, hi) == (start, end)
        if kind == "holdout":
            assert n == p.holdout_sessions and hi == END
    walk = [b for b in bts if b[1] == "walk_forward"]
    hold = [b for b in bts if b[1] == "holdout"]
    assert max(w[4] for w in walk) < min(h[3] for h in hold)  # the hold-out comes after the tuned folds
    assert rows == 4 + sum(v[0] for v in nav.values())


def test_factors_backtest_leaves_a_task_2_row_without_method_version_untouched(pf_seeds):
    import psycopg

    from horsemoon_analytics import pf_runner

    url = pf_seeds
    p, th = _pf_small()
    snap = (
        "SELECT b.id, b.run_id, b.kind, b.suitability_sessions, b.window_start, b.window_end,"
        " b.config::text, b.metrics::text, count(n.d), sum(n.nav) FROM mkt.portfolio_backtests b"
        " LEFT JOIN mkt.portfolio_backtest_nav n ON n.backtest_id = b.id GROUP BY b.id ORDER BY b.id"
    )
    with psycopg.connect(url) as conn:  # a row as task 2 wrote it: no method_version in its config
        legacy_id = conn.execute(
            "INSERT INTO mkt.portfolio_backtests (run_id, kind, suitability_sessions, window_start,"
            " window_end, config, metrics, factors_version) VALUES (%s, 'holdout', 250, %s, %s,"
            " '{\"folds\": []}', '{\"portfolio\": {}}', '1.0.0') RETURNING id",
            (999_999_999, date(2024, 1, 2), date(2024, 1, 3)),
        ).fetchone()[0]
        conn.execute(
            "INSERT INTO mkt.portfolio_backtest_nav (backtest_id, d, nav) VALUES (%s, %s, 1.5)",
            (legacy_id, date(2024, 1, 2)),
        )
        conn.commit()
    try:
        before = _rows(url, snap)
        assert pf_runner.run_backtest(url, th=th, p=p, log=lambda *_: None) == 0
        after = _rows(url, snap)
        assert after[: len(before)] == before  # the task 2 row and its NAV are exactly as they were
        assert any(r[0] == legacy_id for r in after[: len(before)])
        assert (
            _scalar(
                url,
                "SELECT config ->> 'method_version' FROM mkt.portfolio_backtests WHERE id = %s",
                legacy_id,
            )
            is None
        )
        assert len(after) == len(before) + 2
    finally:
        with psycopg.connect(url) as conn:
            conn.execute("DELETE FROM mkt.portfolio_backtests WHERE id = %s", (legacy_id,))  # NAV cascades
            conn.commit()


def test_factors_backtest_second_run_adds_rows_and_leaves_the_old_ones(pf_seeds):
    from horsemoon_analytics import pf_runner

    url = pf_seeds
    p, th = _pf_small()
    snap = (
        "SELECT b.id, b.run_id, b.kind, b.suitability_sessions, b.window_start, b.window_end,"
        " b.config::text, b.metrics::text, count(n.d), sum(n.nav) FROM mkt.portfolio_backtests b"
        " LEFT JOIN mkt.portfolio_backtest_nav n ON n.backtest_id = b.id GROUP BY b.id ORDER BY b.id"
    )
    assert pf_runner.run_backtest(url, th=th, p=p, log=lambda *_: None) == 0
    before = _rows(url, snap)
    assert len(before) >= 2
    assert pf_runner.run_backtest(url, th=th, p=p, log=lambda *_: None) == 0
    after = _rows(url, snap)
    assert after[: len(before)] == before  # the old ids, runs, metrics and NAV rows are untouched
    new = after[len(before) :]
    assert len(new) == 2 and min(r[0] for r in new) > max(r[0] for r in before)
    assert {r[1] for r in new}.isdisjoint({r[1] for r in before}) and len({r[1] for r in new}) == 1
    assert [r[2:6] for r in sorted(new)] == [r[2:6] for r in sorted(before[-2:])]  # same windows again
    assert _runs(url, "factors_backtest") >= 2


# --- factor cycle and job queue (task 3): factor_cycle and jobs on the throwaway DB ----------------------


def _sessions(url):
    return [r[0] for r in _rows(url, "SELECT d FROM mkt.ohlcv_daily WHERE symbol='VNINDEX' ORDER BY d")]


def _store_frozen(url, p, th):
    """A stored walk-forward run that ends 5 sessions before the last one: the paper days come after it.
    Returns (run id, backtest ids, panel_end)."""
    from horsemoon_analytics import pf_runner

    dates = _sessions(url)
    assert dates[-1] == END
    assert pf_runner.run_backtest(url, end=dates[-6], th=th, p=p, log=lambda *_: None) == 0
    run_id = _last_backtest_run(url)[0]
    ids = [
        r[0]
        for r in _rows(url, "SELECT id FROM mkt.portfolio_backtests WHERE run_id = %s ORDER BY id", run_id)
    ]
    assert len(ids) == 2
    panel_end = _scalar(
        url, "SELECT (config ->> 'panel_end')::date FROM mkt.portfolio_backtests WHERE id = %s", ids[0]
    )
    return run_id, ids, panel_end


def test_factor_cycle_runs_once_per_session_under_the_lock_and_writes_the_paper_book(pf_seeds, monkeypatch):
    import psycopg

    from horsemoon_analytics import FACTORS_VERSION, factor_cycle, factors_runner, pf_runner

    url = pf_seeds
    p, th = _pf_small()
    _, bts, panel_end = _store_frozen(url, p, th)
    dates = _sessions(url)
    day1, day2 = dates[-3], dates[-1]
    assert panel_end < day1

    miner_calls: list[dict] = []

    def miner(*a, **k):
        miner_calls.append(k)
        return 0

    monkeypatch.setattr(factors_runner, "run_maintain", miner)  # the library state is not under test here

    def no_backtest(*a, **k):
        raise AssertionError("the cycle must never run the heavy backtest")

    monkeypatch.setattr(pf_runner, "run_backtest", no_backtest)

    bt_count = _scalar(url, "SELECT count(*) FROM mkt.portfolio_backtests")
    runs = {j: _runs(url, j) for j in ("factors_cycle", "factors_screen", "factors_trade")}

    def cycle(day):
        return factor_cycle.run_cycle(url, day=day, p=p, th=th, log=lambda *_: None)

    assert cycle(day1) == 0
    assert cycle(day2) == 0

    assert [k.get("today") for k in miner_calls] == [day1, day2]
    assert (
        _scalar(url, "SELECT count(*) FROM mkt.portfolio_backtests") == bt_count
    )  # the cycle stores no backtest
    for job, before in runs.items():
        assert _runs(url, job) == before + 2, job

    cycles = _rows(
        url,
        "SELECT d, status, attempts, model_version, factors_version, method_version,"
        " jsonb_typeof(fingerprint), finished_at IS NOT NULL, error, run_id"
        " FROM mkt.factor_cycles ORDER BY d",
    )
    assert [c[0] for c in cycles] == [day1, day2]
    for c in cycles:
        assert c[1] == "ok" and c[2] == 1 and c[8] is None and c[7]
        assert c[3] and c[4] == FACTORS_VERSION and c[5] == 2 and c[6] == "object"
        assert _rows(url, "SELECT job, status FROM mkt.ingestion_runs WHERE id = %s", c[9]) == [
            ("factors_cycle", "ok")
        ]

    paper = _rows(
        url,
        "SELECT backtest_id, d, nav, ew_nav, bench_nav FROM mkt.paper_book_daily"
        " WHERE backtest_id = ANY(%s) ORDER BY backtest_id, d",
        bts,
    )
    held = dates[-3:]  # the book is a daily series: the session between the two cycles is held too
    assert [(r[0], r[1]) for r in paper] == [(b, d) for b in bts for d in held]  # both books, every session
    assert all(r[2] > 0 for r in paper)
    assert all(r[2] == p.nav0 for r in paper if r[1] == day1)  # a book starts at nav0 on its first cycle day

    # the same session again is a no-op: nothing is booked or written
    snap = (
        _scalar(url, "SELECT count(*) FROM mkt.factor_cycles"),
        _scalar(url, "SELECT count(*) FROM mkt.paper_book_daily"),
        *(_runs(url, j) for j in runs),
    )
    assert cycle(day2) == 0
    assert (
        _scalar(url, "SELECT count(*) FROM mkt.factor_cycles"),
        _scalar(url, "SELECT count(*) FROM mkt.paper_book_daily"),
        *(_runs(url, j) for j in runs),
    ) == snap
    assert len(miner_calls) == 2

    # a lock held by another connection: the cycle skips, exits 0 and books nothing
    with psycopg.connect(url) as conn:
        conn.execute("DELETE FROM mkt.factor_cycles WHERE d = %s", (day2,))
        conn.execute("DELETE FROM mkt.paper_book_daily WHERE d = %s", (day2,))
        conn.commit()
    key = factor_cycle.LOCK_KEY
    args = key if isinstance(key, tuple) else (key,)
    marks = ", ".join(["%s"] * len(args))
    with psycopg.connect(url, autocommit=True) as holder:
        holder.execute(f"SELECT pg_advisory_lock({marks})", args)
        try:
            before_runs = _runs(url, "factors_cycle")
            assert cycle(day2) == 0
            assert _scalar(url, "SELECT count(*) FROM mkt.factor_cycles WHERE d = %s", day2) == 0
            assert _runs(url, "factors_cycle") == before_runs
            assert len(miner_calls) == 2
        finally:
            holder.execute(f"SELECT pg_advisory_unlock({marks})", args)

    assert cycle(day2) == 0  # the lock is free again: the session is done, with the book re-extended
    assert _scalar(url, "SELECT status FROM mkt.factor_cycles WHERE d = %s", day2) == "ok"
    assert _scalar(url, "SELECT count(*) FROM mkt.paper_book_daily WHERE d = %s", day2) == 2
    assert _scalar(url, "SELECT count(*) FROM mkt.portfolio_backtests") == bt_count


JOB_PARAMS = {
    "start": "2025-03-03",
    "nav": 100_000_000,
    "grid_top_k": [5],
    "grid_schedule": [[5, 5]],
    "suitability_sessions": 60,
    "max_factors": 5,
}


@pytest.fixture
def jobs_db(test_url):
    """A clean app.jobs and two users who may own jobs."""
    import psycopg

    with psycopg.connect(test_url) as conn:
        conn.execute("DELETE FROM app.jobs")
        for uid in ("u-jobs-1", "u-jobs-2"):
            conn.execute(
                "INSERT INTO app.users (id, name, email) VALUES (%s, %s, %s) ON CONFLICT (id) DO NOTHING",
                (uid, uid, f"{uid}@example.test"),
            )
        conn.commit()
    return test_url


def test_jobs_claim_once_reclaim_after_lease_expiry_and_cap_attempts(jobs_db):
    import psycopg

    from horsemoon_analytics import jobs

    url = jobs_db
    with psycopg.connect(url) as a, psycopg.connect(url) as b:
        jobs.enqueue(a, "u-jobs-1", "custom_backtest", JOB_PARAMS)
        a.commit()
        with pytest.raises(Exception, match="already has an active job"):  # one active job per owner
            jobs.enqueue(a, "u-jobs-1", "custom_backtest", JOB_PARAMS)
        a.rollback()
        with pytest.raises(ValueError):  # params are validated before anything is stored
            jobs.enqueue(a, "u-jobs-2", "custom_backtest", {**JOB_PARAMS, "end": "2026-01-01"})
        a.rollback()
        assert _scalar(url, "SELECT count(*) FROM app.jobs") == 1

        first = jobs.claim(a)  # two connections claiming at the same time get one job between them
        second = jobs.claim(b)
        assert (first is None) != (second is None)
        a.commit()
        b.commit()
    job_id = _scalar(url, "SELECT id FROM app.jobs")
    status, attempts, lease = _rows(url, "SELECT status, attempts, lease_until > now() FROM app.jobs")[0]
    assert (status, attempts, lease) == ("running", 1, True)

    def expire():
        with psycopg.connect(url) as c:
            c.execute(
                "UPDATE app.jobs SET lease_until = now() - interval '1 minute' WHERE id = %s", (job_id,)
            )
            c.commit()

    expire()  # the worker died: after the lease the job is claimed again
    with psycopg.connect(url) as c:
        again = jobs.claim(c)
        c.commit()
    assert again is not None
    assert _rows(url, "SELECT status, attempts FROM app.jobs WHERE id = %s", job_id) == [("running", 2)]

    expire()  # attempts are exhausted (max_attempts = 2): no third claim, the sweep fails it
    with psycopg.connect(url) as c:
        assert jobs.claim(c) is None
        jobs.sweep(c)
        c.commit()
    status, attempts, error = _rows(
        url, "SELECT status, attempts, error FROM app.jobs WHERE id = %s", job_id
    )[0]
    assert (status, attempts) == ("failed", 2)

    with psycopg.connect(url) as c:  # a failed job no longer blocks its owner
        jobs.enqueue(c, "u-jobs-1", "custom_backtest", JOB_PARAMS)
        c.commit()


def test_jobs_work_once_stores_the_result_on_the_row_and_no_backtest(jobs_db, monkeypatch):
    import inspect

    import psycopg

    from horsemoon_analytics import jobs, pf_runner

    url = jobs_db
    p, th = _pf_small()
    _, _, panel_end = _store_frozen(url, p, th)

    real = pf_runner._backtest
    seen: list[dict] = []

    def small_backtest(*a, **k):  # the seeded history is short: run the job on the small Params
        bound = inspect.signature(real).bind(*a, **k)
        bound.apply_defaults()
        seen.append(dict(bound.arguments))
        bound.arguments["p"], bound.arguments["th"] = p, th
        return real(*bound.args, **bound.kwargs)

    monkeypatch.setattr(pf_runner, "_backtest", small_backtest)

    with psycopg.connect(url) as conn:
        jobs.enqueue(conn, "u-jobs-2", "custom_backtest", JOB_PARAMS)
        conn.commit()
    bt_count = _scalar(url, "SELECT count(*) FROM mkt.portfolio_backtests")
    nav_count = _scalar(url, "SELECT count(*) FROM mkt.portfolio_backtest_nav")

    jobs.work_once(url, lambda *_: None)

    status, attempts, error, kind, has_result, finished = _rows(
        url,
        "SELECT status, attempts, error, jsonb_typeof(result), length(result::text) > 2,"
        " finished_at IS NOT NULL FROM app.jobs WHERE owner_id = 'u-jobs-2'",
    )[0]
    assert (status, attempts, error) == ("ok", 1, None)
    assert kind == "object" and has_result and finished
    assert _scalar(url, "SELECT count(*) FROM mkt.portfolio_backtests") == bt_count  # never stored there
    assert _scalar(url, "SELECT count(*) FROM mkt.portfolio_backtest_nav") == nav_count
    assert len(seen) == 1 and seen[0]["end"] == panel_end and seen[0]["holdout"] is False
