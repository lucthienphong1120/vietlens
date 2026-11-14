package analysis

import (
	"math"
	"time"

	"github.com/horsemoon/gateway/internal/entitlement"
)

// One-sided trading cost per unit of turnover: 0.2% fee plus 0.1% slippage.
const (
	feeSide  = 0.002
	slipSide = 0.001
	// minCAGRWeeks is the shortest window whose annualised return is shown.
	minCAGRWeeks = 26
)

// Week is one rebalance date with the point-in-time rows scored on it.
type Week struct {
	D    string
	Rows []Row
}

// History is the input of Backtest. Weeks[k] is entered at Sessions[k] and
// marked at Sessions[k+1]; Close[sym][k] is the close at Sessions[k] (nil: no
// bar there, so the name cannot be bought) and Bench[k] the benchmark close
// there. Last[sym][k], when set, is the last close on or before Sessions[k]:
// where Close has no bar it is the price a halted or delisted name exits at.
type History struct {
	Weeks    []Week
	Close    map[string][]*float64
	Last     map[string][]*float64
	Bench    []float64
	Sessions []string
}

// Stats summarises one NAV curve; CAGR is nil under minCAGRWeeks.
type Stats struct {
	Total    float64  `json:"total"`
	CAGR     *float64 `json:"cagr"`
	MaxDD    float64  `json:"maxDD"`
	PosWeeks float64  `json:"posWeeks"`
}

// BacktestResult is columnar and starts at the first entry session with NAV
// 100 on both lines and no names held; entry k+1 is the mark of week k.
// Skipped counts name-weeks that passed but had no entry close.
type BacktestResult struct {
	D          []string  `json:"d"`
	Nav        []float64 `json:"nav"`
	BenchNav   []float64 `json:"benchNav"`
	NNames     []int     `json:"nNames"`
	Stats      Stats     `json:"stats"`
	BenchStats Stats     `json:"benchStats"`
	Weeks      int       `json:"weeks"`
	Skipped    int       `json:"skipped"`
	Locked     []string  `json:"locked"`
}

// at is the close at session i, nil when out of range or missing.
func at(cl []*float64, i int) *float64 {
	if i < len(cl) {
		return cl[i]
	}
	return nil
}

// exitClose is the price a held name is sold at on session i: its bar there,
// else its last close before, else the last stored close of any earlier session.
func exitClose(h History, sym string, i int) (float64, bool) {
	if p := at(h.Close[sym], i); p != nil {
		return *p, true
	}
	if p := at(h.Last[sym], i); p != nil {
		return *p, true
	}
	for ; i >= 0; i-- {
		if p := at(h.Close[sym], i); p != nil {
			return *p, true
		}
	}
	return 0, false
}

// Backtest holds the equal-weight basket of crit each week, entered at the
// session after the rebalance date and held to the next one, net of costs.
// Weeks without a later session are not simulated.
func Backtest(h History, crit []Criterion, e entitlement.Entitlements) BacktestResult {
	res := BacktestResult{D: []string{}, Nav: []float64{}, BenchNav: []float64{}, NNames: []int{}, Locked: []string{}}
	// Criteria this tier cannot use are always listed (and skipped by Passes),
	// whether or not the request asked for them.
	if !e.SectorForeignFlows {
		res.Locked = append(res.Locked, "flow")
	}
	n := min(len(h.Weeks), len(h.Sessions)-1, len(h.Bench)-1)
	if n <= 0 {
		return res
	}
	const cost = feeSide + slipSide
	nav := 100.0
	var drift map[string]float64
	for k := 0; k < n; k++ {
		var basket []string
		var entry []float64
		for _, r := range h.Weeks[k].Rows {
			if !Passes(r, crit, e) {
				continue
			}
			if p := at(h.Close[r.Symbol], k); p != nil {
				basket = append(basket, r.Symbol)
				entry = append(entry, *p)
			} else {
				res.Skipped++
			}
		}
		target := map[string]float64{}
		for _, s := range basket {
			target[s] = 1 / float64(len(basket))
		}
		turnover := 0.0
		for s, w := range target {
			turnover += math.Abs(w - drift[s])
		}
		for s, w := range drift {
			if _, held := target[s]; !held {
				turnover += w
			}
		}
		nav *= 1 - cost*turnover

		gross := 0.0
		grown := map[string]float64{}
		for i, s := range basket {
			exit, _ := exitClose(h, s, k+1)
			ret := exit/entry[i] - 1
			gross += target[s] * ret
			grown[s] = target[s] * (1 + ret)
		}
		nav *= 1 + gross
		drift = map[string]float64{}
		for s, g := range grown {
			drift[s] = g / (1 + gross)
		}
		if k == n-1 && len(basket) > 0 {
			nav *= 1 - cost // the final sale is charged too
		}
		res.D = append(res.D, h.Sessions[k+1])
		res.Nav = append(res.Nav, nav)
		res.BenchNav = append(res.BenchNav, 100*h.Bench[k+1]/h.Bench[0])
		res.NNames = append(res.NNames, len(basket))
	}
	res.Weeks = n
	days := 0.0
	t0, err0 := time.Parse(time.DateOnly, h.Sessions[0])
	t1, err1 := time.Parse(time.DateOnly, h.Sessions[n])
	if err0 == nil && err1 == nil {
		days = t1.Sub(t0).Hours() / 24
	}
	res.Stats = navStats(res.Nav, days)
	res.BenchStats = navStats(res.BenchNav, days)
	res.D = append([]string{h.Sessions[0]}, res.D...)
	res.Nav = append([]float64{100}, res.Nav...)
	res.BenchNav = append([]float64{100}, res.BenchNav...)
	res.NNames = append([]int{0}, res.NNames...)
	return res
}

// navStats measures a NAV curve that starts at 100 before nav[0].
func navStats(nav []float64, days float64) Stats {
	var st Stats
	prev, peak, pos := 100.0, 100.0, 0
	for _, v := range nav {
		if v > prev {
			pos++
		}
		peak = math.Max(peak, v)
		st.MaxDD = math.Min(st.MaxDD, v/peak-1)
		prev = v
	}
	st.Total = prev/100 - 1
	st.PosWeeks = float64(pos) / float64(len(nav))
	if len(nav) >= minCAGRWeeks && days > 0 {
		c := math.Pow(prev/100, 365.25/days) - 1
		st.CAGR = &c
	}
	return st
}
