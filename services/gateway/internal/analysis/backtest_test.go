package analysis

import (
	"math"
	"testing"
	"time"

	"github.com/horsemoon/gateway/internal/entitlement"
)

func closeTo(t *testing.T, what string, got, want float64) {
	t.Helper()
	if math.Abs(got-want) > 1e-6 {
		t.Errorf("%s = %.9f, want %.9f", what, got, want)
	}
}

func px(v float64) *float64 { return &v }

func strong(sym string) Row { return Row{Symbol: sym, Stage: "Bứt phá"} }
func weak(sym string) Row   { return Row{Symbol: sym, Stage: "Suy yếu"} }

// Cost model: each side costs 0.2% fee + 0.1% slippage = 0.003 per unit of
// one-sided turnover, charged on NAV at the rebalance close. The first buy is
// turnover 1; weights drift with prices between rebalances.
//
// Sessions S0..S3 (entry of week k is S[k], mark of week k is S[k+1]):
//
//	A  100 110 121 121      B  100 90 (no bar) (no bar)      C  100 200 400 800 (never passes)
//	week 0: basket {A,B}: buy turnover 1 -> 100*0.997 = 99.7;
//	        A +10%, B -10%, equal weight -> gross 0 -> NAV 99.7;
//	        drifted weights A 0.55, B 0.45.
//	week 1: basket {A,B}: turnover |.5-.55|+|.5-.45| = 0.1 -> 99.7*(1-0.0003) = 99.67009;
//	        A +10%, B has no bar so it keeps 90 (0%) -> gross +5% -> 104.6535945;
//	        drifted weights A 0.5/1.05*1.1 = 0.5238095, B 0.4761905.
//	week 2: basket empty (all weak): sell everything, turnover 1 -> 104.6535945*0.997 = 104.3396337165;
//	        cash earns 0.
//	Weekly net returns: -0.3%, +4.99%, -0.3% -> 1 of 3 positive. Peak 100 -> 99.7 = -0.3%.
//	Bench 1000,1100,1000,1200 -> 110, 100, 120.
func TestBacktestHandComputed(t *testing.T) {
	h := History{
		Weeks: []Week{
			{D: "2026-01-09", Rows: []Row{strong("A"), strong("B"), weak("C")}},
			{D: "2026-01-16", Rows: []Row{strong("A"), strong("B"), weak("C")}},
			{D: "2026-01-23", Rows: []Row{weak("A"), weak("B"), weak("C")}},
		},
		Sessions: []string{"2026-01-12", "2026-01-19", "2026-01-26", "2026-02-02"},
		Close: map[string][]*float64{
			"A": {px(100), px(110), px(121), px(121)},
			"B": {px(100), px(90), nil, nil},
			"C": {px(100), px(200), px(400), px(800)},
		},
		Bench: []float64{1000, 1100, 1000, 1200},
	}
	crit, _ := ParseCriteria("trend:1")
	r := Backtest(h, crit, entitlement.For(entitlement.Max))

	wantD := []string{"2026-01-12", "2026-01-19", "2026-01-26", "2026-02-02"}
	if len(r.D) != 4 || len(r.Nav) != 4 || len(r.BenchNav) != 4 || len(r.NNames) != 4 || r.Weeks != 3 {
		t.Fatalf("columns must align on the start point plus 3 weeks: %+v", r)
	}
	for i, d := range wantD {
		if r.D[i] != d {
			t.Errorf("D[%d] = %s, want %s (start, then the mark sessions)", i, r.D[i], d)
		}
	}
	closeTo(t, "nav[1]", r.Nav[1], 99.7)
	closeTo(t, "nav[2]", r.Nav[2], 104.6535945)
	closeTo(t, "nav[3]", r.Nav[3], 104.3396337165)
	if r.NNames[1] != 2 || r.NNames[2] != 2 || r.NNames[3] != 0 {
		t.Errorf("basket sizes %v, want [_ 2 2 0]", r.NNames)
	}
	closeTo(t, "total", r.Stats.Total, 0.043396337165)
	closeTo(t, "maxDD", r.Stats.MaxDD, -0.003)
	closeTo(t, "posWeeks", r.Stats.PosWeeks, 1.0/3)
	if r.Stats.CAGR != nil {
		t.Errorf("CAGR over 3 weeks must be nil, got %v", *r.Stats.CAGR)
	}

	closeTo(t, "bench[1]", r.BenchNav[1], 110)
	closeTo(t, "bench[2]", r.BenchNav[2], 100)
	closeTo(t, "bench[3]", r.BenchNav[3], 120)
	closeTo(t, "bench total", r.BenchStats.Total, 0.2)
	closeTo(t, "bench maxDD", r.BenchStats.MaxDD, 100.0/110-1)
	closeTo(t, "bench posWeeks", r.BenchStats.PosWeeks, 2.0/3)
	if r.BenchStats.CAGR != nil || len(r.Locked) != 0 {
		t.Errorf("bench CAGR nil and nothing locked: %+v", r)
	}
}

