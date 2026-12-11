package analysis

import (
	"math"
	"testing"

	"github.com/horsemoon/gateway/internal/entitlement"
)

func screenRows() []Row {
	return []Row{
		{Symbol: "AAA", Stage: "Gần pivot", VN30: true, PivotDist: f64(-2), VolX: 1.5, RS: [2]float64{80, 101}, PE: f64(10), ROE: f64(20), EPSG: f64(25), SectorForeignNet: f64(12), Phase: "leading", Convergence: 82},
		{Symbol: "BBB", Stage: "Suy yếu", VN30: false, PivotDist: f64(1), VolX: 1.6, RS: [2]float64{85, 99}, PE: f64(9), ROE: f64(22), EPSG: f64(30), SectorForeignNet: f64(-3), Phase: "lagging", Convergence: 60},
		{Symbol: "CCC", Stage: "Bứt phá", VN30: false, PivotDist: nil, VolX: 2.0, RS: [2]float64{90, 102}, PE: nil, ROE: nil, EPSG: nil, Phase: "improving", Convergence: 91},
		{Symbol: "DDD", Stage: "Nền sớm", VN30: true, PivotDist: f64(4), VolX: 1.1, RS: [2]float64{60, 98}, PE: f64(-5), ROE: f64(3), EPSG: f64(-40), SectorForeignNet: f64(2), Phase: "leading", Convergence: 70},
	}
}

func TestParseCriteria(t *testing.T) {
	c, err := ParseCriteria("trend:1,pivot:5,vol:1.3")
	if err != nil || len(c) != 3 || c[1].Key != "pivot" || c[1].Value != 5 || c[2].Value != 1.3 {
		t.Fatalf("%+v %v", c, err)
	}
	for _, bad := range []string{"nope:1", "pivot", "pivot:x", "pivot:5,pivot:6"} {
		if _, err := ParseCriteria(bad); err == nil {
			t.Errorf("%q: want error", bad)
		}
	}
	if c, err := ParseCriteria(""); err != nil || len(c) != 0 {
		t.Errorf("empty: %+v %v", c, err)
	}
	c, err = ParseCriteria("pe:18.123456789")
	if err != nil || len(c) != 1 || math.Abs(c[0].Value-18.123457) > 1e-9 {
		t.Fatalf("criteria values must be quantized: %+v %v", c, err)
	}
}

func TestScreenFunnelNarrowsPerCriterion(t *testing.T) {
	crit, _ := ParseCriteria("trend:1,vol:1.3,pe:18")
	r := Screen(screenRows(), crit, entitlement.For(entitlement.Pro))
	if r.Universe != 4 {
		t.Fatalf("universe %d", r.Universe)
	}
	// trend drops BBB (Suy yếu) → 3; vol ≥ 1.3 drops DDD → 2; pe ≤ 18 needs a positive P/E → AAA
	want := []FunnelStep{{"trend", 3}, {"vol", 2}, {"pe", 1}}
	if len(r.Funnel) != len(want) {
		t.Fatalf("funnel %+v", r.Funnel)
	}
	for i := range want {
		if r.Funnel[i] != want[i] {
			t.Errorf("step %d: %+v, want %+v", i, r.Funnel[i], want[i])
		}
	}
	if r.Total != 1 || len(r.Items) != 1 || r.Items[0].Symbol != "AAA" {
		t.Errorf("items %+v", r.Items)
	}
	if r.Items[0].PE == nil || *r.Items[0].PE != 10 {
		t.Error("screen rows carry the fundamentals they were screened on")
	}
}

func TestScreenEachCriterion(t *testing.T) {
	cases := map[string][]string{
		"pivot:3":  {"AAA", "BBB"},
		"rs:84":    {"CCC", "BBB"},
		"roe:15":   {"AAA", "BBB"},
		"epsg:20":  {"AAA", "BBB"},
		"flow:1":   {"AAA", "DDD"},
		"phase:1":  {"CCC", "AAA", "DDD"},
		"conv:70":  {"CCC", "AAA", "DDD"},
		"trend:1":  {"CCC", "AAA", "DDD"},
		"vol:1.55": {"CCC", "BBB"},
		"pe:9.5":   {"BBB"},
	}
	for spec, want := range cases {
		crit, err := ParseCriteria(spec)
		if err != nil {
			t.Fatal(err)
		}
		r := Screen(screenRows(), crit, entitlement.For(entitlement.Max))
		var got []string
		for _, it := range r.Items {
			got = append(got, it.Symbol)
		}
		if len(got) != len(want) {
			t.Errorf("%s: got %v want %v (sorted by convergence)", spec, got, want)
			continue
		}
		for i := range want {
			if got[i] != want[i] {
				t.Errorf("%s: got %v want %v", spec, got, want)
				break
			}
		}
	}
}

