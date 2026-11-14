package aggregator

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"testing"
	"time"

	"github.com/horsemoon/gateway/internal/domain"
	"github.com/horsemoon/gateway/internal/provider"
	"github.com/horsemoon/gateway/internal/provider/dnse"
	"github.com/horsemoon/gateway/internal/resilience"
)

type fakeQuotes struct {
	name  string
	err   error
	calls int
}

func (f *fakeQuotes) Name() string { return f.name }
func (f *fakeQuotes) Quotes(_ context.Context, syms []string) ([]domain.Quote, error) {
	f.calls++
	if f.err != nil {
		return nil, f.err
	}
	return []domain.Quote{{Symbol: syms[0], Last: 28450}}, nil
}

var quiet = slog.New(slog.NewTextHandler(io.Discard, nil))

func TestFallbackChain(t *testing.T) {
	primary := &fakeQuotes{name: "ssi", err: provider.ErrRetryable}
	secondary := &fakeQuotes{name: "vci"}
	a := New(provider.Registry{Quotes: []provider.QuoteProvider{dnse.New(dnse.Config{}), primary, secondary}}, quiet)

	qs, src, degraded, err := a.Quotes(context.Background(), []string{"HPG"})
	if err != nil || src != "vci" || !degraded || qs[0].Last != 28450 {
		t.Fatalf("got %v %q %v %v", qs, src, degraded, err)
	}
	// The unimplemented DNSE stub must not count against its breaker.
	if a.Breaker("dnse", "quotes").Counts().TotalFailures != 0 {
		t.Error("ErrNotImplemented must not be a health failure")
	}
}

func TestSchemaDriftTripsImmediately(t *testing.T) {
	bad := &fakeQuotes{name: "vci", err: &provider.SchemaError{Provider: "vci", Err: errors.New("unexpected field")}}
	good := &fakeQuotes{name: "kbs"}
	a := New(provider.Registry{Quotes: []provider.QuoteProvider{bad, good}}, quiet)

	_, _, _, _ = a.Quotes(context.Background(), []string{"FPT"})
	if a.Breaker("vci", "quotes").State() != resilience.StateOpen {
		t.Fatal("schema drift must open the breaker at once")
	}
	_, src, _, _ := a.Quotes(context.Background(), []string{"FPT"})
	if bad.calls != 1 || src != "kbs" {
		t.Fatalf("open breaker must be skipped: calls=%d src=%s", bad.calls, src)
	}
}

func TestAllProvidersDown(t *testing.T) {
	a := New(provider.Registry{Quotes: []provider.QuoteProvider{
		&fakeQuotes{name: "ssi", err: provider.ErrBlocked},
		&fakeQuotes{name: "vci", err: &provider.RateLimitedError{Provider: "vci", RetryAfter: time.Minute}},
	}}, quiet)
	_, _, _, err := a.Quotes(context.Background(), []string{"VNM"})
	var down *AllProvidersDownError
	if !errors.As(err, &down) || len(down.Errs) != 2 || !errors.Is(err, provider.ErrRateLimited) {
		t.Fatalf("got %v", err)
	}
}

func TestUntilICTMidnight(t *testing.T) {
	now := time.Date(2026, 11, 7, 16, 30, 0, 0, time.UTC) // 23:30 ICT
	if d := untilICTMidnight(now); d != 30*time.Minute {
		t.Fatalf("got %s", d)
	}
}
