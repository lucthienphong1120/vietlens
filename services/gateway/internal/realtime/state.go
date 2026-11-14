package realtime

import (
	"math"
	"sync"
	"time"
)

// Quote is the merged per-symbol snapshot (mkt.quotes_snapshot), in đồng and shares.
type Quote struct {
	Symbol                string
	TS                    time.Time
	Ref, Ceil, Floor      int64
	Last, Open, High, Low int64
	Vol, Val, LastVol     int64
	Bid, Ask              []Level
	FBuy, FSell           int64

	tradeAt, bookAt time.Time // per-kind ordering: trades and books arrive on separate channels
}

// QuoteWire is the JSON shape on Redis, the hub and the board (short keys: it is
// sent per tick). Bid/Ask are null when the tier has no depth, [] when a side is empty.
type QuoteWire struct {
	Symbol  string     `json:"s"`
	TS      time.Time  `json:"t"`
	Ref     int64      `json:"ref"`
	Ceil    int64      `json:"ceil"`
	Floor   int64      `json:"floor"`
	Price   int64      `json:"p"`
	Open    int64      `json:"o"`
	High    int64      `json:"h"`
	Low     int64      `json:"l"`
	Vol     int64      `json:"v"`
	Val     int64      `json:"val"`
	LastVol int64      `json:"lv"`
	Change  int64      `json:"ch"`
	Pct     float64    `json:"pct"`
	Bid     [][2]int64 `json:"bid"` // [] = empty side; null = the tier has no depth
	Ask     [][2]int64 `json:"ask"`
	FBuy    int64      `json:"fb"`
	FSell   int64      `json:"fs"`
}

func round2(v float64) float64 { return math.Round(v*100) / 100 }

func pairs(ls []Level) [][2]int64 {
	out := make([][2]int64, len(ls))
	for i, l := range ls {
		out[i] = [2]int64{l.P, l.V}
	}
	return out
}

// Wire renders the quote; change is against the reference price and only once a trade happened.
func (q Quote) Wire() QuoteWire {
	w := QuoteWire{
		Symbol: q.Symbol, TS: q.TS, Ref: q.Ref, Ceil: q.Ceil, Floor: q.Floor,
		Price: q.Last, Open: q.Open, High: q.High, Low: q.Low, Vol: q.Vol, Val: q.Val, LastVol: q.LastVol,
		Bid: pairs(q.Bid), Ask: pairs(q.Ask), FBuy: q.FBuy, FSell: q.FSell,
	}
	if q.Last > 0 && q.Ref > 0 {
		w.Change = q.Last - q.Ref
		w.Pct = round2(float64(w.Change) / float64(q.Ref) * 100)
	}
	return w
}

// IndexWire is the JSON shape of an index on Redis, the hub and the board.
type IndexWire struct {
	Code     string    `json:"c"`
	TS       time.Time `json:"t"`
	Value    float64   `json:"v"`
	Change   float64   `json:"ch"`
	Pct      float64   `json:"pct"`
	TotalVol int64     `json:"tv"`
	TotalVal int64     `json:"tval"`
	Adv      int       `json:"adv"`
	Dec      int       `json:"dec"`
	Unch     int       `json:"unch"`
}

func (ix IndexTick) Wire() IndexWire {
	return IndexWire{Code: ix.Code, TS: ix.Time, Value: ix.Value, Change: round2(ix.Change), Pct: ix.Pct,
		TotalVol: ix.TotalVol, TotalVal: ix.TotalVal, Adv: ix.Adv, Dec: ix.Dec, Unch: ix.Unch}
}

type barKey struct {
	sym   string
	start int64
}

// State merges stream events; Drain hands the changed items to the writer.
type State struct {
	mu      sync.Mutex
	quotes  map[string]*Quote
	dirty   map[string]bool
	indices map[string]IndexTick
	idxDirt map[string]bool
	bars    map[barKey]Bar
	events  int64
	// dayStart (set by NewDay) drops yesterday's records that REST still returns before the open.
	dayStart time.Time
	// secdefGot is the VN date (by receive time) of each symbol's latest secdef; secdefTried
	// is when one was last requested, so failures retry after SecDefRetry.
	secdefGot   map[string]string
	secdefTried map[string]time.Time
	// Now is the clock (tests set it).
	Now func() time.Time
}

