package bff

// T9 / T10 / T11 — /internal/v1/{factors,factors/{name}/ic,factors/ensemble,backtests,
// backtests/{id}/nav,paper/book,performance/public}. httptest over fake stores defined here.
//
// Pinned (plan T4-T7, T9-T11):
//
//	type FactorStore interface {
//		FactorLibrary(ctx) ([]domain.Factor, domain.Meta, error)
//		FactorIC(ctx, name string, horizon int) (domain.FactorIC, domain.Meta, error)
//		Ensemble(ctx) (domain.EnsembleView, domain.Meta, error)
//	}
//	type BacktestStore interface {
//		Backtests(ctx) ([]domain.Backtest, domain.Meta, error)
//		BacktestNAV(ctx, id int64) (domain.BacktestNav, domain.Meta, error)
//		PaperBooks(ctx) ([]domain.PaperBook, domain.Meta, error)
//	}
//
// The domain values are built from JSON literals so the tests depend on the wire tags
// (camelCase, plan A5) and not on Go field names: Factor{name, expression, status},
// Backtest{id, kind, useRegime, metrics, config}, PaperBook{backtestId, useRegime, d, nav,
// ewNav, benchNav, latest}.

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/horsemoon/gateway/internal/auth"
	"github.com/horsemoon/gateway/internal/domain"
	"github.com/horsemoon/gateway/internal/entitlement"
	"github.com/horsemoon/gateway/internal/store"
)

// tokenUser accepts the user token as the user id, so a test can sign for any user
// (anyUser always says u_1).
type tokenUser struct{}

func (tokenUser) VerifyUser(tok string) (string, error) { return tok, nil }

