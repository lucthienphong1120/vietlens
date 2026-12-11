package analysis

import (
	"errors"
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"

	"github.com/horsemoon/gateway/internal/entitlement"
)

// Criterion is one enabled screener criterion; boolean criteria carry 1.
type Criterion struct {
	Key   string
	Value float64
}

var weakStages = map[string]bool{"Suy yếu": true, "Xu hướng giảm": true}

// criteria mirror apps/web/src/features/screener/criteria.ts (labels and
// defaults live there; the predicates live here only).
var criteria = map[string]func(r Row, v float64) bool{
	"trend": func(r Row, _ float64) bool { return !weakStages[r.Stage] },
	"pivot": func(r Row, v float64) bool { return r.PivotDist != nil && math.Abs(*r.PivotDist) <= v },
	"vol":   func(r Row, v float64) bool { return r.VolX >= v },
	"rs":    func(r Row, v float64) bool { return r.RS[0] >= v },
	// A loss-maker has no meaningful P/E, so it never passes "P/E tối đa".
	"pe":    func(r Row, v float64) bool { return r.PE != nil && *r.PE > 0 && *r.PE <= v },
	"roe":   func(r Row, v float64) bool { return r.ROE != nil && *r.ROE >= v },
	"epsg":  func(r Row, v float64) bool { return r.EPSG != nil && *r.EPSG >= v },
	"flow":  func(r Row, _ float64) bool { return r.SectorForeignNet != nil && *r.SectorForeignNet > 0 },
	"phase": func(r Row, _ float64) bool { return r.Phase == "leading" || r.Phase == "improving" },
	"conv":  func(r Row, v float64) bool { return float64(r.Convergence) >= v },
}

// ParseCriteria reads "trend:1,pivot:5,vol:1.3" (order kept for the funnel).
func ParseCriteria(s string) ([]Criterion, error) {
	out := []Criterion{}
	if strings.TrimSpace(s) == "" {
		return out, nil
	}
	seen := map[string]bool{}
	for _, part := range strings.Split(s, ",") {
		k, v, ok := strings.Cut(part, ":")
		if !ok {
			return nil, fmt.Errorf("criterion %q: want key:value", part)
		}
		if criteria[k] == nil {
			return nil, fmt.Errorf("unknown criterion %q", k)
		}
		if seen[k] {
			return nil, fmt.Errorf("criterion %q twice", k)
		}
		f, err := strconv.ParseFloat(v, 64)
		if err != nil || math.IsNaN(f) || math.IsInf(f, 0) {
			return nil, errors.New("criterion value must be a number")
		}
		// Six decimals keep the screener/backtest cache key bounded while staying
		// well inside the precision of every criterion.
		f = math.Round(f*1e6) / 1e6
		seen[k] = true
		out = append(out, Criterion{Key: k, Value: f})
	}
	return out, nil
}

// ScreenRow is a screened row plus the fundamentals the criteria read.
type ScreenRow struct {
	Row
	PE               *float64 `json:"pe"`
	ROE              *float64 `json:"roe"`
	EPSG             *float64 `json:"epsG"`
	SectorForeignNet *float64 `json:"sectorForeignNet"`
}

type FunnelStep struct {
	Key string `json:"k"`
	N   int    `json:"n"`
}

type ScreenResult struct {
	Funnel     []FunnelStep `json:"funnel"`
	Items      []ScreenRow  `json:"items"`
	LockedRest int          `json:"lockedRest"`
	Total      int          `json:"total"`
	Universe   int          `json:"universe"`
	// Locked lists criteria the tier may not use; they are not applied.
	Locked []string `json:"locked"`
}

// Passes reports whether r survives every criterion the tier may use, the
// single-row form of Screen (flow is skipped without SectorForeignFlows).
func Passes(r Row, crit []Criterion, e entitlement.Entitlements) bool {
	for _, c := range crit {
		if c.Key == "flow" && !e.SectorForeignFlows {
			continue
		}
		if !criteria[c.Key](r, c.Value) {
			return false
		}
	}
	return true
}

// Screen applies crit in order (the funnel records the pool after each step),
// sorts by convergence and, for tiers without DeskAllSymbols, keeps VN30 rows
// only and counts the rest. Criteria the tier may not use are reported in
// Locked and skipped.
func Screen(rows []Row, crit []Criterion, e entitlement.Entitlements) ScreenResult {
	pool := rows
	res := ScreenResult{Funnel: []FunnelStep{}, Items: []ScreenRow{}, Universe: len(rows), Locked: []string{}}
	for _, c := range crit {
		// Sector foreign flows are Max-only (entitlements sector_flows.foreign).
		if c.Key == "flow" && !e.SectorForeignFlows {
			res.Locked = append(res.Locked, c.Key)
			continue
		}
		test := criteria[c.Key]
		next := make([]Row, 0, len(pool))
		for _, r := range pool {
			if test(r, c.Value) {
				next = append(next, r)
			}
		}
		pool = next
		res.Funnel = append(res.Funnel, FunnelStep{Key: c.Key, N: len(pool)})
	}
	pool = append([]Row(nil), pool...)
	sort.SliceStable(pool, func(i, j int) bool {
		if pool[i].Convergence != pool[j].Convergence {
			return pool[i].Convergence > pool[j].Convergence
		}
		return pool[i].Symbol < pool[j].Symbol
	})
	res.Total = len(pool)
	for _, r := range pool {
		if !e.DeskAllSymbols && !r.VN30 {
			res.LockedRest++
			continue
		}
		sr := ScreenRow{Row: r, PE: r.PE, ROE: r.ROE, EPSG: r.EPSG}
		if e.SectorForeignFlows {
			sr.SectorForeignNet = r.SectorForeignNet
		}
		res.Items = append(res.Items, sr)
	}
	return res
}
