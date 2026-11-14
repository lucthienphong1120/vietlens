package auth

import (
	"errors"
	"testing"
	"time"

	"github.com/horsemoon/gateway/internal/entitlement"
)

// The WS hub accepts only tokens minted for its own audience, so a token that
// leaks from one channel cannot be replayed on the other.
func TestWSTokenAudienceIsolation(t *testing.T) {
	s, err := NewSigner([]byte("test-secret-test-secret-test-secret"))
	if err != nil {
		t.Fatal(err)
	}
	ws, err := s.SignFor(Principal{Tier: entitlement.Max}, AudienceWS, time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Verify(ws); !errors.Is(err, ErrClaims) {
		t.Fatalf("gateway Verify accepted a ws token: %v", err)
	}
	p, err := s.VerifyFor(ws, AudienceWS)
	if err != nil || p.Tier != entitlement.Max || p.User != "" {
		t.Fatalf("VerifyFor(ws) = %+v, %v", p, err)
	}

	gw, err := s.Sign(Principal{User: "u_1", Tier: entitlement.Pro}, time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.VerifyFor(gw, AudienceWS); !errors.Is(err, ErrClaims) {
		t.Fatalf("VerifyFor(ws) accepted a gateway token: %v", err)
	}
	if p, err := s.VerifyFor(gw, Audience); err != nil || p.User != "u_1" {
		t.Fatalf("VerifyFor(gateway) = %+v, %v", p, err)
	}
}

func TestWSTokenExpires(t *testing.T) {
	s, _ := NewSigner([]byte("test-secret-test-secret-test-secret"))
	now := time.Unix(1_800_000_000, 0)
	s.now = func() time.Time { return now }
	tok, _ := s.SignFor(Principal{Tier: entitlement.Pro}, AudienceWS, 60*time.Second)
	s.now = func() time.Time { return now.Add(2 * time.Minute) }
	if _, err := s.VerifyFor(tok, AudienceWS); !errors.Is(err, ErrExpired) {
		t.Fatalf("got %v, want ErrExpired", err)
	}
}
