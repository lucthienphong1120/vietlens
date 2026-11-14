package store

// T6/T7 (RED) — Postgres.Backtests, BacktestNAV and PaperBooks over a temp database.
//
// API pinned by these tests:
//
//	type BacktestStore interface {
//	    Backtests(ctx) ([]domain.Backtest, domain.Meta, error)
//	    BacktestNAV(ctx, id int64) (domain.BacktestNav, domain.Meta, error)
//	    PaperBooks(ctx) ([]domain.PaperBook, domain.Meta, error)
//	}
//	domain.Backtest{ID int64; Kind string; UseRegime bool; SuitabilitySessions int; WindowStart, WindowEnd string;
//	    Metrics, Config json.RawMessage; CreatedAt time.Time}
//	domain.BacktestNav{BacktestID int64; D []string; Nav []float64; BenchNav, EwNav, Gross []*float64; NNames []*int}
//	domain.PaperBook{BacktestID int64; UseRegime bool; D []string; Nav []float64; EwNav, BenchNav, Cash, Gross []*float64;
//	    NNames []*int; Latest *PaperLatest}
//	domain.PaperLatest{D string; Holdings, Targets, Orders json.RawMessage}
//
// "Frozen" = newest ok method-2 row per (kind, use_regime): the run must be mkt.ingestion_runs.status 'ok',
// config->>'method_version' = '2', newest id first (mirrors pf_runner.frozen_books). Paper books use only the
// frozen walk_forward ids. Meta: source "db"; backtests asOf = max created_at; paper asOf = max d.

import (
	"errors"
	"reflect"
	"sort"
	"testing"
	"time"
)

// backtestSeed (ids explicit):
//
//	run 1 ok, run 2 failed, run 3 ok, run 4 running
//	id1  run1 walk_forward method 1                       -> ignored (wrong method)
//	id2  run1 walk_forward method 2, regime=false          -> superseded by id3
//	id3  run3 walk_forward method 2, regime=false          -> FROZEN
//	id4  run2 walk_forward method 2, regime=false (newest) -> failed run, ignored
//	id5  run3 holdout      method 2, regime=false          -> FROZEN
//	id6  run3 walk_forward method 2, regime=true           -> FROZEN
//	id7  run4 holdout      method 2, regime=false (newest) -> running run, ignored
const backtestSeed = `
INSERT INTO mkt.ingestion_runs (id, job, source, status) OVERRIDING SYSTEM VALUE VALUES
  (1, 'factors', 't', 'ok'), (2, 'factors', 't', 'failed'), (3, 'factors', 't', 'ok'), (4, 'factors', 't', 'running');
INSERT INTO mkt.portfolio_backtests (id, created_at, run_id, kind, suitability_sessions, window_start, window_end, config, metrics, factors_version)
OVERRIDING SYSTEM VALUE VALUES
  (1, '2026-10-01 00:00+00', 1, 'walk_forward', 60, '2025-01-01', '2026-09-30', '{"method_version": 1, "use_regime": false}', '{"portfolio": {"sharpe": 0.1}}', '1.1.0'),
  (2, '2026-10-02 00:00+00', 1, 'walk_forward', 60, '2025-01-01', '2026-09-30', '{"method_version": 2, "use_regime": false}', '{"portfolio": {"sharpe": 0.2}}', '1.1.0'),
  (3, '2026-11-01 00:00+00', 3, 'walk_forward', 60, '2025-01-01', '2026-10-30', '{"method_version": 2, "use_regime": false, "picks": ["AAA"]}', '{"portfolio": {"sharpe": 0.3, "max_drawdown": null}}', '1.1.0'),
  (4, '2026-11-03 00:00+00', 2, 'walk_forward', 60, '2025-01-01', '2026-10-30', '{"method_version": 2, "use_regime": false}', '{"portfolio": {"sharpe": 9}}', '1.1.0'),
  (5, '2026-11-02 00:00+00', 3, 'holdout', 120, '2026-01-01', '2026-10-30', '{"method_version": 2, "use_regime": false}', '{"portfolio": {"sharpe": 0.5}}', '1.1.0'),
  (6, '2026-11-01 12:00+00', 3, 'walk_forward', 90, '2025-01-01', '2026-10-30', '{"method_version": 2, "use_regime": true}', '{"portfolio": {"sharpe": 0.6}}', '1.1.0'),
  (7, '2026-11-04 00:00+00', 4, 'holdout', 120, '2026-01-01', '2026-10-30', '{"method_version": 2, "use_regime": false}', '{"portfolio": {"sharpe": 8}}', '1.1.0');
INSERT INTO mkt.portfolio_backtest_nav (backtest_id, d, nav, bench_nav, ew_nav, gross, n_names) VALUES
  (3, '2026-10-30', 1010000000, 990000000, 1005000000, 0.5, 12),
  (3, '2026-10-28', 1000000000, 1000000000, 1000000000, NULL, 0),
  (3, '2026-10-29', 1002000000, NULL, NULL, 0.9, NULL),
  (2, '2026-10-01', 111, 111, 111, 1, 1),
  (4, '2026-10-01', 222, 222, 222, 1, 1);
`

