package domain

import (
	"bytes"
	"encoding/json"
	"time"
)

// Freshness is the badge the UI renders from meta (contracts/canonical/meta.schema.json).
type Freshness string

const (
	FreshRealtime  Freshness = "realtime"
	FreshDelayed   Freshness = "delayed"
	FreshDelayed15 Freshness = "delayed15"
	FreshClosed    Freshness = "closed"
	FreshDown      Freshness = "down"
)

// Meta accompanies every gateway response (docs/03-data-gateway.md §4.4).
type Meta struct {
	Freshness Freshness `json:"freshness"`
	AsOf      time.Time `json:"asOf"`
	Source    string    `json:"source"`
	Missing   []string  `json:"missing"`
}

// Envelope is the wire shape of every /internal/v1 response.
type Envelope[T any] struct {
	Data T    `json:"data"`
	Meta Meta `json:"meta"`
}

// Locked replaces a value the caller's tier may not see (contracts/canonical/locked.schema.json).
type Locked struct {
	Locked  bool   `json:"locked"`
	Upgrade string `json:"upgrade,omitempty"`
}

// Lockable holds either a value or a Locked marker. It marshals to the bare
// value, or to {"locked":true,"upgrade":"…"} — never both, so real numbers do
// not leak to tiers that cannot see them (docs/01-product-spec.md §4.3).
type Lockable[T any] struct {
	Value   T
	Locked  bool
	Upgrade string
}

func Open[T any](v T) Lockable[T] { return Lockable[T]{Value: v} }

// Lock returns a locked value with the zero T, discarding the real one.
func (l Lockable[T]) Lock(upgrade string) Lockable[T] {
	return Lockable[T]{Locked: true, Upgrade: upgrade}
}

func (l Lockable[T]) MarshalJSON() ([]byte, error) {
	if l.Locked {
		return json.Marshal(Locked{Locked: true, Upgrade: l.Upgrade})
	}
	return json.Marshal(l.Value)
}

func (l *Lockable[T]) UnmarshalJSON(b []byte) error {
	if bytes.HasPrefix(bytes.TrimSpace(b), []byte("{")) {
		var lk Locked
		if err := json.Unmarshal(b, &lk); err == nil && lk.Locked {
			*l = Lockable[T]{Locked: true, Upgrade: lk.Upgrade}
			return nil
		}
	}
	*l = Lockable[T]{}
	return json.Unmarshal(b, &l.Value)
}

// --- View models (UI-shaped, Vietnamese labels; mirror apps/web/src/data fixtures) ---

// StockRow is one row of the analysis desk (contracts/canonical/stock-row.schema.json).
// Prices are in thousand đồng as displayed (34.85), unlike canonical Quote.
type StockRow struct {
	Symbol         string    `json:"symbol"`
	Name           string    `json:"name"`
	Exchange       Exchange  `json:"exchange"`
	Sector         string    `json:"sector"`
	Phase          string    `json:"phase"`
	Price          float64   `json:"price"`
	Change         float64   `json:"change"`
	Scores         []int     `json:"scores"`
	Stage          string    `json:"stage"`
	Convergence    int       `json:"convergence"`
	Verdict        string    `json:"verdict"`
	VN30           bool      `json:"vn30"`
	EarlyScore     int       `json:"earlyScore"`
	Pivot          *float64  `json:"pivot"`
	RelativeVolume *float64  `json:"relativeVolume"`
	RS             []float64 `json:"rs"`
	Volume         string    `json:"volume"`
	SectorID       string    `json:"sectorId,omitempty"`
	PivotPrice     *float64  `json:"pivotPrice,omitempty"` // thousand đồng; Pivot is the % distance
	// MissingScores: indexes into Scores whose analyst had no data (NULL in
	// scores_daily); their 0 is a placeholder, never a score.
	MissingScores []int `json:"missingScores,omitempty"`
}

type Lead struct {
	Title    string   `json:"title"`
	Points   []string `json:"points"`
	Conflict string   `json:"conflict"`
}

type PlanItem struct {
	Label string `json:"label"`
	Value string `json:"value"`
}

type AnalystView struct {
	Key     string   `json:"key,omitempty"` // tech | fund | flow | macro | news | risk
	Title   string   `json:"title"`
	Role    string   `json:"role"`
	Score   int      `json:"score"`
	Summary string   `json:"summary"`
	Points  []string `json:"points,omitempty"`
	Locked  bool     `json:"locked,omitempty"`
	NoScore bool     `json:"noScore,omitempty"` // analyst had no data: Score is not a score
}

