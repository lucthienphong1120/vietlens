package realtime

import (
	"context"
	"encoding/json"
	"log/slog"
	"net"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"

	"github.com/horsemoon/gateway/internal/auth"
	"github.com/horsemoon/gateway/internal/domain"
	"github.com/horsemoon/gateway/internal/entitlement"
)

// TokenVerifier checks the short-lived browser token (aud hm-ws) minted by apps/web.
type TokenVerifier interface {
	VerifyFor(token, aud string) (auth.Principal, error)
}

var symRe = regexp.MustCompile(`^[A-Z0-9]{3,10}$`)

// realtimeEnabled is false on an end-of-day-only install (HM_REALTIME=0): the
// badge then reads "closed" instead of "down" when no DNSE feed status exists.
var realtimeEnabled = os.Getenv("HM_REALTIME") != "0"

// maxSubsPerClient bounds one tab; past it the client gets {"type":"error","code":"sub_cap"}.
// A real screen watches far fewer symbols, so a low cap keeps fake symbols out of the feed.
const maxSubsPerClient = 200

// maxClients bounds the whole hub; past it new sockets are closed with an error.
const maxClients = 5000
const maxClientsPerIP = 20
const maxSubsPerSecond = 20

// Hub fans Redis quote/index messages out to browser connections, per tier
// (docs/03 §5.4): Free gets status only, Pro quotes without the book, Max all.
// Protocol (JSON text frames):
//
//	client → {"op":"auth","token":"…"} (first, within AuthTimeout)
//	         {"op":"sub","symbols":["HPG"],"indices":true} · {"op":"unsub","symbols":[…],"indices":false}
//	server → {"type":"hello","tier":"pro","live":true,"depth":false}
//	         {"type":"status","session":"morning","freshness":"realtime","asOf":"…"}
//	         {"type":"quote","d":QuoteWire} · {"type":"index","d":IndexWire} · {"type":"error","code":"unauthorized"}
type Hub struct {
	verifier TokenVerifier
	broker   Broker
	log      *slog.Logger

	AuthTimeout, Flush, DemandEvery, StatusEvery, PingEvery time.Duration
	Now                                                     func() time.Time

	mu      sync.Mutex
	clients map[*hubClient]struct{}
	ips     map[string]int
	full    map[string][]byte // latest payload per key ("q:HPG", "i:VNINDEX"), with book
	lean    map[string][]byte // same without the book

	listedMu     sync.RWMutex
	listed       map[string]bool
	listedLoaded bool

	badPayloads atomic.Int64
}

func NewHub(v TokenVerifier, b Broker, log *slog.Logger) *Hub {
	return &Hub{
		verifier: v, broker: b, log: log,
		AuthTimeout: 5 * time.Second, Flush: 250 * time.Millisecond, DemandEvery: 10 * time.Second,
		StatusEvery: 15 * time.Second, PingEvery: 25 * time.Second, Now: time.Now,
		clients: map[*hubClient]struct{}{}, full: map[string][]byte{}, lean: map[string][]byte{},
		ips:    map[string]int{},
		listed: map[string]bool{},
	}
}

// SetListedSymbols replaces the set of symbols a client may subscribe to.
func (h *Hub) SetListedSymbols(m map[string]bool) {
	listed := make(map[string]bool, len(m))
	for s, ok := range m {
		listed[s] = ok
	}
	h.listedMu.Lock()
	h.listed = listed
	h.listedLoaded = true
	h.listedMu.Unlock()
}

func (h *Hub) isListed(s string) bool {
	h.listedMu.RLock()
	defer h.listedMu.RUnlock()
	// Fail closed until the startup load fills the list; /ws is not mounted before it.
	return h.listedLoaded && h.listed[s]
}

type hubClient struct {
	ent     entitlement.Entitlements
	mu      sync.Mutex
	syms    map[string]bool
	indices bool
	pending map[string][]byte

	subWindow time.Time
	subCount  int
}

