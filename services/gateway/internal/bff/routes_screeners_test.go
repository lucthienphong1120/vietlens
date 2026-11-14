package bff

// T12 — /internal/v1/screeners/{performance,accumulation,bounce}. httptest over a fake
// store.ScreenerStore (defined here, like fakeMarket). Pinned: the interface
//
//	type ScreenerStore interface { ScreenerRows(ctx) ([]analysis.ScrInput, domain.Meta, error) }
//
// implemented by *store.Postgres, asserted by the handler (501 when the store lacks it),
// a 5 s shared cache of the load (all tiers), and the response shapes of the plan:
// {data, meta}, 400 bad_query, 503 unavailable + Retry-After, meta.missing ["screeners"].

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/horsemoon/gateway/internal/analysis"
	"github.com/horsemoon/gateway/internal/auth"
	"github.com/horsemoon/gateway/internal/cache"
	"github.com/horsemoon/gateway/internal/domain"
	"github.com/horsemoon/gateway/internal/entitlement"
	"github.com/horsemoon/gateway/internal/store"
)

// fakeScreeners is a store.Store + store.ScreenerStore over fixed rows.
type fakeScreeners struct {
	*store.Memory
	rows  []analysis.ScrInput
	meta  domain.Meta
	err   error
	calls atomic.Int32
}

func (f *fakeScreeners) ScreenerRows(context.Context) ([]analysis.ScrInput, domain.Meta, error) {
	f.calls.Add(1)
	if f.err != nil {
		return nil, domain.Meta{}, f.err
	}
	return f.rows, f.meta, nil
}

// Monday 10:00 in Ho Chi Minh, the session is running; the rows' last bar is Friday 06/11.
var (
	scrHandlerNow = time.Date(2026, 11, 9, 3, 0, 0, 0, time.UTC)
	scrBarDay     = time.Date(2026, 11, 6, 0, 0, 0, 0, time.UTC)
)

const (
	epPerf   = "/internal/v1/screeners/performance"
	epAcc    = "/internal/v1/screeners/accumulation"
	epBounce = "/internal/v1/screeners/bounce"
)

func setupScreeners(t *testing.T, f *fakeScreeners) (http.Handler, *auth.Signer) {
	t.Helper()
	signer, err := auth.NewSigner([]byte("test-secret-test-secret-test-secret"))
	if err != nil {
		t.Fatal(err)
	}
	mem, err := store.NewMemory()
	if err != nil {
		t.Fatal(err)
	}
	f.Memory = mem
	if f.meta.Source == "" {
		f.meta = domain.Meta{Freshness: domain.FreshClosed, AsOf: scrBarDay, Source: "db"}
	}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	h := New(f, log)
	h.now = func() time.Time { return scrHandlerNow }
	return h.Routes(auth.Middleware(signer, anyUser{}, log)), signer
}

func f64p(v float64) *float64 { return &v }
func i64p(v int64) *int64     { return &v }

// scrFixture is a liquid row that qualifies for all three screens (box checks pass,
// a dip and a bounce, a support), so a leak would show on every endpoint.
func scrFixture(sym, ex, sector string, vn30 bool, mut func(*analysis.ScrInput)) analysis.ScrInput {
	n := 100
	from := time.Date(2026, 8, 10, 0, 0, 0, 0, time.UTC)
	name := "Công ty " + sym
	if !vn30 {
		name = "Bí mật " + sym
	}
	in := analysis.ScrInput{
		Symbol: sym, Name: name, Exchange: ex, Sector: map[string]string{"steel": "Thép", "bank": "Ngân hàng"}[sector], SectorID: sector, VN30: vn30,
		D: scrBarDay, BarD: scrBarDay,
		C: 50000, Ref: 49500, Ceil: 52900, Floor: 46100,
		R1: f64p(0.01), R5: f64p(0.02), R21: f64p(0.03), R63: f64p(0.04), RYTD: f64p(0.05),
		A5: i64p(48000), A21: i64p(45000), A63: i64p(40000), YtdBase: i64p(42000), YtdN: &n,
		Sigma63: f64p(0.02), Active20: 20, Value20: 10e9,
		Spark: []int64{48000, 49000, 50000},
		BoxN:  45, BoxFrom: &from, BoxHH: i64p(52000), BoxLL: i64p(47000),
		BoxWidth: f64p(0.1), ER: f64p(0.2), VolBoost: f64p(1.8), CMF: f64p(0.1), TrigUp: i64p(52100),
		ChkBox: true, ChkER: true, ChkVol: true, ChkFails: true,
		Dip5: f64p(-0.05), Dip21: f64p(-0.1), Dip63: f64p(-0.2),
		Bounce5: f64p(0.01), Bounce21: f64p(0.03), Bounce63: f64p(0.05),
		Pos21:    f64p(0.3),
		SupLevel: i64p(47500), SupKind: "swing", SupDist: f64p(0.5), BStrength: f64p(1.2), MinL5: i64p(48000),
	}
	if mut != nil {
		mut(&in)
	}
	return in
}

