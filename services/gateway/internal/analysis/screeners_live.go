package analysis

// Screener rows for Hiệu suất / Tích lũy / Hồi & Điều chỉnh (docs/14 §0.2–§3). The store hands
// over the latest mkt.screener_daily row of each symbol (prices in đồng, ratios as decimals,
// NULL as nil); scrLive merges the intraday quote the caller's tier may see (Assumptions 5–7, 10
// of the plan) and converts to the wire units.

import (
	"math"
	"time"

	"github.com/horsemoon/gateway/internal/entitlement"
)

var scrTZ = func() *time.Location {
	if l, err := time.LoadLocation("Asia/Ho_Chi_Minh"); err == nil {
		return l
	}
	return time.FixedZone("ICT", 7*3600)
}()

// ScrSwing is one merged swing-low zone: level in đồng, number of touches.
type ScrSwing struct {
	Level   int64 `json:"level"`
	Touches int   `json:"touches"`
}

// ScrInput is one screener_daily row joined with indicators_daily and the intraday data
// (store.ScreenerRows). Rows are cached and shared across tiers: never modified.
type ScrInput struct {
	Symbol, Name, Exchange, Sector, SectorID string
	VN30                                     bool
	D, BarD                                  time.Time // screener row date; the symbol's last ohlcv_daily bar
	C, Ref, Ceil, Floor                      int64
	R1, R5, R21, R63, RYTD                   *float64
	A5, A21, A63, YtdBase                    *int64
	YtdN                                     *int
	Sigma63                                  *float64
	Active20, Ceil5, Floor5                  int
	Locked3, BandBreach                      bool
	Spark                                    []int64
	BoxN                                     int
	BoxFrom                                  *time.Time
	BoxHH, BoxLL                             *int64
	BoxWidth, ER, VolBoost, CMF, UDV, Pre60  *float64
	FailsUp, FailsDn                         []string
	TrigUp                                   *int64
	ChkBox, ChkER, ChkVol, ChkFails          bool
	Dip5, Dip21, Dip63                       *float64
	Bounce5, Bounce21, Bounce63              *float64
	Pos5, Pos21, Pos63                       *float64
	Swings                                   []ScrSwing
	SupLevel                                 *int64
	SupKind                                  string
	SupTouches                               *int
	SupDist                                  *float64
	MinL5                                    *int64
	BStrength, CloseLoc                      *float64
	MA50, MA200                              *int64
	RSI14                                    *float64
	ATR14                                    *int64
	VolRatio20                               *float64
	Value20                                  float64 // đồng
	Live, Delayed                            *RTQuote
	SnapCeil, SnapFloor                      int64 // quotes_snapshot limits, 0 = unknown
	AskEmpty, BidEmpty                       bool  // the book has depth data and it sums to 0
	ExToday                                  bool  // adjusting corporate action with ex_date = today (VN)
}

// ScrRet is the period returns in percent; nil = not computable.
type ScrRet struct {
	D1  *float64 `json:"d1"`
	W1  *float64 `json:"w1"`
	M1  *float64 `json:"m1"`
	M3  *float64 `json:"m3"`
	YTD *float64 `json:"ytd"`
}

// ScrRow is the part of the wire row shared by the three screens. Prices are thousand đồng.
type ScrRow struct {
	Symbol     string   `json:"symbol"`
	Name       string   `json:"name"`
	Exchange   string   `json:"exchange"`
	Sector     string   `json:"sector"`
	SectorID   string   `json:"sectorId"`
	VN30       bool     `json:"vn30"`
	Price      float64  `json:"price"`
	Ref        float64  `json:"ref"`
	Ceil       float64  `json:"ceil"`
	Floor      float64  `json:"floor"`
	Live       bool     `json:"live"`
	Ret        ScrRet   `json:"ret"`
	AdjPending bool     `json:"adjPending"`
	Value20    float64  `json:"value20"` // tỷ đồng
	VolX       *float64 `json:"volX"`
	Ceil5      int      `json:"ceil5"`
	Floor5     int      `json:"floor5"`
	Locked     bool     `json:"locked"`
}

// scrView is a row after the live merge: the wire fields plus what the rankers need.
type scrView struct {
	ScrRow
	Spark                        []float64
	CeilLocked, FloorLocked      bool    // today's lock; only a tier that sees the live book
	F                            float64 // ex-date factor, 1 when none
	BoxHH, BoxLL, Trigger        *float64
	MA50, MA200, MinL5, SupLevel *float64
	Swings                       []float64
	in                           ScrInput
}

func round2f(v float64) float64 { return math.Round(v*100) / 100 }

func round2p(v *float64) *float64 {
	if v == nil {
		return nil
	}
	r := round2f(*v)
	return &r
}

// pctP is a stored decimal as a percent with 2 dp.
func pctP(v *float64) *float64 {
	if v == nil {
		return nil
	}
	r := round2f(*v * 100)
	return &r
}

func vnDay(t time.Time) string { return t.In(scrTZ).Format(time.DateOnly) }

