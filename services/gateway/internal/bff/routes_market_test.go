package bff

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/horsemoon/gateway/internal/auth"
	"github.com/horsemoon/gateway/internal/entitlement"
	"github.com/horsemoon/gateway/internal/store"
)

// fakeMarket is a store.Store + store.MarketStore over fixed rows (no DB).
type fakeMarket struct {
	*store.Memory
	universeCalls atomic.Int32
	newsQ         store.NewsQuery
	breadthErr    error
	changesErr    error
	empty         bool
	noFlows       bool // sector_waves rows without foreign_net/prop_net yet
	longRun       bool // the current regime started before the fetched window
}

var (
	d1 = time.Date(2026, 11, 5, 0, 0, 0, 0, time.UTC)
	d2 = time.Date(2026, 11, 6, 0, 0, 0, 0, time.UTC)
)

func ptr[T any](v T) *T { return &v }

func (f *fakeMarket) IndexQuotes(_ context.Context, realtime bool) ([]store.IndexQuoteRow, error) {
	if f.empty {
		return nil, nil
	}
	v := 1284.36
	if realtime {
		v = 1290.5
	}
	return []store.IndexQuoteRow{{
		Code: "VNINDEX", Name: "VN-Index", Value: v, Change: 11.71, ChangePct: 0.92,
		Traded: 21_480_000_000_000, AsOf: d2, Realtime: realtime, Spark: []float64{1270, 1272.6, v},
	}}, nil
}

func (f *fakeMarket) IndexSeries(_ context.Context, code string, n int) ([]store.SeriesPoint, error) {
	if f.empty {
		return nil, nil
	}
	return []store.SeriesPoint{{D: d1, V: 1272.65}, {D: d2, V: 1284.36}}, nil
}

func (f *fakeMarket) RegimeHistory(_ context.Context, n int) ([]store.RegimeRow, error) {
	if f.empty {
		return nil, nil
	}
	rows := []store.RegimeRow{
		{D: d1, State: "confirmed_uptrend", ExposurePct: 85, DistributionDays: 1},
		{D: d2, State: "confirmed_uptrend", ExposurePct: 85, DistributionDays: 2,
			Rationale: []byte(`[{"k":"Độ rộng","v":"62%","text":"trên MA50"}]`),
			RunSince:  d1, RunSessions: 2},
	}
	if f.longRun {
		rows[1].RunSince, rows[1].RunSessions = d1.AddDate(0, -8, 0), 170
	}
	return rows, nil
}

func (f *fakeMarket) Breadth(context.Context) (*store.BreadthRow, error) {
	if f.breadthErr != nil {
		return nil, f.breadthErr
	}
	if f.empty {
		return nil, nil
	}
	return &store.BreadthRow{D: d2, Adv: 248, Dec: 146, Unch: 72, Ceil: 9, Floor: 2, AboveMA50: 62, NewHigh: 31, NewLow: 6}, nil
}

func (f *fakeMarket) Brief(context.Context) (*store.BriefRow, error) {
	if f.empty {
		return nil, nil
	}
	return &store.BriefRow{D: d2, Lines: []string{"VNINDEX đóng cửa tại 1,284.36"}}, nil
}

// SectorWaves: one level-2 sector "steel" with 13 weekly points, newest last.
func (f *fakeMarket) SectorWaves(_ context.Context, level, weeks int) ([]store.SectorWaveRow, error) {
	if f.empty {
		return nil, nil
	}
	pts := make([]store.WavePoint, 13)
	for i := range pts {
		pts[i] = store.WavePoint{
			D: d2.AddDate(0, 0, -7*(12-i)), RS: 95 + float64(i)/4, Mom: 99 + float64(i)/10,
			Phase: "improving", Score: ptr(60 + i), Delta: ptr(3), Share: ptr(9.8),
			Index: ptr(380 + float64(i)), IndexChange: ptr(2.48),
			ForeignNet: ptr(int64(74_000_000_000)), PropNet: ptr(int64(-38_000_000_000)),
		}
		if f.noFlows {
			pts[i].ForeignNet, pts[i].PropNet = nil, nil
		}
	}
	code := map[int]string{1: "1000", 2: "1700", 3: "1750"}[level]
	return []store.SectorWaveRow{{Code: code, Slug: "steel", Name: "Thép và Vật liệu", Short: "Thép", Level: level, Points: pts}}, nil
}

