"""Postgres I/O for the analytics role (hm_analytics, ANALYTICS_DATABASE_URL).

Reads mkt inputs into `pipeline.Inputs`, writes `pipeline.Outputs` with idempotent upserts
(COPY into a temp table, then INSERT … ON CONFLICT), and books every run in mkt.ingestion_runs.
Only rows this job owns are ever deleted: its own signals in the window and the superseded
row of the current, still open week in sector_waves.
"""

from __future__ import annotations

import os
import sys
import time
from datetime import date, timedelta

import numpy as np
import psycopg
from psycopg.types.json import Jsonb

from horsemoon_common.enums import Verdict

from . import MODEL_VERSION
from .pipeline import (
    INDEX_CODE,
    SIGNAL_TYPES,
    Bars,
    CorporateAction,
    Flows,
    Inputs,
    NewsItem,
    Outputs,
    RatioRow,
    SymbolInfo,
    _ts,
    compute,
    exit_code,
)

HISTORY_START = date(2019, 1, 1)  # fixed, so sector index levels (base 100) do not drift run to run
JOB = "analytics_daily"
SOURCE = "analytics"


def url_from_env(var: str = "ANALYTICS_DATABASE_URL") -> str:
    url = os.environ.get(var)
    if not url:
        raise SystemExit(f"{var} is not set (infra/.env)")
    return url


def _arr(xs, dtype=float) -> np.ndarray:
    return np.array([np.nan if x is None else x for x in xs], dtype=dtype)


def _dates(xs) -> np.ndarray:
    return np.array(xs, dtype="datetime64[D]")


def window_start(conn: psycopg.Connection, end: date, days: int) -> date | None:
    row = conn.execute(
        "SELECT min(d) FROM (SELECT DISTINCT d FROM mkt.ohlcv_daily WHERE d <= %s"
        " ORDER BY d DESC LIMIT %s) w",
        (end, max(days, 1)),
    ).fetchone()
    return row[0] if row else None


def latest_session(conn: psycopg.Connection) -> date | None:
    return conn.execute("SELECT max(d) FROM mkt.ohlcv_daily").fetchone()[0]