func (c *hubClient) allowSub(now time.Time) bool {
	if now.Sub(c.subWindow) >= time.Second {
		c.subWindow = now
		c.subCount = 0
	}
	c.subCount++
	return c.subCount <= maxSubsPerSecond
}

func (c *hubClient) wants(key string) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	if strings.HasPrefix(key, "i:") {
		return c.indices
	}
	return c.syms[key[2:]]
}

func (c *hubClient) enqueue(key string, msg []byte) {
	c.mu.Lock()
	c.pending[key] = msg // latest wins inside one flush window
	c.mu.Unlock()
}

func (c *hubClient) drain() [][]byte {
	c.mu.Lock()
	defer c.mu.Unlock()
	out := make([][]byte, 0, len(c.pending))
	for _, m := range c.pending {
		out = append(out, m)
	}
	clear(c.pending)
	return out
}

func envelope(typ string, d []byte) []byte {
	return []byte(`{"type":"` + typ + `","d":` + string(d) + `}`)
}

// Run consumes the broker and reports demand until ctx ends.
func (h *Hub) Run(ctx context.Context) error {
	go h.demandLoop(ctx)
	backoff := time.Second
	for ctx.Err() == nil {
		ch, err := h.broker.Subscribe(ctx)
		if err != nil {
			h.log.Warn("hub: subscribe failed", "err", err, "retry_in", backoff)
			select {
			case <-ctx.Done():
				return nil
			case <-time.After(backoff):
			}
			backoff = min(backoff*2, 30*time.Second)
			continue
		}
		backoff = time.Second
		for m := range ch {
			h.dispatch(m)
		}
	}
	return nil
}

func (h *Hub) dispatch(m BrokerMsg) {
	var key, typ string
	var full, lean []byte
	switch {
	case strings.HasPrefix(m.Channel, "quote:"):
		key, typ = "q:"+strings.TrimPrefix(m.Channel, "quote:"), "quote"
		full = envelope(typ, m.Payload)
		var w QuoteWire
		if err := json.Unmarshal(m.Payload, &w); err != nil {
			if n := h.badPayloads.Add(1); n%1000 == 1 {
				h.log.Warn("hub: bad payload", "channel", m.Channel, "err", err, "bad_total", n)
			}
			return
		}
		w.Bid, w.Ask = nil, nil
		b, _ := json.Marshal(w)
		lean = envelope(typ, b)
	case strings.HasPrefix(m.Channel, "index:"):
		key, typ = "i:"+strings.TrimPrefix(m.Channel, "index:"), "index"
		full = envelope(typ, m.Payload)
		lean = full
	default:
		return
	}
	h.mu.Lock()
	h.full[key], h.lean[key] = full, lean
	clients := make([]*hubClient, 0, len(h.clients))
	for c := range h.clients {
		clients = append(clients, c)
	}
	h.mu.Unlock()
	for _, c := range clients {
		if c.ent.RealtimeQuotes && c.wants(key) {
			c.enqueue(key, pick(c, full, lean))
		}
	}
}

func pick(c *hubClient, full, lean []byte) []byte {
	if c.ent.BoardDepth {
		return full
	}
	return lean
}

func (h *Hub) demandLoop(ctx context.Context) {
	t := time.NewTicker(h.DemandEvery)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		set := map[string]bool{}
		h.mu.Lock()
		for c := range h.clients {
			if !c.ent.RealtimeQuotes {
				continue // Free gets no push: its watching must not take stream slots
			}
			c.mu.Lock()
			for s := range c.syms {
				set[s] = true
			}
			c.mu.Unlock()
		}
		h.mu.Unlock()
		syms := make([]string, 0, len(set))
		for s := range set {
			syms = append(syms, s)
		}
		if err := h.broker.ReportDemand(ctx, syms, h.Now()); err != nil {
			h.log.Warn("hub: report demand", "err", err)
		}
	}
}

