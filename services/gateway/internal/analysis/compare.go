package analysis

import (
	"fmt"
	"math"
	"sort"
)

// QuarterItems is one reported quarter: "STATEMENT.item_code" → đồng
// (financial_statements; codes in docs/13 §3.1).
type QuarterItems struct {
	Period string // 2026Q3
	Items  map[string]float64
}

// Ratios is the latest ratios_quarterly row; percentages as percent.
type Ratios struct {
	Period                                string
	PE, PB, ROE, ROA, EPS, EPSYoY, RevYoY *float64
	DebtEquity                            *float64
}

// FinInput is everything BuildFundamentals needs for one symbol.
type FinInput struct {
	Quarters  []QuarterItems // oldest → newest
	Ratios    *Ratios
	Price     float64 // last close, đồng
	SharesOut float64
}

// Fin mirrors apps/web Fundamentals (lib/market/types.ts): tỷ đồng, percent;
// null where the data does not exist — never a stand-in value.
type Fin struct {
	Quarters []string   `json:"quarters"`
	Revenue  []*float64 `json:"revenue"`
	Profit   []*float64 `json:"profit"`
	RevTTM   *float64   `json:"revTTM"`
	ProfTTM  *float64   `json:"profTTM"`
	Fin      bool       `json:"fin"` // bank / broker: no gross profit line
	PE       *float64   `json:"pe"`
	PB       *float64   `json:"pb"`
	ROE      *float64   `json:"roe"`
	ROA      *float64   `json:"roa"`
	DE       *float64   `json:"de"`
	NetM     *float64   `json:"netM"`
	NetMPrev *float64   `json:"netMPrev"`
	GrossM   *float64   `json:"grossM"`
	Mcap     *float64   `json:"mcap"`
	Equity   *float64   `json:"equity"`
	Debt     *float64   `json:"debt"`
	Assets   *float64   `json:"assets"`
	Cash     *float64   `json:"cash"`
	CFO      *float64   `json:"cfo"`
	Capex    *float64   `json:"capex"`
	FCF      *float64   `json:"fcf"`
	RevG     *float64   `json:"revG"`
	EpsG     *float64   `json:"epsG"`
	RevYoY   *float64   `json:"revYoY"`
	ProfYoY  *float64   `json:"profYoY"`
	Div      *float64   `json:"div"`
	EPS      *float64   `json:"eps"`
}

const tyDong = 1e9

func ptr(v float64) *float64 { return &v }

func round(v *float64, digits int) *float64 {
	if v == nil || math.IsNaN(*v) || math.IsInf(*v, 0) {
		return nil
	}
	p := math.Pow(10, float64(digits))
	return ptr(math.Round(*v*p) / p)
}

// QuarterLabel turns 2026Q3 into Q3/26.
func QuarterLabel(period string) string {
	var y, q int
	if _, err := fmt.Sscanf(period, "%dQ%d", &y, &q); err != nil {
		return period
	}
	return fmt.Sprintf("Q%d/%02d", q, y%100)
}

func item(q QuarterItems, key string) *float64 {
	if v, ok := q.Items[key]; ok {
		return ptr(v / tyDong)
	}
	return nil
}

// periodIndex turns 2026Q3 into a running quarter number; ok is false for
// annual (2025Y) or malformed periods.
func periodIndex(period string) (int, bool) {
	var y, q int
	if n, err := fmt.Sscanf(period, "%dQ%d", &y, &q); err != nil || n != 2 || q < 1 || q > 4 || len(period) != 6 {
		return 0, false
	}
	return y*4 + q - 1, true
}

// window sums key over the n quarters ending at end; nil if any is missing.
func window(by map[int]QuarterItems, key string, end, n int) *float64 {
	t := 0.0
	for i := end - n + 1; i <= end; i++ {
		q, ok := by[i]
		if !ok {
			return nil
		}
		v := item(q, key)
		if v == nil {
			return nil
		}
		t += *v
	}
	return &t
}

func growth(cur, prev *float64) *float64 {
	if cur == nil || prev == nil || *prev <= 0 {
		return nil
	}
	return ptr((*cur / *prev - 1) * 100)
}

func pct(a, b *float64) *float64 {
	if a == nil || b == nil || *b == 0 {
		return nil
	}
	return ptr(*a / *b * 100)
}

