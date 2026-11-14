package analysis

// T9 — query parsing, the base pool and the tier rules. See the "API pinned by
// tests" block at the top of screeners_live_test.go.

import (
	"net/url"
	"reflect"
	"sort"
	"testing"
	"time"

	"github.com/horsemoon/gateway/internal/entitlement"
)

func scrVals(kv ...string) url.Values {
	v := url.Values{}
	for i := 0; i+1 < len(kv); i += 2 {
		v.Set(kv[i], kv[i+1])
	}
	return v
}

func TestParseScrQuery(t *testing.T) {
	t.Run("defaults", func(t *testing.T) {
		for _, kind := range []ScrKind{ScrKindPerf, ScrKindAcc, ScrKindBounce} {
			q, err := ParseScrQuery(url.Values{}, kind)
			if err != nil {
				t.Fatalf("%s: %v", kind, err)
			}
			if q.Scope != "all" || q.Sector != "" || q.MinValue != 5 || !q.HideLocked {
				t.Errorf("%s common defaults: %+v", kind, q)
			}
		}
		q, _ := ParseScrQuery(url.Values{}, ScrKindPerf)
		if q.Period != "d1" || q.By != "ret" {
			t.Errorf("perf defaults: %+v", q)
		}
		q, _ = ParseScrQuery(url.Values{}, ScrKindAcc)
		if q.Group != "pass" || q.Sort != "len" {
			t.Errorf("acc defaults: %+v", q)
		}
		q, _ = ParseScrQuery(url.Values{}, ScrKindBounce)
		if q.Sort != "dip" {
			t.Errorf("bounce defaults: %+v", q)
		}
	})

	t.Run("valid values", func(t *testing.T) {
		q, err := ParseScrQuery(scrVals("scope", "HNX", "sector", "bank", "minValue", "200", "hideLocked", "0", "period", "ytd", "by", "risk"), ScrKindPerf)
		if err != nil {
			t.Fatal(err)
		}
		if q.Scope != "HNX" || q.Sector != "bank" || q.MinValue != 200 || q.HideLocked || q.Period != "ytd" || q.By != "risk" {
			t.Errorf("%+v", q)
		}
		for _, s := range []string{"all", "vn30", "HOSE", "HNX", "UPCOM"} {
			if _, err := ParseScrQuery(scrVals("scope", s), ScrKindPerf); err != nil {
				t.Errorf("scope %s: %v", s, err)
			}
		}
		for _, m := range []string{"1", "5", "20", "50", "200"} {
			if _, err := ParseScrQuery(scrVals("minValue", m), ScrKindAcc); err != nil {
				t.Errorf("minValue %s: %v", m, err)
			}
		}
		for _, p := range []string{"d1", "w1", "m1", "m3", "ytd"} {
			if _, err := ParseScrQuery(scrVals("period", p), ScrKindPerf); err != nil {
				t.Errorf("period %s: %v", p, err)
			}
		}
		if q, err := ParseScrQuery(scrVals("group", "near", "sort", "vol"), ScrKindAcc); err != nil || q.Group != "near" || q.Sort != "vol" {
			t.Errorf("acc: %+v %v", q, err)
		}
		if q, err := ParseScrQuery(scrVals("sort", "support"), ScrKindBounce); err != nil || q.Sort != "support" {
			t.Errorf("bounce: %+v %v", q, err)
		}
	})

	t.Run("bad values are errors", func(t *testing.T) {
		bad := []struct {
			kind ScrKind
			kv   []string
		}{
			{ScrKindPerf, []string{"scope", "NYSE"}},
			{ScrKindPerf, []string{"minValue", "7"}},
			{ScrKindPerf, []string{"minValue", "0"}},
			{ScrKindPerf, []string{"minValue", "abc"}},
			{ScrKindPerf, []string{"minValue", "-5"}},
			{ScrKindPerf, []string{"hideLocked", "2"}},
			{ScrKindPerf, []string{"hideLocked", "yes"}},
			{ScrKindPerf, []string{"period", "y1"}},
			{ScrKindPerf, []string{"by", "zz"}},
			{ScrKindAcc, []string{"group", "far"}},
			{ScrKindAcc, []string{"sort", "dip"}}, // a bounce sort
			{ScrKindAcc, []string{"minValue", "7"}},
			{ScrKindBounce, []string{"sort", "len"}}, // an acc sort
		}
		for _, b := range bad {
			if _, err := ParseScrQuery(scrVals(b.kv...), b.kind); err == nil {
				t.Errorf("%s %v: want an error", b.kind, b.kv)
			}
		}
	})

	t.Run("a parameter of another screen is ignored", func(t *testing.T) {
		if _, err := ParseScrQuery(scrVals("period", "nonsense", "group", "nonsense"), ScrKindBounce); err != nil {
			t.Errorf("bounce must not validate perf/acc parameters: %v", err)
		}
	})
}