// FreshnessFor maps the feed status to the badge a tier sees.
func FreshnessFor(st FeedStatus, ent entitlement.Entitlements) domain.Freshness {
	if !realtimeEnabled {
		return domain.FreshClosed
	}
	if st.Session == "" {
		return domain.FreshDown
	}
	if !st.Session.Live() {
		return domain.FreshClosed
	}
	var f domain.Freshness
	switch st.State {
	case "ws":
		f = domain.FreshRealtime
	case "poll":
		f = domain.FreshDelayed
	default:
		return domain.FreshDown
	}
	if !ent.RealtimeQuotes {
		return domain.FreshDelayed15
	}
	return f
}

// status reads the feed status; without one (ingest-rt not running) the session
// comes from the clock so a weekend still reads "closed".
func (h *Hub) status(ctx context.Context) FeedStatus {
	st, err := h.broker.Status(ctx)
	if err != nil {
		h.log.Warn("hub: status", "err", err)
	}
	if st.Session == "" {
		now := h.Now()
		st.Session = SessionAt(now, TradingDay(now, nil))
	}
	return st
}

func statusMsg(st FeedStatus, ent entitlement.Entitlements) []byte {
	b, _ := json.Marshal(map[string]any{
		"type": "status", "session": st.Session, "freshness": FreshnessFor(st, ent), "asOf": st.TS,
	})
	return b
}

type clientMsg struct {
	Op      string   `json:"op"`
	Token   string   `json:"token"`
	Symbols []string `json:"symbols"`
	Indices *bool    `json:"indices"`
}

// ServeHTTP upgrades a browser connection that came through the web's /ws proxy.
func (h *Hub) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	// The API server's read/write timeouts would kill a long-lived socket.
	rc := http.NewResponseController(w)
	_ = rc.SetReadDeadline(time.Time{})
	_ = rc.SetWriteDeadline(time.Time{})
	// Origin is checked by the same-origin web proxy; this endpoint is private and token-gated.
	c, err := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true})
	if err != nil {
		return
	}
	defer c.CloseNow()
	c.SetReadLimit(64 << 10)
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()

	write := func(b []byte) error {
		wctx, cancel := context.WithTimeout(ctx, 10*time.Second)
		defer cancel()
		return c.Write(wctx, websocket.MessageText, b)
	}
	fail := func() {
		_ = write([]byte(`{"type":"error","code":"unauthorized"}`))
		c.Close(4401, "unauthorized")
	}

	actx, acancel := context.WithTimeout(ctx, h.AuthTimeout)
	_, b, err := c.Read(actx)
	acancel()
	var m clientMsg
	if err != nil || json.Unmarshal(b, &m) != nil || m.Op != "auth" {
		fail()
		return
	}
	p, err := h.verifier.VerifyFor(m.Token, auth.AudienceWS)
	if err != nil {
		fail()
		return
	}
	if p.JTI == "" || p.Exp == 0 {
		fail()
		return
	}
	ttl := time.Until(time.Unix(p.Exp, 0))
	if ttl <= 0 {
		fail()
		return
	}
	used, err := h.broker.ConsumeToken(ctx, p.JTI, ttl)
	if err != nil || !used {
		fail()
		return
	}
	ent := entitlement.For(p.Tier)
	cl := &hubClient{ent: ent, syms: map[string]bool{}, pending: map[string][]byte{}}
	ip := clientIP(r)
	h.mu.Lock()
	if len(h.clients) >= maxClients {
		h.mu.Unlock()
		_ = write([]byte(`{"type":"error","code":"server_full"}`))
		c.Close(4429, "server full")
		return
	}
	if ip != "" && h.ips[ip] >= maxClientsPerIP {
		h.mu.Unlock()
		_ = write([]byte(`{"type":"error","code":"ip_full"}`))
		c.Close(4429, "too many connections from this address")
		return
	}
	h.clients[cl] = struct{}{}
	if ip != "" {
		h.ips[ip]++
	}
	h.mu.Unlock()
	defer func() {
		h.mu.Lock()
		delete(h.clients, cl)
		if ip != "" {
			h.ips[ip]--
			if h.ips[ip] <= 0 {
				delete(h.ips, ip)
			}
		}
		h.mu.Unlock()
	}()
	timer := time.AfterFunc(time.Until(time.Unix(p.Exp, 0)), func() {
		c.Close(4401, "token expired")
	})
	defer timer.Stop()
	hello, _ := json.Marshal(map[string]any{"type": "hello", "tier": ent.Tier, "live": ent.RealtimeQuotes, "depth": ent.BoardDepth})
	if write(hello) != nil || write(statusMsg(h.status(ctx), ent)) != nil {
		return
	}

	go h.writeLoop(ctx, cancel, c, cl, write)

	for {
		_, b, err := c.Read(ctx)
		if err != nil {
			return
		}
		var m clientMsg
		if json.Unmarshal(b, &m) != nil {
			continue
		}
		switch m.Op {
		case "sub":
			if !cl.allowSub(time.Now()) {
				_ = write([]byte(`{"type":"error","code":"rate_limited"}`))
				continue
			}
			if !h.subscribe(cl, m) {
				_ = write([]byte(`{"type":"error","code":"sub_cap","cap":` + strconv.Itoa(maxSubsPerClient) + `}`))
			}
		case "unsub":
			cl.mu.Lock()
			for _, s := range m.Symbols {
				delete(cl.syms, strings.ToUpper(s))
			}
			if m.Indices != nil && *m.Indices {
				cl.indices = false
			}
			cl.mu.Unlock()
		}
	}
}

