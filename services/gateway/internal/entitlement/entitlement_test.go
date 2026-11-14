package entitlement

import (
	"bufio"
	"os"
	"strconv"
	"strings"
	"testing"
)

// yamlEntitlements reads `entitlements:` → tier → key: int from
// packages/contracts/entitlements.yaml (flat keys only; no YAML dependency).
func yamlEntitlements(t *testing.T) map[string]map[string]string {
	t.Helper()
	f, err := os.Open("../../../../packages/contracts/entitlements.yaml")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	out := map[string]map[string]string{}
	in, tier := false, ""
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		line := sc.Text()
		if i := strings.Index(line, "#"); i >= 0 {
			line = line[:i]
		}
		if strings.TrimSpace(line) == "" {
			continue
		}
		switch {
		case line == "entitlements:":
			in = true
		case in && strings.HasPrefix(line, "  ") && !strings.HasPrefix(line, "    "):
			tier = strings.TrimSuffix(strings.TrimSpace(line), ":")
			out[tier] = map[string]string{}
		case in && strings.HasPrefix(line, "    "):
			k, v, _ := strings.Cut(strings.TrimSpace(line), ":")
			out[tier][k] = strings.TrimSpace(v)
		case !strings.HasPrefix(line, " "):
			in = false
		}
	}
	return out
}

func TestAnalysisLimitsMirrorYAML(t *testing.T) {
	y := yamlEntitlements(t)
	num := func(tier, key string) int {
		t.Helper()
		v, ok := y[tier][key]
		if !ok {
			t.Fatalf("%s.%s missing in entitlements.yaml", tier, key)
		}
		n, err := strconv.Atoi(v)
		if err != nil {
			t.Fatalf("%s.%s = %q: %v", tier, key, v, err)
		}
		return n
	}
	for _, tier := range []Tier{Free, Pro, Max} {
		e := For(tier)
		ts := string(tier)
		if got, want := e.CompareMax, num(ts, "compare.max"); got != want {
			t.Errorf("%s CompareMax = %d, yaml %d", ts, got, want)
		}
		if got, want := e.ScreenerSaved, num(ts, "screener.saved"); got != want {
			t.Errorf("%s ScreenerSaved = %d, yaml %d", ts, got, want)
		}
		if got, want := e.RadarLimit, num(ts, "radar.limit"); got != want {
			t.Errorf("%s RadarLimit = %d, yaml %d", ts, got, want)
		}
		if got, want := e.FinancialsQuarters, num(ts, "financials.quarters"); got != want {
			t.Errorf("%s FinancialsQuarters = %d, yaml %d", ts, got, want)
		}
	}
	if got, want := For(Free).DeskExtraPerDay, num("free", "desk.extra_symbols_per_day"); got != want {
		t.Errorf("free DeskExtraPerDay = %d, yaml %d", got, want)
	}
	if For(Free).DeskAllSymbols || !For(Pro).DeskAllSymbols {
		t.Error("desk.full_symbols: free=vn30, pro=all")
	}
	if y["max"]["sector_flows.foreign"] != "true" || !For(Max).SectorForeignFlows || For(Pro).SectorForeignFlows || For(Free).SectorForeignFlows {
		t.Error("sector_flows.foreign: max only")
	}
	if For(Team).CompareMax != For(Max).CompareMax {
		t.Error("team inherits max")
	}
}

func TestBacktestMirrorsYAML(t *testing.T) {
	y := yamlEntitlements(t)
	for _, tier := range []Tier{Free, Pro, Max} {
		ts := string(tier)
		want, ok := y[ts]["backtest"]
		if !ok {
			t.Fatalf("%s.backtest missing in entitlements.yaml", ts)
		}
		if got := For(tier).Backtest; got != want {
			t.Errorf("%s Backtest = %q, yaml %q", ts, got, want)
		}
	}
	if For(Team).Backtest != For(Max).Backtest {
		t.Error("team inherits max")
	}
}
