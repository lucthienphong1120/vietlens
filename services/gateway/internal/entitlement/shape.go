package entitlement

import (
	"slices"
	"time"

	"github.com/horsemoon/gateway/internal/domain"
)

// Shape cuts a stock view down to what e may see (docs/03-data-gateway.md §5.3).
// Locked parts are replaced by {locked:true, upgrade:<tier>} — the real values
// are dropped, not hidden. v is never mutated: cached views are shared.
func Shape(v domain.StockView, e Entitlements) domain.StockView {
	// Without a plan there is nothing to unlock: null tells the page to say why.
	if !e.TradePlanVisible && v.Plan.Value != nil {
		v.Plan = v.Plan.Lock(string(UpgradeFor(func(x Entitlements) bool { return x.TradePlanVisible })))
	}
	if !e.FullAnalystDetail {
		v.Analysts = slices.Clone(v.Analysts)
		for i := range v.Analysts {
			v.Analysts[i].Points = nil
			v.Analysts[i].Locked = true
		}
	}
	return v
}

// Freshness downgrades a data freshness to what e is entitled to: tiers
// without realtime quotes see realtime data as delayed.
func Freshness(f domain.Freshness, e Entitlements) domain.Freshness {
	if f != domain.FreshRealtime || e.RealtimeQuotes {
		return f
	}
	if e.QuoteDelay >= 15*time.Minute {
		return domain.FreshDelayed15
	}
	return domain.FreshDelayed
}
