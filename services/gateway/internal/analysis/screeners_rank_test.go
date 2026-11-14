package analysis

// T11 — ranking and summaries of the three screens. Inputs go through scrPool
// (Pro, no live data unless a test says so), so each test reads as "rows in →
// wire result out".
//
// Result types pinned here (json names are the plan's):
//
//	type ScrSector struct{ ID, Name string; N int; Avg *float64 `json:"avg,omitempty"` }
//	type ScrBreadth struct{ N, Up int; Median *float64; WithCeil int }   // n up median withCeil
//	type PerfRow struct{ ScrRow; Spark []float64 }
//	type PerfResult struct {
//	    Period, By string; Items []PerfRow; Total, Thin, LockedRest, Universe int
//	    Intraday bool; Breadth ScrBreadth; Sectors []ScrSector }
//	  Total = rows in the pool that have the period's %, Intraday = any pool view is live.
//	type AccBox struct{ N int; From string; HH, LL, Width float64; Found bool }
//	type AccChecks struct{ Box, ER, Vol, Fails bool }
//	type AccRow struct {
//	    ScrRow; Box AccBox; ER float64; VolBoost, CMF, UDV *float64; FailsUp, FailsDn []string
//	    Pre60 *float64; Trigger, Pos float64; Checks AccChecks }
//	type AccResult struct {
//	    Group, Sort string; Items []AccRow; Counts struct{ Pass, Near int }
//	    Overview struct{ NearTop int; AvgN *int }; Sectors []ScrSector
//	    Total, Thin, LockedRest, Universe int; Intraday bool }
//	  Total = rows of the selected group before the cap; Counts and Overview are over the pool.
//	type ScrTri struct{ W1, M1, M3 *float64 }
//	type ScrSupport struct{ Level float64; Kind string; Touches *int; Dist float64 }
//	type BounceRow struct {
//	    ScrRow; Dip, Bounce, Pos ScrTri; Support *ScrSupport; Swings []float64
//	    Strength, CloseLoc, RSI, MA50, MA200 *float64; MinL5 float64; Downtrend bool }
//	type BouncePoint struct{ Symbol string; Dip, Bounce float64; Downtrend bool }
//	  points omit rows without dip or bounce m1.
//	type BounceResult struct {
//	    Sort string; Items []BounceRow; Points []BouncePoint
//	    Overview struct{ N int; MedianDip *float64; Dip8, NearSup, BelowMa200 int }
//	    Sectors []ScrSector; LockedSymbols []string; Total, Thin, LockedRest, Universe int; Intraday bool }
//	  sectors: n and avg are over rows with a dip m1, most negative avg first.
//
// Ties everywhere: value20 desc, then symbol asc. Rows with a null sort key go last.

import (
	"encoding/json"
	"fmt"
	"reflect"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/horsemoon/gateway/internal/entitlement"
)

func scrProPool(rows []ScrInput, q ScrQuery) ScrPool {
	return scrPool(rows, q, entitlement.For(entitlement.Pro), scrNow)
}

func perfSyms(items []PerfRow) []string {
	out := make([]string, len(items))
	for i, it := range items {
		out[i] = it.Symbol
	}
	return out
}

func scrSectorMap(t *testing.T, ss []ScrSector) map[string]ScrSector {
	t.Helper()
	m := map[string]ScrSector{}
	for _, s := range ss {
		if _, dup := m[s.ID]; dup {
			t.Errorf("sector %s listed twice", s.ID)
		}
		m[s.ID] = s
	}
	return m
}

