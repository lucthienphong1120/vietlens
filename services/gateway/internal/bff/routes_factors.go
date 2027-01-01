package bff

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"strconv"
	"time"

	"github.com/horsemoon/gateway/internal/cache"
	"github.com/horsemoon/gateway/internal/domain"
	"github.com/horsemoon/gateway/internal/entitlement"
	"github.com/horsemoon/gateway/internal/store"
)

// routesFactors serves the factor pipeline's stored results: library, IC series, ensemble,
// frozen backtests with NAV, the paper book (all gated on Entitlements.Backtest != "none":
// Free gets 200 {locked, upgrade:"pro"} and the store is never called) and the public
// performance summary (open to every tier, whitelist fields only).
func (h *Handler) routesFactors(api *http.ServeMux) {
	api.HandleFunc("GET /internal/v1/factors", h.factorsList)
	api.HandleFunc("GET /internal/v1/factors/ensemble", h.factorsEnsemble)
	api.HandleFunc("GET /internal/v1/factors/{name}/ic", h.factorsIC)
	api.HandleFunc("GET /internal/v1/backtests", h.backtestsList)
	api.HandleFunc("GET /internal/v1/backtests/{id}/nav", h.backtestNav)
	api.HandleFunc("GET /internal/v1/paper/book", h.paperBook)
	api.HandleFunc("GET /internal/v1/performance/public", h.performancePublic)
}

const (
	factorsTTL = 60 * time.Second
	publicTTL  = 5 * time.Minute
)

var factorNameRe = regexp.MustCompile(`^[A-Za-z0-9_]{1,64}$`)

// factorSnap is a loaded read before tier shaping; the data is the same for every open tier.
type factorSnap struct {
	data any
	meta domain.Meta
}

func newFactorCache() *cache.Cache[factorSnap] { return cache.New[factorSnap]() }

// gateFactors answers Free with a Locked body and reports false; it runs before any param check.
func (h *Handler) gateFactors(w http.ResponseWriter, r *http.Request) bool {
	ent := entitlementFrom(r.Context())
	if ent.Backtest != "none" {
		return true
	}
	up := string(entitlement.UpgradeFor(func(e entitlement.Entitlements) bool { return e.Backtest != "none" }))
	h.respond(w, r, domain.Envelope[any]{
		Data: domain.Locked{Locked: true, Upgrade: up},
		Meta: shapeMeta(domain.Meta{Freshness: domain.FreshClosed, AsOf: h.now()}, ent),
	}, nil)
	return false
}

// serveFactors loads through the cache (key has no tier; ttl 0 skips it) and writes the envelope.
// The IC series is not cached: it is one indexed query, and a store failure must show as 503.
func (h *Handler) serveFactors(w http.ResponseWriter, r *http.Request, key string, ttl time.Duration, load func(context.Context) (any, domain.Meta, error)) {
	loadSnap := func(ctx context.Context) (factorSnap, error) {
		d, m, err := load(ctx)
		return factorSnap{d, m}, err
	}
	var snap factorSnap
	var err error
	if ttl > 0 {
		snap, err = h.factors.GetOrLoad(r.Context(), cacheVersion+":factors:"+key, ttl, loadSnap)
	} else { // ttl 0: uncached
		snap, err = loadSnap(r.Context())
	}
	if err != nil {
		h.respond(w, r, nil, err)
		return
	}
	if snap.meta.AsOf.IsZero() && len(snap.meta.Missing) == 0 { // a flagged-missing read keeps its zero asOf
		snap.meta.AsOf = h.now()
	}
	h.respond(w, r, domain.Envelope[any]{Data: snap.data, Meta: shapeMeta(snap.meta, entitlementFrom(r.Context()))}, nil)
}

func (h *Handler) factorsList(w http.ResponseWriter, r *http.Request) {
	fs, ok := h.store.(store.FactorStore)
	if !ok {
		notImplemented(w, r)
		return
	}
	if h.gateFactors(w, r) {
		h.serveFactors(w, r, "list", factorsTTL, func(ctx context.Context) (any, domain.Meta, error) {
			v, m, err := fs.FactorLibrary(ctx)
			if v == nil {
				v = []domain.Factor{}
			}
			return v, m, err
		})
	}
}

