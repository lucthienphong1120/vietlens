package bff

import (
	"context"
	"net/http"
	"time"

	"github.com/horsemoon/gateway/internal/analysis"
	"github.com/horsemoon/gateway/internal/cache"
	"github.com/horsemoon/gateway/internal/domain"
	"github.com/horsemoon/gateway/internal/store"
)

// routesScreeners serves the Hiệu suất / Tích lũy / Hồi & Điều chỉnh screens
// (docs/14, plan "Gateway endpoints"): /internal/v1/screeners/{performance,accumulation,bounce}.
// One load of the latest screener rows is cached for every tier and endpoint; the live merge,
// the Free VN30 rule, ranking and shaping run per request on the cached rows (never mutated).
func (h *Handler) routesScreeners(api *http.ServeMux) {
	api.HandleFunc("GET /internal/v1/screeners/performance", h.withScreeners(analysis.ScrKindPerf,
		func(p analysis.ScrPool, q analysis.ScrQuery) any { return analysis.Perf(p, q) }))
	api.HandleFunc("GET /internal/v1/screeners/performance/rrg", h.perfRrg)
	api.HandleFunc("GET /internal/v1/screeners/accumulation", h.withScreeners(analysis.ScrKindAcc,
		func(p analysis.ScrPool, q analysis.ScrQuery) any { return analysis.Acc(p, q) }))
	api.HandleFunc("GET /internal/v1/screeners/bounce", h.withScreeners(analysis.ScrKindBounce,
		func(p analysis.ScrPool, q analysis.ScrQuery) any { return analysis.Bounce(p, q) }))
}

// screenersTTL matches the web poll of the live screens (plan Assumption 17).
const (
	screenersTTL = 5 * time.Second
	wavesTTL     = 5 * time.Minute // weekly waves are rebuilt nightly
)

type screenerSnap struct {
	rows  []analysis.ScrInput
	meta  domain.Meta
	waves map[string][]store.StockWave // only in the rrg-waves snapshot
}

func newScreenerCache() *cache.Cache[screenerSnap] { return cache.New[screenerSnap]() }

// loadScreeners parses the query and builds the entitled pool from the cached rows. On a bad
// query or a load error it has already answered and returns ok=false.
func (h *Handler) loadScreeners(w http.ResponseWriter, r *http.Request, ss store.ScreenerStore, kind analysis.ScrKind) (pool analysis.ScrPool, q analysis.ScrQuery, meta domain.Meta, ok bool) {
	q, err := analysis.ParseScrQuery(r.URL.Query(), kind)
	if err != nil {
		writeError(w, http.StatusBadRequest, "bad_query", err.Error())
		return
	}
	snap, err := h.screeners.GetOrLoad(r.Context(), cacheVersion+":screeners", screenersTTL, func(ctx context.Context) (screenerSnap, error) {
		rows, meta, err := ss.ScreenerRows(ctx)
		return screenerSnap{rows: rows, meta: meta}, err
	})
	if err != nil {
		h.respond(w, r, nil, err)
		return
	}
	pool = analysis.NewScrPool(snap.rows, q, entitlementFrom(r.Context()), h.now())
	return pool, q, snap.meta, true
}

func (h *Handler) withScreeners(kind analysis.ScrKind, shape func(analysis.ScrPool, analysis.ScrQuery) any) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ss, ok := h.store.(store.ScreenerStore)
		if !ok {
			notImplemented(w, r)
			return
		}
		pool, q, meta, ok := h.loadScreeners(w, r, ss, kind)
		if !ok {
			return
		}
		h.respond(w, r, domain.Envelope[any]{Data: shape(pool, q), Meta: shapeMeta(meta, entitlementFrom(r.Context()))}, nil)
	}
}

type rrgItem struct {
	Symbol string       `json:"symbol"`
	Phase  string       `json:"phase"`
	RS     float64      `json:"rs"`
	Mom    float64      `json:"mom"`
	Tail   [][2]float64 `json:"tail"` // newest first, [0] is the current point
}

// perfRrg plots the tickers on the Performance board (same filters, same Free rule, board order)
// by their weekly RRG position and tail. Tickers without waves are skipped.
func (h *Handler) perfRrg(w http.ResponseWriter, r *http.Request) {
	ss, ok := h.store.(store.ScreenerStore)
	ws, ok2 := h.store.(store.StockWaveStore)
	if !ok || !ok2 {
		notImplemented(w, r)
		return
	}
	pool, q, meta, ok := h.loadScreeners(w, r, ss, analysis.ScrKindPerf)
	if !ok {
		return
	}
	snap, err := h.screeners.GetOrLoad(r.Context(), cacheVersion+":rrg-waves", wavesTTL, func(ctx context.Context) (screenerSnap, error) {
		waves, err := ws.StockWaves(ctx)
		return screenerSnap{waves: waves}, err
	})
	if err != nil {
		h.respond(w, r, nil, err)
		return
	}
	var asOf *string // newest wave date over all tickers; null without waves
	for _, wv := range snap.waves {
		if d := wv[0].D.Format("2006-01-02"); asOf == nil || d > *asOf {
			asOf = &d
		}
	}
	items := []rrgItem{}
	for _, row := range analysis.Perf(pool, q).Items {
		wv := snap.waves[row.Symbol]
		if len(wv) == 0 {
			continue
		}
		it := rrgItem{Symbol: row.Symbol, Phase: wv[0].Phase, RS: wv[0].RS, Mom: wv[0].Mom, Tail: make([][2]float64, len(wv))}
		for i, p := range wv {
			it.Tail[i] = [2]float64{p.RS, p.Mom}
		}
		items = append(items, it)
	}
	h.respond(w, r, domain.Envelope[any]{Data: map[string]any{"items": items, "asOf": asOf}, Meta: shapeMeta(meta, entitlementFrom(r.Context()))}, nil)
}