type Metric struct {
	Label string `json:"label"`
	Value string `json:"value"`
}

type Detail struct {
	Title      string   `json:"title"`
	Eyebrow    string   `json:"eyebrow"`
	Metrics    []Metric `json:"metrics"`
	Paragraphs []string `json:"paragraphs"`
	Points     []string `json:"points"`
}

// StockView is the stock detail screen (contracts/canonical/stock-view.schema.json).
type StockView struct {
	StockRow
	Lead     Lead                 `json:"lead"`
	Plan     Lockable[[]PlanItem] `json:"plan"`
	Guidance string               `json:"guidance"`
	Analysts []AnalystView        `json:"analysts"`
	Details  []Detail             `json:"details"`
	// QuotaLocked: a Free viewer's daily non-VN30 views are spent, so the
	// analysis blocks were dropped (bff access=teaser).
	QuotaLocked bool `json:"quotaLocked,omitempty"`
}

// FlowDay is one session of net foreign / proprietary trading, tỷ đồng.
type FlowDay struct {
	D       string  `json:"d"` // dd/mm
	Foreign float64 `json:"foreign"`
	Prop    float64 `json:"prop"`
}

type Profile struct {
	Overview    string `json:"overview"`
	Website     string `json:"website"`
	Established string `json:"established"` // dd/mm/yyyy, "" when unknown
	Employees   int    `json:"employees"`
}

type Holder struct {
	Name string  `json:"name"`
	Type string  `json:"type"`
	Pct  float64 `json:"pct"`
	Chg  float64 `json:"chg"`
}

type CorpAction struct {
	Date   string `json:"date"` // dd/mm/yyyy
	Type   string `json:"type"`
	Detail string `json:"detail"`
	Status string `json:"status"`
}

// Company is the stock page's profile, major holders and corporate actions.
type Company struct {
	Profile *Profile     `json:"profile"`
	Holders []Holder     `json:"holders"`
	Actions []CorpAction `json:"actions"`
}

// StockNews is a news item related to one symbol (summary only, link to source).
type StockNews struct {
	Slug        string    `json:"slug"`
	Title       string    `json:"title"`
	Summary     string    `json:"summary"`
	Sentiment   string    `json:"sentiment"` // pos | neu | neg
	Category    string    `json:"category"`
	Impact      string    `json:"impact"`
	PublishedAt time.Time `json:"publishedAt"`
	Source      string    `json:"source"`
	URL         string    `json:"url"`
	Symbols     []string  `json:"symbols"`
}

// SectorWave is one RRG point (contracts/canonical/sector-wave.schema.json).
type SectorWave struct {
	Name             string  `json:"name"`
	Phase            string  `json:"phase"`
	RelativeStrength float64 `json:"relativeStrength"`
	Momentum         float64 `json:"momentum"`
	Score            int     `json:"score"`
}

type IndexQuote struct {
	Code      string  `json:"code"`
	Label     string  `json:"label"`
	Value     float64 `json:"value"`
	Change    float64 `json:"change"`
	ChangePct float64 `json:"changePct"`
}

// RegimeView is contracts/canonical/market-regime.schema.json.
type RegimeView struct {
	State            Regime   `json:"state"`
	Label            string   `json:"label"`
	ExposurePct      int      `json:"exposurePct"`
	DistributionDays int      `json:"distributionDays"`
	Breadth          float64  `json:"breadth"`
	Rationale        []string `json:"rationale"`
}

// Overview is the dashboard home screen.
type Overview struct {
	Indices []IndexQuote `json:"indices"`
	Regime  RegimeView   `json:"regime"`
	Sectors []SectorWave `json:"sectors"`
	Ideas   []StockRow   `json:"ideas"`
}

// BarsColumnar is the chart payload as parallel arrays, adjusted prices in đồng
// (contracts/canonical/bars-columnar.schema.json). All slices share one length.
type BarsColumnar struct {
	Symbol string   `json:"symbol"`
	TF     string   `json:"tf"`
	T      []string `json:"t"`
	O      []int64  `json:"o"`
	H      []int64  `json:"h"`
	L      []int64  `json:"l"`
	C      []int64  `json:"c"`
	V      []int64  `json:"v"`
}
