// Package realtime is workstream C (docs/13-mvp-plan.md §4, D1/D2): the DNSE
// LightSpeed V2 stream client used by cmd/ingest-rt, and the WebSocket hub and
// price board served by the gateway. The two halves talk only through Redis.
//
// Units on the wire from DNSE (verified live 08/11/2026, docs/08 §1.4):
// prices in thousand đồng; trade totals and book quantities in 10-share units;
// trade grossTradeAmount and index grossTradeAmount in billion đồng; foreign
// volumes in shares and amounts in đồng; REST times are Vietnam local strings.
// Everything below is normalised to đồng and shares.
package realtime

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"regexp"
	"strconv"
	"time"
)

// VN is the exchange time zone.
var VN = func() *time.Location {
	if l, err := time.LoadLocation("Asia/Ho_Chi_Minh"); err == nil {
		return l
	}
	return time.FixedZone("ICT", 7*3600)
}()

const (
	StreamURL = "wss://ws-openapi.dnse.com.vn/v1/stream?encoding=json"
	Board     = "G1" // round lot
	// StockChannels is how many streams one symbol costs: tick, top_price, foreign, ohlc.1.
	StockChannels = 4
)

// Indices are our index codes, in display order (mkt.indices).
var Indices = []string{"VNINDEX", "VN30", "HNXINDEX", "HNX30", "UPCOMINDEX"}

var toDNSEIndex = map[string]string{"VNINDEX": "VNINDEX", "VN30": "VN30", "HNXINDEX": "HNX", "HNX30": "HNX30", "UPCOMINDEX": "UPCOM"}
var fromDNSEIndex = func() map[string]string {
	m := map[string]string{}
	for k, v := range toDNSEIndex {
		m[v] = k
	}
	return m
}()

// IndexCode maps a DNSE index name to ours (HNX → HNXINDEX); unknown names pass through.
func IndexCode(dnse string) string {
	if c, ok := fromDNSEIndex[dnse]; ok {
		return c
	}
	return dnse
}

// DNSEIndex maps our index code to the DNSE name.
func DNSEIndex(code string) string {
	if c, ok := toDNSEIndex[code]; ok {
		return c
	}
	return code
}

// Channel builds a JSON channel name, e.g. Channel("tick","G1") = "tick.G1.json".
func Channel(kind, arg string) string { return kind + "." + arg + ".json" }

// Sub is one channel subscription.
type Sub struct {
	Channel string   `json:"name"`
	Symbols []string `json:"symbols"`
}

// StockSubs are the per-symbol channels for a group of stocks.
func StockSubs(symbols []string) []Sub {
	s := slicesClone(symbols)
	return []Sub{
		{Channel: Channel("tick", Board), Symbols: s},
		{Channel: Channel("top_price", Board), Symbols: s},
		{Channel: Channel("foreign", Board), Symbols: s},
		{Channel: Channel("ohlc", "1"), Symbols: s},
	}
}

// IndexSubs are the market_index channels (one stream each).
func IndexSubs() []Sub {
	out := make([]Sub, 0, len(Indices))
	for _, c := range Indices {
		out = append(out, Sub{Channel: Channel("market_index", DNSEIndex(c)), Symbols: []string{}})
	}
	return out
}

func slicesClone(s []string) []string {
	out := make([]string, len(s))
	copy(out, s)
	return out
}

// SignAuth is hex(HMAC-SHA256(secret, "key:ts:nonce")).
func SignAuth(key, secret string, ts int64, nonce string) string {
	m := hmac.New(sha256.New, []byte(secret))
	fmt.Fprintf(m, "%s:%d:%s", key, ts, nonce)
	return hex.EncodeToString(m.Sum(nil))
}

// AuthMessage is the auth frame; the nonce is the time in microseconds (fresh per connect).
func AuthMessage(key, secret string, now time.Time) ([]byte, error) {
	ts, nonce := now.Unix(), strconv.FormatInt(now.UnixMicro(), 10)
	return json.Marshal(map[string]any{
		"action": "auth", "api_key": key, "signature": SignAuth(key, secret, ts, nonce),
		"timestamp": ts, "nonce": nonce,
	})
}

// SubscribeMessage is a subscribe or unsubscribe frame. Channels without a
// symbol filter must still send "symbols": [].
func SubscribeMessage(action string, subs []Sub) []byte {
	for i := range subs {
		if subs[i].Symbols == nil {
			subs[i].Symbols = []string{}
		}
	}
	b, _ := json.Marshal(map[string]any{"action": action, "channels": subs})
	return b
}

