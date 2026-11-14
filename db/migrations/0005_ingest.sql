-- +goose Up
-- WS-A ingest (docs/13-mvp-plan.md §3.1). Additive and re-runnable.

-- Point-in-time ratios: the date the quarter's statements were published (VCI publicDate),
-- so backtests only see ratios that were known on a given day (docs/10 §2).
ALTER TABLE mkt.ratios_quarterly ADD COLUMN IF NOT EXISTS published_at DATE;

-- World Bank series (CPI, GDP growth) are annual.
ALTER TABLE mkt.macro_meta DROP CONSTRAINT IF EXISTS macro_meta_freq_check;
ALTER TABLE mkt.macro_meta ADD CONSTRAINT macro_meta_freq_check
    CHECK (freq IN ('daily', 'weekly', 'monthly', 'quarterly', 'annual'));

-- +goose Down
-- Annual (World Bank) series cannot satisfy the old CHECK: remove them before restoring it.
DELETE FROM mkt.macro_series WHERE series_code IN (SELECT series_code FROM mkt.macro_meta WHERE freq = 'annual');
DELETE FROM mkt.macro_meta WHERE freq = 'annual';
ALTER TABLE mkt.macro_meta DROP CONSTRAINT IF EXISTS macro_meta_freq_check;
ALTER TABLE mkt.macro_meta ADD CONSTRAINT macro_meta_freq_check
    CHECK (freq IN ('daily', 'weekly', 'monthly', 'quarterly'));
ALTER TABLE mkt.ratios_quarterly DROP COLUMN IF EXISTS published_at;
