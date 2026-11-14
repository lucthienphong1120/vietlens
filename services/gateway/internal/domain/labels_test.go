package domain

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestLabelsRoundTrip(t *testing.T) {
	for _, p := range SectorPhases() {
		if got, ok := SectorPhaseFromLabel(p.Label()); !ok || got != p {
			t.Errorf("phase %q does not round-trip", p)
		}
	}
	for _, v := range Verdicts() {
		if got, ok := VerdictFromLabel(v.Label()); !ok || got != v {
			t.Errorf("verdict %q does not round-trip", v)
		}
	}
	for _, s := range Stages() {
		if got, ok := StageFromLabel(s.Label()); !ok || got != s {
			t.Errorf("stage %q does not round-trip", s)
		}
	}
	if n := len(Verdicts()); n != 5 {
		t.Errorf("want 5 verdicts, got %d", n)
	}
	if n := len(Stages()); n != 7 {
		t.Errorf("want 7 stages, got %d", n)
	}
	if VerdictEarly.Rank() != 5 || VerdictOut.Rank() != 1 {
		t.Error("verdict ranks must follow doc 10 §1")
	}
}

// The web snapshot is the first contract test (docs/06-upgrade-plan.md R3):
// every label it uses must be a known canonical label.
func TestSnapshotLabelsAreCanonical(t *testing.T) {
	path := filepath.Join("..", "..", "..", "..", "apps", "web", "src", "data", "stocks.json")
	b, err := os.ReadFile(path)
	if err != nil {
		t.Skipf("snapshot not available: %v", err)
	}
	var rows []StockRow
	if err := json.Unmarshal(b, &rows); err != nil {
		t.Fatal(err)
	}
	for _, r := range rows {
		if _, ok := SectorPhaseFromLabel(r.Phase); !ok {
			t.Errorf("%s: unknown phase %q", r.Symbol, r.Phase)
		}
		if _, ok := StageFromLabel(r.Stage); !ok {
			t.Errorf("%s: unknown stage %q", r.Symbol, r.Stage)
		}
		if _, ok := VerdictFromLabel(r.Verdict); !ok {
			t.Errorf("%s: unknown verdict %q", r.Symbol, r.Verdict)
		}
		if !r.Exchange.Valid() {
			t.Errorf("%s: unknown exchange %q", r.Symbol, r.Exchange)
		}
	}
}

func TestLockableJSON(t *testing.T) {
	open := Open([]PlanItem{{Label: "Vùng mua", Value: "33.20 – 34.85"}})
	b, _ := json.Marshal(open)
	if string(b) != `[{"label":"Vùng mua","value":"33.20 – 34.85"}]` {
		t.Fatalf("open: %s", b)
	}
	b, _ = json.Marshal(open.Lock("pro"))
	if string(b) != `{"locked":true,"upgrade":"pro"}` {
		t.Fatalf("locked: %s", b)
	}
	var back Lockable[[]PlanItem]
	if err := json.Unmarshal(b, &back); err != nil || !back.Locked || back.Value != nil {
		t.Fatalf("unmarshal locked: %+v %v", back, err)
	}
	if err := json.Unmarshal([]byte("null"), &back); err != nil || back.Locked || back.Value != nil {
		t.Fatalf("unmarshal null: %+v %v", back, err)
	}
}
