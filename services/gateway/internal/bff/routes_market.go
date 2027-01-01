package bff

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/horsemoon/gateway/internal/domain"
	"github.com/horsemoon/gateway/internal/entitlement"
	"github.com/horsemoon/gateway/internal/store"
)

// routesMarket is owned by workstream D (market pages, docs/13-mvp-plan.md §4):
// /internal/v1/overview, /sectors/waves, /regime, /macro, /news, /news/{slug},
// /universe. Market-wide tables are read through store.MarketStore
// (store/market.go). Responses mirror the web view models
// (apps/web/src/lib/market/types.ts), are shaped for the caller's tier and
// cached per tier. A block the store cannot provide is listed in meta.missing;
// the rest of the screen still answers 200.
func (h *Handler) routesMarket(api *http.ServeMux) {
	api.HandleFunc("GET /internal/v1/overview", h.marketOverview)
	api.HandleFunc("GET /internal/v1/universe", h.marketUniverse)
	api.HandleFunc("GET /internal/v1/sectors/waves", h.marketSectorWaves)
	api.HandleFunc("GET /internal/v1/regime", h.marketRegime)
	api.HandleFunc("GET /internal/v1/macro", h.marketMacro)
	api.HandleFunc("GET /internal/v1/news", h.marketNews)
	api.HandleFunc("GET /internal/v1/news/{slug}", h.marketNewsArticle)
}

const (
	marketTTL = 15 * time.Second
	// Regime constants of doc 10 §8: distribution days counted over 25 sessions,
	// warning at 4.
	regimeWindow    = 25
	regimeThreshold = 4
	seriesSessions  = 126 // VNINDEX 6 months
	displayLevel    = 2   // mkt.symbols.sector_code is a level-2 sector
	newsPageSize    = 20
	macroPoints     = 60
	// marketCacheMax bounds the per-tier screen cache: news/article keys carry user
	// input (symbol × page, slug), so past this size new ones are served uncached;
	// the fixed screen keys (overview, universe, …) are always cached.
	marketCacheMax = 2000
)

var (
	newsSlugRe = regexp.MustCompile(`^[a-z0-9-]{1,160}$`)
	newsImpact = map[string]int{"high": 3, "medium": 2, "low": 1}
	impactVi   = map[int]string{3: "Tác động cao", 2: "Tác động trung bình", 1: "Tác động thấp"}
)

// --- wire views ---------------------------------------------------------------

type indexCard struct {
	ID     string    `json:"id"`
	Name   string    `json:"name"`
	Value  float64   `json:"value"`
	Change float64   `json:"change"` // %
	Points float64   `json:"points"`
	Traded int64     `json:"traded"` // đồng
	Spark  []float64 `json:"spark"`
}

type seriesPoint struct {
	D string  `json:"d"`
	V float64 `json:"v"`
}

type regimeReason struct {
	K    string `json:"k"`
	V    string `json:"v"`
	Text string `json:"text"`
}

type regimeView struct {
	Key                   string               `json:"key"`
	Label                 string               `json:"label"`
	Exposure              domain.Lockable[int] `json:"exposure"`
	Since                 string               `json:"since"`
	Sessions              int                  `json:"sessions"`
	DistributionDays      int                  `json:"distributionDays"`
	DistributionWindow    int                  `json:"distributionWindow"`
	DistributionThreshold int                  `json:"distributionThreshold"`
	Reasons               []regimeReason       `json:"reasons"`
}

type breadthView struct {
	Adv       int     `json:"adv"`
	Dec       int     `json:"dec"`
	Unch      int     `json:"unch"`
	Ceil      int     `json:"ceil"`
	Floor     int     `json:"floor"`
	AboveMA50 float64 `json:"aboveMA50"`
	NewHigh   int     `json:"newHigh"`
	NewLow    int     `json:"newLow"`
}

type sectorView struct {
	ID          string                    `json:"id"`
	Code        string                    `json:"code"`
	Name        string                    `json:"name"`
	Short       string                    `json:"short"`
	Level       int                       `json:"level"`
	Phase       string                    `json:"phase"`
	RS          float64                   `json:"rs"`
	Mom         float64                   `json:"mom"`
	Score       int                       `json:"score"`
	Delta       int                       `json:"delta"`
	Share       float64                   `json:"share"`
	Index       float64                   `json:"index"`
	IndexChange float64                   `json:"indexChange"`
	ForeignNet  domain.Lockable[*float64] `json:"foreignNet"` // tỷ đồng, 5 sessions; null = not computed yet
	PropNet     domain.Lockable[*float64] `json:"propNet"`
	Tail        [][2]float64              `json:"tail"`    // [rs, mom], index 0 = current week
	History     []string                  `json:"history"` // phase keys, oldest → newest
	Spark       []float64                 `json:"spark"`   // weekly sector index, oldest → newest
}