// fxReq sends one request signed for (user, tier). user "" is an anonymous caller.
func fxReq(t *testing.T, h http.Handler, s *auth.Signer, method, path, user string, tier entitlement.Tier, body string) (*httptest.ResponseRecorder, map[string]any) {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	tok, err := s.Sign(auth.Principal{User: user, Tier: tier}, time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set(auth.HeaderToken, tok)
	if user != "" {
		req.Header.Set(auth.HeaderUserToken, user)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec, out
}

// fxRaw is fxReq with extra headers, returning the recorder only.
func fxRaw(t *testing.T, h http.Handler, s *auth.Signer, method, path, user string, tier entitlement.Tier, body string, hdr map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	tok, err := s.Sign(auth.Principal{User: user, Tier: tier}, time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set(auth.HeaderToken, tok)
	if user != "" {
		req.Header.Set(auth.HeaderUserToken, user)
	}
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func fxSetup(t *testing.T, st store.Store) (http.Handler, *auth.Signer) {
	t.Helper()
	signer, err := auth.NewSigner([]byte("test-secret-test-secret-test-secret"))
	if err != nil {
		t.Fatal(err)
	}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	h := New(st, log)
	h.now = func() time.Time { return time.Date(2026, 11, 9, 3, 0, 0, 0, time.UTC) }
	return h.Routes(auth.Middleware(signer, tokenUser{}, log)), signer
}

// fxJSON builds a domain value from a JSON literal; a bad literal is a test bug, so it panics.
func fxJSON[T any](lit string) T {
	var v T
	if err := json.Unmarshal([]byte(lit), &v); err != nil {
		panic("fixture " + lit + ": " + err.Error())
	}
	return v
}

const (
	secretExpr   = "rank(ts_mean($close, 20))" // proprietary: never public, never to Free
	secretLLM    = "LLM_deadbeef"
	secretHolds  = "ZZTOP"
	secretMember = "mom_secret_member"
)

// fakeFactors is a store.Store + FactorStore + BacktestStore over fixed values.
type fakeFactors struct {
	*store.Memory
	err                       error
	libCalls, icCalls, ensCal atomic.Int32
	btCalls, navCalls, pbCall atomic.Int32
	lastHorizon               atomic.Int32
	lastName                  atomic.Value // string
	lastID                    atomic.Int64
	metrics                   string // portfolio_backtests.metrics JSON of the first backtest
	emptyIC                   bool   // FactorIC answers an empty series: zero asOf, Missing [ic]
}

func (f *fakeFactors) total() int32 {
	return f.libCalls.Load() + f.icCalls.Load() + f.ensCal.Load() + f.btCalls.Load() + f.navCalls.Load() + f.pbCall.Load()
}

func fxMeta() domain.Meta {
	return domain.Meta{Freshness: domain.FreshClosed, AsOf: time.Date(2026, 11, 6, 0, 0, 0, 0, time.UTC), Source: "db"}
}

func (f *fakeFactors) FactorLibrary(context.Context) ([]domain.Factor, domain.Meta, error) {
	f.libCalls.Add(1)
	if f.err != nil {
		return nil, domain.Meta{}, f.err
	}
	fs := []domain.Factor{
		fxJSON[domain.Factor](`{"name":"mom_20","expression":"` + secretExpr + `","status":"active"}`),
		fxJSON[domain.Factor](`{"name":"` + secretLLM + `","expression":"rank($volume)","status":"retired"}`),
	}
	return fs, fxMeta(), nil
}

func (f *fakeFactors) FactorIC(_ context.Context, name string, horizon int) (domain.FactorIC, domain.Meta, error) {
	f.icCalls.Add(1)
	f.lastName.Store(name)
	f.lastHorizon.Store(int32(horizon))
	if f.err != nil {
		return domain.FactorIC{}, domain.Meta{}, f.err
	}
	if name == "nope" {
		return domain.FactorIC{}, domain.Meta{}, store.ErrNotFound
	}
	if f.emptyIC {
		return domain.FactorIC{Name: name, Horizon: horizon}, domain.Meta{Freshness: domain.FreshClosed, Source: "db", Missing: []string{"ic"}}, nil
	}
	return fxJSON[domain.FactorIC](`{"name":"` + name + `","horizon":5,"d":["2026-11-05","2026-11-06"],"ic":[0.02,null]}`), fxMeta(), nil
}

func (f *fakeFactors) Ensemble(context.Context) (domain.EnsembleView, domain.Meta, error) {
	f.ensCal.Add(1)
	if f.err != nil {
		return domain.EnsembleView{}, domain.Meta{}, f.err
	}
	return fxJSON[domain.EnsembleView](`{"members":[{"factor":"` + secretMember + `","horizon":5,"weight":0.6}]}`), fxMeta(), nil
}

func (f *fakeFactors) Backtests(context.Context) ([]domain.Backtest, domain.Meta, error) {
	f.btCalls.Add(1)
	if f.err != nil {
		return nil, domain.Meta{}, f.err
	}
	metrics := f.metrics
	if metrics == "" {
		metrics = `{"portfolio":{"total_return":0.1234,"annual_return":0.05,"sharpe":0.4242,"max_drawdown":-0.2,"information_ratio":-0.3,"picks":["` + secretLLM + `"]},` +
			`"equal_weight":{"total_return":0.2,"annual_return":0.07,"sharpe":null,"max_drawdown":-0.25},` +
			`"vnindex":{"total_return":0.3,"annual_return":0.0999,"sharpe":0.8,"max_drawdown":-0.3},"blocked":{"` + secretLLM + `":3},"stuck":1}`
	}
	cfg := `{"picks":["` + secretLLM + `"],"expression":"` + secretExpr + `","folds":[{"start":"2024-01-02"}]}`
	bts := []domain.Backtest{
		fxJSON[domain.Backtest](`{"id":11,"kind":"walk_forward","useRegime":false,"windowStart":"2024-01-02","windowEnd":"2026-11-06","metrics":` + metrics + `,"config":` + cfg + `}`),
		fxJSON[domain.Backtest](`{"id":12,"kind":"holdout","useRegime":true,"windowStart":"2026-01-02","windowEnd":"2026-11-06","metrics":` + metrics + `,"config":` + cfg + `}`),
	}
	return bts, fxMeta(), nil
}

func (f *fakeFactors) BacktestNAV(_ context.Context, id int64) (domain.BacktestNav, domain.Meta, error) {
	f.navCalls.Add(1)
	f.lastID.Store(id)
	if f.err != nil {
		return domain.BacktestNav{}, domain.Meta{}, f.err
	}
	if id != 11 && id != 12 {
		return domain.BacktestNav{}, domain.Meta{}, store.ErrNotFound
	}
	return fxJSON[domain.BacktestNav](`{"backtestId":11,"d":["2026-11-05","2026-11-06"],"nav":[1,1.02],"benchNav":[1,null]}`), fxMeta(), nil
}

func (f *fakeFactors) PaperBooks(context.Context) ([]domain.PaperBook, domain.Meta, error) {
	f.pbCall.Add(1)
	if f.err != nil {
		return nil, domain.Meta{}, f.err
	}
	pb := fxJSON[domain.PaperBook](`{"backtestId":11,"useRegime":false,"d":["2026-11-05","2026-11-06"],"nav":[1,1.0731],"ewNav":[1,1.01],"benchNav":[1,0.99],` +
		`"cash":[0.1,0.1],"gross":[0.9,0.9],"nNames":[10,10],"latest":{"d":"2026-11-06","holdings":{"` + secretHolds + `":100},"targets":{"` + secretHolds + `":0.1},"orders":[{"sym":"` + secretHolds + `"}]}}`)
	return []domain.PaperBook{pb}, fxMeta(), nil
}

func newFakeFactors(t *testing.T) *fakeFactors {
	t.Helper()
	mem, err := store.NewMemory()
	if err != nil {
		t.Fatal(err)
	}
	return &fakeFactors{Memory: mem}
}

// detailRoutes are every gated read; the numbers are the fake's call counters they hit.
var detailRoutes = []string{
	"/internal/v1/factors",
	"/internal/v1/factors/mom_20/ic",
	"/internal/v1/factors/ensemble",
	"/internal/v1/backtests",
	"/internal/v1/backtests/11/nav",
	"/internal/v1/paper/book",
}

func TestFactorReadsLockedForFree(t *testing.T) {
	f := newFakeFactors(t)
	h, s := fxSetup(t, f)
	for _, caller := range []struct {
		name, user string
	}{{"free user", "u_1"}, {"anonymous", ""}} {
		for _, path := range append(detailRoutes, "/internal/v1/factors/mom_20/ic?horizon=7", "/internal/v1/backtests/abc/nav") {
			rec, body := fxReq(t, h, s, http.MethodGet, path, caller.user, entitlement.Free, "")
			if rec.Code != 200 {
				t.Errorf("%s %s: %d, want 200 locked (gating comes before params)", caller.name, path, rec.Code)
				continue
			}
			d, _ := body["data"].(map[string]any)
			if d["locked"] != true || d["upgrade"] != "pro" || len(d) != 2 {
				t.Errorf("%s %s: data = %v, want exactly {locked:true, upgrade:\"pro\"}", caller.name, path, body["data"])
			}
			for _, leak := range []string{secretExpr, secretLLM, secretMember, "expression"} {
				if strings.Contains(rec.Body.String(), leak) {
					t.Errorf("%s %s leaks %q", caller.name, path, leak)
				}
			}
		}
	}
	if n := f.total(); n != 0 {
		t.Errorf("a locked read must not touch the store (%d calls)", n)
	}
}

func TestFactorReadsOpenForPro(t *testing.T) {
	for _, tier := range []entitlement.Tier{entitlement.Pro, entitlement.Max, entitlement.Team} {
		f := newFakeFactors(t)
		h, s := fxSetup(t, f)

		rec, body := fxReq(t, h, s, http.MethodGet, "/internal/v1/factors", "u_1", tier, "")
		if rec.Code != 200 {
			t.Fatalf("%s factors: %d %s", tier, rec.Code, rec.Body)
		}
		items, _ := body["data"].([]any)
		if len(items) != 2 || !strings.Contains(rec.Body.String(), secretExpr) {
			t.Errorf("%s factors: want 2 items with the expression, got %s", tier, rec.Body)
		}
		if _, ok := body["meta"].(map[string]any)["asOf"]; !ok {
			t.Errorf("%s factors: meta.asOf missing: %v", tier, body["meta"])
		}

		rec, body = fxReq(t, h, s, http.MethodGet, "/internal/v1/factors/mom_20/ic", "u_1", tier, "")
		d, _ := body["data"].(map[string]any)
		if rec.Code != 200 || d["locked"] != nil || len(arr(d, "d")) != 2 {
			t.Errorf("%s ic: %d %s", tier, rec.Code, rec.Body)
		}
		if ic := arr(d, "ic"); len(ic) != 2 || ic[1] != nil {
			t.Errorf("%s ic: a NULL ic stays null: %v", tier, ic)
		}

		rec, _ = fxReq(t, h, s, http.MethodGet, "/internal/v1/factors/ensemble", "u_1", tier, "")
		if rec.Code != 200 || !strings.Contains(rec.Body.String(), secretMember) {
			t.Errorf("%s ensemble: %d %s", tier, rec.Code, rec.Body)
		}
	}
}

func TestFactorICParams(t *testing.T) {
	f := newFakeFactors(t)
	h, s := fxSetup(t, f)
	ic := func(p string) (*httptest.ResponseRecorder, map[string]any) {
		return fxReq(t, h, s, http.MethodGet, "/internal/v1/factors/"+p, "u_1", entitlement.Pro, "")
	}
	code := func(body map[string]any) any { e, _ := body["error"].(map[string]any); return e["code"] }

	for _, bad := range []string{"mom_20/ic?horizon=7", "mom_20/ic?horizon=abc", "mom_20/ic?horizon=0", "mom_20/ic?horizon=-5"} {
		rec, body := ic(bad)
		if rec.Code != 400 || code(body) != "bad_horizon" {
			t.Errorf("%s: %d %v, want 400 bad_horizon", bad, rec.Code, body)
		}
	}
	for _, bad := range []string{"bad%20name/ic", "a-b/ic", strings.Repeat("a", 65) + "/ic", "x%27%3B%20DROP/ic"} {
		rec, body := ic(bad)
		if rec.Code != 400 || code(body) != "bad_name" {
			t.Errorf("%s: %d %v, want 400 bad_name", bad, rec.Code, body)
		}
	}
	if n := f.icCalls.Load(); n != 0 {
		t.Errorf("bad params must not hit the store (%d calls)", n)
	}

	// horizon defaults to 5 and 5/10/20 pass through; LLM_<hex> names are valid.
	for q, want := range map[string]int32{"": 5, "?horizon=5": 5, "?horizon=10": 10, "?horizon=20": 20} {
		if rec, _ := ic("mom_20/ic" + q); rec.Code != 200 || f.lastHorizon.Load() != want {
			t.Errorf("ic%s: %d horizon %d, want 200 and %d", q, rec.Code, f.lastHorizon.Load(), want)
		}
	}
	if rec, _ := ic(secretLLM + "/ic"); rec.Code != 200 || f.lastName.Load() != secretLLM {
		t.Errorf("LLM name: %d %v", rec.Code, f.lastName.Load())
	}

	if rec, body := ic("nope/ic"); rec.Code != 404 || code(body) != "not_found" {
		t.Errorf("unknown factor: %d %v, want 404 not_found", rec.Code, body)
	}

	f.err = errors.New("db down")
	rec, body := ic("mom_20/ic")
	if rec.Code != 503 || code(body) != "unavailable" || strings.Contains(rec.Body.String(), "db down") {
		t.Errorf("store error: %d %s, want 503 unavailable without the error text", rec.Code, rec.Body)
	}
}

func TestEmptyICKeepsMissingFlagAndNoInventedAsOf(t *testing.T) {
	f := newFakeFactors(t)
	f.emptyIC = true
	h, s := fxSetup(t, f)
	rec, body := fxReq(t, h, s, http.MethodGet, "/internal/v1/factors/mom_20/ic", "u_1", entitlement.Pro, "")
	meta, _ := body["meta"].(map[string]any)
	if rec.Code != 200 || !reflect.DeepEqual(meta["missing"], []any{"ic"}) {
		t.Fatalf("%d meta=%v, want 200 with missing [ic]", rec.Code, meta)
	}
	if asOf, _ := meta["asOf"].(string); !strings.HasPrefix(asOf, "0001-") {
		t.Errorf("asOf = %q, want the zero time, not now()", asOf)
	}
}

func TestFactorRoutes501WithoutStore(t *testing.T) {
	mem, err := store.NewMemory() // has neither FactorStore nor BacktestStore
	if err != nil {
		t.Fatal(err)
	}
	h, s := fxSetup(t, mem)
	for _, path := range append(detailRoutes, "/internal/v1/performance/public") {
		for _, tier := range []entitlement.Tier{entitlement.Pro, entitlement.Free} {
			if tier == entitlement.Free && path == "/internal/v1/performance/public" {
				continue
			}
			want := http.StatusNotImplemented
			if rec, _ := fxReq(t, h, s, http.MethodGet, path, "u_1", tier, ""); tier == entitlement.Pro && rec.Code != want {
				t.Errorf("pro %s: %d, want 501", path, rec.Code)
			}
		}
	}
}

func TestBacktestReadsGating(t *testing.T) {
	f := newFakeFactors(t)
	h, s := fxSetup(t, f)

	rec, body := fxReq(t, h, s, http.MethodGet, "/internal/v1/backtests", "u_1", entitlement.Pro, "")
	list, _ := body["data"].([]any)
	if rec.Code != 200 || len(list) != 2 {
		t.Fatalf("pro backtests: %d %s", rec.Code, rec.Body)
	}
	rec, body = fxReq(t, h, s, http.MethodGet, "/internal/v1/backtests/11/nav", "u_1", entitlement.Max, "")
	d, _ := body["data"].(map[string]any)
	if rec.Code != 200 || len(arr(d, "nav")) != 2 || arr(d, "benchNav")[1] != nil {
		t.Errorf("max nav: %d %s", rec.Code, rec.Body)
	}
	rec, body = fxReq(t, h, s, http.MethodGet, "/internal/v1/paper/book", "u_1", entitlement.Pro, "")
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), "1.0731") {
		t.Errorf("pro paper book: %d %s", rec.Code, rec.Body)
	}
	if f.lastID.Load() != 11 {
		t.Errorf("nav id passed to the store = %d, want 11", f.lastID.Load())
	}
}

func TestBacktestNavErrors(t *testing.T) {
	f := newFakeFactors(t)
	h, s := fxSetup(t, f)
	for _, id := range []string{"abc", "0", "-3", "1.5", "99999999999999999999"} {
		rec, body := fxReq(t, h, s, http.MethodGet, "/internal/v1/backtests/"+id+"/nav", "u_1", entitlement.Pro, "")
		if e, _ := body["error"].(map[string]any); rec.Code != 400 || e["code"] != "bad_id" {
			t.Errorf("id %q: %d %s, want 400 bad_id", id, rec.Code, rec.Body)
		}
	}
	if n := f.navCalls.Load(); n != 0 {
		t.Errorf("a bad id must not hit the store (%d calls)", n)
	}
	// 3 is a superseded / method-1 id: not in the frozen set.
	rec, body := fxReq(t, h, s, http.MethodGet, "/internal/v1/backtests/3/nav", "u_1", entitlement.Pro, "")
	if e, _ := body["error"].(map[string]any); rec.Code != 404 || e["code"] != "not_found" {
		t.Errorf("non-frozen id: %d %s, want 404 not_found", rec.Code, rec.Body)
	}
}

// collect walks decoded JSON and gathers every value stored under key, and every number.
func collect(v any, key string, vals *[]any, nums *[]float64, keys map[string]bool) {
	switch x := v.(type) {
	case map[string]any:
		for k, c := range x {
			keys[k] = true
			if k == key {
				*vals = append(*vals, c)
			}
			collect(c, key, vals, nums, keys)
		}
	case []any:
		for _, c := range x {
			collect(c, key, vals, nums, keys)
		}
	case float64:
		*nums = append(*nums, x)
	}
}

func TestPublicPerformanceHasNoProprietaryContent(t *testing.T) {
	f := newFakeFactors(t)
	h, s := fxSetup(t, f)
	const path = "/internal/v1/performance/public"

	callers := []struct {
		name, user string
		tier       entitlement.Tier
	}{{"anonymous", "", entitlement.Free}, {"free", "u_1", entitlement.Free}, {"pro", "u_1", entitlement.Pro}, {"max", "u_1", entitlement.Max}}
	for _, c := range callers {
		rec, body := fxReq(t, h, s, http.MethodGet, path, c.user, c.tier, "")
		if rec.Code != 200 {
			t.Fatalf("%s: %d %s", c.name, rec.Code, rec.Body)
		}
		if d, _ := body["data"].(map[string]any); d["locked"] != nil {
			t.Errorf("%s: public performance is never locked: %v", c.name, d)
		}
		for _, leak := range []string{secretExpr, secretLLM, secretHolds, secretMember, "expression", "ts_mean"} {
			if strings.Contains(rec.Body.String(), leak) {
				t.Errorf("%s leaks %q: %s", c.name, leak, rec.Body)
			}
		}
		var sharpes []any
		var nums []float64
		keys := map[string]bool{}
		collect(body["data"], "sharpe", &sharpes, &nums, keys)
		for _, k := range []string{"config", "holdings", "targets", "orders", "picks", "members", "blocked", "stuck", "folds"} {
			if keys[k] {
				t.Errorf("%s: key %q must not be public", c.name, k)
			}
		}
		has := func(want float64) bool {
			for _, n := range nums {
				if n == want {
					return true
				}
			}
			return false
		}
		for _, want := range []float64{0.1234, 0.4242, 0.0999, 1.0731} {
			if !has(want) {
				t.Errorf("%s: headline number %v missing from %s", c.name, want, rec.Body)
			}
		}
		sawNil := false
		for _, v := range sharpes {
			sawNil = sawNil || v == nil
		}
		if !sawNil {
			t.Errorf("%s: a NULL sharpe must stay null, got sharpes %v", c.name, sharpes)
		}
	}
	// One load serves every tier (5 min cache).
	if f.btCalls.Load() != 1 || f.pbCall.Load() != 1 {
		t.Errorf("loads: backtests %d, paper %d, want 1 each", f.btCalls.Load(), f.pbCall.Load())
	}
}

func TestPublicPerformanceErrors(t *testing.T) {
	// A metrics blob that is not an object is a 503, never a partial body.
	f := newFakeFactors(t)
	f.metrics = `"garbage"`
	h, s := fxSetup(t, f)
	rec, body := fxReq(t, h, s, http.MethodGet, "/internal/v1/performance/public", "", entitlement.Free, "")
	if e, _ := body["error"].(map[string]any); rec.Code != 503 || e["code"] != "unavailable" {
		t.Errorf("undecodable metrics: %d %s, want 503", rec.Code, rec.Body)
	}

	f2 := newFakeFactors(t)
	f2.err = errors.New("db down")
	h2, s2 := fxSetup(t, f2)
	rec, _ = fxReq(t, h2, s2, http.MethodGet, "/internal/v1/performance/public", "", entitlement.Free, "")
	if rec.Code != 503 || rec.Header().Get("Retry-After") == "" || strings.Contains(rec.Body.String(), "db down") {
		t.Errorf("store error: %d retry-after %q %s", rec.Code, rec.Header().Get("Retry-After"), rec.Body)
	}
}
