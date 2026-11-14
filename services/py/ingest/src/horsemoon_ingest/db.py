"""Postgres write layer for the ingest role: mkt tables, idempotent upserts, run bookkeeping."""

from __future__ import annotations

import os
from collections.abc import Iterable, Sequence
from datetime import date, datetime

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import Insert, insert

from horsemoon_common.models import OhlcvBar, Symbol

_md = sa.MetaData(schema="mkt")
T, N, INT, B, D, F, TS = (
    sa.Text,
    sa.Numeric,
    sa.Integer,
    sa.BigInteger,
    sa.Date,
    sa.Float,
    sa.DateTime(timezone=True),
)

symbols = sa.Table(
    "symbols",
    _md,
    sa.Column("symbol", T, primary_key=True),
    sa.Column("name", T, nullable=False),
    sa.Column("exchange", T, nullable=False),
    sa.Column("icb_l1", T),
    sa.Column("icb_l2", T),
    sa.Column("icb_l3", T),
    sa.Column("listed_at", D),
    sa.Column("delisted_at", D),
    sa.Column("status", T, nullable=False, server_default="listed"),
    sa.Column("is_vn30", sa.Boolean, nullable=False, server_default=sa.false()),
    sa.Column("free_float", N(6, 4)),
    sa.Column("short_name", T),
    sa.Column("sector_code", T),
    sa.Column("shares_out", B),
    sa.Column("updated_at", TS, server_default=sa.func.now()),
)

ohlcv_daily = sa.Table(
    "ohlcv_daily",
    _md,
    sa.Column("symbol", T, primary_key=True),
    sa.Column("d", D, primary_key=True),
    sa.Column("o", B, nullable=False),
    sa.Column("h", B, nullable=False),
    sa.Column("l", B, nullable=False),
    sa.Column("c", B, nullable=False),
    sa.Column("v", B, nullable=False),
    sa.Column("value", B),
    sa.Column("adj_factor", F, nullable=False, server_default="1"),
    sa.Column("source", T, nullable=False),
)

ohlcv_1h = sa.Table(
    "ohlcv_1h",
    _md,
    sa.Column("symbol", T, primary_key=True),
    sa.Column("ts", TS, primary_key=True),
    sa.Column("o", B, nullable=False),
    sa.Column("h", B, nullable=False),
    sa.Column("l", B, nullable=False),
    sa.Column("c", B, nullable=False),
    sa.Column("v", B, nullable=False),
    sa.Column("source", T, nullable=False),
)

ingestion_runs = sa.Table(
    "ingestion_runs",
    _md,
    sa.Column("id", B, primary_key=True, autoincrement=True),
    sa.Column("job", T, nullable=False),
    sa.Column("source", T, nullable=False),
    sa.Column("started_at", TS, nullable=False, server_default=sa.func.now()),
    sa.Column("finished_at", TS),
    sa.Column("rows", B),
    sa.Column("status", T, nullable=False, server_default="running"),
    sa.Column("error", T),
)


def _table(name: str, *cols: sa.Column) -> sa.Table:
    return sa.Table(name, _md, *cols)


def _pk(name: str, type_: sa.types.TypeEngine) -> sa.Column:
    return sa.Column(name, type_, primary_key=True)