// PongMessage echoes the ping timestamp so DNSE can measure latency.
func PongMessage(ts int64) []byte {
	if ts == 0 {
		return []byte(`{"action":"pong"}`)
	}
	return []byte(`{"action":"pong","timestamp":` + strconv.FormatInt(ts, 10) + `}`)
}

// PingMessage is the client keepalive.
func PingMessage() []byte { return []byte(`{"action":"ping"}`) }

var controlActions = map[string]bool{
	"welcome": true, "auth_success": true, "subscribed": true, "unsubscribed": true,
	"ping": true, "pong": true, "connection_expired": true, "error": true,
}

// Frame is one decoded inbound message: either a control action or data of type T.
type Frame struct {
	Control   string
	Code      string
	Message   string
	Timestamp int64
	RateLimit int // auth_success.rate_limit.subscriptions_max
	Type      string
	Raw       []byte
}

// ParseFrame classifies a message. Only known actions are control: some data
// messages (estimated_market_index) also carry `action` (DNSE docs, step 4).
func ParseFrame(b []byte) (Frame, error) {
	// Only the routing keys: field types inside data payloads vary by channel.
	var h struct {
		Action string `json:"action"`
		T      string `json:"T"`
	}
	if err := json.Unmarshal(b, &h); err != nil {
		return Frame{}, err
	}
	f := Frame{Type: h.T, Raw: b}
	if !controlActions[h.Action] || h.T != "" {
		return f, nil
	}
	var c struct {
		Code      string      `json:"code"`
		Message   string      `json:"message"`
		Timestamp json.Number `json:"timestamp"`
		RateLimit struct {
			SubscriptionsMax int `json:"subscriptions_max"`
		} `json:"rate_limit"`
	}
	_ = json.Unmarshal(b, &c) // best effort: a control frame is still a control frame
	f.Control, f.Code, f.Message = h.Action, c.Code, c.Message
	f.Timestamp, _ = c.Timestamp.Int64()
	f.RateLimit = c.RateLimit.SubscriptionsMax
	return f, nil
}

var capRe = regexp.MustCompile(`MAX_CHANNELS_EXCEEDED: max (\d+)`)

// CapFromError reads the real per-connection stream cap from a subscribe error (0 if absent).
func CapFromError(msg string) int {
	if m := capRe.FindStringSubmatch(msg); m != nil {
		n, _ := strconv.Atoi(m[1])
		return n
	}
	return 0
}

// Level is one book level: price in đồng, volume in shares.
type Level struct{ P, V int64 }

// Trade is a matched trade with the day's running totals.
type Trade struct {
	Symbol             string
	Time               time.Time
	Price, Qty         int64
	Open, High, Low    int64
	TotalVol, TotalVal int64
}

// Book is the best bid/ask levels (HOSE 3, HNX/UPCOM 10).
type Book struct {
	Symbol   string
	Time     time.Time
	Bid, Ask []Level
}

// Foreign is the foreign investors' running totals for the day.
type Foreign struct {
	Symbol                           string
	Time                             time.Time
	BuyVol, SellVol, BuyVal, SellVal int64
	Room                             int64
}

// IndexTick is one market_index update (points, shares, đồng).
type IndexTick struct {
	Code               string
	Time               time.Time
	Value, Change, Pct float64
	Prior, High, Low   float64
	TotalVol, TotalVal int64
	Adv, Dec, Unch     int
}

// Bar is a 1-minute stock bar (Closed when it came from ohlc_closed).
type Bar struct {
	Symbol     string
	Start      time.Time
	O, H, L, C int64
	V          int64
	Closed     bool
}

// SecDef carries the day's reference, ceiling and floor.
type SecDef struct {
	Symbol           string
	Time             time.Time
	Ref, Ceil, Floor int64
}

func price(v float64) int64 { return int64(math.Round(v * 1000)) }
func lots(v float64) int64  { return int64(math.Round(v * 10)) }
func bn(v float64) int64    { return int64(math.Round(v * 1e9)) }

