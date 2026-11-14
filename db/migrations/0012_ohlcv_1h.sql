-- +goose Up
-- Hourly OHLCV for the chart page's 1H / 4H (4H is built from these in the browser). Written by
-- hm-ingest intraday_bars_1h (VCI ONE_HOUR), read by the Gateway. Prices BIGINT đồng, ts UTC (bar open).
-- Wrapped in a DO block so `task db:migrate` can replay it.

DO $$
BEGIN
    IF to_regclass('mkt.ohlcv_1h') IS NULL THEN
        CREATE TABLE mkt.ohlcv_1h (
            symbol  TEXT NOT NULL,
            ts      TIMESTAMPTZ NOT NULL,
            o       BIGINT NOT NULL,
            h       BIGINT NOT NULL,
            l       BIGINT NOT NULL,
            c       BIGINT NOT NULL,
            v       BIGINT NOT NULL CHECK (v >= 0),
            source  TEXT NOT NULL,
            PRIMARY KEY (symbol, ts)
);
    END IF;
END $$;

SELECT create_hypertable('mkt.ohlcv_1h', 'ts', chunk_time_interval => INTERVAL '30 days', if_not_exists => TRUE);
-- Compress after 30 days; no retention (about 3 years are kept). Enabled once: TimescaleDB rejects
-- re-setting compression on a hypertable that already has compressed chunks (replay safety).
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM timescaledb_information.hypertables
        WHERE hypertable_schema = 'mkt' AND hypertable_name = 'ohlcv_1h' AND compression_enabled
    ) THEN
        ALTER TABLE mkt.ohlcv_1h SET (timescaledb.compress, timescaledb.compress_segmentby = 'symbol', timescaledb.compress_orderby = 'ts DESC');
    END IF;
END $$;
SELECT add_compression_policy('mkt.ohlcv_1h', INTERVAL '30 days', if_not_exists => TRUE);

GRANT SELECT, INSERT, UPDATE, DELETE ON mkt.ohlcv_1h TO hm_ingest;
GRANT SELECT ON mkt.ohlcv_1h TO hm_gateway;

-- +goose Down
DROP TABLE IF EXISTS mkt.ohlcv_1h;
