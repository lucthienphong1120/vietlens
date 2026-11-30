package realtime

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"
)

// fakeStream plays the DNSE side of the protocol and records what the client sent.
type fakeStream struct {
	mu       sync.Mutex
	sessions [][]map[string]any // per connection, client messages in order
	// closeAfterSub closes the first connection with this code after the subscribe.
	closeAfterSub websocket.StatusCode
	authOK        bool
	rateLimit     int
	errorCap      int
	dataAfterSub  []string
}

func (f *fakeStream) handler(t *testing.T) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, err := websocket.Accept(w, r, nil)
		if err != nil {
			return
		}
		defer c.CloseNow()
		ctx := r.Context()
		f.mu.Lock()
		f.sessions = append(f.sessions, nil)
		idx := len(f.sessions) - 1
		f.mu.Unlock()
		rec := func(m map[string]any) {
			f.mu.Lock()
			f.sessions[idx] = append(f.sessions[idx], m)
			f.mu.Unlock()
		}
		send := func(s string) { _ = c.Write(ctx, websocket.MessageText, []byte(s)) }
		read := func() map[string]any {
			_, b, err := c.Read(ctx)
			if err != nil {
				return nil
			}
			var m map[string]any
			_ = json.Unmarshal(b, &m)
			rec(m)
			return m
		}
		send(`{"action":"welcome","session_id":"conn_1","timestamp":1}`)
		auth := read()
		if auth == nil || auth["action"] != "auth" {
			return
		}
		if !f.authOK {
			send(`{"action":"error","code":"AUTH_FAILED","message":"authentication failed: invalid signature"}`)
			c.Close(websocket.StatusPolicyViolation, "auth")
			return
		}
		limit := f.rateLimit
		if limit <= 0 {
			limit = 200
		}
		send(fmt.Sprintf(`{"action":"auth_success","rate_limit":{"messages_per_second":100,"subscriptions_max":%d}}`, limit))
		send(`{"action":"ping","timestamp":777}`)
		for {
			m := read()
			if m == nil {
				return
			}
			if m["action"] == "subscribe" {
				if f.errorCap > 0 && idx == 0 {
					send(fmt.Sprintf(`{"action":"error","code":"MAX_CHANNELS_EXCEEDED","message":"MAX_CHANNELS_EXCEEDED: max %d channels"}`, f.errorCap))
					continue
				}
				send(`{"action":"subscribed","channel":"tick.G1.msgpack","status":"active"}`)
				for _, d := range f.dataAfterSub {
					send(d)
				}
				if idx == 0 && f.closeAfterSub != 0 {
					c.Close(f.closeAfterSub, "Connection expired after 8 hours")
					return
				}
			}
		}
	})
}

func (f *fakeStream) snapshot() [][]map[string]any {
	f.mu.Lock()
	defer f.mu.Unlock()
	out := make([][]map[string]any, len(f.sessions))
	for i, s := range f.sessions {
		out[i] = append([]map[string]any(nil), s...)
	}
	return out
}

func waitFor(t *testing.T, d time.Duration, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(d)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("condition not met in time")
}

func startPool(t *testing.T, f *fakeStream, emit func(any)) (*Pool, context.CancelFunc) {
	t.Helper()
	srv := httptest.NewServer(f.handler(t))
	t.Cleanup(srv.Close)
	p := NewPool(PoolConfig{
		URL:      "ws" + strings.TrimPrefix(srv.URL, "http"),
		Key:      "key",
		Secret:   "secret",
		PerConn:  200,
		MaxConns: 2,
		Ping:     time.Hour,
		Backoff:  func(int, websocket.StatusCode) time.Duration { return 10 * time.Millisecond },
	}, emit, slog.New(slog.NewTextHandler(io.Discard, nil)))
	ctx, cancel := context.WithCancel(context.Background())
	p.SetPlan([]string{"HPG"})
	go func() { _ = p.Run(ctx) }()
	t.Cleanup(cancel)
	return p, cancel
}