func TestPerfRankingRetRiskTieBreak(t *testing.T) {
	mk := func(sym string, r, sigma float64, value float64) ScrInput {
		return scrRow(sym, "HOSE", false, "steel", func(in *ScrInput) {
			in.R21, in.Value20 = scrF(r), value
			if sigma > 0 {
				in.Sigma63 = scrF(sigma)
			} else {
				in.Sigma63 = nil
			}
		})
	}
	rows := []ScrInput{
		mk("AAA", 0.10, 0.02, 20e9),
		mk("BBB", 0.08, 0.01, 20e9),
		mk("CCC", 0.12, 0, 20e9), // best return, no σ63
		mk("DDD", 0.10, 0.02, 30e9),
		mk("EEE", 0.10, 0.02, 20e9),
	}

	ret := Perf(scrProPool(rows, scrQ(t, ScrKindPerf, "period", "m1")), scrQ(t, ScrKindPerf, "period", "m1"))
	if got, want := perfSyms(ret.Items), []string{"CCC", "DDD", "AAA", "EEE", "BBB"}; !reflect.DeepEqual(got, want) {
		t.Errorf("by ret = %v, want %v (return desc; ties by value20 desc, then symbol)", got, want)
	}
	if ret.Period != "m1" || ret.By != "ret" {
		t.Errorf("echo: %s %s", ret.Period, ret.By)
	}
	scrNear(t, "CCC m1", ret.Items[0].Ret.M1, 12)

	rq := scrQ(t, ScrKindPerf, "period", "m1", "by", "risk")
	risk := Perf(scrProPool(rows, rq), rq)
	// r / (σ63·√21): BBB 1.746, AAA = DDD = EEE 1.091, CCC has no σ → last.
	if got, want := perfSyms(risk.Items), []string{"BBB", "DDD", "AAA", "EEE", "CCC"}; !reflect.DeepEqual(got, want) {
		t.Errorf("by risk = %v, want %v (null σ last)", got, want)
	}
	if risk.By != "risk" {
		t.Errorf("by echo %s", risk.By)
	}

	// n follows the period: ytd uses ytd_n sessions.
	ytd := []ScrInput{
		scrRow("XXA", "HOSE", false, "steel", func(in *ScrInput) { n := 4; in.RYTD, in.YtdN, in.Sigma63 = scrF(0.04), &n, scrF(0.01) }),
		scrRow("YYA", "HOSE", false, "steel", func(in *ScrInput) { n := 100; in.RYTD, in.YtdN, in.Sigma63 = scrF(0.15), &n, scrF(0.01) }),
	}
	yq := scrQ(t, ScrKindPerf, "period", "ytd")
	if got := perfSyms(Perf(scrProPool(ytd, yq), yq).Items); !reflect.DeepEqual(got, []string{"YYA", "XXA"}) {
		t.Errorf("ytd by ret = %v", got)
	}
	yr := scrQ(t, ScrKindPerf, "period", "ytd", "by", "risk")
	if got := perfSyms(Perf(scrProPool(ytd, yr), yr).Items); !reflect.DeepEqual(got, []string{"XXA", "YYA"}) {
		t.Errorf("ytd by risk = %v, want 0.04/(0.01·√4)=2.0 above 0.15/(0.01·√100)=1.5", got)
	}

	// Top 20 of 25.
	var many []ScrInput
	for i := 1; i <= 25; i++ {
		many = append(many, scrRow(fmt.Sprintf("Z%02d", i), "HOSE", false, "steel", func(in *ScrInput) { in.R21 = scrF(float64(i) / 100) }))
	}
	mq := scrQ(t, ScrKindPerf, "period", "m1")
	res := Perf(scrProPool(many, mq), mq)
	if len(res.Items) != 20 || res.Total != 25 || res.Items[0].Symbol != "Z25" || res.Items[19].Symbol != "Z06" {
		t.Errorf("cap: %d items, total %d, first %s last %s", len(res.Items), res.Total, res.Items[0].Symbol, res.Items[19].Symbol)
	}
	if res.Universe != 25 {
		t.Errorf("universe %d", res.Universe)
	}
}

