package store

// T10 — Postgres.ScreenerRows over a temp database (testdb_test.go); snapshots on non-trading days are never live. It needs migration
// 0011 (mkt.screener_daily), which does not exist yet: the seed fails until it does.
//
// Pinned here (see "API pinned by tests" in internal/analysis/screeners_live_test.go):
//
//	type ScreenerStore interface { ScreenerRows(ctx) ([]analysis.ScrInput, domain.Meta, error) }
//
// One row per listed symbol that has a screener_daily row on max(screener_daily.d), ordered by
// symbol. Ratios/NULLs/JSONB/indicator joins/snapshot/delayed bar/ex-today as in the asserts.
// value20 NULL → 0. Meta: closed, source "db", asOf = max d; zero rows → Missing ["screeners"].

import (
	"context"
	"math"
	"reflect"
	"testing"
	"time"

	"github.com/horsemoon/gateway/internal/analysis"
	"github.com/horsemoon/gateway/internal/domain"
)

// screenerSeed: latest screener day 2026-11-06.
//
//	AAA  HOSE VN30 steel, full row, indicators, a live snapshot today with an empty ask, a delayed 1-minute bar
//	BBB  HNX, every optional column NULL, no indicators, no snapshot, a newer bar than the screener row
//	CCC  UPCOM, sector without short name, adjusting action with ex_date = today (VN)
//	DDD  HOSE, only a non-adjusting action today, a cash dividend yesterday, snapshot with ask volume
//	EEE  HOSE, last screener row is a day older than the latest: excluded
//	FFF  HOSE, delisted: excluded
const screenerSeed = `
INSERT INTO mkt.sectors (code, level, name_vi, slug, short) VALUES
  ('1757', 2, 'Thép và vật liệu', 'steel', 'Thép'),
  ('8633', 2, 'Bất động sản', 'realestate', NULL);
INSERT INTO mkt.symbols (symbol, name, exchange, sector_code, is_vn30, status) VALUES
  ('AAA', 'Công ty AAA', 'HOSE', '1757', true, 'listed'),
  ('BBB', 'Công ty BBB', 'HNX', NULL, false, 'listed'),
  ('CCC', 'Công ty CCC', 'UPCOM', '8633', false, 'listed'),
  ('DDD', 'Công ty DDD', 'HOSE', '1757', false, 'listed'),
  ('EEE', 'Công ty EEE', 'HOSE', '1757', false, 'listed'),
  ('FFF', 'Công ty FFF', 'HOSE', '1757', false, 'delisted');
INSERT INTO mkt.ohlcv_daily (symbol, d, o, h, l, c, v, source) VALUES
  ('AAA', '2026-11-06', 49000, 50500, 48800, 50000, 1000000, 't'),
  ('BBB', '2026-11-06', 9000, 9100, 8900, 9000, 1000, 't'),
  ('BBB', '2026-11-07', 9000, 9100, 8900, 9050, 1000, 't'),
  ('CCC', '2026-11-06', 12000, 12100, 11900, 12000, 5000, 't'),
  ('DDD', '2026-11-06', 30000, 30500, 29900, 30000, 100000, 't'),
  ('EEE', '2026-11-05', 20000, 20500, 19900, 20000, 100000, 't'),
  ('FFF', '2026-11-06', 20000, 20500, 19900, 20000, 100000, 't');

INSERT INTO mkt.screener_daily (symbol, d, c, ref, ceil, floor, r1, r5, r21, r63, rytd, a5, a21, a63, ytd_base, ytd_n,
    sigma63, active20, ceil5, floor5, locked3, band_breach, spark,
    box_n, box_from, box_hh, box_ll, box_width, er, vol_boost, cmf, udv, pre60, fails, trig_up,
    chk_box, chk_er, chk_vol, chk_fails,
    dip5, dip21, dip63, bounce5, bounce21, bounce63, pos5, pos21, pos63, swings,
    sup_level, sup_kind, sup_touches, sup_dist, min_l5, b_strength, close_loc, model_version)
VALUES ('AAA', '2026-11-06', 50000, 49000, 52400, 45600, 0.0204, 0.0417, 0.1111, 0.25, 0.19, 48000, 45000, 40000, 42000, 100,
    0.021, 20, 2, 1, true, false, '[48000, 49000, 50000]',
    45, '2026-09-04', 52000, 47000, 0.1064, 0.25, 1.8, 0.12, 1.4, 0.05, '{"up": ["2026-10-20"], "dn": ["2026-10-02", "2026-10-28"]}', 52100,
    true, true, true, true,
    -0.05, -0.20, -0.30, 0.01, 0.05, 0.10, 0.5, 0.25, 0.4, '[{"level": 45000, "touches": 2}, {"level": 48000, "touches": 3}]',
    48000, 'swing', 3, 0.4, 47500, 1.5, 0.6, 't');

INSERT INTO mkt.screener_daily (symbol, d, c, ref, ceil, floor, active20, ceil5, floor5, locked3, band_breach, spark,
    box_n, chk_box, chk_er, chk_vol, chk_fails, fails, swings, model_version)
VALUES
  ('BBB', '2026-11-06', 9000, 9000, 9900, 8100, 12, 0, 0, false, false, '[]', 20, false, false, false, false, '{"up": [], "dn": []}', '[]', 't'),
  ('CCC', '2026-11-06', 12000, 12000, 13800, 10200, 20, 0, 0, false, false, '[]', 20, false, false, false, false, '{"up": [], "dn": []}', '[]', 't'),
  ('DDD', '2026-11-06', 30000, 29500, 31500, 27500, 20, 0, 0, false, false, '[]', 20, false, false, false, false, '{"up": [], "dn": []}', '[]', 't'),
  ('EEE', '2026-11-05', 20000, 20000, 21400, 18600, 20, 0, 0, false, false, '[]', 20, false, false, false, false, '{"up": [], "dn": []}', '[]', 't'),
  ('FFF', '2026-11-06', 20000, 20000, 21400, 18600, 20, 0, 0, false, false, '[]', 20, false, false, false, false, '{"up": [], "dn": []}', '[]', 't');

INSERT INTO mkt.indicators_daily (symbol, d, ma50, ma200, rsi14, atr14, vol_ratio20, value20) VALUES
  ('AAA', '2026-11-06', 47500, 41000, 48.26, 1100, 1.567, 12340000000),
  ('DDD', '2026-11-06', 29000, NULL, NULL, NULL, NULL, 8000000000),
  -- a stale indicator row of another day must not be picked up for BBB
  ('BBB', '2026-11-05', 8800, 8000, 50, 150, 1.0, 1000000000);

-- The live rows are stamped now(): make today a trading day so the test passes on weekends too.
INSERT INTO mkt.trading_calendar (d, is_trading) VALUES ((now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, true)
  ON CONFLICT (d) DO UPDATE SET is_trading = true;
INSERT INTO mkt.quotes_snapshot (symbol, ts, last, ref, ceil, floor, total_v, bid_v, ask_v) VALUES
  ('AAA', now(), 53500, 50000, 53500, 46500, 800000, '{100,200,0}', '{0,0,0}'),
  ('DDD', now(), 30500, 30000, 32100, 27900, 90000, '{100,0,0}', '{50,0,0}'),
  -- same VN day as CCC's last bar: not a live quote
  ('CCC', '2026-11-06 07:00:00+00', 12000, 12000, 13800, 10200, 4000, '{}', '{}');

-- 30 minutes old: visible to the 15-minute-delayed tier
INSERT INTO mkt.ohlcv_1m (symbol, ts, o, h, l, c, v) VALUES
  ('AAA', now() - interval '30 minutes', 50800, 51000, 50700, 50900, 1000);

INSERT INTO mkt.corporate_actions (symbol, ex_date, type, ratio, cash, source) VALUES
  ('CCC', (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, 'stock_dividend', 0.1, NULL, 't'),
  ('DDD', (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, 'agm', NULL, NULL, 't'),
  ('DDD', (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - 1, 'cash_dividend', NULL, 1000, 't'),
  ('AAA', (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date + 5, 'cash_dividend', NULL, 500, 't');
`

