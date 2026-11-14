package realtime

import (
	"bufio"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"strconv"
	"testing"
	"time"
)

// lines reads a JSONL fixture recorded from DNSE (testdata/).
func lines(t *testing.T, path string) [][]byte {
	t.Helper()
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	var out [][]byte
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 1<<20), 1<<20)
	for sc.Scan() {
		if b := sc.Bytes(); len(b) > 0 {
			out = append(out, append([]byte(nil), b...))
		}
	}
	return out
}

func dataFrame(t *testing.T, typ, symbol string) Frame {
	t.Helper()
	for _, l := range lines(t, "testdata/ws_data.jsonl") {
		f, err := ParseFrame(l)
		if err != nil {
			t.Fatal(err)
		}
		var probe struct {
			Symbol    string `json:"symbol"`
			IndexName string `json:"indexName"`
		}
		_ = json.Unmarshal(l, &probe)
		if f.Type == typ && (symbol == "" || probe.Symbol == symbol || probe.IndexName == symbol) {
			return f
		}
	}
	t.Fatalf("no %s frame for %q in fixture", typ, symbol)
	return Frame{}
}

func TestDNSEAuthSignature(t *testing.T) {
	now := time.Unix(1750000000, 123456000)
	b, err := AuthMessage("key", "secret", now)
	if err != nil {
		t.Fatal(err)
	}
	var m struct {
		Action    string `json:"action"`
		APIKey    string `json:"api_key"`
		Signature string `json:"signature"`
		Timestamp int64  `json:"timestamp"`
		Nonce     string `json:"nonce"`
	}
	if err := json.Unmarshal(b, &m); err != nil {
		t.Fatal(err)
	}
	if m.Action != "auth" || m.APIKey != "key" || m.Timestamp != 1750000000 || m.Nonce != "1750000000123456" {
		t.Fatalf("auth message: %+v", m)
	}
	mac := hmac.New(sha256.New, []byte("secret"))
	mac.Write([]byte("key:1750000000:1750000000123456"))
	if want := hex.EncodeToString(mac.Sum(nil)); m.Signature != want {
		t.Fatalf("signature %s, want %s", m.Signature, want)
	}
}

func TestDNSEControlFrames(t *testing.T) {
	ls := lines(t, "testdata/ws_session.jsonl")
	want := []string{"welcome", "auth_success", "ping", "subscribed", "subscribed", "subscribed", "error", "connection_expired"}
	for i, l := range ls {
		f, err := ParseFrame(l)
		if err != nil {
			t.Fatal(err)
		}
		if f.Control != want[i] {
			t.Errorf("line %d: control %q, want %q", i, f.Control, want[i])
		}
	}
	ping, _ := ParseFrame(ls[2])
	if ping.Timestamp != 1794149230558 {
		t.Errorf("ping timestamp %d", ping.Timestamp)
	}
	var pong struct {
		Action    string `json:"action"`
		Timestamp int64  `json:"timestamp"`
	}
	_ = json.Unmarshal(PongMessage(ping.Timestamp), &pong)
	if pong.Action != "pong" || pong.Timestamp != 1794149230558 {
		t.Errorf("pong %+v", pong)
	}
	errf, _ := ParseFrame(ls[6])
	if errf.Code != "SUBSCRIBE_FAILED" || CapFromError(errf.Message) != 200 {
		t.Errorf("error frame %+v cap %d", errf, CapFromError(errf.Message))
	}
	if CapFromError("authentication failed") != 0 {
		t.Error("cap from unrelated error")
	}
}

// estimated_market_index carries both `action` and `T`: it is data, not control.
func TestDNSEClassifiesEMIAsData(t *testing.T) {
	f := dataFrame(t, "emi", "")
	if f.Control != "" {
		t.Fatalf("emi classified as control %q", f.Control)
	}
	ev, err := DecodeEvent(f)
	if err != nil || ev != nil {
		t.Fatalf("emi should be ignored, got %#v, %v", ev, err)
	}
}

