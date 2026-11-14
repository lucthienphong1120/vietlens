package bff

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/horsemoon/gateway/internal/analysis"
	"github.com/horsemoon/gateway/internal/auth"
	"github.com/horsemoon/gateway/internal/domain"
	"github.com/horsemoon/gateway/internal/entitlement"
	"github.com/horsemoon/gateway/internal/store"
)

func fp(v float64) *float64 { return &v }

// fakeAnalysis is a Store + AnalysisStore over 40 symbols S000..S039 (every
// fourth VN30, sector steel or bank) and one financial history for S001.
type fakeAnalysis struct{ rows []analysis.Row }

func newFake() *fakeAnalysis {
	f := &fakeAnalysis{}
	for i := 0; i < 40; i++ {
		sec, id := "Thép", "steel"
		if i%2 == 1 {
			sec, id = "Ngân hàng", "bank"
		}
		f.rows = append(f.rows, analysis.Row{
			Symbol: fmt.Sprintf("S%03d", i), Name: fmt.Sprintf("Công ty %d", i), Exchange: "HOSE",
			Sector: sec, SectorID: id, Phase: "leading", Price: 20, Change: 1, Stage: "Sát điểm mua",
			Verdict: "early", Convergence: 90 - i, Early: 95 - i, VN30: i%4 == 0, VolX: 1.5,
			PivotDist: fp(-1), RS: [2]float64{80, 101}, Scores: []int{80, 70, 60, 50, 40, 30},
			PE: fp(10 + float64(i)), PB: fp(1.5), ROE: fp(15),
		})
	}
	return f
}

var asOf = time.Date(2026, 11, 6, 0, 0, 0, 0, time.UTC)

func (f *fakeAnalysis) meta() domain.Meta {
	return domain.Meta{Freshness: domain.FreshClosed, AsOf: asOf, Source: "db"}
}
func (f *fakeAnalysis) find(sym string) (analysis.Row, bool) {
	for _, r := range f.rows {
		if r.Symbol == sym {
			return r, true
		}
	}
	return analysis.Row{}, false
}

