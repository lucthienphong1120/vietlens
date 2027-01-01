-- +goose Up
-- Public track record of the verdicts early / entry / pullback (docs/10 §11), appended weekly by
-- `hm-analytics verdicts publish`, read by the Gateway. One row per verdict and run.
CREATE TABLE IF NOT EXISTS mkt.verdict_performance (
    computed_at   TIMESTAMPTZ NOT NULL,
    verdict       TEXT        NOT NULL CHECK (verdict IN ('early', 'entry', 'pullback')),
    model_version TEXT        NOT NULL,
    history       TEXT        NOT NULL CHECK (history IN ('filling', 'complete', 'stalled')),
    target_from   DATE        NOT NULL,
    filled_to     DATE,
    scores_from   DATE        NOT NULL,
    scores_to     DATE        NOT NULL,
    candidates    INT         NOT NULL,
    trades        INT         NOT NULL,
    win_rate      REAL,
    mean_r        REAL,
    mean_sessions REAL,
    enough        BOOLEAN     NOT NULL,
    PRIMARY KEY (computed_at, verdict)
);

GRANT SELECT, INSERT ON mkt.verdict_performance TO hm_analytics;
GRANT SELECT ON mkt.verdict_performance TO hm_gateway;

COMMENT ON COLUMN mkt.verdict_performance.history IS 'filling = old sessions are still being scored (numbers are not public yet) | complete | stalled = filling stopped, numbers cover scores_from..scores_to only';
COMMENT ON COLUMN mkt.verdict_performance.target_from IS 'first session the full history covers';
COMMENT ON COLUMN mkt.verdict_performance.filled_to IS 'last session scored without a gap since target_from; NULL = none yet';
COMMENT ON COLUMN mkt.verdict_performance.candidates IS 'changes into the verdict, before orders that were skipped or not filled';
COMMENT ON COLUMN mkt.verdict_performance.win_rate IS 'ratio 0-1, share of trades with R > 0 after costs; NULL = no trades';
COMMENT ON COLUMN mkt.verdict_performance.mean_r IS 'mean result in units of the planned risk, after costs; NULL = no trades';
COMMENT ON COLUMN mkt.verdict_performance.enough IS 'true with at least 200 trades and 2 years of scores';

-- +goose Down
DROP TABLE IF EXISTS mkt.verdict_performance;
