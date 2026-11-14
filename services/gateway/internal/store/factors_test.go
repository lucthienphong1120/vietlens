package store

// T4/T5 (RED) — Postgres.FactorLibrary, FactorIC and Ensemble over a temp database (testdb_test.go).
//
// API pinned by these tests (the coder must make these compile):
//
//	type FactorStore interface {
//	    FactorLibrary(ctx) ([]domain.Factor, domain.Meta, error)
//	    FactorIC(ctx, name string, horizon int) (domain.FactorIC, domain.Meta, error)
//	    Ensemble(ctx) (domain.EnsembleView, domain.Meta, error)
//	}
//	domain.Factor{Name, Expression, Source, Status string; Metrics []FactorMetric}  // metrics ordered by horizon
//	domain.FactorMetric{Horizon int; WindowStart, WindowEnd string; IC, RankIC, ICIR, RankICIR, Hit,
//	    Coverage, Turnover *float64; NDays *int; Direction int; Accepted bool; ValidatedAt time.Time}
//	domain.FactorIC{Name string; Horizon int; D []string; IC, RankIC []*float64}   // D "YYYY-MM-DD" ascending
//	domain.EnsembleView{Members []EnsembleMember; Market *MarketInfo; Cycle *CycleSummary}
//	domain.EnsembleMember{Horizon int; Factor string; Weight float64; Direction int; Suitability, RankICIR *float64}
//	domain.MarketInfo{D string; Trend, Volatility, Correlation, Breadth *float64; RegimeState *string; ExposurePct *int}
//	domain.CycleSummary{D, Status string; RegimeState *string; ExposurePct *int;
//	    Choice, Book, Feedback json.RawMessage; StartedAt time.Time; FinishedAt *time.Time}   // never the error text
//
// Meta: source "db"; library asOf = max validated_at, IC asOf = last d; empty -> Missing "factors"/"ensemble"/
// "market_info"/"cycle". Unknown factor name -> ErrNotFound.

import (
	"context"
	"encoding/json"
	"errors"
	"reflect"
	"strings"
	"testing"
	"time"
)

// openStoreDB opens a Postgres store over a fresh temp database seeded with seed
// (as hm_gateway when GATEWAY_DATABASE_URL is set). Shared by factors/backtests/jobs tests.
func openStoreDB(t *testing.T, seed string) (*Postgres, context.Context) {
	t.Helper()
	url := tempDB(t, seed)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	t.Cleanup(cancel)
	pg, err := NewPostgres(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pg.Close)
	return pg, ctx
}

func missingHas(m []string, want string) bool {
	for _, s := range m {
		if s == want {
			return true
		}
	}
	return false
}

// sameJSON reports whether raw decodes to the same value as want (a JSON text).
func sameJSON(t *testing.T, name string, raw json.RawMessage, want string) {
	t.Helper()
	var a, b any
	if err := json.Unmarshal(raw, &a); err != nil {
		t.Errorf("%s: %q is not JSON: %v", name, raw, err)
		return
	}
	if err := json.Unmarshal([]byte(want), &b); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(a, b) {
		t.Errorf("%s = %s, want %s", name, raw, want)
	}
}