// rowView is the compact universe row (= web StockRow).
type rowView struct {
	Symbol      string     `json:"symbol"`
	Name        string     `json:"name"`
	Exchange    string     `json:"exchange"`
	Sector      string     `json:"sector"`
	SectorID    string     `json:"sectorId"`
	Phase       string     `json:"phase"`
	Price       float64    `json:"price"` // thousand đồng
	Change      float64    `json:"change"`
	Stage       string     `json:"stage"`
	Verdict     string     `json:"verdict"`
	Convergence int        `json:"convergence"`
	Early       int        `json:"early"`
	VN30        bool       `json:"vn30"`
	VolX        float64    `json:"volX"`
	PivotDist   *float64   `json:"pivotDist"`
	Pivot       *float64   `json:"pivot"`
	RS          [2]float64 `json:"rs"`
	Scores      []int      `json:"scores"`
	// MissingScores: indexes into Scores with no analyst data; their 0 is a placeholder.
	MissingScores []int     `json:"missingScores,omitempty"`
	turnover      float64   // đồng traded on the last bar; liquidity floor for movers, not on the wire
	d, prevD      time.Time // last and previous bar dates; movers need both sessions, not on the wire
}

type newsView struct {
	Slug        string   `json:"slug"`
	Title       string   `json:"title"`
	Summary     string   `json:"summary"`
	Sentiment   string   `json:"sentiment"`
	Category    string   `json:"category"`
	Impact      string   `json:"impact"`
	PublishedAt string   `json:"publishedAt"`
	Source      string   `json:"source"`
	URL         string   `json:"url"`
	Symbols     []string `json:"symbols"`
}

// changesView is what the newest scored session changed (conclusions, breakouts).
type changesView struct {
	D    string       `json:"d"`
	Rows []changeView `json:"rows"`
}

type changeView struct {
	Symbol   string  `json:"symbol"`
	Name     string  `json:"name"`
	Exchange string  `json:"exchange"`
	Price    float64 `json:"price"` // thousand đồng
	Change   float64 `json:"change"`
	Stage    string  `json:"stage"`
	From     *string `json:"from"` // verdict key; null = conclusion unchanged
	To       string  `json:"to"`
	Breakout *string `json:"breakout"` // confirmed | unconfirmed; null = none
}

type overviewView struct {
	Indices       []indexCard   `json:"indices"`
	Vnindex       []seriesPoint `json:"vnindex"`
	FtdIndex      int           `json:"ftdIndex"`
	Regime        *regimeView   `json:"regime"`
	Breadth       *breadthView  `json:"breadth"`
	Brief         []string      `json:"brief"`
	Sectors       []sectorView  `json:"sectors"`
	Opportunities []rowView     `json:"opportunities"`
	Gainers       []rowView     `json:"gainers"`
	Losers        []rowView     `json:"losers"`
	Changes       *changesView  `json:"changes"`
	News          []newsView    `json:"news"`
	TotalTickers  int           `json:"totalTickers"`
}

type universeView struct {
	Rows     []rowView     `json:"rows"`
	Sectors  []sectorView  `json:"sectors"`
	Indices  []indexCard   `json:"indices"`
	Regime   *regimeView   `json:"regime"`
	Vnindex  []seriesPoint `json:"vnindex"`
	FtdIndex int           `json:"ftdIndex"`
}

type wavesView struct {
	Level    int          `json:"level"`
	MaxLevel int          `json:"maxLevel"`
	Sectors  []sectorView `json:"sectors"`
	Stocks   []rowView    `json:"stocks"` // up to 5 leaders per sector, sectorId at this level
}

type regimeDay struct {
	D   string `json:"d"`
	Key string `json:"key"`
}

type regimeScreen struct {
	Regime   *regimeView                  `json:"regime"`
	History  domain.Lockable[[]regimeDay] `json:"history"`
	Vnindex  []seriesPoint                `json:"vnindex"`
	FtdIndex int                          `json:"ftdIndex"`
}

type macroSeries struct {
	Code   string        `json:"code"`
	Name   string        `json:"name"`
	Unit   string        `json:"unit"`
	Freq   string        `json:"freq"`
	Source string        `json:"source"`
	Points []seriesPoint `json:"points"`
}

// macroLink is one row of the macro → sector sensitivity matrix: a rule table
// of the Vĩ mô & Ngành analyst (−2…+2 per sector slug), not market data.
type macroLink struct {
	K string         `json:"k"`
	V map[string]int `json:"v"`
}