func openScreeners(t *testing.T, seed string) (*Postgres, context.Context) {
	t.Helper()
	url := tempDB(t, seed)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	t.Cleanup(cancel)
	pg, err := NewPostgres(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pg.Close)
	var _ ScreenerStore = pg
	return pg, ctx
}

func nearF(t *testing.T, name string, got *float64, want float64) {
	t.Helper()
	// REAL columns: float32 precision.
	if got == nil || math.Abs(*got-want) > 1e-4 {
		t.Errorf("%s = %v, want %v", name, got, want)
	}
}

func nilF(t *testing.T, name string, got *float64) {
	t.Helper()
	if got != nil {
		t.Errorf("%s = %v, want nil (NULL stays nil, never 0)", name, *got)
	}
}

func dateStr(d time.Time) string { return d.Format(time.DateOnly) }

func TestScreenerRowsFromDB(t *testing.T) {
	pg, ctx := openScreeners(t, screenerSeed)
	rows, meta, err := pg.ScreenerRows(ctx)
	if err != nil {
		t.Fatal(err)
	}
	by := map[string]analysis.ScrInput{}
	var order []string
	for _, r := range rows {
		by[r.Symbol] = r
		order = append(order, r.Symbol)
	}
	if !reflect.DeepEqual(order, []string{"AAA", "BBB", "CCC", "DDD"}) {
		t.Fatalf("symbols = %v, want AAA BBB CCC DDD in order (EEE is a day stale, FFF delisted)", order)
	}

	a := by["AAA"]
	if a.Name != "Công ty AAA" || a.Exchange != "HOSE" || !a.VN30 || a.Sector != "Thép" || a.SectorID != "steel" {
		t.Errorf("AAA identity: %+v", a)
	}
	if dateStr(a.D) != "2026-11-06" || dateStr(a.BarD) != "2026-11-06" {
		t.Errorf("AAA dates D %v BarD %v", a.D, a.BarD)
	}
	if a.C != 50000 || a.Ref != 49000 || a.Ceil != 52400 || a.Floor != 45600 {
		t.Errorf("AAA c/ref/ceil/floor: %d %d %d %d", a.C, a.Ref, a.Ceil, a.Floor)
	}
	nearF(t, "r1", a.R1, 0.0204)
	nearF(t, "r5", a.R5, 0.0417)
	nearF(t, "r21", a.R21, 0.1111)
	nearF(t, "r63", a.R63, 0.25)
	nearF(t, "rytd", a.RYTD, 0.19)
	if a.A5 == nil || *a.A5 != 48000 || *a.A21 != 45000 || *a.A63 != 40000 || *a.YtdBase != 42000 || a.YtdN == nil || *a.YtdN != 100 {
		t.Errorf("AAA anchors: %+v", a)
	}
	nearF(t, "sigma63", a.Sigma63, 0.021)
	if a.Active20 != 20 || a.Ceil5 != 2 || a.Floor5 != 1 || !a.Locked3 || a.BandBreach {
		t.Errorf("AAA counters: %+v", a)
	}
	if !reflect.DeepEqual(a.Spark, []int64{48000, 49000, 50000}) {
		t.Errorf("spark (JSONB) = %v", a.Spark)
	}
	if a.BoxN != 45 || a.BoxFrom == nil || dateStr(*a.BoxFrom) != "2026-09-04" || *a.BoxHH != 52000 || *a.BoxLL != 47000 || *a.TrigUp != 52100 {
		t.Errorf("AAA box: %+v", a)
	}
	nearF(t, "box_width", a.BoxWidth, 0.1064)
	nearF(t, "er", a.ER, 0.25)
	nearF(t, "vol_boost", a.VolBoost, 1.8)
	nearF(t, "cmf", a.CMF, 0.12)
	nearF(t, "udv", a.UDV, 1.4)
	nearF(t, "pre60", a.Pre60, 0.05)
	if !reflect.DeepEqual(a.FailsUp, []string{"2026-10-20"}) || !reflect.DeepEqual(a.FailsDn, []string{"2026-10-02", "2026-10-28"}) {
		t.Errorf("fails (JSONB) = %v %v", a.FailsUp, a.FailsDn)
	}
	if !a.ChkBox || !a.ChkER || !a.ChkVol || !a.ChkFails {
		t.Errorf("checks: %+v", a)
	}
	nearF(t, "dip21", a.Dip21, -0.20)
	nearF(t, "bounce63", a.Bounce63, 0.10)
	nearF(t, "pos21", a.Pos21, 0.25)
	if !reflect.DeepEqual(a.Swings, []analysis.ScrSwing{{Level: 45000, Touches: 2}, {Level: 48000, Touches: 3}}) {
		t.Errorf("swings (JSONB) = %v", a.Swings)
	}
	if a.SupLevel == nil || *a.SupLevel != 48000 || a.SupKind != "swing" || a.SupTouches == nil || *a.SupTouches != 3 || a.MinL5 == nil || *a.MinL5 != 47500 {
		t.Errorf("AAA support: %+v", a)
	}
	nearF(t, "sup_dist", a.SupDist, 0.4)
	nearF(t, "b_strength", a.BStrength, 1.5)
	nearF(t, "close_loc", a.CloseLoc, 0.6)

	// Joined from indicators_daily on (symbol, d).
	if a.MA50 == nil || *a.MA50 != 47500 || a.MA200 == nil || *a.MA200 != 41000 || a.ATR14 == nil || *a.ATR14 != 1100 {
		t.Errorf("AAA indicators: ma50 %v ma200 %v atr %v", a.MA50, a.MA200, a.ATR14)
	}
	nearF(t, "rsi14", a.RSI14, 48.26)
	nearF(t, "vol_ratio20", a.VolRatio20, 1.567)
	if a.Value20 != 12_340_000_000 {
		t.Errorf("value20 = %v", a.Value20)
	}

	// Snapshot of today: Live via liveAfter, the book and the limits for the lock test.
	if a.Live == nil || a.Live.Last != 53500 || a.Live.Ref != 50000 || a.Live.TotalV != 800000 {
		t.Fatalf("AAA live: %+v", a.Live)
	}
	if a.SnapCeil != 53500 || a.SnapFloor != 46500 || !a.AskEmpty || a.BidEmpty {
		t.Errorf("AAA book: ceil %d floor %d askEmpty %v bidEmpty %v", a.SnapCeil, a.SnapFloor, a.AskEmpty, a.BidEmpty)
	}
	// Today's 1-minute bar that is old enough for Free, dated at its close, with the snapshot's ref.
	if a.Delayed == nil || a.Delayed.Last != 50900 || a.Delayed.Ref != 50000 {
		t.Errorf("AAA delayed: %+v", a.Delayed)
	}
	if a.ExToday {
		t.Error("AAA's cash dividend is 5 days away, not today")
	}

	// BBB: every optional column NULL stays nil.
	b := by["BBB"]
	if b.Sector != "" || b.SectorID != "" || b.VN30 || b.Exchange != "HNX" {
		t.Errorf("BBB identity: %+v", b)
	}
	if dateStr(b.D) != "2026-11-06" || dateStr(b.BarD) != "2026-11-07" {
		t.Errorf("BBB: D %v BarD %v (the bar is a day newer than the screener row)", b.D, b.BarD)
	}
	for name, p := range map[string]*float64{"r1": b.R1, "r5": b.R5, "r21": b.R21, "r63": b.R63, "rytd": b.RYTD, "sigma63": b.Sigma63,
		"box_width": b.BoxWidth, "er": b.ER, "vol_boost": b.VolBoost, "cmf": b.CMF, "udv": b.UDV, "pre60": b.Pre60,
		"dip5": b.Dip5, "dip21": b.Dip21, "bounce21": b.Bounce21, "pos63": b.Pos63, "sup_dist": b.SupDist,
		"b_strength": b.BStrength, "close_loc": b.CloseLoc, "rsi14": b.RSI14, "vol_ratio20": b.VolRatio20} {
		nilF(t, name, p)
	}
	if b.A5 != nil || b.A21 != nil || b.A63 != nil || b.YtdBase != nil || b.YtdN != nil || b.BoxHH != nil || b.BoxLL != nil || b.BoxFrom != nil ||
		b.TrigUp != nil || b.SupLevel != nil || b.SupTouches != nil || b.MinL5 != nil || b.MA50 != nil || b.MA200 != nil || b.ATR14 != nil {
		t.Errorf("BBB NULL integers must stay nil: %+v", b)
	}
	if b.Value20 != 0 || b.SupKind != "" {
		t.Errorf("BBB value20/sup_kind NULL → 0 / empty: %v %q", b.Value20, b.SupKind)
	}
	if b.Live != nil || b.Delayed != nil || b.SnapCeil != 0 || b.AskEmpty || b.BidEmpty {
		t.Errorf("BBB has no snapshot: %+v", b)
	}
	if b.Spark == nil || b.FailsUp == nil || b.FailsDn == nil || b.Swings == nil || len(b.Spark)+len(b.FailsUp)+len(b.FailsDn)+len(b.Swings) != 0 {
		t.Errorf("empty JSONB lists decode to empty non-nil slices: %#v %#v %#v %#v", b.Spark, b.FailsUp, b.FailsDn, b.Swings)
	}

	// CCC: the sector without a short name falls back to name_vi; adjusting action today; stale snapshot dropped.
	c := by["CCC"]
	if c.Sector != "Bất động sản" || c.SectorID != "realestate" || c.Exchange != "UPCOM" {
		t.Errorf("CCC sector/exchange: %q %q %q", c.Sector, c.SectorID, c.Exchange)
	}
	if !c.ExToday {
		t.Error("CCC has a stock_dividend with ex_date today (VN): ExToday must be set")
	}
	if c.Live != nil {
		t.Errorf("CCC snapshot is from the bar's own day: Live must be nil, got %+v", c.Live)
	}

	// DDD: an 'agm' today and a dividend yesterday do not count; ask volume present → AskEmpty false.
	d := by["DDD"]
	if d.ExToday {
		t.Error("DDD: only a non-adjusting action today and a dividend yesterday")
	}
	if d.Live == nil || d.AskEmpty || d.BidEmpty {
		t.Errorf("DDD book: live %+v askEmpty %v bidEmpty %v", d.Live, d.AskEmpty, d.BidEmpty)
	}
	if d.MA200 != nil || d.RSI14 != nil || d.ATR14 != nil {
		t.Errorf("DDD NULL indicators: %+v", d)
	}
	if d.Value20 != 8_000_000_000 {
		t.Errorf("DDD value20 %v", d.Value20)
	}

	if meta.Source != "db" || meta.Freshness != domain.FreshClosed || dateStr(meta.AsOf) != "2026-11-06" || !reflect.DeepEqual(meta.Missing, []string{"screeners_stale"}) {
		t.Errorf("meta %+v", meta)
	}
}

