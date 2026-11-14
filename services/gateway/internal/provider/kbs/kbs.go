// Package kbs is a clean-room adapter for the KB Securities internal web API
// (docs/08-api-providers.md §3.3). Not vnstock: no code or mappings copied.
//
// TODO(S3): dates are DD-MM-YYYY; price board via POST /stock/iss; finance
// is paginated (/stock/finance-info); self-limit ≤ 1 req/s.
package kbs

import (
	"context"
	"time"

	"github.com/horsemoon/gateway/internal/domain"
	"github.com/horsemoon/gateway/internal/provider"
)

const (
	Name    = "kbs"
	BaseURL = "https://kbbuddywts.kbsec.com.vn/iis-server/investment"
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