func (h *Handler) factorsEnsemble(w http.ResponseWriter, r *http.Request) {
	fs, ok := h.store.(store.FactorStore)
	if !ok {
		notImplemented(w, r)
		return
	}
	if h.gateFactors(w, r) {
		h.serveFactors(w, r, "ensemble", factorsTTL, func(ctx context.Context) (any, domain.Meta, error) {
			return fs.Ensemble(ctx)
		})
	}
}

func (h *Handler) factorsIC(w http.ResponseWriter, r *http.Request) {
	fs, ok := h.store.(store.FactorStore)
	if !ok {
		notImplemented(w, r)
		return
	}
	if !h.gateFactors(w, r) {
		return
	}
	name := r.PathValue("name")
	if !factorNameRe.MatchString(name) {
		writeError(w, http.StatusBadRequest, "bad_name", "name must match ^[A-Za-z0-9_]{1,64}$")
		return
	}
	horizon := 5
	if q := r.URL.Query(); q.Has("horizon") {
		var err error
		if horizon, err = strconv.Atoi(q.Get("horizon")); err != nil || (horizon != 5 && horizon != 10 && horizon != 20) {
			writeError(w, http.StatusBadRequest, "bad_horizon", "horizon must be 5, 10 or 20")
			return
		}
	}
	h.serveFactors(w, r, "ic", 0, func(ctx context.Context) (any, domain.Meta, error) {
		return fs.FactorIC(ctx, name, horizon)
	})
}

func (h *Handler) backtestsList(w http.ResponseWriter, r *http.Request) {
	bs, ok := h.store.(store.BacktestStore)
	if !ok {
		notImplemented(w, r)
		return
	}
	if h.gateFactors(w, r) {
		h.serveFactors(w, r, "backtests", factorsTTL, func(ctx context.Context) (any, domain.Meta, error) {
			v, m, err := bs.Backtests(ctx)
			if v == nil {
				v = []domain.Backtest{}
			}
			return v, m, err
		})
	}
}

func (h *Handler) backtestNav(w http.ResponseWriter, r *http.Request) {
	bs, ok := h.store.(store.BacktestStore)
	if !ok {
		notImplemented(w, r)
		return
	}
	if !h.gateFactors(w, r) {
		return
	}
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeError(w, http.StatusBadRequest, "bad_id", "id must be a positive integer")
		return
	}
	h.serveFactors(w, r, "nav:"+strconv.FormatInt(id, 10), factorsTTL, func(ctx context.Context) (any, domain.Meta, error) {
		return bs.BacktestNAV(ctx, id)
	})
}

func (h *Handler) paperBook(w http.ResponseWriter, r *http.Request) {
	bs, ok := h.store.(store.BacktestStore)
	if !ok {
		notImplemented(w, r)
		return
	}
	if h.gateFactors(w, r) {
		h.serveFactors(w, r, "paper", factorsTTL, func(ctx context.Context) (any, domain.Meta, error) {
			v, m, err := bs.PaperBooks(ctx)
			if v == nil {
				v = []domain.PaperBook{}
			}
			return v, m, err
		})
	}
}

// Public wire types: a field whitelist, so nothing else stored can reach the public page.
type headlineMetrics struct {
	TotalReturn      *float64 `json:"totalReturn"`
	AnnualReturn     *float64 `json:"annualReturn"`
	Sharpe           *float64 `json:"sharpe"`
	MaxDrawdown      *float64 `json:"maxDrawdown"`
	InformationRatio *float64 `json:"informationRatio,omitempty"`
}

type publicBacktest struct {
	Kind        string          `json:"kind"`
	UseRegime   bool            `json:"useRegime"`
	WindowStart string          `json:"windowStart"`
	WindowEnd   string          `json:"windowEnd"`
	Portfolio   headlineMetrics `json:"portfolio"`
	EqualWeight headlineMetrics `json:"equalWeight"`
	Vnindex     headlineMetrics `json:"vnindex"`
}

