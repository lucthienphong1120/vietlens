// Package ssi is the SSI FastConnect Data V3 adapter (docs/08-api-providers.md §2):
// secondary realtime stream and official EOD / corporate actions.
//
// TODO(S3): token from /api/v3/auth/token; all numbers arrive as strings and
// dates as YYYY/MM/DD; corporateActions spans ≤ 5 days per request; read
// X-RATELIMIT-* headers to tune the limiter. Weekly keep-alive (90-day suspension).
package ssi

import (
	"context"
	"time"

	"github.com/horsemoon/gateway/internal/domain"
	"github.com/horsemoon/gateway/internal/provider"
)

const (
	Name      = "ssi"
	AuthURL   = "https://api.ssi.com.vn/api/v3/auth/token"
	DataBase  = "https://api.ssi.com.vn/api/v3/data/"
	StreamURL = "wss://stream.ssi.com.vn"
)

type Config struct {
	APIKey    string
	APISecret string
}

type Adapter struct{ cfg Config }

var (
	_ provider.QuoteProvider  = (*Adapter)(nil)
	_ provider.BarsProvider   = (*Adapter)(nil)
	_ provider.StreamProvider = (*Adapter)(nil)
)

func New(cfg Config) *Adapter { return &Adapter{cfg: cfg} }

func (a *Adapter) Name() string { return Name }

func (a *Adapter) Quotes(context.Context, []string) ([]domain.Quote, error) {
	return nil, provider.ErrNotImplemented
}

func (a *Adapter) DailyBars(context.Context, string, time.Time, time.Time) ([]domain.Bar, error) {
	return nil, provider.ErrNotImplemented
}

func (a *Adapter) Subscribe(context.Context, []string, chan<- domain.Tick) error {
	return provider.ErrNotImplemented
}
