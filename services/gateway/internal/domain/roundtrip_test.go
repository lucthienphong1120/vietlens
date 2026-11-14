package domain

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

const fixtureDir = "../../../../packages/contracts/fixtures/gateway"

func readFixture(t *testing.T, name string) []byte {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(fixtureDir, name))
	if err != nil {
		t.Fatal(err)
	}
	return b
}

// sameJSON fails unless a and b are semantically equal JSON documents.
func sameJSON(t *testing.T, name string, a, b []byte) {
	t.Helper()
	var x, y any
	if err := json.Unmarshal(a, &x); err != nil {
		t.Fatalf("%s: fixture: %v", name, err)
	}
	if err := json.Unmarshal(b, &y); err != nil {
		t.Fatalf("%s: marshalled: %v", name, err)
	}
	if !reflect.DeepEqual(x, y) {
		t.Errorf("%s: round trip changed the document\nwant %s\ngot  %s", name, a, b)
	}
}

func TestContractFixturesRoundTrip(t *testing.T) {
	t.Run("stock-view", func(t *testing.T) {
		raw := readFixture(t, "stock-view.json")
		var envs []Envelope[StockView]
		if err := json.Unmarshal(raw, &envs); err != nil {
			t.Fatal(err)
		}
		if len(envs) != 2 {
			t.Fatalf("fixture must hold [pro, free], got %d", len(envs))
		}
		if p := envs[0].Data.Plan; p.Locked || len(p.Value) != 6 || p.Value[0].Label != "Vùng mua" {
			t.Errorf("pro plan must be open with 6 items: %+v", p)
		}
		if p := envs[1].Data.Plan; !p.Locked || p.Upgrade != "pro" || len(p.Value) != 0 {
			t.Errorf("free plan must be locked/pro: %+v", p)
		}
		out, err := json.Marshal(envs)
		if err != nil {
			t.Fatal(err)
		}
		sameJSON(t, "stock-view", raw, out)
	})

	t.Run("bars-columnar", func(t *testing.T) {
		raw := readFixture(t, "bars-columnar.json")
		var env Envelope[BarsColumnar]
		if err := json.Unmarshal(raw, &env); err != nil {
			t.Fatal(err)
		}
		d := env.Data
		if d.Symbol != "HPG" || d.TF != "1D" || len(d.T) != 5 || len(d.C) != 5 || len(d.V) != 5 {
			t.Fatalf("decoded: %+v", d)
		}
		if d.C[4] != 21200 || d.T[4] != "2026-11-06" {
			t.Errorf("last bar: t=%s c=%d", d.T[4], d.C[4])
		}
		out, err := json.Marshal(env)
		if err != nil {
			t.Fatal(err)
		}
		sameJSON(t, "bars-columnar", raw, out)
	})

	t.Run("bars locked 1m", func(t *testing.T) {
		env := Envelope[Lockable[BarsColumnar]]{Data: Lockable[BarsColumnar]{}.Lock("max")}
		b, err := json.Marshal(env.Data)
		if err != nil {
			t.Fatal(err)
		}
		sameJSON(t, "locked", []byte(`{"locked":true,"upgrade":"max"}`), b)
	})
}
