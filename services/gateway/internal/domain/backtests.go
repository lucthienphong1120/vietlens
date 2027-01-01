package domain

import (
	"encoding/json"
	"time"
)

// Backtest is a frozen stored portfolio backtest. Metrics and Config are the stored JSON as is.
type Backtest struct {
	ID                  int64           `json:"id"`
	Kind                string          `json:"kind"`
	UseRegime           bool            `json:"useRegime"`
	SuitabilitySessions int             `json:"suitabilitySessions"`
	WindowStart         string          `json:"windowStart"`
	WindowEnd           string          `json:"windowEnd"`
	Metrics             json.RawMessage `json:"metrics"`
	Config              json.RawMessage `json:"config"`
	CreatedAt           time.Time       `json:"createdAt"`
}

// BacktestNav is the NAV curve of one backtest as aligned columns (đồng); nil = not computable.
type BacktestNav struct {
	BacktestID int64      `json:"backtestId"`
	D          []string   `json:"d"`
	Nav        []float64  `json:"nav"`
	BenchNav   []*float64 `json:"benchNav"`
	EwNav      []*float64 `json:"ewNav"`
	Gross      []*float64 `json:"gross"`
	NNames     []*int     `json:"nNames"`
}

// VerdictPerformance is the newest stored track record of the verdicts early, entry and pullback
// (docs/10 §11). History: filling | complete | stalled.
type VerdictPerformance struct {
	History    string           `json:"history"`
	ComputedAt time.Time        `json:"computedAt"`
	TargetFrom string           `json:"targetFrom"`
	FilledTo   *string          `json:"filledTo"`
	ScoresFrom string           `json:"scoresFrom"`
	ScoresTo   string           `json:"scoresTo"`
	Rows       []VerdictOutcome `json:"rows"`
}

// VerdictOutcome is one verdict's simulated trades after costs; nil = no trades. Enough is false
// below 200 trades or 2 years of scores.
type VerdictOutcome struct {
	Verdict      string   `json:"verdict"`
	Trades       int      `json:"trades"`
	WinRate      *float64 `json:"winRate"`
	MeanR        *float64 `json:"meanR"`
	MeanSessions *float64 `json:"meanSessions"`
	Enough       bool     `json:"enough"`
}

// PaperLatest is the last paper-book day that has targets.
type PaperLatest struct {
	D        string          `json:"d"`
	Holdings json.RawMessage `json:"holdings"`
	Targets  json.RawMessage `json:"targets"`
	Orders   json.RawMessage `json:"orders"`
}

// PaperBook is the replayed paper book of one frozen walk-forward backtest, as aligned columns.
type PaperBook struct {
	BacktestID int64        `json:"backtestId"`
	UseRegime  bool         `json:"useRegime"`
	D          []string     `json:"d"`
	Nav        []float64    `json:"nav"`
	EwNav      []*float64   `json:"ewNav"`
	BenchNav   []*float64   `json:"benchNav"`
	Cash       []*float64   `json:"cash"`
	Gross      []*float64   `json:"gross"`
	NNames     []*int       `json:"nNames"`
	Latest     *PaperLatest `json:"latest"`
}
