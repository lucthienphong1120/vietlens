package auth

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"
)

// Contract asserted here (T11), for the coder:
//
//	type KeySource interface{ Key(kid string) (ed25519.PublicKey, error) }
//	func NewUserVerifier(keys KeySource, issuer string) *UserVerifier // audience = Audience ("hm-gateway")
//	(*UserVerifier).now func() time.Time                              // injectable, like Signer.now
//	(*UserVerifier).VerifyUser(token string) (sub string, err error)
//
// Errors: bad header (alg != EdDSA, missing kid, bad shape) -> ErrMalformed;
// unknown kid or failed signature -> ErrSignature; iss/aud/iat/sub -> ErrClaims;
// expired -> ErrExpired.

type fakeKeys map[string]ed25519.PublicKey

func (f fakeKeys) Key(kid string) (ed25519.PublicKey, error) {
	if k, ok := f[kid]; ok {
		return k, nil
	}
	return nil, errors.New("unknown kid")
}

func jwtPart(t *testing.T, v any) string {
	t.Helper()
	raw, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return b64.EncodeToString(raw)
}

func signEdJWT(t *testing.T, priv ed25519.PrivateKey, header, payload map[string]any) string {
	t.Helper()
	signing := jwtPart(t, header) + "." + jwtPart(t, payload)
	return signing + "." + b64.EncodeToString(ed25519.Sign(priv, []byte(signing)))
}

func TestVerifyUser(t *testing.T) {
	now := time.Date(2026, 11, 8, 3, 0, 0, 0, time.UTC)
	pub, priv, _ := ed25519.GenerateKey(rand.Reader)
	_, otherPriv, _ := ed25519.GenerateKey(rand.Reader)
	keys := fakeKeys{"k1": pub}
	const iss = "http://localhost:3000"

	hdr := func(mod func(map[string]any)) map[string]any {
		h := map[string]any{"alg": "EdDSA", "typ": "JWT", "kid": "k1"}
		if mod != nil {
			mod(h)
		}
		return h
	}
	pl := func(mod func(map[string]any)) map[string]any {
		p := map[string]any{
			"sub": "u_abc", "iss": iss, "aud": "hm-gateway",
			"iat": now.Unix(), "exp": now.Add(time.Minute).Unix(),
		}
		if mod != nil {
			mod(p)
		}
		return p
	}

	good := signEdJWT(t, priv, hdr(nil), pl(nil))
	parts := strings.Split(good, ".")
	flipped := []byte(parts[2])
	if flipped[0] == 'A' {
		flipped[0] = 'B'
	} else {
		flipped[0] = 'A'
	}

	cases := []struct {
		name    string
		token   string
		wantSub string
		wantErr error
	}{
		{"valid", good, "u_abc", nil},
		{"aud as array containing hm-gateway", signEdJWT(t, priv, hdr(nil), pl(func(p map[string]any) { p["aud"] = []string{"other", "hm-gateway"} })), "u_abc", nil},
		{"iat inside leeway", signEdJWT(t, priv, hdr(nil), pl(func(p map[string]any) { p["iat"] = now.Add(20 * time.Second).Unix() })), "u_abc", nil},
		{"alg none", jwtPart(t, hdr(func(h map[string]any) { h["alg"] = "none" })) + "." + parts[1] + ".", "", ErrMalformed},
		{"alg HS256", signEdJWT(t, priv, hdr(func(h map[string]any) { h["alg"] = "HS256" }), pl(nil)), "", ErrMalformed},
		{"missing kid", signEdJWT(t, priv, hdr(func(h map[string]any) { delete(h, "kid") }), pl(nil)), "", ErrMalformed},
		{"empty kid", signEdJWT(t, priv, hdr(func(h map[string]any) { h["kid"] = "" }), pl(nil)), "", ErrMalformed},
		{"two segments", parts[0] + "." + parts[1], "", ErrMalformed},
		{"unknown kid", signEdJWT(t, priv, hdr(func(h map[string]any) { h["kid"] = "nope" }), pl(nil)), "", ErrSignature},
		{"bad signature (other key)", signEdJWT(t, otherPriv, hdr(nil), pl(nil)), "", ErrSignature},
		{"bad signature (flipped byte)", parts[0] + "." + parts[1] + "." + string(flipped), "", ErrSignature},
		{"wrong iss", signEdJWT(t, priv, hdr(nil), pl(func(p map[string]any) { p["iss"] = "http://evil" })), "", ErrClaims},
		{"wrong aud", signEdJWT(t, priv, hdr(nil), pl(func(p map[string]any) { p["aud"] = "someone-else" })), "", ErrClaims},
		{"aud array without hm-gateway", signEdJWT(t, priv, hdr(nil), pl(func(p map[string]any) { p["aud"] = []string{"a", "b"} })), "", ErrClaims},
		{"expired", signEdJWT(t, priv, hdr(nil), pl(func(p map[string]any) {
			p["iat"] = now.Add(-time.Hour).Unix()
			p["exp"] = now.Add(-10 * time.Minute).Unix()
		})), "", ErrExpired},
		{"iat in future beyond leeway", signEdJWT(t, priv, hdr(nil), pl(func(p map[string]any) { p["iat"] = now.Add(time.Minute).Unix() })), "", ErrClaims},
		{"empty sub", signEdJWT(t, priv, hdr(nil), pl(func(p map[string]any) { p["sub"] = "" })), "", ErrClaims},
		{"missing sub", signEdJWT(t, priv, hdr(nil), pl(func(p map[string]any) { delete(p, "sub") })), "", ErrClaims},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			v := NewUserVerifier(keys, iss)
			v.now = func() time.Time { return now }
			sub, err := v.VerifyUser(c.token)
			if c.wantErr == nil {
				if err != nil || sub != c.wantSub {
					t.Fatalf("got %q, %v; want %q, nil", sub, err, c.wantSub)
				}
				return
			}
			if !errors.Is(err, c.wantErr) {
				t.Fatalf("got err %v, want %v", err, c.wantErr)
			}
			if sub != "" {
				t.Fatalf("sub must be empty on error, got %q", sub)
			}
		})
	}
}

type failingKeys struct{}

func (failingKeys) Key(string) (ed25519.PublicKey, error) {
	return nil, errors.New("jwks fetch exploded")
}

func TestVerifyUserKeySourceFailureKeepsCause(t *testing.T) {
	_, priv, _ := ed25519.GenerateKey(rand.Reader)
	tok := signEdJWT(t, priv, map[string]any{"alg": "EdDSA", "kid": "k1"}, map[string]any{"sub": "u"})
	_, err := NewUserVerifier(failingKeys{}, "iss").VerifyUser(tok)
	if !errors.Is(err, ErrSignature) {
		t.Fatalf("err = %v, want ErrSignature", err)
	}
	if !strings.Contains(err.Error(), "jwks fetch exploded") {
		t.Fatalf("err %q lacks the key-source cause", err)
	}
}
