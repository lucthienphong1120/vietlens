package realtime

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/horsemoon/gateway/internal/auth"
	"github.com/horsemoon/gateway/internal/entitlement"
)

// memBroker is an in-process Broker for hub tests.
type memBroker struct {
	ch     chan BrokerMsg
	mu     sync.Mutex
	demand []string
	status FeedStatus
	used   map[string]bool
}

func newMemBroker() *memBroker {
	return &memBroker{
		ch:     make(chan BrokerMsg, 64),
		status: FeedStatus{State: "ws", Session: SessionMorning, TS: time.Now()},
		used:   map[string]bool{},
	}
}
func (b *memBroker) Subscribe(context.Context) (<-chan BrokerMsg, error) { return b.ch, nil }
func (b *memBroker) ReportDemand(_ context.Context, s []string, _ time.Time) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.demand = append(b.demand, s...)
	return nil
}
func (b *memBroker) Status(context.Context) (FeedStatus, error) { return b.status, nil }
func (b *memBroker) ConsumeToken(_ context.Context, jti string, _ time.Duration) (bool, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.used[jti] {
		return false, nil
	}
	b.used[jti] = true
	return true, nil
}
func (b *memBroker) demanded() []string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return slices.Clone(b.demand)
}

const testSecret = "test-secret-test-secret-test-secret"

func startHub(t *testing.T) (*memBroker, *auth.Signer, string) {
	t.Helper()
	signer, err := auth.NewSigner([]byte(testSecret))
	if err != nil {
		t.Fatal(err)
	}
	b := newMemBroker()
	h := NewHub(signer, b, slog.New(slog.NewTextHandler(io.Discard, nil)))
	listed := map[string]bool{"HPG": true, "JUNK1": true}
	for i := 0; i < maxSubsPerClient+5; i++ {
		listed[fmt.Sprintf("S%04d", i)] = true
	}
	h.SetListedSymbols(listed)
	h.Flush = 20 * time.Millisecond
	h.DemandEvery = 30 * time.Millisecond
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	go func() { _ = h.Run(ctx) }()
	srv := httptest.NewServer(h)
	t.Cleanup(srv.Close)
	return b, signer, "ws" + strings.TrimPrefix(srv.URL, "http")
}

type client struct {
	t *testing.T
	c *websocket.Conn
}

func dial(t *testing.T, url string) *client {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	c, _, err := websocket.Dial(ctx, url, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { c.CloseNow() })
	return &client{t, c}
}

func (c *client) send(v any) {
	b, _ := json.Marshal(v)
	if err := c.c.Write(context.Background(), websocket.MessageText, b); err != nil {
		c.t.Fatal(err)
	}
}

// next returns the next message of type typ ("" = any) within d, or nil.
func (c *client) next(typ string, d time.Duration) map[string]any {
	ctx, cancel := context.WithTimeout(context.Background(), d)
	defer cancel()
	for {
		_, b, err := c.c.Read(ctx)
		if err != nil {
			return nil
		}
		var m map[string]any
		_ = json.Unmarshal(b, &m)
		if typ == "" || m["type"] == typ {
			return m
		}
	}
}

