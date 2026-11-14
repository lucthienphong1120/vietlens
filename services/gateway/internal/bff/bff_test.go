package bff

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/horsemoon/gateway/internal/domain"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/horsemoon/gateway/internal/auth"
	"github.com/horsemoon/gateway/internal/entitlement"
	"github.com/horsemoon/gateway/internal/store"
)

func setup(t *testing.T) (http.Handler, *auth.Signer) {
	t.Helper()
	signer, err := auth.NewSigner([]byte("test-secret-test-secret-test-secret"))
	if err != nil {
		t.Fatal(err)
	}
	mem, err := store.NewMemory()
	if err != nil {
		t.Fatal(err)
	}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	return New(mem, log).Routes(auth.Middleware(signer, anyUser{}, log)), signer
}

// anyUser accepts every user token as u_1, the user these tests sign for.
type anyUser struct{}

func (anyUser) VerifyUser(string) (string, error) { return "u_1", nil }

func get(t *testing.T, h http.Handler, s *auth.Signer, tier entitlement.Tier, path string) (*httptest.ResponseRecorder, map[string]any) {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, path, nil)
	if tier != "" {
		tok, err := s.Sign(auth.Principal{User: "u_1", Tier: tier}, time.Minute)
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set(auth.HeaderToken, tok)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	var body map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &body)
	return rec, body
}

func TestHealthzIsPublic(t *testing.T) {
	h, s := setup(t)
	if rec, _ := get(t, h, s, "", "/healthz"); rec.Code != 200 {
		t.Fatalf("healthz: %d", rec.Code)
	}
}

func TestInternalRequiresToken(t *testing.T) {
	h, s := setup(t)
	if rec, _ := get(t, h, s, "", "/internal/v1/overview"); rec.Code != http.StatusUnauthorized {
		t.Fatalf("got %d", rec.Code)
	}
}

func TestStockShapedByTier(t *testing.T) {
	h, s := setup(t)

	_, free := get(t, h, s, entitlement.Free, "/internal/v1/stock/ssi")
	data := free["data"].(map[string]any)
	if data["symbol"] != "SSI" || data["verdict"] != "Mua sớm" {
		t.Fatalf("free data: %v", data["symbol"])
	}
	plan, ok := data["plan"].(map[string]any)
	if !ok || plan["locked"] != true || plan["upgrade"] != "pro" {
		t.Errorf("free plan must be locked: %v", data["plan"])
	}
	a0 := data["analysts"].([]any)[0].(map[string]any)
	if a0["locked"] != true || a0["points"] != nil || a0["summary"] == "" {
		t.Errorf("free analyst: %v", a0)
	}

	_, pro := get(t, h, s, entitlement.Pro, "/internal/v1/stock/SSI")
	data = pro["data"].(map[string]any)
	if _, ok := data["plan"].([]any); !ok {
		t.Errorf("pro plan must be the real list: %v", data["plan"])
	}
	a0 = data["analysts"].([]any)[0].(map[string]any)
	if a0["locked"] != nil || len(a0["points"].([]any)) == 0 {
		t.Errorf("pro analyst: %v", a0)
	}
}

func TestStockErrors(t *testing.T) {
	h, s := setup(t)
	if rec, _ := get(t, h, s, entitlement.Pro, "/internal/v1/stock/ZZZZ"); rec.Code != 404 {
		t.Errorf("unknown symbol: %d", rec.Code)
	}
	if rec, _ := get(t, h, s, entitlement.Pro, "/internal/v1/stock/a-b"); rec.Code != 400 {
		t.Errorf("bad symbol: %d", rec.Code)
	}
	if rec, _ := get(t, h, s, entitlement.Pro, "/internal/v1/desk"); rec.Code != 501 {
		t.Errorf("reserved route: %d", rec.Code)
	}
}

// stubStore serves Memory for overview/stock and a fixed HPG series for bars,
// recording what the handler asked for.
type stubStore struct {
	*store.Memory
	mu      sync.Mutex
	calls   []barsCall
	barsErr error
}

type barsCall struct {
	symbol, tf string
	from       time.Time
}

