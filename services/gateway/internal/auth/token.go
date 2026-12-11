// Package auth signs and verifies the internal token apps/web sends with every
// gateway call. It is a compact HS256 JWT carrying the user and tier
// (docs/06-upgrade-plan.md §2); the secret comes from HM_INTERNAL_SECRET and
// is shared only between apps/web and the gateway.
package auth

import (
	"bytes"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/horsemoon/gateway/internal/entitlement"
)

const (
	Issuer   = "hm-web"
	Audience = "hm-gateway"
	// AudienceWS is the browser WebSocket hub (60 s tokens minted by apps/web lib/live).
	AudienceWS = "hm-ws"
	// MinSecretLen is the minimum HMAC key length in bytes.
	MinSecretLen = 32
	leeway       = 30 * time.Second
)

var (
	ErrMalformed = errors.New("auth: malformed token")
	ErrSignature = errors.New("auth: bad signature")
	ErrExpired   = errors.New("auth: token expired")
	ErrClaims    = errors.New("auth: invalid claims")
)

// Principal is the caller identity the gateway trusts after verification.
// An empty User means an anonymous (public page) request.
type Principal struct {
	User  string
	Tier  entitlement.Tier
	Admin bool
	JTI   string
	Exp   int64
}

type claims struct {
	Iss  string `json:"iss"`
	Aud  string `json:"aud"`
	Sub  string `json:"sub"`
	Tier string `json:"tier"`
	Adm  bool   `json:"adm,omitempty"`
	Jti  string `json:"jti,omitempty"`
	Iat  int64  `json:"iat"`
	Exp  int64  `json:"exp"`
}

var (
	b64         = base64.RawURLEncoding
	headerHS256 = b64.EncodeToString([]byte(`{"alg":"HS256","typ":"JWT"}`))
)

// Signer issues and verifies internal tokens.
type Signer struct {
	secret []byte
	now    func() time.Time
}

func NewSigner(secret []byte) (*Signer, error) {
	if len(secret) < MinSecretLen {
		return nil, fmt.Errorf("auth: secret must be at least %d bytes", MinSecretLen)
	}
	if bytes.Contains(bytes.ToLower(secret), []byte("change-me")) {
		return nil, fmt.Errorf("auth: secret is the public placeholder from infra/.env.example; run: openssl rand -hex 32")
	}
	return &Signer{secret: secret, now: time.Now}, nil
}

// Sign issues a gateway token for p valid for ttl. apps/web does the same in TS.
func (s *Signer) Sign(p Principal, ttl time.Duration) (string, error) {
	return s.SignFor(p, Audience, ttl)
}

// SignFor issues a token for p and the given audience.
func (s *Signer) SignFor(p Principal, aud string, ttl time.Duration) (string, error) {
	if _, err := entitlement.ParseTier(string(p.Tier)); err != nil {
		return "", err
	}
	now := s.now()
	jti := p.JTI
	if jti == "" && aud == AudienceWS {
		var b [16]byte
		if _, err := rand.Read(b[:]); err != nil {
			return "", err
		}
		jti = hex.EncodeToString(b[:])
	}
	body, err := json.Marshal(claims{
		Iss: Issuer, Aud: aud, Sub: p.User, Tier: string(p.Tier), Adm: p.Admin,
		Jti: jti, Iat: now.Unix(), Exp: now.Add(ttl).Unix(),
	})
	if err != nil {
		return "", err
	}
	signing := headerHS256 + "." + b64.EncodeToString(body)
	return signing + "." + b64.EncodeToString(s.mac(signing)), nil
}

// Verify checks signature, algorithm, issuer, gateway audience, expiry and tier.
func (s *Signer) Verify(token string) (Principal, error) {
	return s.VerifyFor(token, Audience)
}

// VerifyFor is Verify for the given audience.
func (s *Signer) VerifyFor(token, aud string) (Principal, error) {
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return Principal{}, ErrMalformed
	}
	// Only accept our exact header: rules out alg=none and algorithm confusion.
	if parts[0] != headerHS256 {
		return Principal{}, ErrMalformed
	}
	sig, err := b64.DecodeString(parts[2])
	if err != nil {
		return Principal{}, ErrMalformed
	}
	if !hmac.Equal(sig, s.mac(parts[0]+"."+parts[1])) {
		return Principal{}, ErrSignature
	}
	body, err := b64.DecodeString(parts[1])
	if err != nil {
		return Principal{}, ErrMalformed
	}
	var c claims
	if err := json.Unmarshal(body, &c); err != nil {
		return Principal{}, ErrMalformed
	}
	now := s.now()
	if c.Iss != Issuer || c.Aud != aud || time.Unix(c.Iat, 0).After(now.Add(leeway)) {
		return Principal{}, ErrClaims
	}
	if !now.Before(time.Unix(c.Exp, 0).Add(leeway)) {
		return Principal{}, ErrExpired
	}
	tier, err := entitlement.ParseTier(c.Tier)
	if err != nil {
		return Principal{}, ErrClaims
	}
	return Principal{User: c.Sub, Tier: tier, Admin: c.Adm, JTI: c.Jti, Exp: c.Exp}, nil
}

func (s *Signer) mac(msg string) []byte {
	m := hmac.New(sha256.New, s.secret)
	m.Write([]byte(msg))
	return m.Sum(nil)
}