func tierRows() []analysis.ScrInput {
	return []analysis.ScrInput{
		scrFixture("VNA", "HOSE", "steel", true, nil),
		scrFixture("VNB", "HOSE", "bank", true, nil),
		scrFixture("VNC", "HOSE", "bank", true, nil),
		scrFixture("XQA", "HOSE", "steel", false, nil),
		scrFixture("XQB", "HNX", "bank", false, nil),
		scrFixture("XQC", "UPCOM", "bank", false, func(in *analysis.ScrInput) { in.Value20 = 2e9 }), // under the default 5 tỷ floor
	}
}

func asNum(t *testing.T, m map[string]any, k string) float64 {
	t.Helper()
	v, ok := m[k].(float64)
	if !ok {
		t.Fatalf("%q is %T (%v), want a number", k, m[k], m[k])
	}
	return v
}

func TestScreenersFreeSeesOnlyVN30(t *testing.T) {
	h, s := setupScreeners(t, &fakeScreeners{rows: tierRows()})
	leaks := []string{"XQA", "XQB", "XQC", "Bí mật"}
	variants := []string{"", "scope=HNX", "scope=UPCOM", "minValue=1", "minValue=200", "hideLocked=0", "sector=bank", "sector=steel&minValue=1&hideLocked=0"}

	for _, ep := range []string{epPerf, epAcc, epBounce} {
		for _, v := range variants {
			path := ep
			if v != "" {
				path += "?" + v
			}
			rec, body := get(t, h, s, entitlement.Free, path)
			if rec.Code != 200 {
				t.Fatalf("free %s: %d %s", path, rec.Code, rec.Body)
			}
			for _, l := range leaks {
				if strings.Contains(rec.Body.String(), l) {
					t.Errorf("free %s leaks %q anywhere in the body", path, l)
				}
			}
			d := data(t, body)
			// XQA and XQB qualify at the default floor (XQC does not), whatever the request asks.
			if got := asNum(t, d, "lockedRest"); got != 2 {
				t.Errorf("free %s: lockedRest = %v, want 2 for every parameter set", path, got)
			}
			if got := asNum(t, d, "universe"); got != 6 {
				t.Errorf("free %s: universe = %v", path, got)
			}
		}
	}

	// Free scope is forced: scope=HNX still returns the VN30 names.
	_, body := get(t, h, s, entitlement.Free, epPerf+"?scope=HNX")
	if n := len(arr(data(t, body), "items")); n != 3 {
		t.Errorf("free scope=HNX items = %d, want the 3 VN30 rows", n)
	}

	// Control: Pro sees the same names and no lockedRest.
	for _, ep := range []string{epPerf, epAcc, epBounce} {
		rec, body := get(t, h, s, entitlement.Pro, ep+"?minValue=1&hideLocked=0")
		if rec.Code != 200 || !strings.Contains(rec.Body.String(), "XQA") || !strings.Contains(rec.Body.String(), "XQB") {
			t.Errorf("pro %s must show non-VN30 rows: %d", ep, rec.Code)
		}
		if got := asNum(t, data(t, body), "lockedRest"); got != 0 {
			t.Errorf("pro %s lockedRest = %v", ep, got)
		}
	}
}