func TestPerfNullPeriodExcluded(t *testing.T) {
	// Each row lacks exactly one period.
	row := func(sym string, mut func(*ScrInput)) ScrInput { return scrRow(sym, "HOSE", false, "steel", mut) }
	rows := []ScrInput{
		row("NO1", func(in *ScrInput) { in.R1 = nil }),
		row("NO5", func(in *ScrInput) { in.R5 = nil }),
		row("N21", func(in *ScrInput) { in.R21 = nil }),
		row("N63", func(in *ScrInput) { in.R63 = nil }),
		row("NYT", func(in *ScrInput) { in.RYTD = nil }),
		// Live ex-date mismatch: 1D is exact, w1..ytd are withheld.
		row("ADJ", func(in *ScrInput) { in.Live = scrSnap(52500, 52000) }),
		row("OKK", nil),
	}
	for _, c := range []struct {
		period  string
		missing []string
	}{
		// ADJ is live, so the pool is intraday and EOD rows have no "Hôm nay" (verify round
		// 2026-11-09): only ADJ ranks for d1.
		{"d1", []string{"NO1", "NO5", "N21", "N63", "NYT", "OKK"}},
		{"w1", []string{"NO5", "ADJ"}},
		{"m1", []string{"N21", "ADJ"}},
		{"m3", []string{"N63", "ADJ"}},
		{"ytd", []string{"NYT", "ADJ"}},
	} {
		q := scrQ(t, ScrKindPerf, "period", c.period)
		res := Perf(scrProPool(rows, q), q)
		got := map[string]bool{}
		for _, it := range res.Items {
			got[it.Symbol] = true
		}
		for _, s := range c.missing {
			if got[s] {
				t.Errorf("%s: %s has no value for the period and must not be ranked", c.period, s)
			}
		}
		if want := len(rows) - len(c.missing); len(res.Items) != want || res.Total != want {
			t.Errorf("%s: %d items, total %d, want %d", c.period, len(res.Items), res.Total, want)
		}
		for _, it := range res.Items {
			v := map[string]*float64{"d1": it.Ret.D1, "w1": it.Ret.W1, "m1": it.Ret.M1, "m3": it.Ret.M3, "ytd": it.Ret.YTD}[c.period]
			if v == nil {
				t.Errorf("%s: ranked row %s has a null value", c.period, it.Symbol)
			}
		}
		if res.Breadth.N != len(res.Items) {
			t.Errorf("%s: breadth.n %d, items %d", c.period, res.Breadth.N, len(res.Items))
		}
	}
}

func TestPerfBreadthMedianAndSectorsIgnoreSectorFilter(t *testing.T) {
	row := func(sym, sector string, r5 float64, ceil5 int) ScrInput {
		return scrRow(sym, "HOSE", false, sector, func(in *ScrInput) { in.R5, in.Ceil5 = scrF(r5), ceil5 })
	}
	rows := []ScrInput{
		row("ST1", "steel", 0.10, 2),
		row("ST2", "steel", 0.02, 0),
		row("ST3", "steel", -0.04, 0),
		row("BK1", "bank", 0.06, 0),
		row("BK2", "bank", 0, 0), // flat is not "up"
	}
	q := scrQ(t, ScrKindPerf, "period", "w1", "sector", "steel")
	res := Perf(scrProPool(rows, q), q)
	if got := scrKeysOf(perfSyms(res.Items)); !reflect.DeepEqual(got, []string{"ST1", "ST2", "ST3"}) {
		t.Errorf("sector filter: %v", got)
	}
	b := res.Breadth
	if b.N != 3 || b.Up != 2 || b.WithCeil != 1 {
		t.Errorf("breadth over the filtered pool: %+v", b)
	}
	scrNear(t, "median (odd)", b.Median, 2)

	secs := res.Sectors
	if len(secs) != 2 || secs[0].ID != "bank" || secs[1].ID != "steel" {
		t.Fatalf("sectors must ignore the sector filter and sort by avg desc: %+v", secs)
	}
	m := scrSectorMap(t, secs)
	if m["steel"].N != 3 || m["bank"].N != 2 || m["steel"].Name != "Thép" || m["bank"].Name != "Ngân hàng" {
		t.Errorf("sector n/name: %+v", secs)
	}
	scrNear(t, "steel avg", m["steel"].Avg, 2.67)
	scrNear(t, "bank avg", m["bank"].Avg, 3)

	bq := scrQ(t, ScrKindPerf, "period", "w1", "sector", "bank")
	bres := Perf(scrProPool(rows, bq), bq)
	scrNear(t, "median (even: mean of the middle two)", bres.Breadth.Median, 3)
	if bres.Breadth.N != 2 || bres.Breadth.Up != 1 || bres.Breadth.WithCeil != 0 {
		t.Errorf("bank breadth %+v", bres.Breadth)
	}

	// Nothing ranked → null median, not 0.
	eq := scrQ(t, ScrKindPerf, "period", "w1", "minValue", "200")
	empty := Perf(scrProPool(rows, eq), eq)
	if empty.Breadth.Median != nil || empty.Breadth.N != 0 {
		t.Errorf("empty breadth %+v", empty.Breadth)
	}
}

