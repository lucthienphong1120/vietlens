// Package vci is a clean-room adapter for the Vietcap (VCI) internal web API
// (docs/08-api-providers.md §3.3). Not vnstock: no code or mappings copied.
//
// TODO(S3): send Referer/Origin; fetch /priceboard cookie before finance
// calls; 403 with an HTML body → provider.ErrBlocked; self-limit ≤ 1 req/s.
package vci

import (
	"context"
	"time"

	"github.com/horsemoon/gateway/internal/domain"
	"github.com/horsemoon/gateway/internal/provider"
)

const (
	Name    = "vci"
	Origin  = "https://trading.vietcap.com.vn/"
	BaseURL = "https://trading.vietcap.com.vn/api"
)

type Config struct {
	UserAgent string
}

type Adapter struct{ cfg Config }

var (
	_ provider.QuoteProvider = (*Adapter)(nil)
	_ provider.BarsProvider  = (*Adapter)(nil)
)

func New(cfg Config) *Adapter { return &Adapter{cfg: cfg} }

func (a *Adapter) Name() string { return Name }

func (a *Adapter) Quotes(context.Context, []string) ([]domain.Quote, error) {
	return nil, provider.ErrNotImplemented
}

func (a *Adapter) DailyBars(context.Context, string, time.Time, time.Time) ([]domain.Bar, error) {
	return nil, provider.ErrNotImplemented
}
