package realtime

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

var t0 = time.Date(2026, 11, 6, 7, 45, 3, 0, time.UTC)

func TestStateMergeAndWire(t *testing.T) {
	s := NewState()
	// Book and trade before secdef: the quote must still end up complete.
	s.Apply(Book{Symbol: "HPG", Time: t0, Bid: []Level{{21150, 1104000}}, Ask: []Level{{21200, 12900}}})
	s.Apply(Trade{Symbol: "HPG", Time: t0, Price: 21200, Qty: 4000, Open: 21150, High: 21400, Low: 21050, TotalVol: 22105200, TotalVal: 468685315000})
	s.Apply(Foreign{Symbol: "HPG", Time: t0, BuyVol: 1940683, SellVol: 3219206})
	s.Apply(SecDef{Symbol: "HPG", Ref: 21500, Ceil: 23000, Floor: 20000})

	qs, _, _ := s.Drain()
	if len(qs) != 1 {
		t.Fatalf("drained %d quotes", len(qs))
	}
	w := qs[0].Wire()
	if w.Symbol != "HPG" || w.Price != 21200 || w.Ref != 21500 || w.Change != -300 || w.Pct != -1.4 ||
		w.Vol != 22105200 || w.LastVol != 4000 || w.FBuy != 1940683 || w.FSell != 3219206 ||
		len(w.Bid) != 1 || w.Bid[0] != [2]int64{21150, 1104000} {
		t.Errorf("wire %+v", w)
	}
	b, _ := json.Marshal(w)
	var m map[string]any
	_ = json.Unmarshal(b, &m)
	for _, k := range []string{"s", "t", "ref", "ceil", "floor", "p", "o", "h", "l", "v", "val", "lv", "ch", "pct", "bid", "ask", "fb", "fs"} {
		if _, ok := m[k]; !ok {
			t.Errorf("wire JSON lacks %q: %s", k, b)
		}
	}
	// Nothing changed since: drain returns nothing.
	if qs, _, _ := s.Drain(); len(qs) != 0 {
		t.Errorf("second drain returned %d", len(qs))
	}
	// Old events never move the timestamp backwards.
	s.Apply(Trade{Symbol: "HPG", Time: t0.Add(-time.Minute), Price: 21000})
	qs, _, _ = s.Drain()
	if q := s.Quote("HPG"); len(qs) != 0 || q.Last != 21200 || !q.TS.Equal(t0) {
		t.Errorf("stale trade applied: drained %d, quote %+v", len(qs), q)
	}
}

// Live regression (08/11/2026 bootstrap): ACB's last trade was 0.1 s older than its
// book, and a quote-wide timestamp check dropped it (last = 0 on the board).
func TestStateTradeOlderThanBook(t *testing.T) {
	s := NewState()
	s.Apply(Book{Symbol: "ACB", Time: t0, Bid: []Level{{20300, 460000}}})
	s.Apply(Trade{Symbol: "ACB", Time: t0.Add(-100 * time.Millisecond), Price: 20350, TotalVol: 9_000_000})
	if q := s.Quote("ACB"); q.Last != 20350 || q.Vol != 9_000_000 || !q.TS.Equal(t0) {
		t.Errorf("trade dropped: %+v", q)
	}
}

func TestStateNoTradeYet(t *testing.T) {
	s := NewState()
	s.Apply(SecDef{Symbol: "SHS", Ref: 13500, Ceil: 14800, Floor: 12200})
	qs, _, _ := s.Drain()
	w := qs[0].Wire()
	if w.Price != 0 || w.Change != 0 || w.Pct != 0 {
		t.Errorf("no trade yet: %+v", w)
	}
}

func TestStateIndexAndBars(t *testing.T) {
	s := NewState()
	s.Apply(IndexTick{Code: "VNINDEX", Time: t0, Value: 1725.36, Change: -15.37, Pct: -0.88})
	start := time.Unix(1793951040, 0)
	s.Apply(Bar{Symbol: "HPG", Start: start, O: 21200, H: 21250, L: 21150, C: 21200, V: 100})
	s.Apply(Bar{Symbol: "HPG", Start: start, O: 21200, H: 21300, L: 21150, C: 21250, V: 139820})
	_, ix, all := s.Drain()
	if len(ix) != 1 || ix[0].Wire().Code != "VNINDEX" {
		t.Errorf("index %+v", ix)
	}
	var bars []Bar // the index tick also leaves a VNINDEX minute bar (TestIndexTicksFoldIntoMinuteBars)
	for _, b := range all {
		if b.Symbol == "HPG" {
			bars = append(bars, b)
		}
	}
	if len(bars) != 1 || bars[0].H != 21300 || bars[0].V != 139820 {
		t.Errorf("latest bar wins: %+v", bars)
	}
	if got := s.Quote("HPG"); got != nil {
		t.Errorf("bars alone must not create a quote: %+v", got)
	}
}