func (f *fakeMarket) Universe(context.Context) ([]store.UniverseRow, error) {
	f.universeCalls.Add(1)
	if f.empty {
		return nil, nil
	}
	return []store.UniverseRow{
		{Symbol: "HPG", PrevD: d1, Name: "Hòa Phát", Exchange: "HOSE", VN30: true, Sector: store.SectorRef{Code: "1700", Slug: "steel", Name: "Thép và Vật liệu"},
			ICB: [3]string{"1000", "1700", "1750"}, D: d2, Close: 28_450, PrevClose: 27_900, Volume: 21_003_400,
			Scores: [6]int{88, 70, 75, 60, 55, 65}, Convergence: 82, Early: 79, Verdict: "early", Stage: "breakout",
			RSRatio: ptr(104.2), RSMom: ptr(101.3), VolX: ptr(1.8), PivotDist: ptr(2.1), Pivot: ptr(int64(27_860))},
		{Symbol: "VNM", PrevD: d1, Name: "Vinamilk", Exchange: "HOSE", Sector: store.SectorRef{Code: "3500", Slug: "food", Name: "Thực phẩm"},
			ICB: [3]string{"3000", "3500", "3570"}, D: d2, Close: 61_000, PrevClose: 61_500, Volume: 3_100_000,
			Scores: [6]int{40, 60, 50, 50, 50, 40}, Convergence: 45, Early: 30, Verdict: "watch", Stage: "sideways"},
	}, nil
}

func (f *fakeMarket) Changes(context.Context) (*store.ChangesRow, error) {
	if f.changesErr != nil {
		return nil, f.changesErr
	}
	if f.empty {
		return nil, nil
	}
	return &store.ChangesRow{D: d2, Rows: []store.ChangeRow{
		{Symbol: "HPG", Verdict: "early", From: "watch", Breakout: ptr(true)},
		{Symbol: "NOROW", Verdict: "out", From: "watch"}, // not in the universe: no price to show
		{Symbol: "VNM", Verdict: "watch", From: "pullback"},
	}}, nil
}

func (f *fakeMarket) ListedCount(context.Context) (int, error) { return 1516, nil }

func (f *fakeMarket) News(_ context.Context, q store.NewsQuery) ([]store.NewsRow, int, error) {
	f.newsQ = q
	if f.empty {
		return nil, 0, nil
	}
	return []store.NewsRow{{ID: 7, Slug: "hpg-lai-quy-3", Source: "VCI", URL: "https://example.vn/hpg",
		Title: "HPG lãi quý 3", Summary: "Lợi nhuận tăng 30%.", Category: "Doanh nghiệp",
		PublishedAt: fixedNow.Add(-3 * time.Hour), Sentiment: ptr(0.6), Impact: ptr(3), Symbols: []string{"HPG"}}}, 1, nil
}

func (f *fakeMarket) NewsArticle(_ context.Context, slug string, before time.Time) (store.NewsRow, error) {
	pub := fixedNow.Add(-30 * time.Minute) // inside Free's 1 h delay window
	if slug != "hpg-lai-quy-3" || pub.After(before) {
		return store.NewsRow{}, store.ErrNotFound
	}
	return store.NewsRow{ID: 7, Slug: slug, Source: "VCI", URL: "https://example.vn/hpg", Title: "HPG lãi quý 3",
		Summary: "Lợi nhuận tăng 30%.", PublishedAt: pub, Sentiment: ptr(-0.5), Impact: ptr(1), Symbols: []string{"HPG"}}, nil
}

func (f *fakeMarket) Macro(_ context.Context, n int) ([]store.MacroSeriesRow, error) {
	if f.empty {
		return nil, nil
	}
	return []store.MacroSeriesRow{{Code: "VN_OVERNIGHT", Name: "LS liên NH qua đêm", Unit: "%", Freq: "daily", Source: "SBV",
		Points: []store.SeriesPoint{{D: d1, V: 4.23}, {D: d2, V: 3.82}}}}, nil
}

var lastHandler *Handler

func setupMarket(t *testing.T, f *fakeMarket) (http.Handler, *auth.Signer) {
	t.Helper()
	signer, err := auth.NewSigner([]byte("test-secret-test-secret-test-secret"))
	if err != nil {
		t.Fatal(err)
	}
	mem, err := store.NewMemory()
	if err != nil {
		t.Fatal(err)
	}
	f.Memory = mem
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	h := New(f, log)
	h.now = func() time.Time { return fixedNow }
	lastHandler = h
	return h.Routes(auth.Middleware(signer, anyUser{}, log)), signer
}

func raw(t *testing.T, h http.Handler, s *auth.Signer, tier entitlement.Tier, path string) (int, string) {
	t.Helper()
	rec, _ := get(t, h, s, tier, path)
	return rec.Code, rec.Body.String()
}

func decode[T any](t *testing.T, body string) T {
	t.Helper()
	var v T
	if err := json.Unmarshal([]byte(body), &v); err != nil {
		t.Fatalf("decode: %v\n%s", err, body)
	}
	return v
}

