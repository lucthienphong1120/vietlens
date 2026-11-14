package analysis

// Ranking and summaries of the three screens (plan Assumptions 13–16, docs/14 §1–§3). Pure:
// the input is the tier's ScrPool, every list in the result is non-nil.

import (
	"math"
	"sort"
)

const (
	perfTop   = 20
	accCap    = 100
	bounceTop = 50
)

// ScrSector is one row of a sector table; Avg is omitted where the screen has none.
type ScrSector struct {
	ID   string   `json:"id"`
	Name string   `json:"name"`
	N    int      `json:"n"`
	Avg  *float64 `json:"avg,omitempty"`
}

type ScrBreadth struct {
	N        int      `json:"n"`
	Up       int      `json:"up"`
	Median   *float64 `json:"median"`
	WithCeil int      `json:"withCeil"`
}

type PerfRow struct {
	ScrRow
	Spark []float64 `json:"spark"`
}

type PerfResult struct {
	Period     string      `json:"period"`
	By         string      `json:"by"`
	Items      []PerfRow   `json:"items"`
	Breadth    ScrBreadth  `json:"breadth"`
	Sectors    []ScrSector `json:"sectors"`
	Total      int         `json:"total"`
	Thin       int         `json:"thin"`
	LockedRest int         `json:"lockedRest"`
	Universe   int         `json:"universe"`
	Intraday   bool        `json:"intraday"`
}

type AccBox struct {
	N     int     `json:"n"`
	From  string  `json:"from"`
	HH    float64 `json:"hh"`
	LL    float64 `json:"ll"`
	Width float64 `json:"width"`
	Found bool    `json:"found"`
}

type AccChecks struct {
	Box   bool `json:"box"`
	ER    bool `json:"er"`
	Vol   bool `json:"vol"`
	Fails bool `json:"fails"`
}

type AccRow struct {
	ScrRow
	Box      AccBox    `json:"box"`
	ER       float64   `json:"er"`
	VolBoost *float64  `json:"volBoost"`
	CMF      *float64  `json:"cmf"`
	UDV      *float64  `json:"udv"`
	FailsUp  []string  `json:"failsUp"`
	FailsDn  []string  `json:"failsDn"`
	Pre60    *float64  `json:"pre60"`
	Trigger  float64   `json:"trigger"`
	Pos      float64   `json:"pos"`
	Checks   AccChecks `json:"checks"`
}

type AccResult struct {
	Group  string   `json:"group"`
	Sort   string   `json:"sort"`
	Items  []AccRow `json:"items"`
	Counts struct {
		Pass int `json:"pass"`
		Near int `json:"near"`
	} `json:"counts"`
	Overview struct {
		NearTop int  `json:"nearTop"`
		AvgN    *int `json:"avgN"`
	} `json:"overview"`
	Sectors    []ScrSector `json:"sectors"`
	Total      int         `json:"total"`
	Thin       int         `json:"thin"`
	LockedRest int         `json:"lockedRest"`
	Universe   int         `json:"universe"`
	Intraday   bool        `json:"intraday"`
}

type ScrTri struct {
	W1 *float64 `json:"w1"`
	M1 *float64 `json:"m1"`
	M3 *float64 `json:"m3"`
}

type ScrSupport struct {
	Level   float64 `json:"level"`
	Kind    string  `json:"kind"`
	Touches *int    `json:"touches"`
	Dist    float64 `json:"dist"`
}

type BounceRow struct {
	ScrRow
	Dip       ScrTri      `json:"dip"`
	Bounce    ScrTri      `json:"bounce"`
	Pos       ScrTri      `json:"pos"`
	Support   *ScrSupport `json:"support"`
	Swings    []float64   `json:"swings"`
	Strength  *float64    `json:"strength"`
	CloseLoc  *float64    `json:"closeLoc"`
	RSI       *float64    `json:"rsi"`
	MA50      *float64    `json:"ma50"`
	MA200     *float64    `json:"ma200"`
	MinL5     float64     `json:"minL5"`
	Downtrend bool        `json:"downtrend"`
}

type BouncePoint struct {
	Symbol    string  `json:"symbol"`
	Dip       float64 `json:"dip"`
	Bounce    float64 `json:"bounce"`
	Downtrend bool    `json:"downtrend"`
}

