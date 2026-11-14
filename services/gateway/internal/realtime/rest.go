package realtime

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	RESTBase   = "https://openapi.dnse.com.vn"
	APIVersion = "2026-07-23"
)

// REST is a signed DNSE OpenAPI client for market data (docs/08 §1.2–1.3).
// It backs the fallback poller and the outside-hours bootstrap.
type REST struct {
	Key, Secret string
	Base        string
	HTTP        *http.Client
	Limit       float64 // requests per second (quotes/trades allow 10k/h ≈ 2.7/s)

	now  func() time.Time
	mu   sync.Mutex
	next time.Time
}

func NewREST(key, secret string) *REST {
	return &REST{Key: key, Secret: secret, Base: RESTBase, HTTP: &http.Client{Timeout: 10 * time.Second}, Limit: 2, now: time.Now}
}

// SignREST signs "(request-target): get <path>\ndate: <date>\nnonce: <nonce>"
// and escapes only + / = of the base64 result, as the DNSE gateway expects.
func SignREST(secret, method, path, date, nonce string) string {
	m := hmac.New(sha256.New, []byte(secret))
	m.Write([]byte("(request-target): " + strings.ToLower(method) + " " + path + "\ndate: " + date + "\nnonce: " + nonce))
	return strings.NewReplacer("+", "%2B", "/", "%2F", "=", "%3D").Replace(base64.StdEncoding.EncodeToString(m.Sum(nil)))
}

// newNonce is a uuid4-style 32-char hex string. Live quirk: a shorter hex nonce gets OA-400.
func newNonce() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func (r *REST) wait(ctx context.Context) error {
	if r.Limit <= 0 {
		return nil
	}
	r.mu.Lock()
	now := time.Now()
	at := r.next
	if at.Before(now) {
		at = now
	}
	r.next = at.Add(time.Duration(float64(time.Second) / r.Limit))
	r.mu.Unlock()
	if d := time.Until(at); d > 0 {
		t := time.NewTimer(d)
		defer t.Stop()
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-t.C:
		}
	}
	return nil
}

func (r *REST) get(ctx context.Context, path string, q url.Values, out any) error {
	if err := r.wait(ctx); err != nil {
		return err
	}
	u := r.Base + path
	if len(q) > 0 {
		u += "?" + q.Encode()
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return err
	}
	date := r.now().UTC().Format("Mon, 02 Jan 2006 15:04:05 -0700")
	nonce := newNonce()
	req.Header.Set("Date", date)
	req.Header.Set("x-api-key", r.Key)
	req.Header.Set("version", APIVersion)
	req.Header.Set("X-Signature", fmt.Sprintf(`Signature keyId="%s",algorithm="hmac-sha256",headers="(request-target) date",signature="%s",nonce="%s"`,
		r.Key, SignREST(r.Secret, http.MethodGet, path, date, nonce), nonce))
	resp, err := r.HTTP.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return err
	}
	if resp.StatusCode != http.StatusOK {
		// The body is DNSE's error JSON; it never contains our credentials.
		return fmt.Errorf("dnse %s: HTTP %d: %.200s", path, resp.StatusCode, body)
	}
	return json.Unmarshal(body, out)
}

func board() url.Values { return url.Values{"boardId": {Board}} }

// dayWindow is one Vietnam calendar day, `back` days before now's (capped at now).
// Live quirks (08/11/2026): market-index and foreign-trading need from/to;
// market-index wants both in the same VN date, foreign-trading at most 24 h.
func dayWindow(now time.Time, back int) url.Values {
	d := now.In(VN)
	start := time.Date(d.Year(), d.Month(), d.Day(), 0, 0, 0, 0, VN).AddDate(0, 0, -back)
	end := start.AddDate(0, 0, 1).Add(-time.Second)
	if end.After(now) {
		end = now
	}
	return url.Values{"from": {strconv.FormatInt(start.Unix(), 10)}, "to": {strconv.FormatInt(end.Unix(), 10)},
		"limit": {"1"}, "order": {"DESC"}}
}

// lookBack is how many days latest-by-window calls walk back (weekends, Tết).
const lookBack = 10

// latestByDay queries day windows from today backwards until fetch reports a record.
func latestByDay(ctx context.Context, now time.Time, fetch func(url.Values) (bool, error)) error {
	for back := 0; back < lookBack; back++ {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		ok, err := fetch(dayWindow(now, back))
		if err != nil {
			return err
		}
		if ok {
			return nil
		}
	}
	return errEmpty
}

func (r *REST) LatestQuote(ctx context.Context, sym string) (Book, error) {
	var w struct {
		Quotes []wireBook `json:"quotes"`
	}
	if err := r.get(ctx, "/price/"+url.PathEscape(sym)+"/quotes/latest", board(), &w); err != nil {
		return Book{}, err
	}
	if len(w.Quotes) == 0 {
		return Book{}, errEmpty
	}
	return w.Quotes[0].book()
}

