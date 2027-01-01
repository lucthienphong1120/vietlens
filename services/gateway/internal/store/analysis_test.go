package store

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"
)

// Integration tests on a temp database (testdb_test.go). Run with
//
//	HM_TEST_ADMIN_URL=postgres://horsemoon:…@localhost:5432/horsemoon GATEWAY_DATABASE_URL=… go test ./internal/store
const analysisSeed = `
INSERT INTO mkt.sectors (code, level, name_vi, slug, short) VALUES
  ('1757', 2, 'Thép', 'steel', 'Thép'),
  ('8355', 2, 'Ngân hàng', 'bank', 'NH');
INSERT INTO mkt.symbols (symbol, name, short_name, exchange, sector_code, is_vn30, shares_out, status) VALUES
  ('HPG', 'Công ty Cổ phần Tập đoàn Hòa Phát', 'Hòa Phát', 'HOSE', '1757', true, 6396250200, 'listed'),
  ('HSG', 'Công ty Cổ phần Tập đoàn Hoa Sen', 'Hoa Sen', 'HOSE', '1757', false, 620982309, 'listed'),
  ('VCB', 'Ngân hàng TMCP Ngoại thương Việt Nam', NULL, 'HOSE', '8355', true, 5589091262, 'listed'),
  ('NEW', 'Công ty Mới', NULL, 'UPCOM', NULL, false, NULL, 'listed'),
  ('OLD', 'Công ty Cũ', NULL, 'HNX', '1757', false, NULL, 'delisted');
INSERT INTO mkt.ohlcv_daily (symbol, d, o, h, l, c, v, source) VALUES
  ('HPG', '2026-11-05', 26800, 27100, 26700, 27000, 9000000, 't'),
  ('HPG', '2026-11-06', 27000, 27500, 26900, 27350, 12000000, 't'),
  ('HSG', '2026-11-05', 19900, 20100, 19800, 20000, 5000000, 't'),
  ('HSG', '2026-11-06', 20000, 20000, 19400, 19500, 6000000, 't'),
  ('VCB', '2026-11-06', 59500, 60500, 59000, 60000, 2000000, 't'),
  ('NEW', '2026-11-06', 10000, 10000, 10000, 10000, 100, 't');
-- HSG's next session falls on a Saturday in this fixture: mark it a trading day so the
-- snapshot stays live (snapshots on non-trading days are never merged).
INSERT INTO mkt.trading_calendar (d, is_trading) VALUES ('2026-11-07', true);
INSERT INTO mkt.quotes_snapshot (symbol, ts, last, ref, ceil, floor, total_v) VALUES
  ('HSG', '2026-11-07 03:00:00+00', 20100, 19500, 20850, 18150, 3100000),
  ('VCB', '2026-11-05 07:45:00+00', 59000, 59500, 63650, 55350, 1000000);
INSERT INTO mkt.scores_daily (symbol, d, tech, fund, flow, macro, news, risk, convergence, early_score, verdict, stage,
                              plan, rationale, rs_ratio, rs_momentum, vol_x, pivot_dist, model_version) VALUES
  ('HPG', '2026-11-05', 10, 10, 10, 10, 10, 10, 10, 10, 'out', 'downtrend', NULL, NULL, 90, 90, 0.5, NULL, 't'),
  ('HPG', '2026-11-06', 82, 71, 77, 64, 58, 69, 78, 74, 'early', 'near_pivot',
   '[{"label":"Vùng mua","value":"27.10–27.60"},{"label":"Dừng lỗ","value":"25.40"}]',
   '{"lead":{"title":"HPG sát điểm mua","points":["Nền 7 tuần","Luận điểm sai nếu đóng cửa dưới 25.40"],"conflict":"Vĩ mô: giá thép yếu"},
     "guidance":"Mua thăm dò trong vùng mua.",
     "analysts":[{"key":"tech","title":"Kỹ thuật","role":"Xu hướng","score":82,"summary":"Sát pivot","points":["MA50 > MA200"]},
                 {"key":"fund","title":"Cơ bản","role":"BCTC","score":71,"summary":"LN tăng","points":["EPS +25%"]},
                 {"key":"flow","title":"Dòng tiền","role":"Khối ngoại","score":null,"summary":"Chưa đủ dữ liệu","points":[]}],
     "details":[{"title":"Kỹ thuật","eyebrow":"MA","metrics":[{"label":"MA50","value":"26.10"}],"paragraphs":["p"],"points":["x"]}]}',
   102.5, 101.2, 1.42, -1.8, 't'),
  ('HSG', '2026-11-06', 60, 40, 55, 50, 50, 45, 52, 66, 'watch', 'sideways', NULL, NULL, 97.1, 99.0, 0.9, NULL, 't'),
  ('VCB', '2026-11-06', 50, NULL, NULL, 60, 60, 70, 65, 40, 'watch', 'sideways', NULL, NULL, 99.0, 100.2, 1.0, 3.5, 't');
INSERT INTO mkt.indicators_daily (symbol, d, pivot) VALUES ('HPG', '2026-11-06', 27850);
INSERT INTO mkt.sector_waves (sector_code, d, rs_ratio, rs_momentum, phase, score, foreign_net) VALUES
  ('1757', '2026-10-30', 98, 97, 'lagging', 40, -1000000000),
  ('1757', '2026-11-06', 101, 102, 'leading', 70, 120000000000),
  ('8355', '2026-11-06', 99, 101, 'improving', 55, -5000000000);
INSERT INTO mkt.ratios_quarterly (symbol, period, pe, pb, roe, roa, eps, eps_yoy, rev_yoy, debt_equity) VALUES
  ('HPG', '2026Q2', 14, 1.9, 0.17, 0.07, 1900, 0.20, 0.10, 0.6),
  ('HPG', '2026Q3', 12.5, 1.8, 0.182, 0.071, 2100, 0.25, 0.12, 0.5),
  ('HSG', '2026Q3', 9, 0.9, 0.08, 0.04, 1500, -0.10, -0.05, 0.4);
INSERT INTO mkt.financial_statements (symbol, period, statement, item_code, value, source) VALUES
  ('HPG', '2025Q3', 'IS', 'isa3', 30000000000000, 't'), ('HPG', '2025Q3', 'IS', 'isa22', 3000000000000, 't'),
  ('HPG', '2025Q4', 'IS', 'isa3', 31000000000000, 't'), ('HPG', '2025Q4', 'IS', 'isa22', 3100000000000, 't'),
  ('HPG', '2026Q1', 'IS', 'isa3', 32000000000000, 't'), ('HPG', '2026Q1', 'IS', 'isa22', 3200000000000, 't'),
  ('HPG', '2026Q2', 'IS', 'isa3', 33000000000000, 't'), ('HPG', '2026Q2', 'IS', 'isa22', 3300000000000, 't'),
  ('HPG', '2026Q3', 'IS', 'isa3', 34000000000000, 't'), ('HPG', '2026Q3', 'IS', 'isa22', 3400000000000, 't'),
  ('HPG', '2026Q3', 'BS', 'bsa78', 120000000000000, 't'), ('HPG', '2026Q3', 'BS', 'bsa53', 230000000000000, 't'),
  ('HPG', '2026Q3', 'BS', 'bsa56', 40000000000000, 't'), ('HPG', '2026Q3', 'BS', 'bsa71', 25000000000000, 't'),
  ('HPG', '2026Q3', 'BS', 'bsa999', 7, 't'),
  ('HPG', '2025Y', 'IS', 'isa3', 120000000000000, 't'),
  ('HPG', '2026Q3', 'XX', 'isa3', 1, 't'),
  ('VCB', '2026Q3', 'IS', 'isb38', 20000000000000, 't'), ('VCB', '2026Q3', 'IS', 'isa22', 9030000000000, 't');
INSERT INTO mkt.flows_daily (symbol, d, foreign_net_v, foreign_net_val, prop_net_val) VALUES
  ('HPG', '2026-11-04', 0, -12000000000, 3000000000),
  ('HPG', '2026-11-05', 0, 45400000000, NULL),
  ('HPG', '2026-11-06', 0, 80000000000, -1500000000);
INSERT INTO mkt.company_profile (symbol, overview, website, established, employees) VALUES
  ('HPG', 'Tập đoàn sản xuất thép hàng đầu Việt Nam.', 'https://www.hoaphat.com.vn', '1992-08-20', 32000);
INSERT INTO mkt.shareholders (symbol, name, type, pct, chg, as_of) VALUES
  ('HPG', 'Trần Đình Long', 'insider', 25.8, 0, '2026-06-30'),
  ('HPG', 'Vietnam Enterprise Investments', 'foreign', 3.1, -0.2, '2026-06-30');
INSERT INTO mkt.corporate_actions (symbol, ex_date, type, ratio, cash, source, record_date, detail) VALUES
  ('HPG', '2026-06-12', 'stock_dividend', 0.1, NULL, 't', '2026-06-13', 'Thưởng cổ phiếu 10:1'),
  ('HPG', '2099-01-05', 'cash_dividend', NULL, 500, 't', NULL, NULL);
INSERT INTO mkt.news (id, source, url, title, published_at, body_text, sentiment, impact, slug, category) VALUES
  (1, 'cafef', 'https://e.x/1', 'HPG lãi quý 3 tăng 25%', '2026-11-05 02:00:00+00', 'Tóm tắt.', 0.6, 3, 'hpg-lai-quy-3', 'Doanh nghiệp'),
  (2, 'vnexpress', 'https://e.x/2', 'Giá thép giảm', '2026-11-06 02:00:00+00', NULL, -0.4, 1, 'gia-thep-giam', 'Ngành'),
  (3, 'cafef', 'https://e.x/3', 'Ngân hàng', '2026-11-06 03:00:00+00', NULL, 0, 2, 'ngan-hang', 'Ngân hàng');
INSERT INTO mkt.news_symbols (news_id, symbol) VALUES (1, 'HPG'), (2, 'HPG'), (2, 'HSG'), (3, 'VCB');
`

