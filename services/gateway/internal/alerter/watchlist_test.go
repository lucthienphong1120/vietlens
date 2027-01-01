package alerter

import (
	"context"
	"fmt"
	"math/rand"
	"os"
	"strings"
	"testing"
	"time"
)

// One alert for the whole watchlist. What must always hold:
//
//  1. At most one message per session, and only when a followed symbol changed.
//  2. It is sent after the evening re-score (19:30), so it lists the final conclusions: nothing
//     that was reverted, nothing missing.
//  3. Changes from before the rule existed, or on data that is behind, never fire.
//  4. A symbol without a previous conclusion, or not scored that session, is not listed.

func TestWatchlistMessage(t *testing.T) {
	rule := Rule{Kind: "verdict", Target: Watchlist, CreatedAt: at(5, 9)}
	f := Facts{DataDate: day(6), Changes: []VerdictChange{
		{"VNM", "entry", "out"}, {"FPT", "watch", "early"}, {"ACB", "watch", "early"}, {"HPG", "watch", "entry"},
		{"BAD", "", "early"}, {"ODD", "new_kind", "early"}, {"SAM", "watch", "watch"},
	}}
	evening := at(6, 20)
	hit, ok := Evaluate(rule, f, evening)
	if !ok || hit.Title != "Watchlist: 4 mã đổi kết luận" {
		t.Errorf("title %q %v", hit.Title, ok)
	}
	want := "ACB: Quan sát → Mua sớm;\nFPT: Quan sát → Mua sớm;\nHPG: Quan sát → Chờ điểm mua;\nVNM: Chờ điểm mua → Đứng ngoài.\n" +
		"Dữ liệu phiên 06/11/2026. Không phải khuyến nghị đầu tư."
	if hit.Body != want {
		t.Errorf("body\n%s\nwant\n%s", hit.Body, want)
	}
	for _, c := range []struct {
		name string
		f    Facts
		now  time.Time
		want bool
	}{
		{"before the evening re-score", f, at(6, 19).Add(29 * time.Minute), false},
		{"from 19:30", f, at(6, 19).Add(30 * time.Minute), true},
		{"next morning", f, at(7, 2), true},
		{"nothing changed", Facts{DataDate: day(6)}, evening, false},
		{"only unusable changes", Facts{DataDate: day(6), Changes: f.Changes[4:]}, evening, false},
	} {
		if _, ok := Evaluate(rule, c.f, c.now); ok != c.want {
			t.Errorf("%s: fires = %v, want %v", c.name, ok, c.want)
		}
	}

	many := Facts{DataDate: day(6)}
	for i := range 500 {
		many.Changes = append(many.Changes, VerdictChange{fmt.Sprintf("S%03d", i), "pullback", "entry"})
	}
	hit, _ = Evaluate(rule, many, evening)
	if !strings.Contains(hit.Body, "và 480 mã khác") || strings.Count(hit.Body, "→") != 20 || len(hit.Body) > 2000 {
		t.Errorf("long list: %d bytes\n%s", len(hit.Body), hit.Body)
	}
}

// watchStore scores each weekday twice, at 17:00 and at 19:00, the second time with changes.
type watchStore struct {
	simStore
	first, final map[int]map[string]string // dayKey → symbol → verdict
	bodies       []string
}

func (s *watchStore) Facts(context.Context, Rule) (Facts, error) {
	var f Facts
	var prev map[string]string
	for _, d := range s.days {
		k := dayKey(d, time.UTC)
		a, ok := s.arrives[k]
		if !ok || a.After(s.now) {
			continue
		}
		cur := s.first[k]
		if !a.Add(2 * time.Hour).After(s.now) {
			cur = s.final[k]
		}
		f = Facts{DataDate: d}
		for sym, v := range cur {
			if p := prev[sym]; p != "" && p != v {
				f.Changes = append(f.Changes, VerdictChange{sym, p, v})
			}
		}
		prev = cur
	}
	return f, nil
}

func (s *watchStore) InsertDelivery(ctx context.Context, d Delivery) (int64, error) {
	if d.Channel == "inapp" {
		s.bodies = append(s.bodies, d.Body)
	}
	return s.simStore.InsertDelivery(ctx, d)
}