// The last basket is sold at the end and that sale is charged too, and the
// first buy counts: 100 -> 99.7 -> *1.10 = 109.67 -> sale 0.3% = 109.34099.
func TestBacktestFinalSaleIsCharged(t *testing.T) {
	h := History{
		Weeks:    []Week{{D: "2026-01-09", Rows: []Row{strong("A")}}},
		Sessions: []string{"2026-01-12", "2026-01-19"},
		Close:    map[string][]*float64{"A": {px(100), px(110)}},
		Bench:    []float64{1000, 1000},
	}
	r := Backtest(h, nil, entitlement.For(entitlement.Max))
	if len(r.Nav) != 2 {
		t.Fatalf("%+v", r)
	}
	closeTo(t, "nav", r.Nav[1], 109.34099)
	closeTo(t, "total", r.Stats.Total, 0.0934099)
	closeTo(t, "maxDD", r.Stats.MaxDD, 0)
	closeTo(t, "posWeeks", r.Stats.PosWeeks, 1)
}

// Drawdown is measured from the starting NAV of 100, and a week that ends below 100 is not positive:
// 100*0.997*0.9*0.997 = 89.46081.
func TestBacktestDrawdownStartsFromHundred(t *testing.T) {
	h := History{
		Weeks:    []Week{{D: "2026-01-09", Rows: []Row{strong("A")}}},
		Sessions: []string{"2026-01-12", "2026-01-19"},
		Close:    map[string][]*float64{"A": {px(100), px(90)}},
		Bench:    []float64{1000, 900},
	}
	r := Backtest(h, nil, entitlement.For(entitlement.Max))
	closeTo(t, "nav", r.Nav[1], 89.46081)
	closeTo(t, "total", r.Stats.Total, -0.1053919)
	closeTo(t, "maxDD", r.Stats.MaxDD, -0.1053919)
	closeTo(t, "posWeeks", r.Stats.PosWeeks, 0)
	closeTo(t, "bench maxDD", r.BenchStats.MaxDD, -0.1)
}

// CAGR = (NAV/100)^(365.25/calendar days) - 1 from the first entry session to the
// last mark; null under 26 weeks. All-cash NAV stays 100 (CAGR 0, not null);
// the benchmark doubles.
func TestBacktestCAGRNeedsTwentySixWeeks(t *testing.T) {
	build := func(n int) History {
		h := History{}
		start := time.Date(2026, 1, 5, 0, 0, 0, 0, time.UTC)
		for k := 0; k <= n; k++ {
			d := start.AddDate(0, 0, 7*k)
			h.Sessions = append(h.Sessions, d.Format(time.DateOnly))
			h.Bench = append(h.Bench, 1000*math.Pow(2, float64(k)/float64(n)))
			if k < n {
				h.Weeks = append(h.Weeks, Week{D: d.AddDate(0, 0, -3).Format(time.DateOnly)})
			}
		}
		return h
	}
	e := entitlement.For(entitlement.Max)
	for _, n := range []int{1, 25} {
		r := Backtest(build(n), nil, e)
		if r.Weeks != n || r.Stats.CAGR != nil || r.BenchStats.CAGR != nil {
			t.Errorf("%d weeks: CAGR must be nil: %+v", n, r.Stats)
		}
	}
	r := Backtest(build(26), nil, e)
	if r.Weeks != 26 || r.Stats.CAGR == nil || r.BenchStats.CAGR == nil {
		t.Fatalf("26 weeks: CAGR must be set: %+v", r)
	}
	closeTo(t, "cagr", *r.Stats.CAGR, 0)
	closeTo(t, "bench total", r.BenchStats.Total, 1)
	closeTo(t, "bench cagr", *r.BenchStats.CAGR, math.Pow(2, 365.25/182)-1)
	for _, n := range r.NNames {
		if n != 0 {
			t.Fatalf("empty rows hold nothing: %v", r.NNames)
		}
	}
}

func TestBacktestEmptyHistory(t *testing.T) {
	r := Backtest(History{}, nil, entitlement.For(entitlement.Max))
	if r.D == nil || r.Nav == nil || r.BenchNav == nil || r.NNames == nil || r.Locked == nil {
		t.Errorf("columns must be empty slices, not nil (they marshal to []): %+v", r)
	}
	if len(r.D)+len(r.Nav)+len(r.BenchNav)+len(r.NNames) != 0 || r.Weeks != 0 || r.Stats.CAGR != nil {
		t.Errorf("%+v", r)
	}
}