// scrQuote is the intraday quote to merge, or nil for the EOD values (Assumption 7).
func scrQuote(in ScrInput, ent entitlement.Entitlements, now time.Time) *RTQuote {
	q := visibleQuote(in.Live, in.Delayed, ent, now)
	if q == nil && in.Live != nil && in.Live.Ref > 0 {
		// Today's snapshot but no visible trade: realtime tiers see no trade yet, delayed tiers
		// have no 1-minute bar ≥ QuoteDelay old (never judged by the snapshot TS, which book
		// events refresh). Either way the price is unchanged at the reference, like the board.
		q = &RTQuote{TS: in.Live.TS, Last: in.Live.Ref, Ref: in.Live.Ref}
	}
	if q == nil || q.Ref <= 0 || in.D.Format(time.DateOnly) != in.BarD.Format(time.DateOnly) ||
		vnDay(q.TS) <= in.BarD.Format(time.DateOnly) {
		return nil
	}
	return q
}

// scrLive applies the tier's view of the intraday quote to one screener row.
func scrLive(in ScrInput, ent entitlement.Entitlements, now time.Time) scrView {
	q := scrQuote(in, ent, now)
	v := scrView{F: 1, in: in}
	v.Symbol, v.Name, v.Exchange, v.Sector, v.SectorID, v.VN30 = in.Symbol, in.Name, in.Exchange, in.Sector, in.SectorID, in.VN30
	v.Value20 = round2f(in.Value20 / 1e9)
	v.VolX = round2p(in.VolRatio20)
	v.Ceil5, v.Floor5 = in.Ceil5, in.Floor5

	price, ref, ceil, floor := in.C, in.Ref, in.Ceil, in.Floor
	v.Ret = ScrRet{D1: pctP(in.R1), W1: pctP(in.R5), M1: pctP(in.R21), M3: pctP(in.R63), YTD: pctP(in.RYTD)}
	if q != nil {
		v.Live = true
		price, ref = q.Last, q.Ref
		if in.SnapCeil > 0 && in.SnapFloor > 0 {
			ceil, floor = in.SnapCeil, in.SnapFloor
		}
		v.scrLiveRet(in, q, now)
		// Today's lock needs the book, which only the snapshot itself carries.
		if ent.RealtimeQuotes && q == in.Live && in.SnapCeil > 0 {
			v.CeilLocked = q.Last >= in.SnapCeil && in.AskEmpty
			v.FloorLocked = q.Last <= in.SnapFloor && in.BidEmpty
		}
	}
	v.Locked = in.Locked3 || v.CeilLocked || v.FloorLocked
	v.Price, v.Ref, v.Ceil, v.Floor = kd(price), kd(ref), kd(ceil), kd(floor)

	f := v.F
	lvl := func(p *int64) *float64 {
		if p == nil {
			return nil
		}
		r := round2f(float64(*p) * f / 1000)
		return &r
	}
	v.BoxHH, v.BoxLL, v.Trigger, v.MA50, v.MA200, v.MinL5, v.SupLevel =
		lvl(in.BoxHH), lvl(in.BoxLL), lvl(in.TrigUp), lvl(in.MA50), lvl(in.MA200), lvl(in.MinL5), lvl(in.SupLevel)
	v.Swings = make([]float64, len(in.Swings))
	for i, s := range in.Swings {
		v.Swings[i] = *lvl(&s.Level)
	}

	src := in.Spark
	if q != nil && len(src) >= 21 {
		src = src[1:]
	}
	v.Spark = make([]float64, 0, len(src)+1)
	for _, c := range src {
		v.Spark = append(v.Spark, round2f(float64(c)*f/1000))
	}
	if q != nil {
		v.Spark = append(v.Spark, kd(price))
	}
	return v
}

// kd converts đồng to thousand đồng with 2 dp.
func kd(dong int64) float64 { return round2f(float64(dong) / 1000) }

// scrLiveRet sets the factor, adjPending and the live period returns (Assumptions 5–6).
func (v *scrView) scrLiveRet(in ScrInput, q *RTQuote, now time.Time) {
	last := float64(q.Last)
	v.Ret = ScrRet{D1: round2p(ptr((last/float64(q.Ref) - 1) * 100))}
	if in.Exchange != "UPCOM" && in.C > 0 {
		v.F = float64(q.Ref) / float64(in.C)
		if v.F > 1 && v.F <= 1.0005 {
			v.F = 1
		}
	}
	// A factor above 1 or under 0.3 is a data mismatch; UPCOM has no derivable factor.
	if v.F > 1 || v.F < 0.3 || (in.Exchange == "UPCOM" && in.ExToday) {
		v.F, v.AdjPending = 1, true
		return
	}
	from := func(eod *float64, anchor *int64) *float64 {
		if eod == nil || anchor == nil || *anchor == 0 {
			return nil
		}
		return round2p(ptr((last/(float64(*anchor)*v.F) - 1) * 100))
	}
	v.Ret.W1, v.Ret.M1, v.Ret.M3 = from(in.R5, in.A5), from(in.R21, in.A21), from(in.R63, in.A63)
	base := in.YtdBase
	if now.In(scrTZ).Year() > in.D.Year() {
		base = &in.C
	}
	v.Ret.YTD = from(in.RYTD, base)
}
