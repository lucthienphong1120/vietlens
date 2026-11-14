// Package dnse is the DNSE LightSpeed API V2 adapter (docs/08-api-providers.md §1):
// primary realtime source over WebSocket, REST for OHLC and latest trades.
//
// TODO(S5): WS client — HMAC auth after `welcome` within 30s, pool ≤ 10
// connections sized from auth_success.rate_limit.subscriptions_max, 7h50
// make-before-break rotation, ping every 25s, msgpack decoding.
package dnse

import (
	"context"
	"time"

	"github.com/horsemoon/gateway/internal/domain"
	"github.com/horsemoon/gateway/internal/provider"
)

const (
	Name         = "dnse"
	RESTBase     = "https://openapi.dnse.com.vn"
	StreamURL    = "wss://ws-openapi.dnse.com.vn/v1/stream?encoding=msgpack"
	MaxClockSkew = time.Minute // `Date` header tolerance; keep NTP in sync
)

// Config holds company-account credentials from the secret store.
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