func (f *fakeAnalysis) Overview(context.Context) (domain.Overview, domain.Meta, error) {
	return domain.Overview{}, f.meta(), nil
}
func (f *fakeAnalysis) Stock(_ context.Context, sym string) (domain.StockView, domain.Meta, error) {
	r, ok := f.find(sym)
	if !ok {
		return domain.StockView{}, domain.Meta{}, store.ErrNotFound
	}
	return domain.StockView{
		StockRow: domain.StockRow{Symbol: r.Symbol, Name: r.Name, VN30: r.VN30, Scores: r.Scores, Convergence: r.Convergence,
			Verdict: domain.VerdictEarly.Label(), Stage: r.Stage, EarlyScore: r.Early},
		Lead:     domain.Lead{Title: "Kết luận bí mật", Points: []string{"điểm 1"}, Conflict: "x"},
		Guidance: "Mua thăm dò",
		Plan:     domain.Open([]domain.PlanItem{{Label: "Dừng lỗ", Value: "18.40"}}),
		Analysts: []domain.AnalystView{{Key: "tech", Title: "Kỹ thuật", Score: 80, Summary: "tốt", Points: []string{"MA50"}}},
		Details:  []domain.Detail{{Title: "MA", Metrics: []domain.Metric{{Label: "MA50", Value: "19.1"}}}},
	}, f.meta(), nil
}
func (f *fakeAnalysis) Bars(context.Context, string, string, time.Time) (domain.BarsColumnar, domain.Meta, error) {
	return domain.BarsColumnar{}, f.meta(), nil
}
func (f *fakeAnalysis) ScoredUniverse(context.Context) ([]analysis.Row, domain.Meta, error) {
	return f.rows, f.meta(), nil
}
func (f *fakeAnalysis) Symbols(context.Context) ([]analysis.Symbol, error) {
	out := []analysis.Symbol{}
	for _, r := range f.rows {
		out = append(out, analysis.Symbol{Symbol: r.Symbol, Name: r.Name, Exchange: r.Exchange, Sector: r.Sector, VN30: r.VN30})
	}
	return out, nil
}
func (f *fakeAnalysis) Quotes(_ context.Context, syms []string) ([]analysis.QuoteInput, error) {
	var out []analysis.QuoteInput
	for _, s := range syms {
		r, ok := f.find(s)
		if !ok {
			continue
		}
		q := analysis.QuoteInput{Symbol: s, Name: r.Name, Exchange: r.Exchange, Sector: r.Sector, VN30: r.VN30,
			D: asOf, Close: 20000, PrevClose: 19800, Volume: 1000}
		if s == "S003" { // first trading day: a fresh realtime tick but no EOD bar yet
			q.D, q.Close, q.PrevClose = time.Time{}, 0, 0
			q.RT = &analysis.RTQuote{TS: time.Date(2026, 11, 7, 3, 55, 0, 0, time.UTC), Last: 10500, Ref: 10000}
		}
		if s == "S001" { // a fresh realtime tick: 5 minutes before the handler's now
			q.RT = &analysis.RTQuote{TS: time.Date(2026, 11, 7, 3, 55, 0, 0, time.UTC), Last: 20500, Ref: 20000, TotalV: 5000}
		}
		out = append(out, q)
	}
	return out, nil
}
func (f *fakeAnalysis) Fundamentals(_ context.Context, syms []string) (map[string]analysis.FinInput, error) {
	out := map[string]analysis.FinInput{}
	for _, s := range syms {
		if _, ok := f.find(s); !ok {
			continue
		}
		in := analysis.FinInput{Price: 20000, SharesOut: 1e9, Ratios: &analysis.Ratios{PE: fp(10), PB: fp(1.5), ROE: fp(15), EPSYoY: fp(12)}}
		for i := 0; i < 24; i++ {
			in.Quarters = append(in.Quarters, analysis.QuarterItems{
				Period: fmt.Sprintf("%dQ%d", 2021+i/4, i%4+1),
				Items:  map[string]float64{"IS.revenue": float64(100+i) * 1e9, "IS.net_profit": float64(10+i) * 1e9},
			})
		}
		out[s] = in
	}
	return out, nil
}
func (f *fakeAnalysis) Flows(_ context.Context, sym string, n int) ([]domain.FlowDay, error) {
	if _, ok := f.find(sym); !ok {
		return nil, store.ErrNotFound
	}
	return []domain.FlowDay{{D: "06/11", Foreign: 12.5, Prop: -1}}, nil
}
func (f *fakeAnalysis) Company(_ context.Context, sym string, _ time.Time) (domain.Company, error) {
	if _, ok := f.find(sym); !ok {
		return domain.Company{}, store.ErrNotFound
	}
	return domain.Company{Holders: []domain.Holder{{Name: "A", Type: "Nội bộ", Pct: 10}}, Actions: []domain.CorpAction{}}, nil
}
func (f *fakeAnalysis) StockNews(_ context.Context, sym string, _ time.Time, n int) ([]domain.StockNews, error) {
	if _, ok := f.find(sym); !ok {
		return nil, store.ErrNotFound
	}
	return []domain.StockNews{{Slug: "a", Title: "Tin", Sentiment: "pos", Symbols: []string{sym}}}, nil
}

func setupAnalysis(t *testing.T) (http.Handler, *auth.Signer) {
	t.Helper()
	signer, err := auth.NewSigner([]byte("test-secret-test-secret-test-secret"))
	if err != nil {
		t.Fatal(err)
	}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	h := New(newFake(), log)
	h.now = func() time.Time { return time.Date(2026, 11, 7, 4, 0, 0, 0, time.UTC) }
	return h.Routes(auth.Middleware(signer, anyUser{}, log)), signer
}

func data(t *testing.T, body map[string]any) map[string]any {
	t.Helper()
	d, ok := body["data"].(map[string]any)
	if !ok {
		t.Fatalf("no data object: %v", body)
	}
	return d
}

func arr(m map[string]any, k string) []any { a, _ := m[k].([]any); return a }

