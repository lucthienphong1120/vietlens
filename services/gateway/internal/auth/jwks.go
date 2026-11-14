package auth

import (
	"crypto/ed25519"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"sync"
	"time"
)

const (
	jwksRefetchEvery = 30 * time.Second
	jwksTimeout      = 2 * time.Second
	jwksMaxBody      = 1 << 20
)

// JWKS is a lazily fetched, cached KeySource backed by apps/web's JWKS endpoint.
type JWKS struct {
	url    string
	client *http.Client
	now    func() time.Time
	log    *slog.Logger // optional; nil discards

	mu      sync.Mutex
	keys    map[string]ed25519.PublicKey
	fetched time.Time // last fetch attempt, successful or not
	lastErr error     // error of the last fetch attempt, nil if it succeeded
}

func NewJWKS(url string, client *http.Client) *JWKS {
	if client == nil {
		client = &http.Client{}
	}
	return &JWKS{url: url, client: client, now: time.Now}
}

// WithLogger makes fetch failures visible; without it they are only returned
// inside Key's error.
func (j *JWKS) WithLogger(l *slog.Logger) *JWKS {
	j.log = l
	return j
}

// Key returns the key for kid. An unknown kid triggers a refetch, at most once
// per 30 s; a failed fetch keeps the last good key set.
func (j *JWKS) Key(kid string) (ed25519.PublicKey, error) {
	j.mu.Lock()
	defer j.mu.Unlock()
	if k, ok := j.keys[kid]; ok {
		return k, nil
	}
	if now := j.now(); j.fetched.IsZero() || now.Sub(j.fetched) >= jwksRefetchEvery {
		j.fetched = now
		keys, err := j.fetch()
		j.lastErr = err
		if err == nil {
			j.keys = keys
		} else if j.log != nil {
			j.log.Warn("jwks fetch failed", "url", j.url, "err", err)
		}
	}
	if k, ok := j.keys[kid]; ok {
		return k, nil
	}
	if j.lastErr != nil {
		return nil, fmt.Errorf("auth: unknown key id %q (last jwks fetch: %v)", kid, j.lastErr)
	}
	return nil, fmt.Errorf("auth: unknown key id %q", kid)
}

func (j *JWKS) fetch() (map[string]ed25519.PublicKey, error) {
	c := *j.client
	c.Timeout = jwksTimeout
	resp, err := c.Get(j.url)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("auth: jwks status %d", resp.StatusCode)
	}
	var doc struct {
		Keys []struct {
			Kty string `json:"kty"`
			Crv string `json:"crv"`
			Kid string `json:"kid"`
			X   string `json:"x"`
		} `json:"keys"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, jwksMaxBody)).Decode(&doc); err != nil {
		return nil, err
	}
	keys := make(map[string]ed25519.PublicKey, len(doc.Keys))
	for _, k := range doc.Keys {
		if k.Kty != "OKP" || k.Crv != "Ed25519" || k.Kid == "" {
			continue
		}
		x, err := b64.DecodeString(k.X)
		if err != nil || len(x) != ed25519.PublicKeySize {
			continue
		}
		keys[k.Kid] = ed25519.PublicKey(x)
	}
	return keys, nil
}
