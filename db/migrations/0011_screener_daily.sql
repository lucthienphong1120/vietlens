-- +goose Up
-- Bộ lọc Hiệu suất / Tích lũy / Hồi & Điều chỉnh (docs/14 §0.2–§3): one row per symbol and session,
-- written nightly by hm-analytics, read by the Gateway. Prices are BIGINT đồng, ratios are REAL
-- decimals (0.053 = 5.3%); NULL = not computable, never 0.

CREATE TABLE IF NOT EXISTS mkt.screener_daily (
    symbol        TEXT     NOT NULL,
    d             DATE     NOT NULL,
    c             BIGINT,
    ref           BIGINT,
    ceil          BIGINT,
    floor         BIGINT,
    r1            REAL,
    r5            REAL,
    r21           REAL,
    r63           REAL,
    rytd          REAL,
    a5            BIGINT,
    a21           BIGINT,
    a63           BIGINT,
    ytd_base      BIGINT,
    ytd_n         SMALLINT,
    sigma63       REAL,
    active20      SMALLINT,
    ceil5         SMALLINT,
    floor5        SMALLINT,
    locked3       BOOLEAN,
    band_breach   BOOLEAN,
    spark         JSONB,
    box_n         SMALLINT,
    box_from      DATE,
    box_hh        BIGINT,
    box_ll        BIGINT,
    box_width     REAL,
    er            REAL,
    vol_boost     REAL,
    cmf           REAL,
    udv           REAL,
    pre60         REAL,
    fails         JSONB,
    trig_up       BIGINT,
    chk_box       BOOLEAN,
    chk_er        BOOLEAN,
    chk_vol       BOOLEAN,
    chk_fails     BOOLEAN,
    dip5          REAL,
    dip21         REAL,
    dip63         REAL,
    bounce5       REAL,
    bounce21      REAL,
    bounce63      REAL,
    pos5          REAL,
    pos21         REAL,
    pos63         REAL,
    swings        JSONB,
    sup_level     BIGINT,
    sup_kind      TEXT CHECK (sup_kind IN ('swing', 'ma50', 'ma200')),
    sup_touches   SMALLINT,
    sup_dist      REAL,
    min_l5        BIGINT,
    b_strength    REAL,
    close_loc     REAL,
    model_version TEXT     NOT NULL,
    PRIMARY KEY (symbol, d)
);

CREATE INDEX IF NOT EXISTS screener_daily_d_idx ON mkt.screener_daily (d);

GRANT SELECT, INSERT, UPDATE, DELETE ON mkt.screener_daily TO hm_analytics;
GRANT SELECT ON mkt.screener_daily TO hm_gateway;

