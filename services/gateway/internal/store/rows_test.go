package store

import (
	"encoding/json"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/horsemoon/gateway/internal/domain"
)

// Row shapes assumed by these tests (rows.go must define them):
//
//	symbolRow{Symbol, Name, Exchange string}
//	barRow{T time.Time; O, H, L, C, V int64}            // đồng, shares
//	scoreRow{Scores [6]int; Convergence, EarlyScore int; Verdict, Stage string; Plan []byte}
//
// buildStockView(sym symbolRow, last, prev barRow, score *scoreRow) (domain.StockView, domain.Meta, error)
// buildColumnar(symbol, tf string, rows []barRow) domain.BarsColumnar

var (
	hpg      = symbolRow{Symbol: "HPG", Name: "Hòa Phát", Exchange: "HOSE"}
	nov5     = time.Date(2026, 11, 5, 0, 0, 0, 0, time.UTC)
	nov6     = time.Date(2026, 11, 6, 0, 0, 0, 0, time.UTC)
	prevBar  = barRow{T: nov5, O: 20750, H: 20900, L: 20600, C: 20850, V: 21003400}
	lastBar  = barRow{T: nov6, O: 20900, H: 21300, L: 20850, C: 21200, V: 28412300}
	planJSON = `[{"label":"Vùng mua","value":"20.80 – 21.30"},{"label":"Dừng lỗ","value":"19.90-6.1%"},` +
		`{"label":"Mục tiêu 1","value":"24.50+15.6%"},{"label":"Mục tiêu 2","value":"27.10+27.8%"},` +
		`{"label":"Tỷ lệ R:R","value":"1 : 2.60"},{"label":"Tỷ trọng gợi ý","value":"9% vốn"}]`
)

func scores6(v ...int16) (out [6]*int16) {
	for i := range v {
		out[i] = &v[i]
	}
	return out
}

func hpgScore() *scoreRow {
	return &scoreRow{
		Scores: scores6(64, 58, 71, 62, 55, 70), Convergence: 63, EarlyScore: 71,
		Verdict: "early", Stage: "base_early", Plan: []byte(planJSON),
	}
}

func TestBuildStockViewHPG(t *testing.T) {
	v, meta, err := buildStockView(hpg, lastBar, prevBar, hpgScore())
	if err != nil {
		t.Fatal(err)
	}
	if v.Symbol != "HPG" || v.Name != "Hòa Phát" || v.Exchange != domain.HOSE {
		t.Errorf("identity: %+v", v.StockRow)
	}
	if v.Price != 21.2 {
		t.Errorf("price = %v, want 21.2 (đồng/1000)", v.Price)
	}
	if v.Change != 1.68 { // (21200-20850)/20850 = 1.6787%
		t.Errorf("change = %v, want 1.68", v.Change)
	}
	if v.Volume != "28.4M" {
		t.Errorf("volume = %q, want 28.4M", v.Volume)
	}
	if v.Verdict != "Mua sớm" || v.Stage != "Khởi sóng sớm" {
		t.Errorf("labels: verdict=%q stage=%q", v.Verdict, v.Stage)
	}
	if !reflect.DeepEqual(v.Scores, []int{64, 58, 71, 62, 55, 70}) || v.Convergence != 63 || v.EarlyScore != 71 {
		t.Errorf("scores: %v conv=%d early=%d", v.Scores, v.Convergence, v.EarlyScore)
	}
	if v.Plan.Locked || len(v.Plan.Value) != 6 || v.Plan.Value[0] != (domain.PlanItem{Label: "Vùng mua", Value: "20.80 – 21.30"}) {
		t.Errorf("plan: %+v", v.Plan)
	}

	if meta.Freshness != domain.FreshClosed || meta.Source != "db" || !meta.AsOf.Equal(nov6) {
		t.Errorf("meta: %+v", meta)
	}
	if want := []string{"lead", "analysts", "details"}; !reflect.DeepEqual(meta.Missing, want) {
		t.Errorf("missing = %v, want %v", meta.Missing, want)
	}

	// Empty lists, never null, so the contract's arrays stay arrays on the wire.
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{`"analysts":null`, `"details":null`, `"points":null`, `"scores":null`} {
		if strings.Contains(string(b), bad) {
			t.Errorf("marshalled view contains %s", bad)
		}
	}
}

func TestBuildStockViewWithoutScores(t *testing.T) {
	v, meta, err := buildStockView(hpg, lastBar, prevBar, nil)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := json.Marshal(v)
	var wire map[string]any
	_ = json.Unmarshal(b, &wire)
	if plan, present := wire["plan"]; !present || plan != nil {
		t.Errorf("plan must be an explicit null: %v (present=%v)", plan, present)
	}
	if want := []string{"lead", "analysts", "details", "scores", "plan"}; !reflect.DeepEqual(meta.Missing, want) {
		t.Errorf("missing = %v, want %v", meta.Missing, want)
	}
	if v.Price != 21.2 {
		t.Errorf("row data still comes from bars: %v", v.Price)
	}
	if len(v.Scores) != 6 {
		t.Errorf("scores must keep 6 slots for the contract: %v", v.Scores)
	}
}