func scrKeys(vs []scrView) []string {
	out := make([]string, len(vs))
	for i, v := range vs {
		out[i] = v.Symbol
	}
	sort.Strings(out)
	return out
}

func scrRow(sym, ex string, vn30 bool, sector string, mut func(*ScrInput)) ScrInput {
	in := scrBase()
	in.Symbol, in.Name, in.Exchange, in.VN30, in.SectorID = sym, "Công ty "+sym, ex, vn30, sector
	in.Sector = map[string]string{"steel": "Thép", "bank": "Ngân hàng"}[sector]
	in.Value20 = 10e9
	if mut != nil {
		mut(&in)
	}
	return in
}

func scrQ(t *testing.T, kind ScrKind, kv ...string) ScrQuery {
	t.Helper()
	q, err := ParseScrQuery(scrVals(kv...), kind)
	if err != nil {
		t.Fatal(err)
	}
	return q
}

func TestScrPoolFloorsAndFilters(t *testing.T) {
	pro := entitlement.For(entitlement.Pro)
	rows := []ScrInput{
		scrRow("AAA", "HOSE", true, "steel", func(in *ScrInput) { in.Value20 = 60e9 }),
		scrRow("BBB", "HOSE", false, "bank", nil),
		scrRow("CCC", "HNX", false, "steel", nil),
		scrRow("DDD", "UPCOM", false, "bank", func(in *ScrInput) { in.Value20 = 6e9 }),
		scrRow("EEE", "HOSE", false, "steel", func(in *ScrInput) { in.Active20 = 17 }),    // thin: 17 of 20 sessions
		scrRow("FFF", "HOSE", false, "steel", func(in *ScrInput) { in.C = 4999 }),         // thin: price under 5,000đ
		scrRow("GGG", "HOSE", false, "steel", func(in *ScrInput) { in.Value20 = 4.99e9 }), // thin at minValue 5
		scrRow("HHH", "HOSE", false, "steel", func(in *ScrInput) { in.BandBreach = true }),
		scrRow("III", "HOSE", false, "steel", func(in *ScrInput) { in.Locked3 = true }),
		scrRow("JJJ", "HOSE", false, "steel", func(in *ScrInput) { in.Active20, in.C, in.Value20 = 18, 5000, 5e9 }), // all boundaries pass
	}
	run := func(kv ...string) ScrPool {
		return scrPool(rows, scrQ(t, ScrKindPerf, kv...), pro, scrNow)
	}
	eq := func(name string, got []scrView, want ...string) {
		t.Helper()
		if g := scrKeys(got); !reflect.DeepEqual(g, want) {
			t.Errorf("%s = %v, want %v", name, g, want)
		}
	}

	p := run()
	eq("default views", p.Views, "AAA", "BBB", "CCC", "DDD", "JJJ")
	if p.Thin != 3 {
		t.Errorf("thin = %d, want 3 (EEE, FFF, GGG; the band breach is dropped silently)", p.Thin)
	}
	if !reflect.DeepEqual(p.LockedSymbols, []string{"III"}) {
		t.Errorf("lockedSymbols = %v", p.LockedSymbols)
	}
	if p.Universe != 10 {
		t.Errorf("universe = %d, want every row", p.Universe)
	}
	if p.LockedRest != 0 {
		t.Errorf("a tier that sees every symbol has no lockedRest, got %d", p.LockedRest)
	}
	eq("pre-sector", p.PreSector, "AAA", "BBB", "CCC", "DDD", "JJJ")

	eq("minValue 1 lets the thin value row in", run("minValue", "1").Views, "AAA", "BBB", "CCC", "DDD", "GGG", "JJJ")
	if n := run("minValue", "1").Thin; n != 2 {
		t.Errorf("thin at minValue 1 = %d, want 2 (EEE, FFF)", n)
	}
	eq("minValue 50", run("minValue", "50").Views, "AAA")
	eq("hideLocked=0", run("hideLocked", "0").Views, "AAA", "BBB", "CCC", "DDD", "III", "JJJ")
	if l := run("hideLocked", "0").LockedSymbols; l == nil || len(l) != 0 {
		t.Errorf("lockedSymbols with hideLocked=0 must be empty and non-nil, got %#v", l)
	}
	eq("scope vn30", run("scope", "vn30").Views, "AAA")
	eq("scope HOSE", run("scope", "HOSE").Views, "AAA", "BBB", "JJJ")
	eq("scope HNX", run("scope", "HNX").Views, "CCC")
	eq("scope UPCOM", run("scope", "UPCOM").Views, "DDD")

	bank := run("sector", "bank")
	eq("sector=bank views", bank.Views, "BBB", "DDD")
	eq("sector=bank keeps the unfiltered pool for the sector table", bank.PreSector, "AAA", "BBB", "CCC", "DDD", "JJJ")

	// lockedSymbols and thin follow the scope but never the sector.
	if got := run("scope", "HNX").Thin; got != 0 {
		t.Errorf("thin inside HNX = %d, want 0", got)
	}
}