type macroView struct {
	Series      []macroSeries                `json:"series"`
	SectorLinks domain.Lockable[[]macroLink] `json:"sectorLinks"`
}

type newsPage struct {
	Items []newsView `json:"items"`
	Total int        `json:"total"`
	Page  int        `json:"page"`
	Limit int        `json:"limit"`
}

var macroLinks = []macroLink{
	{"Lãi suất giảm", map[string]int{"ck": 2, "steel": 1, "kcn": 1, "retail": 1, "bank": 1, "re": 2}},
	{"VND mất giá", map[string]int{"ck": -1, "tech": 1, "steel": -1, "chem": 1, "retail": -1, "bank": -1, "port": 1, "re": -1}},
	{"Giá dầu tăng", map[string]int{"steel": -1, "chem": 1, "retail": -1, "port": -1, "oil": 2}},
	{"Giá thép TQ tăng", map[string]int{"steel": 2, "re": -1}},
	{"Tín dụng nới room", map[string]int{"ck": 1, "steel": 1, "kcn": 1, "retail": 1, "bank": 2, "re": 2}},
	{"Khối ngoại mua ròng", map[string]int{"ck": 2, "tech": 1, "steel": 1, "retail": 1, "bank": 1}},
}

// --- plumbing -------------------------------------------------------------------

// marketLoad builds one screen. missing collects blocks that failed or are absent.
type marketLoad func(ctx context.Context, ms store.MarketStore, ent entitlement.Entitlements, b *blocks) (any, error)

// blocks records per-block failures without failing the screen.
type blocks struct {
	h       *Handler
	ctx     context.Context
	missing []string
	asOf    time.Time
	live    bool
	noFlows bool // set by sectors(); only screens with a flows block report it
}

func (b *blocks) miss(name string, err error) {
	if err != nil {
		b.h.log.WarnContext(b.ctx, "market block failed", "block", name, "err", err)
	}
	if !slices.Contains(b.missing, name) {
		b.missing = append(b.missing, name)
	}
}

func (b *blocks) seen(t time.Time) {
	if t.After(b.asOf) {
		b.asOf = t
	}
}

func (h *Handler) market(w http.ResponseWriter, r *http.Request, key string, load marketLoad) {
	ms, ok := h.store.(store.MarketStore)
	if !ok {
		h.respond(w, r, nil, errors.New("store has no market tables"))
		return
	}
	ent := entitlementFrom(r.Context())
	key = cacheVersion + ":market:" + key + ":" + string(ent.Tier)
	build := func(ctx context.Context) (domain.Envelope[any], error) {
		b := &blocks{h: h, ctx: ctx, missing: []string{}}
		data, err := load(ctx, ms, ent, b)
		if err != nil {
			return domain.Envelope[any]{}, err
		}
		meta := domain.Meta{Freshness: domain.FreshClosed, AsOf: b.asOf, Source: "db", Missing: b.missing}
		if b.live {
			meta.Freshness = domain.FreshRealtime
		}
		if meta.AsOf.IsZero() {
			meta.AsOf = h.now().UTC()
		}
		return domain.Envelope[any]{Data: data, Meta: shapeMeta(meta, ent)}, nil
	}
	userKey := strings.HasPrefix(key, cacheVersion+":market:news:") || strings.HasPrefix(key, cacheVersion+":market:article:")
	if _, hit := h.marketCache.Get(key); userKey && !hit && h.marketCache.Len() >= marketCacheMax {
		if h.marketCache.Sweep(); h.marketCache.Len() >= marketCacheMax {
			env, err := build(r.Context())
			h.respond(w, r, env, err)
			return
		}
	}
	env, err := h.marketCache.GetOrLoad(r.Context(), key, marketTTL, build)
	h.respond(w, r, env, err)
}

func lockFor(has func(entitlement.Entitlements) bool) string {
	return string(entitlement.UpgradeFor(has))
}

func date(t time.Time) string { return t.Format(time.DateOnly) }

func nonNil[T any](s []T) []T {
	if s == nil {
		return []T{}
	}
	return s
}

func val[T any](p *T) T {
	var zero T
	if p == nil {
		return zero
	}
	return *p
}

// --- block builders -------------------------------------------------------------