// The newest rebalance has no later session to mark against yet, so it is not simulated.
func TestBacktestSkipsWeekWithoutMarkSession(t *testing.T) {
	h := History{
		Weeks: []Week{
			{D: "2026-01-09", Rows: []Row{strong("A")}},
			{D: "2026-01-16", Rows: []Row{strong("A")}},
			{D: "2026-01-23", Rows: []Row{strong("A")}},
		},
		Sessions: []string{"2026-01-12", "2026-01-19", "2026-01-26"},
		Close:    map[string][]*float64{"A": {px(100), px(100), px(100)}},
		Bench:    []float64{1000, 1000, 1000},
	}
	r := Backtest(h, nil, entitlement.For(entitlement.Max))
	if r.Weeks != 2 || len(r.Nav) != 3 || r.D[2] != "2026-01-26" {
		t.Errorf("want 2 weeks marked on 01-19 and 01-26: %+v", r)
	}
}

// Same predicates as the live screen, including flow being skipped (and reported)
// for a tier without sector foreign flows.
func TestBacktestFlowLockedBelowMax(t *testing.T) {
	a := strong("A")
	a.SectorForeignNet = px(-3)
	h := History{
		Weeks:    []Week{{D: "2026-01-09", Rows: []Row{a}}},
		Sessions: []string{"2026-01-12", "2026-01-19"},
		Close:    map[string][]*float64{"A": {px(100), px(110)}},
		Bench:    []float64{1000, 1000},
	}
	crit, _ := ParseCriteria("flow:1")
	pro := Backtest(h, crit, entitlement.For(entitlement.Pro))
	if pro.NNames[1] != 1 || len(pro.Locked) != 1 || pro.Locked[0] != "flow" {
		t.Errorf("pro: flow skipped and reported: %+v", pro)
	}
	max := Backtest(h, crit, entitlement.For(entitlement.Max))
	if max.NNames[1] != 0 || len(max.Locked) != 0 {
		t.Errorf("max: flow applied, A has net outflow: %+v", max)
	}
	closeTo(t, "max stays in cash", max.Nav[1], 100)
}

// A name whose last bar falls inside the week exits at that close (as-of), not
// at the previous week's close: -40% shows as -40%. 100*0.997*0.6*0.997 = 59.64054.
func TestBacktestExitsAtLastCloseOnOrBeforeMark(t *testing.T) {
	h := History{
		Weeks:    []Week{{D: "2026-01-09", Rows: []Row{strong("A")}}},
		Sessions: []string{"2026-01-12", "2026-01-19"},
		Close:    map[string][]*float64{"A": {px(100), nil}},
		Last:     map[string][]*float64{"A": {nil, px(60)}},
		Bench:    []float64{1000, 1000},
	}
	r := Backtest(h, nil, entitlement.For(entitlement.Max))
	closeTo(t, "nav", r.Nav[1], 59.64054)
}

// A name with no bar at the entry session is not bought (not even at a stale
// earlier close) and is counted: 100*0.997*0.997 = 99.4009 on A alone.
func TestBacktestSkipsNameWithoutEntryClose(t *testing.T) {
	h := History{
		Weeks:    []Week{{D: "2026-01-09", Rows: []Row{strong("A"), strong("B")}}},
		Sessions: []string{"2026-01-12", "2026-01-19"},
		Close:    map[string][]*float64{"A": {px(100), px(100)}, "B": {nil, px(150)}},
		Last:     map[string][]*float64{"B": {px(50), px(150)}},
		Bench:    []float64{1000, 1000},
	}
	r := Backtest(h, nil, entitlement.For(entitlement.Max))
	if r.NNames[1] != 1 || r.Skipped != 1 {
		t.Errorf("want 1 held, 1 skipped: %+v", r)
	}
	closeTo(t, "nav", r.Nav[1], 99.4009)
}

// The columns start at the start session with NAV 100 on both lines and no names held.
func TestBacktestColumnsStartAtHundred(t *testing.T) {
	h := History{
		Weeks:    []Week{{D: "2026-01-09", Rows: []Row{strong("A")}}},
		Sessions: []string{"2026-01-12", "2026-01-19"},
		Close:    map[string][]*float64{"A": {px(100), px(110)}},
		Bench:    []float64{1000, 1100},
	}
	r := Backtest(h, nil, entitlement.For(entitlement.Max))
	if len(r.D) != 2 || r.D[0] != "2026-01-12" || r.Nav[0] != 100 || r.BenchNav[0] != 100 || r.NNames[0] != 0 || r.Weeks != 1 {
		t.Errorf("start point missing: %+v", r)
	}
	closeTo(t, "bench[1]", r.BenchNav[1], 110)
}
