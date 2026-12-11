package cache

import (
	"context"
	"errors"
	"strconv"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestTTLExpiry(t *testing.T) {
	now := time.Unix(0, 0)
	c := New[string](WithClock(func() time.Time { return now }))
	c.Set("quote:HPG", "28450", 2*time.Second)
	if v, ok := c.Get("quote:HPG"); !ok || v != "28450" {
		t.Fatalf("fresh get: %q %v", v, ok)
	}
	now = now.Add(2 * time.Second)
	if _, ok := c.Get("quote:HPG"); ok {
		t.Fatal("entry must expire at ttl")
	}
	c.Set("a", "1", time.Second)
	c.Set("b", "2", time.Hour)
	now = now.Add(time.Second)
	if n := c.Sweep(); n != 1 || c.Len() != 1 {
		t.Fatalf("sweep removed %d, len %d", n, c.Len())
	}
	c.Set("zero", "x", 0)
	if _, ok := c.Get("zero"); ok {
		t.Fatal("ttl<=0 must not store")
	}
}

func TestMaxEntriesEvicts(t *testing.T) {
	now := time.Unix(0, 0)
	c := New[int](WithClock(func() time.Time { return now }), WithMaxEntries(2))
	c.Set("a", 1, time.Minute)
	c.Set("b", 2, time.Minute)
	now = now.Add(time.Second)
	c.Set("c", 3, time.Minute)
	if c.Len() != 2 {
		t.Fatalf("len = %d, want 2", c.Len())
	}
	if v, ok := c.Get("c"); !ok || v != 3 {
		t.Fatalf("new key must stay: %d %v", v, ok)
	}
}

func TestDefaultMaxEntries(t *testing.T) {
	c := New[int]()
	for i := 0; i < 1025; i++ {
		c.Set(strconv.Itoa(i), i, time.Hour)
	}
	if got := c.Len(); got > 1024 {
		t.Fatalf("len = %d, want at most 1024", got)
	}
}

func TestMaxEntriesEvictsLeastRecentlyUsed(t *testing.T) {
	now := time.Unix(0, 0)
	c := New[int](WithClock(func() time.Time { return now }), WithMaxEntries(2))
	c.Set("a", 1, time.Hour)
	c.Set("b", 2, 2*time.Hour)
	now = now.Add(time.Second)
	if _, ok := c.Get("a"); !ok {
		t.Fatal("a should be present")
	}
	now = now.Add(time.Second)
	c.Set("c", 3, time.Hour)
	if _, ok := c.Get("a"); !ok {
		t.Fatal("recently used a must stay")
	}
	if _, ok := c.Get("b"); ok {
		t.Fatal("least recently used b must be evicted")
	}
}

func TestGetOrLoadDedupes(t *testing.T) {
	c := New[int]()
	var calls atomic.Int32
	release := make(chan struct{})
	load := func(context.Context) (int, error) {
		calls.Add(1)
		<-release
		return 7, nil
	}

	const n = 64
	var wg sync.WaitGroup
	results := make([]int, n)
	for i := range n {
		wg.Add(1)
		go func() {
			defer wg.Done()
			v, err := c.GetOrLoad(context.Background(), "desk:HPG:pro", time.Minute, load)
			if err != nil {
				t.Error(err)
			}
			results[i] = v
		}()
	}
	time.Sleep(20 * time.Millisecond) // let callers pile up on the in-flight load
	close(release)
	wg.Wait()

	if got := calls.Load(); got != 1 {
		t.Fatalf("loader called %d times, want 1", got)
	}
	for _, v := range results {
		if v != 7 {
			t.Fatalf("got %d", v)
		}
	}
	// Subsequent call is a cache hit.
	if v, _ := c.GetOrLoad(context.Background(), "desk:HPG:pro", time.Minute, load); v != 7 || calls.Load() != 1 {
		t.Fatal("expected cache hit")
	}
}

func TestGetOrLoadDoesNotCacheErrors(t *testing.T) {
	c := New[int]()
	boom := errors.New("provider down")
	if _, err := c.GetOrLoad(context.Background(), "k", time.Minute, func(context.Context) (int, error) { return 0, boom }); !errors.Is(err, boom) {
		t.Fatalf("got %v", err)
	}
	v, err := c.GetOrLoad(context.Background(), "k", time.Minute, func(context.Context) (int, error) { return 1, nil })
	if err != nil || v != 1 {
		t.Fatalf("retry after error: %d %v", v, err)
	}
}

func TestCallerCancelDoesNotAbortSharedLoad(t *testing.T) {
	c := New[int]()
	release := make(chan struct{})
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() {
		_, err := c.GetOrLoad(ctx, "k", time.Minute, func(lctx context.Context) (int, error) {
			<-release
			if lctx.Err() != nil {
				return 0, lctx.Err()
			}
			return 9, nil
		})
		done <- err
	}()
	time.Sleep(10 * time.Millisecond)
	cancel()
	if err := <-done; !errors.Is(err, context.Canceled) {
		t.Fatalf("canceled caller: %v", err)
	}
	close(release)
	// The detached load completes and fills the cache for everyone else.
	deadline := time.Now().Add(time.Second)
	for time.Now().Before(deadline) {
		if v, ok := c.Get("k"); ok && v == 9 {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatal("shared load did not complete after caller cancel")
}

func TestGroupRecoversPanic(t *testing.T) {
	var g Group[int]
	_, err, _ := g.Do(context.Background(), "k", func(context.Context) (int, error) { panic("bad translator") })
	if err == nil {
		t.Fatal("panic must surface as error")
	}
}