func scrKeysOf(s []string) []string {
	out := append([]string(nil), s...)
	sort.Strings(out)
	return out
}

func accSyms(items []AccRow) []string {
	out := make([]string, len(items))
	for i, it := range items {
		out[i] = it.Symbol
	}
	return out
}

func accIn(sym, sector string, n int, c int64, mut func(*ScrInput)) ScrInput {
	from := time.Date(2026, 8, 10, 0, 0, 0, 0, time.UTC)
	return scrRow(sym, "HOSE", false, sector, func(in *ScrInput) {
		in.C = c
		in.BoxN, in.BoxFrom, in.BoxHH, in.BoxLL = n, &from, scrI(110000), scrI(100000)
		in.BoxWidth, in.ER, in.VolBoost = scrF(0.10), scrF(0.25), scrF(2.0)
		in.ChkBox, in.ChkER, in.ChkVol, in.ChkFails = true, true, true, true
		in.TrigUp = scrI(110100)
		if mut != nil {
			mut(in)
		}
	})
}

func TestAccGroupsSortsOverview(t *testing.T) {
	rows := []ScrInput{
		accIn("PPA", "steel", 60, 109000, func(in *ScrInput) {
			in.CMF, in.UDV, in.Pre60 = scrF(0.12), scrF(1.8), scrF(0.05)
			in.FailsUp, in.FailsDn = []string{"2026-10-20"}, []string{"2026-10-02", "2026-10-28"}
		}),
		accIn("PPB", "bank", 30, 107500, func(in *ScrInput) { in.VolBoost = scrF(1.8) }),
		accIn("PPC", "steel", 45, 107000, func(in *ScrInput) { in.VolBoost = scrF(3.0) }),
		accIn("NNA", "steel", 80, 112000, func(in *ScrInput) { in.ChkVol, in.VolBoost = false, nil }), // near: price above the box
		accIn("NNB", "bank", 25, 105000, func(in *ScrInput) { in.ChkER = false }),
		accIn("XXX", "steel", 90, 105000, func(in *ScrInput) { in.ChkER, in.ChkVol = false, false }), // two checks only
	}
	run := func(kv ...string) AccResult {
		q := scrQ(t, ScrKindAcc, kv...)
		return Acc(scrProPool(rows, q), q)
	}

	pass := run()
	if got, want := accSyms(pass.Items), []string{"PPA", "PPC", "PPB"}; !reflect.DeepEqual(got, want) {
		t.Errorf("pass by len = %v, want %v", got, want)
	}
	if pass.Group != "pass" || pass.Sort != "len" || pass.Total != 3 {
		t.Errorf("echo/total: %s %s %d", pass.Group, pass.Sort, pass.Total)
	}
	if pass.Counts.Pass != 3 || pass.Counts.Near != 2 {
		t.Errorf("counts %+v, want pass 3 near 2 (XXX has two checks only)", pass.Counts)
	}
	if pass.Overview.NearTop != 1 { // PPA at 0.9; PPB 0.75 and PPC 0.7 are below 0.8
		t.Errorf("nearTop %d", pass.Overview.NearTop)
	}
	if pass.Overview.AvgN == nil || *pass.Overview.AvgN != 45 {
		t.Errorf("avgN %v, want 45 = (60+30+45)/3", pass.Overview.AvgN)
	}
	if got := accSyms(run("sort", "top").Items); !reflect.DeepEqual(got, []string{"PPA", "PPB", "PPC"}) {
		t.Errorf("sort=top (pos desc) = %v", got)
	}
	if got := accSyms(run("sort", "vol").Items); !reflect.DeepEqual(got, []string{"PPC", "PPA", "PPB"}) {
		t.Errorf("sort=vol (volBoost desc) = %v", got)
	}
	near := run("group", "near")
	if got := accSyms(near.Items); !reflect.DeepEqual(got, []string{"NNA", "NNB"}) {
		t.Errorf("near by len = %v", got)
	}
	if got := accSyms(run("group", "near", "sort", "top").Items); !reflect.DeepEqual(got, []string{"NNA", "NNB"}) {
		t.Errorf("near by top = %v", got)
	}
	// Sorting by vol with a null volBoost puts it last.
	if got := accSyms(run("group", "near", "sort", "vol").Items); !reflect.DeepEqual(got, []string{"NNB", "NNA"}) {
		t.Errorf("near by vol = %v, want the null volBoost last", got)
	}
	if near.Overview.AvgN == nil || *near.Overview.AvgN != 45 {
		t.Errorf("overview is about the pass rows whatever the group: %+v", near.Overview)
	}

	// Item shape (PPA).
	it := pass.Items[0]
	if it.Box.N != 60 || it.Box.From != "2026-08-10" || !it.Box.Found {
		t.Errorf("box %+v", it.Box)
	}
	scrEq(t, "box.hh", it.Box.HH, 110)
	scrEq(t, "box.ll", it.Box.LL, 100)
	scrEq(t, "box.width (%)", it.Box.Width, 10)
	scrEq(t, "er", it.ER, 0.25)
	scrNear(t, "volBoost", it.VolBoost, 2)
	scrNear(t, "cmf", it.CMF, 0.12)
	scrNear(t, "udv", it.UDV, 1.8)
	scrNear(t, "pre60 (%)", it.Pre60, 5)
	scrEq(t, "trigger", it.Trigger, 110.1)
	scrEq(t, "pos", it.Pos, 0.9)
	scrEq(t, "price", it.Price, 109)
	if !reflect.DeepEqual(it.FailsUp, []string{"2026-10-20"}) || !reflect.DeepEqual(it.FailsDn, []string{"2026-10-02", "2026-10-28"}) {
		t.Errorf("fails %v %v", it.FailsUp, it.FailsDn)
	}
	if c := it.Checks; !c.Box || !c.ER || !c.Vol || !c.Fails {
		t.Errorf("checks %+v", c)
	}
	nn := near.Items[0]
	scrNil(t, "NNA volBoost (flagged, never 0)", nn.VolBoost)
	scrEq(t, "pos is clamped to 1 above the box", nn.Pos, 1)
	if nn.Checks.Vol || !nn.Checks.Box || !nn.Checks.ER || !nn.Checks.Fails {
		t.Errorf("NNA checks %+v", nn.Checks)
	}

	// The sector filter narrows the items and counts but not the sector table.
	bank := run("sector", "bank")
	if got := accSyms(bank.Items); !reflect.DeepEqual(got, []string{"PPB"}) {
		t.Errorf("sector=bank items %v", got)
	}
	if bank.Counts.Pass != 1 || bank.Counts.Near != 1 {
		t.Errorf("sector=bank counts %+v", bank.Counts)
	}
	m := scrSectorMap(t, bank.Sectors)
	if len(m) != 2 || m["steel"].N != 2 || m["bank"].N != 1 {
		t.Errorf("sectors = group members before the sector filter: %+v", bank.Sectors)
	}
	if m["steel"].Avg != nil {
		t.Errorf("accumulation sectors carry no avg")
	}
	if nm := run("group", "near").Sectors; len(nm) != 2 {
		t.Errorf("near sectors %+v", nm)
	}

	// No pass rows → avgN null, nearTop 0.
	none := Acc(scrProPool(rows[3:], scrQ(t, ScrKindAcc)), scrQ(t, ScrKindAcc))
	if none.Overview.AvgN != nil || none.Overview.NearTop != 0 || len(none.Items) != 0 {
		t.Errorf("no pass rows: %+v items %d", none.Overview, len(none.Items))
	}

	// Cap at 100 items; counts and overview keep the full group.
	var big []ScrInput
	for i := 0; i < 105; i++ {
		big = append(big, accIn(fmt.Sprintf("Q%03d", i), "steel", 20+i, 105000, nil))
	}
	bres := Acc(scrProPool(big, scrQ(t, ScrKindAcc)), scrQ(t, ScrKindAcc))
	if len(bres.Items) != 100 || bres.Counts.Pass != 105 || bres.Total != 105 {
		t.Errorf("cap: items %d counts %+v total %d", len(bres.Items), bres.Counts, bres.Total)
	}
	if bres.Items[0].Symbol != "Q104" || bres.Overview.AvgN == nil || *bres.Overview.AvgN != 72 {
		t.Errorf("cap order/avgN: first %s avgN %v", bres.Items[0].Symbol, bres.Overview.AvgN)
	}
}

