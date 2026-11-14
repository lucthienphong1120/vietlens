package analysis

// T8 — merge live quotes into screener rows (pure). RED phase: these tests define
// scrLive and the Go API the screener endpoints share (T8–T12).
//
// API pinned by tests (everything below is in package analysis unless noted)
// ---------------------------------------------------------------------------
// Input (store → analysis). Prices are đồng, ratios are decimals (0.053 = 5.3%),
// NULL columns are nil pointers; value20 NULL becomes 0.
//
//	type ScrSwing struct{ Level int64; Touches int }
//	type ScrInput struct {
//	    Symbol, Name, Exchange, Sector, SectorID string   // Sector = sectors.short ?? name_vi
//	    VN30 bool
//	    D, BarD time.Time          // D = screener row date t; BarD = symbol's last ohlcv_daily bar
//	    C, Ref, Ceil, Floor int64  // screener_daily c/ref/ceil/floor of t
//	    R1, R5, R21, R63, RYTD *float64
//	    A5, A21, A63, YtdBase *int64
//	    YtdN *int
//	    Sigma63 *float64
//	    Active20, Ceil5, Floor5 int
//	    Locked3, BandBreach bool
//	    Spark []int64
//	    BoxN int; BoxFrom *time.Time; BoxHH, BoxLL *int64
//	    BoxWidth, ER, VolBoost, CMF, UDV, Pre60 *float64
//	    FailsUp, FailsDn []string   // yyyy-mm-dd
//	    TrigUp *int64
//	    ChkBox, ChkER, ChkVol, ChkFails bool
//	    Dip5, Dip21, Dip63, Bounce5, Bounce21, Bounce63, Pos5, Pos21, Pos63 *float64
//	    Swings []ScrSwing
//	    SupLevel *int64; SupKind string; SupTouches *int; SupDist *float64
//	    MinL5 *int64; BStrength, CloseLoc *float64
//	    MA50, MA200 *int64; RSI14 *float64; ATR14 *int64; VolRatio20 *float64  // indicators_daily
//	    Value20 float64                 // đồng, 20-bar mean traded value (indicators_daily.value20)
//	    Live, Delayed *RTQuote          // as Row.Live / Row.Delayed (store applies liveAfter / delayedQuote)
//	    SnapCeil, SnapFloor int64       // quotes_snapshot ceil/floor (đồng; 0 = unknown)
//	    AskEmpty, BidEmpty bool         // Σask_v = 0 / Σbid_v = 0 in the snapshot
//	    ExToday bool                    // adjusting corporate action with ex_date = VN today
//	}
//
// Wire (json tags are the OpenAPI names; prices thousand đồng 2dp, % 2dp):
//
//	type ScrRet struct{ D1, W1, M1, M3, YTD *float64 }          // json d1 w1 m1 m3 ytd
//	type ScrRow struct {
//	    Symbol, Name, Exchange, Sector, SectorID string; VN30 bool
//	    Price, Ref, Ceil, Floor float64; Live bool; Ret ScrRet; AdjPending bool
//	    Value20 float64 (tỷ); VolX *float64; Ceil5, Floor5 int; Locked bool
//	}
//	type scrView struct {              // result of scrLive
//	    ScrRow                          // embedded: the wire fields
//	    Spark []float64                 // thousand đồng, f-scaled, live price appended, kept to the last 21
//	    CeilLocked, FloorLocked bool    // today's lock (tier sees the live snapshot only)
//	    F float64                       // ex-date factor, 1 when none
//	    BoxHH, BoxLL, Trigger, MA50, MA200, MinL5, SupLevel *float64 // thousand đồng, f-scaled
//	    Swings []float64               // thousand đồng, f-scaled, ascending
//	    ... (the coder adds whatever T9/T11 need: Sigma63, YtdN, the *Dip/Bounce/Pos fields, checks)
//	}
//	func scrLive(in ScrInput, ent entitlement.Entitlements, now time.Time) scrView
//
// Query / pool (T9):
//
//	type ScrKind string; const ScrKindPerf, ScrKindAcc, ScrKindBounce ScrKind = "perf", "acc", "bounce"
//	type ScrQuery struct {
//	    Scope, Sector string; MinValue int; HideLocked bool   // defaults all, "", 5, true
//	    Period, By string       // perf: d1|w1|m1|m3|ytd (d1), ret|risk (ret)
//	    Group, Sort string      // acc: pass|near (pass), len|top|vol (len); bounce Sort: dip|strength|support (dip)
//	}
//	func ParseScrQuery(v url.Values, kind ScrKind) (ScrQuery, error)
//	type ScrPool struct {
//	    Views     []scrView // after floor, scope, sector, hideLocked; input order
//	    PreSector []scrView // same but before the sector filter (sector tables)
//	    Thin      int       // tier-visible, in-scope rows removed by the floor (active20<18, C<5000, value20<minValue); band_breach rows are dropped silently
//	    LockedRest int      // Free: non-VN30 rows passing the DEFAULT floor (minValue 5, hideLocked off, any scope/sector); Pro: 0
//	    Universe  int       // len(rows), every tier
//	    LockedSymbols []string // tier-visible rows removed by hideLocked (non-nil)
//	}
//	func scrPool(rows []ScrInput, q ScrQuery, ent entitlement.Entitlements, now time.Time) ScrPool
//	  Free (!ent.DeskAllSymbols): only VN30 rows exist in Views, PreSector, LockedSymbols and Thin; scope forced to vn30.
//
// Ranking (T11): Perf(pool ScrPool, q ScrQuery) PerfResult, Acc(...) AccResult, Bounce(...) BounceResult
// with the exact json names of the plan; Go field names are in the T11 test file.
//
// Store (T10, package store): ScreenerStore { ScreenerRows(ctx) ([]analysis.ScrInput, domain.Meta, error) }
// Handlers (T12, package bff): routesScreeners; store assertion fails → 501.

