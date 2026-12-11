package auth

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/horsemoon/gateway/internal/entitlement"
)

var secret = []byte("0123456789abcdef0123456789abcdef")

func newSigner(t *testing.T, now time.Time) *Signer {
	t.Helper()
	s, err := NewSigner(secret)
	if err != nil {
		t.Fatal(err)
	}
	s.now = func() time.Time { return now }
	return s
}

func TestSignVerifyRoundTrip(t *testing.T) {
	now := time.Date(2026, 11, 7, 2, 0, 0, 0, time.UTC)
	s := newSigner(t, now)
	tok, err := s.Sign(Principal{User: "u_42", Tier: entitlement.Pro}, time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	p, err := s.Verify(tok)
	if err != nil || p.User != "u_42" || p.Tier != entitlement.Pro {
		t.Fatalf("got %+v, %v", p, err)
	}
}

func TestSignVerifyAdminClaim(t *testing.T) {
	now := time.Date(2026, 11, 7, 2, 0, 0, 0, time.UTC)
	s := newSigner(t, now)
	tok, err := s.Sign(Principal{User: "u_admin", Tier: entitlement.Max, Admin: true}, time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	p, err := s.Verify(tok)
	if err != nil || !p.Admin || p.User != "u_admin" {
		t.Fatalf("got %+v, %v", p, err)
	}
	user, _ := s.Sign(Principal{User: "u", Tier: entitlement.Max}, time.Minute)
	p, err = s.Verify(user)
	if err != nil || p.Admin {
		t.Fatalf("a non-admin token must not carry admin: %+v, %v", p, err)
	}
}

func TestVerifyRejects(t *testing.T) {
	now := time.Date(2026, 11, 7, 2, 0, 0, 0, time.UTC)
	s := newSigner(t, now)
	good, _ := s.Sign(Principal{User: "u", Tier: entitlement.Free}, time.Minute)
	parts := strings.Split(good, ".")

	other, _ := NewSigner([]byte(strings.Repeat("x", 32)))
	other.now = s.now
	foreign, _ := other.Sign(Principal{User: "u", Tier: entitlement.Max}, time.Minute)

	// Re-sign a payload that escalates the tier with a wrong key: must fail.
	forgedBody := base64.RawURLEncoding.EncodeToString([]byte(`{"iss":"hm-web","aud":"hm-gateway","sub":"u","tier":"max","iat":1,"exp":9999999999}`))
	noneHeader := base64.RawURLEncoding.EncodeToString([]byte(`{"alg":"none","typ":"JWT"}`))

	later := newSigner(t, now.Add(2*time.Minute))

	cases := map[string]struct {
		s    *Signer
		tok  string
		want error
	}{
		"empty":       {s, "", ErrMalformed},
		"garbage":     {s, "a.b", ErrMalformed},
		"foreign key": {s, foreign, ErrSignature},
		"tampered":    {s, parts[0] + "." + forgedBody + "." + parts[2], ErrSignature},
		"alg none":    {s, noneHeader + "." + parts[1] + ".", ErrMalformed},
		"expired":     {later, good, ErrExpired},
	}
	for name, c := range cases {
		if _, err := c.s.Verify(c.tok); !errors.Is(err, c.want) {
			t.Errorf("%s: got %v, want %v", name, err, c.want)
		}
	}
}

func TestNewSignerRejectsShortSecret(t *testing.T) {
	if _, err := NewSigner([]byte("short")); err == nil {
		t.Fatal("expected error")
	}
}

// The repo is public: the placeholder in infra/.env.example must never sign tokens.
func TestNewSignerRejectsPlaceholderSecret(t *testing.T) {
	if _, err := NewSigner([]byte("change-me-change-me-change-me-change-me")); err == nil {
		t.Fatal("expected error")
	}
}

func TestMiddleware(t *testing.T) {
	s := newSigner(t, time.Now())
	h := Middleware(s, fakeUsers{}, slog.New(slog.NewTextHandler(io.Discard, nil)))(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p, _ := FromContext(r.Context())
		io.WriteString(w, string(p.Tier))
	}))
	tok, _ := s.Sign(Principal{User: "", Tier: entitlement.Max}, time.Minute)

	do := func(hdr map[string]string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, "/internal/v1/overview", nil)
		for k, v := range hdr {
			req.Header.Set(k, v)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}
	if rec := do(nil); rec.Code != http.StatusUnauthorized {
		t.Errorf("no token: %d", rec.Code)
	}
	if rec := do(map[string]string{HeaderToken: tok}); rec.Code != 200 || rec.Body.String() != "max" {
		t.Errorf("valid token: %d %q", rec.Code, rec.Body.String())
	}
	if rec := do(map[string]string{HeaderToken: tok, HeaderTier: "max"}); rec.Code != 200 {
		t.Errorf("matching headers: %d", rec.Code)
	}
	if rec := do(map[string]string{HeaderToken: tok, HeaderTier: "team"}); rec.Code != http.StatusUnauthorized {
		t.Errorf("mismatched tier header must be rejected: %d", rec.Code)
	}
}