func TestBacktestsNewestOkMethod2PerVariant(t *testing.T) {
	pg, ctx := openStoreDB(t, backtestSeed)
	var _ BacktestStore = pg
	list, meta, err := pg.Backtests(ctx)
	if err != nil {
		t.Fatal(err)
	}
	var ids []int64
	byID := map[int64]int{}
	for i, b := range list {
		ids = append(ids, b.ID)
		byID[b.ID] = i
	}
	sort.Slice(ids, func(i, j int) bool { return ids[i] < ids[j] })
	if want := []int64{3, 5, 6}; !reflect.DeepEqual(ids, want) {
		t.Fatalf("ids = %v, want %v (newest ok method-2 per kind x use_regime; failed/running/method-1/superseded ignored)", ids, want)
	}
	b3, b5, b6 := list[byID[3]], list[byID[5]], list[byID[6]]
	if b3.Kind != "walk_forward" || b3.UseRegime || b3.SuitabilitySessions != 60 ||
		b3.WindowStart != "2025-01-01" || b3.WindowEnd != "2026-10-30" {
		t.Errorf("id3 = %+v", b3)
	}
	if b5.Kind != "holdout" || b5.UseRegime || b5.SuitabilitySessions != 120 {
		t.Errorf("id5 = %+v", b5)
	}
	if b6.Kind != "walk_forward" || !b6.UseRegime {
		t.Errorf("id6 = %+v", b6)
	}
	sameJSON(t, "id3 metrics", b3.Metrics, `{"portfolio": {"sharpe": 0.3, "max_drawdown": null}}`)
	sameJSON(t, "id3 config", b3.Config, `{"method_version": 2, "use_regime": false, "picks": ["AAA"]}`)
	if meta.Source != "db" || len(meta.Missing) != 0 {
		t.Errorf("meta = %+v", meta)
	}
	if want := time.Date(2026, 11, 2, 0, 0, 0, 0, time.UTC); !meta.AsOf.Equal(want) {
		t.Errorf("asOf = %v, want max created_at of the frozen rows %v", meta.AsOf, want)
	}
}