func (b *blocks) indices(ms store.MarketStore, ent entitlement.Entitlements) []indexCard {
	rows, err := ms.IndexQuotes(b.ctx, ent.RealtimeQuotes)
	if err != nil || len(rows) == 0 {
		b.miss("indices", err)
		return []indexCard{}
	}
	out := make([]indexCard, len(rows))
	for i, r := range rows {
		out[i] = indexCard{ID: r.Code, Name: r.Name, Value: r.Value, Change: r.ChangePct, Points: r.Change, Traded: r.Traded, Spark: nonNil(r.Spark)}
		if r.Code == "VNINDEX" || i == 0 {
			b.seen(r.AsOf)
		}
		b.live = b.live || r.Realtime
	}
	return out
}

func (b *blocks) vnindex(ms store.MarketStore) []seriesPoint {
	s, err := ms.IndexSeries(b.ctx, "VNINDEX", seriesSessions)
	if err != nil {
		b.miss("vnindex", err)
	}
	out := make([]seriesPoint, len(s))
	for i, p := range s {
		out[i] = seriesPoint{D: date(p.D), V: p.V}
	}
	return out
}

// regime returns the current regime and the raw history rows (oldest first).
func (b *blocks) regime(ms store.MarketStore, ent entitlement.Entitlements) (*regimeView, []store.RegimeRow) {
	hist, err := ms.RegimeHistory(b.ctx, seriesSessions)
	if err != nil || len(hist) == 0 {
		b.miss("regime", err)
		return nil, nil
	}
	cur := hist[len(hist)-1]
	start := len(hist) - 1
	for start > 0 && hist[start-1].State == cur.State {
		start--
	}
	since, sessions := hist[start].D, len(hist)-start
	if !cur.RunSince.IsZero() { // the run may start before the fetched window
		since, sessions = cur.RunSince, cur.RunSessions
	}
	v := &regimeView{
		Key: cur.State, Label: domain.Regime(cur.State).Label(),
		Exposure: domain.Open(cur.ExposurePct),
		Since:    date(since), Sessions: sessions,
		DistributionDays: cur.DistributionDays, DistributionWindow: regimeWindow, DistributionThreshold: regimeThreshold,
		Reasons: parseReasons(cur.Rationale),
	}
	if !ent.RegimeExposure {
		v.Exposure = v.Exposure.Lock(lockFor(func(e entitlement.Entitlements) bool { return e.RegimeExposure }))
	}
	return v, hist
}

// parseReasons accepts {"reasons":[…]} (what the analytics pipeline writes), [{k,v,text}]
// or ["text"] (01-findings A3).
func parseReasons(raw []byte) []regimeReason {
	out := []regimeReason{}
	if len(raw) == 0 {
		return out
	}
	var obj struct {
		Reasons json.RawMessage `json:"reasons"`
	}
	if err := json.Unmarshal(raw, &obj); err == nil && len(obj.Reasons) > 0 {
		raw = obj.Reasons
	}
	if err := json.Unmarshal(raw, &out); err == nil {
		return out
	}
	var lines []string
	if err := json.Unmarshal(raw, &lines); err == nil {
		out = out[:0]
		for _, l := range lines {
			out = append(out, regimeReason{Text: l})
		}
	}
	return out
}

// The brief's first line states the recommended exposure, which regime.exposure gates.
var briefExposure = regexp.MustCompile(`, tỷ trọng cổ phiếu khuyến nghị \d+%`)

// briefLines drops the exposure clause for tiers without regime.exposure.
func briefLines(lines []string, ent entitlement.Entitlements) []string {
	out := make([]string, len(lines))
	for i, l := range lines {
		if !ent.RegimeExposure {
			l = briefExposure.ReplaceAllString(l, "")
		}
		out[i] = l
	}
	return out
}

// ftdIndex is the index of the follow-through day (start of the confirmed
// uptrend) in the series, or -1.
func ftdIndex(r *regimeView, series []seriesPoint) int {
	if r == nil || r.Key != string(domain.RegimeConfirmedUptrend) {
		return -1
	}
	return slices.IndexFunc(series, func(p seriesPoint) bool { return p.D == r.Since })
}