func TestBuildStockViewNullPlan(t *testing.T) {
	for name, plan := range map[string][]byte{"empty": nil, "json null": []byte("null")} {
		t.Run(name, func(t *testing.T) {
			sc := hpgScore()
			sc.Plan = plan
			v, meta, err := buildStockView(hpg, lastBar, prevBar, sc)
			if err != nil {
				t.Fatal(err)
			}
			b, _ := json.Marshal(v)
			var wire map[string]any
			_ = json.Unmarshal(b, &wire)
			if p, present := wire["plan"]; !present || p != nil {
				t.Errorf("plan must be an explicit null: %v", p)
			}
			if !slices.Contains(meta.Missing, "plan") {
				t.Errorf("missing = %v, want plan", meta.Missing)
			}
		})
	}
}

// No plan is a gap only at the stages that carry one; elsewhere the page says why there is none.
func TestBuildStockViewNoPlanByStage(t *testing.T) {
	for stage, gap := range map[string]bool{
		"base_early": true, "near_pivot": true, "breakout": true, "extended": true,
		"sideways": false, "weakening": false, "downtrend": false,
	} {
		sc := hpgScore()
		sc.Stage, sc.Plan = stage, nil
		v, meta, err := buildStockView(hpg, lastBar, prevBar, sc)
		if err != nil {
			t.Fatal(err)
		}
		if got := slices.Contains(meta.Missing, "plan"); got != gap {
			t.Errorf("%s: plan missing = %v, want %v", stage, got, gap)
		}
		if b, _ := json.Marshal(v); !strings.Contains(string(b), `"plan":null`) {
			t.Errorf("%s: plan must stay null on the wire", stage)
		}
	}
}

func TestBuildStockViewEdgeCases(t *testing.T) {
	t.Run("no previous bar means change 0", func(t *testing.T) {
		v, _, err := buildStockView(hpg, lastBar, barRow{}, hpgScore())
		if err != nil || v.Change != 0 {
			t.Errorf("change=%v err=%v", v.Change, err)
		}
	})
	t.Run("price drop is negative", func(t *testing.T) {
		down := barRow{T: nov6, O: 20800, H: 20800, L: 20300, C: 20400, V: 900}
		v, _, err := buildStockView(hpg, down, prevBar, hpgScore())
		if err != nil || v.Change != -2.16 { // -450/20850
			t.Errorf("change=%v err=%v", v.Change, err)
		}
		if v.Volume == "" {
			t.Error("small volume must still format")
		}
	})
}

func TestBuildStockViewRejectsUnknownVerdict(t *testing.T) {
	cases := map[string]func(*scoreRow){
		"verdict":          func(s *scoreRow) { s.Verdict = "moon" },
		"stage":            func(s *scoreRow) { s.Stage = "orbit" },
		"label as key":     func(s *scoreRow) { s.Verdict = "Mua sớm" },
		"plan not json":    func(s *scoreRow) { s.Plan = []byte(`{"oops"`) },
		"plan wrong shape": func(s *scoreRow) { s.Plan = []byte(`{"label":"x"}`) },
	}
	for name, mutate := range cases {
		s := hpgScore()
		mutate(s)
		if _, _, err := buildStockView(hpg, lastBar, prevBar, s); err == nil {
			t.Errorf("%s: expected an error", name)
		}
	}
}

func TestBuildColumnar(t *testing.T) {
	t.Run("1D uses trading dates", func(t *testing.T) {
		c := buildColumnar("HPG", "1D", []barRow{prevBar, lastBar})
		want := domain.BarsColumnar{
			Symbol: "HPG", TF: "1D",
			T: []string{"2026-11-05", "2026-11-06"},
			O: []int64{20750, 20900}, H: []int64{20900, 21300}, L: []int64{20600, 20850},
			C: []int64{20850, 21200}, V: []int64{21003400, 28412300},
		}
		if !reflect.DeepEqual(c, want) {
			t.Errorf("got %+v\nwant %+v", c, want)
		}
	})
	t.Run("1m uses RFC3339 UTC", func(t *testing.T) {
		ict := time.FixedZone("ICT", 7*3600)
		ts := time.Date(2026, 11, 6, 9, 15, 0, 0, ict) // 02:15Z
		c := buildColumnar("HPG", "1m", []barRow{{T: ts, O: 1, H: 2, L: 1, C: 2, V: 10}})
		if len(c.T) != 1 || c.T[0] != "2026-11-06T02:15:00Z" {
			t.Errorf("t = %v", c.T)
		}
	})
	t.Run("empty input marshals to empty arrays", func(t *testing.T) {
		c := buildColumnar("HPG", "1D", nil)
		b, _ := json.Marshal(c)
		for _, k := range []string{"t", "o", "h", "l", "c", "v"} {
			if !strings.Contains(string(b), `"`+k+`":[]`) {
				t.Errorf("%s must be [] not null: %s", k, b)
			}
		}
	})
}
