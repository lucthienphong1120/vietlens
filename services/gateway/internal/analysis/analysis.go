// Package analysis holds the pure logic behind the analysis pages (docs/13
// workstream E): filtering, sorting, paging and tier shaping of the desk and
// radar, the screener criteria, symbol search and fundamentals for So sánh mã.
// Store code loads the inputs from mkt.*; nothing here touches the database.
package analysis

import (
	"math"
	"strings"
	"time"
	"unicode"

	"github.com/horsemoon/gateway/internal/entitlement"

	"golang.org/x/text/runes"
	"golang.org/x/text/transform"
	"golang.org/x/text/unicode/norm"
)

// Row is one analysed symbol as apps/web's StockRow (lib/market/types.ts):
// verdict and phase are keys, stage is the Vietnamese label, prices in
// thousand đồng. The fundamentals below it are screener/compare inputs and are
// only serialised by ScreenRow.
type Row struct {
	Symbol      string     `json:"symbol"`
	Name        string     `json:"name"`
	Exchange    string     `json:"exchange"`
	Sector      string     `json:"sector"`
	SectorID    string     `json:"sectorId"`
	Phase       string     `json:"phase"`
	Price       float64    `json:"price"`
	Change      float64    `json:"change"`
	Stage       string     `json:"stage"`
	Verdict     string     `json:"verdict"`
	Convergence int        `json:"convergence"`
	Early       int        `json:"early"`
	VN30        bool       `json:"vn30"`
	VolX        float64    `json:"volX"`
	PivotDist   *float64   `json:"pivotDist"`
	Pivot       *float64   `json:"pivot"`
	RS          [2]float64 `json:"rs"`
	Scores      []int      `json:"scores"`
	// MissingScores: indexes into Scores with no analyst data (NULL); their 0 is a placeholder.
	MissingScores []int `json:"missingScores,omitempty"`

	PE               *float64 `json:"-"`
	PB               *float64 `json:"-"`
	ROE              *float64 `json:"-"`
	EPSG             *float64 `json:"-"` // EPS growth vs same quarter last year, %
	SectorForeignNet *float64 `json:"-"` // tỷ đồng, latest sector week
	// ICB codes at levels 1..3: a sector filter from the waves page (any level) matches them.
	ICB [3]string `json:"-"`

	// Live is a realtime snapshot newer than the last bar; WithLive decides per
	// tier whether it replaces Price/Change.
	Live *RTQuote `json:"-"`
	// Delayed is today's last 1-minute close that is at least QuoteDelay old: what a
	// tier without realtime quotes sees while the session runs.
	Delayed *RTQuote `json:"-"`
}

// Teaser is what Free sees of a non-VN30 row it has not opened today.
type Teaser struct {
	Symbol   string  `json:"symbol"`
	Name     string  `json:"name"`
	Exchange string  `json:"exchange"`
	Sector   string  `json:"sector"`
	Price    float64 `json:"price"`
	Change   float64 `json:"change"`
}

func (r Row) teaser() Teaser {
	return Teaser{Symbol: r.Symbol, Name: r.Name, Exchange: r.Exchange, Sector: r.Sector, Price: r.Price, Change: r.Change}
}

// Symbol is one listed symbol for search and quote validation.
type Symbol struct {
	Symbol   string `json:"symbol"`
	Name     string `json:"name"`
	Exchange string `json:"exchange"`
	Sector   string `json:"sector"`
	VN30     bool   `json:"vn30"`
}

var foldT = transform.Chain(norm.NFD, runes.Remove(runes.In(unicode.Mn)), norm.NFC)

// Fold lower-cases s, strips Vietnamese diacritics (đ → d) and collapses spaces,
// so "Hòa Phát" and "hoa phat" compare equal.
func Fold(s string) string {
	out, _, err := transform.String(foldT, strings.ToLower(s))
	if err != nil {
		out = strings.ToLower(s)
	}
	out = strings.NewReplacer("đ", "d", "Đ", "d").Replace(out)
	return strings.Join(strings.Fields(out), " ")
}

