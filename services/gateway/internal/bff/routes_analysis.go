package bff

import (
	"context"
	"fmt"
	"math"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/horsemoon/gateway/internal/analysis"
	"github.com/horsemoon/gateway/internal/cache"
	"github.com/horsemoon/gateway/internal/domain"
	"github.com/horsemoon/gateway/internal/entitlement"
	"github.com/horsemoon/gateway/internal/store"
)

// routesAnalysis is owned by workstream E (analysis pages, docs/13-mvp-plan.md §4):
// /internal/v1/desk, /radar, /screener, /search, /quotes, /compare,
// /stock/{symbol}/financials|flows|company|news|peers. Read through
// store.AnalysisStore (store/analysis.go), implemented on *store.Postgres.
//
// The universe and the symbol list are cached once for every tier; filtering,
// paging and tier shaping run per request on the cached rows (never mutated).
func (h *Handler) routesAnalysis(api *http.ServeMux) {
	api.HandleFunc("GET /internal/v1/desk", h.withAnalysis(h.desk))
	api.HandleFunc("GET /internal/v1/radar", h.withAnalysis(h.radar))
	api.HandleFunc("GET /internal/v1/screener", h.withAnalysis(h.screener))
	api.HandleFunc("GET /internal/v1/screener/backtest", h.screenerBacktest)
	api.HandleFunc("GET /internal/v1/search", h.withAnalysis(h.search))
	api.HandleFunc("GET /internal/v1/quotes", h.withAnalysis(h.quotes))
	api.HandleFunc("GET /internal/v1/compare", h.withAnalysis(h.compare))
	api.HandleFunc("GET /internal/v1/stock/{symbol}/financials", h.withAnalysis(h.stockBlock(h.financials)))
	api.HandleFunc("GET /internal/v1/stock/{symbol}/flows", h.withAnalysis(h.stockBlock(h.flows)))
	api.HandleFunc("GET /internal/v1/stock/{symbol}/company", h.withAnalysis(h.stockBlock(h.company)))
	api.HandleFunc("GET /internal/v1/stock/{symbol}/news", h.withAnalysis(h.stockBlock(h.news)))
	api.HandleFunc("GET /internal/v1/stock/{symbol}/peers", h.withAnalysis(h.stockBlock(h.peers)))
}

const (
	universeTTL = 30 * time.Second
	symbolsTTL  = 5 * time.Minute
	backtestTTL = 10 * time.Minute
	maxQuotes   = 50
	maxSearch   = 20
)

type universeSnap struct {
	rows []analysis.Row
	meta domain.Meta
}

type analysisCaches struct {
	universe *cache.Cache[universeSnap]
	symbols  *cache.Cache[[]analysis.Symbol]
	// history is the same for every criteria set; backtests are keyed by criteria.
	history   *cache.Cache[historySnap]
	backtests *cache.Cache[analysis.BacktestResult]
}

type historySnap struct {
	hist analysis.History
	meta domain.Meta
}

func newAnalysisCaches() analysisCaches {
	return analysisCaches{
		universe:  cache.New[universeSnap](),
		symbols:   cache.New[[]analysis.Symbol](),
		history:   cache.New[historySnap](cache.WithLoadTimeout(30*time.Second), cache.WithMaxEntries(64)),
		backtests: cache.New[analysis.BacktestResult](cache.WithMaxEntries(2048)),
	}
}

type analysisHandler func(w http.ResponseWriter, r *http.Request, as store.AnalysisStore, ent entitlement.Entitlements)

func (h *Handler) withAnalysis(fn analysisHandler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		as, ok := h.store.(store.AnalysisStore)
		if !ok {
			notImplemented(w, r)
			return
		}
		fn(w, r, as, entitlementFrom(r.Context()))
	}
}

func (h *Handler) universe(ctx context.Context, as store.AnalysisStore) (universeSnap, error) {
	return h.analysis.universe.GetOrLoad(ctx, cacheVersion+":universe", universeTTL, func(ctx context.Context) (universeSnap, error) {
		rows, meta, err := as.ScoredUniverse(ctx)
		return universeSnap{rows: rows, meta: meta}, err
	})
}

func (h *Handler) symbolList(ctx context.Context, as store.AnalysisStore) ([]analysis.Symbol, error) {
	return h.analysis.symbols.GetOrLoad(ctx, cacheVersion+":symbols", symbolsTTL, as.Symbols)
}

// liveRows applies the tier's view of realtime quotes to the cached universe.
func (h *Handler) liveRows(u universeSnap, ent entitlement.Entitlements) []analysis.Row {
	return analysis.WithLive(u.rows, ent, h.now())
}