func openTemp(t *testing.T) (*Postgres, context.Context) {
	t.Helper()
	url := tempDB(t, analysisSeed)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	t.Cleanup(cancel)
	pg, err := NewPostgres(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pg.Close)
	var _ AnalysisStore = pg
	return pg, ctx
}

func TestUniverseFromFixtures(t *testing.T) {
	pg, ctx := openTemp(t)
	rows, meta, err := pg.ScoredUniverse(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 3 {
		t.Fatalf("want HPG, HSG, VCB (scored, listed), got %d: %+v", len(rows), rows)
	}
	by := map[string]int{}
	for i, r := range rows {
		by[r.Symbol] = i
	}
	hpg := rows[by["HPG"]]
	if hpg.Price != 27.35 || hpg.Change != 1.3 || hpg.Name != "Công ty Cổ phần Tập đoàn Hòa Phát" {
		t.Errorf("HPG price/change/name: %+v", hpg)
	}
	if hpg.Verdict != "early" || hpg.Stage != "Sát điểm mua" || hpg.Convergence != 78 || hpg.Early != 74 {
		t.Errorf("HPG must use the latest score row: %+v", hpg)
	}
	if len(hpg.Scores) != 6 || hpg.Scores[0] != 82 || hpg.Scores[5] != 69 {
		t.Errorf("scores %v", hpg.Scores)
	}
	if hpg.Sector != "Thép" || hpg.SectorID != "steel" || hpg.Phase != "leading" || !hpg.VN30 {
		t.Errorf("HPG sector/phase/vn30: %+v", hpg)
	}
	if hpg.Pivot == nil || *hpg.Pivot != 27.85 || hpg.PivotDist == nil || *hpg.PivotDist != -1.8 || hpg.VolX != 1.42 {
		t.Errorf("HPG pivot/volX: %+v", hpg)
	}
	if hpg.RS != [2]float64{102.5, 101.2} {
		t.Errorf("rs %v", hpg.RS)
	}
	if hpg.PE == nil || *hpg.PE != 12.5 || hpg.ROE == nil || *hpg.ROE != 18.2 || hpg.EPSG == nil || *hpg.EPSG != 25 || hpg.PB == nil || *hpg.PB != 1.8 {
		t.Errorf("HPG latest ratios: pe %v roe %v epsg %v", hpg.PE, hpg.ROE, hpg.EPSG)
	}
	if hpg.SectorForeignNet == nil || *hpg.SectorForeignNet != 120 {
		t.Errorf("sector foreign net (tỷ, latest week): %v", hpg.SectorForeignNet)
	}
	hsg := rows[by["HSG"]]
	if hsg.Price != 19.5 || hsg.Change != -2.5 || hsg.Live == nil || hsg.Live.Last != 20100 || hsg.Live.Ref != 19500 {
		t.Errorf("HSG: EOD price plus the newer realtime quote as Live: %+v", hsg)
	}
	vcb := rows[by["VCB"]]
	if fmt.Sprint(vcb.MissingScores) != "[1 2]" || len(hpg.MissingScores) != 0 {
		t.Errorf("NULL analyst scores are reported, not passed off as 0: vcb %v hpg %v", vcb.MissingScores, hpg.MissingScores)
	}
	if vcb.Price != 60 || vcb.Change != 0 || vcb.Pivot != nil || vcb.Phase != "improving" || vcb.Live != nil {
		t.Errorf("VCB: older quote ignored, single bar → change 0: %+v", vcb)
	}
	if meta.Source != "db" || meta.AsOf.Format(time.DateOnly) != "2026-11-06" {
		t.Errorf("meta %+v", meta)
	}
}

func TestSymbolsListsListedOnly(t *testing.T) {
	pg, ctx := openTemp(t)
	syms, err := pg.Symbols(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(syms) != 4 {
		t.Fatalf("listed symbols: %+v", syms)
	}
	for _, s := range syms {
		if s.Symbol == "OLD" {
			t.Error("delisted symbol in search list")
		}
		if s.Symbol == "HPG" && (s.Sector != "Thép" || !s.VN30 || s.Exchange != "HOSE") {
			t.Errorf("HPG %+v", s)
		}
	}
}

func TestStockReadsRationale(t *testing.T) {
	pg, ctx := openTemp(t)
	v, meta, err := pg.Stock(ctx, "HPG")
	if err != nil {
		t.Fatal(err)
	}
	if v.Lead.Title != "HPG sát điểm mua" || len(v.Lead.Points) != 2 || v.Lead.Conflict == "" {
		t.Errorf("lead %+v", v.Lead)
	}
	if len(v.Analysts) != 3 || !v.Analysts[2].NoScore || v.Analysts[1].NoScore {
		t.Errorf("a null analyst score is flagged NoScore: %+v", v.Analysts)
	}
	if vcbv, _, err := pg.Stock(ctx, "VCB"); err != nil || fmt.Sprint(vcbv.MissingScores) != "[1 2]" {
		t.Errorf("stock view missing scores: %v %v", vcbv.MissingScores, err)
	}
	if v.Guidance != "Mua thăm dò trong vùng mua." || v.Analysts[0].Points[0] != "MA50 > MA200" {
		t.Errorf("guidance/analysts %+v %+v", v.Guidance, v.Analysts)
	}
	if v.Analysts[1].Key != "fund" {
		t.Errorf("analyst key %+v", v.Analysts[1])
	}
	if len(v.Details) != 1 || v.Details[0].Metrics[0].Value != "26.10" {
		t.Errorf("details %+v", v.Details)
	}
	if v.Sector != "Thép" || v.SectorID != "steel" || v.Phase != "Sóng mạnh" || !v.VN30 || v.Pivot == nil || *v.Pivot != -1.8 || v.PivotPrice == nil || *v.PivotPrice != 27.85 {
		t.Errorf("row fields %+v", v.StockRow)
	}
	for _, m := range meta.Missing {
		if m == "lead" || m == "analysts" || m == "details" {
			t.Errorf("%s reported missing although the rationale has it: %v", m, meta.Missing)
		}
	}
	// HSG has a score row without rationale; sideways, so no plan is not a gap
	_, meta, err = pg.Stock(ctx, "HSG")
	if err != nil {
		t.Fatal(err)
	}
	if !contains(meta.Missing, "lead") || contains(meta.Missing, "plan") {
		t.Errorf("HSG missing %v", meta.Missing)
	}
}

func contains(xs []string, x string) bool {
	for _, v := range xs {
		if v == x {
			return true
		}
	}
	return false
}

func TestFinancialsQuartersAndItems(t *testing.T) {
	pg, ctx := openTemp(t)
	in, err := pg.Fundamentals(ctx, []string{"HPG", "HSG"})
	if err != nil {
		t.Fatal(err)
	}
	h := in["HPG"]
	if len(h.Quarters) != 5 || h.Quarters[0].Period != "2025Q3" || h.Quarters[4].Period != "2026Q3" {
		t.Fatalf("quarters oldest → newest: %+v", h.Quarters)
	}
	it := h.Quarters[4].Items
	if it["IS.revenue"] != 34e12 || it["BS.equity"] != 120e12 || it["BS.total_assets"] != 230e12 || it["BS.debt"] != 65e12 {
		t.Errorf("VCI codes mapped (isa3, bsa78, bsa53, bsa56+bsa71): %+v", it)
	}
	if len(it) != 5 {
		t.Errorf("only mapped codes, no XX statement, no unknown item: %+v", it)
	}
	in2, _ := pg.Fundamentals(ctx, []string{"VCB"})
	if v := in2["VCB"]; len(v.Quarters) != 1 || v.Quarters[0].Items["IS.revenue"] != 20e12 || v.Quarters[0].Items["IS.net_profit"] != 9.03e12 {
		t.Errorf("bank revenue = isb38, parent NP = isa22: %+v", v.Quarters)
	}
	if h.Ratios == nil || *h.Ratios.PE != 12.5 || *h.Ratios.ROE != 18.2 || *h.Ratios.EPSYoY != 25 || h.Price != 27350 || h.SharesOut != 6396250200 {
		t.Errorf("ratios/price/shares %+v", h)
	}
	if len(in["HSG"].Quarters) != 0 || in["HSG"].Ratios == nil {
		t.Errorf("HSG: ratios but no statements %+v", in["HSG"])
	}
	if _, err := pg.Fundamentals(ctx, []string{"ZZZ"}); err != nil {
		t.Errorf("unknown symbols are skipped, not an error: %v", err)
	}
}

func TestFlowsCompanyNews(t *testing.T) {
	pg, ctx := openTemp(t)
	flows, err := pg.Flows(ctx, "HPG", 20)
	if err != nil {
		t.Fatal(err)
	}
	if len(flows) != 3 || flows[0].D != "04/11" || flows[2].Foreign != 80 || flows[1].Foreign != 45.4 || flows[1].Prop != 0 {
		t.Errorf("flows oldest → newest in tỷ: %+v", flows)
	}
	c, err := pg.Company(ctx, "HPG", time.Date(2026, 11, 8, 0, 0, 0, 0, time.UTC))
	if err != nil {
		t.Fatal(err)
	}
	if c.Profile == nil || c.Profile.Website != "https://www.hoaphat.com.vn" || c.Profile.Employees != 32000 || c.Profile.Established != "20/08/1992" {
		t.Errorf("profile %+v", c.Profile)
	}
	if len(c.Holders) != 2 || c.Holders[0].Name != "Trần Đình Long" || c.Holders[0].Type != "Nội bộ" || c.Holders[1].Type != "Tổ chức nước ngoài" {
		t.Errorf("holders by pct desc with VN type labels: %+v", c.Holders)
	}
	if len(c.Actions) != 2 || c.Actions[0].Date != "05/01/2099" || c.Actions[0].Status != "Sắp tới" || c.Actions[1].Status != "Hoàn tất" {
		t.Errorf("actions newest first: %+v", c.Actions)
	}
	if c.Actions[0].Type != "Cổ tức tiền mặt" || c.Actions[0].Detail != "500 ₫ / cổ phiếu" {
		t.Errorf("cash dividend detail: %+v", c.Actions[0])
	}
	news, err := pg.StockNews(ctx, "HPG", time.Now(), 6)
	if err != nil {
		t.Fatal(err)
	}
	if len(news) != 2 || news[0].Slug != "gia-thep-giam" || news[0].Sentiment != "neg" || news[1].Sentiment != "pos" || news[1].Impact != "Tác động cao" {
		t.Errorf("news newest first: %+v", news)
	}
	if len(news[0].Symbols) != 2 || news[1].Summary != "Tóm tắt." {
		t.Errorf("news symbols/summary: %+v", news)
	}
	for _, f := range []func() error{
		func() error { _, err := pg.Flows(ctx, "ZZZ", 20); return err },
		func() error { _, err := pg.Company(ctx, "ZZZ", time.Now()); return err },
		func() error { _, err := pg.StockNews(ctx, "ZZZ", time.Now(), 6); return err },
	} {
		if err := f(); !errors.Is(err, ErrNotFound) {
			t.Errorf("unknown symbol: %v", err)
		}
	}
}

func TestQuotesRaw(t *testing.T) {
	pg, ctx := openTemp(t)
	qs, err := pg.Quotes(ctx, []string{"HSG", "VCB", "ZZZ", "NEW"})
	if err != nil {
		t.Fatal(err)
	}
	if len(qs) != 3 {
		t.Fatalf("known symbols only: %+v", qs)
	}
	for _, q := range qs {
		switch q.Symbol {
		case "HSG":
			if q.Close != 19500 || q.PrevClose != 20000 || q.RT == nil || q.RT.Last != 20100 {
				t.Errorf("HSG %+v", q)
			}
		case "NEW":
			if q.Close != 10000 || q.RT != nil {
				t.Errorf("NEW %+v", q)
			}
		}
	}
}
