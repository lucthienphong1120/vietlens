// Package bff serves the internal /internal/v1/* routes that apps/web server
// functions call (packages/contracts/bff.openapi.yaml). One screen ≈ one
// endpoint; responses are already shaped for the caller's tier and cached per
// {tier}, not per user (docs/03-data-gateway.md §3.3, §5).
package bff

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/horsemoon/gateway/internal/auth"
	"github.com/horsemoon/gateway/internal/cache"
	"github.com/horsemoon/gateway/internal/domain"
	"github.com/horsemoon/gateway/internal/entitlement"
	"github.com/horsemoon/gateway/internal/store"
)

// cacheVersion prefixes every key; bump it when a response shape changes.
const cacheVersion = "v2"

var symbolRe = regexp.MustCompile(`^[A-Z0-9]{3,10}$`)

type Handler struct {
	store store.Store
	log   *slog.Logger
	ttl   time.Duration
	now   func() time.Time

	marketCache *cache.Cache[domain.Envelope[any]] // routes_market.go (workstream D)
	stocks      *cache.Cache[domain.Envelope[domain.StockView]]
	bars        *cache.Cache[domain.Envelope[any]] // data is BarsColumnar or Locked
	analysis    analysisCaches                     // routes_analysis.go (workstream E)
	screeners   *cache.Cache[screenerSnap]         // routes_screeners.go (docs/14)
	factors     *cache.Cache[factorSnap]           // routes_factors.go
	infra       InfraFunc                          // routes_infra.go (nil = disabled)

	wsHub, board http.Handler // workstream C, set by WithRealtime (routes_realtime.go)
}

func New(s store.Store, log *slog.Logger) *Handler {
	return &Handler{
		store:       s,
		log:         log,
		now:         time.Now,
		ttl:         2 * time.Second, // in-session quote TTL; session-aware TTL is TODO
		marketCache: cache.New[domain.Envelope[any]](),
		stocks:      cache.New[domain.Envelope[domain.StockView]](),
		bars:        cache.New[domain.Envelope[any]](),
		analysis:    newAnalysisCaches(),
		screeners:   newScreenerCache(),
		factors:     newFactorCache(),
	}
}

// Routes mounts the internal API. authn wraps everything under /internal/.
func (h *Handler) Routes(authn func(http.Handler) http.Handler) http.Handler {
	api := http.NewServeMux()
	api.HandleFunc("GET /internal/v1/stock/{symbol}", h.stock)
	api.HandleFunc("GET /internal/v1/stock/{symbol}/bars", h.barsHandler)
	// One file per workstream (docs/13-mvp-plan.md §4); each owns its routes.
	h.routesMarket(api)    // routes_market.go: overview, sectors, regime, macro, news, universe
	h.routesAnalysis(api)  // routes_analysis.go: desk, radar, screener, stock extras, compare, search, quotes
	h.routesScreeners(api) // routes_screeners.go: screeners/performance, accumulation, bounce
	h.routesFactors(api)   // routes_factors.go: factors, backtests, paper book, performance/public
	h.routesJobs(api)      // routes_jobs.go: custom backtest job (POST + latest)
	h.routesInfra(api)     // routes_infra.go: admin infra status

	root := http.NewServeMux()
	h.routesRealtime(root, authn) // routes_realtime.go: /ws hub, quote board
	root.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})
	root.Handle("/internal/", authn(api))
	return root
}

// StartJanitors drops expired entries in the background; a cache also evicts at
// its max entry count, so neither TTL nor unique criteria can grow it forever.
func (h *Handler) StartJanitors(ctx context.Context) {
	interval := 5 * time.Minute
	for _, run := range []func(context.Context, time.Duration){
		h.marketCache.RunJanitor,
		h.stocks.RunJanitor,
		h.bars.RunJanitor,
		h.analysis.universe.RunJanitor,
		h.analysis.symbols.RunJanitor,
		h.analysis.history.RunJanitor,
		h.analysis.backtests.RunJanitor,
		h.screeners.RunJanitor,
		h.factors.RunJanitor,
	} {
		go run(ctx, interval)
	}
}