// parseSymbols parses a comma-separated list of symbols (upper-cased, deduplicated).
func parseSymbols(raw string, maxN int) ([]string, error) {
	if strings.TrimSpace(raw) == "" {
		return nil, fmt.Errorf("symbols required")
	}
	parts := strings.Split(raw, ",")
	if len(parts) > maxN {
		return nil, fmt.Errorf("at most %d symbols", maxN)
	}
	seen := map[string]bool{}
	var out []string
	for _, s := range parts {
		s = strings.ToUpper(strings.TrimSpace(s))
		if !symbolRe.MatchString(s) {
			return nil, fmt.Errorf("bad symbol %q", s)
		}
		if !seen[s] {
			seen[s] = true
			out = append(out, s)
		}
	}
	return out, nil
}

func (h *Handler) desk(w http.ResponseWriter, r *http.Request, as store.AnalysisStore, ent entitlement.Entitlements) {
	h.deskOrRadar(w, r, as, ent, false)
}

func (h *Handler) radar(w http.ResponseWriter, r *http.Request, as store.AnalysisStore, ent entitlement.Entitlements) {
	h.deskOrRadar(w, r, as, ent, true)
}

func (h *Handler) deskOrRadar(w http.ResponseWriter, r *http.Request, as store.AnalysisStore, ent entitlement.Entitlements, radar bool) {
	q, err := analysis.ParseQuery(r.URL.Query())
	if err != nil {
		writeError(w, http.StatusBadRequest, "bad_query", err.Error())
		return
	}
	// unlocked: non-VN30 symbols the Free viewer opened today (web counts them in
	// app.usage_counters); Desk caps them at DeskExtraPerDay.
	var unlocked []string
	if raw := r.URL.Query().Get("unlocked"); raw != "" && !radar {
		if unlocked, err = parseSymbols(raw, 2*maxSearch); err != nil {
			writeError(w, http.StatusBadRequest, "bad_unlocked", err.Error())
			return
		}
	}
	u, err := h.universe(r.Context(), as)
	if err != nil {
		h.respond(w, r, nil, err)
		return
	}
	rows := h.liveRows(u, ent)
	var page analysis.DeskPage
	if radar {
		page = analysis.Radar(rows, q, ent)
	} else {
		page = analysis.Desk(rows, q, ent, unlocked)
	}
	h.respond(w, r, domain.Envelope[analysis.DeskPage]{Data: page, Meta: shapeMeta(u.meta, ent)}, nil)
}

func (h *Handler) screener(w http.ResponseWriter, r *http.Request, as store.AnalysisStore, ent entitlement.Entitlements) {
	crit, err := analysis.ParseCriteria(r.URL.Query().Get("c"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "bad_criteria", err.Error())
		return
	}
	u, err := h.universe(r.Context(), as)
	if err != nil {
		h.respond(w, r, nil, err)
		return
	}
	res := analysis.Screen(h.liveRows(u, ent), crit, ent)
	h.respond(w, r, domain.Envelope[analysis.ScreenResult]{Data: res, Meta: shapeMeta(u.meta, ent)}, nil)
}

// screenerBacktest replays the criteria weekly over the stored history. The
// heavy history load is shared by every criteria set; results are cached by
// criteria and by whether the tier applies the foreign-flow criterion.
func (h *Handler) screenerBacktest(w http.ResponseWriter, r *http.Request) {
	hs, ok := h.store.(store.ScreenerHistoryStore)
	if !ok {
		notImplemented(w, r)
		return
	}
	crit, err := analysis.ParseCriteria(r.URL.Query().Get("c"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "bad_criteria", err.Error())
		return
	}
	ent := entitlementFrom(r.Context())
	snap, err := h.analysis.history.GetOrLoad(r.Context(), cacheVersion+":screener-history", backtestTTL, func(ctx context.Context) (historySnap, error) {
		hist, meta, err := hs.ScreenerHistory(ctx)
		return historySnap{hist: hist, meta: meta}, err
	})
	if err != nil {
		h.respond(w, r, nil, err)
		return
	}
	parts := make([]string, 0, len(crit)+2)
	parts = append(parts, strconv.FormatInt(snap.meta.AsOf.Unix(), 10)) // a reloaded history must not reuse results
	for _, c := range crit {
		parts = append(parts, c.Key+":"+strconv.FormatFloat(c.Value, 'g', -1, 64))
	}
	if ent.SectorForeignFlows {
		parts = append(parts, "f")
	}
	res, err := h.analysis.backtests.GetOrLoad(r.Context(), cacheVersion+":backtest:"+strings.Join(parts, ","), backtestTTL,
		func(context.Context) (analysis.BacktestResult, error) {
			return analysis.Backtest(snap.hist, crit, ent), nil
		})
	if err != nil {
		h.respond(w, r, nil, err)
		return
	}
	meta := snap.meta
	if len(snap.hist.Weeks) == 0 {
		meta.Missing = []string{"screener_backtest"}
	}
	h.respond(w, r, domain.Envelope[analysis.BacktestResult]{Data: res, Meta: shapeMeta(meta, ent)}, nil)
}

