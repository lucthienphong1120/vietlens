package analysis

import (
	"math"
	"testing"
)

func near(t *testing.T, name string, got *float64, want float64) {
	t.Helper()
	if got == nil {
		t.Errorf("%s = nil, want %v", name, want)
		return
	}
	if math.Abs(*got-want) > 0.05 {
		t.Errorf("%s = %v, want %v", name, *got, want)
	}
}

func isNil(t *testing.T, name string, got *float64) {
	t.Helper()
	if got != nil {
		t.Errorf("%s = %v, want nil", name, *got)
	}
}

// eight quarters, revenue 100..170 tỷ, profit 10..17 tỷ (đồng in the input).
func finInput() FinInput {
	in := FinInput{Price: 25_000, SharesOut: 1_000_000_000}
	for i := 0; i < 8; i++ {
		in.Quarters = append(in.Quarters, QuarterItems{
			Period: []string{"2024Q4", "2025Q1", "2025Q2", "2025Q3", "2025Q4", "2026Q1", "2026Q2", "2026Q3"}[i],
			Items: map[string]float64{
				"IS.revenue":      float64(100+10*i) * 1e9,
				"IS.net_profit":   float64(10+i) * 1e9,
				"IS.gross_profit": float64(30+3*i) * 1e9,
				"CF.cfo":          20e9,
				"CF.capex":        -5e9,
				"BS.total_assets": 2000e9,
				"BS.equity":       800e9,
				"BS.debt":         400e9,
				"BS.cash":         100e9,
			},
		})
	}
	in.Ratios = &Ratios{PE: f64(12.5), PB: f64(1.8), ROE: f64(18.2), ROA: f64(7.1), EPS: f64(2100), DebtEquity: f64(0.5)}
	return in
}

func TestBuildFundamentalsTTM(t *testing.T) {
	f := BuildFundamentals(finInput())
	if len(f.Quarters) != 8 || f.Quarters[0] != "Q4/24" || f.Quarters[7] != "Q3/26" {
		t.Fatalf("quarters %v", f.Quarters)
	}
	near(t, "revenue[7]", f.Revenue[7], 170)
	near(t, "profit[0]", f.Profit[0], 10)
	near(t, "revTTM", f.RevTTM, 140+150+160+170) // 620
	near(t, "profTTM", f.ProfTTM, 14+15+16+17)   // 62
	near(t, "revG", f.RevG, (620.0/460-1)*100)   // prior 4: 100..130 = 460
	near(t, "epsG", f.EpsG, (62.0/46-1)*100)     // prior 4: 10..13 = 46
	near(t, "netM", f.NetM, 17.0/170*100)
	near(t, "netMPrev", f.NetMPrev, 13.0/130*100) // same quarter a year earlier
	near(t, "grossM", f.GrossM, 51.0/170*100)
	near(t, "revYoY", f.RevYoY, (170.0/130-1)*100)
	near(t, "profYoY", f.ProfYoY, (17.0/13-1)*100)
	near(t, "mcap", f.Mcap, 25_000) // 25,000 đ × 1bn shares = 25,000 tỷ
	near(t, "equity", f.Equity, 800)
	near(t, "cfo", f.CFO, 80) // 4 quarters
	near(t, "capex", f.Capex, -20)
	near(t, "fcf", f.FCF, 60)
	near(t, "pe", f.PE, 12.5)
	near(t, "de", f.DE, 0.5)
	isNil(t, "div", f.Div) // no dividend source yet
	if f.Fin {
		t.Error("company with gross profit is not a financial company")
	}
}