func TestDeskShapesPerTier(t *testing.T) {
	h, s := setupAnalysis(t)

	rec, body := get(t, h, s, entitlement.Free, "/internal/v1/desk?unlocked=S001,S002")
	if rec.Code != 200 {
		t.Fatalf("free desk %d %s", rec.Code, rec.Body)
	}
	d := data(t, body)
	if n := len(arr(d, "items")); n != 12 { // 10 VN30 + 2 unlocked
		t.Errorf("free items %d", n)
	}
	if len(arr(d, "teaser")) != 28 || d["remaining"].(float64) != 3 || d["universe"].(float64) != 40 {
		t.Errorf("free teaser/remaining/universe: %d %v %v", len(arr(d, "teaser")), d["remaining"], d["universe"])
	}
	if strings.Contains(fmt.Sprint(arr(d, "teaser")), "convergence") {
		t.Error("teaser rows carry scores")
	}

	_, body = get(t, h, s, entitlement.Pro, "/internal/v1/desk?unlocked=S001")
	d = data(t, body)
	if len(arr(d, "items")) != 40 || len(arr(d, "teaser")) != 0 {
		t.Errorf("pro desk items %d", len(arr(d, "items")))
	}
	_, body = get(t, h, s, entitlement.Max, "/internal/v1/desk?sector=bank&sort=symbol")
	d = data(t, body)
	items := arr(d, "items")
	if len(items) != 20 || items[0].(map[string]any)["symbol"] != "S001" {
		t.Errorf("max filtered desk: %d", len(items))
	}
	if len(arr(d, "sectors")) != 2 {
		t.Errorf("sectors %v", d["sectors"])
	}
}

func TestRadarFreeTop10(t *testing.T) {
	h, s := setupAnalysis(t)
	_, body := get(t, h, s, entitlement.Free, "/internal/v1/radar")
	d := data(t, body)
	// early 95..56, minEarly 65 → 31 rows
	if len(arr(d, "items")) != 10 || d["lockedRest"].(float64) != 21 || d["total"].(float64) != 31 {
		t.Errorf("free radar: items %d locked %v total %v", len(arr(d, "items")), d["lockedRest"], d["total"])
	}
	_, body = get(t, h, s, entitlement.Pro, "/internal/v1/radar")
	if d := data(t, body); len(arr(d, "items")) != 31 || d["lockedRest"].(float64) != 0 {
		t.Errorf("pro radar %d", len(arr(d, "items")))
	}
}

func TestScreenerFreeVN30Only(t *testing.T) {
	h, s := setupAnalysis(t)
	_, body := get(t, h, s, entitlement.Free, "/internal/v1/screener?c=pe:25")
	d := data(t, body)
	// pe 10..49 → ≤25 is S000..S015 (16); VN30 among them: 0,4,8,12 → 4
	if len(arr(d, "items")) != 4 || d["lockedRest"].(float64) != 12 || d["total"].(float64) != 16 {
		t.Errorf("free screener: %d %v %v", len(arr(d, "items")), d["lockedRest"], d["total"])
	}
	if f := arr(d, "funnel"); len(f) != 1 || f[0].(map[string]any)["n"].(float64) != 16 {
		t.Errorf("funnel %v", d["funnel"])
	}
	_, body = get(t, h, s, entitlement.Max, "/internal/v1/screener?c=pe:25")
	if d := data(t, body); len(arr(d, "items")) != 16 {
		t.Errorf("max screener %d", len(arr(d, "items")))
	}
	if rec, _ := get(t, h, s, entitlement.Pro, "/internal/v1/screener?c=evil:1"); rec.Code != 400 {
		t.Errorf("unknown criterion: %d", rec.Code)
	}
}