func (h *Handler) search(w http.ResponseWriter, r *http.Request, as store.AnalysisStore, ent entitlement.Entitlements) {
	q := r.URL.Query().Get("q")
	limit := 8
	if s := r.URL.Query().Get("limit"); s != "" {
		n, err := strconv.Atoi(s)
		if err != nil || n < 1 || n > maxSearch {
			writeError(w, http.StatusBadRequest, "bad_limit", fmt.Sprintf("limit must be 1..%d", maxSearch))
			return
		}
		limit = n
	}
	if len([]rune(q)) > 60 {
		writeError(w, http.StatusBadRequest, "bad_query", "q too long")
		return
	}
	list, err := h.symbolList(r.Context(), as)
	if err != nil {
		h.respond(w, r, nil, err)
		return
	}
	hits := analysis.Search(list, q, limit)
	meta := shapeMeta(domain.Meta{Freshness: domain.FreshClosed, AsOf: h.now().UTC(), Source: "db"}, ent)
	h.respond(w, r, domain.Envelope[map[string][]analysis.Symbol]{Data: map[string][]analysis.Symbol{"items": hits}, Meta: meta}, nil)
}

type quotesPage struct {
	Items   []analysis.Quote `json:"items"`
	Unknown []string         `json:"unknown"` // not a listed symbol
	NoData  []string         `json:"noData"`  // listed, but no bar or snapshot yet
}

func (h *Handler) quotes(w http.ResponseWriter, r *http.Request, as store.AnalysisStore, ent entitlement.Entitlements) {
	syms, err := parseSymbols(r.URL.Query().Get("symbols"), maxQuotes)
	if err != nil {
		writeError(w, http.StatusBadRequest, "bad_symbols", err.Error())
		return
	}
	in, err := as.Quotes(r.Context(), syms)
	if err != nil {
		h.respond(w, r, nil, err)
		return
	}
	now := h.now()
	page := quotesPage{Items: []analysis.Quote{}, Unknown: []string{}, NoData: []string{}}
	known := map[string]bool{}
	meta := domain.Meta{Freshness: domain.FreshClosed, Source: "db"}
	for _, qi := range in {
		known[qi.Symbol] = true
		if qi.Close <= 0 && qi.RT == nil {
			page.NoData = append(page.NoData, qi.Symbol)
			continue
		}
		q := analysis.PickQuote(qi, ent, now)
		if q.Price <= 0 { // no bar, and a realtime tick the tier may not see yet
			page.NoData = append(page.NoData, qi.Symbol)
			continue
		}
		page.Items = append(page.Items, q)
		if q.TS.After(meta.AsOf) {
			meta.AsOf = q.TS
		}
		if q.Source == "rt" {
			meta.Freshness = domain.FreshRealtime // downgraded for tiers without realtime by shapeMeta
		}
	}
	for _, s := range syms {
		if !known[s] {
			page.Unknown = append(page.Unknown, s)
		}
	}
	h.respond(w, r, domain.Envelope[quotesPage]{Data: page, Meta: shapeMeta(meta, ent)}, nil)
}

type compareItem struct {
	Row analysis.Row `json:"row"`
	Fin analysis.Fin `json:"fin"`
}

type comparePage struct {
	Items   []compareItem                    `json:"items"`
	Limit   int                              `json:"limit"`
	Unknown []string                         `json:"unknown"`
	Medians map[string]analysis.SectorMedian `json:"medians"`
}