type BounceResult struct {
	Sort     string        `json:"sort"`
	Items    []BounceRow   `json:"items"`
	Points   []BouncePoint `json:"points"`
	Overview struct {
		N          int      `json:"n"`
		MedianDip  *float64 `json:"medianDip"`
		Dip8       int      `json:"dip8"`
		NearSup    int      `json:"nearSup"`
		BelowMa200 int      `json:"belowMa200"`
	} `json:"overview"`
	Sectors       []ScrSector `json:"sectors"`
	LockedSymbols []string    `json:"lockedSymbols"`
	Total         int         `json:"total"`
	Thin          int         `json:"thin"`
	LockedRest    int         `json:"lockedRest"`
	Universe      int         `json:"universe"`
	Intraday      bool        `json:"intraday"`
}

// keyed pairs a view with its sort key; nil sorts last.
type keyed struct {
	v   scrView
	key *float64
}

// rankKeyed sorts by key (desc or asc), nulls last; ties: value20 desc, then symbol.
func rankKeyed(ks []keyed, desc bool) {
	sort.SliceStable(ks, func(i, j int) bool {
		a, b := ks[i], ks[j]
		switch {
		case a.key == nil && b.key != nil:
			return false
		case a.key != nil && b.key == nil:
			return true
		case a.key != nil && *a.key != *b.key:
			return (*a.key > *b.key) == desc
		case a.v.Value20 != b.v.Value20:
			return a.v.Value20 > b.v.Value20
		}
		return a.v.Symbol < b.v.Symbol
	})
}

func intraday(vs []scrView) bool {
	for _, v := range vs {
		if v.Live {
			return true
		}
	}
	return false
}

// perfValue is the period's percent of a view, nil when the row has none.
func perfValue(r ScrRet, period string) *float64 {
	switch period {
	case "w1":
		return r.W1
	case "m1":
		return r.M1
	case "m3":
		return r.M3
	case "ytd":
		return r.YTD
	}
	return r.D1
}

// perfSessions is n of r_n / (σ63·√n).
func perfSessions(v scrView, period string) float64 {
	switch period {
	case "w1":
		return 5
	case "m1":
		return 21
	case "m3":
		return 63
	case "ytd":
		if v.in.YtdN != nil {
			return float64(*v.in.YtdN)
		}
		return 0
	}
	return 1
}

func median(xs []float64) *float64 {
	if len(xs) == 0 {
		return nil
	}
	s := append([]float64(nil), xs...)
	sort.Float64s(s)
	m := s[len(s)/2]
	if len(s)%2 == 0 {
		m = (s[len(s)/2-1] + m) / 2
	}
	return ptr(round2f(m))
}

// sectorTable groups views by sector with n and (when avg != nil) the mean of avg(v);
// views for which avg returns false are left out. sortFn orders the rows.
func sectorTable(vs []scrView, avg func(scrView) (float64, bool), withAvg bool, less func(a, b ScrSector) bool) []ScrSector {
	type acc struct {
		s   ScrSector
		sum float64
	}
	by := map[string]*acc{}
	for _, v := range vs {
		x, ok := avg(v)
		if !ok || v.SectorID == "" {
			continue
		}
		a := by[v.SectorID]
		if a == nil {
			a = &acc{s: ScrSector{ID: v.SectorID, Name: v.Sector}}
			by[v.SectorID] = a
		}
		a.s.N++
		a.sum += x
	}
	out := make([]ScrSector, 0, len(by))
	for _, a := range by {
		if withAvg {
			a.s.Avg = ptr(round2f(a.sum / float64(a.s.N)))
		}
		out = append(out, a.s)
	}
	sort.Slice(out, func(i, j int) bool {
		if less(out[i], out[j]) != less(out[j], out[i]) {
			return less(out[i], out[j])
		}
		return out[i].ID < out[j].ID
	})
	return out
}