type envelope[T any] struct {
	Data T `json:"data"`
	Meta struct {
		Freshness string   `json:"freshness"`
		AsOf      string   `json:"asOf"`
		Source    string   `json:"source"`
		Missing   []string `json:"missing"`
	} `json:"meta"`
}

type wireRegime struct {
	Key                   string          `json:"key"`
	Label                 string          `json:"label"`
	Exposure              json.RawMessage `json:"exposure"`
	Since                 string          `json:"since"`
	Sessions              int             `json:"sessions"`
	DistributionDays      int             `json:"distributionDays"`
	DistributionWindow    int             `json:"distributionWindow"`
	DistributionThreshold int             `json:"distributionThreshold"`
	Reasons               []struct{ K, V, Text string }
}

type wireSector struct {
	ID         string          `json:"id"`
	Level      int             `json:"level"`
	Phase      string          `json:"phase"`
	RS         float64         `json:"rs"`
	Score      int             `json:"score"`
	ForeignNet json.RawMessage `json:"foreignNet"`
	PropNet    json.RawMessage `json:"propNet"`
	Tail       [][2]float64    `json:"tail"`
	History    []string        `json:"history"`
	Spark      []float64       `json:"spark"`
}

type wireOverview struct {
	Indices []struct {
		ID     string    `json:"id"`
		Value  float64   `json:"value"`
		Change float64   `json:"change"`
		Points float64   `json:"points"`
		Traded int64     `json:"traded"`
		Spark  []float64 `json:"spark"`
	} `json:"indices"`
	Vnindex []struct {
		D string
		V float64
	} `json:"vnindex"`
	FtdIndex      int                                `json:"ftdIndex"`
	Regime        *wireRegime                        `json:"regime"`
	Breadth       *struct{ Adv, Dec int }            `json:"breadth"`
	Brief         []string                           `json:"brief"`
	Sectors       []wireSector                       `json:"sectors"`
	Opportunities []struct{ Symbol, Verdict string } `json:"opportunities"`
	News          []struct{ Slug string }            `json:"news"`
	TotalTickers  int                                `json:"totalTickers"`
}

const lockedPro = `{"locked":true,"upgrade":"pro"}`

func TestMarketOverviewFromStore(t *testing.T) {
	h, s := setupMarket(t, &fakeMarket{})
	code, body := raw(t, h, s, entitlement.Pro, "/internal/v1/overview")
	if code != 200 {
		t.Fatalf("got %d %s", code, body)
	}
	env := decode[envelope[wireOverview]](t, body)
	o := env.Data
	if env.Meta.Source != "db" || !strings.HasPrefix(env.Meta.AsOf, "2026-11-06") || len(env.Meta.Missing) != 0 {
		t.Errorf("meta: %+v", env.Meta)
	}
	if len(o.Indices) != 1 || o.Indices[0].ID != "VNINDEX" || o.Indices[0].Value != 1290.5 || o.Indices[0].Points != 11.71 || o.Indices[0].Traded != 21_480_000_000_000 {
		t.Errorf("indices (pro reads realtime): %+v", o.Indices)
	}
	if len(o.Vnindex) != 2 || o.Vnindex[1].D != "2026-11-06" || o.Vnindex[1].V != 1284.36 {
		t.Errorf("vnindex: %+v", o.Vnindex)
	}
	if o.Regime == nil || o.Regime.Key != "confirmed_uptrend" || o.Regime.Since != "2026-11-05" || o.Regime.Sessions != 2 ||
		string(o.Regime.Exposure) != "85" || o.Regime.DistributionWindow != 25 || o.Regime.DistributionThreshold != 4 ||
		len(o.Regime.Reasons) != 1 || o.Regime.Reasons[0].V != "62%" {
		t.Errorf("regime: %+v", o.Regime)
	}
	if o.FtdIndex != 0 {
		t.Errorf("FTD = start of the confirmed uptrend = index 0, got %d", o.FtdIndex)
	}
	if o.Breadth == nil || o.Breadth.Adv != 248 || len(o.Brief) != 1 || len(o.News) != 1 || o.TotalTickers != 1516 {
		t.Errorf("breadth/brief/news/total: %+v", o)
	}
	if len(o.Opportunities) != 1 || o.Opportunities[0].Symbol != "HPG" || o.Opportunities[0].Verdict != "early" {
		t.Errorf("opportunities keep early/entry only: %+v", o.Opportunities)
	}
	if len(o.Sectors) != 1 || o.Sectors[0].Level != 2 || o.Sectors[0].ID != "steel" || string(o.Sectors[0].PropNet) != "-38" ||
		string(o.Sectors[0].ForeignNet) != `{"locked":true,"upgrade":"max"}` {
		t.Errorf("level-2 sectors; pro sees tự doanh in tỷ, khối ngoại by sector is Max: %+v", o.Sectors)
	}
	_, maxBody := raw(t, h, s, entitlement.Max, "/internal/v1/overview")
	if mx := decode[envelope[wireOverview]](t, maxBody).Data; string(mx.Sectors[0].ForeignNet) != "74" {
		t.Errorf("max sees khối ngoại by sector in tỷ: %s", mx.Sectors[0].ForeignNet)
	}
}

