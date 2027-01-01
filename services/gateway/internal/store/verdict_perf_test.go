package store

import (
	"errors"
	"testing"
)

func TestVerdictPerformanceNewestSet(t *testing.T) {
	pg, ctx := openStoreDB(t, "SELECT 1")
	if _, err := pg.VerdictPerformance(ctx); !errors.Is(err, ErrNotFound) {
		t.Fatalf("empty table: %v, want ErrNotFound", err)
	}
	pg, ctx = openStoreDB(t, `
INSERT INTO mkt.verdict_performance (computed_at, verdict, model_version, history, target_from, filled_to,
    scores_from, scores_to, candidates, trades, win_rate, mean_r, mean_sessions, enough) VALUES
  ('2027-01-03 06:00+07', 'early', '0.2.0', 'filling', '2023-01-03', NULL, '2025-11-20', '2026-12-31', 9, 9, 0.9, 9, 9, false),
  ('2027-01-10 06:00+07', 'pullback', '0.2.0', 'complete', '2023-01-03', '2026-12-20', '2023-01-03', '2027-01-08', 0, 0, NULL, NULL, NULL, false),
  ('2027-01-10 06:00+07', 'early', '0.2.0', 'complete', '2023-01-03', '2026-12-20', '2023-01-03', '2027-01-08', 500, 300, 0.25, -0.5, 8, true),
  ('2027-01-10 06:00+07', 'entry', '0.2.0', 'complete', '2023-01-03', '2026-12-20', '2023-01-03', '2027-01-08', 40, 20, 0.5, 0.5, 4, false)`)
	v, err := pg.VerdictPerformance(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if v.History != "complete" || v.TargetFrom != "2023-01-03" || v.FilledTo == nil || *v.FilledTo != "2026-12-20" ||
		v.ScoresFrom != "2023-01-03" || v.ScoresTo != "2027-01-08" || len(v.Rows) != 3 {
		t.Fatalf("newest set: %+v", v)
	}
	if v.Rows[0].Verdict != "early" || v.Rows[1].Verdict != "entry" || v.Rows[2].Verdict != "pullback" {
		t.Errorf("order: %+v", v.Rows)
	}
	if r := v.Rows[0]; r.Trades != 300 || *r.WinRate != 0.25 || *r.MeanR != -0.5 || !r.Enough {
		t.Errorf("early: %+v", r)
	}
	if r := v.Rows[2]; r.WinRate != nil || r.MeanR != nil || r.MeanSessions != nil {
		t.Errorf("no trades must stay null: %+v", r)
	}
}