// Perf ranks the pool by the period's return (or risk-adjusted) and summarises breadth and sectors.
func Perf(pool ScrPool, q ScrQuery) PerfResult {
	res := PerfResult{Period: q.Period, By: q.By, Items: []PerfRow{}, Thin: pool.Thin, LockedRest: pool.LockedRest,
		Universe: pool.Universe, Intraday: pool.Intraday}
	var ks []keyed
	var vals []float64
	for _, v := range pool.Views {
		r := perfValue(v.Ret, q.Period)
		if r == nil {
			continue
		}
		key := r
		if q.By == "risk" {
			key = nil
			if s := v.in.Sigma63; s != nil && *s > 0 {
				key = ptr(*r / (*s * math.Sqrt(perfSessions(v, q.Period))))
			}
		}
		ks = append(ks, keyed{v, key})
		vals = append(vals, *r)
		res.Breadth.N++
		if *r > 0 {
			res.Breadth.Up++
		}
		if v.Ceil5 > 0 {
			res.Breadth.WithCeil++
		}
	}
	res.Total, res.Breadth.Median = len(ks), median(vals)
	rankKeyed(ks, true)
	for i := 0; i < len(ks) && i < perfTop; i++ {
		res.Items = append(res.Items, PerfRow{ScrRow: ks[i].v.ScrRow, Spark: ks[i].v.Spark})
	}
	res.Sectors = sectorTable(pool.PreSector, func(v scrView) (float64, bool) {
		r := perfValue(v.Ret, q.Period)
		if r == nil {
			return 0, false
		}
		return *r, true
	}, true, func(a, b ScrSector) bool { return *a.Avg > *b.Avg })
	return res
}

// accPos is the price's place in the box, 0..1 (docs/14 §2).
func accPos(v scrView) float64 {
	if v.BoxHH == nil || v.BoxLL == nil || *v.BoxHH <= *v.BoxLL {
		return 0
	}
	return round2f(math.Min(1, math.Max(0, (v.Price-*v.BoxLL)/(*v.BoxHH-*v.BoxLL))))
}

func accChecks(v scrView) int {
	n := 0
	for _, ok := range []bool{v.in.ChkBox, v.in.ChkER, v.in.ChkVol, v.in.ChkFails} {
		if ok {
			n++
		}
	}
	return n
}

func accRow(v scrView) AccRow {
	in := v.in
	r := AccRow{ScrRow: v.ScrRow, VolBoost: round2p(in.VolBoost), CMF: round2p(in.CMF), UDV: round2p(in.UDV),
		FailsUp: append([]string{}, in.FailsUp...), FailsDn: append([]string{}, in.FailsDn...),
		Pre60: pctP(in.Pre60), Pos: accPos(v), Checks: AccChecks{Box: in.ChkBox, ER: in.ChkER, Vol: in.ChkVol, Fails: in.ChkFails}}
	r.Box = AccBox{N: in.BoxN, Found: in.ChkBox}
	if in.BoxFrom != nil {
		r.Box.From = in.BoxFrom.Format("2006-01-02")
	}
	if v.BoxHH != nil && v.BoxLL != nil {
		r.Box.HH, r.Box.LL = *v.BoxHH, *v.BoxLL
	}
	if in.BoxWidth != nil {
		r.Box.Width = round2f(*in.BoxWidth * 100)
	}
	if in.ER != nil {
		r.ER = round2f(*in.ER)
	}
	if v.Trigger != nil {
		r.Trigger = *v.Trigger
	}
	return r
}

// Acc groups the pool by number of passed box checks (4 = pass, 3 = near) and sorts one group.
func Acc(pool ScrPool, q ScrQuery) AccResult {
	res := AccResult{Group: q.Group, Sort: q.Sort, Items: []AccRow{}, Thin: pool.Thin, LockedRest: pool.LockedRest,
		Universe: pool.Universe, Intraday: pool.Intraday}
	want := map[string]int{"pass": 4, "near": 3}[q.Group]
	var ks []keyed
	passN, passSum := 0, 0
	for _, v := range pool.Views {
		switch accChecks(v) {
		case 4:
			res.Counts.Pass++
			passN++
			passSum += v.in.BoxN
			if accPos(v) >= 0.8 {
				res.Overview.NearTop++
			}
		case 3:
			res.Counts.Near++
		}
		if accChecks(v) != want {
			continue
		}
		var key *float64
		switch q.Sort {
		case "top":
			key = ptr(accPos(v))
		case "vol":
			key = v.in.VolBoost
		default:
			key = ptr(float64(v.in.BoxN))
		}
		ks = append(ks, keyed{v, key})
	}
	if passN > 0 {
		res.Overview.AvgN = new(int)
		*res.Overview.AvgN = int(math.Round(float64(passSum) / float64(passN)))
	}
	res.Total = len(ks)
	rankKeyed(ks, true)
	for i := 0; i < len(ks) && i < accCap; i++ {
		res.Items = append(res.Items, accRow(ks[i].v))
	}
	res.Sectors = sectorTable(pool.PreSector, func(v scrView) (float64, bool) { return 0, accChecks(v) == want }, false,
		func(a, b ScrSector) bool { return a.N > b.N })
	return res
}