// Review C1: after NewDay, yesterday's records that the REST poll still returns
// must not overwrite the reset day, and today's smaller running totals must apply.
func TestStateNewDayDropsYesterday(t *testing.T) {
	s := NewState()
	fri := time.Date(2026, 11, 6, 7, 45, 0, 0, time.UTC)
	s.Apply(SecDef{Symbol: "HPG", Ref: 21200, Ceil: 22650, Floor: 19750})
	s.Apply(Trade{Symbol: "HPG", Time: fri, Price: 21200, TotalVol: 22_105_200, TotalVal: 1})
	mon := time.Date(2026, 11, 9, 1, 45, 0, 0, time.UTC) // 08:45 VN
	s.NewDay(mon)
	s.Apply(Trade{Symbol: "HPG", Time: fri, Price: 21200, TotalVol: 22_105_200})
	s.Apply(Book{Symbol: "HPG", Time: fri, Bid: []Level{{21150, 1}}})
	s.Apply(Foreign{Symbol: "HPG", Time: fri, BuyVol: 5})
	s.Apply(Bar{Symbol: "HPG", Start: fri, C: 21200})
	q := s.Quote("HPG")
	if q.Last != 0 || q.Vol != 0 || q.Bid != nil || q.FBuy != 0 || q.Ref != 21200 || q.Ceil != 0 {
		t.Fatalf("yesterday leaked into the new day: %+v", q)
	}
	s.Apply(Trade{Symbol: "HPG", Time: mon.Add(20 * time.Minute), Price: 21300, TotalVol: 1000})
	if q := s.Quote("HPG"); q.Last != 21300 || q.Vol != 1000 {
		t.Errorf("today's trade blocked: %+v", q)
	}
	if _, _, bars := s.Drain(); len(bars) != 0 {
		t.Errorf("yesterday's bar kept: %+v", bars)
	}
}

// Review C2 / round 2 N1, R9: secdef once per VN day per symbol. An answer dated
// the evening before (DNSE publishes ~20:00 for the next session) still counts for
// today; a failed fetch is retried after SecDefRetry; NewDay asks again.
func TestStateSecDefDue(t *testing.T) {
	now := time.Date(2026, 11, 9, 1, 45, 0, 0, time.UTC) // Mon 08:45 VN
	s := NewState()
	s.Now = func() time.Time { return now }
	due := s.SecDefDue([]string{"HPG", "SHS"}, now)
	if len(due) != 2 {
		t.Fatalf("due = %v", due)
	}
	fri := time.Date(2026, 11, 6, 13, 26, 0, 0, time.UTC) // Fri 20:26 VN
	s.Apply(SecDef{Symbol: "HPG", Time: fri, Ref: 21200})
	if due := s.SecDefDue([]string{"HPG", "SHS"}, now.Add(5*time.Second)); len(due) != 0 {
		t.Errorf("asked again within the retry window: %v", due)
	}
	// HPG answered; SHS failed and is retried after the backoff, HPG never.
	if due := s.SecDefDue([]string{"HPG", "SHS"}, now.Add(SecDefRetry+time.Second)); len(due) != 1 || due[0] != "SHS" {
		t.Errorf("retry = %v, want [SHS]", due)
	}
	// A pre-open fill is wiped by NewDay: the symbol is due again.
	s.NewDay(now.Add(24 * time.Hour))
	if due := s.SecDefDue([]string{"HPG"}, now.Add(24*time.Hour)); len(due) != 1 {
		t.Errorf("after NewDay: %v", due)
	}
}

// Round 2 N2: a restart on a new day seeds yesterday's totals; the first trade of
// a later VN day must reset them instead of being held back by TotalVol >= Vol.
func TestStateTradeOnLaterDayResetsTotals(t *testing.T) {
	s := NewState()
	fri := time.Date(2026, 11, 6, 7, 45, 0, 0, time.UTC)
	s.Seed([]Quote{{Symbol: "HPG", TS: fri, Ref: 21200, Last: 21200, Vol: 22_105_200, Val: 9, High: 21400, Low: 21050}})
	mon := time.Date(2026, 11, 9, 3, 0, 0, 0, time.UTC)
	s.Apply(Trade{Symbol: "HPG", Time: mon, Price: 21300, TotalVol: 5_000_000, TotalVal: 1, High: 21300, Low: 21250})
	if q := s.Quote("HPG"); q.Vol != 5_000_000 || q.Val != 1 || q.High != 21300 || q.Last != 21300 {
		t.Errorf("Friday totals kept: %+v", q)
	}
}

