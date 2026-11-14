package store

import (
	"context"
	"testing"
	"time"

	"github.com/horsemoon/gateway/internal/analysis"
)

// Three ISO weeks in spring 2026, model v2 (the model of the latest scored day).
//
//	W1 week of 03-23: scored 03-24 and 03-27           -> rebalance d = 03-27
//	W2 week of 03-30: scored 03-31 and 04-02 (not 04-03) -> d = 04-02
//	W3 week of 04-06: scored 04-10                     -> d = 04-10
//
// VNINDEX sessions: 03-27 03-30 03-31 04-02 04-03 04-06 04-10 04-13, so the entry
// session (first one after d) is 03-30, 04-03, 04-13.
const screenerHistSeed = `
INSERT INTO mkt.sectors (code, level, name_vi, slug, short) VALUES ('1757', 2, 'Thép', 'steel', 'Thép');
INSERT INTO mkt.symbols (symbol, name, short_name, exchange, sector_code, is_vn30, shares_out, status) VALUES
  ('AAA', 'Công ty AAA', NULL, 'HOSE', '1757', false, NULL, 'listed'),
  ('DEL', 'Công ty đã huỷ', NULL, 'HNX', '1757', false, NULL, 'delisted'),
  ('ILL', 'Công ty kém thanh khoản', NULL, 'HNX', NULL, false, NULL, 'listed'),
  ('OLD', 'Công ty mô hình cũ', NULL, 'HNX', NULL, false, NULL, 'listed'),
  ('RAT', 'Công ty có BCTC', NULL, 'HOSE', NULL, false, NULL, 'listed'),
  ('RQ4', 'Công ty Q4 không ngày công bố', NULL, 'HOSE', NULL, false, NULL, 'listed');
INSERT INTO mkt.ohlcv_daily (symbol, d, o, h, l, c, v, source) VALUES
  ('VNINDEX', '2026-03-27', 1, 1, 1, 1200000, 0, 't'), ('VNINDEX', '2026-03-30', 1, 1, 1, 1210000, 0, 't'),
  ('VNINDEX', '2026-03-31', 1, 1, 1, 1210000, 0, 't'), ('VNINDEX', '2026-04-02', 1, 1, 1, 1220000, 0, 't'),
  ('VNINDEX', '2026-04-03', 1, 1, 1, 1230000, 0, 't'), ('VNINDEX', '2026-04-06', 1, 1, 1, 1230000, 0, 't'),
  ('VNINDEX', '2026-04-10', 1, 1, 1, 1240000, 0, 't'), ('VNINDEX', '2026-04-13', 1, 1, 1, 1250000, 0, 't'),
  ('AAA', '2026-03-30', 1, 1, 1, 10000, 1000, 't'), ('AAA', '2026-04-03', 1, 1, 1, 11000, 1000, 't'),
  ('AAA', '2026-04-13', 1, 1, 1, 12100, 1000, 't'),
  ('DEL', '2026-03-30', 1, 1, 1, 5000, 1000, 't'), ('DEL', '2026-04-03', 1, 1, 1, 4000, 1000, 't'),
  ('ILL', '2026-03-30', 1, 1, 1, 7000, 1000, 't'), ('ILL', '2026-04-03', 1, 1, 1, 7000, 1000, 't'),
  ('ILL', '2026-04-13', 1, 1, 1, 7000, 1000, 't'),
  ('OLD', '2026-04-03', 1, 1, 1, 8000, 1000, 't'),
  ('RAT', '2026-03-30', 1, 1, 1, 9000, 1000, 't'), ('RAT', '2026-04-03', 1, 1, 1, 9000, 1000, 't'),
  ('RAT', '2026-04-13', 1, 1, 1, 9000, 1000, 't'),
  ('RQ4', '2026-03-30', 1, 1, 1, 9000, 1000, 't'), ('RQ4', '2026-04-03', 1, 1, 1, 9000, 1000, 't');
INSERT INTO mkt.scores_daily (symbol, d, tech, fund, flow, macro, news, risk, convergence, early_score, verdict, stage, flags, model_version) VALUES
  ('AAA', '2026-03-24', 1, 1, 1, 1, 1, 1, 50, 50, 'watch', 'sideways', '{}', 'v2'),
  ('AAA', '2026-03-27', 1, 1, 1, 1, 1, 1, 80, 70, 'early', 'near_pivot', '{}', 'v2'),
  ('AAA', '2026-03-31', 1, 1, 1, 1, 1, 1, 50, 50, 'watch', 'sideways', '{}', 'v2'),
  ('AAA', '2026-04-02', 1, 1, 1, 1, 1, 1, 81, 71, 'early', 'near_pivot', '{}', 'v2'),
  ('AAA', '2026-04-10', 1, 1, 1, 1, 1, 1, 82, 72, 'early', 'near_pivot', '{}', 'v2'),
  ('DEL', '2026-03-27', 1, 1, 1, 1, 1, 1, 60, 60, 'watch', 'sideways', '{}', 'v2'),
  ('DEL', '2026-04-02', 1, 1, 1, 1, 1, 1, 60, 60, 'watch', 'sideways', '{}', 'v2'),
  ('ILL', '2026-03-27', 1, 1, 1, 1, 1, 1, 60, 60, 'watch', 'sideways', '{}', 'v2'),
  ('ILL', '2026-04-02', 1, 1, 1, 1, 1, 1, 60, 60, 'watch', 'sideways', '{illiquid}', 'v2'),
  ('ILL', '2026-04-10', 1, 1, 1, 1, 1, 1, 60, 60, 'watch', 'sideways', '{}', 'v2'),
  ('OLD', '2026-04-02', 1, 1, 1, 1, 1, 1, 60, 60, 'watch', 'sideways', '{}', 'v1'),
  ('RAT', '2026-03-27', 1, 1, 1, 1, 1, 1, 60, 60, 'watch', 'sideways', '{}', 'v2'),
  ('RAT', '2026-04-02', 1, 1, 1, 1, 1, 1, 60, 60, 'watch', 'sideways', '{}', 'v2'),
  ('RAT', '2026-04-10', 1, 1, 1, 1, 1, 1, 60, 60, 'watch', 'sideways', '{}', 'v2'),
  ('RQ4', '2026-03-27', 1, 1, 1, 1, 1, 1, 60, 60, 'watch', 'sideways', '{}', 'v2'),
  ('RQ4', '2026-04-02', 1, 1, 1, 1, 1, 1, 60, 60, 'watch', 'sideways', '{}', 'v2'),
  ('RQ4', '2026-04-10', 1, 1, 1, 1, 1, 1, 60, 60, 'watch', 'sideways', '{}', 'v2');
INSERT INTO mkt.sector_waves (sector_code, d, rs_ratio, rs_momentum, phase, score, foreign_net) VALUES
  ('1757', '2026-03-20', 98, 97, 'lagging', 40, 1000000000),
  ('1757', '2026-04-08', 101, 102, 'leading', 70, 5000000000);
INSERT INTO mkt.ratios_quarterly (symbol, period, pe, pb, roe, roa, eps, eps_yoy, rev_yoy, debt_equity, published_at) VALUES
  ('RAT', '2025Q3', 10, 1, 0.1, 0.05, 1000, 0.1, 0.1, 0.5, '2025-11-01'),
  ('RAT', '2025Q4', 20, 1, 0.1, 0.05, 1000, 0.1, 0.1, 0.5, '2026-04-08'),
  ('RQ4', '2025Q3', 8, 1, 0.1, 0.05, 1000, 0.1, 0.1, 0.5, NULL),
  ('RQ4', '2025Q4', 16, 1, 0.1, 0.05, 1000, 0.1, 0.1, 0.5, NULL);
`