sectors = _table(
    "sectors",
    _pk("code", T),
    sa.Column("level", sa.SmallInteger, nullable=False),
    sa.Column("name_vi", T, nullable=False),
    sa.Column("parent", T),
    sa.Column("slug", T),
    sa.Column("short", T),
)
indices = _table(
    "indices",
    _pk("code", T),
    sa.Column("name", T, nullable=False),
    sa.Column("exchange", T, nullable=False),
    sa.Column("sort", sa.SmallInteger),
)
trading_calendar = _table(
    "trading_calendar", _pk("d", D), sa.Column("is_trading", sa.Boolean, nullable=False), sa.Column("note", T)
)
flows_daily = _table(
    "flows_daily",
    _pk("symbol", T),
    _pk("d", D),
    sa.Column("foreign_net_v", B),
    sa.Column("foreign_net_val", B),
    sa.Column("prop_net_val", B),
)
corporate_actions = _table(
    "corporate_actions",
    sa.Column("id", B, primary_key=True, autoincrement=True),
    sa.Column("symbol", T),
    sa.Column("ex_date", D),
    sa.Column("type", T),
    sa.Column("ratio", N),
    sa.Column("cash", B),
    sa.Column("source", T),
    sa.Column("record_date", D),
    sa.Column("detail", T),
)
financial_statements = _table(
    "financial_statements",
    _pk("symbol", T),
    _pk("period", T),
    _pk("statement", T),
    _pk("item_code", T),
    sa.Column("value", N, nullable=False),
    sa.Column("source", T, nullable=False),
    sa.Column("published_at", D),
)
ratios_quarterly = _table(
    "ratios_quarterly",
    _pk("symbol", T),
    _pk("period", T),
    *[sa.Column(c, N) for c in ("pe", "pb", "roe", "roa", "eps", "eps_yoy", "rev_yoy", "debt_equity")],
    sa.Column("published_at", D),
)
company_profile = _table(
    "company_profile",
    _pk("symbol", T),
    sa.Column("overview", T),
    sa.Column("website", T),
    sa.Column("established", D),
    sa.Column("employees", INT),
    sa.Column("updated_at", TS, server_default=sa.func.now()),
)
shareholders = _table(
    "shareholders",
    _pk("symbol", T),
    _pk("name", T),
    sa.Column("type", T, nullable=False),
    sa.Column("pct", sa.REAL, nullable=False),
    sa.Column("chg", sa.REAL),
    sa.Column("as_of", D),
)
news = _table(
    "news",
    sa.Column("id", B, primary_key=True, autoincrement=True),
    sa.Column("source", T, nullable=False),
    sa.Column("url", T, nullable=False),
    sa.Column("title", T, nullable=False),
    sa.Column("published_at", TS, nullable=False),
    sa.Column("body_text", T),
    sa.Column("sentiment", sa.REAL),
    sa.Column("impact", sa.SmallInteger),
    sa.Column("hash", T),
    sa.Column("slug", T),
    sa.Column("category", T),
    sa.Column("image_url", T),
)
news_symbols = _table("news_symbols", _pk("news_id", B), _pk("symbol", T), sa.Column("relevance", sa.REAL))
macro_series = _table(
    "macro_series",
    _pk("series_code", T),
    _pk("d", D),
    sa.Column("value", N, nullable=False),
    sa.Column("source", T, nullable=False),
)
macro_meta = _table(
    "macro_meta",
    _pk("series_code", T),
    sa.Column("name", T, nullable=False),
    sa.Column("unit", T, nullable=False),
    sa.Column("freq", T, nullable=False),
    sa.Column("source", T, nullable=False),
    sa.Column("sort", sa.SmallInteger),
)

TABLES: dict[str, sa.Table] = {t.name: t for t in _md.sorted_tables}


def engine_from_env(var: str = "DATABASE_URL") -> sa.Engine:
    url = os.environ[var]
    scheme, sep, rest = url.partition("://")
    if scheme in ("postgres", "postgresql"):
        url = f"postgresql+psycopg{sep}{rest}"
    return sa.create_engine(url, pool_pre_ping=True)


# --- upserts -------------------------------------------------------------------


def build_upsert(table: sa.Table, rows: list[dict], key: list[str], skip: Iterable[str] = ()) -> Insert:
    """INSERT … ON CONFLICT (key) DO UPDATE only the columns present in rows (minus key/skip)."""
    stmt = insert(table).values(rows)
    present = set().union(*(r.keys() for r in rows)) if rows else set()
    update = {c: stmt.excluded[c] for c in present if c not in {*key, *skip}}
    if "updated_at" in table.c and "updated_at" not in present:
        update["updated_at"] = sa.func.now()
    if not update:
        return stmt.on_conflict_do_nothing(index_elements=key)
    return stmt.on_conflict_do_update(index_elements=key, set_=update)


def dedupe(rows: Sequence[dict], key: list[str]) -> list[dict]:
    """Last row wins per key (ON CONFLICT cannot touch the same row twice in one statement)."""
    out: dict[tuple, dict] = {}
    for r in rows:
        out[tuple(r[k] for k in key)] = r
    return list(out.values())


def upsert_rows(
    engine: sa.Engine,
    table: sa.Table,
    rows: Sequence[dict],
    key: list[str],
    skip: Iterable[str] = (),
    chunk: int = 1000,
) -> int:
    if not rows:
        return 0
    rows = dedupe(rows, key)
    with engine.begin() as conn:
        for i in range(0, len(rows), chunk):
            conn.execute(build_upsert(table, rows[i : i + chunk], key, skip))
    return len(rows)