func (b *blocks) sectors(ms store.MarketStore, ent entitlement.Entitlements, level int) []sectorView {
	rows, err := ms.SectorWaves(b.ctx, level, 12)
	if err != nil {
		b.miss("sectors", err)
		return []sectorView{}
	}
	out := make([]sectorView, 0, len(rows))
	flows := false
	for _, s := range rows {
		if len(s.Points) == 0 {
			continue
		}
		cur := s.Points[len(s.Points)-1]
		b.seen(cur.D)
		flows = flows || cur.ForeignNet != nil || cur.PropNet != nil
		v := sectorView{
			ID: s.Slug, Code: s.Code, Name: s.Name, Short: s.Short, Level: s.Level, Phase: cur.Phase,
			RS: cur.RS, Mom: cur.Mom, Score: val(cur.Score), Delta: val(cur.Delta), Share: val(cur.Share),
			Index: val(cur.Index), IndexChange: val(cur.IndexChange),
			ForeignNet: domain.Open(tyDong(cur.ForeignNet)), PropNet: domain.Open(tyDong(cur.PropNet)),
			Tail: [][2]float64{}, History: []string{}, Spark: []float64{},
		}
		for i := len(s.Points) - 1; i >= 0 && len(v.Tail) <= ent.SectorTailWeeks; i-- {
			v.Tail = append(v.Tail, [2]float64{s.Points[i].RS, s.Points[i].Mom})
		}
		for _, p := range s.Points {
			v.History = append(v.History, p.Phase)
			if p.Index != nil {
				v.Spark = append(v.Spark, *p.Index)
			}
		}
		if !ent.SectorFlows {
			v.PropNet = v.PropNet.Lock(lockFor(func(e entitlement.Entitlements) bool { return e.SectorFlows }))
		}
		if !ent.SectorFlowsForeign {
			v.ForeignNet = v.ForeignNet.Lock(lockFor(func(e entitlement.Entitlements) bool { return e.SectorFlowsForeign }))
		}
		out = append(out, v)
	}
	b.noFlows = len(out) > 0 && !flows // waves exist, the flows job has not filled them yet
	slices.SortStableFunc(out, func(a, c sectorView) int { return cmp.Compare(c.Score, a.Score) })
	return out
}

func tyDong(v *int64) *float64 {
	if v == nil {
		return nil
	}
	f := round2(float64(*v) / 1e9)
	return &f
}

func round2(f float64) float64 { return math.Round(f*100) / 100 }

// universe returns compact rows; phases come from the level-2 sector waves.
func (b *blocks) universe(ms store.MarketStore, sectors []sectorView, block string) []rowView {
	rows, err := ms.Universe(b.ctx)
	if err != nil {
		b.miss(block, err)
		return []rowView{}
	}
	phase := map[string]string{}
	for _, s := range sectors {
		phase[s.Code] = s.Phase
	}
	out := make([]rowView, len(rows))
	for i, r := range rows {
		out[i] = toRow(r, phase)
		b.seen(r.D)
	}
	return out
}

func toRow(r store.UniverseRow, phase map[string]string) rowView {
	v := rowView{
		Symbol: r.Symbol, Name: r.Name, Exchange: r.Exchange, Sector: r.Sector.Name, SectorID: r.Sector.Slug,
		Phase: cmp.Or(phase[r.Sector.Code], string(domain.PhaseLagging)),
		Price: float64(r.Close) / 1000, Stage: domain.Stage(r.Stage).Label(), Verdict: r.Verdict,
		Convergence: r.Convergence, Early: r.Early, VN30: r.VN30, VolX: 1, PivotDist: r.PivotDist,
		RS: [2]float64{val(r.RSRatio), val(r.RSMom)}, Scores: append([]int(nil), r.Scores[:]...), MissingScores: r.MissingScores,
		turnover: float64(r.Close) * float64(r.Volume), d: r.D, prevD: r.PrevD,
	}
	if r.PrevClose != 0 {
		v.Change = round2(float64(r.Close-r.PrevClose) / float64(r.PrevClose) * 100)
	}
	if r.VolX != nil {
		v.VolX = *r.VolX
	}
	if r.Pivot != nil {
		p := float64(*r.Pivot) / 1000
		v.Pivot = &p
	}
	return v
}

func (b *blocks) news(ms store.MarketStore, q store.NewsQuery, block string) ([]newsView, int) {
	rows, total, err := ms.News(b.ctx, q)
	if err != nil {
		b.miss(block, err)
		return []newsView{}, 0
	}
	out := make([]newsView, len(rows))
	for i, n := range rows {
		out[i] = toNews(n)
	}
	return out, total
}

func toNews(n store.NewsRow) newsView {
	sent := "neu"
	if s := val(n.Sentiment); s > 0.2 {
		sent = "pos"
	} else if s < -0.2 {
		sent = "neg"
	}
	return newsView{
		Slug: n.Slug, Title: n.Title, Summary: n.Summary, Sentiment: sent, Category: n.Category,
		Impact: impactVi[val(n.Impact)], PublishedAt: n.PublishedAt.UTC().Format(time.RFC3339),
		Source: n.Source, URL: n.URL, Symbols: nonNil(n.Symbols),
	}
}

// --- handlers -------------------------------------------------------------------