import (
	"math"
	"testing"
	"time"

	"github.com/horsemoon/gateway/internal/entitlement"
)

var (
	// Monday 10:00 in Ho Chi Minh; the last bar is the Friday before.
	scrNow  = time.Date(2026, 11, 9, 3, 0, 0, 0, time.UTC)
	scrBarD = time.Date(2026, 11, 6, 0, 0, 0, 0, time.UTC)
)

func scrF(v float64) *float64 { return &v }
func scrI(v int64) *int64     { return &v }

// scrBase is a liquid, unlocked HOSE VN30 row at EOD, no live data. Spark is 21
// closes ending at C.
func scrBase() ScrInput {
	n := 100
	spark := make([]int64, 21)
	for i := range spark {
		spark[i] = 40000 + 500*int64(i)
	}
	return ScrInput{
		Symbol: "AAA", Name: "Công ty AAA", Exchange: "HOSE", Sector: "Thép", SectorID: "steel", VN30: true,
		D: scrBarD, BarD: scrBarD,
		C: 50000, Ref: 49000, Ceil: 52400, Floor: 45600,
		R1: scrF(0.0204), R5: scrF(0.0417), R21: scrF(0.1111), R63: scrF(0.25), RYTD: scrF(0.19),
		A5: scrI(48000), A21: scrI(45000), A63: scrI(40000), YtdBase: scrI(42000), YtdN: &n,
		Active20: 20, Value20: 12_340_000_000, VolRatio20: scrF(1.567),
		Spark: spark,
		Ceil5: 1, Floor5: 0,
	}
}

func scrSnap(last, ref int64) *RTQuote {
	return &RTQuote{TS: scrNow.Add(-5 * time.Second), Last: last, Ref: ref, TotalV: 1_000_000}
}

func scrNear(t *testing.T, name string, got *float64, want float64) {
	t.Helper()
	if got == nil {
		t.Errorf("%s = nil, want %.2f", name, want)
		return
	}
	if math.Abs(*got-want) > 1e-9 {
		t.Errorf("%s = %v, want %v", name, *got, want)
	}
}

func scrNil(t *testing.T, name string, got *float64) {
	t.Helper()
	if got != nil {
		t.Errorf("%s = %v, want nil (null on the wire, never 0)", name, *got)
	}
}

func scrEq(t *testing.T, name string, got, want float64) {
	t.Helper()
	if math.Abs(got-want) > 1e-9 {
		t.Errorf("%s = %v, want %v", name, got, want)
	}
}

func scrFlag(t *testing.T, name string, got, want bool) {
	t.Helper()
	if got != want {
		t.Errorf("%s = %v, want %v", name, got, want)
	}
}

