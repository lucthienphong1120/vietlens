// Package entitlement maps a tier to flags and limits, and applies them to
// views. The tier is *decided* by apps/web (subscription) and arrives in the
// signed internal token; the gateway only *applies* it (docs/06-upgrade-plan.md §2).
//
// Code checks entitlements, never tier names (docs/01-product-spec.md §4.3).
// Values mirror packages/contracts/entitlements.yaml until codegen lands.
package entitlement

import (
	"fmt"
	"time"
)

type Tier string

const (
	Free Tier = "free"
	Pro  Tier = "pro"
	Max  Tier = "max"
	Team Tier = "team"
)

// Tiers lists tiers from lowest to highest; used to find the upgrade target.
func Tiers() []Tier { return []Tier{Free, Pro, Max, Team} }

func ParseTier(s string) (Tier, error) {
	switch t := Tier(s); t {
	case Free, Pro, Max, Team:
		return t, nil
	}
	return "", fmt.Errorf("entitlement: unknown tier %q", s)
}

// Entitlements are the flags and limits of one tier. -1 means unlimited.
type Entitlements struct {
	Tier                Tier
	RealtimeQuotes      bool
	QuoteDelay          time.Duration
	RadarLimit          int
	RadarRefresh        time.Duration
	AlertsMax           int
	AlertChannels       []string
	WatchlistMaxSymbols int
	DeskAllSymbols      bool // false = VN30 + DeskExtraPerDay symbols/day
	DeskExtraPerDay     int  // non-VN30 symbols a day when !DeskAllSymbols (counted by web)
	CompareMax          int  // symbols in So sánh mã; 0 = locked
	ScreenerSaved       int  // saved screens
	SectorForeignFlows  bool // per-sector foreign net flows (sector_flows.foreign)
	ChartHistoryYears   int
	IntradayBars        bool
	FinancialsQuarters  int
	TradePlanVisible    bool
	FullAnalystDetail   bool
	SectorLevel         int
	SectorTailWeeks     int
	// Market pages (workstream D): news.delay_sec, news.impact_filter,
	// regime.exposure, regime.history, sector_flows(.foreign), macro.sector_links.
	NewsDelay          time.Duration
	NewsImpactFilter   bool
	RegimeExposure     bool
	RegimeHistory      bool
	SectorFlows        bool // tự doanh by sector (Pro+)
	SectorFlowsForeign bool // khối ngoại by sector (Max)
	MacroSectorLinks   bool
	BoardDepth         bool   // price_board.depth: bid/ask levels on the price board
	Backtest           string // backtest: none | stats | custom (factor results; custom enqueues jobs)
}

var table = map[Tier]Entitlements{
	Free: {
		Tier: Free, QuoteDelay: 15 * time.Minute,
		RadarLimit: 10, RadarRefresh: 24 * time.Hour, DeskExtraPerDay: 5,
		AlertsMax: 3, AlertChannels: []string{"email"},
		WatchlistMaxSymbols: 12, ChartHistoryYears: 1, FinancialsQuarters: 4,
		SectorLevel: 1, SectorTailWeeks: 0,
		NewsDelay: time.Hour, Backtest: "none",
	},
	Pro: {
		Tier: Pro, RealtimeQuotes: true,
		RadarLimit: -1, RadarRefresh: 15 * time.Minute,
		AlertsMax: 30, AlertChannels: []string{"email", "telegram", "push"},
		WatchlistMaxSymbols: -1, DeskAllSymbols: true, DeskExtraPerDay: -1, ChartHistoryYears: 10, FinancialsQuarters: 20,
		CompareMax: 2, ScreenerSaved: 3,
		TradePlanVisible: true, FullAnalystDetail: true, SectorLevel: 2, SectorTailWeeks: 4,
		RegimeExposure: true, SectorFlows: true, Backtest: "stats",
	},
	Max: {
		Tier: Max, RealtimeQuotes: true,
		RadarLimit: -1, RadarRefresh: time.Minute,
		AlertsMax: 200, AlertChannels: []string{"email", "telegram", "push", "zalo", "webhook"},
		WatchlistMaxSymbols: -1, DeskAllSymbols: true, DeskExtraPerDay: -1, ChartHistoryYears: 10, IntradayBars: true,
		CompareMax: 4, ScreenerSaved: 30, SectorForeignFlows: true,
		FinancialsQuarters: 40, TradePlanVisible: true, FullAnalystDetail: true, SectorLevel: 3, SectorTailWeeks: 12,
		NewsImpactFilter: true, RegimeExposure: true, RegimeHistory: true, SectorFlows: true, SectorFlowsForeign: true, MacroSectorLinks: true,
		BoardDepth: true, Backtest: "custom",
	},
}

func init() {
	team := table[Max]
	team.Tier = Team
	table[Team] = team
}

// For returns the entitlements of t; unknown tiers get Free (fail closed).
func For(t Tier) Entitlements {
	if e, ok := table[t]; ok {
		return e
	}
	return table[Free]
}

// UpgradeFor returns the lowest tier satisfying has, or "" if none does.
func UpgradeFor(has func(Entitlements) bool) Tier {
	for _, t := range Tiers() {
		if has(For(t)) {
			return t
		}
	}
	return ""
}