func TestSearchAndQuotes(t *testing.T) {
	h, s := setupAnalysis(t)
	_, body := get(t, h, s, entitlement.Free, "/internal/v1/search?q=s00&limit=3")
	if items := arr(data(t, body), "items"); len(items) != 3 || items[0].(map[string]any)["symbol"] != "S000" {
		t.Errorf("search %v", items)
	}
	if rec, _ := get(t, h, s, entitlement.Free, "/internal/v1/search?limit=99"); rec.Code != 400 {
		t.Errorf("limit cap: %d", rec.Code)
	}

	_, body = get(t, h, s, entitlement.Free, "/internal/v1/quotes?symbols=S001,S002,ZZZ")
	d := data(t, body)
	items := arr(d, "items")
	if len(items) != 2 || fmt.Sprint(d["unknown"]) != "[ZZZ]" || fmt.Sprint(d["noData"]) != "[]" {
		t.Fatalf("quotes %v unknown %v noData %v", items, d["unknown"], d["noData"])
	}
	q := items[0].(map[string]any)
	if q["symbol"] != "S001" || q["price"].(float64) != 20 || q["source"] != "eod" {
		t.Errorf("free must not see a 5-minute-old realtime quote: %v", q)
	}
	_, body = get(t, h, s, entitlement.Pro, "/internal/v1/quotes?symbols=S001")
	q = arr(data(t, body), "items")[0].(map[string]any)
	if q["price"].(float64) != 20.5 || q["change"].(float64) != 2.5 || q["source"] != "rt" {
		t.Errorf("pro realtime quote: %v", q)
	}
	// R15: no bar + realtime the tier may not see yet → noData, never price 0
	_, body = get(t, h, s, entitlement.Free, "/internal/v1/quotes?symbols=S003")
	if d := data(t, body); len(arr(d, "items")) != 0 || fmt.Sprint(d["noData"]) != "[S003]" {
		t.Errorf("free S003: %v", d)
	}
	_, body = get(t, h, s, entitlement.Pro, "/internal/v1/quotes?symbols=S003")
	if items := arr(data(t, body), "items"); len(items) != 1 || items[0].(map[string]any)["price"].(float64) != 10.5 {
		t.Errorf("pro S003 realtime: %v", items)
	}
	for _, bad := range []string{"", "symbols=", "symbols=hp%20g", "symbols=" + strings.Repeat("AAA,", 51) + "AAA"} {
		if rec, _ := get(t, h, s, entitlement.Pro, "/internal/v1/quotes?"+bad); rec.Code != 400 {
			t.Errorf("%q: %d", bad, rec.Code)
		}
	}
}

func TestCompareLimitsPerTier(t *testing.T) {
	h, s := setupAnalysis(t)
	_, body := get(t, h, s, entitlement.Free, "/internal/v1/compare?symbols=S000,S001")
	if d := body["data"].(map[string]any); d["locked"] != true || d["upgrade"] != "pro" {
		t.Errorf("free compare must be locked: %v", d)
	}
	_, body = get(t, h, s, entitlement.Pro, "/internal/v1/compare?symbols=S000,S001,S002,ZZZ")
	d := data(t, body)
	if len(arr(d, "items")) != 2 || d["limit"].(float64) != 2 || fmt.Sprint(d["unknown"]) != "[ZZZ]" {
		t.Errorf("pro compare: %d items limit %v unknown %v", len(arr(d, "items")), d["limit"], d["unknown"])
	}
	it := arr(d, "items")[0].(map[string]any)
	fin := it["fin"].(map[string]any)
	if len(fin["quarters"].([]any)) != 8 || fin["pe"].(float64) != 10 {
		t.Errorf("fin %v", fin)
	}
	if m := d["medians"].(map[string]any); m["steel"] == nil || m["bank"] == nil {
		t.Errorf("medians for both sectors: %v", m)
	}
	_, body = get(t, h, s, entitlement.Max, "/internal/v1/compare?symbols=S000,S001,S002,S003,S004")
	if d := data(t, body); len(arr(d, "items")) != 4 {
		t.Errorf("max compare %d", len(arr(d, "items")))
	}
}