func TestMarketOverviewFreeShaping(t *testing.T) {
	h, s := setupMarket(t, &fakeMarket{})
	code, body := raw(t, h, s, entitlement.Free, "/internal/v1/overview")
	if code != 200 {
		t.Fatalf("got %d %s", code, body)
	}
	o := decode[envelope[wireOverview]](t, body).Data
	if o.Indices[0].Value != 1284.36 {
		t.Errorf("free must not read the realtime index snapshot: %v", o.Indices[0].Value)
	}
	if string(o.Regime.Exposure) != lockedPro {
		t.Errorf("free exposure must be locked: %s", o.Regime.Exposure)
	}
	if string(o.Sectors[0].ForeignNet) != `{"locked":true,"upgrade":"max"}` || string(o.Sectors[0].PropNet) != lockedPro {
		t.Errorf("free sector flows must be locked: %s %s", o.Sectors[0].ForeignNet, o.Sectors[0].PropNet)
	}
	// leak check with a positive control (instinct leak-needles-whole-number-with-positive-control)
	for _, needle := range []string{`"exposure":85`, `"foreignNet":74`, `"propNet":-38`} {
		if strings.Contains(body, needle) {
			t.Errorf("free body leaks %s", needle)
		}
		_, mx := raw(t, h, s, entitlement.Max, "/internal/v1/overview")
		if !strings.Contains(mx, needle) {
			t.Errorf("positive control: max body lacks %s", needle)
		}
	}
	if len(o.Sectors[0].Tail) != 1 {
		t.Errorf("free tail = current point only, got %d", len(o.Sectors[0].Tail))
	}
}

func TestMarketOverviewMissingBlocks(t *testing.T) {
	h, s := setupMarket(t, &fakeMarket{empty: true})
	code, body := raw(t, h, s, entitlement.Max, "/internal/v1/overview")
	if code != 200 {
		t.Fatalf("empty data must still be 200: %d %s", code, body)
	}
	env := decode[envelope[wireOverview]](t, body)
	for _, b := range []string{"indices", "regime", "breadth", "changes"} {
		if !contains(env.Meta.Missing, b) {
			t.Errorf("missing must list %s: %v", b, env.Meta.Missing)
		}
	}
	if env.Data.Regime != nil || env.Data.Breadth != nil || env.Data.FtdIndex != -1 {
		t.Errorf("absent objects must be null, ftd -1: %+v", env.Data)
	}
	if env.Data.Sectors == nil || env.Data.Brief == nil || env.Data.News == nil || env.Data.Opportunities == nil {
		t.Errorf("empty lists must be [], not null: %s", body)
	}
	if !strings.Contains(body, `"gainers":[]`) || !strings.Contains(body, `"losers":[]`) {
		t.Errorf("an empty universe gives empty movers, not null: %s", body)
	}

	h, s = setupMarket(t, &fakeMarket{breadthErr: errors.New("boom")})
	_, body = raw(t, h, s, entitlement.Max, "/internal/v1/overview")
	env = decode[envelope[wireOverview]](t, body)
	if !contains(env.Meta.Missing, "breadth") || contains(env.Meta.Missing, "regime") {
		t.Errorf("a failing block is missing alone: %v", env.Meta.Missing)
	}
}

type wireWaves struct {
	Level    int          `json:"level"`
	MaxLevel int          `json:"maxLevel"`
	Sectors  []wireSector `json:"sectors"`
	Stocks   []struct {
		Symbol, SectorID string
	} `json:"stocks"`
}