// RTQuote is a realtime snapshot (mkt.quotes_snapshot), prices in đồng.
type RTQuote struct {
	TS     time.Time
	Last   int64
	Ref    int64
	TotalV int64
}

// QuoteInput is one symbol's last EOD bar plus its realtime snapshot, if any.
type QuoteInput struct {
	Symbol, Name, Exchange, Sector string
	VN30                           bool
	D                              time.Time // last bar date
	Close, PrevClose, Volume       int64
	RT                             *RTQuote
	Delayed                        *RTQuote // see Row.Delayed
}

// Quote is the /quotes row: thousand đồng, change in %.
type Quote struct {
	Symbol   string    `json:"symbol"`
	Name     string    `json:"name"`
	Exchange string    `json:"exchange"`
	Sector   string    `json:"sector"`
	VN30     bool      `json:"vn30"`
	Price    float64   `json:"price"`
	Change   float64   `json:"change"`
	Ref      float64   `json:"ref"`
	Volume   int64     `json:"volume"`
	TS       time.Time `json:"ts"`
	Source   string    `json:"source"` // "eod" | "rt"
}

// PickQuote chooses the realtime snapshot (the store only attaches one newer
// than the last bar) over the EOD close when the tier may see it: tiers without realtime quotes see
// it only once it is QuoteDelay old (entitlements.yaml quote_delay_sec).
func PickQuote(in QuoteInput, e entitlement.Entitlements, now time.Time) Quote {
	q := Quote{Symbol: in.Symbol, Name: in.Name, Exchange: in.Exchange, Sector: in.Sector, VN30: in.VN30,
		Price: float64(in.Close) / 1000, Ref: float64(in.PrevClose) / 1000, Volume: in.Volume, TS: in.D, Source: "eod"}
	if in.PrevClose > 0 {
		q.Change = math.Round(float64(in.Close-in.PrevClose)/float64(in.PrevClose)*10000) / 100
	} else {
		q.Ref = q.Price
	}
	if rt := visibleQuote(in.RT, in.Delayed, e, now); rt != nil {
		q.Price, q.Ref, q.Volume, q.TS, q.Source = float64(rt.Last)/1000, float64(rt.Ref)/1000, rt.TotalV, rt.TS, "rt"
		q.Change = 0
		if rt.Ref > 0 {
			q.Change = math.Round(float64(rt.Last-rt.Ref)/float64(rt.Ref)*10000) / 100
		}
	}
	return q
}

// visibleQuote is the intraday quote tier e may see now: the live snapshot when the
// tier has realtime quotes or the snapshot is already QuoteDelay old, else the
// delayed 1-minute close; nil means "show the last daily close".
func visibleQuote(live, delayed *RTQuote, e entitlement.Entitlements, now time.Time) *RTQuote {
	if live != nil && live.Last > 0 && (e.RealtimeQuotes || !live.TS.After(now.Add(-e.QuoteDelay))) {
		return live
	}
	if !e.RealtimeQuotes && delayed != nil && delayed.Last > 0 && !delayed.TS.After(now.Add(-e.QuoteDelay)) {
		return delayed
	}
	return nil
}

// WithLive returns rows with Price/Change taken from Live where e may see it.
// rows is shared (cached) and never modified.
func WithLive(rows []Row, e entitlement.Entitlements, now time.Time) []Row {
	out := make([]Row, len(rows))
	for i, r := range rows {
		out[i] = r
		lv := visibleQuote(r.Live, r.Delayed, e, now)
		if lv == nil {
			continue
		}
		out[i].Price = float64(lv.Last) / 1000
		out[i].Change = 0
		if lv.Ref > 0 {
			out[i].Change = math.Round(float64(lv.Last-lv.Ref)/float64(lv.Ref)*10000) / 100
		}
	}
	return out
}
