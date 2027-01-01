package alerter

import (
	"context"
	"math/rand"
	"os"
	"regexp"
	"testing"
	"time"
)

// Alerts on a change of conclusion. What must always hold:
//
//  1. Fires only when the newest session's conclusion differs from the session before.
//  2. One change gives one alert, also after a pipeline re-run or a re-armed once-rule.
//  3. A change from before the rule existed, or on data that is behind, never fires.
//  4. A first-ever conclusion (nothing before it) or an unknown one is not a change.

func TestVerdictChange(t *testing.T) {
	created := at(5, 9)
	rule := Rule{Kind: "verdict", Target: "HPG", CreatedAt: created}
	with := func(f func(*Rule)) Rule { r := rule; f(&r); return r }
	change := Facts{Verdict: "early", PrevVerdict: "entry", Convergence: fp(72), DataDate: day(6)}
	facts := func(f func(*Facts)) Facts { x := change; f(&x); return x }
	cases := []struct {
		name string
		r    Rule
		f    Facts
		want bool
	}{
		{"changed", rule, change, true},
		{"same", rule, facts(func(f *Facts) { f.PrevVerdict = "early" }), false},
		{"first verdict", rule, facts(func(f *Facts) { f.PrevVerdict = "" }), false},
		{"unknown verdict", rule, facts(func(f *Facts) { f.Verdict = "new_kind" }), false},
		{"no data", rule, Facts{}, false},
		{"stale", rule, facts(func(f *Facts) { f.DataDate = day(5) }), false},
		{"created that day before the close", with(func(r *Rule) { r.CreatedAt = at(6, 14) }), change, true},
		{"created that day after the close", with(func(r *Rule) { r.CreatedAt = at(6, 15) }), change, false},
		{"created on the weekend after", with(func(r *Rule) { r.CreatedAt = at(7, 9) }), change, false},
		{"already told", with(func(r *Rule) { r.FiredAt, r.FiredData = tp(at(6, 17)), tp(day(6)) }), change, false},
		{"already told, once re-armed", with(func(r *Rule) { r.Once, r.FiredAt, r.FiredData = true, tp(at(6, 17)), tp(day(6)) }), change, false},
		{"told about an earlier change", with(func(r *Rule) { r.FiredAt, r.FiredData = tp(at(5, 17)), tp(day(5)) }), change, true},
		{"once, never fired", with(func(r *Rule) { r.Once = true }), change, true},
	}
	for _, c := range cases {
		hit, ok := Evaluate(c.r, c.f, at(6, 18))
		if got := ok && Usable(c.r, c.f, day(6)); got != c.want {
			t.Errorf("%s: fires = %v, want %v", c.name, got, c.want)
		}
		if c.name == "changed" {
			if hit.Title != "HPG đổi kết luận: Mua sớm" {
				t.Errorf("title %q", hit.Title)
			}
			if hit.Body != "Kết luận chuyển Chờ điểm mua → Mua sớm. Điểm hội tụ 72. Dữ liệu phiên 06/11/2026. Không phải khuyến nghị đầu tư." {
				t.Errorf("body %q", hit.Body)
			}
		}
	}
}

// The labels must stay those the web shows.
func TestVerdictLabelsMatchWeb(t *testing.T) {
	raw, err := os.ReadFile("../../../../apps/web/src/lib/domain.ts")
	if err != nil {
		t.Fatal(err)
	}
	web := map[string]string{}
	for _, m := range regexp.MustCompile(`key: '(early|entry|pullback|watch|out)', label: '([^']+)'`).FindAllStringSubmatch(string(raw), -1) {
		web[m[1]] = m[2]
	}
	if len(web) != len(verdictVI) {
		t.Fatalf("web has %d verdicts, alerter %d", len(web), len(verdictVI))
	}
	for k, v := range verdictVI {
		if web[k] != v {
			t.Errorf("%s: web %q, alerter %q", k, web[k], v)
		}
	}
}

// verdictStore replays one conclusion per weekday, in from 17:00, and is asked every hour.
type verdictStore struct {
	simStore
	verdicts map[int]string
}

func (s *verdictStore) Facts(context.Context, Rule) (Facts, error) {
	var f Facts
	for _, d := range s.days {
		k := dayKey(d, time.UTC)
		if a, ok := s.arrives[k]; ok && !a.After(s.now) {
			f = Facts{PrevVerdict: f.Verdict, Verdict: s.verdicts[k], DataDate: d}
		}
	}
	return f, nil
}

func TestEveryChangeToldOnce(t *testing.T) {
	rng := rand.New(rand.NewSource(20270101))
	keys := []string{"early", "entry", "pullback", "watch", "out"}
	changes, same := 0, 0
	for run := 0; run < 200; run++ {
		s := &verdictStore{verdicts: map[int]string{}}
		s.trading, s.arrives = map[int]bool{}, map[int]time.Time{}
		rc := newRule(false, Prefs{})
		rc.Kind, rc.Value, rc.CreatedAt = "verdict", nil, time.Date(2026, 11, 2+rng.Intn(5), rng.Intn(24), 0, 0, 0, vn)
		s.rules = []RuleCtx{rc}
		want, prev := map[int]bool{}, ""
		for i := 0; i < 21; i++ {
			d := time.Date(2026, 11, 2+i, 0, 0, 0, 0, time.UTC)
			s.days = append(s.days, d)
			if wd := d.Weekday(); wd == time.Saturday || wd == time.Sunday {
				continue
			}
			k := dayKey(d, time.UTC)
			s.trading[k] = true
			s.arrives[k] = time.Date(2026, 11, 2+i, 17, 0, 0, 0, vn)
			v := prev
			if v == "" || rng.Intn(3) == 0 {
				v = keys[rng.Intn(len(keys))]
			}
			s.verdicts[k] = v
			closes := time.Date(2026, 11, 2+i, closeHour, 0, 0, 0, vn)
			if prev != "" && v != prev && rc.CreatedAt.Before(closes) {
				want[k] = true
				changes++
			} else {
				same++
			}
			prev = v
		}
		for h := 0; h < 21*24; h++ {
			s.now = time.Date(2026, 11, 2, h, 30, 0, 0, vn)
			if s.now.Before(rc.CreatedAt) {
				continue
			}
			if _, err := newEngine(&s.fakeStore, &fakeMailer{}, s.now).withStore(s).Pass(context.Background()); err != nil {
				t.Fatal(err)
			}
		}
		for _, d := range s.hits {
			k := dayKey(d, time.UTC)
			if !want[k] {
				t.Fatalf("run %d: told about %d, not a change or told twice", run, k)
			}
			delete(want, k)
		}
		if len(want) > 0 {
			t.Fatalf("run %d: missed changes %v (rule created %v)", run, want, rc.CreatedAt)
		}
	}
	if changes == 0 || same == 0 {
		t.Fatalf("simulation too tame: %d changes, %d without", changes, same)
	}
}