func (h *Handler) marketOverview(w http.ResponseWriter, r *http.Request) {
	h.market(w, r, "overview", func(ctx context.Context, ms store.MarketStore, ent entitlement.Entitlements, b *blocks) (any, error) {
		o := overviewView{Indices: b.indices(ms, ent), Vnindex: b.vnindex(ms), Brief: []string{}}
		o.Regime, _ = b.regime(ms, ent)
		o.FtdIndex = ftdIndex(o.Regime, o.Vnindex)
		// Daily bars behind the trading calendar (ingest stopped): flag it instead of showing old
		// numbers as current. Overview only: other screens treat any missing block as a failure.
		if sc, ok := ms.(store.StaleChecker); ok {
			if last, expected, err := sc.DataLag(ctx, h.now()); err != nil {
				h.log.WarnContext(ctx, "stale check failed", "err", err)
			} else if !expected.IsZero() && last.Before(expected) {
				b.miss("stale", nil)
			}
		}
		if br, err := ms.Breadth(ctx); err != nil || br == nil {
			b.miss("breadth", err)
		} else {
			o.Breadth = &breadthView{br.Adv, br.Dec, br.Unch, br.Ceil, br.Floor, br.AboveMA50, br.NewHigh, br.NewLow}
		}
		if bf, err := ms.Brief(ctx); err != nil {
			b.miss("brief", err)
		} else if bf != nil {
			o.Brief = briefLines(bf.Lines, ent)
		}
		o.Sectors = b.sectors(ms, ent, displayLevel)
		if b.noFlows {
			b.miss("flows", nil)
		}
		rows := b.universe(ms, o.Sectors, "opportunities")
		o.Opportunities = []rowView{}
		for _, row := range rows {
			if row.Verdict == string(domain.VerdictEarly) || row.Verdict == string(domain.VerdictEntry) {
				o.Opportunities = append(o.Opportunities, row)
			}
		}
		slices.SortStableFunc(o.Opportunities, func(a, c rowView) int { return cmp.Compare(c.Early, a.Early) })
		o.Opportunities = o.Opportunities[:min(8, len(o.Opportunities))]
		if ch, err := ms.Changes(ctx); err != nil || ch == nil || len(rows) == 0 {
			b.miss("changes", err)
		} else {
			o.Changes = toChanges(ch, rows)
		}
		o.Gainers, o.Losers = topMovers(rows) // same universe load: a failure shows as "opportunities" missing
		news, _ := b.news(ms, store.NewsQuery{Before: h.now().Add(-ent.NewsDelay), Limit: newsPageSize}, "news")
		slices.SortStableFunc(news, func(a, c newsView) int {
			return cmp.Compare(boolInt(c.Impact == impactVi[3]), boolInt(a.Impact == impactVi[3]))
		})
		o.News = news[:min(5, len(news))]
		n, err := ms.ListedCount(ctx)
		if err != nil {
			b.miss("totalTickers", err)
		}
		o.TotalTickers = n
		return o, nil
	})
}

const (
	surgeVolX   = 1.3 // volume ≥ 1.3× the 20-session average counts as a surge
	minTurnover = 1e9 // đồng; thinner names stay off the movers lists
	moversN     = 10
)

// topMovers: gainers rose with a volume surge (change desc), losers fell (change asc); both liquid, symbol breaks ties.
// Only symbols traded on the latest session and the one right before it count, so a suspended or
// illiquid name's change across weeks never reads as one session's move.
func topMovers(rows []rowView) (gainers, losers []rowView) {
	gainers, losers = []rowView{}, []rowView{}
	var latest, prev time.Time
	for _, r := range rows {
		if r.d.After(latest) {
			latest = r.d
		}
	}
	for _, r := range rows {
		if r.d.Equal(latest) && r.prevD.After(prev) {
			prev = r.prevD
		}
	}
	for _, r := range rows {
		switch {
		case prev.IsZero() || !r.d.Equal(latest) || !r.prevD.Equal(prev):
		case r.turnover < minTurnover:
		case r.Change > 0 && r.VolX >= surgeVolX:
			gainers = append(gainers, r)
		case r.Change < 0:
			losers = append(losers, r)
		}
	}
	slices.SortFunc(gainers, func(a, c rowView) int {
		return cmp.Or(cmp.Compare(c.Change, a.Change), cmp.Compare(a.Symbol, c.Symbol))
	})
	slices.SortFunc(losers, func(a, c rowView) int {
		return cmp.Or(cmp.Compare(a.Change, c.Change), cmp.Compare(a.Symbol, c.Symbol))
	})
	return gainers[:min(moversN, len(gainers))], losers[:min(moversN, len(losers))]
}

