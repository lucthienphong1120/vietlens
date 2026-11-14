package bff

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/horsemoon/gateway/internal/auth"
	"github.com/horsemoon/gateway/internal/domain"
	"github.com/horsemoon/gateway/internal/entitlement"
	"github.com/horsemoon/gateway/internal/store"
)

func TestRealtimeRoutesUnavailableWithoutHub(t *testing.T) {
	h, s := setup(t)
	if rec, _ := get(t, h, s, entitlement.Pro, "/internal/v1/board?basket=vn30"); rec.Code != http.StatusServiceUnavailable {
		t.Errorf("board without realtime: %d", rec.Code)
	}
	if rec, _ := get(t, h, s, "", "/ws"); rec.Code != http.StatusServiceUnavailable {
		t.Errorf("ws without realtime: %d", rec.Code)
	}
}

func TestRealtimeRoutesMounted(t *testing.T) {
	signer, _ := auth.NewSigner([]byte("test-secret-test-secret-test-secret"))
	mem, _ := store.NewMemory()
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	var boardHit, wsHit bool
	board := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if _, ok := auth.FromContext(r.Context()); ok {
			boardHit = true
		}
		w.WriteHeader(204)
	})
	ws := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { wsHit = true; w.WriteHeader(204) })
	h := New(mem, log).WithRealtime(ws, board).Routes(auth.Middleware(signer, anyUser{}, log))

	if rec, _ := get(t, h, signer, "", "/internal/v1/board?basket=vn30"); rec.Code != http.StatusUnauthorized {
		t.Errorf("board must sit behind internal auth: %d", rec.Code)
	}
	if rec, _ := get(t, h, signer, entitlement.Pro, "/internal/v1/board?basket=vn30"); rec.Code != 204 || !boardHit {
		t.Errorf("board: %d hit=%v", rec.Code, boardHit)
	}
	// The hub authenticates in-band (first message), so /ws needs no internal header.
	if rec, _ := get(t, h, signer, "", "/ws"); rec.Code != 204 || !wsHit {
		t.Errorf("ws: %d hit=%v", rec.Code, wsHit)
	}
}

type barsSpy struct {
	*store.Memory
	from time.Time
	tf   string
}

func (b *barsSpy) Bars(_ context.Context, symbol, tf string, from time.Time) (domain.BarsColumnar, domain.Meta, error) {
	b.from, b.tf = from, tf
	return domain.BarsColumnar{Symbol: symbol, TF: tf}, domain.Meta{Freshness: domain.FreshClosed}, nil
}

// 1m bars come from mkt.ohlcv_1m (90-day retention); a chart needs the last few sessions, not 10 years.
func TestIntradayBarsWindow(t *testing.T) {
	signer, _ := auth.NewSigner([]byte("test-secret-test-secret-test-secret"))
	mem, _ := store.NewMemory()
	spy := &barsSpy{Memory: mem}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	bh := New(spy, log)
	now := time.Date(2026, 11, 9, 3, 0, 0, 0, time.UTC)
	bh.now = func() time.Time { return now }
	h := bh.Routes(auth.Middleware(signer, anyUser{}, log))

	req := httptest.NewRequest(http.MethodGet, "/internal/v1/stock/HPG/bars?tf=1m", nil)
	tok, _ := signer.Sign(auth.Principal{User: "u_1", Tier: entitlement.Max}, time.Minute)
	req.Header.Set(auth.HeaderToken, tok)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != 200 || spy.tf != "1m" {
		t.Fatalf("got %d tf=%q", rec.Code, spy.tf)
	}
	if want := now.AddDate(0, 0, -IntradayDays); spy.from.Before(want.Add(-24*time.Hour)) || spy.from.After(now) {
		t.Errorf("1m from = %v, want about %v", spy.from, want)
	}
}
