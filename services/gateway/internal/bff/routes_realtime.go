package bff

import "net/http"

// IntradayDays is how far back /stock/{sym}/bars?tf=1m reaches (mkt.ohlcv_1m keeps 90 days).
const IntradayDays = 5

// HourlyDays is how far back ?tf=1H reaches, for every tier (mkt.ohlcv_1h, ~2 years).
const HourlyDays = 730

// WithRealtime attaches workstream C's handlers (docs/13-mvp-plan.md §4): the
// WebSocket hub and the price board, both from internal/realtime. Without them
// the routes answer 503 (e.g. REDIS_URL or the database is not configured).
func (h *Handler) WithRealtime(ws, board http.Handler) *Handler {
	h.wsHub, h.board = ws, board
	return h
}

// routesRealtime mounts /ws (browsers reach it through the web's same-origin
// proxy and authenticate in-band with a 60 s aud=hm-ws token) and
// /internal/v1/board (behind the internal token like every /internal route).
func (h *Handler) routesRealtime(root *http.ServeMux, authn func(http.Handler) http.Handler) {
	unavailable := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Retry-After", "5")
		writeError(w, http.StatusServiceUnavailable, "unavailable", "Dữ liệu realtime đang bảo trì")
	})
	ws, board := h.wsHub, h.board
	if ws == nil {
		ws = unavailable
	}
	if board == nil {
		board = unavailable
	}
	root.Handle("GET /ws", ws)
	root.Handle("GET /internal/v1/board", authn(board))
}