def build_bars_upsert(bars: Sequence[OhlcvBar], source: str) -> Insert:
    return build_upsert(ohlcv_daily, bar_rows(bars, source), ["symbol", "d"])


def bar_rows(bars: Sequence[OhlcvBar], source: str) -> list[dict]:
    return [
        {
            "symbol": b.symbol,
            "d": b.t,
            "o": b.o,
            "h": b.h,
            "l": b.l,
            "c": b.c,
            "v": b.v,
            "value": b.value,
            "adj_factor": b.adj_factor,
            "source": source,
        }
        for b in bars
    ]


def upsert_bars_1h(engine: sa.Engine, bars: Sequence[OhlcvBar], source: str) -> int:
    rows = [
        {"symbol": b.symbol, "ts": b.t, "o": b.o, "h": b.h, "l": b.l, "c": b.c, "v": b.v, "source": source}
        for b in bars
    ]
    return upsert_rows(engine, ohlcv_1h, rows, ["symbol", "ts"])


def build_symbols_upsert(rows: Sequence[Symbol]) -> Insert:
    vals = [
        {
            "symbol": s.symbol,
            "name": s.name,
            "exchange": s.exchange.value,
            "icb_l1": s.icb_l1,
            "icb_l2": s.icb_l2,
            "icb_l3": s.icb_l3,
            "status": s.status,
        }
        for s in rows
    ]
    return build_upsert(symbols, vals, ["symbol"])


def upsert_bars(engine: sa.Engine, bars: Sequence[OhlcvBar], *, source: str) -> int:
    return upsert_rows(engine, ohlcv_daily, bar_rows(bars, source), ["symbol", "d"])


def upsert_symbols(engine: sa.Engine, rows: Sequence[Symbol]) -> int:
    if not rows:
        return 0
    with engine.begin() as conn:
        conn.execute(build_symbols_upsert(rows))
    return len(rows)


def update_symbol_facts(engine: sa.Engine, rows: Sequence[dict]) -> int:
    """UPDATE shares_out / free_float / listed_at for existing symbols (company job)."""
    n = 0
    with engine.begin() as conn:
        for r in rows:
            vals = {k: v for k, v in r.items() if k != "symbol" and v is not None}
            if vals:
                vals["updated_at"] = sa.func.now()
                n += conn.execute(
                    symbols.update().where(symbols.c.symbol == r["symbol"]).values(**vals)
                ).rowcount
    return n


def set_listing(
    engine: sa.Engine, *, retire: Sequence[str], present: Sequence[str], on: date
) -> tuple[int, int]:
    """Delist `retire` on `on`, relist delisted names in `present`; never deletes. -> (retired, relisted)."""
    s = symbols
    with engine.begin() as conn:
        gone = conn.execute(
            s.update()
            .where(s.c.symbol.in_(list(retire)), s.c.status == "listed")
            .values(status="delisted", delisted_at=on, updated_at=sa.func.now())
        ).rowcount
        back = conn.execute(
            s.update()
            .where(s.c.symbol.in_(list(present)), s.c.status == "delisted")
            .values(status="listed", delisted_at=None, updated_at=sa.func.now())
        ).rowcount
    return gone, back


def replace_shareholders(engine: sa.Engine, symbol: str, rows: Sequence[dict]) -> int:
    """The latest disclosure replaces the symbol's list (holders who left must disappear)."""
    if not rows:
        return 0
    rows = dedupe(rows, ["symbol", "name"])
    with engine.begin() as conn:
        conn.execute(shareholders.delete().where(shareholders.c.symbol == symbol))
        conn.execute(insert(shareholders).values(rows))
    return len(rows)


def save_news(engine: sa.Engine, rows: Sequence[dict], links: dict[str, dict[str, float]]) -> int:
    """Upsert news by url and (re)link symbols. Returns news rows written."""
    if not rows:
        return 0
    rows = dedupe(rows, ["url"])
    with engine.begin() as conn:
        stmt = build_upsert(news, rows, ["url"], skip={"slug"}).returning(news.c.id, news.c.url)
        ids = dict((u, i) for i, u in conn.execute(stmt).all())
        link_rows = [
            {"news_id": ids[url], "symbol": s, "relevance": rel}
            for url, tags in links.items()
            if url in ids
            for s, rel in tags.items()
        ]
        # tags are recomputed on every crawl: replace, so a fixed rule also removes old wrong tags
        conn.execute(news_symbols.delete().where(news_symbols.c.news_id.in_(list(ids.values()))))
        if link_rows:
            conn.execute(insert(news_symbols).values(link_rows))
    return len(rows)