func TestStockBlocksPerTier(t *testing.T) {
	h, s := setupAnalysis(t)
	_, body := get(t, h, s, entitlement.Free, "/internal/v1/stock/S001/financials")
	d := data(t, body)
	if q := arr(d, "quarters"); len(q) != 4 || q[3] != "Q4/26" {
		t.Errorf("free financials 4 quarters: %v", q)
	}
	if len(arr(d, "revenue")) != 4 || len(arr(d, "ratios")) == 0 {
		t.Errorf("revenue/ratios %v", d)
	}
	_, body = get(t, h, s, entitlement.Pro, "/internal/v1/stock/S001/financials")
	if q := arr(data(t, body), "quarters"); len(q) != 20 {
		t.Errorf("pro 20 quarters, got %d", len(q))
	}
	_, body = get(t, h, s, entitlement.Max, "/internal/v1/stock/S001/financials")
	if q := arr(data(t, body), "quarters"); len(q) != 24 {
		t.Errorf("max: all 24 stored quarters, got %d", len(q))
	}

	for _, p := range []string{"flows", "company", "news", "peers"} {
		rec, body := get(t, h, s, entitlement.Free, "/internal/v1/stock/S001/"+p)
		if rec.Code != 200 {
			t.Errorf("%s: %d", p, rec.Code)
			continue
		}
		if p == "peers" {
			// R4: Free sees VN30 peers only (bank S001's VN30 peers: none, every fourth is steel)
			free := data(t, body)
			if len(arr(free, "items")) != 0 || free["lockedRest"].(float64) != 19 {
				t.Errorf("free peers: %d items, lockedRest %v", len(arr(free, "items")), free["lockedRest"])
			}
			_, body = get(t, h, s, entitlement.Pro, "/internal/v1/stock/S001/peers")
			peers := arr(data(t, body), "items")
			if len(peers) != 6 {
				t.Errorf("peers: %d", len(peers))
			}
			for _, x := range peers {
				r := x.(map[string]any)
				if r["sectorId"] != "bank" || r["symbol"] == "S001" {
					t.Errorf("peer %v", r)
				}
			}
		}
		if rec, _ := get(t, h, s, entitlement.Free, "/internal/v1/stock/ZZZ/"+p); rec.Code != 404 {
			t.Errorf("%s unknown symbol: %d", p, rec.Code)
		}
		if rec, _ := get(t, h, s, entitlement.Free, "/internal/v1/stock/bad!/"+p); rec.Code != 400 {
			t.Errorf("%s bad symbol: %d", p, rec.Code)
		}
	}
}

func TestStockTeaserForFreeQuota(t *testing.T) {
	h, s := setupAnalysis(t)
	_, body := get(t, h, s, entitlement.Free, "/internal/v1/stock/S001?access=teaser")
	raw, _ := json.Marshal(body)
	for _, leak := range []string{"Kết luận bí mật", "Mua thăm dò", "MA50", "18.40", "19.1"} {
		if strings.Contains(string(raw), leak) {
			t.Errorf("teaser leaks %q: %s", leak, raw)
		}
	}
	d := data(t, body)
	if d["symbol"] != "S001" || d["quotaLocked"] != true {
		t.Errorf("teaser keeps the header and says why: %v", d)
	}
	// R3: no score of the locked analysis either
	if d["convergence"].(float64) != 0 || d["earlyScore"].(float64) != 0 || d["verdict"] != "" || d["stage"] != "" ||
		len(arr(d, "scores")) != 0 || len(arr(d, "analysts")) != 0 {
		t.Errorf("teaser leaks scores: %v", d)
	}
	// Pro ignores access=teaser (no quota)
	_, body = get(t, h, s, entitlement.Pro, "/internal/v1/stock/S001?access=teaser")
	if !strings.Contains(fmt.Sprint(body), "Kết luận bí mật") {
		t.Error("pro must get the full stock")
	}
	if rec, _ := get(t, h, s, entitlement.Free, "/internal/v1/stock/S001?access=nope"); rec.Code != 400 {
		t.Errorf("bad access: %d", rec.Code)
	}
}

func TestAnalysisRoutesNeedAnalysisStore(t *testing.T) {
	h, s := setup(t) // Memory store: no AnalysisStore
	if rec, _ := get(t, h, s, entitlement.Pro, "/internal/v1/desk"); rec.Code != 501 {
		t.Errorf("desk without AnalysisStore: %d", rec.Code)
	}
}

// fakeHistory adds ScreenerHistory to the fake and counts how often the store is hit.
type fakeHistory struct {
	*fakeAnalysis
	hist  analysis.History
	calls int
	asOf  time.Time // overrides meta.AsOf when set
}

