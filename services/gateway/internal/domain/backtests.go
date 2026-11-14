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