// BuildFundamentals computes the compare/AI metrics from reported quarters.
// Windows are chosen by period (TTM = the 4 quarters ending at the latest one,
// year-ago = the same quarter a year earlier), so a missing quarter yields nil,
// never a shifted window. Annual rows are ignored.
func BuildFundamentals(in FinInput) Fin {
	by := map[int]QuarterItems{}
	var idx []int
	for _, q := range in.Quarters {
		if i, ok := periodIndex(q.Period); ok {
			if _, dup := by[i]; !dup {
				idx = append(idx, i)
			}
			by[i] = q
		}
	}
	sort.Ints(idx)
	f := Fin{Quarters: []string{}, Revenue: []*float64{}, Profit: []*float64{}}
	for _, i := range idx[max(0, len(idx)-8):] {
		q := by[i]
		f.Quarters = append(f.Quarters, QuarterLabel(q.Period))
		f.Revenue = append(f.Revenue, round(item(q, "IS.revenue"), 1))
		f.Profit = append(f.Profit, round(item(q, "IS.net_profit"), 1))
	}
	if len(idx) > 0 {
		end := idx[len(idx)-1]
		last := by[end]
		f.Fin = true
		for _, q := range by {
			if _, ok := q.Items["IS.gross_profit"]; ok {
				f.Fin = false
			}
		}
		f.RevTTM = round(window(by, "IS.revenue", end, 4), 1)
		f.ProfTTM = round(window(by, "IS.net_profit", end, 4), 1)
		f.RevG = round(growth(window(by, "IS.revenue", end, 4), window(by, "IS.revenue", end-4, 4)), 1)
		f.EpsG = round(growth(window(by, "IS.net_profit", end, 4), window(by, "IS.net_profit", end-4, 4)), 1)
		rev, np := item(last, "IS.revenue"), item(last, "IS.net_profit")
		f.NetM = round(pct(np, rev), 1)
		f.GrossM = round(pct(item(last, "IS.gross_profit"), rev), 1)
		if ago, ok := by[end-4]; ok {
			f.NetMPrev = round(pct(item(ago, "IS.net_profit"), item(ago, "IS.revenue")), 1)
			f.RevYoY = round(growth(rev, item(ago, "IS.revenue")), 1)
			f.ProfYoY = round(growth(np, item(ago, "IS.net_profit")), 1)
		}
		f.Equity = round(item(last, "BS.equity"), 1)
		f.Debt = round(item(last, "BS.debt"), 1)
		f.Assets = round(item(last, "BS.total_assets"), 1)
		f.Cash = round(item(last, "BS.cash"), 1)
		f.CFO = round(window(by, "CF.cfo", end, 4), 1)
		f.Capex = round(window(by, "CF.capex", end, 4), 1)
		if f.CFO != nil && f.Capex != nil {
			f.FCF = round(ptr(*f.CFO+*f.Capex), 1)
		}
	}
	if in.Price > 0 && in.SharesOut > 0 {
		f.Mcap = round(ptr(in.Price*in.SharesOut/tyDong), 0)
	}
	if r := in.Ratios; r != nil {
		f.PE, f.PB, f.ROE, f.ROA = round(r.PE, 2), round(r.PB, 2), round(r.ROE, 2), round(r.ROA, 2)
		f.DE, f.EPS = round(r.DebtEquity, 2), round(r.EPS, 0)
	}
	return f
}

// Median of xs, nil when empty.
func Median(xs []float64) *float64 {
	if len(xs) == 0 {
		return nil
	}
	s := append([]float64(nil), xs...)
	sort.Float64s(s)
	m := len(s) / 2
	if len(s)%2 == 1 {
		return ptr(s[m])
	}
	return ptr((s[m-1] + s[m]) / 2)
}

type SectorMedian struct {
	PE  *float64 `json:"pe"`
	PB  *float64 `json:"pb"`
	ROE *float64 `json:"roe"`
}

// SectorMedians over the universe for the given sector ids; P/E ignores
// loss-makers (P/E ≤ 0).
func SectorMedians(rows []Row, ids []string) map[string]SectorMedian {
	want := map[string]bool{}
	for _, id := range ids {
		want[id] = true
	}
	pe, pb, roe := map[string][]float64{}, map[string][]float64{}, map[string][]float64{}
	for _, r := range rows {
		if !want[r.SectorID] {
			continue
		}
		if r.PE != nil && *r.PE > 0 {
			pe[r.SectorID] = append(pe[r.SectorID], *r.PE)
		}
		if r.PB != nil {
			pb[r.SectorID] = append(pb[r.SectorID], *r.PB)
		}
		if r.ROE != nil {
			roe[r.SectorID] = append(roe[r.SectorID], *r.ROE)
		}
	}
	out := map[string]SectorMedian{}
	for id := range want {
		out[id] = SectorMedian{PE: round(Median(pe[id]), 1), PB: round(Median(pb[id]), 2), ROE: round(Median(roe[id]), 1)}
	}
	return out
}