func (f *fakeHistory) ScreenerHistory(context.Context) (analysis.History, domain.Meta, error) {
	f.calls++
	m := f.meta()
	if !f.asOf.IsZero() {
		m.AsOf = f.asOf
	}
	return f.hist, m, nil
}

// Two weeks, one name A (+10% then +10%) with a negative sector foreign net so
// that "flow" separates Pro (skipped) from Max (applied).
func setupBacktest(t *testing.T, hist analysis.History) (http.Handler, *auth.Signer, *fakeHistory) {
	t.Helper()
	h, s, st := setupBacktestHandler(t, hist)
	return h.Routes(auth.Middleware(s, anyUser{}, slog.New(slog.NewTextHandler(io.Discard, nil)))), s, st
}

func setupBacktestHandler(t *testing.T, hist analysis.History) (*Handler, *auth.Signer, *fakeHistory) {
	t.Helper()
	signer, err := auth.NewSigner([]byte("test-secret-test-secret-test-secret"))
	if err != nil {
		t.Fatal(err)
	}
	st := &fakeHistory{fakeAnalysis: newFake(), hist: hist}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	h := New(st, log)
	h.now = func() time.Time { return time.Date(2026, 11, 7, 4, 0, 0, 0, time.UTC) }
	return h, signer, st
}

func twoWeekHistory() analysis.History {
	a := analysis.Row{Symbol: "A", Stage: "Bứt phá", VolX: 1.5, SectorForeignNet: fp(-3)}
	return analysis.History{
		Weeks:    []analysis.Week{{D: "2026-10-02", Rows: []analysis.Row{a}}, {D: "2026-10-09", Rows: []analysis.Row{a}}},
		Sessions: []string{"2026-10-05", "2026-10-12", "2026-10-19"},
		Close:    map[string][]*float64{"A": {fp(100), fp(110), fp(121)}},
		Bench:    []float64{1000, 1010, 1020},
	}
}