def load_inputs(
    conn: psycopg.Connection,
    *,
    end: date,
    days: int = 1,
    sessions: int | None = None,
) -> Inputs:
    """Everything the pipeline needs up to `end`. Bars start `sessions` sessions back, or at
    HISTORY_START. Inputs for the whole universe are loaded even when only some symbols are scored
    (ranks and sector indices are cross-sectional)."""
    start = (window_start(conn, end, sessions) if sessions else None) or HISTORY_START
    win0 = window_start(conn, end, days) or end
    symbols = {
        r[0]: SymbolInfo(
            r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7], r[8], None if r[9] is None else float(r[9])
        )
        for r in conn.execute(
            "SELECT symbol, name, exchange, icb_l1, icb_l2, icb_l3, sector_code, status, shares_out,"
            " free_float"
            " FROM mkt.symbols"
        )
    }
    bars: dict[str, Bars] = {}
    for r in conn.execute(
        "SELECT symbol, array_agg(d ORDER BY d), array_agg(o ORDER BY d), array_agg(h ORDER BY d),"
        " array_agg(l ORDER BY d), array_agg(c ORDER BY d), array_agg(v ORDER BY d),"
        " array_agg(value ORDER BY d)"
        " FROM mkt.ohlcv_daily WHERE d BETWEEN %s AND %s AND (symbol = %s OR symbol IN (SELECT symbol FROM"
        " mkt.symbols)) GROUP BY symbol",
        (start, end, INDEX_CODE),
    ):
        bars[r[0]] = Bars(_dates(r[1]), *(_arr(x) for x in r[2:]))
    flows: dict[str, Flows] = {}
    for r in conn.execute(
        "SELECT symbol, array_agg(d ORDER BY d), array_agg(foreign_net_val ORDER BY d),"
        " array_agg(prop_net_val ORDER BY d) FROM mkt.flows_daily WHERE d BETWEEN %s AND %s GROUP BY symbol",
        (win0 - timedelta(days=45), end),
    ):
        flows[r[0]] = Flows(_dates(r[1]), _arr(r[2]), _arr(r[3]))
    ratios: dict[str, list[RatioRow]] = {}
    has_pub = conn.execute(
        "SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'mkt'"
        " AND table_name = 'ratios_quarterly' AND column_name = 'published_at')"
    ).fetchone()[0]  # added by 0005 (WS-A); older databases fall back to quarter end + 45 days
    pub = "published_at" if has_pub else "NULL::date"
    for r in conn.execute(
        f"SELECT symbol, period, pe, pb, roe, eps, eps_yoy, rev_yoy, debt_equity, {pub}"
        " FROM mkt.ratios_quarterly ORDER BY symbol, period"
    ):
        vals = (None if x is None else float(x) for x in r[2:9])
        ratios.setdefault(r[0], []).append(RatioRow(r[1], *vals, published_at=r[9]))
    news = None
    if conn.execute("SELECT EXISTS (SELECT 1 FROM mkt.news)").fetchone()[0]:
        news = [
            NewsItem(r[0], r[1], r[2], None if r[3] is None else float(r[3]), r[4])
            for r in conn.execute(
                "SELECT ns.symbol, (n.published_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, n.title,"
                " n.sentiment,"
                " n.impact FROM mkt.news n JOIN mkt.news_symbols ns ON ns.news_id = n.id"
                " WHERE n.published_at >= %s AND n.published_at < %s",
                (win0 - timedelta(days=31), end + timedelta(days=1)),
            )
        ]
    actions = None
    if conn.execute("SELECT EXISTS (SELECT 1 FROM mkt.corporate_actions)").fetchone()[0]:
        actions = [
            CorporateAction(r[0], r[1], r[2], None if r[3] is None else float(r[3]), r[4])
            for r in conn.execute(
                "SELECT symbol, ex_date, type, ratio, cash FROM mkt.corporate_actions"
                " WHERE ex_date BETWEEN %s AND %s",
                (win0, end + timedelta(days=31)),
            )
        ]
    names = {r[0]: r[1] for r in conn.execute("SELECT code, name_vi FROM mkt.sectors")}
    prev = {
        r[0]: Verdict(r[1])
        for r in conn.execute(
            "SELECT symbol, verdict FROM mkt.scores_daily WHERE verdict IS NOT NULL"
            " AND model_version = %s AND"
            " d = (SELECT max(d) FROM mkt.scores_daily WHERE d < %s AND model_version = %s)",
            (MODEL_VERSION, win0, MODEL_VERSION),
        )
    }
    return Inputs(symbols, bars, flows, ratios, news, actions, names, prev)


# --- writes --------------------------------------------------------------------------------------
TABLES = {  # output attr → (table, key columns, columns)
    "indicators": (
        "indicators_daily",
        ("symbol", "d"),
        (
            "symbol",
            "d",
            "ma20",
            "ma50",
            "ma200",
            "rsi14",
            "macd",
            "macd_sig",
            "atr14",
            "vol_ratio20",
            "rs_rating",
            "base_depth",
            "pivot",
            "rs_mom",
            "dryup",
            "udv50",
            "tightness",
            "beta252",
            "ma50_slope10",
            "ma200_slope20",
            "base_status",
            "breakout_date",
            "value20",
        ),
    ),
    "scores": (
        "scores_daily",
        ("symbol", "d"),
        (
            "symbol",
            "d",
            "tech",
            "fund",
            "flow",
            "macro",
            "news",
            "risk",
            "convergence",
            "early_score",
            "verdict",
            "stage",
            "flags",
            "plan",
            "rationale",
            "model_version",
            "rs_ratio",
            "rs_momentum",
            "vol_x",
            "pivot_dist",
        ),
    ),
    "sector_waves": (
        "sector_waves",
        ("sector_code", "d"),
        (
            "sector_code",
            "d",
            "rs_ratio",
            "rs_momentum",
            "phase",
            "score",
            "delta",
            "share",
            "index_value",
            "index_change",
            "foreign_net",
            "prop_net",
            "level",
            "members",
        ),
    ),
    "stock_waves": (
        "stock_waves",
        ("symbol", "d"),
        ("symbol", "d", "rs_ratio", "rs_momentum", "phase"),
    ),
    "regime": (
        "market_regime",
        ("d",),
        ("d", "state", "exposure_pct", "distribution_days", "breadth", "rationale"),
    ),
    "breadth": (
        "market_breadth",
        ("d", "exchange"),
        ("d", "exchange", "adv", "dec", "unch", "ceil", "floor", "above_ma50", "new_high", "new_low"),
    ),
    "brief": ("market_brief", ("d",), ("d", "lines", "model_version")),
    "screener": (
        "screener_daily",
        ("symbol", "d"),
        (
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
        ),
    ),
}
JSON_COLS = {"plan", "rationale", "lines", "spark", "fails", "swings", "holdings", "orders", "targets"}
# A backfill row without rationale must not wipe the one written on its own day; weeks older than the
# loaded flow window must keep the foreign/prop sums an earlier run wrote.
KEEP_OLD = {"rationale", "foreign_net", "prop_net"}
# market-wide rows, skipped for --symbols runs
MARKET = {"sector_waves", "regime", "breadth", "brief", "screener"}


