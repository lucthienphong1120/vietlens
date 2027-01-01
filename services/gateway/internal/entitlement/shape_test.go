package entitlement

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/horsemoon/gateway/internal/domain"
)

func sampleView() domain.StockView {
	return domain.StockView{
		StockRow: domain.StockRow{Symbol: "SSI", Verdict: domain.VerdictEarly.Label()},
		Plan:     domain.Open([]domain.PlanItem{{Label: "Dừng lỗ", Value: "32.20-7.6%"}}),
		Analysts: []domain.AnalystView{{Title: "Kỹ thuật", Score: 88, Summary: "Vượt nền", Points: []string{"MA50 trên MA200"}}},
	}
}

func TestShapeFreeLocksPlanAndAnalystPoints(t *testing.T) {
	orig := sampleView()
	got := Shape(orig, For(Free))

	b, err := json.Marshal(got)
	if err != nil {
		t.Fatal(err)
	}
	s := string(b)
	if !strings.Contains(s, `"plan":{"locked":true,"upgrade":"pro"}`) {
		t.Errorf("plan not locked: %s", s)
	}
	if strings.Contains(s, "32.20") || strings.Contains(s, "MA50 trên MA200") {
		t.Errorf("locked values leaked: %s", s)
	}
	if !got.Analysts[0].Locked || got.Analysts[0].Summary == "" || got.Analysts[0].Score != 88 {
		t.Errorf("free must keep score+summary and lock points: %+v", got.Analysts[0])
	}
	// The cached original must be untouched.
	if orig.Plan.Locked || orig.Analysts[0].Locked || len(orig.Analysts[0].Points) != 1 {
		t.Errorf("Shape mutated its input: %+v", orig)
	}
}

// A stock without a plan must not be sold as a locked one.
func TestShapeFreeKeepsNoPlanNull(t *testing.T) {
	v := sampleView()
	v.Plan = domain.Lockable[[]domain.PlanItem]{}
	if b, _ := json.Marshal(Shape(v, For(Free))); !strings.Contains(string(b), `"plan":null`) {
		t.Errorf("free, no plan: %s", b)
	}
}

func TestShapePaidTiersSeeEverything(t *testing.T) {
	for _, tier := range []Tier{Pro, Max, Team} {
		got := Shape(sampleView(), For(tier))
		if got.Plan.Locked || len(got.Plan.Value) != 1 || got.Analysts[0].Locked {
			t.Errorf("%s: unexpected lock: %+v", tier, got)
		}
	}
}

func TestFreshness(t *testing.T) {
	cases := []struct {
		in   domain.Freshness
		tier Tier
		want domain.Freshness
	}{
		{domain.FreshRealtime, Free, domain.FreshDelayed15},
		{domain.FreshRealtime, Pro, domain.FreshRealtime},
		{domain.FreshClosed, Free, domain.FreshClosed},
		{domain.FreshDown, Max, domain.FreshDown},
	}
	for _, c := range cases {
		if got := Freshness(c.in, For(c.tier)); got != c.want {
			t.Errorf("Freshness(%s,%s) = %s, want %s", c.in, c.tier, got, c.want)
		}
	}
}

func TestParseTierAndFailClosed(t *testing.T) {
	if _, err := ParseTier("gold"); err == nil {
		t.Error("unknown tier must fail")
	}
	if For("gold").Tier != Free {
		t.Error("unknown tier must fall back to free")
	}
	if UpgradeFor(func(e Entitlements) bool { return e.IntradayBars }) != Max {
		t.Error("intraday bars should require max")
	}
}