type publicPaper struct {
	UseRegime bool       `json:"useRegime"`
	D         []string   `json:"d"`
	Nav       []float64  `json:"nav"`
	EwNav     []*float64 `json:"ewNav"`
	BenchNav  []*float64 `json:"benchNav"`
}

type publicPerformance struct {
	Backtests []publicBacktest `json:"backtests"`
	Paper     []publicPaper    `json:"paper"`
	// Verdicts is null before the first computation and when it cannot be read.
	Verdicts *domain.VerdictPerformance `json:"verdicts"`
}

// publicVerdicts reads the verdicts' track record. It never fails the page: on an error the block is
// null and named in Missing. While the old sessions are still being scored no numbers leave the server.
func (h *Handler) publicVerdicts(ctx context.Context) (*domain.VerdictPerformance, []string) {
	vs, ok := h.store.(store.VerdictPerfStore)
	if !ok {
		return nil, nil
	}
	v, err := vs.VerdictPerformance(ctx)
	if errors.Is(err, store.ErrNotFound) {
		return nil, nil
	}
	if err != nil {
		h.log.Warn("verdict performance unavailable", "err", err)
		return nil, []string{"verdict_performance"}
	}
	if v.History == "filling" {
		v.Rows = []domain.VerdictOutcome{}
	}
	return &v, nil
}

// storedMetrics reads the snake_case keys of portfolio_backtests.metrics; every other key is dropped.
type storedMetrics struct {
	Portfolio   stored `json:"portfolio"`
	EqualWeight stored `json:"equal_weight"`
	Vnindex     stored `json:"vnindex"`
}

type stored struct {
	TotalReturn      *float64 `json:"total_return"`
	AnnualReturn     *float64 `json:"annual_return"`
	Sharpe           *float64 `json:"sharpe"`
	MaxDrawdown      *float64 `json:"max_drawdown"`
	InformationRatio *float64 `json:"information_ratio"`
}

func (s stored) headline() headlineMetrics {
	return headlineMetrics{s.TotalReturn, s.AnnualReturn, s.Sharpe, s.MaxDrawdown, s.InformationRatio}
}

func (h *Handler) performancePublic(w http.ResponseWriter, r *http.Request) {
	bs, ok := h.store.(store.BacktestStore)
	if !ok {
		notImplemented(w, r)
		return
	}
	h.serveFactors(w, r, "public", publicTTL, func(ctx context.Context) (any, domain.Meta, error) {
		bts, m1, err := bs.Backtests(ctx)
		if err != nil {
			return nil, domain.Meta{}, err
		}
		pbs, m2, err := bs.PaperBooks(ctx)
		if err != nil {
			return nil, domain.Meta{}, err
		}
		out := publicPerformance{Backtests: []publicBacktest{}, Paper: []publicPaper{}}
		for _, b := range bts {
			var m storedMetrics
			if err := json.Unmarshal(b.Metrics, &m); err != nil {
				return nil, domain.Meta{}, err
			}
			pf := m.Portfolio.headline()
			ew, vn := m.EqualWeight.headline(), m.Vnindex.headline()
			ew.InformationRatio, vn.InformationRatio = nil, nil
			out.Backtests = append(out.Backtests, publicBacktest{b.Kind, b.UseRegime, b.WindowStart, b.WindowEnd, pf, ew, vn})
		}
		for _, p := range pbs {
			out.Paper = append(out.Paper, publicPaper{p.UseRegime, p.D, p.Nav, p.EwNav, p.BenchNav})
		}
		meta := m1
		if m2.AsOf.After(meta.AsOf) {
			meta.AsOf = m2.AsOf
		}
		meta.Missing = append(append([]string{}, m1.Missing...), m2.Missing...)
		verdicts, missing := h.publicVerdicts(ctx)
		out.Verdicts, meta.Missing = verdicts, append(meta.Missing, missing...)
		return out, meta, nil
	})
}
