package auth

import (
	"crypto/ed25519"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"time"
)

// KeySource resolves a JWT key id to its Ed25519 public key.
type KeySource interface {
	Key(kid string) (ed25519.PublicKey, error)
}

// UserVerifier checks the Better Auth user JWT (EdDSA) that apps/web forwards
// in X-HM-User-Token, so a leaked internal secret alone cannot impersonate a user.
type UserVerifier struct {
	keys     KeySource
	issuer   string
	audience string
	now      func() time.Time
}

func NewUserVerifier(keys KeySource, issuer string) *UserVerifier {
	return &UserVerifier{keys: keys, issuer: issuer, audience: Audience, now: time.Now}
}

type userHeader struct {
	Alg string `json:"alg"`
	Kid string `json:"kid"`
}

type userClaims struct {
	Iss string          `json:"iss"`
	Aud json.RawMessage `json:"aud"`
	Sub string          `json:"sub"`
	Iat int64           `json:"iat"`
	Exp int64           `json:"exp"`
}

// VerifyUser returns the token subject after checking signature, issuer,
// audience, issue time, expiry and a non-empty sub.
func (v *UserVerifier) VerifyUser(token string) (string, error) {
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return "", ErrMalformed
	}
	rawHdr, err := b64.DecodeString(parts[0])
	if err != nil {
		return "", ErrMalformed
	}
	var h userHeader
	if err := json.Unmarshal(rawHdr, &h); err != nil || h.Alg != "EdDSA" || h.Kid == "" {
		return "", ErrMalformed
	}
	sig, err := b64.DecodeString(parts[2])
	if err != nil {
		return "", ErrMalformed
	}
	pub, err := v.keys.Key(h.Kid)
	if err != nil {
		return "", fmt.Errorf("%w: %v", ErrSignature, err)
	}
	if len(pub) != ed25519.PublicKeySize {
		return "", ErrSignature
	}
	if !ed25519.Verify(pub, []byte(parts[0]+"."+parts[1]), sig) {
		return "", ErrSignature
	}
	body, err := b64.DecodeString(parts[1])
	if err != nil {
		return "", ErrMalformed
	}
	var c userClaims
	if err := json.Unmarshal(body, &c); err != nil {
		return "", ErrMalformed
	}
	now := v.now()
	if c.Iss != v.issuer || !v.audienceOK(c.Aud) || time.Unix(c.Iat, 0).After(now.Add(leeway)) {
		return "", ErrClaims
	}
	if !now.Before(time.Unix(c.Exp, 0).Add(leeway)) {
		return "", ErrExpired
	}
	if c.Sub == "" {
		return "", ErrClaims
	}
	return c.Sub, nil
}

// audienceOK accepts aud as a string or a list containing the audience.
func (v *UserVerifier) audienceOK(raw json.RawMessage) bool {
	var one string
	if json.Unmarshal(raw, &one) == nil {
		return one == v.audience
	}
	var many []string
	return json.Unmarshal(raw, &many) == nil && slices.Contains(many, v.audience)
}
