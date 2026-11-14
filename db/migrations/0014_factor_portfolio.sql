-- +goose Up
-- Bộ lọc nhân tố và backtest danh mục (docs/10 §16): market-info regime per session, the daily factor
-- ensemble, and stored portfolio backtests with their NAV curves, written by hm-analytics, read by the
-- Gateway. Ratios are REAL decimals 0–1 (0.053 = 5.3%); NAV is in đồng; exposure is in %; NULL = not
-- computable, never 0.

CREATE TABLE IF NOT EXISTS mkt.market_info_daily (
    d               DATE        PRIMARY KEY,
    trend           REAL,
    volatility      REAL,
    correlation     REAL,
    breadth         REAL,
    regime_state    TEXT        CHECK (regime_state IN ('confirmed_uptrend', 'uptrend_pressure', 'correction', 'downtrend')),
    exposure_pct    SMALLINT,
    factors_version TEXT        NOT NULL,
    computed_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS mkt.factor_ensemble_daily (
    d               DATE        NOT NULL,
    horizon         SMALLINT    NOT NULL,
    factor          TEXT        NOT NULL REFERENCES mkt.factors (name),
    weight          REAL        NOT NULL,
    direction       SMALLINT    NOT NULL,
    suitability     REAL,
    rank_icir       REAL,
    train_start     DATE        NOT NULL,
    train_end       DATE        NOT NULL,
    factors_version TEXT        NOT NULL,
    PRIMARY KEY (d, horizon, factor)
);

CREATE TABLE IF NOT EXISTS mkt.portfolio_backtests (
    id                   BIGINT      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    run_id               BIGINT      NOT NULL,
    kind                 TEXT        NOT NULL CHECK (kind IN ('walk_forward', 'holdout')),
    suitability_sessions SMALLINT    NOT NULL,
    window_start         DATE        NOT NULL,
    window_end           DATE        NOT NULL,
    config               JSONB       NOT NULL,
    metrics              JSONB       NOT NULL,
    factors_version      TEXT        NOT NULL
);

CREATE TABLE IF NOT EXISTS mkt.portfolio_backtest_nav (
    backtest_id BIGINT           NOT NULL REFERENCES mkt.portfolio_backtests (id) ON DELETE CASCADE,
    d           DATE             NOT NULL,
    nav         DOUBLE PRECISION NOT NULL,
    bench_nav   DOUBLE PRECISION,
    ew_nav      DOUBLE PRECISION,
    gross       REAL,
    n_names     SMALLINT,
    PRIMARY KEY (backtest_id, d)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON mkt.market_info_daily TO hm_analytics;
GRANT SELECT, INSERT, UPDATE, DELETE ON mkt.factor_ensemble_daily TO hm_analytics;
GRANT SELECT, INSERT, UPDATE, DELETE ON mkt.portfolio_backtests TO hm_analytics;
GRANT SELECT, INSERT, UPDATE, DELETE ON mkt.portfolio_backtest_nav TO hm_analytics;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA mkt TO hm_analytics;
GRANT SELECT ON mkt.market_info_daily TO hm_gateway;
GRANT SELECT ON mkt.factor_ensemble_daily TO hm_gateway;
GRANT SELECT ON mkt.portfolio_backtests TO hm_gateway;
GRANT SELECT ON mkt.portfolio_backtest_nav TO hm_gateway;

COMMENT ON COLUMN mkt.factor_metrics.accepted IS 'true when every metric passes the thresholds of the factors_version that computed the row (1.0.0: paper set; 1.1.0: calibrated set B)';

COMMENT ON COLUMN mkt.market_info_daily.d IS 'session (Asia/Ho_Chi_Minh) the market state describes';
COMMENT ON COLUMN mkt.market_info_daily.trend IS 'ratio, VN-Index trend score of session d; NULL = not computable';
COMMENT ON COLUMN mkt.market_info_daily.volatility IS 'ratio, VN-Index realised volatility of session d; NULL = not computable';
COMMENT ON COLUMN mkt.market_info_daily.correlation IS 'ratio 0..1, mean ABSOLUTE pairwise correlation of the last 20 daily returns across universe names, as of session d; NULL = not computable (under 30 names)';
COMMENT ON COLUMN mkt.market_info_daily.breadth IS 'ratio 0–1, share of universe names above their moving average on session d; NULL = not computable';
COMMENT ON COLUMN mkt.market_info_daily.regime_state IS 'confirmed_uptrend | uptrend_pressure | correction | downtrend; NULL = not computable';
COMMENT ON COLUMN mkt.market_info_daily.exposure_pct IS 'recommended equity exposure in % (0–100) for the regime; NULL = not computable';
COMMENT ON COLUMN mkt.market_info_daily.factors_version IS 'horsemoon_analytics.FACTORS_VERSION that computed the row';
COMMENT ON COLUMN mkt.market_info_daily.computed_at IS 'when this row was computed';

COMMENT ON COLUMN mkt.factor_ensemble_daily.d IS 'session the ensemble is used for (trained on data up to train_end, before d)';
COMMENT ON COLUMN mkt.factor_ensemble_daily.horizon IS 'sessions, forward return horizon as in factor_metrics.horizon (5, 10 or 20)';
COMMENT ON COLUMN mkt.factor_ensemble_daily.factor IS 'mkt.factors.name';
COMMENT ON COLUMN mkt.factor_ensemble_daily.weight IS 'ratio 0–1, share of the ensemble score given to the factor; weights of one (d, horizon) sum to 1';
COMMENT ON COLUMN mkt.factor_ensemble_daily.direction IS '+1 or −1, the sign the factor is traded with, as in factor_metrics.direction';
COMMENT ON COLUMN mkt.factor_ensemble_daily.suitability IS 'ratio, recent suitability of the factor over the suitability window; NULL = not computable';
COMMENT ON COLUMN mkt.factor_ensemble_daily.rank_icir IS 'ratio, RankICIR of the factor over the training window; NULL = not computable';
COMMENT ON COLUMN mkt.factor_ensemble_daily.train_start IS 'first session of the training window';
COMMENT ON COLUMN mkt.factor_ensemble_daily.train_end IS 'last session of the training window';
COMMENT ON COLUMN mkt.factor_ensemble_daily.factors_version IS 'horsemoon_analytics.FACTORS_VERSION that computed the row';

COMMENT ON COLUMN mkt.portfolio_backtests.id IS 'surrogate key of one stored backtest';
COMMENT ON COLUMN mkt.portfolio_backtests.created_at IS 'when the backtest was stored';
COMMENT ON COLUMN mkt.portfolio_backtests.run_id IS 'mkt.ingestion_runs id of the run that stored it; groups the rows of one run';
COMMENT ON COLUMN mkt.portfolio_backtests.kind IS 'walk_forward | holdout';
COMMENT ON COLUMN mkt.portfolio_backtests.suitability_sessions IS 'sessions, the suitability window the backtest used';
COMMENT ON COLUMN mkt.portfolio_backtests.window_start IS 'first session of the evaluated (out-of-sample) window';
COMMENT ON COLUMN mkt.portfolio_backtests.window_end IS 'last session of the evaluated (out-of-sample) window';
COMMENT ON COLUMN mkt.portfolio_backtests.config IS 'JSON: parameters, thresholds description, per-fold windows, choice and picks';
COMMENT ON COLUMN mkt.portfolio_backtests.metrics IS 'JSON: portfolio, vnindex and equal_weight metric dicts, blocked counts, stuck';
COMMENT ON COLUMN mkt.portfolio_backtests.factors_version IS 'horsemoon_analytics.FACTORS_VERSION that produced the backtest';

COMMENT ON COLUMN mkt.portfolio_backtest_nav.backtest_id IS 'mkt.portfolio_backtests.id; rows are deleted with the backtest';
COMMENT ON COLUMN mkt.portfolio_backtest_nav.d IS 'session of the NAV point';
COMMENT ON COLUMN mkt.portfolio_backtest_nav.nav IS 'portfolio net asset value in đồng at the close of d';
COMMENT ON COLUMN mkt.portfolio_backtest_nav.bench_nav IS 'VN-Index benchmark scaled to the same starting NAV, in đồng; NULL = no benchmark close';
COMMENT ON COLUMN mkt.portfolio_backtest_nav.ew_nav IS 'equal-weight universe benchmark scaled to the same starting NAV, in đồng; NULL = not computable';
COMMENT ON COLUMN mkt.portfolio_backtest_nav.gross IS 'ratio 0–1, invested value / NAV at the close of d; NULL = not computable';
COMMENT ON COLUMN mkt.portfolio_backtest_nav.n_names IS 'names held at the close of d';

-- +goose Down
DROP TABLE IF EXISTS mkt.portfolio_backtest_nav, mkt.portfolio_backtests, mkt.factor_ensemble_daily, mkt.market_info_daily;