// factorSeed:
//
//	AAA  active seed; h5 has two windows (older validated_at, newer validated_at with NULL rank_ic),
//	     h10 one row, h20 two rows with the SAME validated_at (newer window_end wins)
//	BBB  retired llm factor with a single h5 row: still listed, status shown
//	CCC  candidate, no metrics at all: listed with empty metrics
const factorSeed = `
INSERT INTO mkt.factors (name, expression, source, status, factors_version) VALUES
  ('AAA', 'rank($close)', 'seed', 'active', '1.1.0'),
  ('BBB', 'ts_mean($volume, 5)', 'llm', 'retired', '1.1.0'),
  ('CCC', 'delta($close, 1)', 'manual', 'candidate', '1.1.0');
INSERT INTO mkt.factor_metrics (factor, horizon, window_start, window_end, ic, rank_ic, icir, rank_icir, hit, coverage,
    turnover, n_days, direction, accepted, validated_at, factors_version) VALUES
  ('AAA', 5, '2024-01-01', '2026-06-30', 0.01, 0.02, 0.1, 0.2, 0.5, 0.9, 0.3, 400, 1, false, '2026-07-01 10:00+00', '1.1.0'),
  ('AAA', 5, '2024-01-01', '2026-10-31', 0.03, NULL, 0.3, 0.4, 0.55, 0.95, 0.25, 440, 1, true, '2026-11-01 10:00+00', '1.1.0'),
  ('AAA', 10, '2024-01-01', '2026-10-31', 0.04, 0.05, 0.5, 0.6, 0.6, 0.9, 0.2, 440, -1, true, '2026-11-01 10:00+00', '1.1.0'),
  ('AAA', 20, '2024-01-01', '2026-09-30', 0.07, 0.07, 0.7, 0.7, 0.6, 0.9, 0.2, 420, 1, false, '2026-11-02 10:00+00', '1.1.0'),
  ('AAA', 20, '2024-01-01', '2026-10-31', 0.08, 0.08, 0.8, 0.8, 0.6, 0.9, 0.2, 440, 1, true, '2026-11-02 10:00+00', '1.1.0'),
  ('BBB', 5, '2024-01-01', '2026-10-31', -0.02, -0.02, -0.2, -0.2, 0.4, 0.8, 0.5, 440, -1, false, '2026-11-01 10:00+00', '1.1.0');
INSERT INTO mkt.factor_ic_daily (factor, horizon, d, ic, rank_ic, n) VALUES
  ('AAA', 5, '2026-11-04', 0.10, 0.11, 100),
  ('AAA', 5, '2026-11-02', 0.20, 0.21, 100),
  ('AAA', 5, '2026-11-03', NULL, NULL, 12),
  ('AAA', 10, '2026-11-02', 0.90, 0.91, 100);
`