func histRows(w analysis.Week) map[string]analysis.Row {
	m := map[string]analysis.Row{}
	for _, r := range w.Rows {
		m[r.Symbol] = r
	}
	return m
}

func TestScreenerHistoryPointInTime(t *testing.T) {
	url := tempDB(t, screenerHistSeed)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	pg, err := NewPostgres(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer pg.Close()

	h, meta, err := pg.ScreenerHistory(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if meta.Source == "" {
		t.Errorf("meta %+v", meta)
	}

	// (g) one week per ISO week, ending on the last scored session of that week
	wantD := []string{"2026-03-27", "2026-04-02", "2026-04-10"}
	if len(h.Weeks) != 3 {
		t.Fatalf("want 3 weeks, got %d: %+v", len(h.Weeks), h.Weeks)
	}
	for i, d := range wantD {
		if h.Weeks[i].D != d {
			t.Errorf("week %d ends %s, want %s (oldest first)", i, h.Weeks[i].D, d)
		}
	}
	w1, w2, w3 := histRows(h.Weeks[0]), histRows(h.Weeks[1]), histRows(h.Weeks[2])

	// entry sessions: the first VNINDEX session after each d, one benchmark close each
	wantS := []string{"2026-03-30", "2026-04-03", "2026-04-13"}
	if len(h.Sessions) != 3 || len(h.Bench) != 3 {
		t.Fatalf("sessions %v bench %v", h.Sessions, h.Bench)
	}
	for i, s := range wantS {
		if h.Sessions[i] != s {
			t.Errorf("session %d = %s, want %s", i, h.Sessions[i], s)
		}
	}
	if h.Bench[1]/h.Bench[0]-1 < 0.0165 || h.Bench[1]/h.Bench[0]-1 > 0.0166 { // 1230000/1210000
		t.Errorf("bench closes %v", h.Bench)
	}

	// the same stage/verdict labels as the live screen
	if a := w1["AAA"]; a.Stage != "Sát điểm mua" || a.Verdict != "early" || a.Convergence != 80 {
		t.Errorf("AAA uses the d=03-27 row, not an earlier one: %+v", a)
	}
	if a := w2["AAA"]; a.Convergence != 81 {
		t.Errorf("AAA W2 must use 04-02: %+v", a)
	}

	// (a) a delisted symbol is kept while it was scored
	if _, ok := w1["DEL"]; !ok {
		t.Error("delisted DEL must be in W1")
	}
	if _, ok := w2["DEL"]; !ok {
		t.Error("delisted DEL must be in W2")
	}
	if _, ok := w3["DEL"]; ok {
		t.Error("DEL has no score row in W3")
	}
	// (b) an illiquid-flagged row is dropped on that day only
	if _, ok := w2["ILL"]; ok {
		t.Error("ILL is flagged illiquid at 04-02")
	}
	if _, ok := w1["ILL"]; !ok {
		t.Error("ILL was liquid at 03-27")
	}
	if _, ok := w3["ILL"]; !ok {
		t.Error("ILL was liquid at 04-10")
	}
	// (c) another model version is absent
	if _, ok := w2["OLD"]; ok {
		t.Error("OLD is scored by model v1, not the latest v2")
	}

	// (d) published_at wins: Q4 published on 04-08 is not usable at 04-02, though quarter end +90 days is 03-31
	pe := func(rows map[string]analysis.Row, sym string) float64 {
		r, ok := rows[sym]
		if !ok || r.PE == nil {
			t.Fatalf("%s: row or PE missing: %+v", sym, r)
		}
		return *r.PE
	}
	if pe(w1, "RAT") != 10 || pe(w2, "RAT") != 10 || pe(w3, "RAT") != 20 {
		t.Errorf("RAT PE by week: want 10 10 20")
	}
	// (e) Q4 without published_at is usable after quarter end +90 days (03-31), not after +45 (02-14)
	if pe(w1, "RQ4") != 8 || pe(w2, "RQ4") != 16 {
		t.Errorf("RQ4 PE W1/W2 = %v/%v, want 8/16", pe(w1, "RQ4"), pe(w2, "RQ4"))
	}
	// (f) a sector wave dated after d is not used
	if w1["AAA"].Phase != "lagging" || w2["AAA"].Phase != "lagging" || w3["AAA"].Phase != "leading" {
		t.Errorf("AAA phase by week: %q %q %q, want lagging lagging leading", w1["AAA"].Phase, w2["AAA"].Phase, w3["AAA"].Phase)
	}
	if w3["AAA"].SectorForeignNet == nil {
		t.Error("AAA W3 carries the sector foreign net of the 04-08 wave")
	}

	// closes: index k is the close at Sessions[k]; a symbol that stopped trading has no bar later
	aaa := h.Close["AAA"]
	if len(aaa) != 3 || aaa[0] == nil || aaa[1] == nil || aaa[2] == nil || *aaa[1]/(*aaa[0]) < 1.0999 || *aaa[1]/(*aaa[0]) > 1.1001 {
		t.Errorf("AAA closes %v", aaa)
	}
	if del := h.Close["DEL"]; len(del) != 3 || del[0] == nil || del[1] == nil {
		t.Errorf("DEL closes %v", del)
	}
	// DEL stopped trading after 04-03: no bar at the last session, but Last carries its last close
	if del, last := h.Close["DEL"], h.Last["DEL"]; del[2] != nil || len(last) != 3 || last[2] == nil || del[1] == nil || *last[2] != *del[1] {
		t.Errorf("DEL as-of closes %v (bars %v)", last, del)
	}
	if _, ok := h.Close["OLD"]; ok {
		t.Error("closes only for symbols that appear in some basket")
	}
}

func TestScreenerHistoryEmptyDB(t *testing.T) {
	url := tempDB(t, ``)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	pg, err := NewPostgres(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer pg.Close()
	h, _, err := pg.ScreenerHistory(ctx)
	if err != nil || len(h.Weeks) != 0 || len(h.Sessions) != 0 {
		t.Errorf("empty DB: %+v %v", h, err)
	}
}