func TestSectorWavesTierCaps(t *testing.T) {
	h, s := setupMarket(t, &fakeMarket{})
	cases := []struct {
		tier            entitlement.Tier
		query           string
		level, maxLevel int
		tail            int
	}{
		{entitlement.Free, "", 1, 1, 1},
		{entitlement.Free, "?level=3", 1, 1, 1},
		{entitlement.Pro, "", 2, 2, 5},
		{entitlement.Pro, "?level=3", 2, 2, 5},
		{entitlement.Max, "?level=3", 3, 3, 13},
		{entitlement.Max, "?level=1", 1, 3, 13},
	}
	for _, c := range cases {
		code, body := raw(t, h, s, c.tier, "/internal/v1/sectors/waves"+c.query)
		if code != 200 {
			t.Fatalf("%s%s: %d %s", c.tier, c.query, code, body)
		}
		w := decode[envelope[wireWaves]](t, body).Data
		if w.Level != c.level || w.MaxLevel != c.maxLevel || len(w.Sectors) != 1 || w.Sectors[0].Level != c.level {
			t.Errorf("%s%s: level %d/%d sectors %+v", c.tier, c.query, w.Level, w.MaxLevel, w.Sectors)
			continue
		}
		sec := w.Sectors[0]
		if len(sec.Tail) != c.tail {
			t.Errorf("%s: tail %d, want %d", c.tier, len(sec.Tail), c.tail)
		}
		// tail[0] is the current week
		if sec.Tail[0][0] != 98 || sec.Score != 72 || sec.Phase != "improving" {
			t.Errorf("%s: current point %+v score %d", c.tier, sec.Tail[0], sec.Score)
		}
		if len(sec.History) != 13 || len(sec.Spark) != 13 {
			t.Errorf("%s: history/spark %d/%d", c.tier, len(sec.History), len(sec.Spark))
		}
		if len(w.Stocks) != 1 || w.Stocks[0].Symbol != "HPG" || w.Stocks[0].SectorID != "steel" {
			t.Errorf("%s: leaders matched at the shown level: %+v", c.tier, w.Stocks)
		}
	}
	if code, _ := raw(t, h, s, entitlement.Max, "/internal/v1/sectors/waves?level=x"); code != http.StatusBadRequest {
		t.Errorf("bad level: %d", code)
	}
}

type wireRegimeScreen struct {
	Regime   *wireRegime          `json:"regime"`
	History  json.RawMessage      `json:"history"`
	Vnindex  []struct{ D string } `json:"vnindex"`
	FtdIndex int                  `json:"ftdIndex"`
}

func TestRegimeHistoryMaxOnly(t *testing.T) {
	h, s := setupMarket(t, &fakeMarket{})
	for tier, want := range map[entitlement.Tier]string{
		entitlement.Free: `{"locked":true,"upgrade":"max"}`,
		entitlement.Pro:  `{"locked":true,"upgrade":"max"}`,
		entitlement.Max:  `[{"d":"2026-11-05","key":"confirmed_uptrend"},{"d":"2026-11-06","key":"confirmed_uptrend"}]`,
	} {
		code, body := raw(t, h, s, tier, "/internal/v1/regime")
		if code != 200 {
			t.Fatalf("%s: %d %s", tier, code, body)
		}
		r := decode[envelope[wireRegimeScreen]](t, body).Data
		if string(r.History) != want {
			t.Errorf("%s history: %s", tier, r.History)
		}
		if r.Regime == nil || len(r.Vnindex) != 2 {
			t.Errorf("%s: %+v", tier, r)
		}
	}
}

type wireNewsPage struct {
	Items []struct {
		Slug, Sentiment, Impact, PublishedAt, URL string
		Symbols                                   []string
	} `json:"items"`
	Total int `json:"total"`
	Page  int `json:"page"`
	Limit int `json:"limit"`
}

func TestNewsDelayAndImpactFilter(t *testing.T) {
	f := &fakeMarket{}
	h, s := setupMarket(t, f)

	code, body := raw(t, h, s, entitlement.Free, "/internal/v1/news?symbol=hpg&sentiment=pos&impact=high&page=2")
	if code != 200 {
		t.Fatalf("%d %s", code, body)
	}
	if !f.newsQ.Before.Equal(fixedNow.Add(-time.Hour)) {
		t.Errorf("free sees news 1 h late: before=%v", f.newsQ.Before)
	}
	if f.newsQ.Impact != 0 {
		t.Errorf("free cannot filter by impact: %+v", f.newsQ)
	}
	if f.newsQ.Symbol != "HPG" || f.newsQ.Sentiment != "pos" || f.newsQ.Offset != 20 || f.newsQ.Limit != 20 {
		t.Errorf("query: %+v", f.newsQ)
	}
	p := decode[envelope[wireNewsPage]](t, body).Data
	if p.Total != 1 || p.Page != 2 || p.Limit != 20 || len(p.Items) != 1 {
		t.Fatalf("page: %+v", p)
	}
	it := p.Items[0]
	if it.Sentiment != "pos" || it.Impact != "Tác động cao" || it.URL == "" || it.PublishedAt == "" {
		t.Errorf("item: %+v", it)
	}

	raw(t, h, s, entitlement.Pro, "/internal/v1/news?impact=high")
	if !f.newsQ.Before.Equal(fixedNow) || f.newsQ.Impact != 0 {
		t.Errorf("pro: no delay, no impact filter: %+v", f.newsQ)
	}
	raw(t, h, s, entitlement.Max, "/internal/v1/news?impact=high")
	if f.newsQ.Impact != 3 {
		t.Errorf("max filters impact=high → 3: %+v", f.newsQ)
	}
	for _, q := range []string{"?sentiment=great", "?page=0", "?symbol=$$", "?impact=huge"} {
		if code, _ := raw(t, h, s, entitlement.Max, "/internal/v1/news"+q); code != http.StatusBadRequest {
			t.Errorf("%s: want 400, got %d", q, code)
		}
	}
}