func bounceSyms(items []BounceRow) []string {
	out := make([]string, len(items))
	for i, it := range items {
		out[i] = it.Symbol
	}
	return out
}

func TestBounceSortsNullsLastPointsOverview(t *testing.T) {
	rows := []ScrInput{
		scrRow("BB1", "HOSE", false, "steel", func(in *ScrInput) {
			in.C, in.MA50, in.MA200, in.MinL5 = 50000, scrI(55000), scrI(60000), scrI(48000)
			in.Dip5, in.Dip21, in.Dip63 = scrF(-0.05), scrF(-0.20), scrF(-0.30)
			in.Bounce5, in.Bounce21, in.Bounce63 = scrF(0.01), scrF(0.05), scrF(0.10)
			in.Pos21, in.Pos63 = scrF(0.25), scrF(0.4)
			in.SupLevel, in.SupKind, in.SupTouches, in.SupDist = scrI(47000), "swing", func() *int { n := 3; return &n }(), scrF(0.4)
			in.Swings = []ScrSwing{{Level: 45000, Touches: 2}, {Level: 48000, Touches: 3}}
			in.BStrength, in.CloseLoc, in.RSI14 = scrF(1.5), scrF(0.6), scrF(48.26)
		}),
		scrRow("BB2", "HOSE", false, "bank", func(in *ScrInput) {
			in.C, in.MA200 = 70000, scrI(60000)
			in.Dip21, in.Bounce21 = scrF(-0.10), scrF(0.02)
		}),
		scrRow("BB3", "HOSE", false, "steel", func(in *ScrInput) {
			in.Dip21, in.Bounce21 = scrF(-0.12), scrF(0.03)
			in.SupLevel, in.SupKind, in.SupDist, in.BStrength = scrI(40000), "ma50", scrF(2.0), scrF(2.5)
		}),
		scrRow("BB4", "HOSE", false, "bank", func(in *ScrInput) {
			in.C, in.MA50, in.MA200 = 50000, scrI(65000), scrI(60000)
			in.Bounce21 = scrF(0.04) // no dip m1
			in.SupLevel, in.SupKind, in.SupDist, in.BStrength = scrI(49000), "swing", scrF(0.1), scrF(0.5)
		}),
		scrRow("BB5", "HOSE", false, "steel", func(in *ScrInput) { in.Locked3 = true; in.Dip21, in.Bounce21 = scrF(-0.5), scrF(0.1) }),
	}
	run := func(kv ...string) BounceResult {
		q := scrQ(t, ScrKindBounce, kv...)
		return Bounce(scrProPool(rows, q), q)
	}

	dip := run()
	if got, want := bounceSyms(dip.Items), []string{"BB1", "BB3", "BB2", "BB4"}; !reflect.DeepEqual(got, want) {
		t.Errorf("sort=dip = %v, want %v (dip m1 ascending, null last, locked BB5 hidden)", got, want)
	}
	if dip.Sort != "dip" || dip.Total != 4 {
		t.Errorf("echo/total %s %d", dip.Sort, dip.Total)
	}
	if got := bounceSyms(run("sort", "strength").Items); !reflect.DeepEqual(got, []string{"BB3", "BB1", "BB4", "BB2"}) {
		t.Errorf("sort=strength = %v", got)
	}
	if got := bounceSyms(run("sort", "support").Items); !reflect.DeepEqual(got, []string{"BB4", "BB1", "BB3", "BB2"}) {
		t.Errorf("sort=support (dist asc, null last) = %v", got)
	}
	if !reflect.DeepEqual(dip.LockedSymbols, []string{"BB5"}) {
		t.Errorf("lockedSymbols %v", dip.LockedSymbols)
	}

	o := dip.Overview
	if o.N != 4 || o.Dip8 != 3 || o.NearSup != 2 || o.BelowMa200 != 1 {
		t.Errorf("overview %+v, want n 4, dip8 3 (BB1 BB3 BB2), nearSup 2 (BB1 BB4), belowMa200 1 (BB1)", o)
	}
	scrNear(t, "medianDip", o.MedianDip, -12)

	pts := map[string]BouncePoint{}
	for _, p := range dip.Points {
		pts[p.Symbol] = p
	}
	if len(pts) != 3 || len(dip.Points) != 3 {
		t.Fatalf("points %+v, want BB1 BB2 BB3 (BB4 has no dip, BB5 is hidden)", dip.Points)
	}
	scrEq(t, "BB1 dip", pts["BB1"].Dip, -20)
	scrEq(t, "BB1 bounce", pts["BB1"].Bounce, 5)
	if !pts["BB1"].Downtrend || pts["BB2"].Downtrend {
		t.Errorf("downtrend = C < MA200 and MA50 < MA200: %+v", pts)
	}

	// Item shape.
	b1 := dip.Items[0]
	scrNear(t, "dip.w1", b1.Dip.W1, -5)
	scrNear(t, "dip.m1", b1.Dip.M1, -20)
	scrNear(t, "dip.m3", b1.Dip.M3, -30)
	scrNear(t, "bounce.m1", b1.Bounce.M1, 5)
	scrNil(t, "pos.w1", b1.Pos.W1)
	scrNear(t, "pos.m1", b1.Pos.M1, 0.25)
	scrNear(t, "pos.m3", b1.Pos.M3, 0.4)
	if b1.Support == nil || b1.Support.Kind != "swing" || b1.Support.Touches == nil || *b1.Support.Touches != 3 {
		t.Fatalf("support %+v", b1.Support)
	}
	scrEq(t, "support.level", b1.Support.Level, 47)
	scrEq(t, "support.dist", b1.Support.Dist, 0.4)
	if !reflect.DeepEqual(b1.Swings, []float64{45, 48}) {
		t.Errorf("swings %v", b1.Swings)
	}
	scrNear(t, "strength", b1.Strength, 1.5)
	scrNear(t, "closeLoc", b1.CloseLoc, 0.6)
	scrNear(t, "rsi (1 dp)", b1.RSI, 48.3)
	scrNear(t, "ma50", b1.MA50, 55)
	scrNear(t, "ma200", b1.MA200, 60)
	scrEq(t, "minL5", b1.MinL5, 48)
	if !b1.Downtrend {
		t.Error("BB1 downtrend")
	}
	b2 := dip.Items[2]
	if b2.Symbol != "BB2" || b2.Support != nil {
		t.Errorf("BB2 has no support: %+v", b2.Support)
	}
	scrNil(t, "BB2 strength", b2.Strength)
	scrNil(t, "BB2 ma50", b2.MA50)
	if b3 := dip.Items[1]; b3.Support == nil || b3.Support.Kind != "ma50" || b3.Support.Touches != nil {
		t.Errorf("an MA support has null touches: %+v", b3.Support)
	}

	// Sectors: rows with a dip m1, most negative avg first; the sector filter does not shrink them.
	sec := run("sector", "bank")
	if got := bounceSyms(sec.Items); !reflect.DeepEqual(got, []string{"BB2", "BB4"}) {
		t.Errorf("sector=bank %v", got)
	}
	if len(sec.Sectors) != 2 || sec.Sectors[0].ID != "steel" || sec.Sectors[1].ID != "bank" {
		t.Fatalf("sectors %+v", sec.Sectors)
	}
	scrNear(t, "steel avg dip", sec.Sectors[0].Avg, -16)
	scrNear(t, "bank avg dip", sec.Sectors[1].Avg, -10)
	if sec.Sectors[0].N != 2 || sec.Sectors[1].N != 1 {
		t.Errorf("sector n counts rows with a dip m1: %+v", sec.Sectors)
	}

	// Cap 50 items; the map keeps every point.
	var big []ScrInput
	for i := 0; i < 55; i++ {
		d := -0.01 * float64(i+1)
		big = append(big, scrRow(fmt.Sprintf("M%02d", i), "HOSE", false, "steel", func(in *ScrInput) { in.Dip21, in.Bounce21 = scrF(d), scrF(0.01) }))
	}
	bq := scrQ(t, ScrKindBounce)
	bres := Bounce(scrProPool(big, bq), bq)
	if len(bres.Items) != 50 || len(bres.Points) != 55 || bres.Total != 55 || bres.Items[0].Symbol != "M54" {
		t.Errorf("cap: items %d points %d total %d first %s", len(bres.Items), len(bres.Points), bres.Total, bres.Items[0].Symbol)
	}
}

