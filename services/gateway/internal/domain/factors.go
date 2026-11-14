package domain

import (
	"encoding/json"
	"time"
)

// FactorMetric is the newest validation of a factor at one horizon (mkt.factor_metrics).
// Ratios are decimals 0-1; nil = not computable, never 0. Dates are "YYYY-MM-DD".
type FactorMetric struct {
	Horizon     int       `json:"horizon"`
	WindowStart string    `json:"windowStart"`
	WindowEnd   string    `json:"windowEnd"`
	IC          *float64  `json:"ic"`
	RankIC      *float64  `json:"rankIc"`
	ICIR        *float64  `json:"icir"`
	RankICIR    *float64  `json:"rankIcir"`
	Hit         *float64  `json:"hit"`
	Coverage    *float64  `json:"coverage"`
	Turnover    *float64  `json:"turnover"`
	NDays       *int      `json:"nDays"`
	Direction   int       `json:"direction"`
	Accepted    bool      `json:"accepted"`
	ValidatedAt time.Time `json:"validatedAt"`
}

// Factor is one row of the factor library with its latest metric per horizon (ordered by horizon).
type Factor struct {
	Name       string         `json:"name"`
	Expression string         `json:"expression"`
	Source     string         `json:"source"`
	Status     string         `json:"status"`
	Metrics    []FactorMetric `json:"metrics"`
}

// FactorIC is the per-session IC series of one factor at one horizon, as aligned columns.
type FactorIC struct {
	Name    string     `json:"name"`
	Horizon int        `json:"horizon"`
	D       []string   `json:"d"`
	IC      []*float64 `json:"ic"`
	RankIC  []*float64 `json:"rankIc"`
}

// EnsembleMember is a factor in the ensemble of the latest session.
type EnsembleMember struct {
	Horizon     int      `json:"horizon"`
	Factor      string   `json:"factor"`
	Weight      float64  `json:"weight"`
	Direction   int      `json:"direction"`
	Suitability *float64 `json:"suitability"`
	RankICIR    *float64 `json:"rankIcir"`
}

// MarketInfo is the market regime row of the latest session.
type MarketInfo struct {
	D           string   `json:"d"`
	Trend       *float64 `json:"trend"`
	Volatility  *float64 `json:"volatility"`
	Correlation *float64 `json:"correlation"`
	Breadth     *float64 `json:"breadth"`
	RegimeState *string  `json:"regimeState"`
	ExposurePct *int     `json:"exposurePct"`
}

// CycleSummary is the latest factor cycle. It never carries the error text.
type CycleSummary struct {
	D           string          `json:"d"`
	Status      string          `json:"status"`
	RegimeState *string         `json:"regimeState"`
	ExposurePct *int            `json:"exposurePct"`
	Choice      json.RawMessage `json:"choice"`
	Book        json.RawMessage `json:"book"`
	Feedback    json.RawMessage `json:"feedback"`
	StartedAt   time.Time       `json:"startedAt"`
	FinishedAt  *time.Time      `json:"finishedAt"`
}

// EnsembleView is the current ensemble with its market info and latest cycle; a missing part is nil/empty.
type EnsembleView struct {
	D       *string          `json:"d"` // the members' session date; nil without members (it can be older than the cycle)
	Members []EnsembleMember `json:"members"`
	Market  *MarketInfo      `json:"market"`
	Cycle   *CycleSummary    `json:"cycle"`
}