// Live quirk (08/11/2026): trade totals and book quantities come in 10-share units
// and trade grossTradeAmount in billion đồng; VCI/ohlc 1D agree only after ×10 / ×1e9.
func TestDNSETradeUnits(t *testing.T) {
	ev, err := DecodeEvent(dataFrame(t, "t", "HPG"))
	if err != nil {
		t.Fatal(err)
	}
	tr, ok := ev.(Trade)
	if !ok {
		t.Fatalf("got %T", ev)
	}
	if tr.Symbol != "HPG" || tr.Price != 21200 || tr.Qty != 400 || tr.Open != 21150 || tr.High != 21400 || tr.Low != 21050 {
		t.Errorf("trade prices: %+v", tr)
	}
	if tr.TotalVol != 22105200 || tr.TotalVal != 468685315000 {
		t.Errorf("trade totals vol=%d val=%d, want 22105200 / 468685315000", tr.TotalVol, tr.TotalVal)
	}
	if want := time.Date(2026, 11, 6, 7, 45, 3, 408000000, time.UTC); !tr.Time.Equal(want) {
		t.Errorf("time %v, want %v", tr.Time, want)
	}
	te, err := DecodeEvent(dataFrame(t, "te", "HPG"))
	if err != nil || te.(Trade).TotalVol != 22105200 {
		t.Errorf("trade_extra decode: %#v %v", te, err)
	}
}

func TestDNSEBookUnits(t *testing.T) {
	ev, err := DecodeEvent(dataFrame(t, "q", "HPG"))
	if err != nil {
		t.Fatal(err)
	}
	b := ev.(Book)
	if len(b.Bid) != 3 || len(b.Ask) != 3 {
		t.Fatalf("HOSE book levels %d/%d", len(b.Bid), len(b.Ask))
	}
	if b.Bid[0] != (Level{P: 21150, V: 1104000}) || b.Ask[2] != (Level{P: 21300, V: 90800}) {
		t.Errorf("HPG book %+v", b)
	}
	ev, _ = DecodeEvent(dataFrame(t, "q", "SHS"))
	s := ev.(Book)
	if len(s.Bid) != 10 || len(s.Ask) != 10 || s.Bid[0] != (Level{P: 13400, V: 407600}) {
		t.Errorf("HNX book %+v", s)
	}
	// REST/string time is Vietnam local time.
	if want := time.Date(2026, 11, 6, 7, 45, 1, 234000000, time.UTC); !s.Time.Equal(want) {
		t.Errorf("string time %v, want %v", s.Time, want)
	}
}

func TestDNSEForeignIndexBarSecDef(t *testing.T) {
	ev, _ := DecodeEvent(dataFrame(t, "f", "HPG"))
	f := ev.(Foreign)
	if f.BuyVol != 1940683 || f.SellVol != 3219206 || f.BuyVal != 41238945600 || f.SellVal != 68317201950 || f.Room != 2288039792 {
		t.Errorf("foreign %+v", f)
	}

	ev, _ = DecodeEvent(dataFrame(t, "mi", "VNINDEX"))
	ix := ev.(IndexTick)
	if ix.Code != "VNINDEX" || ix.Value != 1725.36 || ix.Pct != -0.88 || ix.Adv != 99 || ix.Dec != 206 || ix.Unch != 55 {
		t.Errorf("index %+v", ix)
	}
	if ix.Change < -15.371 || ix.Change > -15.369 || ix.TotalVol != 984184812 || ix.TotalVal != 18799442969401 {
		t.Errorf("index totals %+v", ix)
	}
	ev, _ = DecodeEvent(dataFrame(t, "mi", "HNX"))
	if c := ev.(IndexTick).Code; c != "HNXINDEX" {
		t.Errorf("HNX mapped to %q", c)
	}

	ev, _ = DecodeEvent(dataFrame(t, "b", "HPG"))
	bar := ev.(Bar)
	if bar.Symbol != "HPG" || bar.O != 21200 || bar.H != 21250 || bar.C != 21200 || bar.V != 139820 ||
		!bar.Start.Equal(time.Unix(1793951040, 0)) || bar.Closed {
		t.Errorf("bar %+v", bar)
	}
	ev, _ = DecodeEvent(dataFrame(t, "bc", "HPG"))
	if !ev.(Bar).Closed {
		t.Error("ohlc_closed not marked closed")
	}
	// Index bars are not stock bars: ohlcv_1m holds stocks only.
	if ev, _ := DecodeEvent(dataFrame(t, "b", "VNINDEX")); ev != nil {
		t.Errorf("index bar decoded as %#v", ev)
	}

	ev, _ = DecodeEvent(dataFrame(t, "sd", "HPG"))
	sd := ev.(SecDef)
	if sd.Symbol != "HPG" || sd.Ref != 21200 || sd.Ceil != 22650 || sd.Floor != 19750 {
		t.Errorf("secdef %+v", sd)
	}
}