COMMENT ON COLUMN mkt.screener_daily.c IS 'đồng, close of session d';
COMMENT ON COLUMN mkt.screener_daily.ref IS 'đồng, reference of d: previous close (UPCOM: previous VWAP rounded to 100đ when inside that session range)';
COMMENT ON COLUMN mkt.screener_daily.ceil IS 'đồng, estimated ceiling of d (ref × (1 + band), rounded down to a tick)';
COMMENT ON COLUMN mkt.screener_daily.floor IS 'đồng, estimated floor of d (ref × (1 − band), rounded up to a tick)';
COMMENT ON COLUMN mkt.screener_daily.r1 IS 'fraction (0.053 = 5.3%), C/ref − 1';
COMMENT ON COLUMN mkt.screener_daily.r5 IS 'fraction, C_t/C(J−5) − 1; NULL = under 6 sessions or under 80% active in the window';
COMMENT ON COLUMN mkt.screener_daily.r21 IS 'fraction, C_t/C(J−21) − 1; NULL as r5';
COMMENT ON COLUMN mkt.screener_daily.r63 IS 'fraction, C_t/C(J−63) − 1; NULL as r5';
COMMENT ON COLUMN mkt.screener_daily.rytd IS 'fraction, C_t/ytd_base − 1; NULL as r5';
COMMENT ON COLUMN mkt.screener_daily.a5 IS 'đồng, next-session anchor C(J+1−5): tomorrow''s 5-session return is last/a5 − 1';
COMMENT ON COLUMN mkt.screener_daily.a21 IS 'đồng, next-session anchor C(J+1−21)';
COMMENT ON COLUMN mkt.screener_daily.a63 IS 'đồng, next-session anchor C(J+1−63)';
COMMENT ON COLUMN mkt.screener_daily.ytd_base IS 'đồng, close of the last session of the previous year';
COMMENT ON COLUMN mkt.screener_daily.ytd_n IS 'sessions since the ytd_base session';
COMMENT ON COLUMN mkt.screener_daily.sigma63 IS 'fraction, population stdev of the last 63 daily log returns';
COMMENT ON COLUMN mkt.screener_daily.active20 IS 'sessions, of the last 20 market sessions, with a bar of volume > 0';
COMMENT ON COLUMN mkt.screener_daily.ceil5 IS 'sessions, among the last 5, closing at the estimated ceiling';
COMMENT ON COLUMN mkt.screener_daily.floor5 IS 'sessions, among the last 5, closing at the estimated floor';
COMMENT ON COLUMN mkt.screener_daily.locked3 IS 'ceiling/floor lock proxy (at a limit and H = L) in the last 3 sessions';
COMMENT ON COLUMN mkt.screener_daily.band_breach IS '|r1| > daily band + 0.001: bad data or an unadjusted corporate action';
COMMENT ON COLUMN mkt.screener_daily.spark IS 'array of closes in đồng, up to 21, t−20..t';
COMMENT ON COLUMN mkt.screener_daily.box_n IS 'sessions in the accumulation box (20 when no box was found)';
COMMENT ON COLUMN mkt.screener_daily.box_from IS 'date of the first bar of the box';
COMMENT ON COLUMN mkt.screener_daily.box_hh IS 'đồng, highest high of the box';
COMMENT ON COLUMN mkt.screener_daily.box_ll IS 'đồng, lowest low of the box';
COMMENT ON COLUMN mkt.screener_daily.box_width IS 'fraction, (HH − LL)/LL of the box';
COMMENT ON COLUMN mkt.screener_daily.er IS 'ratio 0–1, efficiency ratio of closes over the box';
COMMENT ON COLUMN mkt.screener_daily.vol_boost IS 'x, mean volume of the box / mean of the 60 sessions before it; NULL under 60 sessions';
COMMENT ON COLUMN mkt.screener_daily.cmf IS 'ratio −1..1, Chaikin money flow over the box';
COMMENT ON COLUMN mkt.screener_daily.udv IS 'x, up-day volume / down-day volume in the box; NULL without down volume';
COMMENT ON COLUMN mkt.screener_daily.pre60 IS 'fraction, C_(t−N)/C_(t−N−60) − 1';
COMMENT ON COLUMN mkt.screener_daily.fails IS '{"up": ["yyyy-mm-dd"…], "dn": […]} failed breaks of the 10-session high/low inside the box';
COMMENT ON COLUMN mkt.screener_daily.trig_up IS 'đồng, box high + 1 tick';
COMMENT ON COLUMN mkt.screener_daily.chk_box IS 'a box of N ≥ 20 with width ≤ 12% was found';
COMMENT ON COLUMN mkt.screener_daily.chk_er IS 'er ≤ 0.3';
COMMENT ON COLUMN mkt.screener_daily.chk_vol IS 'vol_boost ≥ 1.5';
COMMENT ON COLUMN mkt.screener_daily.chk_fails IS 'failed breaks up ≥ 1, down ≥ 1 and at least 3 in total';
COMMENT ON COLUMN mkt.screener_daily.dip5 IS 'fraction, C/HH − 1 over 5 sessions (≤ 0)';
COMMENT ON COLUMN mkt.screener_daily.dip21 IS 'fraction, C/HH − 1 over 21 sessions';
COMMENT ON COLUMN mkt.screener_daily.dip63 IS 'fraction, C/HH − 1 over 63 sessions';
COMMENT ON COLUMN mkt.screener_daily.bounce5 IS 'fraction, C/LL − 1 over 5 sessions (≥ 0)';
COMMENT ON COLUMN mkt.screener_daily.bounce21 IS 'fraction, C/LL − 1 over 21 sessions';
COMMENT ON COLUMN mkt.screener_daily.bounce63 IS 'fraction, C/LL − 1 over 63 sessions';
COMMENT ON COLUMN mkt.screener_daily.pos5 IS 'ratio 0–1, (C − LL)/(HH − LL) over 5 sessions; NULL when HH = LL';
COMMENT ON COLUMN mkt.screener_daily.pos21 IS 'ratio 0–1 over 21 sessions';
COMMENT ON COLUMN mkt.screener_daily.pos63 IS 'ratio 0–1 over 63 sessions';
COMMENT ON COLUMN mkt.screener_daily.swings IS '[{"level": đồng, "touches": int}] swing-low zones, ascending';
COMMENT ON COLUMN mkt.screener_daily.sup_level IS 'đồng, nearest support at or under the close (swing zone, MA50 or MA200)';
COMMENT ON COLUMN mkt.screener_daily.sup_kind IS 'swing | ma50 | ma200';
COMMENT ON COLUMN mkt.screener_daily.sup_touches IS 'touches of the swing zone; NULL for a moving average';
COMMENT ON COLUMN mkt.screener_daily.sup_dist IS 'ATR14 units, (C − sup_level)/ATR14';
COMMENT ON COLUMN mkt.screener_daily.min_l5 IS 'đồng, lowest low of the last 5 sessions';
COMMENT ON COLUMN mkt.screener_daily.b_strength IS 'ATR14 units, (C − min_l5)/ATR14 when min_l5 is within 0.5 ATR of a support, else NULL';
COMMENT ON COLUMN mkt.screener_daily.close_loc IS 'ratio 0–1, (C − L)/(H − L) of session d; NULL when H = L';
COMMENT ON COLUMN mkt.screener_daily.model_version IS 'screener.SCREENER_VERSION that wrote the row';

-- +goose Down
DROP TABLE IF EXISTS mkt.screener_daily;