func TestScrPoolFreeVN30AndFixedLockedRest(t *testing.T) {
	free, pro := entitlement.For(entitlement.Free), entitlement.For(entitlement.Pro)
	rows := []ScrInput{
		scrRow("VNA", "HOSE", true, "steel", nil),
		scrRow("VNB", "HOSE", true, "bank", func(in *ScrInput) { in.Locked3 = true }),
		scrRow("VNC", "HOSE", true, "bank", func(in *ScrInput) { in.Value20 = 1e9 }), // VN30 but thin at the default floor
		scrRow("XQA", "HOSE", false, "steel", nil),
		scrRow("XQB", "HNX", false, "bank", nil),
		scrRow("XQC", "HNX", false, "bank", func(in *ScrInput) { in.Value20 = 2e9 }),       // under the default floor: not counted
		scrRow("XQD", "UPCOM", false, "bank", func(in *ScrInput) { in.Locked3 = true }),    // counted: hideLocked is off for lockedRest
		scrRow("XQE", "HOSE", false, "steel", func(in *ScrInput) { in.BandBreach = true }), // never counted
		scrRow("XQF", "HOSE", false, "steel", func(in *ScrInput) { in.C = 4000 }),          // never counted
		scrRow("XQG", "HOSE", false, "steel", func(in *ScrInput) { in.Active20 = 10 }),     // never counted
	}
	hidden := func(vs []scrView) {
		t.Helper()
		for _, v := range vs {
			if !v.VN30 {
				t.Errorf("Free sees non-VN30 %s", v.Symbol)
			}
		}
	}

	params := [][]string{
		nil,
		{"minValue", "1"},
		{"minValue", "200"},
		{"sector", "bank"},
		{"sector", "steel"},
		{"hideLocked", "0"},
		{"hideLocked", "1"},
		{"scope", "HNX"},
		{"scope", "UPCOM", "minValue", "1", "hideLocked", "0"},
	}
	for _, kv := range params {
		p := scrPool(rows, scrQ(t, ScrKindPerf, kv...), free, scrNow)
		hidden(p.Views)
		hidden(p.PreSector)
		if p.LockedRest != 3 {
			t.Errorf("%v: lockedRest = %d, want 3 (XQA, XQB, XQD) whatever the parameters", kv, p.LockedRest)
		}
		if p.Universe != 10 {
			t.Errorf("%v: universe = %d", kv, p.Universe)
		}
		for _, s := range p.LockedSymbols {
			if s[:2] != "VN" {
				t.Errorf("%v: lockedSymbols leaks %s", kv, s)
			}
		}
	}

	// Counts are over VN30 only: VNC is the single thin row, XQC does not count.
	p := scrPool(rows, scrQ(t, ScrKindPerf), free, scrNow)
	if p.Thin != 1 {
		t.Errorf("free thin = %d, want 1 (VNC only)", p.Thin)
	}
	if got := scrKeys(p.Views); !reflect.DeepEqual(got, []string{"VNA"}) {
		t.Errorf("free views = %v, want [VNA] (VNB locked and hidden, VNC thin)", got)
	}
	if !reflect.DeepEqual(p.LockedSymbols, []string{"VNB"}) {
		t.Errorf("free lockedSymbols = %v", p.LockedSymbols)
	}
	// With the thin floor lowered the VN30 row appears but the others still do not.
	low := scrPool(rows, scrQ(t, ScrKindPerf, "minValue", "1", "hideLocked", "0"), free, scrNow)
	if got := scrKeys(low.Views); !reflect.DeepEqual(got, []string{"VNA", "VNB", "VNC"}) {
		t.Errorf("free views at minValue 1 = %v", got)
	}

	pp := scrPool(rows, scrQ(t, ScrKindPerf), pro, scrNow)
	if pp.LockedRest != 0 {
		t.Errorf("pro lockedRest = %d", pp.LockedRest)
	}
	if got := scrKeys(pp.Views); !reflect.DeepEqual(got, []string{"VNA", "XQA", "XQB"}) {
		t.Errorf("pro views = %v, want VNA, XQA, XQB (VNB/XQD locked, VNC/XQC thin)", got)
	}
}

