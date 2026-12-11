package bff

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/horsemoon/gateway/internal/auth"
	"github.com/horsemoon/gateway/internal/entitlement"
	"github.com/horsemoon/gateway/internal/store"
)

func TestAdminInfraNeedsAdminClaim(t *testing.T) {
	mem, err := store.NewMemory()
	if err != nil {
		t.Fatal(err)
	}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	h := New(mem, log)
	h.SetInfra(func(context.Context) any { return map[string]string{"status": "ok"} })
	signer, err := auth.NewSigner([]byte("test-secret-test-secret-test-secret"))
	if err != nil {
		t.Fatal(err)
	}
	srv := h.Routes(auth.Middleware(signer, anyUser{}, log))

	do := func(p auth.Principal) int {
		t.Helper()
		tok, err := signer.Sign(p, time.Minute)
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest(http.MethodGet, "/internal/v1/admin/infra", nil)
		req.Header.Set(auth.HeaderToken, tok)
		if p.User != "" {
			req.Header.Set(auth.HeaderUserToken, "jwt-u1")
		}
		rec := httptest.NewRecorder()
		srv.ServeHTTP(rec, req)
		return rec.Code
	}

	if code := do(auth.Principal{User: "u_1", Tier: entitlement.Max, Admin: true}); code != http.StatusOK {
		t.Errorf("admin: got %d, want 200", code)
	}
	if code := do(auth.Principal{User: "u_1", Tier: entitlement.Max}); code != http.StatusForbidden {
		t.Errorf("max without admin claim: got %d, want 403", code)
	}
	if code := do(auth.Principal{User: "u_1", Tier: entitlement.Pro, Admin: true}); code != http.StatusForbidden {
		t.Errorf("admin without max: got %d, want 403", code)
	}
}