func (r *REST) LatestTrade(ctx context.Context, sym string) (Trade, error) {
	var w struct {
		Trades []wireTrade `json:"trades"`
	}
	if err := r.get(ctx, "/price/"+url.PathEscape(sym)+"/trades/latest", board(), &w); err != nil {
		return Trade{}, err
	}
	if len(w.Trades) == 0 {
		return Trade{}, errEmpty
	}
	return w.Trades[0].trade()
}

func (r *REST) SecDef(ctx context.Context, sym string) (SecDef, error) {
	var w []wireSecDef
	if err := r.get(ctx, "/price/"+url.PathEscape(sym)+"/secdef", board(), &w); err != nil {
		return SecDef{}, err
	}
	if len(w) == 0 {
		return SecDef{}, errEmpty
	}
	return w[0].secdef()
}

// LatestIndex takes our index code (HNXINDEX) and asks DNSE for its name (HNX).
func (r *REST) LatestIndex(ctx context.Context, code string, now time.Time) (IndexTick, error) {
	var w struct {
		MarketIndices []wireIndex `json:"marketIndices"`
	}
	err := latestByDay(ctx, now, func(q url.Values) (bool, error) {
		err := r.get(ctx, "/price/"+url.PathEscape(DNSEIndex(code))+"/market-index", q, &w)
		return len(w.MarketIndices) > 0, err
	})
	if err != nil {
		return IndexTick{}, err
	}
	return w.MarketIndices[0].index()
}

func (r *REST) LatestForeign(ctx context.Context, sym string, now time.Time) (Foreign, error) {
	var w struct {
		Foreigners []wireForeign `json:"foreigners"`
	}
	err := latestByDay(ctx, now, func(q url.Values) (bool, error) {
		q.Set("boardId", Board)
		err := r.get(ctx, "/price/"+url.PathEscape(sym)+"/foreign-trading", q, &w)
		return len(w.Foreigners) > 0, err
	})
	if err != nil {
		return Foreign{}, err
	}
	return w.Foreigners[0].foreign()
}

// Poller fetches snapshots over REST for symbols the stream does not cover
// (outside the cap, or while every stream is down) and for the bootstrap.
type Poller struct {
	REST *REST
	Emit func(any)
}

// Once polls each symbol once (secdef too when withSecDef) and returns how many
// symbols produced at least one event. Per-symbol errors are skipped; it fails
// only when nothing at all came back (no-zero-output-success).
func (p *Poller) Once(ctx context.Context, symbols []string, withSecDef bool, now time.Time) (int, error) {
	ok := 0
	var last error
	for _, s := range symbols {
		if ctx.Err() != nil {
			return ok, ctx.Err()
		}
		got := false
		if withSecDef {
			if sd, err := p.REST.SecDef(ctx, s); err == nil {
				p.Emit(sd)
				got = true
			} else {
				last = err
			}
		}
		if b, err := p.REST.LatestQuote(ctx, s); err == nil {
			p.Emit(b)
			got = true
		} else {
			last = err
		}
		if t, err := p.REST.LatestTrade(ctx, s); err == nil {
			p.Emit(t)
			got = true
		} else {
			last = err
		}
		if f, err := p.REST.LatestForeign(ctx, s, now); err == nil {
			p.Emit(f)
			got = true
		} else {
			last = err
		}
		if got {
			ok++
		}
	}
	if ok == 0 && len(symbols) > 0 {
		return 0, fmt.Errorf("realtime: poll got nothing for %d symbols: %w", len(symbols), last)
	}
	return ok, nil
}

// SecDefs fetches today's reference/ceiling/floor for each symbol (secdef allows ~1k/h).
// Failed symbols are reported in the error; State retries them after SecDefRetry.
func (p *Poller) SecDefs(ctx context.Context, symbols []string) (int, error) {
	ok := 0
	var failed []string
	var last error
	for _, s := range symbols {
		sd, err := p.REST.SecDef(ctx, s)
		if err != nil {
			failed, last = append(failed, s), err
			continue
		}
		p.Emit(sd)
		ok++
	}
	if len(failed) > 0 {
		return ok, fmt.Errorf("realtime: secdef failed for %d of %d symbols (e.g. %s): %w", len(failed), len(symbols), failed[0], last)
	}
	return ok, nil
}

// Indices polls every index once.
func (p *Poller) Indices(ctx context.Context, now time.Time) (int, error) {
	ok := 0
	var last error
	for _, c := range Indices {
		ix, err := p.REST.LatestIndex(ctx, c, now)
		if err != nil {
			last = err
			continue
		}
		ix.Code = c // DNSE answers with its own name
		p.Emit(ix)
		ok++
	}
	if ok == 0 {
		return 0, fmt.Errorf("realtime: no index came back: %w", last)
	}
	return ok, nil
}