// parseTime accepts {Seconds,Nanos}, a Vietnam-local "2006-01-02 15:04:05[.000]"
// string, an RFC 3339 string, or unix seconds.
func parseTime(raw json.RawMessage) (time.Time, error) {
	raw = bytes.TrimSpace(raw)
	if len(raw) == 0 || string(raw) == "null" {
		return time.Time{}, nil
	}
	switch raw[0] {
	case '{':
		var pb struct {
			Seconds int64 `json:"Seconds"`
			Nanos   int64 `json:"Nanos"`
		}
		if err := json.Unmarshal(raw, &pb); err != nil {
			return time.Time{}, err
		}
		return time.Unix(pb.Seconds, pb.Nanos).UTC(), nil
	case '"':
		var s string
		if err := json.Unmarshal(raw, &s); err != nil {
			return time.Time{}, err
		}
		if t, err := time.Parse(time.RFC3339Nano, s); err == nil {
			return t.UTC(), nil
		}
		for _, layout := range []string{"2006-01-02 15:04:05.999999999", "2006-01-02 15:04:05"} {
			if t, err := time.ParseInLocation(layout, s, VN); err == nil {
				return t.UTC(), nil
			}
		}
		return time.Time{}, fmt.Errorf("realtime: bad time %q", s)
	default:
		n, err := strconv.ParseFloat(string(raw), 64)
		if err != nil {
			return time.Time{}, err
		}
		return time.Unix(int64(n), 0).UTC(), nil
	}
}

// wireLevel: REST and the docs say "quantity"; the live WS stream sends "qtty"
// (seen Mon 09/11/2026, testdata/ws_live_20261109.jsonl).
type wireLevel struct {
	Price    float64 `json:"price"`
	Quantity float64 `json:"quantity"`
	Qtty     float64 `json:"qtty"`
}

func levels(in []wireLevel) []Level {
	out := make([]Level, 0, len(in))
	for _, l := range in {
		if l.Price <= 0 {
			continue // ATO/ATC placeholders
		}
		q := l.Quantity
		if q == 0 {
			q = l.Qtty
		}
		out = append(out, Level{P: price(l.Price), V: lots(q)})
	}
	return out
}

type wireTrade struct {
	Symbol            string          `json:"symbol"`
	MatchPrice        float64         `json:"matchPrice"`
	MatchQtty         float64         `json:"matchQtty"`
	TotalVolumeTraded float64         `json:"totalVolumeTraded"`
	GrossTradeAmount  float64         `json:"grossTradeAmount"`
	HighestPrice      float64         `json:"highestPrice"`
	LowestPrice       float64         `json:"lowestPrice"`
	OpenPrice         float64         `json:"openPrice"`
	Time              json.RawMessage `json:"time"`
}

func (w wireTrade) trade() (Trade, error) {
	t, err := parseTime(w.Time)
	return Trade{
		Symbol: w.Symbol, Time: t, Price: price(w.MatchPrice), Qty: lots(w.MatchQtty),
		Open: price(w.OpenPrice), High: price(w.HighestPrice), Low: price(w.LowestPrice),
		TotalVol: lots(w.TotalVolumeTraded), TotalVal: bn(w.GrossTradeAmount),
	}, err
}

type wireBook struct {
	Symbol string          `json:"symbol"`
	Bid    []wireLevel     `json:"bid"`
	Offer  []wireLevel     `json:"offer"`
	Time   json.RawMessage `json:"time"`
}

func (w wireBook) book() (Book, error) {
	t, err := parseTime(w.Time)
	return Book{Symbol: w.Symbol, Time: t, Bid: levels(w.Bid), Ask: levels(w.Offer)}, err
}

type wireForeign struct {
	Symbol                      string          `json:"symbol"`
	TotalBuyVolume              float64         `json:"totalBuyVolume"`
	TotalSellVolume             float64         `json:"totalSellVolume"`
	TotalBuyTradedAmount        float64         `json:"totalBuyTradedAmount"`
	TotalSellTradedAmount       float64         `json:"totalSellTradedAmount"`
	ForeignerOrderLimitQuantity float64         `json:"foreignerOrderLimitQuantity"`
	Time                        json.RawMessage `json:"time"`
}

func (w wireForeign) foreign() (Foreign, error) {
	t, err := parseTime(w.Time)
	return Foreign{
		Symbol: w.Symbol, Time: t,
		BuyVol: int64(w.TotalBuyVolume), SellVol: int64(w.TotalSellVolume),
		BuyVal: int64(math.Round(w.TotalBuyTradedAmount)), SellVal: int64(math.Round(w.TotalSellTradedAmount)),
		Room: int64(w.ForeignerOrderLimitQuantity),
	}, err
}

