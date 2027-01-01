package store

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

// Integration test on a throw-away database (docs/13-mvp-plan.md §4.2: never
// touch the shared dev DB). Needs a role that may CREATE DATABASE, e.g.
//
//	HM_TEST_ADMIN_URL=$DATABASE_URL go test ./internal/store -run TestMarket
//
// It creates horsemoon_test_d_<n>, applies db/migrations, seeds a few rows,
// runs the MarketStore queries and drops the database.
func TestMarketStoreOnTempDB(t *testing.T) {
	admin := os.Getenv("HM_TEST_ADMIN_URL")
	if admin == "" {
		t.Skip("HM_TEST_ADMIN_URL not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	pg := tempMarketDB(ctx, t, admin)
	var _ MarketStore = pg

	seedMarket(ctx, t, pg)

	t.Run("IndexQuotes", func(t *testing.T) {
		eod, err := pg.IndexQuotes(ctx, false)
		if err != nil {
			t.Fatal(err)
		}
		if len(eod) != 1 || eod[0].Code != "VNINDEX" || eod[0].Name != "VN-Index" {
			t.Fatalf("only indices with bars, in sort order: %+v", eod)
		}
		v := eod[0]
		if v.Value != 1284.36 || v.Change != 11.71 || v.ChangePct != 0.92 || v.Traded != 21_480_000_000_000 ||
			!v.AsOf.Equal(day(2026, 11, 6)) || v.Realtime || len(v.Spark) != 40 || v.Spark[39] != 1284.36 {
			t.Errorf("eod quote: %+v", v)
		}
		rt, err := pg.IndexQuotes(ctx, true)
		if err != nil {
			t.Fatal(err)
		}
		if r := rt[0]; !r.Realtime || r.Value != 1290.5 || r.Change != 6.14 || r.Traded != 9_000_000_000_000 || r.Spark[len(r.Spark)-1] != 1290.5 {
			t.Errorf("realtime quote from index_snapshot: %+v", r)
		}

		// Free during a later session: the last 1-minute bar that closed 15 min ago, no
		// running traded value; a bar from the last 15 minutes is not used.
		bar := time.Date(2026, 11, 7, 3, 10, 0, 0, time.UTC)
		if _, err := pg.pool.Exec(ctx, `INSERT INTO mkt.ohlcv_1m (symbol, ts, o, h, l, c, v) VALUES
			('VNINDEX', $1, 128900, 129100, 128800, 129000, 0),
			('VNINDEX', now() - interval '2 minutes', 130000, 130000, 130000, 130000, 0)`, bar); err != nil {
			t.Fatal(err)
		}
		delayed, err := pg.IndexQuotes(ctx, false)
		if err != nil {
			t.Fatal(err)
		}
		if r := delayed[0]; !r.Realtime || r.Value != 1290 || r.Change != 5.64 || r.ChangePct != 0.44 ||
			r.Traded != 0 || !r.AsOf.Equal(bar.Add(time.Minute)) || r.Spark[len(r.Spark)-1] != 1290 {
			t.Errorf("delayed (Free) index quote: %+v", r)
		}
		if r, _ := pg.IndexQuotes(ctx, true); r[0].Value != 1290.5 {
			t.Errorf("realtime tiers keep the snapshot: %+v", r[0])
		}
	})

	t.Run("IndexSeries", func(t *testing.T) {
		s, err := pg.IndexSeries(ctx, "VNINDEX", 30)
		if err != nil {
			t.Fatal(err)
		}
		if len(s) != 30 || !s[29].D.Equal(day(2026, 11, 6)) || s[29].V != 1284.36 || !s[0].D.Before(s[1].D) {
			t.Errorf("series oldest first, last = 06/11: %+v … %+v", s[0], s[len(s)-1])
		}
	})

	t.Run("RegimeBreadthBrief", func(t *testing.T) {
		r, err := pg.RegimeHistory(ctx, 126)
		if err != nil {
			t.Fatal(err)
		}
		if len(r) != 3 || r[0].State != "correction" || r[2].ExposurePct != 85 || r[2].DistributionDays != 2 ||
			!strings.Contains(string(r[2].Rationale), "62%") {
			t.Errorf("regime history oldest first: %+v", r)
		}
		last, err := pg.RegimeHistory(ctx, 1)
		if err != nil || len(last) != 1 || !last[0].RunSince.Equal(day(2026, 11, 5)) || last[0].RunSessions != 2 {
			t.Errorf("run start is found beyond the window: %+v %v", last, err)
		}
		b, err := pg.Breadth(ctx)
		if err != nil || b == nil || b.Adv != 248 || b.AboveMA50 != 62 || !b.D.Equal(day(2026, 11, 6)) {
			t.Errorf("breadth: %+v %v", b, err)
		}
		br, err := pg.Brief(ctx)
		if err != nil || br == nil || len(br.Lines) != 2 || br.Lines[0] != "Dòng 1" {
			t.Errorf("brief: %+v %v", br, err)
		}
	})

	t.Run("SectorWaves", func(t *testing.T) {
		w, err := pg.SectorWaves(ctx, 2, 12)
		if err != nil {
			t.Fatal(err)
		}
		if len(w) != 1 || w[0].Slug != "steel" || w[0].Short != "Thép" || w[0].Level != 2 {
			t.Fatalf("level-2 waves: %+v", w)
		}
		pts := w[0].Points
		// 15 weeks seeded with two rows each: 13 weekly points (current + 12), newest last, last row of each week.
		if len(pts) != 13 || !pts[12].D.Equal(day(2026, 11, 6)) || pts[12].RS != 101.5 || *pts[12].ForeignNet != 74_000_000_000 {
			t.Errorf("weekly points: n=%d last=%+v", len(pts), pts[len(pts)-1])
		}
		for i := 1; i < len(pts); i++ {
			if !pts[i-1].D.Before(pts[i].D) || pts[i].D.Weekday() != time.Friday {
				t.Fatalf("one Friday row per week, ascending: %v %v", pts[i-1].D, pts[i].D)
			}
		}
		if l1, err := pg.SectorWaves(ctx, 1, 12); err != nil || len(l1) != 0 {
			t.Errorf("no level-1 waves seeded: %+v %v", l1, err)
		}
	})

	t.Run("Changes", func(t *testing.T) {
		exec := func(q string) {
			t.Helper()
			if _, err := pg.Pool().Exec(ctx, q); err != nil {
				t.Fatal(err)
			}
		}
		defer exec(`DELETE FROM mkt.scores_daily WHERE model_version = 'chg'`)
		defer exec(`DELETE FROM mkt.symbols WHERE name = 'chg'`)
		defer exec(`DELETE FROM mkt.signals`)
		exec(`INSERT INTO mkt.symbols (symbol, name, exchange, status) VALUES ('SAME','chg','HOSE','listed'), ('BRK','chg','HOSE','listed'),
			('NEW','chg','HOSE','listed'), ('OLD','chg','HOSE','listed'), ('GAP','chg','HOSE','listed')`)
		// HPG (seeded 'early' on 06/11) was 'watch'. GAP last traded in October. OLD changed a day earlier. XYZ is delisted.
		exec(`INSERT INTO mkt.scores_daily (symbol, d, verdict, stage, model_version) VALUES
			('HPG','2026-11-04','out','sideways','chg'), ('HPG','2026-11-05','watch','sideways','chg'),
			('SAME','2026-11-05','watch','sideways','chg'), ('SAME','2026-11-06','watch','sideways','chg'),
			('BRK','2026-11-05','entry','near_pivot','chg'), ('BRK','2026-11-06','entry','breakout','chg'),
			('NEW','2026-11-06','early','breakout','chg'),
			('OLD','2026-11-04','watch','sideways','chg'), ('OLD','2026-11-05','out','downtrend','chg'),
			('GAP','2026-10-01','early','breakout','chg'), ('GAP','2026-11-06','out','downtrend','chg'),
			('XYZ','2026-11-05','watch','sideways','chg'), ('XYZ','2026-11-06','out','downtrend','chg')`)
		exec(`INSERT INTO mkt.signals (symbol, ts, type, payload) VALUES
			('HPG','2026-11-06 15:00+07','breakout','{"d":"2026-11-06","confirmed":true}'),
			('BRK','2026-11-06 15:00+07','breakout','{"d":"2026-11-06","confirmed":false}'),
			('SAME','2026-11-05 15:00+07','breakout','{"d":"2026-11-05","confirmed":true}'),
			('SAME','2026-11-06 15:00+07','verdict_change','{"d":"2026-11-06"}')`)
		got, err := pg.Changes(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if got == nil || !got.D.Equal(day(2026, 11, 6)) {
			t.Fatalf("session: %+v", got)
		}
		var s []string
		for _, r := range got.Rows {
			b := "-"
			if r.Breakout != nil {
				b = fmt.Sprint(*r.Breakout)
			}
			s = append(s, r.Symbol+":"+r.From+">"+r.Verdict+":"+b)
		}
		if g, w := strings.Join(s, " "), "BRK:>entry:false GAP:early>out:- HPG:watch>early:true"; g != w {
			t.Errorf("changes:\n got %s\nwant %s", g, w)
		}
	})

	t.Run("Universe", func(t *testing.T) {
		u, err := pg.Universe(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if len(u) != 1 {
			t.Fatalf("scored, listed symbols only (VNM has no score): %+v", u)
		}
		r := u[0]
		if r.Symbol != "HPG" || r.Close != 28_450 || r.PrevClose != 27_900 || r.Volume != 21_003_400 || !r.VN30 ||
			r.Sector.Slug != "steel" || r.Sector.Name != "Thép và Vật liệu" || r.ICB != [3]string{"1000", "1700", "1750"} ||
			r.Verdict != "early" || r.Stage != "breakout" || r.Scores != [6]int{88, 70, 75, 60, 55, 65} ||
			r.Convergence != 82 || r.Early != 79 || r.Pivot == nil || *r.Pivot != 27_860 || *r.VolX != 1.8 || *r.RSRatio != 104.2 ||
			!r.PrevD.Equal(day(2026, 11, 5)) {
			t.Errorf("row: %+v", r)
		}
		n, err := pg.ListedCount(ctx)
		if err != nil || n != 2 {
			t.Errorf("listed: %d %v", n, err)
		}
	})

	t.Run("News", func(t *testing.T) {
		now := time.Now()
		all, total, err := pg.News(ctx, NewsQuery{Before: now, Limit: 20})
		if err != nil || total != 2 || len(all) != 2 || all[0].Slug != "tin-moi" {
			t.Fatalf("newest first: %+v %d %v", all, total, err)
		}
		delayed, total, _ := pg.News(ctx, NewsQuery{Before: now.Add(-time.Hour), Limit: 20})
		if total != 1 || delayed[0].Slug != "hpg-lai-quy-3" || delayed[0].Symbols[0] != "HPG" || delayed[0].Summary == "" {
			t.Errorf("delay hides the 10-minute-old item: %+v", delayed)
		}
		bySym, total, _ := pg.News(ctx, NewsQuery{Before: now, Limit: 20, Symbol: "VNM"})
		if total != 1 || bySym[0].Slug != "tin-moi" {
			t.Errorf("by symbol: %+v", bySym)
		}
		neg, total, _ := pg.News(ctx, NewsQuery{Before: now, Limit: 20, Sentiment: "neg"})
		if total != 1 || neg[0].Slug != "tin-moi" {
			t.Errorf("by sentiment: %+v", neg)
		}
		hi, total, _ := pg.News(ctx, NewsQuery{Before: now, Limit: 20, Impact: 3})
		if total != 1 || hi[0].Slug != "hpg-lai-quy-3" {
			t.Errorf("by impact: %+v", hi)
		}
		page2, total, _ := pg.News(ctx, NewsQuery{Before: now, Limit: 1, Offset: 1})
		if total != 2 || len(page2) != 1 || page2[0].Slug != "hpg-lai-quy-3" {
			t.Errorf("paging: %+v %d", page2, total)
		}
		a, err := pg.NewsArticle(ctx, "hpg-lai-quy-3", now)
		if err != nil || a.URL != "https://example.vn/hpg" || *a.Impact != 3 {
			t.Errorf("article: %+v %v", a, err)
		}
		if _, err := pg.NewsArticle(ctx, "tin-moi", now.Add(-time.Hour)); !errors.Is(err, ErrNotFound) {
			t.Errorf("embargoed article must be not found: %v", err)
		}
		if _, err := pg.NewsArticle(ctx, "khong-co", now); !errors.Is(err, ErrNotFound) {
			t.Errorf("unknown: %v", err)
		}
	})

	t.Run("Macro", func(t *testing.T) {
		m, err := pg.Macro(ctx, 3)
		if err != nil {
			t.Fatal(err)
		}
		if len(m) != 2 || m[0].Code != "VN_OVERNIGHT" || m[1].Code != "USDVND" || m[0].Unit != "%" {
			t.Fatalf("series in macro_meta sort order: %+v", m)
		}
		if p := m[0].Points; len(p) != 3 || p[2].V != 3.82 || !p[0].D.Before(p[2].D) {
			t.Errorf("last 3 points oldest first: %+v", p)
		}
	})
}

func day(y int, m time.Month, d int) time.Time { return time.Date(y, m, d, 0, 0, 0, 0, time.UTC) }

// tempMarketDB creates a fresh database with every migration applied and
// registers its cleanup.
func tempMarketDB(ctx context.Context, t *testing.T, adminURL string) *Postgres {
	t.Helper()
	admin, err := pgx.Connect(ctx, adminURL)
	if err != nil {
		t.Fatal(err)
	}
	name := fmt.Sprintf("horsemoon_test_d_%d", time.Now().UnixNano())
	if _, err := admin.Exec(ctx, "CREATE DATABASE "+name); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		c, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		_, _ = admin.Exec(c, "DROP DATABASE IF EXISTS "+name+" WITH (FORCE)")
		_ = admin.Close(c)
	})

	u, err := url.Parse(adminURL)
	if err != nil {
		t.Fatal(err)
	}
	u.Path = "/" + name
	conn, err := pgx.Connect(ctx, u.String())
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close(ctx)
	files, _ := filepath.Glob("../../../../db/migrations/*.sql")
	sort.Strings(files)
	if len(files) < 4 {
		t.Fatalf("migrations not found: %v", files)
	}
	for _, f := range files {
		b, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		up, _, _ := strings.Cut(string(b), "-- +goose Down")
		if _, err := conn.Exec(ctx, up); err != nil {
			t.Fatalf("%s: %v", f, err)
		}
	}
	pg, err := NewPostgres(ctx, u.String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pg.Close)
	return pg
}

func seedMarket(ctx context.Context, t *testing.T, pg *Postgres) {
	t.Helper()
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := pg.Pool().Exec(ctx, q, args...); err != nil {
			t.Fatalf("%v\n%s", err, q)
		}
	}
	exec(`INSERT INTO mkt.sectors (code, level, name_vi, parent, slug, short) VALUES
		('1000', 1, 'Nguyên vật liệu', NULL, 'materials', 'Vật liệu'),
		('1700', 2, 'Thép và Vật liệu', '1000', 'steel', 'Thép'),
		('1750', 3, 'Thép', '1700', NULL, NULL)`)
	exec(`INSERT INTO mkt.symbols (symbol, name, exchange, icb_l1, icb_l2, icb_l3, is_vn30, sector_code) VALUES
		('HPG', 'Hòa Phát', 'HOSE', '1000', '1700', '1750', TRUE, '1700'),
		('VNM', 'Vinamilk', 'HOSE', NULL, NULL, NULL, TRUE, NULL),
		('XYZ', 'Đã huỷ', 'UPCOM', NULL, NULL, NULL, FALSE, NULL)`)
	exec(`UPDATE mkt.symbols SET status = 'delisted' WHERE symbol = 'XYZ'`)
	exec(`INSERT INTO mkt.ohlcv_daily (symbol, d, o, h, l, c, v, value, source) VALUES
		('HPG', '2026-11-05', 27500, 28000, 27400, 27900, 18000000, NULL, 'test'),
		('HPG', '2026-11-06', 27900, 28600, 27850, 28450, 21003400, NULL, 'test'),
		('VNM', '2026-11-06', 61500, 61800, 60900, 61000, 3100000, NULL, 'test')`)
	// 60 VNINDEX sessions on weekdays ending 06/11/2026 (×100); last two closes 1272.65 → 1284.36.
	d := day(2026, 11, 6)
	var days []time.Time
	for len(days) < 60 {
		if d.Weekday() != time.Saturday && d.Weekday() != time.Sunday {
			days = append(days, d)
		}
		d = d.AddDate(0, 0, -1)
	}
	for i, dd := range days {
		c := int64(120000 + (59-i)*100)
		val := int64(15_000_000_000_000)
		switch i {
		case 0:
			c, val = 128436, 21_480_000_000_000
		case 1:
			c = 127265
		}
		exec(`INSERT INTO mkt.ohlcv_daily (symbol, d, o, h, l, c, v, value, source) VALUES ('VNINDEX', $1, $2, $2, $2, $2, 1000, $3, 'test')`, dd, c, val)
	}
	exec(`INSERT INTO mkt.index_snapshot (code, ts, value, change, pct, total_v, total_val) VALUES
		('VNINDEX', '2026-11-09 03:00:00+00', 1290.5, 6.14, 0.48, 1, 9000000000000)`)
	exec(`INSERT INTO mkt.scores_daily (symbol, d, tech, fund, flow, macro, news, risk, convergence, early_score, verdict, stage,
		model_version, rs_ratio, rs_momentum, vol_x, pivot_dist) VALUES
		('HPG', '2026-11-06', 88, 70, 75, 60, 55, 65, 82, 79, 'early', 'breakout', 't', 104.2, 101.3, 1.8, 2.1)`)
	exec(`INSERT INTO mkt.indicators_daily (symbol, d, pivot) VALUES ('HPG', '2026-11-06', 27860)`)
	// Two rows per week for 15 weeks (Thursday + Friday); the Friday row wins.
	for w := 0; w < 15; w++ {
		fri := day(2026, 11, 6).AddDate(0, 0, -7*w)
		for _, dd := range []time.Time{fri.AddDate(0, 0, -1), fri} {
			rs := 101.5 - float64(w)/2
			if dd != fri {
				rs = 0 // Thursday rows must not be picked
			}
			exec(`INSERT INTO mkt.sector_waves (sector_code, d, rs_ratio, rs_momentum, phase, score, delta, share, index_value,
				index_change, foreign_net, prop_net) VALUES ('1700', $1, $2, 100.4, 'leading', 73, 9, 9.8, 386.2, 2.48, 74000000000, -38000000000)`, dd, rs)
		}
	}
	exec(`INSERT INTO mkt.market_regime (d, state, exposure_pct, distribution_days, breadth, rationale) VALUES
		('2026-11-04', 'correction', 40, 5, 0.4, NULL),
		('2026-11-05', 'confirmed_uptrend', 85, 1, 0.6, NULL),
		('2026-11-06', 'confirmed_uptrend', 85, 2, 0.62, '[{"k":"Độ rộng","v":"62%","text":"trên MA50"}]')`)
	exec(`INSERT INTO mkt.market_breadth (d, exchange, adv, dec, unch, ceil, floor, above_ma50, new_high, new_low) VALUES
		('2026-11-05', 'ALL', 1, 1, 1, 0, 0, 50, 0, 0),
		('2026-11-06', 'ALL', 248, 146, 72, 9, 2, 62, 31, 6),
		('2026-11-06', 'HOSE', 100, 50, 20, 3, 1, 60, 10, 2)`)
	exec(`INSERT INTO mkt.market_brief (d, lines, model_version) VALUES ('2026-11-06', '["Dòng 1","Dòng 2"]', 't')`)
	exec(`INSERT INTO mkt.news (id, source, url, title, published_at, body_text, sentiment, impact, slug, category) VALUES
		(1, 'VCI', 'https://example.vn/hpg', 'HPG lãi quý 3', now() - interval '3 hours', 'Lợi nhuận tăng 30%.', 0.6, 3, 'hpg-lai-quy-3', 'Doanh nghiệp'),
		(2, 'VCI', 'https://example.vn/vnm', 'VNM giảm', now() - interval '10 minutes', 'Doanh thu giảm.', -0.5, 1, 'tin-moi', 'Doanh nghiệp')`)
	exec(`INSERT INTO mkt.news_symbols (news_id, symbol) VALUES (1, 'HPG'), (2, 'VNM')`)
	exec(`INSERT INTO mkt.macro_meta (series_code, name, unit, freq, source, sort) VALUES
		('USDVND', 'USD/VND (NHTM)', '₫', 'daily', 'VCB', 2),
		('VN_OVERNIGHT', 'LS liên NH qua đêm', '%', 'daily', 'SBV', 1)`)
	exec(`INSERT INTO mkt.macro_series (series_code, d, value, source) VALUES
		('VN_OVERNIGHT', '2026-11-03', 4.6, 'SBV'), ('VN_OVERNIGHT', '2026-11-04', 4.4, 'SBV'),
		('VN_OVERNIGHT', '2026-11-05', 4.1, 'SBV'), ('VN_OVERNIGHT', '2026-11-06', 3.82, 'SBV'),
		('USDVND', '2026-11-06', 25385, 'VCB')`)
}