// Round 3 N6: an in-session restart sets the day start without a reset, so
// yesterday's foreign record (REST looks back days) is ignored and the seeded
// foreign totals clear on today's first trade.
func TestStateRestartInSession(t *testing.T) {
	s := NewState()
	fri := time.Date(2026, 11, 6, 7, 45, 0, 0, time.UTC)
	s.Seed([]Quote{{Symbol: "FPT", TS: fri, Ref: 50800, Last: 50800, FBuy: 1_512_506, FSell: 4_467_288}})
	mon := time.Date(2026, 11, 9, 3, 0, 0, 0, time.UTC)
	s.SetDayStart(mon)
	// Poller.Once order: today's trade first, then foreign (which may look back to Friday).
	s.Apply(Trade{Symbol: "FPT", Time: mon, Price: 51000, TotalVol: 100})
	s.Apply(Foreign{Symbol: "FPT", Time: fri, BuyVol: 1_512_506, SellVol: 4_467_288})
	if q := s.Quote("FPT"); q.FBuy != 0 || q.FSell != 0 || q.Last != 51000 || q.Ref != 50800 {
		t.Errorf("yesterday's foreign flow kept: %+v", q)
	}
}

// Review R4: a failed flush must not lose what was drained.
func TestStateRequeue(t *testing.T) {
	s := NewState()
	s.Apply(Trade{Symbol: "HPG", Time: t0, Price: 21200})
	s.Apply(IndexTick{Code: "VNINDEX", Time: t0, Value: 1})
	s.Apply(Bar{Symbol: "HPG", Start: t0.Truncate(time.Minute), C: 21200})
	q, ix, bars := s.Drain()
	s.Apply(Bar{Symbol: "HPG", Start: t0.Truncate(time.Minute), C: 21300}) // newer version arrived meanwhile
	s.Requeue(q, ix, bars)
	q2, ix2, all := s.Drain()
	var bars2 []Bar // the index tick also left a VNINDEX minute bar; this test is about HPG's
	for _, b := range all {
		if b.Symbol == "HPG" {
			bars2 = append(bars2, b)
		}
	}
	if len(q2) != 1 || len(ix2) != 1 || len(bars2) != 1 || bars2[0].C != 21300 {
		t.Errorf("requeue: %d quotes, %d indices, bars %+v", len(q2), len(ix2), bars2)
	}
}

// Review C4: with depth, an empty book side is sent as [] (cleared), not omitted.
func TestWireEmptyBookSide(t *testing.T) {
	q := Quote{Symbol: "HPG", Bid: []Level{{21150, 1}}}
	b, _ := json.Marshal(q.Wire())
	if !strings.Contains(string(b), `"ask":[]`) || !strings.Contains(string(b), `"bid":[[21150,1]]`) {
		t.Errorf("wire %s", b)
	}
}

// Index ticks also become 1-minute bars (values ×100, like ohlcv_daily), so Free
// can be shown the index as it stood 15 minutes ago.
func TestIndexTicksFoldIntoMinuteBars(t *testing.T) {
	s := NewState()
	m0 := time.Date(2026, 11, 9, 3, 52, 0, 0, time.UTC)
	s.Apply(IndexTick{Code: "VNINDEX", Time: m0.Add(5 * time.Second), Value: 1711.35})
	s.Apply(IndexTick{Code: "VNINDEX", Time: m0.Add(25 * time.Second), Value: 1713.004})
	s.Apply(IndexTick{Code: "VNINDEX", Time: m0.Add(50 * time.Second), Value: 1709.9})
	s.Apply(IndexTick{Code: "VNINDEX", Time: m0.Add(65 * time.Second), Value: 1710.5})
	_, _, bars := s.Drain()
	got := map[int64]Bar{}
	for _, b := range bars {
		if b.Symbol == "VNINDEX" {
			got[b.Start.Unix()] = b
		}
	}
	if len(got) != 2 {
		t.Fatalf("index bars %+v", bars)
	}
	if b := got[m0.Unix()]; b.O != 171135 || b.H != 171300 || b.L != 170990 || b.C != 170990 || b.V != 0 {
		t.Errorf("first minute %+v", b)
	}
	if b := got[m0.Add(time.Minute).Unix()]; b.O != 171050 || b.C != 171050 {
		t.Errorf("second minute %+v", b)
	}
}