type wireIndex struct {
	IndexName       string          `json:"indexName"`
	ValueIndexes    float64         `json:"valueIndexes"`
	ChangedValue    float64         `json:"changedValue"`
	ChangedRatio    float64         `json:"changedRatio"`
	PriorValue      float64         `json:"priorValueIndexes"`
	Highest         float64         `json:"highestValueIndexes"`
	Lowest          float64         `json:"lowestValueIndexes"`
	TotalVolume     float64         `json:"totalVolumeTraded"`
	GrossAmount     float64         `json:"grossTradeAmount"`
	Up              int             `json:"fluctuationUpIssueCount"`
	Down            int             `json:"fluctuationDownIssueCount"`
	Steady          int             `json:"fluctuationSteadinessIssueCount"`
	TransactTime    json.RawMessage `json:"transactTime"`
	TransactionTime json.RawMessage `json:"transactionTime"` // REST spelling
}

func (w wireIndex) index() (IndexTick, error) {
	raw := w.TransactTime
	if len(raw) == 0 {
		raw = w.TransactionTime
	}
	t, err := parseTime(raw)
	return IndexTick{
		Code: IndexCode(w.IndexName), Time: t, Value: w.ValueIndexes, Change: w.ChangedValue, Pct: w.ChangedRatio,
		Prior: w.PriorValue, High: w.Highest, Low: w.Lowest,
		TotalVol: int64(w.TotalVolume), TotalVal: bn(w.GrossAmount), Adv: w.Up, Dec: w.Down, Unch: w.Steady,
	}, err
}

type wireBar struct {
	Symbol string          `json:"symbol"`
	Type   string          `json:"type"`
	Res    string          `json:"resolution"`
	Time   json.RawMessage `json:"time"`
	Open   float64         `json:"open"`
	High   float64         `json:"high"`
	Low    float64         `json:"low"`
	Close  float64         `json:"close"`
	Volume json.Number     `json:"volume"` // derivatives send it as a string
}

type wireSecDef struct {
	Symbol  string          `json:"symbol"`
	Basic   float64         `json:"basicPrice"`
	Ceiling float64         `json:"ceilingPrice"`
	Floor   float64         `json:"floorPrice"`
	Time    json.RawMessage `json:"time"`
}

func (w wireSecDef) secdef() (SecDef, error) {
	t, err := parseTime(w.Time)
	return SecDef{Symbol: w.Symbol, Time: t, Ref: price(w.Basic), Ceil: price(w.Ceiling), Floor: price(w.Floor)}, err
}

// DecodeEvent turns a data frame into Trade, Book, Foreign, IndexTick, Bar or
// SecDef. Types we do not use return (nil, nil).
func DecodeEvent(f Frame) (any, error) {
	if f.Control != "" {
		return nil, nil
	}
	switch f.Type {
	case "t", "te":
		var w wireTrade
		if err := json.Unmarshal(f.Raw, &w); err != nil {
			return nil, err
		}
		return w.trade()
	case "q":
		var w wireBook
		if err := json.Unmarshal(f.Raw, &w); err != nil {
			return nil, err
		}
		return w.book()
	case "f":
		var w wireForeign
		if err := json.Unmarshal(f.Raw, &w); err != nil {
			return nil, err
		}
		return w.foreign()
	case "mi":
		var w wireIndex
		if err := json.Unmarshal(f.Raw, &w); err != nil {
			return nil, err
		}
		return w.index()
	case "b", "bc":
		var w wireBar
		d := json.NewDecoder(bytes.NewReader(f.Raw))
		d.UseNumber()
		if err := d.Decode(&w); err != nil {
			return nil, err
		}
		if w.Type != "STOCK" || w.Res != "1" {
			return nil, nil
		}
		t, err := parseTime(w.Time)
		if err != nil {
			return nil, err
		}
		v, _ := w.Volume.Float64()
		return Bar{Symbol: w.Symbol, Start: t, O: price(w.Open), H: price(w.High), L: price(w.Low), C: price(w.Close),
			V: int64(v), Closed: f.Type == "bc"}, nil
	case "sd":
		var w wireSecDef
		if err := json.Unmarshal(f.Raw, &w); err != nil {
			return nil, err
		}
		return w.secdef()
	}
	return nil, nil
}

var errEmpty = errors.New("realtime: empty response")