func TestNewsArticleDelayedForFree(t *testing.T) {
	h, s := setupMarket(t, &fakeMarket{})
	if code, _ := raw(t, h, s, entitlement.Free, "/internal/v1/news/hpg-lai-quy-3"); code != http.StatusNotFound {
		t.Errorf("free: a 30-minute-old article is still embargoed, got %d", code)
	}
	code, body := raw(t, h, s, entitlement.Pro, "/internal/v1/news/hpg-lai-quy-3")
	if code != 200 {
		t.Fatalf("pro: %d %s", code, body)
	}
	it := decode[envelope[struct{ Slug, Summary, URL, Sentiment, Impact string }]](t, body).Data
	if it.Summary == "" || it.URL == "" || it.Sentiment != "neg" || it.Impact != "Tác động thấp" {
		t.Errorf("article: %+v", it)
	}
	if code, _ := raw(t, h, s, entitlement.Pro, "/internal/v1/news/khong-co"); code != http.StatusNotFound {
		t.Errorf("unknown slug: %d", code)
	}
}

type wireMacro struct {
	Series []struct {
		Code, Name, Unit, Freq, Source string
		Points                         []struct {
			D string
			V float64
		}
	} `json:"series"`
	SectorLinks json.RawMessage `json:"sectorLinks"`
}

func TestMacroSectorLinksMaxOnly(t *testing.T) {
	h, s := setupMarket(t, &fakeMarket{})
	for _, tier := range []entitlement.Tier{entitlement.Free, entitlement.Pro} {
		_, body := raw(t, h, s, tier, "/internal/v1/macro")
		m := decode[envelope[wireMacro]](t, body).Data
		if string(m.SectorLinks) != `{"locked":true,"upgrade":"max"}` {
			t.Errorf("%s links: %s", tier, m.SectorLinks)
		}
		if len(m.Series) != 1 || m.Series[0].Points[1].V != 3.82 || m.Series[0].Points[1].D != "2026-11-06" {
			t.Errorf("%s series: %+v", tier, m.Series)
		}
	}
	_, body := raw(t, h, s, entitlement.Max, "/internal/v1/macro")
	m := decode[envelope[wireMacro]](t, body)
	if !strings.HasPrefix(string(m.Data.SectorLinks), "[{") {
		t.Errorf("max links: %s", m.Data.SectorLinks)
	}
	if !contains(m.Meta.Missing, "events") {
		t.Errorf("no event source yet → missing events: %v", m.Meta.Missing)
	}

	h, s = setupMarket(t, &fakeMarket{empty: true})
	_, body = raw(t, h, s, entitlement.Max, "/internal/v1/macro")
	if env := decode[envelope[wireMacro]](t, body); !contains(env.Meta.Missing, "series") || env.Data.Series == nil {
		t.Errorf("no series → missing series, []: %s", body)
	}
}

type wireUniverse struct {
	Rows []struct {
		Symbol, Name, Exchange, Sector, SectorID, Phase, Stage, Verdict string
		Price, Change, VolX                                             float64
		Pivot, PivotDist                                                *float64
		Convergence, Early                                              int
		VN30                                                            bool `json:"vn30"`
		RS                                                              [2]float64
		Scores                                                          []int
	} `json:"rows"`
	Sectors  []wireSector          `json:"sectors"`
	Indices  []struct{ ID string } `json:"indices"`
	Regime   *wireRegime           `json:"regime"`
	Vnindex  []struct{ D string }  `json:"vnindex"`
	FtdIndex int                   `json:"ftdIndex"`
}