// eodRet checks the stored 1T..YTD of scrBase, unchanged.
func scrEODRet(t *testing.T, v scrView) {
	t.Helper()
	scrNear(t, "d1", v.Ret.D1, 2.04)
	scrNear(t, "w1", v.Ret.W1, 4.17)
	scrNear(t, "m1", v.Ret.M1, 11.11)
	scrNear(t, "m3", v.Ret.M3, 25)
	scrNear(t, "ytd", v.Ret.YTD, 19)
}

func TestScreenerLiveMerge(t *testing.T) {
	pro, free := entitlement.For(entitlement.Pro), entitlement.For(entitlement.Free)
	proLive := func(in *ScrInput) {
		in.Live = scrSnap(51000, 50000)
		in.SnapCeil, in.SnapFloor = 53500, 46500
	}

	cases := []struct {
		name string
		ent  entitlement.Entitlements
		now  time.Time
		mod  func(in *ScrInput)
		want func(t *testing.T, v scrView)
	}{
		{"eod-only", pro, scrNow, func(in *ScrInput) {}, func(t *testing.T, v scrView) {
			scrEq(t, "price", v.Price, 50)
			scrEq(t, "ref", v.Ref, 49)
			scrEq(t, "ceil", v.Ceil, 52.4)
			scrEq(t, "floor", v.Floor, 45.6)
			scrFlag(t, "live", v.Live, false)
			scrFlag(t, "adjPending", v.AdjPending, false)
			scrEODRet(t, v)
			scrEq(t, "value20 (tỷ)", v.Value20, 12.34)
			scrNear(t, "volX", v.VolX, 1.57)
			if v.Ceil5 != 1 || v.Floor5 != 0 || v.Locked || v.CeilLocked || v.FloorLocked {
				t.Errorf("ceil5/floor5/locked: %+v", v.ScrRow)
			}
			scrEq(t, "f", v.F, 1)
			if len(v.Spark) != 21 {
				t.Fatalf("spark len %d", len(v.Spark))
			}
			scrEq(t, "spark[0]", v.Spark[0], 40)
			scrEq(t, "spark[20]", v.Spark[20], 50)
		}},
		{"pro-realtime", pro, scrNow, proLive, func(t *testing.T, v scrView) {
			scrEq(t, "price", v.Price, 51)
			scrEq(t, "ref (snapshot)", v.Ref, 50)
			scrEq(t, "ceil (snapshot)", v.Ceil, 53.5)
			scrEq(t, "floor (snapshot)", v.Floor, 46.5)
			scrFlag(t, "live", v.Live, true)
			scrNear(t, "d1 = last/ref-1", v.Ret.D1, 2)
			scrNear(t, "w1 = last/a5-1", v.Ret.W1, 6.25)
			scrNear(t, "m1", v.Ret.M1, 13.33)
			scrNear(t, "m3", v.Ret.M3, 27.5)
			scrNear(t, "ytd (ytd_base)", v.Ret.YTD, 21.43)
			scrFlag(t, "adjPending", v.AdjPending, false)
			scrFlag(t, "locked", v.Locked, false)
		}},
		{"free-delayed-15m", free, scrNow, func(in *ScrInput) {
			proLive(in) // the 5-second-old snapshot is not for Free
			in.Delayed = &RTQuote{TS: scrNow.Add(-16 * time.Minute), Last: 50500, Ref: 50000}
		}, func(t *testing.T, v scrView) {
			scrEq(t, "price (delayed bar)", v.Price, 50.5)
			scrEq(t, "ref", v.Ref, 50)
			scrFlag(t, "live", v.Live, true)
			scrNear(t, "d1", v.Ret.D1, 1)
			scrNear(t, "w1", v.Ret.W1, 5.21)
		}},
		// Free with no trade visible 15 minutes ago reads today at the reference (review round 3,
		// R3-1; the old expectation fell back to the previous session's 1D).
		{"free-before-15m-reads-at-reference", free, scrNow, func(in *ScrInput) {
			proLive(in)
			in.Delayed = &RTQuote{TS: scrNow.Add(-10 * time.Minute), Last: 50500, Ref: 50000}
		}, func(t *testing.T, v scrView) {
			scrEq(t, "price", v.Price, 50)
			scrFlag(t, "live", v.Live, true)
			scrNear(t, "d1", v.Ret.D1, 0)
			scrNear(t, "w1", v.Ret.W1, 4.17) // 50000/48000 − 1
		}},
		{"free-without-delayed-bar-reads-at-reference", free, scrNow, proLive, func(t *testing.T, v scrView) {
			scrEq(t, "price", v.Price, 50)
			scrFlag(t, "live", v.Live, true)
			scrNear(t, "d1", v.Ret.D1, 0)
		}},
		{"snapshot-same-day-as-bar", pro, scrNow, func(in *ScrInput) {
			in.Live = &RTQuote{TS: time.Date(2026, 11, 6, 7, 0, 0, 0, time.UTC), Last: 51000, Ref: 50000}
		}, func(t *testing.T, v scrView) {
			scrEq(t, "price", v.Price, 50)
			scrFlag(t, "live", v.Live, false)
			scrEODRet(t, v)
		}},
		{"snapshot-after-midnight-vn-is-next-day", pro, scrNow, func(in *ScrInput) {
			// 18:00 UTC on the 6th is 01:00 on the 7th in Ho Chi Minh.
			in.Live = &RTQuote{TS: time.Date(2026, 11, 6, 18, 0, 0, 0, time.UTC), Last: 51000, Ref: 50000}
		}, func(t *testing.T, v scrView) {
			scrEq(t, "price", v.Price, 51)
			scrFlag(t, "live", v.Live, true)
		}},
		{"ref-zero", pro, scrNow, func(in *ScrInput) {
			in.Live = scrSnap(51000, 0)
		}, func(t *testing.T, v scrView) {
			scrEq(t, "price", v.Price, 50)
			scrFlag(t, "live", v.Live, false)
			scrEODRet(t, v)
		}},
		// No trade yet today: unchanged at the reference (verify round 2026-11-09; the old
		// expectation fell back to the previous session's 1D, which then ranked as today).
		{"last-zero", pro, scrNow, func(in *ScrInput) {
			in.Live = scrSnap(0, 50000)
		}, func(t *testing.T, v scrView) {
			scrEq(t, "price", v.Price, 50)
			scrFlag(t, "live", v.Live, true)
			scrNear(t, "d1", v.Ret.D1, 0)
			scrNear(t, "w1", v.Ret.W1, 4.17)    // 50000/48000 − 1
			scrNear(t, "ytd", v.Ret.YTD, 19.05) // 50000/42000 − 1
		}},
		{"analytics-stale", pro, scrNow, func(in *ScrInput) {
			proLive(in)
			in.D = time.Date(2026, 11, 5, 0, 0, 0, 0, time.UTC) // screener row older than the last bar
		}, func(t *testing.T, v scrView) {
			scrEq(t, "price", v.Price, 50)
			scrFlag(t, "live", v.Live, false)
			scrEODRet(t, v)
		}},
		{"hose-exdate-f-0.96-scales-anchors-and-levels", pro, scrNow, func(in *ScrInput) {
			in.ExToday = true // HOSE/HNX: f comes from ref/C, the flag changes nothing
			in.Live = scrSnap(48480, 48000)
			in.SnapCeil, in.SnapFloor = 51300, 44700
			in.A5, in.A21, in.A63, in.YtdBase = scrI(50000), scrI(40000), scrI(60000), scrI(45000)
			in.BoxHH, in.BoxLL, in.TrigUp = scrI(52000), scrI(45000), scrI(52100)
			in.MA50, in.MA200, in.MinL5, in.SupLevel = scrI(47500), scrI(40000), scrI(46000), scrI(44000)
			in.Swings = []ScrSwing{{Level: 45000, Touches: 3}, {Level: 48000, Touches: 2}}
		}, func(t *testing.T, v scrView) {
			scrEq(t, "f", v.F, 0.96)
			scrFlag(t, "adjPending", v.AdjPending, false)
			scrEq(t, "price", v.Price, 48.48)
			scrNear(t, "d1", v.Ret.D1, 1)
			scrNear(t, "w1 (a5*f = 48000)", v.Ret.W1, 1)
			scrNear(t, "m1 (a21*f = 38400)", v.Ret.M1, 26.25)
			scrNear(t, "m3 (a63*f = 57600)", v.Ret.M3, -15.83)
			scrNear(t, "ytd (ytd_base*f = 43200)", v.Ret.YTD, 12.22)
			scrNear(t, "boxHH", v.BoxHH, 49.92)
			scrNear(t, "boxLL", v.BoxLL, 43.2)
			scrNear(t, "trigger", v.Trigger, 50.02)
			scrNear(t, "ma50", v.MA50, 45.6)
			scrNear(t, "ma200", v.MA200, 38.4)
			scrNear(t, "minL5", v.MinL5, 44.16)
			scrNear(t, "support", v.SupLevel, 42.24)
			if len(v.Swings) != 2 {
				t.Fatalf("swings %v", v.Swings)
			}
			scrEq(t, "swing[0]", v.Swings[0], 43.2)
			scrEq(t, "swing[1]", v.Swings[1], 46.08)
			if len(v.Spark) != 21 {
				t.Fatalf("spark len %d, want 21", len(v.Spark))
			}
			scrEq(t, "spark[0] = 2nd stored close * f", v.Spark[0], 38.88)
			scrEq(t, "spark[19] = stored last close * f", v.Spark[19], 48)
			scrEq(t, "spark[20] = live price", v.Spark[20], 48.48)
		}},
		{"f-above-1-adjPending", pro, scrNow, func(in *ScrInput) {
			in.Live = scrSnap(52500, 52000) // ref 4% above C: a data mismatch, not a split
		}, func(t *testing.T, v scrView) {
			scrFlag(t, "adjPending", v.AdjPending, true)
			scrEq(t, "price", v.Price, 52.5)
			scrNear(t, "d1 stays exact", v.Ret.D1, 0.96)
			scrNil(t, "w1", v.Ret.W1)
			scrNil(t, "m1", v.Ret.M1)
			scrNil(t, "m3", v.Ret.M3)
			scrNil(t, "ytd", v.Ret.YTD)
		}},
		{"f-below-0.3-adjPending", pro, scrNow, func(in *ScrInput) {
			in.Live = scrSnap(10100, 10000)
		}, func(t *testing.T, v scrView) {
			scrFlag(t, "adjPending", v.AdjPending, true)
			scrNear(t, "d1", v.Ret.D1, 1)
			scrNil(t, "w1", v.Ret.W1)
			scrNil(t, "ytd", v.Ret.YTD)
		}},
		{"upcom-ex-today-adjPending", pro, scrNow, func(in *ScrInput) {
			in.Exchange, in.ExToday = "UPCOM", true
			in.Live = scrSnap(51000, 49500)
		}, func(t *testing.T, v scrView) {
			scrFlag(t, "adjPending", v.AdjPending, true)
			scrNear(t, "d1 exact via ref", v.Ret.D1, 3.03)
			scrNil(t, "w1", v.Ret.W1)
			scrNil(t, "m1", v.Ret.M1)
			scrNil(t, "m3", v.Ret.M3)
			scrNil(t, "ytd", v.Ret.YTD)
		}},
		{"upcom-vwap-ref-is-not-a-factor", pro, scrNow, func(in *ScrInput) {
			in.Exchange = "UPCOM" // ref 49500 is a VWAP: f stays 1
			in.Live = scrSnap(51000, 49500)
		}, func(t *testing.T, v scrView) {
			scrFlag(t, "adjPending", v.AdjPending, false)
			scrEq(t, "f", v.F, 1)
			scrNear(t, "d1", v.Ret.D1, 3.03)
			scrNear(t, "w1 (anchor unscaled)", v.Ret.W1, 6.25)
		}},
		{"ytd-year-rollover", pro, time.Date(2027, 1, 4, 3, 0, 0, 0, time.UTC), func(in *ScrInput) {
			in.D = time.Date(2026, 12, 31, 0, 0, 0, 0, time.UTC)
			in.BarD = in.D
			in.Live = &RTQuote{TS: time.Date(2027, 1, 4, 2, 59, 55, 0, time.UTC), Last: 51000, Ref: 50000}
		}, func(t *testing.T, v scrView) {
			scrNear(t, "ytd anchor = C_t after the new year", v.Ret.YTD, 2)
			scrNear(t, "w1 unaffected", v.Ret.W1, 6.25)
		}},
		{"ytd-rollover-uses-vn-year", pro, time.Date(2026, 12, 31, 17, 30, 0, 0, time.UTC), func(in *ScrInput) {
			// 17:30 UTC on 31/12 is already 2027 in Ho Chi Minh.
			in.D = time.Date(2026, 12, 30, 0, 0, 0, 0, time.UTC)
			in.BarD = in.D
			in.Live = &RTQuote{TS: time.Date(2026, 12, 31, 17, 29, 55, 0, time.UTC), Last: 51000, Ref: 50000}
		}, func(t *testing.T, v scrView) {
			scrNear(t, "ytd", v.Ret.YTD, 2)
		}},
		{"null-eod-period-stays-null-live", pro, scrNow, func(in *ScrInput) {
			proLive(in)
			in.R21, in.A21, in.RYTD, in.YtdBase = nil, nil, nil, nil
		}, func(t *testing.T, v scrView) {
			scrNil(t, "m1", v.Ret.M1)
			scrNil(t, "ytd", v.Ret.YTD)
			scrNear(t, "w1", v.Ret.W1, 6.25)
			scrNear(t, "d1", v.Ret.D1, 2)
			scrFlag(t, "adjPending", v.AdjPending, false)
		}},
		{"ceil-locked-empty-ask", pro, scrNow, func(in *ScrInput) {
			in.Live = scrSnap(53500, 50000)
			in.SnapCeil, in.SnapFloor, in.AskEmpty = 53500, 46500, true
		}, func(t *testing.T, v scrView) {
			scrFlag(t, "ceilLocked", v.CeilLocked, true)
			scrFlag(t, "floorLocked", v.FloorLocked, false)
			scrFlag(t, "locked", v.Locked, true)
		}},
		{"ceil-not-locked-while-ask-is-open", pro, scrNow, func(in *ScrInput) {
			in.Live = scrSnap(53500, 50000)
			in.SnapCeil, in.SnapFloor, in.AskEmpty = 53500, 46500, false
		}, func(t *testing.T, v scrView) {
			scrFlag(t, "ceilLocked", v.CeilLocked, false)
			scrFlag(t, "locked", v.Locked, false)
		}},
		{"ceil-unknown-in-snapshot-never-locks", pro, scrNow, func(in *ScrInput) {
			in.Live = scrSnap(53500, 50000)
			in.SnapCeil, in.SnapFloor, in.AskEmpty, in.BidEmpty = 0, 0, true, true
		}, func(t *testing.T, v scrView) {
			scrFlag(t, "ceilLocked", v.CeilLocked, false)
			scrFlag(t, "floorLocked", v.FloorLocked, false)
			scrFlag(t, "locked", v.Locked, false)
		}},
		{"floor-locked-empty-bid", pro, scrNow, func(in *ScrInput) {
			in.Live = scrSnap(46500, 50000)
			in.SnapCeil, in.SnapFloor, in.BidEmpty = 53500, 46500, true
		}, func(t *testing.T, v scrView) {
			scrFlag(t, "floorLocked", v.FloorLocked, true)
			scrFlag(t, "ceilLocked", v.CeilLocked, false)
			scrFlag(t, "locked", v.Locked, true)
		}},
		{"delayed-view-no-lock", free, scrNow, func(in *ScrInput) {
			in.Live = scrSnap(53500, 50000)
			in.SnapCeil, in.AskEmpty = 53500, true
			in.Delayed = &RTQuote{TS: scrNow.Add(-16 * time.Minute), Last: 53500, Ref: 50000}
		}, func(t *testing.T, v scrView) {
			scrEq(t, "price", v.Price, 53.5)
			scrFlag(t, "ceilLocked (book unknown on the delayed view)", v.CeilLocked, false)
			scrFlag(t, "locked", v.Locked, false)
		}},
		{"locked3-persists-on-every-view", free, scrNow, func(in *ScrInput) {
			in.Locked3 = true
			in.Delayed = &RTQuote{TS: scrNow.Add(-16 * time.Minute), Last: 50500, Ref: 50000}
		}, func(t *testing.T, v scrView) {
			scrFlag(t, "locked", v.Locked, true)
			scrFlag(t, "ceilLocked", v.CeilLocked, false)
		}},
		{"spark-shifts-live-price", pro, scrNow, proLive, func(t *testing.T, v scrView) {
			if len(v.Spark) != 21 {
				t.Fatalf("spark len %d, want 21 (oldest point dropped)", len(v.Spark))
			}
			scrEq(t, "spark[0]", v.Spark[0], 40.5)
			scrEq(t, "spark[19]", v.Spark[19], 50)
			scrEq(t, "spark[20] = live price", v.Spark[20], 51)
		}},
		{"short-spark-grows-by-the-live-price", pro, scrNow, func(in *ScrInput) {
			proLive(in)
			in.Spark = []int64{49000, 50000}
		}, func(t *testing.T, v scrView) {
			if len(v.Spark) != 3 {
				t.Fatalf("spark %v", v.Spark)
			}
			scrEq(t, "last", v.Spark[2], 51)
		}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			in := scrBase()
			tc.mod(&in)
			tc.want(t, scrLive(in, tc.ent, tc.now))
		})
	}
}