// toChanges adds price and stage from the universe rows and orders the list: conclusions that
// improved (best first), breakouts on an unchanged conclusion, then the ones that worsened
// (highest lost first). Money traded, then the symbol, breaks ties.
func toChanges(ch *store.ChangesRow, rows []rowView) *changesView {
	bySym := make(map[string]rowView, len(rows))
	for _, r := range rows {
		bySym[r.Symbol] = r
	}
	v := &changesView{D: ch.D.Format(time.DateOnly), Rows: []changeView{}}
	group := func(c changeView) (int, int) {
		to := domain.Verdict(c.To).Rank()
		if c.From == nil {
			return 1, 0
		}
		from := domain.Verdict(*c.From).Rank()
		if to > from {
			return 0, to
		}
		return 2, from
	}
	for _, r := range ch.Rows {
		u, ok := bySym[r.Symbol]
		if !ok {
			continue
		}
		c := changeView{Symbol: u.Symbol, Name: u.Name, Exchange: u.Exchange, Price: u.Price, Change: u.Change, Stage: u.Stage, To: r.Verdict}
		if r.From != "" {
			c.From = &r.From
		}
		if r.Breakout != nil {
			s := "unconfirmed"
			if *r.Breakout {
				s = "confirmed"
			}
			c.Breakout = &s
		}
		v.Rows = append(v.Rows, c)
	}
	slices.SortFunc(v.Rows, func(a, c changeView) int {
		ga, ra := group(a)
		gc, rc := group(c)
		return cmp.Or(cmp.Compare(ga, gc), cmp.Compare(rc, ra),
			cmp.Compare(bySym[c.Symbol].turnover, bySym[a.Symbol].turnover), cmp.Compare(a.Symbol, c.Symbol))
	})
	return v
}

func boolInt(v bool) int {
	if v {
		return 1
	}
	return 0
}

func (h *Handler) marketUniverse(w http.ResponseWriter, r *http.Request) {
	rows := r.URL.Query().Get("rows") != "0"
	key := "universe"
	if !rows {
		key = "universe:sectors"
	}
	h.market(w, r, key, func(ctx context.Context, ms store.MarketStore, ent entitlement.Entitlements, b *blocks) (any, error) {
		u := universeView{Sectors: b.sectors(ms, ent, displayLevel), Indices: b.indices(ms, ent), Vnindex: b.vnindex(ms)}
		u.Rows = []rowView{}
		if rows {
			u.Rows = b.universe(ms, u.Sectors, "rows")
		}
		u.Regime, _ = b.regime(ms, ent)
		u.FtdIndex = ftdIndex(u.Regime, u.Vnindex)
		return u, nil
	})
}

func (h *Handler) marketSectorWaves(w http.ResponseWriter, r *http.Request) {
	ent := entitlementFrom(r.Context())
	level := min(displayLevel, ent.SectorLevel)
	if q := r.URL.Query().Get("level"); q != "" {
		n, err := strconv.Atoi(q)
		if err != nil || n < 1 || n > 3 {
			writeError(w, http.StatusBadRequest, "bad_level", "level must be 1, 2 or 3")
			return
		}
		level = min(n, ent.SectorLevel) // tier ceiling (sectors.max_level)
	}
	h.market(w, r, "waves:"+strconv.Itoa(level), func(ctx context.Context, ms store.MarketStore, ent entitlement.Entitlements, b *blocks) (any, error) {
		v := wavesView{Level: level, MaxLevel: ent.SectorLevel, Sectors: b.sectors(ms, ent, level), Stocks: []rowView{}}
		display := v.Sectors
		if level != displayLevel {
			display = b.sectors(ms, ent, displayLevel) // row phases always come from display sectors
		}
		rows, err := ms.Universe(ctx)
		if err != nil {
			b.miss("stocks", err)
			return v, nil
		}
		phase := map[string]string{}
		for _, s := range display {
			phase[s.Code] = s.Phase
		}
		for _, s := range v.Sectors {
			var lead []store.UniverseRow
			for _, row := range rows {
				if row.ICB[level-1] == s.Code || (level == displayLevel && row.Sector.Code == s.Code) {
					lead = append(lead, row)
				}
			}
			slices.SortStableFunc(lead, func(a, c store.UniverseRow) int { return cmp.Compare(c.Convergence, a.Convergence) })
			for _, row := range lead[:min(5, len(lead))] {
				rv := toRow(row, phase)
				rv.SectorID = s.ID
				v.Stocks = append(v.Stocks, rv)
			}
		}
		return v, nil
	})
}