func TestFactorLibraryLatestMetricsPerHorizon(t *testing.T) {
	pg, ctx := openStoreDB(t, factorSeed)
	var _ FactorStore = pg
	list, meta, err := pg.FactorLibrary(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 3 {
		t.Fatalf("factors = %d, want 3 (every status listed)", len(list))
	}
	for i, n := range []string{"AAA", "BBB", "CCC"} {
		if list[i].Name != n {
			t.Fatalf("factor[%d] = %s, want %s (ordered by name)", i, list[i].Name, n)
		}
	}
	a, b, c := list[0], list[1], list[2]
	if a.Expression != "rank($close)" || a.Source != "seed" || a.Status != "active" {
		t.Errorf("AAA = %+v", a)
	}
	if b.Status != "retired" || b.Source != "llm" {
		t.Errorf("BBB = %+v, a retired factor stays listed with its status", b)
	}
	if c.Status != "candidate" || len(c.Metrics) != 0 {
		t.Errorf("CCC = %+v, want candidate with empty metrics", c)
	}

	if len(a.Metrics) != 3 {
		t.Fatalf("AAA metrics = %d, want 3 (one per horizon)", len(a.Metrics))
	}
	for i, h := range []int{5, 10, 20} {
		if a.Metrics[i].Horizon != h {
			t.Fatalf("AAA metrics[%d].Horizon = %d, want %d (ordered by horizon)", i, a.Metrics[i].Horizon, h)
		}
	}
	h5 := a.Metrics[0]
	if h5.WindowEnd != "2026-10-31" {
		t.Errorf("h5 window_end = %s, want the newer validation 2026-10-31", h5.WindowEnd)
	}
	nearF(t, "h5.ic", h5.IC, 0.03)
	nilF(t, "h5.rank_ic", h5.RankIC)
	if !h5.Accepted || h5.Direction != 1 || h5.NDays == nil || *h5.NDays != 440 {
		t.Errorf("h5 = %+v", h5)
	}
	if !h5.ValidatedAt.Equal(time.Date(2026, 11, 1, 10, 0, 0, 0, time.UTC)) {
		t.Errorf("h5 validated_at = %v", h5.ValidatedAt)
	}
	if a.Metrics[1].Direction != -1 {
		t.Errorf("h10 direction = %d, want -1", a.Metrics[1].Direction)
	}
	if a.Metrics[2].WindowEnd != "2026-10-31" {
		t.Errorf("h20 window_end = %s, want the newer window on a validated_at tie", a.Metrics[2].WindowEnd)
	}
	if len(b.Metrics) != 1 || b.Metrics[0].Direction != -1 {
		t.Errorf("BBB metrics = %+v", b.Metrics)
	}

	if meta.Source != "db" {
		t.Errorf("source = %q, want db", meta.Source)
	}
	if want := time.Date(2026, 11, 2, 10, 0, 0, 0, time.UTC); !meta.AsOf.Equal(want) {
		t.Errorf("asOf = %v, want max validated_at %v", meta.AsOf, want)
	}
	if len(meta.Missing) != 0 {
		t.Errorf("missing = %v, want none", meta.Missing)
	}
}

func TestFactorLibraryEmpty(t *testing.T) {
	pg, ctx := openStoreDB(t, "SELECT 1")
	list, meta, err := pg.FactorLibrary(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 0 || !missingHas(meta.Missing, "factors") {
		t.Errorf("list=%d missing=%v, want empty + Missing factors", len(list), meta.Missing)
	}
}

func TestFactorICSeries(t *testing.T) {
	pg, ctx := openStoreDB(t, factorSeed)
	ic, meta, err := pg.FactorIC(ctx, "AAA", 5)
	if err != nil {
		t.Fatal(err)
	}
	if ic.Name != "AAA" || ic.Horizon != 5 {
		t.Errorf("ic = %s h%d", ic.Name, ic.Horizon)
	}
	if want := []string{"2026-11-02", "2026-11-03", "2026-11-04"}; !reflect.DeepEqual(ic.D, want) {
		t.Fatalf("D = %v, want %v (ascending, horizon 5 only)", ic.D, want)
	}
	if len(ic.IC) != 3 || len(ic.RankIC) != 3 {
		t.Fatalf("columns IC=%d RankIC=%d, want 3 each", len(ic.IC), len(ic.RankIC))
	}
	nearF(t, "ic[0]", ic.IC[0], 0.20)
	nilF(t, "ic[1] (NULL stays nil, never 0)", ic.IC[1])
	nilF(t, "rank_ic[1]", ic.RankIC[1])
	nearF(t, "rank_ic[2]", ic.RankIC[2], 0.11)
	if meta.Source != "db" || !meta.AsOf.Equal(time.Date(2026, 11, 4, 0, 0, 0, 0, meta.AsOf.Location())) {
		t.Errorf("meta = %+v, want source db and asOf = last d 2026-11-04", meta)
	}

	h10, _, err := pg.FactorIC(ctx, "AAA", 10)
	if err != nil || len(h10.D) != 1 {
		t.Errorf("h10: %v, D=%v", err, h10.D)
	}

	// a known factor with no IC rows is not an error, but it is flagged and its asOf is not invented
	none, nmeta, err := pg.FactorIC(ctx, "CCC", 5)
	if err != nil || len(none.D) != 0 {
		t.Errorf("CCC: err=%v D=%v, want empty and no error", err, none.D)
	}
	if !missingHas(nmeta.Missing, "ic") || !nmeta.AsOf.IsZero() {
		t.Errorf("CCC meta = %+v, want Missing [ic] and a zero asOf", nmeta)
	}
	if _, _, err := pg.FactorIC(ctx, "ZZZ", 5); !errors.Is(err, ErrNotFound) {
		t.Errorf("unknown factor err = %v, want ErrNotFound", err)
	}
}

func TestFactorICUnknownOnEmptyDB(t *testing.T) {
	pg, ctx := openStoreDB(t, "SELECT 1")
	if _, _, err := pg.FactorIC(ctx, "AAA", 5); !errors.Is(err, ErrNotFound) {
		t.Errorf("err = %v, want ErrNotFound", err)
	}
}

// ensembleSeed: latest ensemble day 2026-11-06 (h5 x2, h10 x1); 2026-11-05 members are excluded.
// Latest market_info 2026-11-06 (correlation NULL), latest cycle 2026-11-06 failed with an error text.
const ensembleSeed = `
INSERT INTO mkt.factors (name, expression, source, status, factors_version) VALUES
  ('AAA', 'rank($close)', 'seed', 'active', '1.1.0'),
  ('BBB', 'ts_mean($volume, 5)', 'seed', 'active', '1.1.0'),
  ('CCC', 'delta($close, 1)', 'seed', 'active', '1.1.0');
INSERT INTO mkt.factor_ensemble_daily (d, horizon, factor, weight, direction, suitability, rank_icir, train_start, train_end, factors_version) VALUES
  ('2026-11-05', 5, 'CCC', 1.0, 1, 0.5, 0.5, '2024-01-01', '2026-11-04', '1.1.0'),
  ('2026-11-06', 5, 'AAA', 0.3, 1, 0.2, 0.4, '2024-01-01', '2026-11-05', '1.1.0'),
  ('2026-11-06', 5, 'BBB', 0.7, -1, NULL, 0.6, '2024-01-01', '2026-11-05', '1.1.0'),
  ('2026-11-06', 10, 'CCC', 1.0, 1, 0.1, 0.3, '2024-01-01', '2026-11-05', '1.1.0');
INSERT INTO mkt.market_info_daily (d, trend, volatility, correlation, breadth, regime_state, exposure_pct, factors_version) VALUES
  ('2026-11-05', 0.1, 0.2, 0.3, 0.4, 'correction', 40, '1.1.0'),
  ('2026-11-06', 0.5, 0.15, NULL, 0.65, 'uptrend_pressure', 60, '1.1.0');
INSERT INTO mkt.factor_cycles (d, status, regime_state, exposure_pct, choice, book, feedback, error, started_at, finished_at) VALUES
  ('2026-11-05', 'ok', 'correction', 40, '{"old": true}', NULL, NULL, NULL, '2026-11-05 11:00+00', '2026-11-05 11:05+00'),
  ('2026-11-06', 'failed', 'uptrend_pressure', 60, '{"variant": "top_k", "k": 20}', '{"nav": 1000000000, "names": 12}',
   '{"reviews": ["AAA"]}', 'secret-trace-do-not-leak', '2026-11-06 11:00+00', '2026-11-06 11:07+00');
`

func TestEnsembleLatestDayAndCycle(t *testing.T) {
	pg, ctx := openStoreDB(t, ensembleSeed)
	view, meta, err := pg.Ensemble(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(view.Members) != 3 {
		t.Fatalf("members = %d, want 3 (the 11-05 member is excluded)", len(view.Members))
	}
	type key struct {
		h int
		f string
	}
	var got []key
	for _, m := range view.Members {
		got = append(got, key{m.Horizon, m.Factor})
	}
	if want := []key{{5, "BBB"}, {5, "AAA"}, {10, "CCC"}}; !reflect.DeepEqual(got, want) {
		t.Errorf("member order = %v, want %v (horizon, then weight desc)", got, want)
	}
	m0 := view.Members[0]
	if m0.Direction != -1 || m0.Weight < 0.69 || m0.Weight > 0.71 {
		t.Errorf("BBB = %+v", m0)
	}
	if m0.Suitability != nil {
		t.Errorf("BBB suitability = %v, want nil (NULL stays nil)", *m0.Suitability)
	}
	nearF(t, "BBB rank_icir", m0.RankICIR, 0.6)

	if view.Market == nil {
		t.Fatal("market = nil, want the 2026-11-06 row")
	}
	mk := view.Market
	if mk.D != "2026-11-06" || mk.RegimeState == nil || *mk.RegimeState != "uptrend_pressure" ||
		mk.ExposurePct == nil || *mk.ExposurePct != 60 {
		t.Errorf("market = %+v", mk)
	}
	nearF(t, "market.trend", mk.Trend, 0.5)
	nilF(t, "market.correlation", mk.Correlation)

	if view.Cycle == nil {
		t.Fatal("cycle = nil, want the 2026-11-06 row")
	}
	cy := view.Cycle
	if cy.D != "2026-11-06" || cy.Status != "failed" || cy.ExposurePct == nil || *cy.ExposurePct != 60 {
		t.Errorf("cycle = %+v", cy)
	}
	sameJSON(t, "choice", cy.Choice, `{"variant": "top_k", "k": 20}`)
	sameJSON(t, "book", cy.Book, `{"nav": 1000000000, "names": 12}`)
	sameJSON(t, "feedback", cy.Feedback, `{"reviews": ["AAA"]}`)
	if !cy.StartedAt.Equal(time.Date(2026, 11, 6, 11, 0, 0, 0, time.UTC)) || cy.FinishedAt == nil {
		t.Errorf("cycle times = %v / %v", cy.StartedAt, cy.FinishedAt)
	}
	body, _ := json.Marshal(view)
	if strings.Contains(string(body), "secret-trace") {
		t.Error("the cycle error text leaked into the view")
	}
	if meta.Source != "db" || len(meta.Missing) != 0 {
		t.Errorf("meta = %+v, want source db and nothing missing", meta)
	}
}

func TestEnsembleEmptyDB(t *testing.T) {
	pg, ctx := openStoreDB(t, "SELECT 1")
	view, meta, err := pg.Ensemble(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(view.Members) != 0 || view.Market != nil || view.Cycle != nil {
		t.Errorf("view = %+v, want empty members and nil market/cycle", view)
	}
	for _, w := range []string{"ensemble", "market_info", "cycle"} {
		if !missingHas(meta.Missing, w) {
			t.Errorf("missing = %v, want %q", meta.Missing, w)
		}
	}
}

func TestEnsembleOnlyCycleKeepsOtherFlags(t *testing.T) {
	pg, ctx := openStoreDB(t, `INSERT INTO mkt.factor_cycles (d, status) VALUES ('2026-11-06', 'running')`)
	view, meta, err := pg.Ensemble(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if view.Cycle == nil || view.Cycle.Status != "running" || view.Cycle.FinishedAt != nil {
		t.Errorf("cycle = %+v", view.Cycle)
	}
	if missingHas(meta.Missing, "cycle") || !missingHas(meta.Missing, "ensemble") || !missingHas(meta.Missing, "market_info") {
		t.Errorf("missing = %v, want ensemble + market_info only", meta.Missing)
	}
}

func TestEnsembleReportsItsOwnSessionDate(t *testing.T) {
	pg, ctx := openStoreDB(t, ensembleSeed)
	view, _, err := pg.Ensemble(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if view.D == nil || *view.D != "2026-11-06" {
		t.Errorf("d = %v, want the members' session 2026-11-06", view.D)
	}

	older := `
INSERT INTO mkt.factors (name, expression, source, status, factors_version) VALUES ('AAA', 'rank($close)', 'seed', 'active', '1.1.0');
INSERT INTO mkt.factor_ensemble_daily (d, horizon, factor, weight, direction, suitability, rank_icir, train_start, train_end, factors_version) VALUES
  ('2026-11-04', 5, 'AAA', 1.0, 1, 0.2, 0.4, '2024-01-01', '2026-11-03', '1.1.0');
INSERT INTO mkt.factor_cycles (d, status) VALUES ('2026-11-06', 'running');
`
	pg2, ctx2 := openStoreDB(t, older)
	view, _, err = pg2.Ensemble(ctx2)
	if err != nil {
		t.Fatal(err)
	}
	if view.D == nil || *view.D != "2026-11-04" || view.Cycle == nil || view.Cycle.D != "2026-11-06" {
		t.Errorf("d = %v cycle = %+v, want the ensemble's own 2026-11-04 next to the 2026-11-06 cycle", view.D, view.Cycle)
	}
	empty, ectx := openStoreDB(t, "SELECT 1")
	if v, _, err := empty.Ensemble(ectx); err != nil || v.D != nil {
		t.Errorf("empty: d = %v err = %v, want nil", v.D, err)
	}
}

func TestEnsembleCycleJSONNullsAndFeedbackList(t *testing.T) {
	// a failed cycle has NULL choice/book/feedback: they must stay JSON null, never {} or "null" text
	pg, ctx := openStoreDB(t, `INSERT INTO mkt.factor_cycles (d, status, error) VALUES ('2026-11-06', 'failed', 'boom')`)
	view, _, err := pg.Ensemble(ctx)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := json.Marshal(view.Cycle)
	var got map[string]any
	if err := json.Unmarshal(body, &got); err != nil {
		t.Fatal(err)
	}
	for _, k := range []string{"choice", "book", "feedback"} {
		if v, ok := got[k]; !ok || v != nil {
			t.Errorf("failed cycle %s = %v (present %v), want JSON null", k, v, ok)
		}
	}

	// an ok cycle's feedback is a list of objects
	pg, ctx = openStoreDB(t, `INSERT INTO mkt.factor_cycles (d, status, choice, book, feedback)
VALUES ('2026-11-06', 'ok', '{"k": 1}', '{"n": 2}', '[{"factor": "AAA", "verdict": "keep"}, {"factor": "BBB"}]')`)
	view, _, err = pg.Ensemble(ctx)
	if err != nil {
		t.Fatal(err)
	}
	sameJSON(t, "feedback", view.Cycle.Feedback, `[{"factor": "AAA", "verdict": "keep"}, {"factor": "BBB"}]`)
	sameJSON(t, "choice", view.Cycle.Choice, `{"k": 1}`)
}