func TestScreenersProRealtimePrice(t *testing.T) {
	rows := tierRows()
	// VNA trades above its reference today; a Free viewer only sees the 16-minute-old bar.
	rows[0].Live = &analysis.RTQuote{TS: scrHandlerNow.Add(-3 * time.Second), Last: 51000, Ref: 50000, TotalV: 900000}
	rows[0].Delayed = &analysis.RTQuote{TS: scrHandlerNow.Add(-16 * time.Minute), Last: 50500, Ref: 50000}
	rows[0].SnapCeil, rows[0].SnapFloor = 53500, 46500
	f := &fakeScreeners{rows: rows}
	h, s := setupScreeners(t, f)

	first := func(ep string, tier entitlement.Tier) (map[string]any, map[string]any) {
		t.Helper()
		rec, body := get(t, h, s, tier, ep)
		if rec.Code != 200 {
			t.Fatalf("%s %s: %d %s", tier, ep, rec.Code, rec.Body)
		}
		d := data(t, body)
		items := arr(d, "items")
		if len(items) == 0 {
			t.Fatalf("%s %s: no items", tier, ep)
		}
		return d, items[0].(map[string]any)
	}

	d, top := first(epPerf, entitlement.Pro)
	if top["symbol"] != "VNA" || top["price"] != 51.0 || top["live"] != true {
		t.Errorf("pro top row: %v", top)
	}
	ret := top["ret"].(map[string]any)
	if ret["d1"] != 2.0 || ret["w1"] != 6.25 {
		t.Errorf("pro ret %v, want d1 = 51/50-1 = 2.00 and w1 = 51/48-1 = 6.25", ret)
	}
	if top["ref"] != 50.0 || top["ceil"] != 53.5 {
		t.Errorf("pro ref/ceil come from the snapshot: %v %v", top["ref"], top["ceil"])
	}
	if d["intraday"] != true {
		t.Errorf("pro intraday = %v", d["intraday"])
	}
	spark := top["spark"].([]any)
	if spark[len(spark)-1] != 51.0 {
		t.Errorf("the last spark point is the live price: %v", spark)
	}

	d, top = first(epPerf, entitlement.Free)
	if top["symbol"] != "VNA" || top["price"] != 50.5 || top["live"] != true {
		t.Errorf("free sees the delayed bar: %v", top)
	}
	if d["intraday"] != true {
		t.Errorf("free intraday = %v", d["intraday"])
	}

	// The accumulation screen carries the live price too.
	_, accBody := get(t, h, s, entitlement.Pro, epAcc)
	found := false
	for _, it := range arr(data(t, accBody), "items") {
		if m := it.(map[string]any); m["symbol"] == "VNA" {
			found = true
			if m["price"] != 51.0 || m["live"] != true {
				t.Errorf("acc VNA: %v", m)
			}
		}
	}
	if !found {
		t.Error("acc: VNA missing")
	}

	// Per-tier shaping over one cached load.
	if n := f.calls.Load(); n != 1 {
		t.Errorf("store loaded %d times, want 1 (5 s shared cache, all tiers, all endpoints)", n)
	}

	// Without a live snapshot every tier shows the EOD close.
	f2 := &fakeScreeners{rows: tierRows()}
	h2, s2 := setupScreeners(t, f2)
	_, body := get(t, h2, s2, entitlement.Pro, epPerf)
	d2 := data(t, body)
	if d2["intraday"] != false {
		t.Errorf("eod intraday = %v", d2["intraday"])
	}
	if it := arr(d2, "items")[0].(map[string]any); it["live"] != false || it["price"] != 50.0 {
		t.Errorf("eod row: %v", it)
	}
}

func TestScreenersBadQuery400(t *testing.T) {
	f := &fakeScreeners{rows: tierRows()}
	h, s := setupScreeners(t, f)
	bad := []string{
		epPerf + "?period=y1", epPerf + "?by=zz", epPerf + "?minValue=7", epPerf + "?minValue=abc",
		epPerf + "?scope=NYSE", epPerf + "?hideLocked=2",
		epAcc + "?group=far", epAcc + "?sort=dip", epAcc + "?minValue=7",
		epBounce + "?sort=len", epBounce + "?scope=nasdaq", epBounce + "?minValue=0",
	}
	for _, path := range bad {
		for _, tier := range []entitlement.Tier{entitlement.Free, entitlement.Pro} {
			rec, body := get(t, h, s, tier, path)
			if rec.Code != 400 {
				t.Errorf("%s %s: %d, want 400", tier, path, rec.Code)
				continue
			}
			e, _ := body["error"].(map[string]any)
			if e["code"] != "bad_query" || e["message"] == "" {
				t.Errorf("%s: error %v, want code bad_query with a message", path, body["error"])
			}
		}
	}
	if n := f.calls.Load(); n != 0 {
		t.Errorf("a bad query must not hit the store (%d loads)", n)
	}
	// Valid edge values still pass.
	for _, path := range []string{epPerf + "?minValue=200&period=ytd&by=risk&scope=UPCOM", epAcc + "?group=near&sort=vol", epBounce + "?sort=support&hideLocked=0"} {
		if rec, _ := get(t, h, s, entitlement.Pro, path); rec.Code != 200 {
			t.Errorf("%s: %d", path, rec.Code)
		}
	}
}