func token(t *testing.T, s *auth.Signer, tier entitlement.Tier, aud string) string {
	tok, err := s.SignFor(auth.Principal{Tier: tier}, aud, time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	return tok
}

var hpgQuote = []byte(`{"s":"HPG","t":"2026-11-09T02:00:00Z","ref":21200,"ceil":22650,"floor":19750,"p":21300,"o":21200,"h":21350,"l":21150,"v":1000,"val":21300000,"lv":100,"ch":100,"pct":0.47,"bid":[[21250,1000]],"ask":[[21300,500]],"fb":10,"fs":20}`)

func TestHubRejectsGatewayAudience(t *testing.T) {
	_, s, url := startHub(t)
	c := dial(t, url)
	gw, _ := s.Sign(auth.Principal{User: "u_1", Tier: entitlement.Max}, time.Minute)
	c.send(map[string]any{"op": "auth", "token": gw})
	if m := c.next("error", 2*time.Second); m == nil || m["code"] != "unauthorized" {
		t.Fatalf("got %v, want error unauthorized", m)
	}
}

func TestHubRejectsReplayedToken(t *testing.T) {
	_, s, url := startHub(t)
	tok := token(t, s, entitlement.Pro, auth.AudienceWS)
	first := dial(t, url)
	first.send(map[string]any{"op": "auth", "token": tok})
	if hello := first.next("hello", 2*time.Second); hello == nil {
		t.Fatal("first connection was not authenticated")
	}
	first.c.Close(websocket.StatusNormalClosure, "")

	second := dial(t, url)
	second.send(map[string]any{"op": "auth", "token": tok})
	if m := second.next("error", 2*time.Second); m == nil || m["code"] != "unauthorized" {
		t.Fatalf("replayed token got %v, want error unauthorized", m)
	}
}

func TestHubRequiresAuthFirst(t *testing.T) {
	_, _, url := startHub(t)
	c := dial(t, url)
	c.send(map[string]any{"op": "sub", "symbols": []string{"HPG"}})
	if m := c.next("error", 2*time.Second); m == nil || m["code"] != "unauthorized" {
		t.Fatalf("got %v", m)
	}
}

func TestHubTiers(t *testing.T) {
	b, s, url := startHub(t)
	conns := map[entitlement.Tier]*client{}
	for _, tier := range []entitlement.Tier{entitlement.Free, entitlement.Pro, entitlement.Max} {
		c := dial(t, url)
		c.send(map[string]any{"op": "auth", "token": token(t, s, tier, auth.AudienceWS)})
		hello := c.next("hello", 2*time.Second)
		if hello == nil || hello["tier"] != string(tier) || hello["live"] != (tier != entitlement.Free) || hello["depth"] != (tier == entitlement.Max) {
			t.Fatalf("%s hello %v", tier, hello)
		}
		st := c.next("status", 2*time.Second)
		want := "realtime"
		if tier == entitlement.Free {
			want = "delayed15"
		}
		if st == nil || st["freshness"] != want || st["session"] != string(SessionMorning) {
			t.Errorf("%s status %v", tier, st)
		}
		c.send(map[string]any{"op": "sub", "symbols": []string{"HPG", "bad symbol!"}, "indices": true})
		conns[tier] = c
	}
	waitFor(t, 2*time.Second, func() bool { return slices.Contains(b.demanded(), "HPG") })
	if slices.Contains(b.demanded(), "bad symbol!") {
		t.Error("invalid symbol reported as demand")
	}
	time.Sleep(50 * time.Millisecond) // let the subs land before publishing
	b.ch <- BrokerMsg{Channel: "quote:HPG", Payload: hpgQuote}
	b.ch <- BrokerMsg{Channel: "index:VNINDEX", Payload: []byte(`{"c":"VNINDEX","v":1725.36,"ch":-15.37,"pct":-0.88}`)}

	max := conns[entitlement.Max].next("quote", 2*time.Second)
	if max == nil || max["d"].(map[string]any)["bid"] == nil {
		t.Errorf("max quote must carry the book: %v", max)
	}
	// One flush can carry the quote and the index in either order.
	got := map[string]map[string]any{}
	for len(got) < 2 {
		m := conns[entitlement.Pro].next("", 2*time.Second)
		if m == nil {
			break
		}
		if typ, _ := m["type"].(string); typ == "quote" || typ == "index" {
			got[typ] = m
		}
	}
	pro := got["quote"]
	if pro == nil {
		t.Fatal("pro got no quote")
	}
	d := pro["d"].(map[string]any)
	if d["p"] != float64(21300) || d["bid"] != nil || d["ask"] != nil {
		t.Errorf("pro quote must drop the book: %v", d)
	}
	if got["index"] == nil {
		t.Error("pro got no index")
	}
	if m := conns[entitlement.Free].next("quote", 300*time.Millisecond); m != nil {
		t.Errorf("free got a live quote: %v", m)
	}
}

func TestHubUnsubAndLatestWins(t *testing.T) {
	b, s, url := startHub(t)
	c := dial(t, url)
	c.send(map[string]any{"op": "auth", "token": token(t, s, entitlement.Pro, auth.AudienceWS)})
	c.next("hello", 2*time.Second)
	c.send(map[string]any{"op": "sub", "symbols": []string{"HPG"}})
	time.Sleep(50 * time.Millisecond)
	// Two updates inside one flush window: only the latest reaches the client.
	b.ch <- BrokerMsg{Channel: "quote:HPG", Payload: []byte(`{"s":"HPG","p":21000}`)}
	b.ch <- BrokerMsg{Channel: "quote:HPG", Payload: []byte(`{"s":"HPG","p":21300}`)}
	m := c.next("quote", 2*time.Second)
	if m == nil || m["d"].(map[string]any)["p"] != float64(21300) {
		t.Fatalf("got %v, want latest p=21300", m)
	}
	c.send(map[string]any{"op": "unsub", "symbols": []string{"HPG"}})
	time.Sleep(50 * time.Millisecond)
	b.ch <- BrokerMsg{Channel: "quote:HPG", Payload: []byte(`{"s":"HPG","p":21400}`)}
	if m := c.next("quote", 200*time.Millisecond); m != nil {
		t.Errorf("quote after unsub: %v", m)
	}
}

func TestFreshnessFor(t *testing.T) {
	pro, free := entitlement.For(entitlement.Pro), entitlement.For(entitlement.Free)
	now := time.Now()
	cases := []struct {
		st   FeedStatus
		ent  entitlement.Entitlements
		want string
	}{
		{FeedStatus{State: "ws", Session: SessionMorning, TS: now}, pro, "realtime"},
		{FeedStatus{State: "poll", Session: SessionMorning, TS: now}, pro, "delayed"},
		{FeedStatus{State: "down", Session: SessionAfternoon, TS: now}, pro, "down"},
		{FeedStatus{}, pro, "down"}, // no status key: ingest-rt not running → unknown session, treat as down
		{FeedStatus{State: "ws", Session: SessionClosed, TS: now}, pro, "closed"},
		{FeedStatus{State: "ws", Session: SessionLunch, TS: now}, free, "delayed15"},
	}
	for _, c := range cases {
		if got := string(FreshnessFor(c.st, c.ent)); got != c.want {
			t.Errorf("FreshnessFor(%+v, %s) = %s, want %s", c.st, c.ent.Tier, got, c.want)
		}
	}
}

// HM_REALTIME=0 marks an end-of-day-only install: even mid-session the badge is
// "closed", never the maintenance state meant for a broken live feed.
func TestFreshnessForEODOnly(t *testing.T) {
	old := realtimeEnabled
	realtimeEnabled = false
	defer func() { realtimeEnabled = old }()

	pro := entitlement.For(entitlement.Pro)
	now := time.Now()
	if got := string(FreshnessFor(FeedStatus{State: "ws", Session: SessionMorning, TS: now}, pro)); got != "closed" {
		t.Fatalf("EOD-only freshness = %s, want closed", got)
	}
	if got := string(FreshnessFor(FeedStatus{}, pro)); got != "closed" {
		t.Fatalf("EOD-only empty status = %s, want closed", got)
	}
}

// Review R2: only realtime tiers count as demand (Free gets no push anyway).
func TestHubDemandOnlyFromRealtimeTiers(t *testing.T) {
	b, s, url := startHub(t)
	c := dial(t, url)
	c.send(map[string]any{"op": "auth", "token": token(t, s, entitlement.Free, auth.AudienceWS)})
	c.next("hello", 2*time.Second)
	c.send(map[string]any{"op": "sub", "symbols": []string{"JUNK1"}})
	time.Sleep(150 * time.Millisecond)
	if slices.Contains(b.demanded(), "JUNK1") {
		t.Error("free client demand reported")
	}
}

// Review C3: going over the per-client cap is reported, not silent.
func TestHubSubCap(t *testing.T) {
	_, s, url := startHub(t)
	c := dial(t, url)
	c.send(map[string]any{"op": "auth", "token": token(t, s, entitlement.Pro, auth.AudienceWS)})
	c.next("hello", 2*time.Second)
	many := make([]string, maxSubsPerClient+5)
	for i := range many {
		many[i] = fmt.Sprintf("S%04d", i)
	}
	c.send(map[string]any{"op": "sub", "symbols": many})
	m := c.next("error", 2*time.Second)
	if m == nil || m["code"] != "sub_cap" || m["cap"] != float64(maxSubsPerClient) {
		t.Errorf("got %v, want sub_cap error", m)
	}
}

// A symbol outside mkt.symbols must never enter the demand set.
func TestSubscribeRejectsUnlisted(t *testing.T) {
	signer, err := auth.NewSigner([]byte(testSecret))
	if err != nil {
		t.Fatal(err)
	}
	h := NewHub(signer, newMemBroker(), slog.New(slog.NewTextHandler(io.Discard, nil)))
	h.SetListedSymbols(map[string]bool{"HPG": true})
	cl := &hubClient{ent: entitlement.For(entitlement.Max), syms: map[string]bool{}, pending: map[string][]byte{}}
	if !h.subscribe(cl, clientMsg{Op: "sub", Symbols: []string{"HPG", "ZZZ"}}) {
		t.Fatal("unexpected cap result")
	}
	if !cl.syms["HPG"] || cl.syms["ZZZ"] {
		t.Fatalf("syms = %v, want only HPG", cl.syms)
	}
}

func TestSubscribeFailsClosedUntilListedSymbolsLoad(t *testing.T) {
	signer, err := auth.NewSigner([]byte(testSecret))
	if err != nil {
		t.Fatal(err)
	}
	h := NewHub(signer, newMemBroker(), slog.New(slog.NewTextHandler(io.Discard, nil)))
	cl := &hubClient{ent: entitlement.For(entitlement.Max), syms: map[string]bool{}, pending: map[string][]byte{}}
	if !h.subscribe(cl, clientMsg{Op: "sub", Symbols: []string{"ZZZ"}}) {
		t.Fatal("unexpected cap result")
	}
	if len(cl.syms) != 0 {
		t.Fatalf("syms = %v before list load, want none", cl.syms)
	}
}
