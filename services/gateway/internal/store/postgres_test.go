package store

import (
	"context"
	"errors"
	"os"
	"testing"
	"time"
)

// Integration test. Needs the dev stack with migrations, seed and
// `task ingest:slice` applied:
//
//	HM_TEST_DATABASE_URL=$GATEWAY_DATABASE_URL go test ./internal/store -run TestPostgres
//
// Gated on HM_TEST_DATABASE_URL, not DATABASE_URL, which the Taskfile exports
// as a superuser URL into every task.
//
// API assumed: NewPostgres(ctx, url string) (*Postgres, error); (*Postgres).Close();
// Postgres implements Store.
func TestPostgresStockAndBarsHPG(t *testing.T) {
	url := os.Getenv("HM_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("HM_TEST_DATABASE_URL not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	pg, err := NewPostgres(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer pg.Close()
	var _ Store = pg

	v, meta, err := pg.Stock(ctx, "HPG")
	if err != nil {
		t.Fatal(err)
	}
	if v.Symbol != "HPG" || v.Verdict != "Mua sớm" || v.Price <= 0 {
		t.Errorf("stock: %+v", v.StockRow)
	}
	if v.Plan.Locked || len(v.Plan.Value) != 6 {
		t.Errorf("seeded plan must be an open list of 6: %+v", v.Plan)
	}
	if meta.Source != "db" {
		t.Errorf("meta: %+v", meta)
	}

	from := time.Now().AddDate(-1, 0, 0)
	bars, _, err := pg.Bars(ctx, "HPG", "1D", from)
	if err != nil {
		t.Fatal(err)
	}
	if len(bars.T) < 200 {
		t.Fatalf("want >= 200 bars in the last year, got %d", len(bars.T))
	}
	for _, col := range [][]int64{bars.O, bars.H, bars.L, bars.C, bars.V} {
		if len(col) != len(bars.T) {
			t.Fatalf("ragged columns: %d vs %d", len(col), len(bars.T))
		}
	}
	for i := 1; i < len(bars.T); i++ {
		if bars.T[i] <= bars.T[i-1] { // YYYY-MM-DD sorts lexically
			t.Fatalf("t not strictly increasing at %d: %s <= %s", i, bars.T[i], bars.T[i-1])
		}
	}
	if bars.T[0] < from.Format("2006-01-02") {
		t.Errorf("first bar %s is before from", bars.T[0])
	}

	if _, _, err := pg.Stock(ctx, "ZZZZ"); !errors.Is(err, ErrNotFound) {
		t.Errorf("unknown stock: %v", err)
	}
	if _, _, err := pg.Bars(ctx, "ZZZZ", "1D", from); !errors.Is(err, ErrNotFound) {
		t.Errorf("unknown bars: %v", err)
	}
}