func TestUniverseCompactRowsCachedPerTier(t *testing.T) {
	f := &fakeMarket{}
	h, s := setupMarket(t, f)
	code, body := raw(t, h, s, entitlement.Pro, "/internal/v1/universe")
	if code != 200 {
		t.Fatalf("%d %s", code, body)
	}
	u := decode[envelope[wireUniverse]](t, body).Data
	if len(u.Rows) != 2 || len(u.Sectors) != 1 || len(u.Indices) != 1 || u.Regime == nil || len(u.Vnindex) != 2 {
		t.Fatalf("universe: %+v", u)
	}
	r := u.Rows[0]
	if r.Symbol != "HPG" || r.Price != 28.45 || r.Change != 1.97 || r.Stage != "Vừa breakout" || r.Verdict != "early" ||
		r.SectorID != "steel" || r.Phase != "improving" || !r.VN30 || r.VolX != 1.8 || r.Pivot == nil || *r.Pivot != 27.86 ||
		r.RS != [2]float64{104.2, 101.3} || len(r.Scores) != 6 || r.Convergence != 82 || r.Early != 79 {
		t.Errorf("row: %+v", r)
	}
	if v := u.Rows[1]; v.Pivot != nil || v.PivotDist != nil || v.VolX != 1 || v.Phase != "lagging" {
		t.Errorf("row without base/sector wave: %+v", v)
	}
	raw(t, h, s, entitlement.Pro, "/internal/v1/universe")
	raw(t, h, s, entitlement.Free, "/internal/v1/universe")
	if n := f.universeCalls.Load(); n != 2 {
		t.Errorf("universe cached per tier: want 2 loads (pro, free), got %d", n)
	}
	before := f.universeCalls.Load()
	code, body = raw(t, h, s, entitlement.Pro, "/internal/v1/universe?rows=0")
	if code != 200 {
		t.Fatalf("universe rows=0: %d %s", code, body)
	}
	if n := f.universeCalls.Load(); n != before {
		t.Errorf("rows=0 must not load the universe: calls %d -> %d", before, n)
	}
	_, freeBody := raw(t, h, s, entitlement.Free, "/internal/v1/universe")
	if string(decode[envelope[wireUniverse]](t, freeBody).Data.Regime.Exposure) != lockedPro {
		t.Errorf("free universe regime exposure locked")
	}
}

func TestOverviewFlowsMissingWhenNull(t *testing.T) {
	h, s := setupMarket(t, &fakeMarket{noFlows: true})
	_, body := raw(t, h, s, entitlement.Max, "/internal/v1/overview")
	env := decode[envelope[wireOverview]](t, body)
	if !contains(env.Meta.Missing, "flows") {
		t.Errorf("no sector has flows yet → missing flows: %v", env.Meta.Missing)
	}
	if f := string(env.Data.Sectors[0].ForeignNet); f != "null" || string(env.Data.Sectors[0].PropNet) != "null" {
		t.Errorf("absent flows must be null, not 0: %s", f)
	}
}

func TestSectorWavesNotFailedByMissingFlows(t *testing.T) {
	h, s := setupMarket(t, &fakeMarket{noFlows: true})
	_, body := raw(t, h, s, entitlement.Max, "/internal/v1/sectors/waves")
	if env := decode[envelope[wireWaves]](t, body); len(env.Meta.Missing) != 0 || len(env.Data.Sectors) != 1 {
		t.Errorf("Sóng ngành shows no flows; missing must stay empty: %v", env.Meta.Missing)
	}
}

func TestMarketCacheCapKeepsHotKeysCached(t *testing.T) {
	f := &fakeMarket{}
	h, s := setupMarket(t, f)
	for i := 0; i < marketCacheMax+10; i++ {
		raw(t, h, s, entitlement.Max, "/internal/v1/news?symbol=S"+strconv.Itoa(i))
	}
	raw(t, h, s, entitlement.Max, "/internal/v1/universe")
	raw(t, h, s, entitlement.Max, "/internal/v1/universe")
	if n := f.universeCalls.Load(); n != 1 {
		t.Errorf("hot keys stay cached when user-input keys fill the cap: %d loads", n)
	}
}

func TestRegimeRunLongerThanWindow(t *testing.T) {
	h, s := setupMarket(t, &fakeMarket{longRun: true})
	_, body := raw(t, h, s, entitlement.Max, "/internal/v1/overview")
	o := decode[envelope[wireOverview]](t, body).Data
	if o.Regime.Since != "2026-03-05" || o.Regime.Sessions != 170 {
		t.Errorf("since/sessions come from the run start, not the window edge: %+v", o.Regime)
	}
	if o.FtdIndex != -1 {
		t.Errorf("FTD outside the chart must be -1, got %d", o.FtdIndex)
	}
}

