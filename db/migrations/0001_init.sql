-- +goose Up
-- Two schemas in one database (ADR 0002): mkt = market data (written by
-- py/ingest, read by the Go gateway), app = gateway-owned operational tables
-- (outbox, subscriptions). Web auth/workspace tables are in 0002 (hand-written).
-- Conventions: prices in đồng (BIGINT), volumes in shares, ts in UTC,
-- trading dates (d) in Asia/Ho_Chi_Minh.
-- scores_daily.plan JSONB shape: [{"label": "...", "value": "..."}] (display strings).

CREATE EXTENSION IF NOT EXISTS timescaledb;
CREATE SCHEMA IF NOT EXISTS mkt;
CREATE SCHEMA IF NOT EXISTS app;

-- Reference ------------------------------------------------------------------
CREATE TABLE mkt.symbols (
    symbol      TEXT PRIMARY KEY CHECK (symbol = upper(symbol)),
    name        TEXT NOT NULL,
    exchange    TEXT NOT NULL CHECK (exchange IN ('HOSE', 'HNX', 'UPCOM')),
    icb_l1      TEXT,
    icb_l2      TEXT,
    icb_l3      TEXT,
    listed_at   DATE,
    status      TEXT NOT NULL DEFAULT 'listed',
    is_vn30     BOOLEAN NOT NULL DEFAULT FALSE,
    free_float  NUMERIC(6, 4)
);

CREATE TABLE mkt.sectors (
    code     TEXT PRIMARY KEY,
    level    SMALLINT NOT NULL CHECK (level BETWEEN 1 AND 3),
    name_vi  TEXT NOT NULL,
    parent   TEXT REFERENCES mkt.sectors (code)
);

CREATE TABLE mkt.trading_calendar (
    d           DATE PRIMARY KEY,
    is_trading  BOOLEAN NOT NULL,
    note        TEXT
);

-- Time series (Timescale hypertables) -----------------------------------------
CREATE TABLE mkt.ohlcv_daily (
    symbol      TEXT NOT NULL,
    d           DATE NOT NULL,
    o           BIGINT NOT NULL,
    h           BIGINT NOT NULL,
    l           BIGINT NOT NULL,
    c           BIGINT NOT NULL,
    v           BIGINT NOT NULL CHECK (v >= 0),
    value       BIGINT,
    adj_factor  DOUBLE PRECISION NOT NULL DEFAULT 1,
    source      TEXT NOT NULL,
    PRIMARY KEY (symbol, d)
);
SELECT create_hypertable('mkt.ohlcv_daily', 'd', chunk_time_interval => INTERVAL '1 year', if_not_exists => TRUE);

CREATE TABLE mkt.ohlcv_1m (
    symbol  TEXT NOT NULL,
    ts      TIMESTAMPTZ NOT NULL,
    o       BIGINT NOT NULL,
    h       BIGINT NOT NULL,
    l       BIGINT NOT NULL,
    c       BIGINT NOT NULL,
    v       BIGINT NOT NULL CHECK (v >= 0),
    PRIMARY KEY (symbol, ts)
);
SELECT create_hypertable('mkt.ohlcv_1m', 'ts', chunk_time_interval => INTERVAL '1 day', if_not_exists => TRUE);
-- Keep 90 days, compress after 7 days.
ALTER TABLE mkt.ohlcv_1m SET (timescaledb.compress, timescaledb.compress_segmentby = 'symbol', timescaledb.compress_orderby = 'ts DESC');
SELECT add_compression_policy('mkt.ohlcv_1m', INTERVAL '7 days');
SELECT add_retention_policy('mkt.ohlcv_1m', INTERVAL '90 days');

CREATE TABLE mkt.quotes_snapshot (
    symbol        TEXT PRIMARY KEY,
    ts            TIMESTAMPTZ NOT NULL,
    last          BIGINT NOT NULL,
    ref           BIGINT NOT NULL,
    ceil          BIGINT NOT NULL,
    floor         BIGINT NOT NULL,
    bid           BIGINT[] NOT NULL DEFAULT '{}',
    ask           BIGINT[] NOT NULL DEFAULT '{}',
    total_v       BIGINT NOT NULL DEFAULT 0,
    foreign_buy   BIGINT NOT NULL DEFAULT 0,
    foreign_sell  BIGINT NOT NULL DEFAULT 0
);

