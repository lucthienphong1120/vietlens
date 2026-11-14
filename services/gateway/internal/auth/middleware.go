package auth

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
)

// Headers sent by apps/web. X-HM-Token is authoritative; X-HM-Tier/X-HM-User
// are informational copies and, if present, must match the signed claims.
const (
	HeaderToken = "X-HM-Token"
	HeaderTier  = "X-HM-Tier"
	HeaderUser  = "X-HM-User"
	// HeaderUserToken carries the Better Auth JWT; required whenever the internal sub is set.
	HeaderUserToken = "X-HM-User-Token"
)

type ctxKey struct{}

// WithPrincipal returns ctx carrying p.
func WithPrincipal(ctx context.Context, p Principal) context.Context {
	return context.WithValue(ctx, ctxKey{}, p)
}

// FromContext returns the verified caller, if any.
func FromContext(ctx context.Context) (Principal, bool) {
	p, ok := ctx.Value(ctxKey{}).(Principal)
	return p, ok
}

// Middleware rejects requests without a valid internal token. When that token
// names a user, a Better Auth token for the same user must come with it.
func Middleware(s *Signer, users interface{ VerifyUser(string) (string, error) }, log *slog.Logger) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			p, err := s.Verify(r.Header.Get(HeaderToken))
			if err == nil {
				if t := r.Header.Get(HeaderTier); t != "" && t != string(p.Tier) {
					err = ErrClaims
				} else if u := r.Header.Get(HeaderUser); u != "" && u != p.User {
					err = ErrClaims
				} else if p.User != "" {
					var sub string
					if sub, err = users.VerifyUser(r.Header.Get(HeaderUserToken)); err == nil && sub != p.User {
						err = ErrClaims
					}
				}
			}
			if err != nil {
				log.WarnContext(r.Context(), "internal auth rejected", "path", r.URL.Path, "err", err)
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusUnauthorized)
				_ = json.NewEncoder(w).Encode(map[string]any{
					"error": map[string]string{"code": "unauthorized", "message": "missing or invalid internal token"},
				})
				return
			}
			next.ServeHTTP(w, r.WithContext(WithPrincipal(r.Context(), p)))
		})
	}
}