func TestBuildFundamentalsMissingDataIsNull(t *testing.T) {
	in := finInput()
	delete(in.Quarters[2].Items, "IS.revenue") // prior-year window hole
	for i := range in.Quarters {
		delete(in.Quarters[i].Items, "IS.gross_profit")
	}
	in.Ratios = nil
	f := BuildFundamentals(in)
	if f.Revenue[2] != nil {
		t.Error("missing quarter must stay null")
	}
	isNil(t, "revG", f.RevG)         // prior 4 quarters incomplete
	near(t, "revTTM", f.RevTTM, 620) // latest 4 complete
	isNil(t, "grossM", f.GrossM)
	isNil(t, "pe", f.PE)
	if !f.Fin {
		t.Error("no gross profit line → financial company")
	}

	empty := BuildFundamentals(FinInput{})
	if len(empty.Quarters) != 0 || empty.RevTTM != nil || empty.Mcap != nil {
		t.Errorf("empty input: %+v", empty)
	}
}

func TestBuildFundamentalsKeepsLast8Quarters(t *testing.T) {
	in := finInput()
	in.Quarters = append([]QuarterItems{{Period: "2024Q3", Items: map[string]float64{"IS.revenue": 1}}}, in.Quarters...)
	if f := BuildFundamentals(in); len(f.Quarters) != 8 || f.Quarters[0] != "Q4/24" {
		t.Errorf("quarters %v", f.Quarters)
	}
}

func TestMedian(t *testing.T) {
	near(t, "odd", Median([]float64{9, 1, 5}), 5)
	near(t, "even", Median([]float64{4, 1, 3, 2}), 2.5)
	isNil(t, "empty", Median(nil))
}

func TestSectorMedians(t *testing.T) {
	rows := []Row{
		{Symbol: "A", SectorID: "steel", PE: f64(10), PB: f64(1), ROE: f64(10)},
		{Symbol: "B", SectorID: "steel", PE: f64(14), PB: f64(2), ROE: nil},
		{Symbol: "C", SectorID: "steel", PE: f64(-3), PB: f64(3), ROE: f64(20)}, // loss-maker: no P/E
		{Symbol: "D", SectorID: "bank", PE: f64(8)},
	}
	m := SectorMedians(rows, []string{"steel"})
	if len(m) != 1 {
		t.Fatalf("only requested sectors: %v", m)
	}
	near(t, "steel pe", m["steel"].PE, 12)
	near(t, "steel pb", m["steel"].PB, 2)
	near(t, "steel roe", m["steel"].ROE, 15)
}

// R7: windows are chosen by period, so a missing quarter row gives nil, not a shifted window.
func TestBuildFundamentalsMissingQuarterRow(t *testing.T) {
	in := finInput()
	in.Quarters = append(in.Quarters[:2], in.Quarters[3:]...) // drop 2025Q2
	f := BuildFundamentals(in)
	near(t, "revTTM (2025Q4..2026Q3 all present)", f.RevTTM, 620)
	isNil(t, "revG (prior window lacks 2025Q2)", f.RevG)
	near(t, "revYoY (2026Q3 vs 2025Q3)", f.RevYoY, (170.0/130-1)*100)

	in = finInput()
	in.Quarters = append(in.Quarters[:6], in.Quarters[7]) // drop 2026Q2
	f = BuildFundamentals(in)
	isNil(t, "revTTM with a hole in the latest 4", f.RevTTM)
	isNil(t, "cfo TTM with a hole", f.CFO)
	near(t, "revYoY still by period", f.RevYoY, (170.0/130-1)*100)
	if len(f.Quarters) != 7 || f.Quarters[6] != "Q3/26" {
		t.Errorf("labels follow the reported rows: %v", f.Quarters)
	}
}

// Annual rows (2025Y) never enter quarterly windows.
func TestBuildFundamentalsIgnoresAnnualRows(t *testing.T) {
	in := finInput()
	in.Quarters = append(in.Quarters, QuarterItems{Period: "2026Y", Items: map[string]float64{"IS.revenue": 9e15}})
	if f := BuildFundamentals(in); len(f.Quarters) != 8 || *f.RevTTM != 620 {
		t.Errorf("annual row used: %v %v", f.Quarters, *f.RevTTM)
	}
}
