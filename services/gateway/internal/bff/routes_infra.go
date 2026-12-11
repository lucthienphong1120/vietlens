package bff

import (
	"context"
	"net/http"

	"github.com/horsemoon/gateway/internal/auth"
	"github.com/horsemoon/gateway/internal/entitlement"
)

// InfraFunc reports the deployment's state (internal/infra.Collect, bound in cmd/api).
type InfraFunc func(ctx context.Context) any

// SetInfra enables GET /internal/v1/admin/infra; without it the route answers 503.
func (h *Handler) SetInfra(f InfraFunc) { h.infra = f }

// routesInfra serves the admin infra status page. The Gateway cannot tell admins apart:
// it trusts the web server, which only calls this route after its own isAdmin check
// (apps/web/src/server/infra.server.ts). Every caller already holds a web-minted token.
func (h *Handler) routesInfra(api *http.ServeMux) {
	api.HandleFunc("GET /internal/v1/admin/infra", func(w http.ResponseWriter, r *http.Request) {
		p, _ := auth.FromContext(r.Context())
		if !p.Admin || p.Tier != entitlement.Max { // the web's session decides who is an admin
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "forbidden"})
			return
		}
		if h.infra == nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "infra status not enabled"})
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		writeJSON(w, http.StatusOK, h.infra(r.Context()))
	})
}