func downtrend(v scrView) bool {
	return v.MA200 != nil && v.MA50 != nil && v.Price < *v.MA200 && *v.MA50 < *v.MA200
}

func bounceSupport(v scrView) *ScrSupport {
	in := v.in
	if v.SupLevel == nil || in.SupKind == "" || in.SupDist == nil {
		return nil
	}
	return &ScrSupport{Level: *v.SupLevel, Kind: in.SupKind, Touches: in.SupTouches, Dist: round2f(*in.SupDist)}
}

func bounceRow(v scrView) BounceRow {
	in := v.in
	r := BounceRow{ScrRow: v.ScrRow, Support: bounceSupport(v), Swings: v.Swings,
		Dip:      ScrTri{pctP(in.Dip5), pctP(in.Dip21), pctP(in.Dip63)},
		Bounce:   ScrTri{pctP(in.Bounce5), pctP(in.Bounce21), pctP(in.Bounce63)},
		Pos:      ScrTri{round2p(in.Pos5), round2p(in.Pos21), round2p(in.Pos63)},
		Strength: round2p(in.BStrength), CloseLoc: round2p(in.CloseLoc), MA50: v.MA50, MA200: v.MA200, Downtrend: downtrend(v)}
	if in.RSI14 != nil {
		r.RSI = ptr(math.Round(*in.RSI14*10) / 10)
	}
	if v.MinL5 != nil {
		r.MinL5 = *v.MinL5
	}
	return r
}

// Bounce sorts the pool by dip, bounce strength or distance to support and summarises it.
func Bounce(pool ScrPool, q ScrQuery) BounceResult {
	res := BounceResult{Sort: q.Sort, Items: []BounceRow{}, Points: []BouncePoint{}, Thin: pool.Thin, LockedRest: pool.LockedRest,
		Universe: pool.Universe, Intraday: pool.Intraday, LockedSymbols: pool.LockedSymbols}
	var ks []keyed
	var dips []float64
	for _, v := range pool.Views {
		in := v.in
		dn, sup := downtrend(v), bounceSupport(v)
		res.Overview.N++
		if dn {
			res.Overview.BelowMa200++
		}
		if sup != nil && sup.Dist <= 1 {
			res.Overview.NearSup++
		}
		if d := pctP(in.Dip21); d != nil {
			dips = append(dips, *d)
			if *d <= -8 {
				res.Overview.Dip8++
			}
			if b := pctP(in.Bounce21); b != nil {
				res.Points = append(res.Points, BouncePoint{Symbol: v.Symbol, Dip: *d, Bounce: *b, Downtrend: dn})
			}
		}
		var key *float64
		switch q.Sort {
		case "strength":
			key = in.BStrength
		case "support":
			if sup != nil {
				key = &sup.Dist
			}
		default:
			key = pctP(in.Dip21)
		}
		ks = append(ks, keyed{v, key})
	}
	res.Total, res.Overview.MedianDip = len(ks), median(dips)
	rankKeyed(ks, q.Sort == "strength")
	for i := 0; i < len(ks) && i < bounceTop; i++ {
		res.Items = append(res.Items, bounceRow(ks[i].v))
	}
	res.Sectors = sectorTable(pool.PreSector, func(v scrView) (float64, bool) {
		d := pctP(v.in.Dip21)
		if d == nil {
			return 0, false
		}
		return *d, true
	}, true, func(a, b ScrSector) bool { return *a.Avg < *b.Avg })
	return res
}