func TestMarketCacheIsSwept(t *testing.T) {
	h, s := setupMarket(t, &fakeMarket{})
	for i := 0; i < marketCacheMax+50; i++ {
		raw(t, h, s, entitlement.Max, "/internal/v1/news?page="+strconv.Itoa(i%500+1)+"&symbol=S"+strconv.Itoa(i))
	}
	// the handler is wrapped by auth middleware; reach the cache through a fresh handler
	if n := lastHandler.marketCache.Len(); n > marketCacheMax {
		t.Errorf("market cache grows without bound: %d entries", n)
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

func TestTopMovers(t *testing.T) {
	const tỷ = 1e9
	r := func(sym string, change, volX, turnover float64) rowView {
		return rowView{Symbol: sym, Change: change, VolX: volX, turnover: turnover, d: d2, prevD: d1}
	}
	syms := func(rows []rowView) string {
		s := make([]string, len(rows))
		for i, x := range rows {
			s[i] = x.Symbol
		}
		return strings.Join(s, ",")
	}

	g, l := topMovers([]rowView{
		r("ZZG", 4, 2, 5*tỷ), // tie on change → symbol order
		r("AAG", 4, 2, 5*tỷ),
		r("EDGE", 2, 1.3, tỷ),    // volX exactly 1.3 and turnover exactly 1 tỷ: in
		r("LOWV", 5, 1.29, 5*tỷ), // volX below the surge threshold: out
		r("NULL", 6, 1, 5*tỷ),    // NULL vol_x defaults to 1: out
		r("THIN", 7, 3, tỷ-1),    // under 1 tỷ ₫ turnover: out of gainers
		r("FLAT", 0, 2, 5*tỷ),    // no change: in neither list
		r("DOWN1", -1, 1, 5*tỷ),  // losers need no volume surge
		r("DOWN3", -3, 0.5, 5*tỷ),
		r("THND", -6, 2, tỷ-1), // under 1 tỷ ₫: out of losers
		r("BBB", -3, 1, 5*tỷ),  // tie on change → symbol order
		// Only symbols traded on the latest session and the one right before it rank.
		{Symbol: "STALE", Change: 38, VolX: 45, turnover: 5 * tỷ, d: d2.AddDate(0, -1, 0), prevD: d1.AddDate(0, -1, 0)}, // suspended
		{Symbol: "GAPPED", Change: -40, VolX: 3047, turnover: 5 * tỷ, d: d2, prevD: d1.AddDate(0, -3, 0)},               // months between bars
		{Symbol: "ONEBAR", Change: -20, VolX: 2, turnover: 5 * tỷ, d: d2},                                               // no previous bar
	})
	if got := syms(g); got != "AAG,ZZG,EDGE" {
		t.Errorf("gainers = %q, want AAG,ZZG,EDGE (change desc, symbol tie-break; volX ≥ 1.3, turnover ≥ 1 tỷ)", got)
	}
	if got := syms(l); got != "BBB,DOWN3,DOWN1" {
		t.Errorf("losers = %q, want BBB,DOWN3,DOWN1 (change asc, symbol tie-break, thin ones out)", got)
	}

	var many []rowView
	for i := range 12 {
		many = append(many, r("G"+strconv.Itoa(i), float64(i+1), 2, 2*tỷ), r("L"+strconv.Itoa(i), -float64(i+1), 1, 2*tỷ))
	}
	g, l = topMovers(many)
	if len(g) != 10 || g[0].Symbol != "G11" || g[9].Symbol != "G2" {
		t.Errorf("gainers capped at 10, change desc: %s", syms(g))
	}
	if len(l) != 10 || l[0].Symbol != "L11" || l[9].Symbol != "L2" {
		t.Errorf("losers capped at 10, change asc: %s", syms(l))
	}

	g, l = topMovers(nil)
	if g == nil || l == nil || len(g)+len(l) != 0 {
		t.Errorf("empty input must give empty (non-nil) lists: %v %v", g, l)
	}
}

func TestMarketOverviewMovers(t *testing.T) {
	h, s := setupMarket(t, &fakeMarket{})
	_, body := raw(t, h, s, entitlement.Free, "/internal/v1/overview")
	var o struct {
		Data struct {
			Gainers []struct{ Symbol string } `json:"gainers"`
			Losers  []struct{ Symbol string } `json:"losers"`
		} `json:"data"`
	}
	if err := json.Unmarshal([]byte(body), &o); err != nil {
		t.Fatal(err)
	}
	if len(o.Data.Gainers) != 1 || o.Data.Gainers[0].Symbol != "HPG" || len(o.Data.Losers) != 1 || o.Data.Losers[0].Symbol != "VNM" {
		t.Errorf("overview movers: gainers=%+v losers=%+v", o.Data.Gainers, o.Data.Losers)
	}
	if !strings.Contains(body, `"gainers":[`) || !strings.Contains(body, `"losers":[`) {
		t.Errorf("movers must be arrays, never null: %s", body)
	}
}