func (h *Handler) stock(w http.ResponseWriter, r *http.Request) {
	sym := strings.ToUpper(r.PathValue("symbol"))
	if !symbolRe.MatchString(sym) {
		writeError(w, http.StatusBadRequest, "bad_symbol", "symbol must match ^[A-Z0-9]{3,10}$")
		return
	}
	// access=teaser (routes_analysis.go): web found the Free viewer's daily
	// non-VN30 views spent; tiers with the whole desk ignore it.
	access := r.URL.Query().Get("access")
	if access != "" && access != "teaser" {
		writeError(w, http.StatusBadRequest, "bad_access", "access must be teaser")
		return
	}
	ent := entitlementFrom(r.Context())
	key := cacheVersion + ":stock:" + sym + ":" + string(ent.Tier)
	env, err := h.stocks.GetOrLoad(r.Context(), key, h.ttl, func(ctx context.Context) (domain.Envelope[domain.StockView], error) {
		v, meta, err := h.store.Stock(ctx, sym)
		return domain.Envelope[domain.StockView]{Data: entitlement.Shape(v, ent), Meta: shapeMeta(meta, ent)}, err
	})
	if err == nil && access == "teaser" && !ent.DeskAllSymbols && !env.Data.VN30 {
		env.Data = teaser(env.Data)
	}
	h.respond(w, r, env, err)
}

func (h *Handler) barsHandler(w http.ResponseWriter, r *http.Request) {
	sym := strings.ToUpper(r.PathValue("symbol"))
	if !symbolRe.MatchString(sym) {
		writeError(w, http.StatusBadRequest, "bad_symbol", "symbol must match ^[A-Z0-9]{3,10}$")
		return
	}
	tf := r.URL.Query().Get("tf")
	switch tf {
	case "":
		tf = "1D"
	case "1D", "1m", "1H":
	default:
		writeError(w, http.StatusBadRequest, "bad_tf", "tf must be 1D, 1H or 1m")
		return
	}
	var from time.Time
	if q := r.URL.Query().Get("from"); q != "" {
		var err error
		if from, err = time.Parse(time.DateOnly, q); err != nil {
			writeError(w, http.StatusBadRequest, "bad_from", "from must be YYYY-MM-DD")
			return
		}
	}

	ent := entitlementFrom(r.Context())
	if tf == "1m" && !ent.IntradayBars {
		up := string(entitlement.UpgradeFor(func(e entitlement.Entitlements) bool { return e.IntradayBars }))
		h.respond(w, r, domain.Envelope[any]{
			Data: domain.Locked{Locked: true, Upgrade: up},
			Meta: shapeMeta(domain.Meta{Freshness: domain.FreshClosed}, ent),
		}, nil)
		return
	}

	// Tier caps how far back a chart may reach; a later `from` is honoured.
	cutoff := h.now().UTC().AddDate(-ent.ChartHistoryYears, 0, 0).Truncate(24 * time.Hour)
	if tf == "1m" {
		cutoff = h.now().UTC().AddDate(0, 0, -IntradayDays) // routes_realtime.go
	} else if tf == "1H" {
		cutoff = h.now().UTC().AddDate(0, 0, -HourlyDays) // every tier
	}
	if from.After(cutoff) {
		cutoff = from
	}
	key := cacheVersion + ":bars:" + sym + ":" + tf + ":" + cutoff.Format(time.DateOnly) + ":" + string(ent.Tier)
	env, err := h.bars.GetOrLoad(r.Context(), key, h.ttl, func(ctx context.Context) (domain.Envelope[any], error) {
		v, meta, err := h.store.Bars(ctx, sym, tf, cutoff)
		return domain.Envelope[any]{Data: v, Meta: shapeMeta(meta, ent)}, err
	})
	h.respond(w, r, env, err)
}

func (h *Handler) respond(w http.ResponseWriter, r *http.Request, body any, err error) {
	switch {
	case err == nil:
		writeJSON(w, http.StatusOK, body)
	case errors.Is(err, store.ErrNotFound):
		writeError(w, http.StatusNotFound, "not_found", "no data for this resource")
	case errors.Is(err, context.Canceled):
		// client went away; nothing useful to send
	default:
		h.log.ErrorContext(r.Context(), "bff load failed", "path", r.URL.Path, "err", err)
		w.Header().Set("Retry-After", "5")
		writeError(w, http.StatusServiceUnavailable, "unavailable", "Nguồn dữ liệu đang bảo trì")
	}
}

func notImplemented(w http.ResponseWriter, _ *http.Request) {
	writeError(w, http.StatusNotImplemented, "not_implemented", "route reserved by bff.openapi.yaml; not implemented yet")
}

func entitlementFrom(ctx context.Context) entitlement.Entitlements {
	p, _ := auth.FromContext(ctx) // missing principal → zero tier → Free (fail closed)
	return entitlement.For(p.Tier)
}

func shapeMeta(m domain.Meta, ent entitlement.Entitlements) domain.Meta {
	m.Freshness = entitlement.Freshness(m.Freshness, ent)
	if m.Missing == nil {
		m.Missing = []string{}
	}
	return m
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, code, msg string) {
	writeJSON(w, status, map[string]any{"error": map[string]string{"code": code, "message": msg}})
}
