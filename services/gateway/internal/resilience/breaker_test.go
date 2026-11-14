package resilience

import (
	"context"
	"errors"
	"testing"
	"time"
)

type clock struct{ t time.Time }

func (c *clock) now() time.Time          { return c.t }
func (c *clock) advance(d time.Duration) { c.t = c.t.Add(d) }

var errBoom = errors.New("boom")

func newTestBreaker(c *clock, transitions *[]string) *Breaker {
	return NewBreaker(Settings{
		Name:        "vci:quotes",
		OpenTimeout: 20 * time.Second,
		Now:         c.now,
		OnStateChange: func(_ string, from, to State) {
			*transitions = append(*transitions, from.String()+"->"+to.String())
		},
	})
}

func fail(b *Breaker) error { return b.Execute(func() error { return errBoom }) }
func ok(b *Breaker) error   { return b.Execute(func() error { return nil }) }

func TestBreakerLifecycle(t *testing.T) {
	c := &clock{t: time.Date(2026, 11, 7, 2, 0, 0, 0, time.UTC)}
	var tr []string
	b := newTestBreaker(c, &tr)

	for range 4 {
		_ = fail(b)
	}
	if b.State() != StateClosed {
		t.Fatal("4 consecutive failures must not trip")
	}
	_ = fail(b)
	if b.State() != StateOpen {
		t.Fatal("5 consecutive failures must trip")
	}
	called := false
	if err := b.Execute(func() error { called = true; return nil }); !errors.Is(err, ErrOpen) || called {
		t.Fatalf("open breaker must short-circuit: %v called=%v", err, called)
	}

	c.advance(20 * time.Second)
	if b.State() != StateHalfOpen {
		t.Fatal("must be half-open after timeout")
	}
	// A failed probe re-opens with a doubled timeout.
	_ = fail(b)
	if b.State() != StateOpen {
		t.Fatal("failed probe must re-open")
	}
	c.advance(20 * time.Second)
	if b.State() != StateOpen {
		t.Fatal("second open period must be 40s")
	}
	c.advance(20 * time.Second)
	if b.State() != StateHalfOpen {
		t.Fatal("must be half-open after 40s")
	}

	// Probes are limited to MaxHalfOpen while in flight.
	var dones []func(error)
	for range 3 {
		d, err := b.Allow()
		if err != nil {
			t.Fatal(err)
		}
		dones = append(dones, d)
	}
	if _, err := b.Allow(); !errors.Is(err, ErrTooManyRequests) {
		t.Fatalf("4th probe: %v", err)
	}
	for _, d := range dones {
		d(nil)
	}
	if b.State() != StateClosed {
		t.Fatal("3 successful probes must close")
	}

	want := []string{"closed->open", "open->half-open", "half-open->open", "open->half-open", "half-open->closed"}
	if len(tr) != len(want) {
		t.Fatalf("transitions %v, want %v", tr, want)
	}
	for i := range want {
		if tr[i] != want[i] {
			t.Fatalf("transitions %v, want %v", tr, want)
		}
	}
}

func TestBreakerFailureRatio(t *testing.T) {
	c := &clock{t: time.Unix(0, 0)}
	var tr []string
	b := newTestBreaker(c, &tr)
	for i := range 20 {
		if i%2 == 1 { // ends on a failure: 10/20
			_ = fail(b)
		} else {
			_ = ok(b)
		}
	}
	if b.State() != StateOpen {
		t.Fatalf("50%% failures over 20 requests must trip, counts=%+v", b.Counts())
	}
}

func TestBreakerIntervalResetsCounts(t *testing.T) {
	c := &clock{t: time.Unix(0, 0)}
	var tr []string
	b := newTestBreaker(c, &tr)
	for range 4 {
		_ = fail(b)
	}
	c.advance(31 * time.Second)
	_ = fail(b)
	if b.State() != StateClosed || b.Counts().ConsecutiveFailures != 1 {
		t.Fatalf("window must reset counts: %v %+v", b.State(), b.Counts())
	}
}

func TestBreakerIgnoresCanceledAndTrip(t *testing.T) {
	c := &clock{t: time.Unix(0, 0)}
	var tr []string
	b := newTestBreaker(c, &tr)
	for range 10 {
		_ = b.Execute(func() error { return context.Canceled })
	}
	if b.State() != StateClosed {
		t.Fatal("client cancellations must not trip")
	}
	b.Trip(15 * time.Minute) // schema drift
	c.advance(14 * time.Minute)
	if b.State() != StateOpen {
		t.Fatal("tripped breaker must stay open for the given duration")
	}
	c.advance(time.Minute)
	if b.State() != StateHalfOpen {
		t.Fatal("tripped breaker must half-open afterwards")
	}
}

func TestDoGeneric(t *testing.T) {
	b := NewBreaker(Settings{Name: "x"})
	v, err := Do(b, func() (int, error) { return 42, nil })
	if v != 42 || err != nil {
		t.Fatal(v, err)
	}
}
