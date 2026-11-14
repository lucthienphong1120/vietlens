package realtime

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

func restFixture(t *testing.T) map[string]json.RawMessage {
	t.Helper()
	b, err := os.ReadFile("testdata/rest_latest.json")
	if err != nil {
		t.Fatal(err)
	}
	var m map[string]json.RawMessage
	if err := json.Unmarshal(b, &m); err != nil {
		t.Fatal(err)
	}
	return m
}

var sigRe = regexp.MustCompile(`^Signature keyId="key",algorithm="hmac-sha256",headers="\(request-target\) date",signature="([^"]+)",nonce="([0-9a-f]{32})"$`)

// fakeDNSE recomputes the HTTP signature like the DNSE gateway and serves the fixture.
func fakeDNSE(t *testing.T) (*httptest.Server, *[]string) {
	fx := restFixture(t)
	var mu sync.Mutex
	var paths []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		paths = append(paths, r.URL.RequestURI())
		mu.Unlock()
		m := sigRe.FindStringSubmatch(r.Header.Get("X-Signature"))
		date := r.Header.Get("Date")
		if m == nil || r.Header.Get("x-api-key") != "key" || r.Header.Get("version") == "" || date == "" {
			w.WriteHeader(400)
			_, _ = w.Write([]byte(`{"status":"error","code":"OA-400"}`))
			return
		}
		mac := hmac.New(sha256.New, []byte("secret"))
		mac.Write([]byte("(request-target): get " + r.URL.Path + "\ndate: " + date + "\nnonce: " + m[2]))
		want := base64.StdEncoding.EncodeToString(mac.Sum(nil))
		want = strings.NewReplacer("+", "%2B", "/", "%2F", "=", "%3D").Replace(want)
		if m[1] != want {
			w.WriteHeader(400)
			_, _ = w.Write([]byte(`{"status":"error","code":"OA-400"}`))
			return
		}
		// Live quirks (08/11/2026): windowed endpoints need from/to in one VN date
		// (market-index: "from and to must be in the same date"; foreign: ≤ 24 h),
		// and only Friday 06/11 has records.
		if strings.HasSuffix(r.URL.Path, "/market-index") || strings.HasSuffix(r.URL.Path, "/foreign-trading") {
			from, err1 := strconv.ParseInt(r.URL.Query().Get("from"), 10, 64)
			to, err2 := strconv.ParseInt(r.URL.Query().Get("to"), 10, 64)
			fd, td := time.Unix(from, 0).In(VN).Format(time.DateOnly), time.Unix(to, 0).In(VN).Format(time.DateOnly)
			if err1 != nil || err2 != nil || fd != td {
				w.WriteHeader(400)
				_, _ = w.Write([]byte(`{"errorCode":400,"message":"from and to must be in the same date"}`))
				return
			}
			if fd != "2026-11-06" {
				_, _ = w.Write([]byte(`{"marketIndices":[],"foreigners":[],"nextPageToken":null}`))
				return
			}
		}
		switch {
		case strings.HasSuffix(r.URL.Path, "/quotes/latest"):
			_, _ = w.Write(fx["quote"])
		case strings.HasSuffix(r.URL.Path, "/trades/latest"):
			_, _ = w.Write(fx["trade"])
		case strings.HasSuffix(r.URL.Path, "/secdef"):
			_, _ = w.Write(fx["secdef"])
		case strings.HasSuffix(r.URL.Path, "/market-index"):
			_, _ = w.Write(fx["index"])
		case strings.HasSuffix(r.URL.Path, "/foreign-trading"):
			_, _ = w.Write(fx["foreign"])
		default:
			w.WriteHeader(404)
		}
	}))
	t.Cleanup(srv.Close)
	return srv, &paths
}

func TestRESTSignsAndMapsLatest(t *testing.T) {
	srv, paths := fakeDNSE(t)
	r := NewREST("key", "secret")
	r.Base = srv.URL
	r.Limit = 1000 // req/s: no throttling in tests
	ctx := context.Background()

	b, err := r.LatestQuote(ctx, "HPG")
	if err != nil {
		t.Fatal(err)
	}
	if b.Symbol != "HPG" || len(b.Bid) != 3 || b.Bid[0] != (Level{P: 21150, V: 1104000}) {
		t.Errorf("quote %+v", b)
	}
	tr, err := r.LatestTrade(ctx, "HPG")
	if err != nil {
		t.Fatal(err)
	}
	if tr.Price != 21200 || tr.Qty != 4000 || tr.TotalVol != 22105200 || tr.TotalVal != 468685315000 ||
		!tr.Time.Equal(time.Date(2026, 11, 6, 7, 45, 3, 408000000, time.UTC)) {
		t.Errorf("trade %+v", tr)
	}
	sd, err := r.SecDef(ctx, "HPG")
	if err != nil || sd.Ref != 21200 || sd.Ceil != 22650 || sd.Floor != 19750 {
		t.Errorf("secdef %+v %v", sd, err)
	}
	ix, err := r.LatestIndex(ctx, "HNXINDEX", time.Date(2026, 11, 8, 12, 0, 0, 0, time.UTC))
	if err != nil || ix.Code != "VNINDEX" || ix.Value != 1725.36 {
		// the fixture always answers VNINDEX; the request must still ask DNSE for "HNX"
		t.Errorf("index %+v %v", ix, err)
	}
	f, err := r.LatestForeign(ctx, "HPG", time.Date(2026, 11, 8, 12, 0, 0, 0, time.UTC))
	if err != nil || f.BuyVol != 1940683 || f.Room != 2288039792 {
		t.Errorf("foreign %+v %v", f, err)
	}

	joined := strings.Join(*paths, "\n")
	for _, want := range []string{"/price/HPG/quotes/latest?boardId=G1", "/price/HPG/trades/latest?boardId=G1", "/price/HPG/secdef?boardId=G1", "/price/HNX/market-index?", "/price/HPG/foreign-trading?"} {
		if !strings.Contains(joined, want) {
			t.Errorf("no request %q in\n%s", want, joined)
		}
	}
	if strings.Contains(joined, "market-index") && !strings.Contains(joined, "from=") {
		t.Error("market-index needs from/to (live quirk: 400 missing timestamp param 'from')")
	}
}

func TestRESTErrorStatus(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(429)
	}))
	defer srv.Close()
	r := NewREST("key", "secret")
	r.Base = srv.URL
	r.Limit = 1000
	if _, err := r.LatestQuote(context.Background(), "HPG"); err == nil {
		t.Fatal("429 must be an error")
	}
}

// Bootstrap/poll: one pass over the symbols emits secdef, book and trade for each.
func TestPollerEmitsPerSymbol(t *testing.T) {
	srv, _ := fakeDNSE(t)
	r := NewREST("key", "secret")
	r.Base = srv.URL
	r.Limit = 1000
	var mu sync.Mutex
	got := map[string]int{}
	p := &Poller{REST: r, Emit: func(ev any) {
		mu.Lock()
		defer mu.Unlock()
		switch ev.(type) {
		case Book:
			got["book"]++
		case Trade:
			got["trade"]++
		case SecDef:
			got["secdef"]++
		case Foreign:
			got["foreign"]++
		}
	}}
	n, err := p.Once(context.Background(), []string{"HPG", "HPG"}, true, time.Date(2026, 11, 8, 12, 0, 0, 0, time.UTC))
	if err != nil {
		t.Fatal(err)
	}
	if n != 2 || got["book"] != 2 || got["trade"] != 2 || got["secdef"] != 2 || got["foreign"] != 2 {
		t.Errorf("polled %d, events %v", n, got)
	}
}