func TestScreenersStoreDown503(t *testing.T) {
	f := &fakeScreeners{rows: tierRows(), err: errors.New("db down")}
	h, s := setupScreeners(t, f)
	for _, ep := range []string{epPerf, epAcc, epBounce} {
		rec, body := get(t, h, s, entitlement.Pro, ep)
		if rec.Code != 503 || rec.Header().Get("Retry-After") != "5" {
			t.Errorf("%s: %d retry-after %q, want 503 and 5", ep, rec.Code, rec.Header().Get("Retry-After"))
		}
		if e, _ := body["error"].(map[string]any); e["code"] != "unavailable" {
			t.Errorf("%s: error %v", ep, body["error"])
		}
		if strings.Contains(rec.Body.String(), "db down") {
			t.Errorf("%s: the store's error text leaks to the client: %s", ep, rec.Body)
		}
	}
	// A failure is not cached: the next request after recovery succeeds.
	f.err = nil
	if rec, _ := get(t, h, s, entitlement.Pro, epPerf); rec.Code != 200 {
		t.Errorf("after recovery: %d", rec.Code)
	}
}

func TestScreenersEmptyTableMissing(t *testing.T) {
	f := &fakeScreeners{meta: domain.Meta{Freshness: domain.FreshClosed, Source: "db", Missing: []string{"screeners"}}}
	h, s := setupScreeners(t, f)
	for _, ep := range []string{epPerf, epAcc, epBounce} {
		for _, tier := range []entitlement.Tier{entitlement.Free, entitlement.Pro} {
			rec, body := get(t, h, s, tier, ep)
			if rec.Code != 200 {
				t.Fatalf("%s %s: %d %s", tier, ep, rec.Code, rec.Body)
			}
			meta, _ := body["meta"].(map[string]any)
			if got := fmt.Sprint(meta["missing"]); got != "[screeners]" {
				t.Errorf("%s %s: meta.missing = %v, want [screeners]", tier, ep, meta["missing"])
			}
			d := data(t, body)
			lists := []string{"items", "sectors"}
			if ep == epBounce {
				lists = append(lists, "points", "lockedSymbols")
			}
			for _, k := range lists {
				if a, ok := d[k].([]any); !ok || len(a) != 0 {
					t.Errorf("%s %s: %s = %#v, want []", tier, ep, k, d[k])
				}
			}
			if asNum(t, d, "total") != 0 || asNum(t, d, "universe") != 0 || asNum(t, d, "lockedRest") != 0 {
				t.Errorf("%s %s: counts %v", tier, ep, d)
			}
		}
	}
}

func TestScreenersStaleFlagPassesThrough(t *testing.T) {
	f := &fakeScreeners{meta: domain.Meta{Freshness: domain.FreshClosed, Source: "db", Missing: []string{"screeners_stale"}}}
	h, s := setupScreeners(t, f)
	for _, ep := range []string{epPerf, epAcc, epBounce} {
		rec, body := get(t, h, s, entitlement.Pro, ep)
		if rec.Code != 200 {
			t.Fatalf("%s: %d %s", ep, rec.Code, rec.Body)
		}
		meta, _ := body["meta"].(map[string]any)
		if got := fmt.Sprint(meta["missing"]); got != "[screeners_stale]" {
			t.Errorf("%s: meta.missing = %v, want [screeners_stale]", ep, meta["missing"])
		}
	}
}

func TestScreenersNotImplementedWithoutStore(t *testing.T) {
	h, s := setup(t) // store.Memory has no ScreenerRows
	for _, ep := range []string{epPerf, epAcc, epBounce} {
		if rec, _ := get(t, h, s, entitlement.Pro, ep); rec.Code != http.StatusNotImplemented {
			t.Errorf("%s: %d, want 501", ep, rec.Code)
		}
	}
}

// fakeRrg adds the read-only ticker-wave load (store.StockWaveStore) on top of fakeScreeners.
// Each slice is newest first: index 0 is the current week.
type fakeRrg struct {
	*fakeScreeners
	waves map[string][]store.StockWave
	loads int
}