func clientIP(r *http.Request) string {
	if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
		if ip := strings.TrimSpace(strings.Split(xff, ",")[0]); ip != "" {
			return ip
		}
	}
	if ip := strings.TrimSpace(r.Header.Get("X-Real-IP")); ip != "" {
		return ip
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err == nil {
		return host
	}
	return ""
}

// subscribe adds symbols; false when some were refused by the per-client cap.
func (h *Hub) subscribe(cl *hubClient, m clientMsg) bool {
	var keys []string
	ok := true
	cl.mu.Lock()
	for _, s := range m.Symbols {
		s = strings.ToUpper(strings.TrimSpace(s))
		if !symRe.MatchString(s) {
			continue
		}
		if !h.isListed(s) {
			continue
		}
		if len(cl.syms) >= maxSubsPerClient && !cl.syms[s] {
			ok = false
			continue
		}
		if !cl.syms[s] {
			cl.syms[s] = true
			keys = append(keys, "q:"+s)
		}
	}
	if m.Indices != nil && *m.Indices && !cl.indices {
		cl.indices = true
		for _, c := range Indices {
			keys = append(keys, "i:"+c)
		}
	}
	cl.mu.Unlock()
	if !cl.ent.RealtimeQuotes {
		return ok
	}
	// Send the latest known value right away instead of waiting for the next tick.
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, k := range keys {
		if full, ok := h.full[k]; ok {
			cl.enqueue(k, pick(cl, full, h.lean[k]))
		}
	}
	return ok
}

func (h *Hub) writeLoop(ctx context.Context, cancel context.CancelFunc, c *websocket.Conn, cl *hubClient, write func([]byte) error) {
	defer cancel()
	flush := time.NewTicker(h.Flush)
	status := time.NewTicker(h.StatusEvery)
	ping := time.NewTicker(h.PingEvery)
	defer flush.Stop()
	defer status.Stop()
	defer ping.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-flush.C:
			for _, m := range cl.drain() {
				if write(m) != nil {
					return
				}
			}
		case <-status.C:
			if write(statusMsg(h.status(ctx), cl.ent)) != nil {
				return
			}
		case <-ping.C:
			pctx, pcancel := context.WithTimeout(ctx, 10*time.Second)
			err := c.Ping(pctx)
			pcancel()
			if err != nil {
				return
			}
		}
	}
}