def _val(col: str, v):
    if col in JSON_COLS:
        return None if v is None else Jsonb(v)
    return v


def _upsert(
    conn: psycopg.Connection, table: str, keys: tuple[str, ...], cols: tuple[str, ...], rows: list[dict]
) -> int:
    if not rows:
        return 0
    tmp = f"tmp_{table}"
    collist = ", ".join(cols)
    conn.execute(f"CREATE TEMP TABLE {tmp} (LIKE mkt.{table}) ON COMMIT DROP")
    with conn.cursor() as cur, cur.copy(f"COPY {tmp} ({collist}) FROM STDIN") as cp:
        for r in rows:
            cp.write_row([_val(c, r.get(c)) for c in cols])
    sets = ", ".join(
        f"{c} = COALESCE(EXCLUDED.{c}, mkt.{table}.{c})" if c in KEEP_OLD else f"{c} = EXCLUDED.{c}"
        for c in cols
        if c not in keys
    )
    conn.execute(
        f"INSERT INTO mkt.{table} ({collist}) SELECT {collist} FROM {tmp}"
        f" ON CONFLICT ({', '.join(keys)}) DO UPDATE SET {sets}"
    )
    conn.execute(f"DROP TABLE {tmp}")
    return len(rows)


def write_outputs(
    conn: psycopg.Connection, out: Outputs, *, symbols: tuple[str, ...] | None = None
) -> dict[str, int]:
    counts: dict[str, int] = {}
    for attr, (table, keys, cols) in TABLES.items():
        if out.partial and attr in MARKET:
            continue
        counts[table] = _upsert(conn, table, keys, cols, getattr(out, attr))
    if out.days and not out.partial:
        # One row per sector and week: the latest session written wins over earlier days of that week.
        conn.execute(
            "DELETE FROM mkt.sector_waves a USING mkt.sector_waves b WHERE a.sector_code = b.sector_code"
            " AND date_trunc('week', a.d) = date_trunc('week', b.d) AND a.d < b.d"
        )
    if out.days:
        # Same for tickers; per-symbol rows are valid on --symbols runs, so only those symbols are touched.
        conn.execute(
            "DELETE FROM mkt.stock_waves a USING mkt.stock_waves b WHERE a.symbol = b.symbol"
            " AND date_trunc('week', a.d) = date_trunc('week', b.d) AND a.d < b.d"
            + (" AND a.symbol = ANY(%s)" if symbols else ""),
            [list(symbols)] if symbols else None,
        )
        end = out.days[-1]
        params: list = [list(SIGNAL_TYPES), _ts(out.days[0]), _ts(end)]
        sym_filter = ""
        if symbols:
            sym_filter = " AND symbol = ANY(%s)"
            params.append(list(symbols))
        conn.execute(
            "DELETE FROM mkt.signals WHERE type = ANY(%s) AND payload->>'source' = 'analytics'"
            f" AND ts BETWEEN %s AND %s{sym_filter}",
            params,
        )
        with conn.cursor() as cur:
            cur.executemany(
                "INSERT INTO mkt.signals (symbol, ts, type, payload) VALUES (%s, %s, %s, %s)",
                [(s["symbol"], s["ts"], s["type"], Jsonb(s["payload"])) for s in out.signals],
            )
        counts["signals"] = len(out.signals)
    return counts


INPUT_JOBS = ("eod_bars", "eod_bars_close", "flows_daily")
WATCH_MAX_DAYS = 10  # sessions one catch-up run recomputes at most


