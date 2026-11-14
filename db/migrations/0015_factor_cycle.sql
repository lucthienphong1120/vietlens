-- +goose Up
-- Factor cycle memory (docs/10 §17): one row per daily cycle with its stages, choice and feedback, the
-- replayed paper book per session, and a review flag on factors. Written by hm-analytics, read by the
-- Gateway. Ratios are REAL decimals 0–1; NAV and cash are in đồng; exposure is in %; NULL = not
-- computable, never 0.

ALTER TABLE mkt.factors ADD COLUMN IF NOT EXISTS review_requested_at DATE;

CREATE TABLE IF NOT EXISTS mkt.factor_cycles (
    d               DATE        PRIMARY KEY,
    run_id          BIGINT,
    status          TEXT        NOT NULL CHECK (status IN ('running', 'ok', 'failed')),
    attempts        SMALLINT    NOT NULL DEFAULT 1,
    stages          JSONB,
    regime_state    TEXT,
    exposure_pct    SMALLINT,
    ensemble        JSONB,
    choice          JSONB,
    book            JSONB,
    result          JSONB,
    feedback        JSONB,
    model_version   TEXT,
    factors_version TEXT,
    method_version  SMALLINT,
    fingerprint     JSONB,
    notes           TEXT,
    started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at     TIMESTAMPTZ,
    error           TEXT
);

CREATE TABLE IF NOT EXISTS mkt.paper_book_daily (
    backtest_id BIGINT           NOT NULL REFERENCES mkt.portfolio_backtests (id),
    d           DATE             NOT NULL,
    use_regime  BOOLEAN          NOT NULL,
    nav         DOUBLE PRECISION NOT NULL,
    ew_nav      DOUBLE PRECISION,
    bench_nav   DOUBLE PRECISION,
    cash        DOUBLE PRECISION,
    gross       REAL,
    n_names     SMALLINT,
    holdings    JSONB,
    orders      JSONB,
    targets     JSONB,
    computed_at TIMESTAMPTZ      NOT NULL DEFAULT now(),
    PRIMARY KEY (backtest_id, d)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON mkt.factor_cycles TO hm_analytics;
GRANT SELECT, INSERT, UPDATE, DELETE ON mkt.paper_book_daily TO hm_analytics;
GRANT SELECT ON mkt.factor_cycles TO hm_gateway;
GRANT SELECT ON mkt.paper_book_daily TO hm_gateway;

COMMENT ON COLUMN mkt.factors.review_requested_at IS 'session on which a review of the factor was requested; NULL = no review pending';

COMMENT ON COLUMN mkt.factor_cycles.d IS 'session (Asia/Ho_Chi_Minh) the cycle decided for';
COMMENT ON COLUMN mkt.factor_cycles.run_id IS 'mkt.ingestion_runs id of the run that wrote the cycle; NULL = not recorded';
COMMENT ON COLUMN mkt.factor_cycles.status IS 'running | ok | failed';
COMMENT ON COLUMN mkt.factor_cycles.attempts IS 'count, how many times the cycle for d was started';
COMMENT ON COLUMN mkt.factor_cycles.stages IS 'JSON: per stage status and duration in seconds';
COMMENT ON COLUMN mkt.factor_cycles.regime_state IS 'confirmed_uptrend | uptrend_pressure | correction | downtrend on session d; NULL = not computable';
COMMENT ON COLUMN mkt.factor_cycles.exposure_pct IS 'recommended equity exposure in % (0–100) for the regime; NULL = not computable';
COMMENT ON COLUMN mkt.factor_cycles.ensemble IS 'JSON: ensemble members (factor, weight 0–1, direction ±1) used for session d';
COMMENT ON COLUMN mkt.factor_cycles.choice IS 'JSON: the chosen portfolio variant and parameters, with the reason';
COMMENT ON COLUMN mkt.factor_cycles.book IS 'JSON: summary of the paper book after session d (NAV in đồng, holdings count)';
COMMENT ON COLUMN mkt.factor_cycles.result IS 'JSON: metrics of the cycle backtest; ratios are decimals 0–1';
COMMENT ON COLUMN mkt.factor_cycles.feedback IS 'JSON: what the cycle learned (factor reviews, suggestions) for the next cycle';
COMMENT ON COLUMN mkt.factor_cycles.model_version IS 'version of the portfolio model that ran the cycle';
COMMENT ON COLUMN mkt.factor_cycles.factors_version IS 'horsemoon_analytics.FACTORS_VERSION that computed the cycle';
COMMENT ON COLUMN mkt.factor_cycles.method_version IS 'integer, version of the cycle method; bumps when the procedure changes';
COMMENT ON COLUMN mkt.factor_cycles.fingerprint IS 'JSON: inputs fingerprint (panel end, row counts, config hash) used to detect a changed rerun';
COMMENT ON COLUMN mkt.factor_cycles.notes IS 'free text notes of the cycle';
COMMENT ON COLUMN mkt.factor_cycles.started_at IS 'when the cycle started';
COMMENT ON COLUMN mkt.factor_cycles.finished_at IS 'when the cycle finished; NULL while running';
COMMENT ON COLUMN mkt.factor_cycles.error IS 'error text when status is failed; NULL otherwise';

COMMENT ON COLUMN mkt.paper_book_daily.backtest_id IS 'mkt.portfolio_backtests id of the backtest the book was replayed from';
COMMENT ON COLUMN mkt.paper_book_daily.d IS 'session the row describes, at its close';
COMMENT ON COLUMN mkt.paper_book_daily.use_regime IS 'true when the book scales exposure by the market regime';
COMMENT ON COLUMN mkt.paper_book_daily.nav IS 'đồng, net asset value at the close of d';
COMMENT ON COLUMN mkt.paper_book_daily.ew_nav IS 'đồng, equal-weight benchmark NAV at the close of d; NULL = not computable';
COMMENT ON COLUMN mkt.paper_book_daily.bench_nav IS 'đồng, VN-Index scaled to the starting NAV at the close of d; NULL = not computable';
COMMENT ON COLUMN mkt.paper_book_daily.cash IS 'đồng, cash at the close of d';
COMMENT ON COLUMN mkt.paper_book_daily.gross IS 'ratio, invested value over NAV at the close of d';
COMMENT ON COLUMN mkt.paper_book_daily.n_names IS 'count, names held at the close of d';
COMMENT ON COLUMN mkt.paper_book_daily.holdings IS 'JSON: symbol to shares held at the close of d';
COMMENT ON COLUMN mkt.paper_book_daily.orders IS 'JSON: fills executed on d (symbol, side, shares, price in đồng)';
COMMENT ON COLUMN mkt.paper_book_daily.targets IS 'JSON: symbol to target shares planned at the close of d; set only on the last session';
COMMENT ON COLUMN mkt.paper_book_daily.computed_at IS 'when this row was computed';

-- +goose Down
DROP TABLE IF EXISTS mkt.paper_book_daily;
DROP TABLE IF EXISTS mkt.factor_cycles;
ALTER TABLE mkt.factors DROP COLUMN IF EXISTS review_requested_at;