func (h *Handler) compare(w http.ResponseWriter, r *http.Request, as store.AnalysisStore, ent entitlement.Entitlements) {
	syms, err := parseSymbols(r.URL.Query().Get("symbols"), 10)
	if err != nil {
		writeError(w, http.StatusBadRequest, "bad_symbols", err.Error())
		return
	}
	if ent.CompareMax <= 0 {
		up := string(entitlement.UpgradeFor(func(e entitlement.Entitlements) bool { return e.CompareMax > 0 }))
		h.respond(w, r, domain.Envelope[domain.Locked]{
			Data: domain.Locked{Locked: true, Upgrade: up},
			Meta: shapeMeta(domain.Meta{Freshness: domain.FreshClosed, AsOf: h.now().UTC(), Source: "db"}, ent),
		}, nil)
		return
	}
	u, err := h.universe(r.Context(), as)
	if err != nil {
		h.respond(w, r, nil, err)
		return
	}
	rows := h.liveRows(u, ent)
	bySym := make(map[string]analysis.Row, len(rows))
	for _, row := range rows {
		bySym[row.Symbol] = row
	}
	page := comparePage{Items: []compareItem{}, Limit: ent.CompareMax, Unknown: []string{}}
	var picked []string
	for _, s := range syms {
		switch _, ok := bySym[s]; {
		case !ok:
			page.Unknown = append(page.Unknown, s)
		case len(picked) < ent.CompareMax:
			picked = append(picked, s)
		}
	}
	fins := map[string]analysis.FinInput{}
	if len(picked) > 0 {
		if fins, err = as.Fundamentals(r.Context(), picked); err != nil {
			h.respond(w, r, nil, err)
			return
		}
	}
	var sectors []string
	for _, s := range picked {
		page.Items = append(page.Items, compareItem{Row: bySym[s], Fin: analysis.BuildFundamentals(fins[s])})
		sectors = append(sectors, bySym[s].SectorID)
	}
	page.Medians = analysis.SectorMedians(rows, sectors)
	h.respond(w, r, domain.Envelope[comparePage]{Data: page, Meta: shapeMeta(u.meta, ent)}, nil)
}

// --- stock page blocks ------------------------------------------------------

type blockFunc func(ctx context.Context, sym string, as store.AnalysisStore, ent entitlement.Entitlements) (any, domain.Meta, error)

func (h *Handler) stockBlock(fn blockFunc) analysisHandler {
	return func(w http.ResponseWriter, r *http.Request, as store.AnalysisStore, ent entitlement.Entitlements) {
		sym := strings.ToUpper(r.PathValue("symbol"))
		if !symbolRe.MatchString(sym) {
			writeError(w, http.StatusBadRequest, "bad_symbol", "symbol must match ^[A-Z0-9]{3,10}$")
			return
		}
		data, meta, err := fn(r.Context(), sym, as, ent)
		if err != nil {
			h.respond(w, r, nil, err)
			return
		}
		if meta.AsOf.IsZero() {
			meta.AsOf = h.now().UTC()
		}
		meta.Source = "db"
		h.respond(w, r, domain.Envelope[any]{Data: data, Meta: shapeMeta(meta, ent)}, nil)
	}
}

type ratioCard struct {
	K    string `json:"k"`
	V    string `json:"v"`
	Note string `json:"note"`
	Tone int    `json:"tone,omitempty"`
}

type financialsBlock struct {
	Quarters []string    `json:"quarters"`
	Revenue  []*float64  `json:"revenue"`
	Profit   []*float64  `json:"profit"`
	Ratios   []ratioCard `json:"ratios"`
}

// tyRound reads an item in đồng as tỷ đồng, one decimal; nil when not reported.
func tyRound(items map[string]float64, key string) *float64 {
	v, ok := items[key]
	if !ok {
		return nil
	}
	x := math.Round(v/1e8) / 10
	return &x
}

func (h *Handler) financials(ctx context.Context, sym string, as store.AnalysisStore, ent entitlement.Entitlements) (any, domain.Meta, error) {
	all, err := as.Fundamentals(ctx, []string{sym})
	if err != nil {
		return nil, domain.Meta{}, err
	}
	in, ok := all[sym]
	if !ok {
		return nil, domain.Meta{}, store.ErrNotFound
	}
	qs := in.Quarters
	if n := ent.FinancialsQuarters; n >= 0 && len(qs) > n {
		qs = qs[len(qs)-n:]
	}
	b := financialsBlock{Quarters: []string{}, Revenue: []*float64{}, Profit: []*float64{}, Ratios: []ratioCard{}}
	for _, q := range qs {
		b.Quarters = append(b.Quarters, analysis.QuarterLabel(q.Period))
		b.Revenue = append(b.Revenue, tyRound(q.Items, "IS.revenue"))
		b.Profit = append(b.Profit, tyRound(q.Items, "IS.net_profit"))
	}
	if rt := in.Ratios; rt != nil {
		note := analysis.QuarterLabel(rt.Period)
		add := func(k string, v *float64, f func(float64) string, tone bool) {
			if v == nil {
				return
			}
			c := ratioCard{K: k, V: f(*v), Note: note}
			if tone && *v > 0 {
				c.Tone = 1
			}
			b.Ratios = append(b.Ratios, c)
		}
		add("P/E", rt.PE, func(v float64) string { return strconv.FormatFloat(v, 'f', 1, 64) }, false)
		add("P/B", rt.PB, func(v float64) string { return strconv.FormatFloat(v, 'f', 2, 64) }, false)
		add("ROE", rt.ROE, func(v float64) string { return strconv.FormatFloat(v, 'f', 1, 64) + "%" }, false)
		add("Tăng trưởng EPS", rt.EPSYoY, func(v float64) string { return fmt.Sprintf("%+.1f%%", v) }, true)
	}
	meta := domain.Meta{Freshness: domain.FreshClosed, Missing: []string{}}
	if len(b.Quarters) == 0 && len(b.Ratios) == 0 {
		meta.Missing = []string{"financials"}
	}
	return b, meta, nil
}

