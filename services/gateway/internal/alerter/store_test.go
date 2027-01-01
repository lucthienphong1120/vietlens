package alerter

import (
	"context"
	"os"
	"testing"
	"time"
)

// Integration test, read-only against the dev DB as hm_alerter:
//
//	HM_TEST_DATABASE_URL=$ALERTER_DATABASE_URL go test ./internal/alerter -run TestPGStore
//
// It exercises every read query (rules join, per-kind facts, queued deliveries) so a missing
// grant or column surfaces here; it inserts nothing.
func TestPGStoreQueries(t *testing.T) {
	url := os.Getenv("HM_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("HM_TEST_DATABASE_URL not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	s, err := NewPGStore(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()

	if _, err := s.DueRules(ctx); err != nil {
		t.Fatalf("DueRules: %v", err)
	}
	if _, err := s.QueuedDeliveries(ctx); err != nil {
		t.Fatalf("QueuedDeliveries: %v", err)
	}
	for _, kind := range []string{"above", "below", "vol", "score", "phase", "news", "verdict"} {
		if _, err := s.Facts(ctx, Rule{Kind: kind, Target: "HPG"}); err != nil {
			t.Errorf("Facts(%s): %v", kind, err)
		}
	}
	if d, err := s.ExpectedSession(ctx, time.Now()); err != nil || d.IsZero() {
		t.Errorf("ExpectedSession = %v, %v", d, err)
	}
	f, err := s.Facts(ctx, Rule{Kind: "above", Target: "HPG"})
	if err != nil {
		t.Fatal(err)
	}
	if f.Price != nil && (*f.Price < 1 || *f.Price > 1000) {
		t.Errorf("HPG price %v not in nghìn đồng", *f.Price)
	}
}