# --- reads used by incremental jobs --------------------------------------------


def listed_symbols(engine: sa.Engine) -> list[str]:
    with engine.connect() as conn:
        q = sa.select(symbols.c.symbol).where(symbols.c.status == "listed").order_by(symbols.c.symbol)
        return list(conn.execute(q).scalars())


def last_dates(engine: sa.Engine, table: sa.Table) -> dict[str, date]:
    with engine.connect() as conn:
        q = sa.select(table.c.symbol, sa.func.max(table.c.d)).group_by(table.c.symbol)
        return dict(conn.execute(q).all())


def last_ts(engine: sa.Engine, table: sa.Table) -> dict[str, datetime]:
    with engine.connect() as conn:
        q = sa.select(table.c.symbol, sa.func.max(table.c.ts)).group_by(table.c.symbol)
        return dict(conn.execute(q).all())


def session_dates(engine: sa.Engine, symbol: str) -> list[date]:
    with engine.connect() as conn:
        q = sa.select(ohlcv_daily.c.d).where(ohlcv_daily.c.symbol == symbol).order_by(ohlcv_daily.c.d)
        return list(conn.execute(q).scalars())


def closes_on(engine: sa.Engine, symbol: str, dates: Iterable[date]) -> dict[date, int]:
    """Stored close per date, for the dates that exist."""
    o = ohlcv_daily
    with engine.connect() as conn:
        q = sa.select(o.c.d, o.c.c).where(o.c.symbol == symbol, o.c.d.in_(list(dates)))
        return dict(conn.execute(q).all())


def ex_symbols_between(engine: sa.Engine, start: date, end: date) -> dict[str, list[date]]:
    """Ex-dates in (start, end] per symbol whose price is adjusted (dividend / bonus / rights)."""
    a = corporate_actions
    types = ("cash_dividend", "stock_dividend", "bonus", "rights")
    out: dict[str, list[date]] = {}
    with engine.connect() as conn:
        q = sa.select(a.c.symbol, a.c.ex_date).where(
            a.c.ex_date > start, a.c.ex_date <= end, a.c.type.in_(types)
        )
        for symbol, ex_date in conn.execute(q).all():
            out.setdefault(symbol, []).append(ex_date)
    return out


def latest_periods(engine: sa.Engine) -> dict[str, str]:
    """Latest quarterly period per symbol in ratios_quarterly ('2026Q3' sorts correctly as text)."""
    r = ratios_quarterly
    with engine.connect() as conn:
        return dict(conn.execute(sa.select(r.c.symbol, sa.func.max(r.c.period)).group_by(r.c.symbol)).all())


def symbols_with_actions(engine: sa.Engine) -> set[str]:
    with engine.connect() as conn:
        return set(conn.execute(sa.select(corporate_actions.c.symbol).distinct()).scalars())


def holder_pcts(engine: sa.Engine, symbol: str) -> dict[str, tuple[float, float, date | None]]:
    """Stored (pct, chg, as_of) per holder name."""
    h = shareholders
    with engine.connect() as conn:
        q = sa.select(h.c.name, h.c.pct, h.c.chg, h.c.as_of).where(h.c.symbol == symbol)
        return {name: (pct, chg, as_of) for name, pct, chg, as_of in conn.execute(q).all()}


def last_series_dates(engine: sa.Engine) -> dict[str, date]:
    m = macro_series
    with engine.connect() as conn:
        return dict(
            conn.execute(sa.select(m.c.series_code, sa.func.max(m.c.d)).group_by(m.c.series_code)).all()
        )


# --- run bookkeeping -------------------------------------------------------------


def start_run(engine: sa.Engine, *, job: str, source: str) -> int:
    with engine.begin() as conn:
        stmt = ingestion_runs.insert().values(job=job, source=source).returning(ingestion_runs.c.id)
        return conn.execute(stmt).scalar_one()


def finish_run(
    engine: sa.Engine, run_id: int, *, rows: int, error: str | None = None, status: str | None = None
) -> None:
    with engine.begin() as conn:
        conn.execute(
            ingestion_runs.update()
            .where(ingestion_runs.c.id == run_id)
            .values(
                finished_at=sa.func.now(),
                rows=rows,
                status=status or ("failed" if error else "ok"),
                error=None if error is None else error[:4000],
            )
        )
