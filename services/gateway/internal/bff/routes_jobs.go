package bff

import (
	"errors"
	"io"
	"net/http"

	"github.com/horsemoon/gateway/internal/auth"
	"github.com/horsemoon/gateway/internal/domain"
	"github.com/horsemoon/gateway/internal/entitlement"
	"github.com/horsemoon/gateway/internal/store"
)

// routesJobs serves the custom backtest job (Max/Team, Entitlements.Backtest == "custom"):
// POST enqueues one job for the verified user, GET latest reads that user's newest job.
// Job responses are never cached and never shared between users.
func (h *Handler) routesJobs(api *http.ServeMux) {
	api.HandleFunc("POST /internal/v1/jobs/backtest", h.postBacktestJob)
	api.HandleFunc("GET /internal/v1/jobs/backtest/latest", h.latestBacktestJob)
}

const maxJobBody = 4 << 10

func (h *Handler) jobMeta(ent entitlement.Entitlements) domain.Meta {
	return shapeMeta(domain.Meta{Freshness: domain.FreshClosed, AsOf: h.now(), Source: "db"}, ent)
}

func (h *Handler) postBacktestJob(w http.ResponseWriter, r *http.Request) {
	js, ok := h.store.(store.JobStore)
	if !ok {
		notImplemented(w, r)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	p, _ := auth.FromContext(r.Context())
	if p.User == "" {
		writeError(w, http.StatusUnauthorized, "unauthorized", "đăng nhập để chạy backtest")
		return
	}
	ent := entitlementFrom(r.Context())
	if ent.Backtest != "custom" {
		writeError(w, http.StatusForbidden, "upgrade_required", "backtest tùy chỉnh cần gói Max")
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxJobBody))
	if err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			writeError(w, http.StatusRequestEntityTooLarge, "body_too_large", "body must be at most 4 KiB")
		} else {
			writeError(w, http.StatusBadRequest, "bad_params", "cannot read the body")
		}
		return
	}
	if err := validateBacktestParams(body); err != nil {
		writeError(w, http.StatusBadRequest, "bad_params", err.Error())
		return
	}
	job, err := js.EnqueueJob(r.Context(), p.User, body)
	switch {
	case errors.Is(err, store.ErrJobActive):
		writeError(w, http.StatusConflict, "job_active", "đang có một backtest chạy hoặc chờ chạy")
	case errors.Is(err, store.ErrJobQuota):
		writeError(w, http.StatusTooManyRequests, "job_quota", "đã đạt giới hạn backtest trong ngày")
	case errors.Is(err, store.ErrUnknownOwner):
		writeError(w, http.StatusUnauthorized, "unauthorized", "unknown user")
	case err != nil:
		h.respond(w, r, nil, err)
	default:
		writeJSON(w, http.StatusAccepted, domain.Envelope[domain.Job]{Data: job, Meta: h.jobMeta(ent)})
	}
}

func (h *Handler) latestBacktestJob(w http.ResponseWriter, r *http.Request) {
	js, ok := h.store.(store.JobStore)
	if !ok {
		notImplemented(w, r)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	ent := entitlementFrom(r.Context())
	if ent.Backtest != "custom" {
		up := string(entitlement.UpgradeFor(func(e entitlement.Entitlements) bool { return e.Backtest == "custom" }))
		writeJSON(w, http.StatusOK, domain.Envelope[any]{Data: domain.Locked{Locked: true, Upgrade: up}, Meta: h.jobMeta(ent)})
		return
	}
	p, _ := auth.FromContext(r.Context())
	if p.User == "" {
		writeError(w, http.StatusUnauthorized, "unauthorized", "đăng nhập để xem backtest")
		return
	}
	job, err := js.LatestJob(r.Context(), p.User)
	if err != nil {
		h.respond(w, r, nil, err)
		return
	}
	var data any // a nil *Job would still marshal to null; keep it explicit
	if job != nil {
		data = job
	}
	writeJSON(w, http.StatusOK, domain.Envelope[any]{Data: data, Meta: h.jobMeta(ent)})
}
