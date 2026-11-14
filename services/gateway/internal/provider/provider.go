// Package provider defines the capability ports every data source adapter
// implements, and the shared error taxonomy (docs/03-data-gateway.md §1.2–1.4).
//
// Adapters live in sub-packages (dnse, ssi, vci, kbs). Their DTOs never leave
// the adapter package: the rest of the gateway only sees domain types.
package provider

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/horsemoon/gateway/internal/domain"
)

// Capability ports. An adapter implements only what its source can do.
type (
	QuoteProvider interface {
		Name() string
		Quotes(ctx context.Context, symbols []string) ([]domain.Quote, error)
	}
	BarsProvider interface {
		Name() string
		DailyBars(ctx context.Context, symbol string, from, to time.Time) ([]domain.Bar, error)
	}
	StreamProvider interface {
		Name() string
		// Subscribe pushes ticks to out until ctx ends or the stream fails.
		Subscribe(ctx context.Context, symbols []string, out chan<- domain.Tick) error
	}
)

// Registry lists adapters per capability; order is priority (re-ranked by health).
type Registry struct {
	Quotes  []QuoteProvider
	Bars    []BarsProvider
	Streams []StreamProvider
}

// Error classes. Breakers and retries read only the class, never details.
var (
	ErrRetryable      = errors.New("provider: retryable")
	ErrRateLimited    = errors.New("provider: rate limited")
	ErrSchema         = errors.New("provider: schema drift")
	ErrAuth           = errors.New("provider: auth failed")
	ErrBlocked        = errors.New("provider: blocked (WAF/IP)")
	ErrQuotaExceeded  = errors.New("provider: daily quota exceeded")
	ErrNotFound       = errors.New("provider: not found")
	ErrNotImplemented = errors.New("provider: not implemented")
)

// RateLimitedError carries the Retry-After hint; errors.Is(err, ErrRateLimited) holds.
type RateLimitedError struct {
	Provider   string
	RetryAfter time.Duration
}

func (e *RateLimitedError) Error() string {
	return fmt.Sprintf("%s: rate limited, retry after %s", e.Provider, e.RetryAfter)
}

func (e *RateLimitedError) Is(target error) bool { return target == ErrRateLimited }

// SchemaError wraps a decode failure; errors.Is(err, ErrSchema) holds.
type SchemaError struct {
	Provider string
	Err      error
}

func (e *SchemaError) Error() string   { return e.Provider + ": schema: " + e.Err.Error() }
func (e *SchemaError) Unwrap() []error { return []error{ErrSchema, e.Err} }
