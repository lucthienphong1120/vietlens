// Package aggregator walks the provider fallback chain for one capability,
// guarding each (provider × endpoint) with a circuit breaker
// (docs/03-data-gateway.md §4.2). Health ranking, rate limiting, hedging and
// the DB last-known fallback are TODO.
package aggregator

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"time"

	"github.com/horsemoon/gateway/internal/domain"
	"github.com/horsemoon/gateway/internal/provider"
	"github.com/horsemoon/gateway/internal/resilience"
)

var ictZone = time.FixedZone("ICT", 7*3600)

// AllProvidersDownError is returned when every provider in the chain failed or
// was skipped; the BFF maps it to 503 + meta.freshness "down".
type AllProvidersDownError struct{ Errs []error }

func (e *AllProvidersDownError) Error() string {
	msgs := make([]string, len(e.Errs))
	for i, err := range e.Errs {
		msgs[i] = err.Error()
	}
	return "aggregator: all providers down: " + strings.Join(msgs, "; ")
}

func (e *AllProvidersDownError) Unwrap() []error { return e.Errs }

type Aggregator struct {
	reg provider.Registry
	log *slog.Logger
	now func() time.Time

	mu       sync.Mutex
	breakers map[string]*resilience.Breaker
}

func New(reg provider.Registry, log *slog.Logger) *Aggregator {
	return &Aggregator{reg: reg, log: log, now: time.Now, breakers: map[string]*resilience.Breaker{}}
}

// Breaker returns (creating on first use) the breaker for provider:endpoint.
func (a *Aggregator) Breaker(providerName, endpoint string) *resilience.Breaker {
	key := providerName + ":" + endpoint
	a.mu.Lock()
	defer a.mu.Unlock()
	if b, ok := a.breakers[key]; ok {
		return b
	}
	b := resilience.NewBreaker(resilience.Settings{
		Name: key,
		Now:  a.now,
		// Business misses and unimplemented stubs say nothing about health.
		IsSuccessful: func(err error) bool {
			return err == nil || errors.Is(err, context.Canceled) ||
				errors.Is(err, provider.ErrNotFound) || errors.Is(err, provider.ErrNotImplemented)
		},
		OnStateChange: func(name string, from, to resilience.State) {
			a.log.Warn("breaker state change", "breaker", name, "from", from.String(), "to", to.String())
		},
	})
	a.breakers[key] = b
	return b
}

// Quotes returns quotes from the first healthy provider. source names the
// provider used; degraded is true when it was not the primary.
func (a *Aggregator) Quotes(ctx context.Context, symbols []string) (qs []domain.Quote, source string, degraded bool, err error) {
	var errs []error
	for i, p := range a.reg.Quotes {
		br := a.Breaker(p.Name(), "quotes")
		qs, err := resilience.Do(br, func() ([]domain.Quote, error) { return p.Quotes(ctx, symbols) })
		if err == nil {
			return qs, p.Name(), i > 0, nil
		}
		if ctx.Err() != nil {
			return nil, "", false, ctx.Err()
		}
		a.fastTrip(br, err)
		errs = append(errs, fmt.Errorf("%s: %w", p.Name(), err))
	}
	// TODO: store.LastKnownQuotes → meta.degraded before giving up.
	return nil, "", false, &AllProvidersDownError{Errs: errs}
}

// fastTrip applies the per-error-class rules of docs/03-data-gateway.md §4.1.
func (a *Aggregator) fastTrip(br *resilience.Breaker, err error) {
	var rl *provider.RateLimitedError
	switch {
	case errors.As(err, &rl) && rl.RetryAfter > 0:
		br.Trip(rl.RetryAfter)
	case errors.Is(err, provider.ErrSchema):
		br.Trip(15 * time.Minute)
	case errors.Is(err, provider.ErrBlocked):
		br.Trip(30 * time.Minute)
	case errors.Is(err, provider.ErrQuotaExceeded):
		br.Trip(untilICTMidnight(a.now()))
	}
}

func untilICTMidnight(now time.Time) time.Duration {
	t := now.In(ictZone)
	midnight := time.Date(t.Year(), t.Month(), t.Day()+1, 0, 0, 0, 0, ictZone)
	return midnight.Sub(now)
}