func TestScrPoolFreeScopeForced(t *testing.T) {
	free, pro := entitlement.For(entitlement.Free), entitlement.For(entitlement.Pro)
	rows := []ScrInput{
		scrRow("VNA", "HOSE", true, "steel", nil),
		scrRow("VNB", "HNX", true, "steel", nil), // a VN30 member that is listed on HNX for the test
		scrRow("XQA", "HNX", false, "steel", nil),
		scrRow("XQB", "UPCOM", false, "bank", nil),
	}
	for _, scope := range []string{"all", "HNX", "UPCOM", "HOSE", "vn30"} {
		p := scrPool(rows, scrQ(t, ScrKindPerf, "scope", scope), free, scrNow)
		for _, v := range p.Views {
			if !v.VN30 {
				t.Errorf("free scope=%s shows %s", scope, v.Symbol)
			}
		}
		if got := scrKeys(p.Views); !reflect.DeepEqual(got, []string{"VNA", "VNB"}) {
			t.Errorf("free scope=%s views %v, want the whole VN30 (scope forced to vn30)", scope, got)
		}
	}
	if got := scrKeys(scrPool(rows, scrQ(t, ScrKindPerf, "scope", "HNX"), pro, scrNow).Views); !reflect.DeepEqual(got, []string{"VNB", "XQA"}) {
		t.Errorf("pro scope=HNX = %v", got)
	}
	if got := scrKeys(scrPool(rows, scrQ(t, ScrKindPerf, "scope", "vn30"), pro, scrNow).Views); !reflect.DeepEqual(got, []string{"VNA", "VNB"}) {
		t.Errorf("pro scope=vn30 = %v", got)
	}
}