func (f *fakeRrg) StockWaves(context.Context) (map[string][]store.StockWave, error) {
	f.loads++
	return f.waves, nil
}

func rrgWave(phase string, rs, mom float64, older ...[2]float64) []store.StockWave {
	out := []store.StockWave{{D: scrBarDay, RS: rs, Mom: mom, Phase: phase}}
	for i, o := range older {
		out = append(out, store.StockWave{D: scrBarDay.AddDate(0, 0, -7*(i+1)), RS: o[0], Mom: o[1], Phase: phase})
	}
	return out
}

const epRrg = "/internal/v1/screeners/performance/rrg"

func TestPerfRrgFollowsBoardAndTier(t *testing.T) {
	rows := tierRows()
	// A known board order for period=d1&by=ret: XQA, VNC, VNA, XQB, VNB.
	for sym, r1 := range map[string]float64{"XQA": 0.05, "VNC": 0.04, "VNA": 0.03, "XQB": 0.02, "VNB": 0.01} {
		for i := range rows {
			if rows[i].Symbol == sym {
				rows[i].R1 = f64p(r1)
			}
		}
	}
	waves := map[string][]store.StockWave{
		"VNA": rrgWave("leading", 104, 101, [2]float64{103, 100.5}, [2]float64{102, 100}),
		"VNC": rrgWave("improving", 98, 101.5, [2]float64{97.5, 100.8}),
		"XQA": rrgWave("weakening", 102, 99, [2]float64{101, 99.5}),
		"XQB": rrgWave("lagging", 95, 98),
		"ZZZ": rrgWave("leading", 110, 110), // not on the board: never plotted
		// VNB has no waves: skipped, not an error
	}
	f := &fakeRrg{fakeScreeners: &fakeScreeners{rows: rows}, waves: waves}
	h, s := setupRrg(t, f)

	q := "?period=d1&by=ret&minValue=5&hideLocked=0"
	itemsFor := func(tier entitlement.Tier) (perf, rrg []any) {
		t.Helper()
		rec, body := get(t, h, s, tier, epPerf+q)
		if rec.Code != 200 {
			t.Fatalf("%s perf: %d %s", tier, rec.Code, rec.Body)
		}
		perf = arr(data(t, body), "items")
		rec, body = get(t, h, s, tier, epRrg+q)
		if rec.Code != 200 {
			t.Fatalf("%s rrg: %d %s", tier, rec.Code, rec.Body)
		}
		return perf, arr(data(t, body), "items")
	}

	check := func(tier entitlement.Tier, want []string) {
		t.Helper()
		perf, rrg := itemsFor(tier)
		// Expected: the Perf items that have waves, in Perf order.
		var exp []string
		for _, it := range perf {
			if sym := it.(map[string]any)["symbol"].(string); len(waves[sym]) > 0 {
				exp = append(exp, sym)
			}
		}
		if fmt.Sprint(exp) != fmt.Sprint(want) {
			t.Fatalf("%s: test setup, perf-with-waves = %v, want %v", tier, exp, want)
		}
		var got []string
		for i, it := range rrg {
			m := it.(map[string]any)
			sym := m["symbol"].(string)
			got = append(got, sym)
			w := waves[sym]
			if m["phase"] != w[0].Phase || asNum(t, m, "rs") != w[0].RS || asNum(t, m, "mom") != w[0].Mom {
				t.Errorf("%s item %d %s: %v, want phase/rs/mom of the current week %+v", tier, i, sym, m, w[0])
			}
			tail, _ := m["tail"].([]any)
			if len(tail) != len(w) {
				t.Errorf("%s %s: tail has %d points, want %d", tier, sym, len(tail), len(w))
				continue
			}
			for j, p := range tail {
				pt, _ := p.([]any)
				if len(pt) != 2 || pt[0] != w[j].RS || pt[1] != w[j].Mom {
					t.Errorf("%s %s tail[%d] = %v, want [%v %v] (newest first)", tier, sym, j, p, w[j].RS, w[j].Mom)
				}
			}
		}
		if fmt.Sprint(got) != fmt.Sprint(want) {
			t.Errorf("%s: rrg items %v, want %v (Perf order, no waves skipped, nothing off the board)", tier, got, want)
		}
	}

	check(entitlement.Pro, []string{"XQA", "VNC", "VNA", "XQB"})
	check(entitlement.Free, []string{"VNC", "VNA"})

	// Free never sees a non-VN30 name, whatever the filters ask (no oracle).
	for _, v := range []string{"?scope=HNX", "?sector=bank&minValue=1&hideLocked=0", "?scope=all&minValue=1"} {
		rec, _ := get(t, h, s, entitlement.Free, epRrg+v)
		if rec.Code != 200 {
			t.Fatalf("free rrg %s: %d %s", v, rec.Code, rec.Body)
		}
		for _, leak := range []string{"XQA", "XQB", "ZZZ"} {
			if strings.Contains(rec.Body.String(), leak) {
				t.Errorf("free rrg %s leaks %q", v, leak)
			}
		}
	}

	// A bad query is a 400, the same as the board.
	if rec, _ := get(t, h, s, entitlement.Pro, epRrg+"?period=zz"); rec.Code != http.StatusBadRequest {
		t.Errorf("bad period: %d, want 400", rec.Code)
	}
}