func (s *stubStore) Bars(_ context.Context, symbol, tf string, from time.Time) (domain.BarsColumnar, domain.Meta, error) {
	s.mu.Lock()
	s.calls = append(s.calls, barsCall{symbol, tf, from})
	s.mu.Unlock()
	if s.barsErr != nil {
		return domain.BarsColumnar{}, domain.Meta{}, s.barsErr
	}
	if symbol != "HPG" {
		return domain.BarsColumnar{}, domain.Meta{}, store.ErrNotFound
	}
	return domain.BarsColumnar{
		Symbol: symbol, TF: tf,
		T: []string{"2026-11-05", "2026-11-06"},
		O: []int64{20750, 20900}, H: []int64{20900, 21300}, L: []int64{20600, 20850},
		C: []int64{20850, 21200}, V: []int64{21003400, 28412300},
	}, domain.Meta{Freshness: domain.FreshClosed, AsOf: time.Date(2026, 11, 6, 0, 0, 0, 0, time.UTC), Source: "db"}, nil
}

func (s *stubStore) last(t *testing.T) barsCall {
	t.Helper()
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.calls) == 0 {
		t.Fatal("store.Bars was not called")
	}
	return s.calls[len(s.calls)-1]
}

var fixedNow = time.Date(2026, 11, 8, 3, 0, 0, 0, time.UTC)

func setupBars(t *testing.T) (http.Handler, *auth.Signer, *stubStore) {
	t.Helper()
	signer, err := auth.NewSigner([]byte("test-secret-test-secret-test-secret"))
	if err != nil {
		t.Fatal(err)
	}
	mem, err := store.NewMemory()
	if err != nil {
		t.Fatal(err)
	}
	st := &stubStore{Memory: mem}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	h := New(st, log)
	h.now = func() time.Time { return fixedNow }
	return h.Routes(auth.Middleware(signer, anyUser{}, log)), signer, st
}

func day(t time.Time) string { return t.UTC().Format("2006-01-02") }

func TestBarsColumnarEnvelope(t *testing.T) {
	h, s, st := setupBars(t)
	rec, body := get(t, h, s, entitlement.Pro, "/internal/v1/stock/hpg/bars")
	if rec.Code != 200 {
		t.Fatalf("got %d %s", rec.Code, rec.Body)
	}
	data := body["data"].(map[string]any)
	if data["symbol"] != "HPG" || data["tf"] != "1D" {
		t.Errorf("tf must default to 1D: %v %v", data["symbol"], data["tf"])
	}
	for _, k := range []string{"t", "o", "h", "l", "c", "v"} {
		if arr, ok := data[k].([]any); !ok || len(arr) != 2 {
			t.Errorf("%s must be a 2-element array: %v", k, data[k])
		}
	}
	if c := data["c"].([]any); c[1] != float64(21200) {
		t.Errorf("c: %v", c)
	}
	meta := body["meta"].(map[string]any)
	if meta["source"] != "db" || meta["freshness"] != "closed" {
		t.Errorf("meta: %v", meta)
	}
	if _, ok := meta["missing"].([]any); !ok {
		t.Errorf("missing must be an array: %v", meta["missing"])
	}
	if c := st.last(t); c.symbol != "HPG" || c.tf != "1D" {
		t.Errorf("store call: %+v", c)
	}
}

func TestBarsFreeCappedToOneYear(t *testing.T) {
	h, s, st := setupBars(t)
	path := "/internal/v1/stock/HPG/bars?tf=1D&from=2000-01-01"

	if rec, _ := get(t, h, s, entitlement.Free, path); rec.Code != 200 {
		t.Fatalf("free: %d", rec.Code)
	}
	if got := day(st.last(t).from); got != "2025-11-08" {
		t.Errorf("free cutoff = %s, want 2025-11-08", got)
	}

	// Same symbol, same TTL window, different tier: must not reuse Free's entry.
	if rec, _ := get(t, h, s, entitlement.Pro, path); rec.Code != 200 {
		t.Fatalf("pro: %d", rec.Code)
	}
	if got := day(st.last(t).from); got != "2016-11-08" {
		t.Errorf("pro cutoff = %s, want 2016-11-08", got)
	}

	// A `from` inside the allowed window is honoured, not widened.
	get(t, h, s, entitlement.Free, "/internal/v1/stock/HPG/bars?from=2026-03-01")
	if got := day(st.last(t).from); got != "2026-03-01" {
		t.Errorf("inner from = %s, want 2026-03-01", got)
	}

	// No `from` at all: the cutoff is the lower bound.
	get(t, h, s, entitlement.Max, "/internal/v1/stock/HPG/bars?tf=1D")
	if got := day(st.last(t).from); got != "2016-11-08" {
		t.Errorf("default from = %s, want 2016-11-08", got)
	}
}

