package domain

import "time"

// Canonical market primitives (docs/03-data-gateway.md §1.1). Every adapter
// normalises to these: prices in đồng (int64, not thousands), volume in shares,
// timestamps in UTC, trading dates in Asia/Ho_Chi_Minh.

type Exchange string

const (
	HOSE  Exchange = "HOSE"
	HNX   Exchange = "HNX"
	UPCOM Exchange = "UPCOM"
)

func (e Exchange) Valid() bool { return e == HOSE || e == HNX || e == UPCOM }

type Side string

const (
	SideBuy     Side = "BUY"
	SideSell    Side = "SELL"
	SideUnknown Side = "UNKNOWN"
)

// Level is one price step of the order book.
type Level struct {
	Price  int64 `json:"price"`
	Volume int64 `json:"volume"`
}

// Quote is a price-board snapshot (contracts/canonical/quote.schema.json).
type Quote struct {
	Symbol      string     `json:"symbol"`
	Exchange    Exchange   `json:"exchange"`
	TS          time.Time  `json:"ts"`
	Last        int64      `json:"last"`
	Ref         int64      `json:"ref"`
	Ceil        int64      `json:"ceil"`
	Floor       int64      `json:"floor"`
	Volume      int64      `json:"volume"`
	Bids        []Level    `json:"bids,omitempty"`
	Asks        []Level    `json:"asks,omitempty"`
	ForeignBuy  int64      `json:"foreignBuy"`
	ForeignSell int64      `json:"foreignSell"`
	Source      SourceMeta `json:"-"`
}

// Bar is one OHLCV candle (contracts/canonical/ohlcv-bar.schema.json).
type Bar struct {
	Symbol    string    `json:"symbol"`
	T         time.Time `json:"t"`
	O         int64     `json:"o"`
	H         int64     `json:"h"`
	L         int64     `json:"l"`
	C         int64     `json:"c"`
	V         int64     `json:"v"`
	Value     int64     `json:"value,omitempty"`
	AdjFactor float64   `json:"adjFactor,omitempty"`
}

// Tick is one matched trade from a realtime stream.
type Tick struct {
	Symbol string    `json:"symbol"`
	TS     time.Time `json:"ts"`
	Price  int64     `json:"price"`
	Volume int64     `json:"volume"`
	Side   Side      `json:"side"`
}

// SourceMeta travels with every value an adapter returns.
type SourceMeta struct {
	Provider  string // "dnse" | "ssi" | "vci" | "kbs" | "vendor" | "cache" | "db" | "snapshot"
	FetchedAt time.Time
	AsOf      time.Time
	Stale     bool
	Degraded  bool // served by a fallback provider
}