func TestWatchlistToldOncePerSession(t *testing.T) {
	rng := rand.New(rand.NewSource(20270101))
	keys := []string{"early", "entry", "pullback", "watch", "out"}
	syms := []string{"AAA", "BBB", "CCC"}
	told, quiet, reverted := 0, 0, 0
	for run := range 150 {
		s := &watchStore{first: map[int]map[string]string{}, final: map[int]map[string]string{}}
		s.trading, s.arrives = map[int]bool{}, map[int]time.Time{}
		rc := newRule(false, Prefs{})
		rc.Kind, rc.Target, rc.Value = "verdict", Watchlist, nil
		rc.CreatedAt = time.Date(2026, 11, 2+rng.Intn(5), rng.Intn(24), 0, 0, 0, vn)
		s.rules = []RuleCtx{rc}
		want := map[int]map[string]string{} // dayKey → symbol → "from>to"
		prev := map[string]string{}
		for i := range 21 {
			d := time.Date(2026, 11, 2+i, 0, 0, 0, 0, time.UTC)
			s.days = append(s.days, d)
			if wd := d.Weekday(); wd == time.Saturday || wd == time.Sunday {
				continue
			}
			k := dayKey(d, time.UTC)
			s.trading[k], s.arrives[k] = true, time.Date(2026, 11, 2+i, 17, 0, 0, 0, vn)
			s.first[k], s.final[k] = map[string]string{}, map[string]string{}
			ch := map[string]string{}
			for _, sym := range syms {
				v := prev[sym]
				if v == "" || rng.Intn(4) == 0 {
					v = keys[rng.Intn(len(keys))]
				}
				s.final[k][sym], s.first[k][sym] = v, v
				if rng.Intn(4) == 0 {
					s.first[k][sym] = keys[rng.Intn(len(keys))]
					reverted++
				}
				if prev[sym] != "" && prev[sym] != v {
					ch[sym] = verdictVI[prev[sym]] + " → " + verdictVI[v]
				}
				prev[sym] = v
			}
			if len(ch) > 0 && rc.CreatedAt.Before(time.Date(2026, 11, 2+i, closeHour, 0, 0, 0, vn)) {
				want[k] = ch
			} else {
				quiet++
			}
		}
		for h := range 21 * 48 {
			s.now = time.Date(2026, 11, 2, 0, 30*h, 0, 0, vn)
			if s.now.Before(rc.CreatedAt) {
				continue
			}
			if _, err := newEngine(&s.fakeStore, &fakeMailer{}, s.now).withStore(s).Pass(context.Background()); err != nil {
				t.Fatal(err)
			}
		}
		if len(s.hits) != len(s.bodies) {
			t.Fatalf("run %d: %d fires, %d messages", run, len(s.hits), len(s.bodies))
		}
		for i, d := range s.hits {
			k := dayKey(d, time.UTC)
			ch, ok := want[k]
			if !ok {
				t.Fatalf("run %d: told about %d, without a change or twice", run, k)
			}
			if n := strings.Count(s.bodies[i], "→"); n != len(ch) {
				t.Fatalf("run %d, %d: %d symbols listed, want %v", run, k, n, ch)
			}
			for sym, line := range ch {
				if !strings.Contains(s.bodies[i], sym+": "+line) {
					t.Fatalf("run %d, %d: %q lacks %s: %s", run, k, s.bodies[i], sym, line)
				}
			}
			delete(want, k)
			told++
		}
		if len(want) > 0 {
			t.Fatalf("run %d: missed %v", run, want)
		}
	}
	if told == 0 || quiet == 0 || reverted == 0 {
		t.Fatalf("simulation too tame: told %d, quiet %d, reverted %d", told, quiet, reverted)
	}
}

// The web must write the target this package reads.
func TestWatchlistTargetMatchesWeb(t *testing.T) {
	raw, err := os.ReadFile("../../../../apps/web/src/features/alerts/meta.ts")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(raw), "export const WATCHLIST = '"+Watchlist+"'") {
		t.Error("WATCHLIST in apps/web/src/features/alerts/meta.ts differs")
	}
}
