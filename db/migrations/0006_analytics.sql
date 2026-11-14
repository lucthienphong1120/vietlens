-- +goose Up
-- WS-B analytics (docs/13-mvp-plan.md §4, docs/10-analytics-methodology.md v0.2).
-- Additive only: extra indicator columns the pipeline already computes, sector level/members,
-- and the units/shapes of analytics columns written as comments so readers do not guess.

ALTER TABLE mkt.indicators_daily
    ADD COLUMN rs_mom         SMALLINT,          -- percentile 1–99 of ln(rs_line_t / rs_line_t−20)
    ADD COLUMN dryup          REAL,              -- SMA10(volume) / SMA50(volume)
    ADD COLUMN udv50          REAL,              -- Σ up-day volume / Σ down-day volume, 50 sessions
    ADD COLUMN tightness      REAL,              -- (max high − min low) / max high, 10 sessions
    ADD COLUMN beta252        REAL,
    ADD COLUMN ma50_slope10   REAL,
    ADD COLUMN ma200_slope20  REAL,
    ADD COLUMN base_status    TEXT CHECK (base_status IN ('forming', 'broken_out', 'failed', 'invalid')),
    ADD COLUMN breakout_date  DATE,
    ADD COLUMN value20        BIGINT;            -- 20-session average traded value, đồng

ALTER TABLE mkt.sector_waves
    ADD COLUMN level    SMALLINT CHECK (level BETWEEN 1 AND 3),   -- ICB level of sector_code
    ADD COLUMN members  SMALLINT;                                 -- stocks in the sector index

COMMENT ON COLUMN mkt.indicators_daily.base_depth IS 'fraction (0.053 = 5.3%), NULL without a valid base';
COMMENT ON COLUMN mkt.indicators_daily.pivot IS 'đồng; base high + 1 tick (doc 10 §4.1); set for forming, broken_out and failed bases';
COMMENT ON COLUMN mkt.scores_daily.rs_ratio IS 'stock RS rating, percentile 1–99 (snapshot rs[0])';
COMMENT ON COLUMN mkt.scores_daily.rs_momentum IS 'stock RS momentum, percentile 1–99 (snapshot rs[1])';
COMMENT ON COLUMN mkt.scores_daily.pivot_dist IS 'percent from pivot, positive = above (2.74 = +2.74%), NULL without a valid base';
COMMENT ON COLUMN mkt.scores_daily.rationale IS
    'shape in 0003; analysts[].score is NULL when the analyst lacks data (doc 10 §5), its points then say what is missing. Written for the run date only';
COMMENT ON COLUMN mkt.sector_waves.share IS 'percent of market traded value, 5-session average';
COMMENT ON COLUMN mkt.sector_waves.d IS 'last session of the week (Friday), or the run date for the still open week';
COMMENT ON COLUMN mkt.market_regime.breadth IS 'percent of liquid stocks above MA50';
COMMENT ON COLUMN mkt.market_regime.rationale IS
    '{"since": date, "sessions": int, "distributionDays": int, "distributionWindow": 25, "distributionThreshold": 4, "reasons": [{"k","v","text"}] x3}';
COMMENT ON COLUMN mkt.market_breadth.above_ma50 IS 'percent of symbols with an MA50';
COMMENT ON COLUMN mkt.signals.payload IS
    'analytics rows: {"source": "analytics", "d": date, ...}; type breakout {pivot, close, volX, confirmed, stage} · verdict_change {from, to, convergence, stage}';

-- +goose Down
ALTER TABLE mkt.sector_waves DROP COLUMN IF EXISTS members, DROP COLUMN IF EXISTS level;
ALTER TABLE mkt.indicators_daily
    DROP COLUMN IF EXISTS value20, DROP COLUMN IF EXISTS breakout_date, DROP COLUMN IF EXISTS base_status,
    DROP COLUMN IF EXISTS ma200_slope20, DROP COLUMN IF EXISTS ma50_slope10, DROP COLUMN IF EXISTS beta252,
    DROP COLUMN IF EXISTS tightness, DROP COLUMN IF EXISTS udv50, DROP COLUMN IF EXISTS dryup,
    DROP COLUMN IF EXISTS rs_mom;