CREATE TABLE mkt.flows_daily (
    symbol           TEXT NOT NULL,
    d                DATE NOT NULL,
    foreign_net_v    BIGINT,
    foreign_net_val  BIGINT,
    prop_net_val     BIGINT,
    PRIMARY KEY (symbol, d)
);

CREATE TABLE mkt.corporate_actions (
    id       BIGSERIAL PRIMARY KEY,
    symbol   TEXT NOT NULL,
    ex_date  DATE NOT NULL,
    type     TEXT NOT NULL,
    ratio    NUMERIC,
    cash     BIGINT,
    source   TEXT NOT NULL,
    UNIQUE (symbol, ex_date, type)
);

-- Fundamentals ---------------------------------------------------------------
CREATE TABLE mkt.financial_statements (
    symbol      TEXT NOT NULL,
    period      TEXT NOT NULL,          -- e.g. 2026Q3
    statement   TEXT NOT NULL,          -- BS | IS | CF
    item_code   TEXT NOT NULL,          -- internal item dictionary
    value       NUMERIC NOT NULL,
    source      TEXT NOT NULL,
    published_at DATE,                  -- point-in-time (doc 10 §2)
    PRIMARY KEY (symbol, period, statement, item_code)
);

CREATE TABLE mkt.ratios_quarterly (
    symbol       TEXT NOT NULL,
    period       TEXT NOT NULL,
    pe           NUMERIC,
    pb           NUMERIC,
    roe          NUMERIC,
    roa          NUMERIC,
    eps          NUMERIC,
    eps_yoy      NUMERIC,
    rev_yoy      NUMERIC,
    debt_equity  NUMERIC,
    PRIMARY KEY (symbol, period)
);

-- Analytics results (precomputed by py/analytics) ----------------------------
CREATE TABLE mkt.indicators_daily (
    symbol       TEXT NOT NULL,
    d            DATE NOT NULL,
    ma20         BIGINT,
    ma50         BIGINT,
    ma200        BIGINT,
    rsi14        REAL,
    macd         REAL,
    macd_sig     REAL,
    atr14        BIGINT,
    vol_ratio20  REAL,
    rs_rating    SMALLINT,
    base_depth   REAL,
    pivot        BIGINT,
    PRIMARY KEY (symbol, d)
);

CREATE TABLE mkt.scores_daily (
    symbol         TEXT NOT NULL,
    d              DATE NOT NULL,
    tech           SMALLINT,
    fund           SMALLINT,
    flow           SMALLINT,
    macro          SMALLINT,
    news           SMALLINT,
    risk           SMALLINT,
    convergence    SMALLINT,
    early_score    SMALLINT,
    verdict        TEXT CHECK (verdict IN ('early', 'entry', 'pullback', 'watch', 'out')),
    stage          TEXT CHECK (stage IN ('base_early', 'near_pivot', 'breakout', 'extended', 'sideways', 'weakening', 'downtrend')),
    flags          TEXT[] NOT NULL DEFAULT '{}',
    plan           JSONB,
    rationale      JSONB,
    model_version  TEXT NOT NULL,
    PRIMARY KEY (symbol, d)
);

CREATE TABLE mkt.sector_waves (
    sector_code  TEXT NOT NULL,
    d            DATE NOT NULL,
    rs_ratio     REAL NOT NULL,
    rs_momentum  REAL NOT NULL,
    phase        TEXT NOT NULL CHECK (phase IN ('improving', 'leading', 'weakening', 'lagging')),
    score        SMALLINT,
    PRIMARY KEY (sector_code, d)
);

CREATE TABLE mkt.market_regime (
    d                  DATE PRIMARY KEY,
    state              TEXT NOT NULL CHECK (state IN ('confirmed_uptrend', 'uptrend_pressure', 'correction', 'downtrend')),
    exposure_pct       SMALLINT NOT NULL CHECK (exposure_pct BETWEEN 0 AND 100),
    distribution_days  SMALLINT NOT NULL,
    breadth            REAL,
    rationale          JSONB
);

CREATE TABLE mkt.signals (
    id       BIGSERIAL PRIMARY KEY,
    symbol   TEXT NOT NULL,
    ts       TIMESTAMPTZ NOT NULL,
    type     TEXT NOT NULL,
    payload  JSONB NOT NULL DEFAULT '{}'
);
CREATE INDEX signals_symbol_ts ON mkt.signals (symbol, ts DESC);

