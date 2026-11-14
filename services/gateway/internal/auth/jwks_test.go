package auth

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// Contract asserted here (T12), for the coder:
//
//	func NewJWKS(url string, client *http.Client) *JWKS   // implements KeySource; stdlib only
//	(*JWKS).now func() time.Time                          // injectable clock
//	refetch interval on unknown kid: 30 s (measured by j.now), so a second
//	unknown-kid lookup inside the window must NOT hit the server.
//	Key(kid) returns a non-nil error for an unknown kid / unsupported key.

type jwksServer struct {
	*httptest.Server
	hits atomic.Int32
	mu   sync.Mutex
	body string
	code int
}

func newJWKSServer(t *testing.T) *jwksServer {
	t.Helper()
	s := &jwksServer{code: 200}
	s.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s.hits.Add(1)
		s.mu.Lock()
		body, code := s.body, s.code
		s.mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(code)
		_, _ = w.Write([]byte(body))
	}))
	t.Cleanup(s.Close)
	return s
}

func (s *jwksServer) set(code int, body string) {
	s.mu.Lock()
	s.code, s.body = code, body
	s.mu.Unlock()
}

func okpKey(kid string, pub ed25519.PublicKey) map[string]string {
	return map[string]string{"kty": "OKP", "crv": "Ed25519", "kid": kid, "x": b64.EncodeToString(pub)}
}

func jwksBody(t *testing.T, keys ...map[string]string) string {
	t.Helper()
	raw, err := json.Marshal(map[string]any{"keys": keys})
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}

func TestJWKSFetchesOnUnknownKidAndRateLimitsRefetch(t *testing.T) {
	pubA, _, _ := ed25519.GenerateKey(rand.Reader)
	pubB, _, _ := ed25519.GenerateKey(rand.Reader)
	t0 := time.Date(2026, 11, 8, 3, 0, 0, 0, time.UTC)
	clock := t0

	srv := newJWKSServer(t)
	srv.set(200, jwksBody(t, okpKey("a", pubA)))
	j := NewJWKS(srv.URL, srv.Client())
	j.now = func() time.Time { return clock }

	if n := srv.hits.Load(); n != 0 {
		t.Fatalf("keys must be fetched lazily, got %d hits at construction", n)
	}
	got, err := j.Key("a")
	if err != nil || !got.Equal(pubA) {
		t.Fatalf("Key(a) = %v, %v", got, err)
	}
	if _, err := j.Key("a"); err != nil {
		t.Fatal(err)
	}
	if n := srv.hits.Load(); n != 1 {
		t.Fatalf("known kid must be served from cache: %d hits, want 1", n)
	}

	// Web rotates its key. An unknown kid inside the 30 s window must not refetch.
	srv.set(200, jwksBody(t, okpKey("b", pubB)))
	clock = t0.Add(10 * time.Second)
	if _, err := j.Key("b"); err == nil {
		t.Fatal("Key(b) inside the refetch interval must fail")
	}
	if n := srv.hits.Load(); n != 1 {
		t.Fatalf("refetch inside interval: %d hits, want 1", n)
	}

	// After the interval the rotated kid is picked up.
	clock = t0.Add(31 * time.Second)
	got, err = j.Key("b")
	if err != nil || !got.Equal(pubB) {
		t.Fatalf("Key(b) after interval = %v, %v", got, err)
	}
	if n := srv.hits.Load(); n != 2 {
		t.Fatalf("hits = %d, want 2", n)
	}

	// An outage keeps the last good keys; an unknown kid still errors.
	srv.set(500, `boom`)
	clock = t0.Add(70 * time.Second)
	if _, err := j.Key("zzz"); err == nil {
		t.Fatal("unknown kid during outage must error")
	}
	if n := srv.hits.Load(); n != 3 {
		t.Fatalf("hits = %d, want 3 (one refetch attempt)", n)
	}
	got, err = j.Key("b")
	if err != nil || !got.Equal(pubB) {
		t.Fatalf("cached key lost after fetch error: %v, %v", got, err)
	}
	if n := srv.hits.Load(); n != 3 {
		t.Fatalf("cached lookup must not fetch: %d hits", n)
	}
}

func TestJWKSKeepsKeysOnGarbageResponse(t *testing.T) {
	pubA, _, _ := ed25519.GenerateKey(rand.Reader)
	t0 := time.Date(2026, 11, 8, 3, 0, 0, 0, time.UTC)
	clock := t0
	srv := newJWKSServer(t)
	srv.set(200, jwksBody(t, okpKey("a", pubA)))
	j := NewJWKS(srv.URL, srv.Client())
	j.now = func() time.Time { return clock }
	if _, err := j.Key("a"); err != nil {
		t.Fatal(err)
	}
	srv.set(200, `not json`)
	clock = t0.Add(time.Minute)
	if _, err := j.Key("other"); err == nil {
		t.Fatal("expected error for unknown kid")
	}
	if got, err := j.Key("a"); err != nil || !got.Equal(pubA) {
		t.Fatalf("keys lost after bad body: %v, %v", got, err)
	}
}

func TestJWKSIgnoresNonOKPKeys(t *testing.T) {
	pubA, _, _ := ed25519.GenerateKey(rand.Reader)
	srv := newJWKSServer(t)
	srv.set(200, jwksBody(t,
		map[string]string{"kty": "RSA", "kid": "rsa", "n": "AQAB", "e": "AQAB"},
		map[string]string{"kty": "OKP", "crv": "X25519", "kid": "x25519", "x": b64.EncodeToString(pubA)},
		okpKey("ed", pubA),
	))
	j := NewJWKS(srv.URL, srv.Client())
	j.now = func() time.Time { return time.Date(2026, 11, 8, 3, 0, 0, 0, time.UTC) }
	for _, kid := range []string{"rsa", "x25519"} {
		if k, err := j.Key(kid); err == nil {
			t.Errorf("Key(%s) must be ignored, got %v", kid, k)
		}
	}
	if got, err := j.Key("ed"); err != nil || !got.Equal(pubA) {
		t.Fatalf("Key(ed) = %v, %v", got, err)
	}
}

func TestJWKSFetchFailureIsReportedAndLogged(t *testing.T) {
	dead := newJWKSServer(t)
	deadURL := dead.URL
	dead.Close()

	srv404 := newJWKSServer(t)
	srv404.set(404, `nope`)

	cases := []struct {
		name, url, want string
	}{
		{"404", srv404.URL, "404"},
		{"unreachable", deadURL, "connect"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			var buf bytes.Buffer
			j := NewJWKS(c.url, nil)
			j.log = slog.New(slog.NewTextHandler(&buf, nil))
			_, err := j.Key("any")
			if err == nil || !strings.Contains(err.Error(), c.want) {
				t.Fatalf("Key error = %v, want it to contain %q", err, c.want)
			}
			if out := buf.String(); !strings.Contains(out, c.url) || !strings.Contains(out, c.want) {
				t.Fatalf("log record missing url or cause: %q", out)
			}
		})
	}
}