func TestScreenerBacktestRoute(t *testing.T) {
	h, s, st := setupBacktest(t, twoWeekHistory())
	const path = "/internal/v1/screener/backtest?c=trend:1,vol:1.3"

	// 400 on bad criteria
	for _, bad := range []string{"bogus:1", "pivot", "pivot:x", "pivot:5,pivot:6"} {
		if rec, _ := get(t, h, s, entitlement.Pro, "/internal/v1/screener/backtest?c="+bad); rec.Code != 400 {
			t.Errorf("c=%s: %d, want 400", bad, rec.Code)
		}
	}
	if st.calls != 0 {
		t.Errorf("bad criteria must not reach the store (%d calls)", st.calls)
	}

	rec, body := get(t, h, s, entitlement.Pro, path)
	if rec.Code != 200 {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	d := data(t, body)
	n := len(arr(d, "d")) // the start point and 2 weeks
	if n != 3 || len(arr(d, "nav")) != n || len(arr(d, "benchNav")) != n || len(arr(d, "nNames")) != n || d["weeks"].(float64) != 2 {
		t.Errorf("columns must align on the start point plus 2 weeks: %v", d)
	}
	if nn := arr(d, "nNames"); nn[1].(float64) != 1 || nn[2].(float64) != 1 {
		t.Errorf("nNames %v", nn)
	}
	// 100*0.997*1.1 = 109.67 (week 1); week 2 re-buys nothing (weights unchanged, turnover 0),
	// *1.1 = 120.637, then the final sale 0.3% -> 120.275089
	nav := arr(d, "nav")
	if nav[0].(float64) != 100 {
		t.Errorf("nav starts at 100: %v", nav)
	}
	if v := nav[1].(float64); v < 109.669 || v > 109.671 {
		t.Errorf("nav[1] = %v, want 109.67", v)
	}
	if v := nav[2].(float64); v < 120.274 || v > 120.276 {
		t.Errorf("nav[2] = %v, want 120.275089", v)
	}
	stats, _ := d["stats"].(map[string]any)
	if stats == nil || stats["total"] == nil || stats["maxDD"] == nil || stats["posWeeks"] == nil {
		t.Fatalf("stats %v", d["stats"])
	}
	if c, ok := stats["cagr"]; !ok || c != nil {
		t.Errorf("cagr must be present and null under 26 weeks: %v", stats)
	}
	if bs, _ := d["benchStats"].(map[string]any); bs == nil || bs["total"] == nil {
		t.Errorf("benchStats %v", d["benchStats"])
	}
	if l := arr(d, "locked"); l == nil || len(l) != 1 || l[0] != "flow" {
		t.Errorf("Pro cannot use flow: locked %v", d["locked"])
	}
	if st.calls != 1 {
		t.Errorf("store calls %d, want 1", st.calls)
	}

	// cache hit: same criteria, and a different set (the history is shared)
	get(t, h, s, entitlement.Pro, path)
	get(t, h, s, entitlement.Pro, "/internal/v1/screener/backtest?c=trend:1")
	if st.calls != 1 {
		t.Errorf("repeat and other criteria must not reload history: %d calls", st.calls)
	}
}

// The result cache is keyed by tier capability too: Pro (flow skipped) and Max (flow applied)
// must not share an entry.
func TestScreenerBacktestCacheSplitsByForeignFlows(t *testing.T) {
	h, s, _ := setupBacktest(t, twoWeekHistory())
	const path = "/internal/v1/screener/backtest?c=flow:1"
	_, pro := get(t, h, s, entitlement.Pro, path)
	_, max := get(t, h, s, entitlement.Max, path)
	if nn := arr(data(t, pro), "nNames"); nn[1].(float64) != 1 {
		t.Errorf("pro holds A: %v", nn)
	}
	dm := data(t, max)
	if nn := arr(dm, "nNames"); nn[1].(float64) != 0 {
		t.Errorf("max applies flow (A has net outflow): %v", nn)
	}
	if l := arr(dm, "locked"); len(l) != 0 {
		t.Errorf("max locks nothing: %v", l)
	}
}

func TestScreenerBacktestEmptyHistoryIsMissing(t *testing.T) {
	h, s, _ := setupBacktest(t, analysis.History{})
	rec, body := get(t, h, s, entitlement.Max, "/internal/v1/screener/backtest?c=trend:1")
	if rec.Code != 200 {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	d := data(t, body)
	for _, k := range []string{"d", "nav", "benchNav", "nNames"} {
		if a, ok := d[k].([]any); !ok || len(a) != 0 {
			t.Errorf("%s must be an empty array: %v", k, d[k])
		}
	}
	meta, _ := body["meta"].(map[string]any)
	miss, _ := meta["missing"].([]any)
	if len(miss) != 1 || miss[0] != "screener_backtest" {
		t.Errorf("meta.missing %v", meta["missing"])
	}
}

func TestScreenerBacktestNeedsAnalysisStore(t *testing.T) {
	h, s := setup(t) // Memory store
	if rec, _ := get(t, h, s, entitlement.Pro, "/internal/v1/screener/backtest?c=trend:1"); rec.Code != 501 {
		t.Errorf("memory store: %d, want 501", rec.Code)
	}
}

// A history reload (new AsOf) must not serve a result computed on the old history.
func TestScreenerBacktestCacheFollowsHistoryAsOf(t *testing.T) {
	h, signer, st := setupBacktestHandler(t, twoWeekHistory())
	routes := h.Routes(auth.Middleware(signer, anyUser{}, slog.New(slog.NewTextHandler(io.Discard, nil))))
	const path = "/internal/v1/screener/backtest?c=trend:1"
	st.asOf = time.Date(2026, 10, 9, 0, 0, 0, 0, time.UTC)
	_, first := get(t, routes, signer, entitlement.Pro, path)

	h.analysis.history.Delete(cacheVersion + ":screener-history") // the history reloads, a week later
	st.asOf = time.Date(2026, 10, 16, 0, 0, 0, 0, time.UTC)
	st.hist.Close = map[string][]*float64{"A": {fp(100), fp(120), fp(144)}}
	_, second := get(t, routes, signer, entitlement.Pro, path)

	if a, b := arr(data(t, first), "nav"), arr(data(t, second), "nav"); a[1] == b[1] {
		t.Errorf("result reused across a history reload: %v vs %v", a, b)
	}
}