func (h *Handler) flows(ctx context.Context, sym string, as store.AnalysisStore, _ entitlement.Entitlements) (any, domain.Meta, error) {
	days, err := as.Flows(ctx, sym, 20)
	meta := domain.Meta{Freshness: domain.FreshClosed}
	if err == nil && len(days) == 0 {
		meta.Missing = []string{"flows"}
	}
	return map[string][]domain.FlowDay{"items": days}, meta, err
}

func (h *Handler) company(ctx context.Context, sym string, as store.AnalysisStore, _ entitlement.Entitlements) (any, domain.Meta, error) {
	c, err := as.Company(ctx, sym, h.now())
	return c, domain.Meta{Freshness: domain.FreshClosed}, err
}

func (h *Handler) news(ctx context.Context, sym string, as store.AnalysisStore, ent entitlement.Entitlements) (any, domain.Meta, error) {
	items, err := as.StockNews(ctx, sym, h.now().Add(-ent.NewsDelay), 6)
	if items == nil {
		items = []domain.StockNews{}
	}
	return map[string][]domain.StockNews{"items": items}, domain.Meta{Freshness: domain.FreshClosed}, err
}

func (h *Handler) peers(ctx context.Context, sym string, as store.AnalysisStore, ent entitlement.Entitlements) (any, domain.Meta, error) {
	list, err := h.symbolList(ctx, as)
	if err != nil {
		return nil, domain.Meta{}, err
	}
	if !slicesContainsSymbol(list, sym) {
		return nil, domain.Meta{}, store.ErrNotFound
	}
	u, err := h.universe(ctx, as)
	if err != nil {
		return nil, domain.Meta{}, err
	}
	rows := h.liveRows(u, ent)
	sector := ""
	for _, r := range rows {
		if r.Symbol == sym {
			sector = r.SectorID
		}
	}
	peers := []analysis.Row{}
	for _, r := range rows {
		if sector != "" && r.SectorID == sector && r.Symbol != sym {
			peers = append(peers, r)
		}
	}
	sort.SliceStable(peers, func(i, j int) bool { return peers[i].Convergence > peers[j].Convergence })
	// Tiers without the whole desk see VN30 peers only (the rest is counted), the
	// same rule as the desk and the screener.
	out := peersBlock{Items: []analysis.Row{}}
	for _, r := range peers {
		switch {
		case !ent.DeskAllSymbols && !r.VN30:
			out.LockedRest++
		case len(out.Items) < 6:
			out.Items = append(out.Items, r)
		}
	}
	return out, u.meta, nil
}

type peersBlock struct {
	Items      []analysis.Row `json:"items"`
	LockedRest int            `json:"lockedRest"`
}

func slicesContainsSymbol(list []analysis.Symbol, sym string) bool {
	for _, s := range list {
		if s.Symbol == sym {
			return true
		}
	}
	return false
}

// teaser drops every analysis block from a stock view: the Free viewer's
// non-VN30 views for today are spent (web decides; ?access=teaser).
// Like a desk teaser row, it keeps the quote header and drops every score.
func teaser(v domain.StockView) domain.StockView {
	v.Lead = domain.Lead{Points: []string{}}
	v.Guidance = ""
	v.Details = []domain.Detail{}
	v.Analysts = []domain.AnalystView{}
	v.Scores, v.RS, v.MissingScores = []int{}, []float64{}, nil
	v.Convergence, v.EarlyScore = 0, 0
	v.Verdict, v.Stage = "", ""
	v.Pivot, v.PivotPrice, v.RelativeVolume = nil, nil, nil
	v.Plan = v.Plan.Lock(string(entitlement.UpgradeFor(func(x entitlement.Entitlements) bool { return x.TradePlanVisible })))
	v.QuotaLocked = true
	return v
}