func TestPerfRrgAsOfAndWavesTTL(t *testing.T) {
	f := &fakeRrg{fakeScreeners: &fakeScreeners{rows: tierRows()}, waves: map[string][]store.StockWave{
		"VNA": rrgWave("leading", 104, 101, [2]float64{103, 100.5}),
	}}
	clock := time.Date(2026, 11, 9, 10, 0, 0, 0, time.UTC)
	h, s := setupRrgAt(t, f, func() time.Time { return clock })

	_, body := get(t, h, s, entitlement.Pro, epRrg+"?minValue=5&hideLocked=0")
	if got := data(t, body)["asOf"]; got != "2026-11-06" {
		t.Errorf("asOf = %v, want the newest wave date 2026-11-06", got)
	}

	// Nightly data: still cached a minute later, reloaded after the 5 minute TTL.
	clock = clock.Add(time.Minute)
	get(t, h, s, entitlement.Pro, epRrg)
	if f.loads != 1 {
		t.Errorf("waves loaded %d times within a minute, want 1", f.loads)
	}
	clock = clock.Add(5 * time.Minute)
	get(t, h, s, entitlement.Pro, epRrg)
	if f.loads != 2 {
		t.Errorf("waves loaded %d times after the TTL, want 2", f.loads)
	}

	// No waves at all: asOf is null, the list empty.
	f.waves = map[string][]store.StockWave{}
	clock = clock.Add(10 * time.Minute)
	_, body = get(t, h, s, entitlement.Pro, epRrg)
	if v, present := data(t, body)["asOf"]; !present || v != nil {
		t.Errorf("empty waves: asOf = %v (present %v), want null", v, present)
	}
}

func TestPerfRrgMemory501(t *testing.T) {
	// A store without StockWaves (Memory), and one with screeners but no waves.
	h, s := setup(t)
	if rec, _ := get(t, h, s, entitlement.Pro, epRrg); rec.Code != http.StatusNotImplemented {
		t.Errorf("memory: %d, want 501", rec.Code)
	}
	h, s = setupScreeners(t, &fakeScreeners{rows: tierRows()})
	if rec, _ := get(t, h, s, entitlement.Pro, epRrg); rec.Code != http.StatusNotImplemented {
		t.Errorf("screeners without waves: %d, want 501", rec.Code)
	}
}

// setupRrg is setupScreeners for a store that also serves the ticker waves.
func setupRrg(t *testing.T, f *fakeRrg) (http.Handler, *auth.Signer) {
	t.Helper()
	return setupRrgAt(t, f, time.Now)
}

// setupRrgAt also sets the clock of the screener cache.
func setupRrgAt(t *testing.T, f *fakeRrg, cacheNow func() time.Time) (http.Handler, *auth.Signer) {
	t.Helper()
	signer, err := auth.NewSigner([]byte("test-secret-test-secret-test-secret"))
	if err != nil {
		t.Fatal(err)
	}
	mem, err := store.NewMemory()
	if err != nil {
		t.Fatal(err)
	}
	f.Memory = mem
	if f.meta.Source == "" {
		f.meta = domain.Meta{Freshness: domain.FreshClosed, AsOf: scrBarDay, Source: "db"}
	}
	var _ store.StockWaveStore = f
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	h := New(f, log)
	h.now = func() time.Time { return scrHandlerNow }
	h.screeners = cache.New[screenerSnap](cache.WithClock(cacheNow))
	return h.Routes(auth.Middleware(signer, anyUser{}, log)), signer
}