// TestWebGoldenToken pins the wire format shared with apps/web: the token in
// packages/contracts/fixtures/auth/internal-token.json is produced by an
// independent HMAC computation, and both languages must agree on it byte for byte.
func TestWebGoldenToken(t *testing.T) {
	raw, err := os.ReadFile("../../../../packages/contracts/fixtures/auth/internal-token.json")
	if err != nil {
		t.Fatal(err)
	}
	var g struct {
		Secret string `json:"secret"`
		User   string `json:"user"`
		Tier   string `json:"tier"`
		Now    int64  `json:"now"`
		TTL    int64  `json:"ttlSeconds"`
		Token  string `json:"token"`
	}
	if err := json.Unmarshal(raw, &g); err != nil {
		t.Fatal(err)
	}
	now := time.Unix(g.Now, 0).UTC()
	s, err := NewSigner([]byte(g.Secret))
	if err != nil {
		t.Fatal(err)
	}
	s.now = func() time.Time { return now }

	p, err := s.Verify(g.Token)
	if err != nil || p.User != g.User || string(p.Tier) != g.Tier {
		t.Fatalf("Verify(golden) = %+v, %v", p, err)
	}

	got, err := s.Sign(p, time.Duration(g.TTL)*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	if got != g.Token {
		t.Errorf("Sign differs from the golden token\nwant %s\ngot  %s", g.Token, got)
	}

	s.now = func() time.Time { return now.Add(time.Hour) }
	if _, err := s.Verify(g.Token); !errors.Is(err, ErrExpired) {
		t.Errorf("golden token must expire after its ttl: %v", err)
	}
}

// fakeUsers maps a user-token string to a sub; unknown tokens fail.
// Contract (T13): Middleware(s *Signer, users interface{ VerifyUser(string) (string, error) }, log).
type fakeUsers map[string]string

func (f fakeUsers) VerifyUser(tok string) (string, error) {
	if sub, ok := f[tok]; ok {
		return sub, nil
	}
	return "", ErrSignature
}

func TestMiddlewareUserToken(t *testing.T) {
	s := newSigner(t, time.Now())
	users := fakeUsers{"jwt-u1": "u1", "jwt-u2": "u2"}
	var seen Principal
	h := Middleware(s, users, slog.New(slog.NewTextHandler(io.Discard, nil)))(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen, _ = FromContext(r.Context())
		w.WriteHeader(http.StatusOK)
	}))
	guest, _ := s.Sign(Principal{User: "", Tier: entitlement.Free}, time.Minute)
	user, _ := s.Sign(Principal{User: "u1", Tier: entitlement.Pro}, time.Minute)

	do := func(hdr map[string]string) *httptest.ResponseRecorder {
		seen = Principal{}
		req := httptest.NewRequest(http.MethodGet, "/internal/v1/overview", nil)
		for k, v := range hdr {
			req.Header.Set(k, v)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	if rec := do(map[string]string{HeaderToken: guest}); rec.Code != 200 || seen.User != "" || seen.Tier != entitlement.Free {
		t.Errorf("guest without user token: %d %+v", rec.Code, seen)
	}
	if rec := do(map[string]string{HeaderToken: user}); rec.Code != http.StatusUnauthorized {
		t.Errorf("user without X-HM-User-Token must be 401: %d", rec.Code)
	}
	if rec := do(map[string]string{HeaderToken: user, "X-HM-User-Token": "garbage"}); rec.Code != http.StatusUnauthorized {
		t.Errorf("unverifiable user token must be 401: %d", rec.Code)
	}
	if rec := do(map[string]string{HeaderToken: user, "X-HM-User-Token": "jwt-u2"}); rec.Code != http.StatusUnauthorized {
		t.Errorf("sub mismatch must be 401: %d", rec.Code)
	}
	if rec := do(map[string]string{HeaderToken: user, "X-HM-User-Token": "jwt-u1"}); rec.Code != 200 || seen.User != "u1" || seen.Tier != entitlement.Pro {
		t.Errorf("valid user: %d %+v", rec.Code, seen)
	}
}