func TestDNSEIndexCodes(t *testing.T) {
	for dn, ours := range map[string]string{"VNINDEX": "VNINDEX", "VN30": "VN30", "HNX": "HNXINDEX", "HNX30": "HNX30", "UPCOM": "UPCOMINDEX"} {
		if got := IndexCode(dn); got != ours {
			t.Errorf("IndexCode(%s)=%s", dn, got)
		}
		if got := DNSEIndex(ours); got != dn {
			t.Errorf("DNSEIndex(%s)=%s", ours, got)
		}
	}
	if len(Indices) != 5 {
		t.Errorf("Indices = %v", Indices)
	}
}

func TestDNSETimeFormats(t *testing.T) {
	want := time.Date(2026, 11, 6, 7, 45, 3, 0, time.UTC)
	for _, raw := range []string{
		`{"Seconds":` + strconv.FormatInt(want.Unix(), 10) + `,"Nanos":0}`,
		`"2026-11-06 14:45:03"`,
		`"2026-11-06T07:45:03Z"`,
		strconv.FormatInt(want.Unix(), 10),
	} {
		got, err := parseTime(json.RawMessage(raw))
		if err != nil || !got.Equal(want) {
			t.Errorf("parseTime(%s) = %v, %v", raw, got, err)
		}
	}
}

func TestDNSEChannelsAndSubscribe(t *testing.T) {
	if got := Channel("tick", "G1"); got != "tick.G1.json" {
		t.Errorf("Channel = %s", got)
	}
	var m struct {
		Action   string `json:"action"`
		Channels []struct {
			Name    string   `json:"name"`
			Symbols []string `json:"symbols"`
		} `json:"channels"`
	}
	_ = json.Unmarshal(SubscribeMessage("subscribe", []Sub{{Channel: "market_index.VNINDEX.json"}, {Channel: "tick.G1.json", Symbols: []string{"HPG"}}}), &m)
	if m.Action != "subscribe" || len(m.Channels) != 2 || m.Channels[0].Symbols == nil || m.Channels[1].Symbols[0] != "HPG" {
		t.Errorf("subscribe message %+v (index channels need symbols: [])", m)
	}
	subs := StockSubs([]string{"HPG", "SHS"})
	if len(subs) != StockChannels || subs[0].Channel != "tick.G1.json" || len(subs[0].Symbols) != 2 {
		t.Errorf("StockSubs %+v", subs)
	}
}

// Live regression (Mon 09/11/2026 10:58, morning session): WS top_price levels carry
// "qtty", not "quantity" as in the docs and REST. Every frame recorded must decode
// with non-zero prices and book volumes.
func TestDNSELiveFrames(t *testing.T) {
	counts := map[string]int{}
	for _, l := range lines(t, "testdata/ws_live_20261109.jsonl") {
		f, err := ParseFrame(l)
		if err != nil {
			t.Fatal(err)
		}
		ev, err := DecodeEvent(f)
		if err != nil {
			t.Fatalf("%s: %v", f.Type, err)
		}
		switch e := ev.(type) {
		case Book:
			counts["q"]++
			if len(e.Bid) == 0 || e.Bid[0].V == 0 || e.Ask[0].V == 0 || e.Time.IsZero() {
				t.Fatalf("book without volumes/time: %+v", e)
			}
		case Trade:
			counts["t"]++
			if e.Price == 0 || e.TotalVol == 0 || e.Time.IsZero() {
				t.Fatalf("trade %+v", e)
			}
		case IndexTick:
			counts["mi"]++
			if e.Code != "VNINDEX" || e.Value == 0 || e.Time.IsZero() {
				t.Fatalf("index %+v", e)
			}
		case Bar:
			counts["b"]++
			if e.C == 0 || e.V == 0 {
				t.Fatalf("bar %+v", e)
			}
		}
	}
	for _, k := range []string{"q", "t", "mi", "b"} {
		if counts[k] == 0 {
			t.Errorf("no %s frame decoded: %v", k, counts)
		}
	}
}