func TestBarsIntradayLockedBelowMax(t *testing.T) {
	h, s, st := setupBars(t)
	for _, tier := range []entitlement.Tier{entitlement.Free, entitlement.Pro} {
		rec, body := get(t, h, s, tier, "/internal/v1/stock/HPG/bars?tf=1m")
		if rec.Code != 200 {
			t.Fatalf("%s: %d", tier, rec.Code)
		}
		data := body["data"].(map[string]any)
		if data["locked"] != true || data["upgrade"] != "max" {
			t.Errorf("%s: 1m must be locked/max: %v", tier, data)
		}
		if _, leaked := data["c"]; leaked {
			t.Errorf("%s: locked response leaks bars: %v", tier, data)
		}
	}
	if len(st.calls) != 0 {
		t.Errorf("locked 1m must not hit the store, got %d calls", len(st.calls))
	}

	rec, body := get(t, h, s, entitlement.Max, "/internal/v1/stock/HPG/bars?tf=1m")
	data, _ := body["data"].(map[string]any)
	if rec.Code != 200 || data["tf"] != "1m" || data["locked"] != nil {
		t.Errorf("max 1m: %d %v", rec.Code, body)
	}
}

func TestBarsHourlyOpenToAllTiers(t *testing.T) {
	for _, tier := range []entitlement.Tier{entitlement.Free, entitlement.Pro, entitlement.Max} {
		h, s, st := setupBars(t)
		rec, body := get(t, h, s, tier, "/internal/v1/stock/HPG/bars?tf=1H")
		if rec.Code != 200 {
			t.Fatalf("%s: %d %s", tier, rec.Code, rec.Body)
		}
		data, _ := body["data"].(map[string]any)
		if data["locked"] != nil || data["upgrade"] != nil {
			t.Errorf("%s: 1H must not be locked: %v", tier, data)
		}
		if data["tf"] != "1H" {
			t.Errorf("%s: tf = %v, want 1H", tier, data["tf"])
		}
		if arr, ok := data["c"].([]any); !ok || len(arr) == 0 {
			t.Errorf("%s: 1H must return bars: %v", tier, data)
		}
		call := st.last(t)
		if call.tf != "1H" {
			t.Errorf("%s: store tf = %q, want 1H", tier, call.tf)
		}
		want := fixedNow.AddDate(0, 0, -HourlyDays)
		if d := call.from.Sub(want); d < -24*time.Hour || d > 24*time.Hour {
			t.Errorf("%s: from = %s, want about %s (now - %d days)", tier, call.from, want, HourlyDays)
		}
	}
	if HourlyDays != 730 {
		t.Errorf("HourlyDays = %d, want 730", HourlyDays)
	}
}

func TestBarsErrors(t *testing.T) {
	h, s, st := setupBars(t)
	cases := []struct {
		name string
		path string
		want int
		code string
	}{
		{"bad symbol", "/internal/v1/stock/a-b/bars", 400, "bad_symbol"},
		{"bad tf", "/internal/v1/stock/HPG/bars?tf=5m", 400, "bad_tf"},
		{"bad from", "/internal/v1/stock/HPG/bars?from=yesterday", 400, "bad_from"},
		{"impossible date", "/internal/v1/stock/HPG/bars?from=2026-13-40", 400, "bad_from"},
		{"unknown symbol", "/internal/v1/stock/ZZZZ/bars", 404, "not_found"},
	}
	for _, c := range cases {
		rec, body := get(t, h, s, entitlement.Pro, c.path)
		if rec.Code != c.want {
			t.Errorf("%s: got %d, want %d", c.name, rec.Code, c.want)
			continue
		}
		if code := body["error"].(map[string]any)["code"]; code != c.code {
			t.Errorf("%s: code %v, want %s", c.name, code, c.code)
		}
	}

	if rec, _ := get(t, h, s, "", "/internal/v1/stock/HPG/bars"); rec.Code != http.StatusUnauthorized {
		t.Errorf("no token: %d", rec.Code)
	}

	st.barsErr = errors.New("db down")
	rec, body := get(t, h, s, entitlement.Pro, "/internal/v1/stock/FPT/bars")
	if rec.Code != http.StatusServiceUnavailable || rec.Header().Get("Retry-After") == "" {
		t.Errorf("store failure: %d %v", rec.Code, body)
	}
	if msg, _ := body["error"].(map[string]any)["message"].(string); strings.Contains(msg, "db down") {
		t.Errorf("internal error text leaked: %q", msg)
	}
}