func TestScreenerResultsIntradayFlag(t *testing.T) {
	eod := []ScrInput{accIn("AAA", "steel", 30, 105000, nil)}
	live := []ScrInput{accIn("AAA", "steel", 30, 105000, func(in *ScrInput) { in.Live = scrSnap(106000, 105000) })}
	for _, c := range []struct {
		name string
		rows []ScrInput
		want bool
	}{{"eod", eod, false}, {"live", live, true}} {
		pq, aq, bq := scrQ(t, ScrKindPerf), scrQ(t, ScrKindAcc), scrQ(t, ScrKindBounce)
		if got := Perf(scrProPool(c.rows, pq), pq).Intraday; got != c.want {
			t.Errorf("%s perf intraday = %v", c.name, got)
		}
		if got := Acc(scrProPool(c.rows, aq), aq).Intraday; got != c.want {
			t.Errorf("%s acc intraday = %v", c.name, got)
		}
		if got := Bounce(scrProPool(c.rows, bq), bq).Intraday; got != c.want {
			t.Errorf("%s bounce intraday = %v", c.name, got)
		}
	}
}

// Every list on the wire is [] when empty, never null (docs: arrays are never null).
func TestScreenerResultsArraysNeverNull(t *testing.T) {
	arrayKeys := map[string]bool{
		"items": true, "sectors": true, "points": true, "lockedSymbols": true,
		"spark": true, "failsUp": true, "failsDn": true, "swings": true,
	}
	var walk func(path string, v any)
	walk = func(path string, v any) {
		switch x := v.(type) {
		case map[string]any:
			for k, c := range x {
				if c == nil && arrayKeys[k] {
					t.Errorf("%s.%s is null, want []", path, k)
				}
				walk(path+"."+k, c)
			}
		case []any:
			for i, c := range x {
				walk(fmt.Sprintf("%s[%d]", path, i), c)
			}
		}
	}
	check := func(name string, v any) []byte {
		t.Helper()
		raw, err := json.Marshal(v)
		if err != nil {
			t.Fatal(err)
		}
		var tree any
		if err := json.Unmarshal(raw, &tree); err != nil {
			t.Fatal(err)
		}
		walk(name, tree)
		return raw
	}

	// Empty tables.
	pq, aq, bq := scrQ(t, ScrKindPerf), scrQ(t, ScrKindAcc), scrQ(t, ScrKindBounce)
	empty := scrProPool(nil, pq)
	for name, raw := range map[string][]byte{
		"perf":   check("perf", Perf(empty, pq)),
		"acc":    check("acc", Acc(empty, aq)),
		"bounce": check("bounce", Bounce(empty, bq)),
	} {
		for _, k := range []string{`"items":[]`, `"sectors":[]`} {
			if !strings.Contains(string(raw), k) {
				t.Errorf("empty %s: want %s in %s", name, k, raw)
			}
		}
	}
	if raw := check("bounce", Bounce(empty, bq)); !strings.Contains(string(raw), `"points":[]`) || !strings.Contains(string(raw), `"lockedSymbols":[]`) {
		t.Errorf("empty bounce: %s", raw)
	}

	// Rows whose optional lists are nil in the store input.
	row := accIn("AAA", "steel", 30, 105000, func(in *ScrInput) {
		in.Spark, in.FailsUp, in.FailsDn, in.Swings = nil, nil, nil, nil
		in.Dip21, in.Bounce21 = scrF(-0.1), scrF(0.02)
	})
	pool := scrProPool([]ScrInput{row}, pq)
	pr := Perf(pool, pq)
	ar := Acc(pool, aq)
	br := Bounce(pool, bq)
	if len(pr.Items) != 1 || len(ar.Items) != 1 || len(br.Items) != 1 {
		t.Fatalf("items %d %d %d", len(pr.Items), len(ar.Items), len(br.Items))
	}
	check("perf", pr)
	check("acc", ar)
	check("bounce", br)
	if raw := check("acc", ar); !strings.Contains(string(raw), `"cmf":null`) {
		t.Errorf("a missing measure is null, not 0 or absent: %s", raw)
	}
}