func TestPoolAuthSubscribePong(t *testing.T) {
	f := &fakeStream{authOK: true, dataAfterSub: []string{
		`{"T":"t","symbol":"HPG","matchPrice":21.2,"matchQtty":40,"totalVolumeTraded":2210520,"grossTradeAmount":468.685315,"highestPrice":21.4,"lowestPrice":21.05,"openPrice":21.15,"time":{"Seconds":1793951103,"Nanos":0}}`,
	}}
	var mu sync.Mutex
	var trades []Trade
	p, _ := startPool(t, f, func(ev any) {
		if tr, ok := ev.(Trade); ok {
			mu.Lock()
			trades = append(trades, tr)
			mu.Unlock()
		}
	})
	waitFor(t, 3*time.Second, func() bool {
		s := f.snapshot()
		return len(s) > 0 && len(s[0]) >= 3
	})
	s := f.snapshot()[0]
	if s[0]["action"] != "auth" {
		t.Fatalf("first client message %v, want auth", s[0])
	}
	var sub, pong map[string]any
	for _, m := range s[1:] {
		switch m["action"] {
		case "subscribe":
			sub = m
		case "pong":
			pong = m
		}
	}
	if sub == nil {
		t.Fatalf("no subscribe in %v", s)
	}
	names := map[string]bool{}
	for _, c := range sub["channels"].([]any) {
		names[c.(map[string]any)["name"].(string)] = true
	}
	for _, want := range []string{"tick.G1.json", "top_price.G1.json", "foreign.G1.json", "ohlc.1.json", "market_index.VNINDEX.json", "market_index.HNX.json"} {
		if !names[want] {
			t.Errorf("subscribe lacks %s: %v", want, names)
		}
	}
	if pong == nil || pong["timestamp"] != float64(777) {
		t.Errorf("pong %v (must echo the ping timestamp)", pong)
	}
	waitFor(t, 3*time.Second, func() bool { mu.Lock(); defer mu.Unlock(); return len(trades) == 1 })
	if p.Authed() != 1 {
		t.Errorf("authed connections %d", p.Authed())
	}
}

func TestPoolUsesNegotiatedSubscriptionLimit(t *testing.T) {
	f := &fakeStream{authOK: true, rateLimit: 100}
	p, _ := startPool(t, f, func(any) {})
	waitFor(t, 3*time.Second, func() bool { return p.Authed() == 1 && p.Capacity() == 48 })
}

func TestPoolLowersSubscriptionLimitFromServerError(t *testing.T) {
	f := &fakeStream{authOK: true, rateLimit: 200, errorCap: 100}
	p, _ := startPool(t, f, func(any) {})
	waitFor(t, 3*time.Second, func() bool {
		sessions := f.snapshot()
		if p.Capacity() != 48 || len(sessions) < 2 {
			return false
		}
		for _, msg := range sessions[1] {
			if msg["action"] == "subscribe" {
				return true
			}
		}
		return false
	})
}

func TestPoolReconnectsAndResubscribesAfter1008(t *testing.T) {
	f := &fakeStream{authOK: true, closeAfterSub: websocket.StatusPolicyViolation}
	startPool(t, f, func(any) {})
	waitFor(t, 3*time.Second, func() bool {
		s := f.snapshot()
		if len(s) < 2 {
			return false
		}
		for _, m := range s[1] {
			if m["action"] == "subscribe" {
				return true
			}
		}
		return false
	})
	s := f.snapshot()
	if s[0][0]["nonce"] == s[1][0]["nonce"] {
		t.Error("reconnect reused the auth nonce")
	}
}

func TestPoolNoSubscribeWithoutAuth(t *testing.T) {
	f := &fakeStream{authOK: false}
	p, _ := startPool(t, f, func(any) {})
	waitFor(t, 3*time.Second, func() bool { return len(f.snapshot()) >= 2 }) // keeps retrying with backoff
	for _, sess := range f.snapshot() {
		for _, m := range sess {
			if m["action"] == "subscribe" {
				t.Fatal("subscribed before auth_success")
			}
		}
	}
	if p.Authed() != 0 {
		t.Error("authed after AUTH_FAILED")
	}
}

func TestBackoff(t *testing.T) {
	if d := DefaultBackoff(0, websocket.StatusNormalClosure); d != time.Second {
		t.Errorf("first retry %v", d)
	}
	if d := DefaultBackoff(10, websocket.StatusAbnormalClosure); d != time.Minute {
		t.Errorf("capped retry %v", d)
	}
	if d := DefaultBackoff(0, websocket.StatusTryAgainLater); d < 15*time.Second {
		t.Errorf("1013 must back off longer: %v", d)
	}
	if d := DefaultBackoff(3, websocket.StatusPolicyViolation); d != 0 {
		t.Errorf("1008 (8h expiry) reconnects immediately: %v", d)
	}
}