func TestScreenerRowsEmptyFlagsMissing(t *testing.T) {
	pg, ctx := openScreeners(t, `SELECT 1`)
	rows, meta, err := pg.ScreenerRows(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if rows == nil || len(rows) != 0 {
		t.Errorf("rows = %#v, want empty non-nil", rows)
	}
	if !reflect.DeepEqual(meta.Missing, []string{"screeners"}) {
		t.Errorf("meta.missing = %v, want [screeners]", meta.Missing)
	}
}

// The seed has a 2026-11-07 bar (BBB) newer than the screener day: stale. Same dates: not.
func TestScreenerRowsStaleFlag(t *testing.T) {
	pg, ctx := openScreeners(t, screenerSeed+`DELETE FROM mkt.ohlcv_daily WHERE d = '2026-11-07';`)
	_, meta, err := pg.ScreenerRows(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if meta.Missing == nil || len(meta.Missing) != 0 {
		t.Errorf("meta.missing = %#v, want [] when the screener day is the latest session", meta.Missing)
	}
}

// No depth data (empty arrays) is not a locked ceiling/floor.
func TestScreenerRowsEmptyBookIsNotLocked(t *testing.T) {
	pg, ctx := openScreeners(t, screenerSeed+`UPDATE mkt.quotes_snapshot SET ask_v = '{}', bid_v = '{}' WHERE symbol = 'AAA';`)
	rows, _, err := pg.ScreenerRows(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if a := rows[0]; a.Symbol != "AAA" || a.Live == nil || a.AskEmpty || a.BidEmpty {
		t.Errorf("AAA with an empty book: live %+v askEmpty %v bidEmpty %v", a.Live, a.AskEmpty, a.BidEmpty)
	}
}

// stockWavesSeed: latest wave date 2026-11-06 (a Friday).
//
//	AAA  15 weekly rows (only the last 12 are returned)
//	BBB  3 weekly rows
//	CCC  one row 100 days before the latest date: stale, dropped
//	EEE  14 rows 5 days apart, all inside 84 days (still only 12 returned)
//	DDD  3 weekly rows ending a week before the latest date (halted): dropped
//
// rs_ratio = 100 + k, rs_momentum = 200 + k, so k identifies the week.
const stockWavesSeed = `
INSERT INTO mkt.symbols (symbol, name, exchange, is_vn30, status) VALUES
  ('AAA', 'Công ty AAA', 'HOSE', true, 'listed'),
  ('BBB', 'Công ty BBB', 'HOSE', false, 'listed'),
  ('CCC', 'Công ty CCC', 'HOSE', false, 'listed'),
  ('DDD', 'Công ty DDD', 'HOSE', false, 'listed'),
  ('EEE', 'Công ty EEE', 'HOSE', false, 'listed');
INSERT INTO mkt.stock_waves (symbol, d, rs_ratio, rs_momentum, phase)
SELECT 'AAA', DATE '2026-11-06' - 7 * k, 100 + k, 200 + k, CASE WHEN k = 0 THEN 'leading' ELSE 'improving' END
FROM generate_series(0, 14) k;
INSERT INTO mkt.stock_waves (symbol, d, rs_ratio, rs_momentum, phase)
SELECT 'BBB', DATE '2026-11-06' - 7 * k, 90 + k, 190 + k, 'lagging'
FROM generate_series(0, 2) k;
INSERT INTO mkt.stock_waves (symbol, d, rs_ratio, rs_momentum, phase)
VALUES ('CCC', DATE '2026-11-06' - 100, 80, 180, 'lagging');
INSERT INTO mkt.stock_waves (symbol, d, rs_ratio, rs_momentum, phase)
SELECT 'EEE', DATE '2026-11-06' - 5 * k, 60 + k, 160 + k, 'lagging'
FROM generate_series(0, 13) k;
INSERT INTO mkt.stock_waves (symbol, d, rs_ratio, rs_momentum, phase)
SELECT 'DDD', DATE '2026-11-06' - 7 * (k + 1), 70 + k, 170 + k, 'lagging'
FROM generate_series(0, 2) k;
`

func TestStockWavesPostgres(t *testing.T) {
	pg, ctx := openScreeners(t, stockWavesSeed)
	var _ StockWaveStore = pg

	got, err := pg.StockWaves(ctx)
	if err != nil {
		t.Fatal(err)
	}

	aaa := got["AAA"]
	if len(aaa) != 12 {
		t.Fatalf("AAA has %d weeks, want the last 12", len(aaa))
	}
	for k, w := range aaa {
		wantD := time.Date(2026, 11, 6, 0, 0, 0, 0, time.UTC).AddDate(0, 0, -7*k)
		if dateStr(w.D) != dateStr(wantD) {
			t.Errorf("AAA[%d].D = %s, want %s (newest first)", k, dateStr(w.D), dateStr(wantD))
		}
		if math.Abs(w.RS-float64(100+k)) > 1e-4 || math.Abs(w.Mom-float64(200+k)) > 1e-4 {
			t.Errorf("AAA[%d] rs/mom = %v/%v, want %d/%d", k, w.RS, w.Mom, 100+k, 200+k)
		}
	}
	if aaa[0].Phase != "leading" || aaa[1].Phase != "improving" {
		t.Errorf("AAA phases = %q, %q", aaa[0].Phase, aaa[1].Phase)
	}

	if bbb := got["BBB"]; len(bbb) != 3 || bbb[0].Phase != "lagging" || bbb[0].RS < 89.9 || bbb[0].RS > 90.1 {
		t.Errorf("BBB = %+v, want its 3 rows, newest first", bbb)
	}
	if _, ok := got["CCC"]; ok {
		t.Errorf("CCC has only a row older than 12 weeks before the latest date: %+v", got["CCC"])
	}
	if n := len(got["EEE"]); n != 12 {
		t.Errorf("EEE has %d points, want at most 12", n)
	}
	if _, ok := got["DDD"]; ok {
		t.Errorf("DDD's newest week is before the latest date, it must be dropped: %+v", got["DDD"])
	}
}

func TestStockWavesEmpty(t *testing.T) {
	pg, ctx := openScreeners(t, "")
	got, err := pg.StockWaves(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 0 {
		t.Errorf("empty table gave %v", got)
	}
}

// liveOf seeds screenerSeed without its snapshots (whose ts is now()), adds one snapshot
// for AAA (last bar 2026-11-06, a Friday) at snapTS plus extra SQL, and returns AAA's Live.
func liveOf(t *testing.T, snapTS, extra string) *analysis.RTQuote {
	t.Helper()
	pg, ctx := openScreeners(t, screenerSeed+`
DELETE FROM mkt.quotes_snapshot;
INSERT INTO mkt.quotes_snapshot (symbol, ts, last, ref, ceil, floor, total_v, bid_v, ask_v)
VALUES ('AAA', '`+snapTS+`', 51000, 50000, 53500, 46500, 5000, '{100}', '{100}');
`+extra)
	rows, _, err := pg.ScreenerRows(ctx)
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range rows {
		if r.Symbol == "AAA" {
			if dateStr(r.BarD) != "2026-11-06" {
				t.Fatalf("AAA BarD = %v, want the EOD bar 2026-11-06 kept", r.BarD)
			}
			return r.Live
		}
	}
	t.Fatal("AAA missing from ScreenerRows")
	return nil
}

func TestScreenerRowsSnapshotSaturdayNotLive(t *testing.T) {
	// 2026-11-07 14:00 VN, a Saturday, no calendar row: Monday to Friday rule.
	if live := liveOf(t, "2026-11-07 07:00:00+00", ""); live != nil {
		t.Errorf("a Saturday snapshot must not be merged as live, got %+v", live)
	}
}

func TestScreenerRowsSnapshotCalendarHolidayNotLive(t *testing.T) {
	// 2026-11-09 is a Monday, marked closed in the calendar.
	live := liveOf(t, "2026-11-09 03:00:00+00",
		`INSERT INTO mkt.trading_calendar (d, is_trading, note) VALUES ('2026-11-09', false, 'holiday');`)
	if live != nil {
		t.Errorf("a calendar-holiday snapshot must not be merged as live, got %+v", live)
	}
}

func TestScreenerRowsSnapshotTradingWeekdayIsLive(t *testing.T) {
	// Guard: Monday 2026-11-09 with a calendar row is_trading=true, and a plain Tuesday.
	live := liveOf(t, "2026-11-10 03:00:00+00", "")
	if live == nil || live.Last != 51000 {
		t.Errorf("a normal weekday snapshot after the bar must be live, got %+v", live)
	}
	live = liveOf(t, "2026-11-09 03:00:00+00",
		`INSERT INTO mkt.trading_calendar (d, is_trading) VALUES ('2026-11-09', true);`)
	if live == nil || live.Last != 51000 {
		t.Errorf("a calendar-trading day snapshot must be live, got %+v", live)
	}
}