func TestScreenFreeSeesVN30Only(t *testing.T) {
	r := Screen(screenRows(), nil, entitlement.For(entitlement.Free))
	if r.Total != 4 || len(r.Items) != 2 || r.LockedRest != 2 {
		t.Fatalf("total %d items %d locked %d", r.Total, len(r.Items), r.LockedRest)
	}
	for _, it := range r.Items {
		if !it.VN30 {
			t.Errorf("%s is not VN30", it.Symbol)
		}
	}
}

// Sector foreign flows are Max-only (entitlements sector_flows.foreign).
func TestScreenFlowLockedBelowMax(t *testing.T) {
	crit, _ := ParseCriteria("flow:1")
	r := Screen(screenRows(), crit, entitlement.For(entitlement.Pro))
	if len(r.Locked) != 1 || r.Locked[0] != "flow" || len(r.Funnel) != 0 || r.Total != 4 {
		t.Errorf("pro: flow must be locked and not applied: %+v", r)
	}
	for _, it := range r.Items {
		if it.SectorForeignNet != nil {
			t.Errorf("%s leaks sector foreign net to Pro", it.Symbol)
		}
	}
	if r := Screen(screenRows(), crit, entitlement.For(entitlement.Max)); len(r.Locked) != 0 || r.Total != 2 {
		t.Errorf("max applies flow: %+v", r)
	}
}

// Passes is the single-row form of Screen: for every combination of criteria it
// keeps exactly the rows Screen keeps under a tier that sees everything.
func TestPassesMatchesScreen(t *testing.T) {
	keys := []string{"trend", "pivot", "vol", "rs", "pe", "roe", "epsg", "flow", "phase", "conv"}
	vals := map[string]string{"trend": "1", "pivot": "3", "vol": "1.55", "rs": "84", "pe": "18", "roe": "15", "epsg": "20", "flow": "1", "phase": "1", "conv": "70"}
	max := entitlement.For(entitlement.Max)
	rows := screenRows()
	for mask := 0; mask < 1<<len(keys); mask++ {
		spec := ""
		for i, k := range keys {
			if mask&(1<<i) != 0 {
				if spec != "" {
					spec += ","
				}
				spec += k + ":" + vals[k]
			}
		}
		crit, err := ParseCriteria(spec)
		if err != nil {
			t.Fatal(err)
		}
		want := map[string]bool{}
		for _, it := range Screen(rows, crit, max).Items {
			want[it.Symbol] = true
		}
		for _, r := range rows {
			if got := Passes(r, crit, max); got != want[r.Symbol] {
				t.Fatalf("%q %s: Passes=%v, Screen keeps it=%v", spec, r.Symbol, got, want[r.Symbol])
			}
		}
	}
}

func TestPassesEmptyCriteriaKeepsEveryRow(t *testing.T) {
	for _, r := range screenRows() {
		if !Passes(r, nil, entitlement.For(entitlement.Free)) {
			t.Errorf("%s: no criteria must pass", r.Symbol)
		}
	}
}

// A tier without sector foreign flows skips "flow" exactly like Screen does.
func TestPassesSkipsFlowWithoutForeignFlows(t *testing.T) {
	flow, _ := ParseCriteria("flow:1")
	both, _ := ParseCriteria("flow:1,trend:1")
	pro, max := entitlement.For(entitlement.Pro), entitlement.For(entitlement.Max)
	rows := screenRows()
	bbb := rows[1] // Suy yếu, sector foreign net -3
	if !Passes(bbb, flow, pro) || Passes(bbb, flow, max) {
		t.Errorf("BBB under flow:1: pro want pass (skipped), max want fail")
	}
	if Passes(bbb, both, pro) {
		t.Error("BBB is weak: trend still applies for Pro")
	}
	if !Passes(rows[3], both, pro) {
		t.Error("DDD passes trend; flow skipped for Pro")
	}
}
