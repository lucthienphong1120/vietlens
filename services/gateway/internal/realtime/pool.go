package realtime

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
)

// PoolConfig sizes the DNSE connection pool (docs/08 §1.4: ≤10 connections per
// user; configured per-connection streams are clamped to the server's negotiated cap).
type PoolConfig struct {
	URL, Key, Secret string
	PerConn          int
	MaxConns         int
	Ping             time.Duration // client keepalive (DNSE recommends 25 s)
	Backoff          func(attempt int, code websocket.StatusCode) time.Duration
}

// DefaultBackoff: 1s → 2s → … → 60s; 1013 (we read too slowly) waits at least 15 s;
// 1008 after a working session (the 8-hour limit) reconnects at once.
func DefaultBackoff(attempt int, code websocket.StatusCode) time.Duration {
	if code == websocket.StatusPolicyViolation {
		return 0
	}
	d := time.Minute
	if attempt < 6 {
		d = time.Second << attempt
	}
	if code == websocket.StatusTryAgainLater && d < 15*time.Second {
		d = 15 * time.Second
	}
	return d
}

// Pool keeps one goroutine per connection; each owns a slice of the symbol plan.
type Pool struct {
	cfg    PoolConfig
	emit   func(any)
	log    *slog.Logger
	authed atomic.Int32

	mu      sync.Mutex
	groups  [][]string
	plan    []string
	perConn int
	changed chan struct{}
}

func NewPool(cfg PoolConfig, emit func(any), log *slog.Logger) *Pool {
	if cfg.URL == "" {
		cfg.URL = StreamURL
	}
	if cfg.PerConn <= 0 {
		cfg.PerConn = 200
	}
	if cfg.MaxConns <= 0 {
		cfg.MaxConns = 10
	}
	if cfg.Ping <= 0 {
		cfg.Ping = 25 * time.Second
	}
	if cfg.Backoff == nil {
		cfg.Backoff = DefaultBackoff
	}
	return &Pool{cfg: cfg, emit: emit, log: log, perConn: cfg.PerConn, changed: make(chan struct{}, 1)}
}

// Capacity is how many symbols the pool can stream.
func (p *Pool) Capacity() int {
	p.mu.Lock()
	defer p.mu.Unlock()
	return Capacity(p.perConn, p.cfg.MaxConns, StockChannels, len(Indices))
}

// SetPlan replaces the streamed symbols; connections subscribe/unsubscribe the difference.
func (p *Pool) SetPlan(symbols []string) {
	p.mu.Lock()
	p.plan = slices.Clone(symbols)
	g := Assign(p.plan, p.perConn, p.cfg.MaxConns, StockChannels, len(Indices))
	same := slices.EqualFunc(g, p.groups, slices.Equal[[]string])
	p.groups = g
	p.mu.Unlock()
	if !same {
		select {
		case p.changed <- struct{}{}:
		default:
		}
	}
}

// negotiateLimit lowers the per-connection stream budget from DNSE's negotiated
// auth response or a MAX_CHANNELS_EXCEEDED error. It never increases a local cap.
func (p *Pool) negotiateLimit(limit, idx int, r *runner) {
	if limit <= 0 {
		return
	}
	p.mu.Lock()
	shrunk := limit < p.perConn
	if shrunk {
		p.perConn = limit
		p.groups = Assign(p.plan, p.perConn, p.cfg.MaxConns, StockChannels, len(Indices))
		select {
		case p.changed <- struct{}{}:
		default:
		}
	}
	var current []string
	if idx < len(p.groups) {
		current = slices.Clone(p.groups[idx])
	}
	p.mu.Unlock()
	r.set(current)
}

// Authed is the number of connections currently past auth_success.
func (p *Pool) Authed() int { return int(p.authed.Load()) }

type runner struct {
	cancel context.CancelFunc
	done   chan struct{}
	mu     sync.Mutex
	want   []string
	kick   chan struct{}
}

func (r *runner) set(s []string) {
	r.mu.Lock()
	r.want = slices.Clone(s)
	r.mu.Unlock()
	select {
	case r.kick <- struct{}{}:
	default:
	}
}

func (r *runner) wanted() []string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return slices.Clone(r.want)
}

// Run blocks until ctx ends, keeping len(plan groups) connections alive.
func (p *Pool) Run(ctx context.Context) error {
	runners := map[int]*runner{}
	defer func() {
		for _, r := range runners {
			r.cancel()
			<-r.done
		}
	}()
	for {
		p.mu.Lock()
		groups := p.groups
		p.mu.Unlock()
		for i, g := range groups {
			if r := runners[i]; r != nil {
				r.set(g)
				continue
			}
			cctx, cancel := context.WithCancel(ctx)
			r := &runner{cancel: cancel, done: make(chan struct{}), kick: make(chan struct{}, 1)}
			r.set(g)
			runners[i] = r
			go func(i int) {
				defer close(r.done)
				p.connLoop(cctx, i, r)
			}(i)
		}
		for i, r := range runners {
			if i >= len(groups) {
				r.cancel()
				<-r.done
				delete(runners, i)
			}
		}
		select {
		case <-ctx.Done():
			return nil
		case <-p.changed:
		}
	}
}