// Today's lock exists only for the tier that sees the live snapshot: hideLocked must not
// make Free's delayed view an oracle for the book it cannot see.
func TestScrPoolIntradayLockOnlyForRealtimeTier(t *testing.T) {
	free, pro := entitlement.For(entitlement.Free), entitlement.For(entitlement.Pro)
	rows := []ScrInput{
		scrRow("AAA", "HOSE", true, "steel", func(in *ScrInput) {
			in.Live = scrSnap(53500, 50000)
			in.SnapCeil, in.SnapFloor, in.AskEmpty = 53500, 46500, true
			in.Delayed = &RTQuote{TS: scrNow.Add(-16 * time.Minute), Last: 53500, Ref: 50000}
		}),
		scrRow("BBB", "HOSE", true, "steel", nil),
	}
	pp := scrPool(rows, scrQ(t, ScrKindPerf), pro, scrNow)
	if got := scrKeys(pp.Views); !reflect.DeepEqual(got, []string{"BBB"}) || !reflect.DeepEqual(pp.LockedSymbols, []string{"AAA"}) {
		t.Errorf("pro: views %v lockedSymbols %v, want AAA hidden as locked", got, pp.LockedSymbols)
	}
	fp := scrPool(rows, scrQ(t, ScrKindPerf), free, scrNow)
	if got := scrKeys(fp.Views); !reflect.DeepEqual(got, []string{"AAA", "BBB"}) || len(fp.LockedSymbols) != 0 {
		t.Errorf("free: views %v lockedSymbols %v, want both shown", got, fp.LockedSymbols)
	}
}

// Verify round (2026-11-09): while the pool is intraday, a row with no quote for today has no
// "Hôm nay" value — its stored 1D belongs to the previous session and must not be ranked as today.
func TestScrPoolIntradayNullsD1WithoutTodaysQuote(t *testing.T) {
	pro := entitlement.For(entitlement.Pro)
	rows := []ScrInput{
		scrRow("AAA", "HOSE", true, "steel", func(in *ScrInput) { in.Live = scrSnap(51000, 50000) }),
		scrRow("BBB", "UPCOM", true, "steel", nil), // no snapshot today
	}
	p := scrPool(rows, scrQ(t, ScrKindPerf), pro, scrNow)
	by := map[string]scrView{}
	for _, v := range p.Views {
		by[v.Symbol] = v
	}
	scrNear(t, "AAA d1", by["AAA"].Ret.D1, 2)
	scrNil(t, "BBB d1", by["BBB"].Ret.D1)
	scrNear(t, "BBB w1 (EOD kept)", by["BBB"].Ret.W1, 4.17)

	eod := scrPool([]ScrInput{rows[1]}, scrQ(t, ScrKindPerf), pro, scrNow)
	scrNear(t, "EOD-only pool keeps d1", eod.Views[0].Ret.D1, 2.04)
}

// Review round 3 (R3-2): the intraday flag that nulls 1D and the one the results report are the
// same pool-level value, so a sector without live rows is not shown as closed data while its 1D
// was blanked because of live rows in other sectors.
func TestScrPoolIntradayFlagIsPoolWide(t *testing.T) {
	pro := entitlement.For(entitlement.Pro)
	rows := []ScrInput{
		scrRow("AAA", "HOSE", true, "steel", func(in *ScrInput) { in.Live = scrSnap(51000, 50000) }),
		scrRow("BBB", "UPCOM", true, "bank", nil),
	}
	q := scrQ(t, ScrKindPerf, "sector", "bank")
	p := scrPool(rows, q, pro, scrNow)
	scrFlag(t, "pool intraday", p.Intraday, true)
	scrFlag(t, "perf intraday", Perf(p, q).Intraday, true)
	scrFlag(t, "acc intraday", Acc(p, scrQ(t, ScrKindAcc, "sector", "bank")).Intraday, true)
}
