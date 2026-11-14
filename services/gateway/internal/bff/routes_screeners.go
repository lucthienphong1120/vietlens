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
	api.HandleFunc("GET /internal/v1/screeners/accumulation", h.withScreeners(analysis.ScrKindAcc,
		func(p analysis.ScrPool, q analysis.ScrQuery) any { return analysis.Acc(p, q) }))
	api.HandleFunc("GET /internal/v1/screeners/bounce", h.withScreeners(analysis.ScrKindBounce,
		func(p analysis.ScrPool, q analysis.ScrQuery) any { return analysis.Bounce(p, q) }))
}

// screenersTTL matches the web poll of the live screens (plan Assumption 17).
const screenersTTL = 5 * time.Second

type screenerSnap struct {
	rows []analysis.ScrInput
	meta domain.Meta
}

func newScreenerCache() *cache.Cache[screenerSnap] { return cache.New[screenerSnap]() }

func (h *Handler) withScreeners(kind analysis.ScrKind, shape func(analysis.ScrPool, analysis.ScrQuery) any) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ss, ok := h.store.(store.ScreenerStore)
		if !ok {
			notImplemented(w, r)
			return
		}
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
		ent := entitlementFrom(r.Context())
		pool := analysis.NewScrPool(snap.rows, q, ent, h.now())
		h.respond(w, r, domain.Envelope[any]{Data: shape(pool, q), Meta: shapeMeta(snap.meta, ent)}, nil)
	}
}
