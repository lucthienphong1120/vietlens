-- +goose Up
-- MVP market data contract (docs/13-mvp-plan.md §3). Every table below has one
-- writer role; hm_gateway reads all of mkt (default privileges from 0001).
--   hm_ingest     py/ingest      reference data, EOD, flows, fundamentals, news, macro
--   hm_analytics  py/analytics   indicators, scores, insights, sector waves, regime, breadth, brief
--   hm_rt         go ingest-rt   quotes_snapshot, ohlcv_1m, intraday index
-- Prices in đồng (BIGINT), index values as DOUBLE (points), trading dates in Asia/Ho_Chi_Minh.

-- Reference --------------------------------------------------------------------
-- Index bars live in mkt.ohlcv_daily with symbol = indices.code (values ×100,
-- i.e. 1284.36 points is stored as 128436) so the same columns serve both.
CREATE TABLE mkt.indices (
    code      TEXT PRIMARY KEY CHECK (code = upper(code)),
    name      TEXT NOT NULL,
    exchange  TEXT NOT NULL,
    sort      SMALLINT NOT NULL DEFAULT 0
);
INSERT INTO mkt.indices (code, name, exchange, sort) VALUES
    ('VNINDEX', 'VN-Index', 'HOSE', 1),
    ('VN30', 'VN30', 'HOSE', 2),
    ('HNXINDEX', 'HNX-Index', 'HNX', 3),
    ('HNX30', 'HNX30', 'HNX', 4),
    ('UPCOMINDEX', 'UPCoM-Index', 'UPCOM', 5);

ALTER TABLE mkt.symbols
    ADD COLUMN short_name   TEXT,
    ADD COLUMN sector_code  TEXT,              -- Horsemoon display sector (mkt.sectors.code, level 2)
    ADD COLUMN shares_out   BIGINT,
    ADD COLUMN updated_at   TIMESTAMPTZ NOT NULL DEFAULT now();
CREATE INDEX symbols_sector ON mkt.symbols (sector_code);

-- Display metadata on top of the ICB tree; `slug` is the UI id (e.g. 'steel').
ALTER TABLE mkt.sectors
    ADD COLUMN slug   TEXT UNIQUE,
    ADD COLUMN short  TEXT;