func (p *Pool) connLoop(ctx context.Context, idx int, r *runner) {
	attempt := 0
	for ctx.Err() == nil {
		start := time.Now()
		code, authed, err := p.session(ctx, idx, r)
		if ctx.Err() != nil {
			return
		}
		if authed && time.Since(start) > time.Minute {
			attempt = 0
		}
		if !authed || (code == websocket.StatusPolicyViolation && time.Since(start) < time.Minute) {
			code = 0 // auth failures and quick 1008 loops back off like any other error
		}
		d := p.cfg.Backoff(attempt, code)
		attempt++
		p.log.Warn("dnse stream closed", "conn", idx, "code", int(code), "authed", authed, "err", err, "retry_in", d)
		t := time.NewTimer(d)
		select {
		case <-ctx.Done():
			t.Stop()
			return
		case <-t.C:
		}
	}
}

func subsFor(idx int, symbols []string) []Sub {
	var subs []Sub
	if idx == 0 {
		subs = IndexSubs()
	}
	if len(symbols) > 0 {
		subs = append(subs, StockSubs(symbols)...)
	}
	return subs
}

// session runs one connection: welcome → auth → subscribe → read until it drops.
func (p *Pool) session(ctx context.Context, idx int, r *runner) (websocket.StatusCode, bool, error) {
	dctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	c, _, err := websocket.Dial(dctx, p.cfg.URL, nil)
	cancel()
	if err != nil {
		return 0, false, err
	}
	defer c.CloseNow()
	c.SetReadLimit(4 << 20)

	read := func(d time.Duration) (Frame, error) {
		rctx, cancel := context.WithTimeout(ctx, d)
		defer cancel()
		_, b, err := c.Read(rctx)
		if err != nil {
			return Frame{}, err
		}
		return ParseFrame(b)
	}
	write := func(b []byte) error {
		wctx, cancel := context.WithTimeout(ctx, 10*time.Second)
		defer cancel()
		return c.Write(wctx, websocket.MessageText, b)
	}

	if f, err := read(15 * time.Second); err != nil || f.Control != "welcome" {
		return websocket.CloseStatus(err), false, fmt.Errorf("welcome: %v %q", err, f.Control)
	}
	msg, err := AuthMessage(p.cfg.Key, p.cfg.Secret, time.Now())
	if err != nil {
		return 0, false, err
	}
	if err := write(msg); err != nil {
		return websocket.CloseStatus(err), false, err
	}
	deadline := time.Now().Add(30 * time.Second)
	for {
		f, err := read(time.Until(deadline))
		if err != nil {
			return websocket.CloseStatus(err), false, err
		}
		if f.Control == "auth_success" {
			p.negotiateLimit(f.RateLimit, idx, r)
			break
		}
		if f.Control == "error" {
			return 0, false, fmt.Errorf("auth: %s %s", f.Code, f.Message)
		}
	}
	p.authed.Add(1)
	defer p.authed.Add(-1)

	cur := r.wanted()
	if err := write(SubscribeMessage("subscribe", subsFor(idx, cur))); err != nil {
		return websocket.CloseStatus(err), true, err
	}
	p.log.Info("dnse stream subscribed", "conn", idx, "symbols", len(cur))

	sctx, stop := context.WithCancel(ctx)
	defer stop()
	go func() { // keepalive and plan changes
		t := time.NewTicker(p.cfg.Ping)
		defer t.Stop()
		for {
			select {
			case <-sctx.Done():
				return
			case <-t.C:
				_ = write(PingMessage())
			case <-r.kick:
				next := r.wanted()
				add, drop := diff(cur, next)
				if len(drop) > 0 {
					_ = write(SubscribeMessage("unsubscribe", StockSubs(drop)))
				}
				if len(add) > 0 {
					_ = write(SubscribeMessage("subscribe", StockSubs(add)))
				}
				cur = next
			}
		}
	}()

	for {
		_, b, err := c.Read(sctx)
		if err != nil {
			code := websocket.CloseStatus(err)
			if errors.Is(err, context.Canceled) {
				c.Close(websocket.StatusNormalClosure, "")
			}
			return code, true, err
		}
		f, err := ParseFrame(b)
		if err != nil {
			continue
		}
		switch f.Control {
		case "ping":
			_ = write(PongMessage(f.Timestamp))
		case "error":
			cap := CapFromError(f.Message)
			p.log.Warn("dnse stream error", "conn", idx, "code", f.Code, "message", f.Message, "cap", cap)
			if cap > 0 {
				p.negotiateLimit(cap, idx, r)
				// A rejected subscribe may have applied none of its channels. Reconnect
				// with the reduced plan instead of treating the old plan as subscribed.
				return websocket.StatusPolicyViolation, true, fmt.Errorf("subscription cap %d", cap)
			}
		case "connection_expired":
			p.log.Info("dnse stream expiring", "conn", idx)
		case "":
			ev, err := DecodeEvent(f)
			if err != nil {
				p.log.Debug("dnse decode", "type", f.Type, "err", err)
				continue
			}
			if ev != nil {
				p.emit(ev)
			}
		}
	}
}

// diff returns what to add and drop to go from a to b.
func diff(a, b []string) (add, drop []string) {
	in := func(s []string, x string) bool { return slices.Contains(s, x) }
	for _, x := range b {
		if !in(a, x) {
			add = append(add, x)
		}
	}
	for _, x := range a {
		if !in(b, x) {
			drop = append(drop, x)
		}
	}
	return add, drop
}
