// Package cache is the in-process (L2) tier of docs/03-data-gateway.md §3: a
// TTL cache whose misses are coalesced with singleflight so 1,000 users
// opening HPG at 09:00 cause one load. Redis (L3), SWR and tag invalidation
// layer on top of this later.
package cache

import (
	"context"
	"fmt"
	"sync"
	"time"
)

type entry[V any] struct {
	val      V
	expiry   time.Time
	lastUsed time.Time
}

const defaultMaxEntries = 1024

// Cache is a string-keyed TTL cache, safe for concurrent use.
type Cache[V any] struct {
	mu          sync.Mutex
	items       map[string]entry[V]
	group       Group[V]
	now         func() time.Time
	loadTimeout time.Duration
	maxEntries  int
}

type Option func(*options)

type options struct {
	now         func() time.Time
	loadTimeout time.Duration
	maxEntries  int
}

// WithClock overrides time.Now (tests).
func WithClock(now func() time.Time) Option { return func(o *options) { o.now = now } }

// WithLoadTimeout bounds a shared load; it runs detached from the first
// caller's cancellation so one impatient client cannot fail the others.
func WithLoadTimeout(d time.Duration) Option { return func(o *options) { o.loadTimeout = d } }

// WithMaxEntries sets a positive maximum; otherwise the default maximum applies.
func WithMaxEntries(n int) Option {
	return func(o *options) {
		if n > 0 {
			o.maxEntries = n
		}
	}
}

func New[V any](opts ...Option) *Cache[V] {
	o := options{now: time.Now, loadTimeout: 5 * time.Second, maxEntries: defaultMaxEntries}
	for _, fn := range opts {
		fn(&o)
	}
	return &Cache[V]{items: map[string]entry[V]{}, now: o.now, loadTimeout: o.loadTimeout, maxEntries: o.maxEntries}
}

func (c *Cache[V]) Get(key string) (V, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	e, ok := c.items[key]
	if !ok {
		var zero V
		return zero, false
	}
	now := c.now()
	if !now.Before(e.expiry) {
		delete(c.items, key)
		var zero V
		return zero, false
	}
	e.lastUsed = now
	c.items[key] = e
	return e.val, true
}

func (c *Cache[V]) Set(key string, v V, ttl time.Duration) {
	if ttl <= 0 {
		return
	}
	now := c.now()
	c.mu.Lock()
	if c.maxEntries > 0 && len(c.items) >= c.maxEntries {
		if _, exists := c.items[key]; !exists {
			c.evictExpired(now)
			if len(c.items) >= c.maxEntries {
				c.evictOne()
			}
		}
	}
	c.items[key] = entry[V]{val: v, expiry: now.Add(ttl), lastUsed: now}
	c.mu.Unlock()
}

// evictExpired drops expired entries. Caller holds c.mu.
func (c *Cache[V]) evictExpired(now time.Time) {
	for k, e := range c.items {
		if !now.Before(e.expiry) {
			delete(c.items, k)
		}
	}
}

// evictOne drops the least recently used entry. Caller holds c.mu.
func (c *Cache[V]) evictOne() {
	var oldest string
	var used time.Time
	first := true
	for k, e := range c.items {
		if first || e.lastUsed.Before(used) {
			oldest, used, first = k, e.lastUsed, false
		}
	}
	if !first {
		delete(c.items, oldest)
	}
}

func (c *Cache[V]) Delete(key string) {
	c.mu.Lock()
	delete(c.items, key)
	c.mu.Unlock()
}

func (c *Cache[V]) Len() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	return len(c.items)
}

// Sweep drops expired entries and returns how many were removed.
func (c *Cache[V]) Sweep() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	now, n := c.now(), 0
	for k, e := range c.items {
		if !now.Before(e.expiry) {
			delete(c.items, k)
			n++
		}
	}
	return n
}

// RunJanitor sweeps every interval until ctx is done.
func (c *Cache[V]) RunJanitor(ctx context.Context, interval time.Duration) {
	t := time.NewTicker(interval)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			c.Sweep()
		}
	}
}

// GetOrLoad returns the cached value or loads it once for all concurrent
// callers. Errors are not cached. Each caller still honours its own ctx.
func (c *Cache[V]) GetOrLoad(ctx context.Context, key string, ttl time.Duration, load func(context.Context) (V, error)) (V, error) {
	if v, ok := c.Get(key); ok {
		return v, nil
	}
	v, err, _ := c.group.Do(ctx, key, func(ctx context.Context) (V, error) {
		if v, ok := c.Get(key); ok { // filled while we waited for the lock
			return v, nil
		}
		ctx, cancel := context.WithTimeout(ctx, c.loadTimeout)
		defer cancel()
		v, err := load(ctx)
		if err == nil {
			c.Set(key, v, ttl)
		}
		return v, err
	})
	return v, err
}

// Group coalesces concurrent calls with the same key (stdlib singleflight).
type Group[V any] struct {
	mu sync.Mutex
	m  map[string]*call[V]
}

type call[V any] struct {
	done chan struct{}
	val  V
	err  error
}

// Do runs fn once per key among concurrent callers. fn receives a context
// detached from caller cancellation (values preserved); callers stop waiting
// when their own ctx ends. shared reports whether the result was reused.
func (g *Group[V]) Do(ctx context.Context, key string, fn func(context.Context) (V, error)) (v V, err error, shared bool) {
	g.mu.Lock()
	if g.m == nil {
		g.m = map[string]*call[V]{}
	}
	c, ok := g.m[key]
	if !ok {
		c = &call[V]{done: make(chan struct{})}
		g.m[key] = c
		go g.run(context.WithoutCancel(ctx), key, c, fn)
	}
	g.mu.Unlock()

	select {
	case <-c.done:
		return c.val, c.err, ok
	case <-ctx.Done():
		var zero V
		return zero, ctx.Err(), ok
	}
}

func (g *Group[V]) run(ctx context.Context, key string, c *call[V], fn func(context.Context) (V, error)) {
	defer func() {
		if r := recover(); r != nil {
			c.err = fmt.Errorf("cache: load %q panicked: %v", key, r)
		}
		g.mu.Lock()
		delete(g.m, key)
		g.mu.Unlock()
		close(c.done)
	}()
	c.val, c.err = fn(ctx)
}