CREATE TABLE mkt.company_profile (
    symbol       TEXT PRIMARY KEY,
    overview     TEXT,
    website      TEXT,
    established  DATE,
    employees    INTEGER,
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE mkt.shareholders (
    symbol  TEXT NOT NULL,
    name    TEXT NOT NULL,
    type    TEXT NOT NULL,                     -- 'state' | 'foreign' | 'insider' | 'institution' | 'other'
    pct     REAL NOT NULL,                     -- 0..100
    chg     REAL NOT NULL DEFAULT 0,           -- percentage points vs previous disclosure
    as_of   DATE,
    PRIMARY KEY (symbol, name)
);

ALTER TABLE mkt.corporate_actions
    ADD COLUMN record_date  DATE,
    ADD COLUMN detail       TEXT;

-- News: slug for /dashboard/tin-tuc/$slug, category and summary-only body (copyright).
ALTER TABLE mkt.news
    ADD COLUMN slug      TEXT UNIQUE,
    ADD COLUMN category  TEXT,
    ADD COLUMN image_url TEXT;

CREATE TABLE mkt.macro_meta (
    series_code  TEXT PRIMARY KEY,
    name         TEXT NOT NULL,
    unit         TEXT NOT NULL,
    freq         TEXT NOT NULL CHECK (freq IN ('daily', 'weekly', 'monthly', 'quarterly')),
    source       TEXT NOT NULL,
    sort         SMALLINT NOT NULL DEFAULT 0
);

-- Analytics outputs ----------------------------------------------------------
-- scores_daily.rationale JSONB shape (consumed by the stock page):
-- {
--   "lead":     {"title": str, "points": [str], "conflict": str},
--   "guidance": str,
--   "analysts": [{"key": "tech|fund|flow|macro|news|risk", "title": str, "role": str,
--                 "score": int, "summary": str, "points": [str]}],
--   "details":  [{"title": str, "eyebrow": str, "metrics": [{"label": str, "value": str}],
--                 "paragraphs": [str], "points": [str]}]
-- }
ALTER TABLE mkt.scores_daily
    ADD COLUMN rs_ratio     REAL,
    ADD COLUMN rs_momentum  REAL,
    ADD COLUMN vol_x        REAL,              -- volume / 20-day average
    ADD COLUMN pivot_dist   REAL;              -- % from pivot, NULL without a base
CREATE INDEX scores_daily_d ON mkt.scores_daily (d DESC);

ALTER TABLE mkt.sector_waves
    ADD COLUMN delta        SMALLINT,          -- score change vs previous week
    ADD COLUMN share        REAL,              -- % of market traded value
    ADD COLUMN index_value  DOUBLE PRECISION,
    ADD COLUMN index_change REAL,              -- % day change of the sector index
    ADD COLUMN foreign_net  BIGINT,            -- đồng, 5 sessions
    ADD COLUMN prop_net     BIGINT;            -- đồng, 5 sessions

CREATE TABLE mkt.market_breadth (
    d           DATE NOT NULL,
    exchange    TEXT NOT NULL DEFAULT 'ALL',
    adv         INTEGER NOT NULL,
    dec         INTEGER NOT NULL,
    unch        INTEGER NOT NULL,
    ceil        INTEGER NOT NULL,
    floor       INTEGER NOT NULL,
    above_ma50  REAL NOT NULL,                 -- % of symbols
    new_high    INTEGER NOT NULL,
    new_low     INTEGER NOT NULL,
    PRIMARY KEY (d, exchange)
);

-- Rule-based daily brief (no LLM, docs/02 §7): ["line", ...].
CREATE TABLE mkt.market_brief (
    d              DATE PRIMARY KEY,
    lines          JSONB NOT NULL,
    model_version  TEXT NOT NULL
);

-- Realtime (written by go ingest-rt) ------------------------------------------
ALTER TABLE mkt.quotes_snapshot
    ADD COLUMN open      BIGINT,
    ADD COLUMN high      BIGINT,
    ADD COLUMN low       BIGINT,
    ADD COLUMN total_val BIGINT NOT NULL DEFAULT 0,
    ADD COLUMN bid_v     BIGINT[] NOT NULL DEFAULT '{}',
    ADD COLUMN ask_v     BIGINT[] NOT NULL DEFAULT '{}',
    ADD COLUMN source    TEXT NOT NULL DEFAULT 'dnse';

CREATE TABLE mkt.index_snapshot (
    code      TEXT PRIMARY KEY,
    ts        TIMESTAMPTZ NOT NULL,
    value     DOUBLE PRECISION NOT NULL,
    change    DOUBLE PRECISION NOT NULL,       -- points
    pct       REAL NOT NULL,
    total_v   BIGINT NOT NULL DEFAULT 0,
    total_val BIGINT NOT NULL DEFAULT 0,
    adv       INTEGER,
    dec       INTEGER,
    unch      INTEGER
);

-- Roles ----------------------------------------------------------------------
-- +goose StatementBegin
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'hm_analytics') THEN
        CREATE ROLE hm_analytics NOLOGIN;
    END IF;
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'hm_rt') THEN
        CREATE ROLE hm_rt NOLOGIN;
    END IF;
END
$$;
-- +goose StatementEnd

-- New tables are readable by hm_gateway through 0001's default privileges;
-- grant explicitly too in case the migration runs as a different owner.
GRANT SELECT ON ALL TABLES IN SCHEMA mkt TO hm_gateway;

GRANT SELECT, INSERT, UPDATE, DELETE ON
    mkt.indices,
    mkt.sectors,
    mkt.company_profile,
    mkt.shareholders,
    mkt.macro_meta,
    mkt.trading_calendar
    TO hm_ingest;

GRANT USAGE ON SCHEMA mkt TO hm_analytics;
GRANT SELECT ON ALL TABLES IN SCHEMA mkt TO hm_analytics;
GRANT SELECT, INSERT, UPDATE, DELETE ON
    mkt.indicators_daily,
    mkt.scores_daily,
    mkt.sector_waves,
    mkt.market_regime,
    mkt.market_breadth,
    mkt.market_brief,
    mkt.signals,
    mkt.ingestion_runs
    TO hm_analytics;
GRANT UPDATE (sector_code) ON mkt.symbols TO hm_analytics;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA mkt TO hm_analytics;

GRANT USAGE ON SCHEMA mkt TO hm_rt;
GRANT SELECT ON mkt.symbols, mkt.indices, mkt.trading_calendar TO hm_rt;
GRANT SELECT, INSERT, UPDATE, DELETE ON
    mkt.quotes_snapshot,
    mkt.index_snapshot,
    mkt.ohlcv_1m,
    mkt.provider_health
    TO hm_rt;
GRANT INSERT ON mkt.signals TO hm_rt;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA mkt TO hm_rt;

-- +goose Down
DROP TABLE IF EXISTS mkt.index_snapshot, mkt.market_brief, mkt.market_breadth,
    mkt.macro_meta, mkt.shareholders, mkt.company_profile, mkt.indices;