// SecDefRetry is how long a requested secdef that never arrived waits before asking again.
const SecDefRetry = 5 * time.Minute

func NewState() *State {
	return &State{quotes: map[string]*Quote{}, dirty: map[string]bool{}, indices: map[string]IndexTick{},
		idxDirt: map[string]bool{}, bars: map[barKey]Bar{},
		secdefGot: map[string]string{}, secdefTried: map[string]time.Time{}, Now: time.Now}
}

func (s *State) quote(sym string) *Quote {
	q := s.quotes[sym]
	if q == nil {
		q = &Quote{Symbol: sym}
		s.quotes[sym] = q
	}
	return q
}

// stale reports whether an event at t is older than the last one of its kind (out-of-order delivery).
func stale(last, t time.Time) bool { return !t.IsZero() && t.Before(last) }

func touch(q *Quote, t time.Time) {
	if t.After(q.TS) {
		q.TS = t
	}
}

// Apply merges one event from the stream or the poller.
func (s *State) Apply(ev any) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.events++
	if t := eventTime(ev); !t.IsZero() && t.Before(s.dayStart) {
		return // a previous session's record after NewDay
	}
	switch e := ev.(type) {
	case Trade:
		q := s.quote(e.Symbol)
		if stale(q.tradeAt, e.Time) {
			return
		}
		if !q.tradeAt.IsZero() && vnDate(e.Time) > vnDate(q.tradeAt) {
			// first trade of a later day (e.g. restart seeded yesterday): running totals restart
			q.Vol, q.Val, q.Open, q.High, q.Low, q.FBuy, q.FSell = 0, 0, 0, 0, 0, 0, 0
		}
		q.tradeAt = e.Time
		q.Last, q.LastVol = e.Price, e.Qty
		if e.Open > 0 {
			q.Open = e.Open
		}
		if e.High > 0 {
			q.High = e.High
		}
		if e.Low > 0 {
			q.Low = e.Low
		}
		if e.TotalVol >= q.Vol {
			q.Vol, q.Val = e.TotalVol, e.TotalVal
		}
		touch(q, e.Time)
		s.dirty[e.Symbol] = true
	case Book:
		q := s.quote(e.Symbol)
		if stale(q.bookAt, e.Time) {
			return
		}
		q.bookAt = e.Time
		q.Bid, q.Ask = e.Bid, e.Ask
		touch(q, e.Time)
		s.dirty[e.Symbol] = true
	case Foreign:
		q := s.quote(e.Symbol)
		q.FBuy, q.FSell = e.BuyVol, e.SellVol
		s.dirty[e.Symbol] = true
	case SecDef:
		q := s.quote(e.Symbol)
		if e.Ref > 0 {
			q.Ref, q.Ceil, q.Floor = e.Ref, e.Ceil, e.Floor
			s.dirty[e.Symbol] = true
			// By receive time: DNSE dates the next session's secdef the evening before.
			s.secdefGot[e.Symbol] = vnDate(s.Now())
		}
	case IndexTick:
		if cur, ok := s.indices[e.Code]; ok && e.Time.Before(cur.Time) {
			return
		}
		s.indices[e.Code] = e
		s.idxDirt[e.Code] = true
		s.foldIndexBar(e)
	case Bar:
		s.bars[barKey{e.Symbol, e.Start.Unix()}] = e // latest version of the minute wins
	}
}

// Drain returns copies of everything changed since the last call.
func (s *State) Drain() (quotes []Quote, indices []IndexTick, bars []Bar) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for sym := range s.dirty {
		q := *s.quotes[sym]
		q.Bid, q.Ask = append([]Level(nil), q.Bid...), append([]Level(nil), q.Ask...)
		quotes = append(quotes, q)
	}
	for c := range s.idxDirt {
		indices = append(indices, s.indices[c])
	}
	for _, b := range s.bars {
		bars = append(bars, b)
	}
	clear(s.dirty)
	clear(s.idxDirt)
	clear(s.bars)
	return quotes, indices, bars
}

// Quote returns a copy of the current quote, or nil.
func (s *State) Quote(sym string) *Quote {
	s.mu.Lock()
	defer s.mu.Unlock()
	if q, ok := s.quotes[sym]; ok {
		c := *q
		return &c
	}
	return nil
}

