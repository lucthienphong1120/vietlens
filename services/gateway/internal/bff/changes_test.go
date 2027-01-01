package bff

import (
	"errors"
	"fmt"
	"math/rand"
	"strings"
	"testing"

	"github.com/horsemoon/gateway/internal/domain"
	"github.com/horsemoon/gateway/internal/entitlement"
	"github.com/horsemoon/gateway/internal/store"
)

func TestOverviewChanges(t *testing.T) {
	type wire struct {
		Changes *changesView `json:"changes"`
	}
	h, s := setupMarket(t, &fakeMarket{})
	for _, tier := range []entitlement.Tier{entitlement.Free, entitlement.Max} {
		_, body := raw(t, h, s, tier, "/internal/v1/overview")
		c := decode[envelope[wire]](t, body).Data.Changes
		if c == nil || c.D != "2026-11-06" || len(c.Rows) != 2 {
			t.Fatalf("%s: %+v", tier, c)
		}
		if r := c.Rows[0]; r.Symbol != "HPG" || *r.From != "watch" || r.To != "early" || *r.Breakout != "confirmed" || r.Price != 28.45 || r.Change != 1.97 {
			t.Errorf("%s first row: %+v", tier, r)
		}
		if r := c.Rows[1]; r.Symbol != "VNM" || r.Breakout != nil {
			t.Errorf("%s second row: %+v", tier, r)
		}
	}
	h, s = setupMarket(t, &fakeMarket{changesErr: errors.New("boom")})
	code, body := raw(t, h, s, entitlement.Max, "/internal/v1/overview")
	if m := decode[envelope[wire]](t, body).Meta.Missing; code != 200 || len(m) != 1 || m[0] != "changes" || !strings.Contains(body, `"changes":null`) {
		t.Errorf("a failed block must not take the page down: %d %v", code, m)
	}
}

// Conditions of the order, on random days:
//   - every change of a known symbol is listed once, none is invented;
//   - improved, then breakout only, then worsened;
//   - improved: best conclusion first; worsened: highest lost conclusion first;
//   - ties: more money traded first.
func TestToChangesOrder(t *testing.T) {
	rng := rand.New(rand.NewSource(1))
	keys := domain.Verdicts()
	seen := map[int]bool{}
	for range 500 {
		var rows []rowView
		ch := &store.ChangesRow{D: d2}
		turn := map[string]float64{}
		for i := range rng.Intn(12) {
			sym := fmt.Sprintf("S%02d", i)
			turn[sym] = float64(rng.Intn(3))
			rows = append(rows, rowView{Symbol: sym, turnover: turn[sym]})
			r := store.ChangeRow{Symbol: sym, Verdict: string(keys[rng.Intn(5)])}
			if f := string(keys[rng.Intn(5)]); f != r.Verdict {
				r.From = f
			} else {
				r.Breakout = ptr(rng.Intn(2) == 0)
			}
			ch.Rows = append(ch.Rows, r)
		}
		rng.Shuffle(len(ch.Rows), func(i, j int) { ch.Rows[i], ch.Rows[j] = ch.Rows[j], ch.Rows[i] })
		got := toChanges(ch, rows).Rows
		if len(got) != len(ch.Rows) {
			t.Fatalf("got %d rows, want %d", len(got), len(ch.Rows))
		}
		key := func(c changeView) [3]float64 { // smaller comes first
			to := domain.Verdict(c.To).Rank()
			switch {
			case c.From == nil:
				return [3]float64{1, 0, -turn[c.Symbol]}
			case to > domain.Verdict(*c.From).Rank():
				return [3]float64{0, -float64(to), -turn[c.Symbol]}
			}
			return [3]float64{2, -float64(domain.Verdict(*c.From).Rank()), -turn[c.Symbol]}
		}
		uniq := map[string]bool{}
		for i, c := range got {
			uniq[c.Symbol] = true
			k := key(c)
			seen[int(k[0])] = true
			if i == 0 {
				continue
			}
			p := key(got[i-1])
			for n := range k {
				if p[n] != k[n] {
					if p[n] > k[n] {
						t.Fatalf("order: %+v before %+v", got[i-1], c)
					}
					break
				}
			}
		}
		if len(uniq) != len(got) {
			t.Fatal("a symbol is listed twice")
		}
	}
	if len(seen) != 3 {
		t.Fatalf("groups covered: %v", seen)
	}
}