-- News & macro ---------------------------------------------------------------
CREATE TABLE mkt.news (
    id            BIGSERIAL PRIMARY KEY,
    source        TEXT NOT NULL,
    url           TEXT NOT NULL UNIQUE,
    title         TEXT NOT NULL,
    published_at  TIMESTAMPTZ NOT NULL,
    body_text     TEXT,                 -- summary only; no full republication
    sentiment     REAL,
    impact        SMALLINT CHECK (impact BETWEEN 1 AND 3),
    hash          TEXT
);
CREATE INDEX news_published_at ON mkt.news (published_at DESC);

CREATE TABLE mkt.news_symbols (
    news_id    BIGINT NOT NULL REFERENCES mkt.news (id) ON DELETE CASCADE,
    symbol     TEXT NOT NULL,
    relevance  REAL,
    PRIMARY KEY (news_id, symbol)
);

CREATE TABLE mkt.macro_series (
    series_code  TEXT NOT NULL,
    d            DATE NOT NULL,
    value        NUMERIC NOT NULL,
    source       TEXT NOT NULL,
    PRIMARY KEY (series_code, d)
);

-- Messaging ------------------------------------------------------------------
CREATE TABLE app.outbox (
    id            BIGSERIAL PRIMARY KEY,
    topic         TEXT NOT NULL,
    payload       JSONB NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    published_at  TIMESTAMPTZ
);
CREATE INDEX outbox_unpublished ON app.outbox (id) WHERE published_at IS NULL;

-- Operations -----------------------------------------------------------------
CREATE TABLE mkt.ingestion_runs (
    id           BIGSERIAL PRIMARY KEY,
    job          TEXT NOT NULL,
    source       TEXT NOT NULL,
    started_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at  TIMESTAMPTZ,
    rows         BIGINT,
    status       TEXT NOT NULL DEFAULT 'running',
    error        TEXT
);

CREATE TABLE mkt.provider_health (
    provider    TEXT NOT NULL,
    endpoint    TEXT NOT NULL,
    ts          TIMESTAMPTZ NOT NULL,
    state       TEXT NOT NULL,
    p95_ms      INTEGER,
    error_rate  REAL,
    PRIMARY KEY (provider, endpoint, ts)
);

CREATE TABLE mkt.data_quality_issues (
    id      BIGSERIAL PRIMARY KEY,
    d       DATE NOT NULL,
    symbol  TEXT,
    "check" TEXT NOT NULL,
    detail  JSONB
);

-- Subscriptions (read by web to resolve the tier (R4); the gateway has no access to app) ---------------------
CREATE TABLE app.subscriptions (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    owner_id    BIGINT NOT NULL,
    plan_code   TEXT NOT NULL CHECK (plan_code IN ('free', 'pro', 'max', 'team')),
    status      TEXT NOT NULL CHECK (status IN ('active', 'past_due', 'canceled')),
    period_end  TIMESTAMPTZ
);
CREATE INDEX subscriptions_owner ON app.subscriptions (owner_id);

-- Roles: one per service, NOLOGIN here; db/seed/dev.sql sets dev passwords. ----
-- +goose StatementBegin
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'hm_gateway') THEN
        CREATE ROLE hm_gateway NOLOGIN;
    END IF;
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'hm_ingest') THEN
        CREATE ROLE hm_ingest NOLOGIN;
    END IF;
END
$$;
-- +goose StatementEnd

GRANT USAGE ON SCHEMA mkt TO hm_gateway;
GRANT SELECT ON ALL TABLES IN SCHEMA mkt TO hm_gateway;
ALTER DEFAULT PRIVILEGES IN SCHEMA mkt GRANT SELECT ON TABLES TO hm_gateway;
-- hm_gateway has no access to app (ADR 0002).

GRANT USAGE ON SCHEMA mkt TO hm_ingest;
GRANT SELECT, INSERT, UPDATE, DELETE ON
    mkt.symbols,
    mkt.ohlcv_daily,
    mkt.flows_daily,
    mkt.corporate_actions,
    mkt.financial_statements,
    mkt.ratios_quarterly,
    mkt.news,
    mkt.news_symbols,
    mkt.macro_series,
    mkt.ingestion_runs,
    mkt.provider_health,
    mkt.data_quality_issues
    TO hm_ingest;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA mkt TO hm_ingest;

-- +goose Down
-- Intentionally omitted for the initial schema: drop the database instead.