// LastTS is the newest market time seen on any quote or index.
func (s *State) LastTS() time.Time {
	s.mu.Lock()
	defer s.mu.Unlock()
	var t time.Time
	for _, q := range s.quotes {
		if q.TS.After(t) {
			t = q.TS
		}
	}
	for _, ix := range s.indices {
		if ix.Time.After(t) {
			t = ix.Time
		}
	}
	return t
}

// NewDay clears the day's trading fields before the open: yesterday's close
// becomes the provisional reference until secdef arrives; ceiling/floor are unknown.
// Trades, books, foreign flow and bars older than now's VN midnight are ignored from here on.
func (s *State) NewDay(now time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	d := now.In(VN)
	s.dayStart = time.Date(d.Year(), d.Month(), d.Day(), 0, 0, 0, 0, VN)
	clear(s.bars)
	clear(s.secdefGot) // a pre-open fill is wiped below: ask again
	clear(s.secdefTried)
	for sym, q := range s.quotes {
		ref := q.Last
		if ref == 0 {
			ref = q.Ref
		}
		s.quotes[sym] = &Quote{Symbol: sym, Ref: ref}
		s.dirty[sym] = true
	}
}

// Has reports whether sym has a reference price (a usable snapshot).
func (s *State) Has(sym string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	q, ok := s.quotes[sym]
	return ok && q.Ref > 0
}

// Events counts applied events (health: a session with zero events is down).
func (s *State) Events() int64 {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.events
}

func vnDate(t time.Time) string { return t.In(VN).Format(time.DateOnly) }

// eventTime is the market time of a trade, book, foreign record or bar (zero otherwise).
func eventTime(ev any) time.Time {
	switch e := ev.(type) {
	case Trade:
		return e.Time
	case Book:
		return e.Time
	case Foreign:
		return e.Time
	case Bar:
		return e.Start
	}
	return time.Time{}
}

// SetDayStart drops records older than now's VN midnight without resetting the
// state (a restart during the session keeps today's seeded snapshot).
func (s *State) SetDayStart(now time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	d := now.In(VN)
	s.dayStart = time.Date(d.Year(), d.Month(), d.Day(), 0, 0, 0, 0, VN)
}

// SecDefDue returns the symbols that have no secdef received today and were not
// asked within SecDefRetry, and marks them as asked now.
func (s *State) SecDefDue(symbols []string, now time.Time) []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	today := vnDate(now)
	var due []string
	for _, sym := range symbols {
		if s.secdefGot[sym] == today {
			continue
		}
		if t, ok := s.secdefTried[sym]; ok && now.Sub(t) < SecDefRetry {
			continue
		}
		s.secdefTried[sym] = now
		due = append(due, sym)
	}
	return due
}

// Requeue marks drained items dirty again after a failed write. Quotes and indices
// are re-sent from current state; a bar is restored unless a newer version arrived.
func (s *State) Requeue(quotes []Quote, indices []IndexTick, bars []Bar) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, q := range quotes {
		if _, ok := s.quotes[q.Symbol]; ok {
			s.dirty[q.Symbol] = true
		}
	}
	for _, ix := range indices {
		if _, ok := s.indices[ix.Code]; ok {
			s.idxDirt[ix.Code] = true
		}
	}
	for _, b := range bars {
		k := barKey{b.Symbol, b.Start.Unix()}
		if _, ok := s.bars[k]; !ok {
			s.bars[k] = b
		}
	}
}

// foldIndexBar folds an index tick into its 1-minute bar (values ×100, as in
// mkt.ohlcv_daily; no volume). Free reads the index from these bars 15 minutes late.
// Called with s.mu held.
func (s *State) foldIndexBar(e IndexTick) {
	if e.Time.IsZero() || e.Value <= 0 {
		return
	}
	start := e.Time.Truncate(time.Minute)
	v := int64(math.Round(e.Value * 100))
	k := barKey{e.Code, start.Unix()}
	b, ok := s.bars[k]
	if !ok {
		s.bars[k] = Bar{Symbol: e.Code, Start: start, O: v, H: v, L: v, C: v}
		return
	}
	b.H, b.L, b.C = max(b.H, v), min(b.L, v), v
	s.bars[k] = b
}