func TestBacktestsEmpty(t *testing.T) {
	pg, ctx := openStoreDB(t, "SELECT 1")
	list, meta, err := pg.Backtests(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 0 || !missingHas(meta.Missing, "backtests") {
		t.Errorf("list=%d missing=%v, want empty + Missing backtests", len(list), meta.Missing)
	}
}

func TestBacktestsOnlyFailedRunsIsEmpty(t *testing.T) {
	pg, ctx := openStoreDB(t, `
INSERT INTO mkt.ingestion_runs (id, job, source, status) OVERRIDING SYSTEM VALUE VALUES (1, 'factors', 't', 'failed');
INSERT INTO mkt.portfolio_backtests (run_id, kind, suitability_sessions, window_start, window_end, config, metrics, factors_version)
VALUES (1, 'holdout', 60, '2025-01-01', '2026-01-01', '{"method_version": 2, "use_regime": false}', '{}', '1.1.0');`)
	list, meta, err := pg.Backtests(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 0 || !missingHas(meta.Missing, "backtests") {
		t.Errorf("list=%d missing=%v, want nothing frozen", len(list), meta.Missing)
	}
}

func TestBacktestNAVOnlyFrozen(t *testing.T) {
	pg, ctx := openStoreDB(t, backtestSeed)
	nav, meta, err := pg.BacktestNAV(ctx, 3)
	if err != nil {
		t.Fatal(err)
	}
	if nav.BacktestID != 3 {
		t.Errorf("backtestId = %d", nav.BacktestID)
	}
	if want := []string{"2026-10-28", "2026-10-29", "2026-10-30"}; !reflect.DeepEqual(nav.D, want) {
		t.Fatalf("D = %v, want ascending %v", nav.D, want)
	}
	if want := []float64{1000000000, 1002000000, 1010000000}; !reflect.DeepEqual(nav.Nav, want) {
		t.Errorf("Nav = %v, want %v", nav.Nav, want)
	}
	for name, col := range map[string]int{"BenchNav": len(nav.BenchNav), "EwNav": len(nav.EwNav), "Gross": len(nav.Gross), "NNames": len(nav.NNames)} {
		if col != 3 {
			t.Fatalf("%s has %d points, want 3 (columns stay aligned with D)", name, col)
		}
	}
	if nav.BenchNav[1] != nil || nav.EwNav[1] != nil {
		t.Errorf("NULL bench/ew on 10-29 must stay nil, got %v / %v", nav.BenchNav[1], nav.EwNav[1])
	}
	if nav.BenchNav[2] == nil || *nav.BenchNav[2] != 990000000 || nav.EwNav[2] == nil || *nav.EwNav[2] != 1005000000 {
		t.Errorf("bench/ew on 10-30 wrong: %v / %v", nav.BenchNav[2], nav.EwNav[2])
	}
	nilF(t, "gross[0]", nav.Gross[0])
	nearF(t, "gross[1]", nav.Gross[1], 0.9)
	if nav.NNames[1] != nil || nav.NNames[2] == nil || *nav.NNames[2] != 12 || nav.NNames[0] == nil || *nav.NNames[0] != 0 {
		t.Errorf("NNames = %v, want [0 nil 12] (0 stays 0, NULL stays nil)", nav.NNames)
	}
	if meta.Source != "db" || !meta.AsOf.Equal(time.Date(2026, 10, 30, 0, 0, 0, 0, meta.AsOf.Location())) {
		t.Errorf("meta = %+v, want asOf = last d", meta)
	}

	// 2 superseded, 4 failed run, 1 method 1, 7 running run, 999 absent: all unreachable.
	for _, id := range []int64{1, 2, 4, 7, 999, 0} {
		if _, _, err := pg.BacktestNAV(ctx, id); !errors.Is(err, ErrNotFound) {
			t.Errorf("id %d err = %v, want ErrNotFound", id, err)
		}
	}
}

func TestBacktestNAVFrozenWithoutPointsIsEmptyAndFlagged(t *testing.T) {
	pg, ctx := openStoreDB(t, backtestSeed)
	// id 5 (holdout) is frozen but has no NAV rows: found, empty columns, flagged, asOf not invented.
	nav, meta, err := pg.BacktestNAV(ctx, 5)
	if err != nil || len(nav.D) != 0 {
		t.Errorf("err=%v D=%v, want empty and no error", err, nav.D)
	}
	if !missingHas(meta.Missing, "nav") || !meta.AsOf.IsZero() {
		t.Errorf("meta = %+v, want Missing [nav] and a zero asOf", meta)
	}
}

// paperSeed adds paper_book_daily on top of backtestSeed:
//
//	id3 (frozen, regime=false): 3 days, targets only on the last
//	id6 (frozen, regime=true):  1 day
//	id2 (superseded) and id5 (holdout): rows that must be excluded
const paperSeed = backtestSeed + `
INSERT INTO mkt.paper_book_daily (backtest_id, d, use_regime, nav, ew_nav, bench_nav, cash, gross, n_names, holdings, orders, targets) VALUES
  (3, '2026-11-05', false, 1000000000, 1000000000, 1000000000, 1000000000, 0, 0, '{}', '[]', NULL),
  (3, '2026-11-06', false, 1010000000, 1005000000, NULL, 400000000, 0.6, 2, '{"AAA": 100, "BBB": 200}', '[{"symbol": "AAA", "side": "buy", "shares": 100}]', NULL),
  (3, '2026-11-07', false, 1020000000, 1008000000, 995000000, 380000000, 0.62, 2, '{"AAA": 100, "BBB": 200}', '[]', '{"AAA": 150, "CCC": 50}'),
  (6, '2026-11-07', true, 1001000000, 1008000000, 995000000, 800000000, 0.2, 1, '{"AAA": 10}', '[]', '{"AAA": 20}'),
  (2, '2026-11-08', false, 5, 5, 5, 5, 0.5, 1, '{"OLD": 1}', '[]', '{"OLD": 1}'),
  (5, '2026-11-09', false, 6, 6, 6, 6, 0.5, 1, '{"HOLD": 1}', '[]', '{"HOLD": 1}');
`

func TestPaperBooksFollowFrozenIds(t *testing.T) {
	pg, ctx := openStoreDB(t, paperSeed)
	books, meta, err := pg.PaperBooks(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(books) != 2 {
		t.Fatalf("books = %d, want 2 (frozen walk_forward ids 3 and 6 only; 2 and 5 excluded)", len(books))
	}
	b, r := books[0], books[1]
	if b.UseRegime || r.BacktestID != 6 || !r.UseRegime {
		t.Fatalf("order must be use_regime false then true, got %d/%v then %d/%v", b.BacktestID, b.UseRegime, r.BacktestID, r.UseRegime)
	}
	if b.BacktestID != 3 {
		t.Errorf("first backtestId = %d, want 3", b.BacktestID)
	}
	if want := []string{"2026-11-05", "2026-11-06", "2026-11-07"}; !reflect.DeepEqual(b.D, want) {
		t.Fatalf("D = %v, want %v", b.D, want)
	}
	if want := []float64{1000000000, 1010000000, 1020000000}; !reflect.DeepEqual(b.Nav, want) {
		t.Errorf("Nav = %v", b.Nav)
	}
	for name, n := range map[string]int{"EwNav": len(b.EwNav), "BenchNav": len(b.BenchNav), "Cash": len(b.Cash), "Gross": len(b.Gross), "NNames": len(b.NNames)} {
		if n != 3 {
			t.Fatalf("%s has %d points, want 3", name, n)
		}
	}
	if b.BenchNav[1] != nil {
		t.Errorf("bench on 11-06 = %v, want nil (NULL stays nil)", *b.BenchNav[1])
	}
	if b.BenchNav[2] == nil || *b.BenchNav[2] != 995000000 || b.Cash[2] == nil || *b.Cash[2] != 380000000 {
		t.Errorf("bench/cash on 11-07 wrong: %v / %v", b.BenchNav[2], b.Cash[2])
	}
	if b.NNames[0] == nil || *b.NNames[0] != 0 || b.NNames[2] == nil || *b.NNames[2] != 2 {
		t.Errorf("NNames = %v", b.NNames)
	}
	if b.Latest == nil {
		t.Fatal("latest = nil")
	}
	if b.Latest.D != "2026-11-07" {
		t.Errorf("latest.D = %s, want the last day with targets 2026-11-07", b.Latest.D)
	}
	sameJSON(t, "latest.holdings", b.Latest.Holdings, `{"AAA": 100, "BBB": 200}`)
	sameJSON(t, "latest.targets", b.Latest.Targets, `{"AAA": 150, "CCC": 50}`)
	sameJSON(t, "latest.orders", b.Latest.Orders, `[]`)
	if r.Latest == nil || r.Latest.D != "2026-11-07" {
		t.Errorf("regime latest = %+v", r.Latest)
	}
	sameJSON(t, "regime latest.holdings", r.Latest.Holdings, `{"AAA": 10}`)

	if meta.Source != "db" || len(meta.Missing) != 0 {
		t.Errorf("meta = %+v", meta)
	}
	if !meta.AsOf.Equal(time.Date(2026, 11, 7, 0, 0, 0, 0, meta.AsOf.Location())) {
		t.Errorf("asOf = %v, want max d of the frozen books 2026-11-07 (not 11-09 of the holdout)", meta.AsOf)
	}
}

func TestPaperBooksEmpty(t *testing.T) {
	// frozen backtests exist but no paper rows
	pg, ctx := openStoreDB(t, backtestSeed)
	books, meta, err := pg.PaperBooks(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(books) != 0 || !missingHas(meta.Missing, "paper_book") {
		t.Errorf("books=%d missing=%v, want empty + Missing paper_book", len(books), meta.Missing)
	}
}