func (h *Handler) marketRegime(w http.ResponseWriter, r *http.Request) {
	h.market(w, r, "regime", func(ctx context.Context, ms store.MarketStore, ent entitlement.Entitlements, b *blocks) (any, error) {
		v := regimeScreen{Vnindex: b.vnindex(ms)}
		var hist []store.RegimeRow
		v.Regime, hist = b.regime(ms, ent)
		v.FtdIndex = ftdIndex(v.Regime, v.Vnindex)
		days := make([]regimeDay, len(hist))
		for i, x := range hist {
			days[i] = regimeDay{D: date(x.D), Key: x.State}
			b.seen(x.D)
		}
		v.History = domain.Open(days)
		if !ent.RegimeHistory {
			v.History = v.History.Lock(lockFor(func(e entitlement.Entitlements) bool { return e.RegimeHistory }))
		}
		return v, nil
	})
}

func (h *Handler) marketMacro(w http.ResponseWriter, r *http.Request) {
	h.market(w, r, "macro", func(ctx context.Context, ms store.MarketStore, ent entitlement.Entitlements, b *blocks) (any, error) {
		v := macroView{Series: []macroSeries{}, SectorLinks: domain.Open(macroLinks)}
		if !ent.MacroSectorLinks {
			v.SectorLinks = v.SectorLinks.Lock(lockFor(func(e entitlement.Entitlements) bool { return e.MacroSectorLinks }))
		}
		rows, err := ms.Macro(ctx, macroPoints)
		if err != nil || len(rows) == 0 {
			b.miss("series", err)
		}
		for _, m := range rows {
			s := macroSeries{Code: m.Code, Name: m.Name, Unit: m.Unit, Freq: m.Freq, Source: m.Source, Points: []seriesPoint{}}
			for _, p := range m.Points {
				s.Points = append(s.Points, seriesPoint{D: date(p.D), V: p.V})
				b.seen(p.D)
			}
			v.Series = append(v.Series, s)
		}
		// No table holds the event calendar or a macro brief yet.
		b.miss("events", nil)
		b.miss("brief", nil)
		return v, nil
	})
}

func (h *Handler) marketNews(w http.ResponseWriter, r *http.Request) {
	ent := entitlementFrom(r.Context())
	qs := r.URL.Query()
	q := store.NewsQuery{Limit: newsPageSize}
	bad := func(msg string) { writeError(w, http.StatusBadRequest, "bad_query", msg) }
	if s := qs.Get("symbol"); s != "" {
		if q.Symbol = strings.ToUpper(s); !symbolRe.MatchString(q.Symbol) {
			bad("symbol must match ^[A-Z0-9]{3,10}$")
			return
		}
	}
	switch q.Sentiment = qs.Get("sentiment"); q.Sentiment {
	case "", "pos", "neu", "neg":
	default:
		bad("sentiment must be pos, neu or neg")
		return
	}
	if s := qs.Get("impact"); s != "" {
		lvl, ok := newsImpact[s]
		if !ok {
			bad("impact must be high, medium or low")
			return
		}
		if ent.NewsImpactFilter { // news.impact_filter: Max only; others get the unfiltered list
			q.Impact = lvl
		}
	}
	page := 1
	if s := qs.Get("page"); s != "" {
		n, err := strconv.Atoi(s)
		if err != nil || n < 1 || n > 500 {
			bad("page must be 1..500")
			return
		}
		page = n
	}
	q.Offset = (page - 1) * newsPageSize
	key := "news:" + q.Symbol + ":" + q.Sentiment + ":" + strconv.Itoa(q.Impact) + ":" + strconv.Itoa(page)
	h.market(w, r, key, func(ctx context.Context, ms store.MarketStore, ent entitlement.Entitlements, b *blocks) (any, error) {
		q.Before = h.now().Add(-ent.NewsDelay) // news.delay_sec: Free sees items 1 h late
		items, total := b.news(ms, q, "news")
		for _, it := range items {
			if t, err := time.Parse(time.RFC3339, it.PublishedAt); err == nil {
				b.seen(t)
			}
		}
		return newsPage{Items: items, Total: total, Page: page, Limit: newsPageSize}, nil
	})
}

func (h *Handler) marketNewsArticle(w http.ResponseWriter, r *http.Request) {
	slug := r.PathValue("slug")
	if !newsSlugRe.MatchString(slug) {
		writeError(w, http.StatusBadRequest, "bad_slug", "slug must match ^[a-z0-9-]{1,160}$")
		return
	}
	h.market(w, r, "article:"+slug, func(ctx context.Context, ms store.MarketStore, ent entitlement.Entitlements, b *blocks) (any, error) {
		n, err := ms.NewsArticle(ctx, slug, h.now().Add(-ent.NewsDelay))
		if err != nil {
			return nil, err
		}
		b.seen(n.PublishedAt)
		return toNews(n), nil
	})
}
