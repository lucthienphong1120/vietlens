package analysis

import (
	"testing"
	"time"

	"github.com/horsemoon/gateway/internal/entitlement"
)

// During a session the snapshot is seconds old, so Free (quote_delay_sec 900) must be
// shown the last 1-minute close that is at least 15 minutes old, not yesterday's close.
func TestFreeSeesTheDelayedIntradayPrice(t *testing.T) {
	now := time.Date(2026, 11, 9, 3, 52, 0, 0, time.UTC)
	live := &RTQuote{TS: now.Add(-5 * time.Second), Last: 21500, Ref: 21200, TotalV: 900}
	delayed := &RTQuote{TS: now.Add(-16 * time.Minute), Last: 21300, Ref: 21200}
	row := Row{Symbol: "HPG", Price: 21.2, Change: -1.4, Live: live, Delayed: delayed}
	free, pro := entitlement.For(entitlement.Free), entitlement.For(entitlement.Pro)

	if r := WithLive([]Row{row}, free, now)[0]; r.Price != 21.3 || r.Change != 0.47 {
		t.Errorf("free row = %v %v, want the delayed 21.3 +0.47%%", r.Price, r.Change)
	}
	if r := WithLive([]Row{row}, pro, now)[0]; r.Price != 21.5 {
		t.Errorf("pro row = %v, want live 21.5", r.Price)
	}
	noDelayed := row
	noDelayed.Delayed = nil
	if r := WithLive([]Row{noDelayed}, free, now)[0]; r.Price != 21.2 {
		t.Errorf("free without a delayed bar = %v, want the last close", r.Price)
	}
	// After the close the snapshot itself becomes old enough.
	if r := WithLive([]Row{row}, free, now.Add(20*time.Minute))[0]; r.Price != 21.5 {
		t.Errorf("free 20 min later = %v, want the (now old) snapshot 21.5", r.Price)
	}

	in := QuoteInput{Symbol: "HPG", Close: 21200, PrevClose: 21500, RT: live, Delayed: delayed}
	if q := PickQuote(in, free, now); q.Price != 21.3 || q.Source != "rt" || !q.TS.Equal(delayed.TS) {
		t.Errorf("free quote = %+v", q)
	}
	if q := PickQuote(in, pro, now); q.Price != 21.5 {
		t.Errorf("pro quote = %+v", q)
	}
}