def pending_days(conn: psycopg.Connection) -> int:
    """Sessions to recompute now: 0 unless an ingest job loaded rows after the last analytics run
    started. Covers every session since the last regime row, so a stopped pipeline catches up."""
    newer, behind = conn.execute(
        """
        SELECT (SELECT max(finished_at) FROM mkt.ingestion_runs
                 WHERE job = ANY(%s) AND finished_at IS NOT NULL AND rows > 0)
               > COALESCE((SELECT max(started_at) FROM mkt.ingestion_runs WHERE job = %s), '-infinity'),
               (SELECT count(DISTINCT d) FROM mkt.ohlcv_daily
                 WHERE d > COALESCE((SELECT max(d) FROM mkt.market_regime), '-infinity'))
        """,
        (list(INPUT_JOBS), JOB),
    ).fetchone()
    if not newer:
        return 0
    return min(max(int(behind or 0), 1), WATCH_MAX_DAYS)


def watch(url: str, *, every: float = 120.0, log=print) -> int:  # pragma: no cover - wall-clock loop
    """Run the daily job whenever ingest has loaded new bars or flows (`hm-analytics watch`)."""
    log(f"analytics: watching ingest runs every {every:.0f}s")
    while True:
        try:
            with psycopg.connect(url) as conn:
                days = pending_days(conn)
            if days:
                run_daily(url, days=days, log=log)
            from . import factor_cycle  # lazy: factor_cycle imports this module

            factor_cycle.tick(url, log)
        except Exception as e:  # e.g. Postgres restarting: keep watching
            print(f"analytics watch: {type(e).__name__}: {e}", file=sys.stderr)
        time.sleep(every)


def _start_run(conn: psycopg.Connection, job: str) -> int:
    rid = conn.execute(
        "INSERT INTO mkt.ingestion_runs (job, source) VALUES (%s, %s) RETURNING id", (job, SOURCE)
    ).fetchone()[0]
    conn.commit()
    return rid


def _finish_run(conn: psycopg.Connection, rid: int, rows: int, error: str | None) -> None:
    conn.execute(
        "UPDATE mkt.ingestion_runs SET finished_at = now(), rows = %s, status = %s, error = %s WHERE id = %s",
        (rows, "failed" if error else "ok", error, rid),
    )
    conn.commit()


def _book_failure(url: str, conn: psycopg.Connection, rid: int, error: str) -> None:
    try:
        conn.rollback()
        _finish_run(conn, rid, 0, error)
    except Exception:  # connection is gone: book on a fresh one
        try:
            with psycopg.connect(url) as fresh:
                _finish_run(fresh, rid, 0, error)
        except Exception as e2:
            print(f"analytics: could not book run {rid} as failed: {e2}", file=sys.stderr)


def run_daily(
    url: str,
    *,
    end: date | None = None,
    days: int = 1,
    symbols: tuple[str, ...] | None = None,
    job: str = JOB,
    log=print,
) -> int:
    """Load → compute → write → book the run. Exit code 1 when any output table got zero rows."""
    with psycopg.connect(url) as conn:
        rid = _start_run(conn, job)
        try:
            t0 = time.monotonic()
            end = end or latest_session(conn)
            if end is None:
                _finish_run(conn, rid, 0, "mkt.ohlcv_daily is empty")
                log("analytics: mkt.ohlcv_daily is empty")
                return 1
            inputs = load_inputs(conn, end=end, days=days)
            t1 = time.monotonic()
            out = compute(inputs, end=end, days=days, symbols=symbols)
            t2 = time.monotonic()
            counts = write_outputs(conn, out, symbols=symbols)
            conn.commit()
            total = sum(counts.values())
            error = "; ".join(f"{k}: {v}" for k, v in out.missing.items()) or None
            _finish_run(conn, rid, total, error)
        except BaseException as e:  # book the failure (even on Ctrl-C/SIGTERM), then surface it
            _book_failure(url, conn, rid, f"{type(e).__name__}: {e}"[:2000])
            print(f"analytics failed: {e!r}", file=sys.stderr)
            raise
        # Outside the try: a broken stdout after commit must not re-book a finished run as failed.
        log(
            f"analytics {job} end={end} days={len(out.days)} symbols={len(inputs.symbols)} "
            f"bars={len(inputs.bars)} load={t1 - t0:.1f}s compute={t2 - t1:.1f}s"
            f" write={time.monotonic() - t2:.1f}s"
        )
        for k, v in counts.items():
            log(f"  {k:18} {v}")
        for note in out.notes:
            log(f"  note: {note}")
        for k, v in out.missing.items():
            log(f"  ZERO ROWS {k}: {v}")
        return exit_code(out)
