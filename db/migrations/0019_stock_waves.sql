-- +goose Up
-- Weekly RRG per ticker vs VN-Index (docs/10 §1 maths, applied per ticker). Written nightly by
-- py/analytics; hm_gateway reads it through the default SELECT privileges from 0001.
CREATE TABLE mkt.stock_waves (
    symbol       TEXT NOT NULL,
    d            DATE NOT NULL,                 -- last session of the week, or the run date for the open week
    rs_ratio     REAL NOT NULL,
    rs_momentum  REAL NOT NULL,
    phase        TEXT NOT NULL,                 -- leading | weakening | lagging | improving
    PRIMARY KEY (symbol, d)
);
CREATE INDEX stock_waves_d ON mkt.stock_waves (d);

GRANT SELECT, INSERT, UPDATE, DELETE ON mkt.stock_waves TO hm_analytics;

-- +goose Down
DROP TABLE IF EXISTS mkt.stock_waves;
