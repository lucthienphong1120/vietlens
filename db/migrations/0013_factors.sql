-- +goose Up
-- Thư viện nhân tố (docs/10 §15): factor definitions, per-window validation metrics and per-date IC,
-- written by hm-analytics, read by the Gateway. Ratios are REAL decimals (0.053 = 5.3%); NULL = not
-- computable, never 0. symbols.delisted_at records when the symbols job retired a name VCI stopped listing.

ALTER TABLE mkt.symbols ADD COLUMN IF NOT EXISTS delisted_at DATE;

CREATE TABLE IF NOT EXISTS mkt.factors (
    name            TEXT        PRIMARY KEY,
    expression      TEXT        NOT NULL,
    source          TEXT        NOT NULL CHECK (source IN ('seed', 'llm', 'manual')),
    status          TEXT        NOT NULL DEFAULT 'candidate' CHECK (status IN ('candidate', 'active', 'retired')),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_validated  DATE,
    retired_at      DATE,
    factors_version TEXT        NOT NULL
);

CREATE TABLE IF NOT EXISTS mkt.factor_metrics (
    factor          TEXT        NOT NULL REFERENCES mkt.factors (name),
    horizon         SMALLINT    NOT NULL,
    window_start    DATE        NOT NULL,
    window_end      DATE        NOT NULL,
    ic              REAL,
    rank_ic         REAL,
    icir            REAL,
    rank_icir       REAL,
    hit             REAL,
    coverage        REAL,
    turnover        REAL,
    n_days          INT,
    direction       SMALLINT    NOT NULL,
    accepted        BOOLEAN     NOT NULL,
    validated_at    TIMESTAMPTZ NOT NULL,
    factors_version TEXT        NOT NULL,
    PRIMARY KEY (factor, horizon, window_start, window_end)
);

CREATE TABLE IF NOT EXISTS mkt.factor_ic_daily (
    factor  TEXT     NOT NULL,
    horizon SMALLINT NOT NULL,
    d       DATE     NOT NULL,
    ic      REAL,
    rank_ic REAL,
    n       INT,
    PRIMARY KEY (factor, horizon, d)
);

CREATE INDEX IF NOT EXISTS factor_ic_daily_factor_horizon_idx ON mkt.factor_ic_daily (factor, horizon);

GRANT SELECT, INSERT, UPDATE, DELETE ON mkt.factors TO hm_analytics;
GRANT SELECT, INSERT, UPDATE, DELETE ON mkt.factor_metrics TO hm_analytics;
GRANT SELECT, INSERT, UPDATE, DELETE ON mkt.factor_ic_daily TO hm_analytics;
GRANT SELECT ON mkt.factors TO hm_gateway;
GRANT SELECT ON mkt.factor_metrics TO hm_gateway;
GRANT SELECT ON mkt.factor_ic_daily TO hm_gateway;

COMMENT ON COLUMN mkt.symbols.delisted_at IS 'date (Asia/Ho_Chi_Minh) the symbols job retired the name because VCI stopped listing it; NULL while listed';

COMMENT ON COLUMN mkt.factors.name IS 'unique factor name, e.g. ROC5, REV5';
COMMENT ON COLUMN mkt.factors.expression IS 'factor DSL expression (ASCII, $field and operator calls), parsed by horsemoon_analytics.factor_dsl';
COMMENT ON COLUMN mkt.factors.source IS 'seed | llm | manual';
COMMENT ON COLUMN mkt.factors.status IS 'candidate | active | retired; only validate/maintain change it, and a retired row stays retired';
COMMENT ON COLUMN mkt.factors.created_at IS 'when the factor was first stored';
COMMENT ON COLUMN mkt.factors.last_validated IS 'date of the last validation that passed; NULL = never validated as active';
COMMENT ON COLUMN mkt.factors.retired_at IS 'date maintain retired the factor; NULL = not retired';
COMMENT ON COLUMN mkt.factors.factors_version IS 'horsemoon_analytics.FACTORS_VERSION that last wrote the expression';

COMMENT ON COLUMN mkt.factor_metrics.factor IS 'mkt.factors.name';
COMMENT ON COLUMN mkt.factor_metrics.horizon IS 'sessions, forward return from the t+1 close: close[t+1+h]/close[t+1] − 1 (5, 10 or 20)';
COMMENT ON COLUMN mkt.factor_metrics.window_start IS 'requested window start (may be a non-session date)';
COMMENT ON COLUMN mkt.factor_metrics.window_end IS 'requested window end (may be a non-session date)';
COMMENT ON COLUMN mkt.factor_metrics.ic IS 'ratio −1..1, mean over window sessions of the cross-sectional Pearson correlation; NULL = not computable';
COMMENT ON COLUMN mkt.factor_metrics.rank_ic IS 'ratio −1..1, mean cross-sectional Spearman correlation; NULL = not computable';
COMMENT ON COLUMN mkt.factor_metrics.icir IS 'ratio, mean / stdev (ddof 1) of the daily IC, not annualised; NULL = not computable';
COMMENT ON COLUMN mkt.factor_metrics.rank_icir IS 'ratio, mean / stdev (ddof 1) of the daily RankIC, not annualised; NULL = not computable';
COMMENT ON COLUMN mkt.factor_metrics.hit IS 'ratio 0–1, share of counted sessions with RankIC > 0';
COMMENT ON COLUMN mkt.factor_metrics.coverage IS 'ratio 0–1, mean over window sessions of universe names with a finite factor / universe names';
COMMENT ON COLUMN mkt.factor_metrics.turnover IS 'ratio 0–1, mean over sessions of the mean absolute change of the fractional cross-sectional rank';
COMMENT ON COLUMN mkt.factor_metrics.n_days IS 'sessions counted (cross-section of at least 30 names)';
COMMENT ON COLUMN mkt.factor_metrics.direction IS '+1 or −1 when IC, RankIC, ICIR and RankICIR share that sign (trade the factor that way); 0 = signs disagree, rejected';
COMMENT ON COLUMN mkt.factor_metrics.accepted IS 'true when every metric passes the provisional thresholds in absolute value';
COMMENT ON COLUMN mkt.factor_metrics.validated_at IS 'when this row was computed';
COMMENT ON COLUMN mkt.factor_metrics.factors_version IS 'horsemoon_analytics.FACTORS_VERSION that computed the row';

COMMENT ON COLUMN mkt.factor_ic_daily.factor IS 'mkt.factors.name';
COMMENT ON COLUMN mkt.factor_ic_daily.horizon IS 'sessions, as in factor_metrics.horizon';
COMMENT ON COLUMN mkt.factor_ic_daily.d IS 'session the factor was observed (the label starts at the t+1 close)';
COMMENT ON COLUMN mkt.factor_ic_daily.ic IS 'ratio −1..1, cross-sectional Pearson correlation of session d; NULL = under 30 names';
COMMENT ON COLUMN mkt.factor_ic_daily.rank_ic IS 'ratio −1..1, cross-sectional Spearman correlation of session d; NULL = under 30 names';
COMMENT ON COLUMN mkt.factor_ic_daily.n IS 'names with both a finite factor and a finite label on d';

-- +goose Down
DROP TABLE IF EXISTS mkt.factor_ic_daily, mkt.factor_metrics, mkt.factors;
ALTER TABLE mkt.symbols DROP COLUMN IF EXISTS delisted_at;