// scrLive must not touch its input: the store rows are cached and shared across tiers.
func TestScreenerLiveMergeDoesNotMutateInput(t *testing.T) {
	in := scrBase()
	in.Live = scrSnap(48480, 48000)
	spark := append([]int64(nil), in.Spark...)
	scrLive(in, entitlement.For(entitlement.Pro), scrNow)
	for i := range spark {
		if in.Spark[i] != spark[i] {
			t.Fatalf("spark[%d] changed: %d → %d", i, spark[i], in.Spark[i])
		}
	}
	if in.C != 50000 || *in.A5 != 48000 {
		t.Errorf("input changed: C %d A5 %d", in.C, *in.A5)
	}
}

// Verify round (2026-11-09, dev DB): a symbol whose today's snapshot has no trade yet
// (last = 0, ref > 0) must read as "today, unchanged at the reference" — not fall back to
// the previous session's 1D, which then ranked as "Hôm nay" next to live rows (BVS +4.04%).
func TestScreenerLiveNoTradeYetUsesReference(t *testing.T) {
	pro, free := entitlement.For(entitlement.Pro), entitlement.For(entitlement.Free)
	in := scrBase()
	in.Live = scrSnap(0, 50000)

	v := scrLive(in, pro, scrNow)
	scrFlag(t, "pro live", v.Live, true)
	scrEq(t, "pro price", v.Price, 50)
	scrNear(t, "pro d1", v.Ret.D1, 0)
	scrNear(t, "pro w1", v.Ret.W1, 4.17)  // 50000/48000 − 1
	scrNear(t, "pro m1", v.Ret.M1, 11.11) // 50000/45000 − 1

	// Free with no 1-minute bar ≥ 15 min old reads at the reference too, whatever the snapshot TS.
	fresh := scrLive(in, free, scrNow)
	scrFlag(t, "free fresh live", fresh.Live, true)
	scrNear(t, "free fresh d1", fresh.Ret.D1, 0)
	old := in
	old.Live = &RTQuote{TS: scrNow.Add(-20 * time.Minute), Last: 0, Ref: 50000}
	fv := scrLive(old, free, scrNow)
	scrFlag(t, "free old live", fv.Live, true)
	scrNear(t, "free old d1", fv.Ret.D1, 0)
}

// Review round 3 (R3-1): book events refresh the snapshot TS without a trade, so Free's
// no-trade view must come from the delayed side (no 1-minute bar ≥ 15 min old), never from
// how old the snapshot is — otherwise ranking membership reveals order activity < 15 min old.
func TestScreenerLiveFreeNoDelayedBarReadsAtReference(t *testing.T) {
	free := entitlement.For(entitlement.Free)
	for name, live := range map[string]*RTQuote{
		"book update 1 min ago, no trade": {TS: scrNow.Add(-time.Minute), Last: 0, Ref: 50000},
		"first trade 5 min ago":           {TS: scrNow.Add(-5 * time.Minute), Last: 51000, Ref: 50000},
	} {
		in := scrBase()
		in.Live = live // no Delayed: no trade 15 minutes ago
		v := scrLive(in, free, scrNow)
		scrFlag(t, name+" live", v.Live, true)
		scrEq(t, name+" price", v.Price, 50)
		scrNear(t, name+" d1", v.Ret.D1, 0)
		scrFlag(t, name+" no lock", v.CeilLocked || v.FloorLocked, false)
	}
}
