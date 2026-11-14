// Package resilience provides the per (provider × endpoint) circuit breaker of
// docs/03-data-gateway.md §4.1, implemented on the standard library.
package resilience

import (
	"context"
	"errors"
	"sync"
	"time"
)

type State int

const (
	StateClosed State = iota
	StateHalfOpen
	StateOpen
)

func (s State) String() string {
	switch s {
	case StateClosed:
		return "closed"
	case StateHalfOpen:
		return "half-open"
	case StateOpen:
		return "open"
	}
	return "unknown"
}

var (
	// ErrOpen is returned without calling the protected function.
	ErrOpen = errors.New("resilience: circuit breaker is open")
	// ErrTooManyRequests is returned in half-open once all probes are in flight.
	ErrTooManyRequests = errors.New("resilience: too many half-open probes")
)

// Counts are reset at every state change and every Interval while closed.
type Counts struct {
	Requests             uint32
	TotalSuccesses       uint32
	TotalFailures        uint32
	ConsecutiveSuccesses uint32
	ConsecutiveFailures  uint32
}

type Settings struct {
	Name string
	// MaxHalfOpen is the number of probes allowed in half-open; that many
	// consecutive successes close the breaker. Default 3.
	MaxHalfOpen uint32
	// Interval is the closed-state counting window. Default 30s.
	Interval time.Duration
	// OpenTimeout is the first open → half-open delay; it doubles on every
	// failed probe up to MaxOpenTimeout. Defaults 20s and 10m.
	OpenTimeout    time.Duration
	MaxOpenTimeout time.Duration
	// ReadyToTrip decides when closed → open. Default: ≥20 requests with ≥50%
	// failures, or 5 consecutive failures.
	ReadyToTrip func(Counts) bool
	// IsSuccessful classifies results. Default: nil and context.Canceled
	// (client went away) count as success.
	IsSuccessful func(error) bool
	// OnStateChange is called synchronously under the breaker lock; it must
	// not call back into the breaker.
	OnStateChange func(name string, from, to State)
	Now           func() time.Time
}

// Breaker is safe for concurrent use.
type Breaker struct {
	s Settings

	mu         sync.Mutex
	state      State
	generation uint64
	counts     Counts
	expiry     time.Time // closed: end of window; open: when half-open starts
	timeout    time.Duration
	inFlight   uint32
}

func NewBreaker(s Settings) *Breaker {
	if s.MaxHalfOpen == 0 {
		s.MaxHalfOpen = 3
	}
	if s.Interval <= 0 {
		s.Interval = 30 * time.Second
	}
	if s.OpenTimeout <= 0 {
		s.OpenTimeout = 20 * time.Second
	}
	if s.MaxOpenTimeout < s.OpenTimeout {
		s.MaxOpenTimeout = max(10*time.Minute, s.OpenTimeout)
	}
	if s.ReadyToTrip == nil {
		s.ReadyToTrip = func(c Counts) bool {
			return c.Requests >= 20 && c.TotalFailures*2 >= c.Requests || c.ConsecutiveFailures >= 5
		}
	}
	if s.IsSuccessful == nil {
		s.IsSuccessful = func(err error) bool { return err == nil || errors.Is(err, context.Canceled) }
	}
	if s.Now == nil {
		s.Now = time.Now
	}
	b := &Breaker{s: s, timeout: s.OpenTimeout}
	b.toState(StateClosed, s.Now())
	return b
}

func (b *Breaker) Name() string { return b.s.Name }

// State reports the current state, advancing open → half-open if due.
func (b *Breaker) State() State {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.tick(b.s.Now())
	return b.state
}

func (b *Breaker) Counts() Counts {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.counts
}

// Execute runs fn if the breaker allows it and records the outcome.
func (b *Breaker) Execute(fn func() error) error {
	done, err := b.Allow()
	if err != nil {
		return err
	}
	err = fn()
	done(err)
	return err
}

// Do is the generic form of Execute.
func Do[T any](b *Breaker, fn func() (T, error)) (T, error) {
	done, err := b.Allow()
	if err != nil {
		var zero T
		return zero, err
	}
	v, err := fn()
	done(err)
	return v, err
}

// Allow is the two-step form: call done with the outcome exactly once.
func (b *Breaker) Allow() (done func(error), err error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	now := b.s.Now()
	b.tick(now)
	switch b.state {
	case StateOpen:
		return nil, ErrOpen
	case StateHalfOpen:
		if b.inFlight >= b.s.MaxHalfOpen {
			return nil, ErrTooManyRequests
		}
		b.inFlight++
	}
	b.counts.Requests++
	gen := b.generation
	var once sync.Once
	return func(err error) { once.Do(func() { b.record(gen, err) }) }, nil
}

// Trip forces the breaker open for d, e.g. on schema drift (15m), a block
// (30–60m) or Retry-After (docs/03-data-gateway.md §4.1 fast-trip rules).
func (b *Breaker) Trip(d time.Duration) {
	b.mu.Lock()
	defer b.mu.Unlock()
	now := b.s.Now()
	b.toState(StateOpen, now)
	b.expiry = now.Add(d)
}

func (b *Breaker) record(gen uint64, err error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	now := b.s.Now()
	b.tick(now)
	if gen != b.generation {
		return // result from a previous state; ignore
	}
	if b.state == StateHalfOpen && b.inFlight > 0 {
		b.inFlight--
	}
	c := &b.counts
	if b.s.IsSuccessful(err) {
		c.TotalSuccesses++
		c.ConsecutiveSuccesses++
		c.ConsecutiveFailures = 0
		if b.state == StateHalfOpen && c.ConsecutiveSuccesses >= b.s.MaxHalfOpen {
			b.timeout = b.s.OpenTimeout
			b.toState(StateClosed, now)
		}
		return
	}
	c.TotalFailures++
	c.ConsecutiveFailures++
	c.ConsecutiveSuccesses = 0
	switch b.state {
	case StateClosed:
		if b.s.ReadyToTrip(*c) {
			b.toState(StateOpen, now)
		}
	case StateHalfOpen:
		b.timeout = min(b.timeout*2, b.s.MaxOpenTimeout)
		b.toState(StateOpen, now)
	}
}

// tick applies time-based transitions. Caller holds mu.
func (b *Breaker) tick(now time.Time) {
	switch b.state {
	case StateClosed:
		if !now.Before(b.expiry) {
			b.generation++
			b.counts = Counts{}
			b.expiry = now.Add(b.s.Interval)
		}
	case StateOpen:
		if !now.Before(b.expiry) {
			b.toState(StateHalfOpen, now)
		}
	}
}

// toState switches state and starts a new generation. Caller holds mu.
func (b *Breaker) toState(to State, now time.Time) {
	from := b.state
	b.state = to
	b.generation++
	b.counts = Counts{}
	b.inFlight = 0
	switch to {
	case StateClosed:
		b.expiry = now.Add(b.s.Interval)
	case StateOpen:
		b.expiry = now.Add(b.timeout)
	case StateHalfOpen:
		b.expiry = time.Time{}
	}
	if from != to && b.s.OnStateChange != nil {
		b.s.OnStateChange(b.s.Name, from, to)
	}
}
