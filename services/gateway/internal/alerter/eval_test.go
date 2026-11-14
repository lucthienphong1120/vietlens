package alerter

import (
	"strings"
	"testing"
	"time"
)

func fp(v float64) *float64 { return &v }

var t0 = time.Date(2026, 11, 9, 1, 0, 0, 0, time.UTC) // 08:00 Asia/Ho_Chi_Minh

func TestEvaluateKinds(t *testing.T) {
	created := t0.Add(-48 * time.Hour)
	fired := t0.Add(-24 * time.Hour)
	cases := []struct {
		name string
		r    Rule
		f    Facts
		want bool
	}{
		{"above fires", Rule{Kind: "above", Target: "HPG", Value: fp(28.5)}, Facts{Price: fp(28.5)}, true},
		{"above quiet", Rule{Kind: "above", Target: "HPG", Value: fp(28.5)}, Facts{Price: fp(28.4)}, false},
		{"below fires", Rule{Kind: "below", Target: "HPG", Value: fp(25)}, Facts{Price: fp(24.9)}, true},
		{"below quiet", Rule{Kind: "below", Target: "HPG", Value: fp(25)}, Facts{Price: fp(25.1)}, false},
		{"vol fires", Rule{Kind: "vol", Target: "HPG", Value: fp(2)}, Facts{VolRatio: fp(2.3)}, true},
		{"vol quiet", Rule{Kind: "vol", Target: "HPG", Value: fp(2)}, Facts{VolRatio: fp(1.2)}, false},
		{"score fires", Rule{Kind: "score", Target: "HPG", Value: fp(70)}, Facts{Convergence: fp(70)}, true},
		{"score quiet", Rule{Kind: "score", Target: "HPG", Value: fp(70)}, Facts{Convergence: fp(69)}, false},
		{"phase changed", Rule{Kind: "phase", Target: "Thép", CreatedAt: created}, Facts{Phase: "leading", PrevPhase: "improving", PhaseDate: t0}, true},
		{"phase same", Rule{Kind: "phase", Target: "Thép"}, Facts{Phase: "leading", PrevPhase: "leading"}, false},
		{"phase stale (before FiredAt)", Rule{Kind: "phase", Target: "Thép", CreatedAt: created, FiredAt: &fired}, Facts{Phase: "leading", PrevPhase: "improving", PhaseDate: fired.Add(-24 * time.Hour)}, false},
		{"phase new (after FiredAt)", Rule{Kind: "phase", Target: "Thép", CreatedAt: created, FiredAt: &fired}, Facts{Phase: "leading", PrevPhase: "improving", PhaseDate: fired.Add(24 * time.Hour)}, true},
		{"phase prev missing", Rule{Kind: "phase", Target: "Thép"}, Facts{Phase: "leading"}, false},
		{"news fires", Rule{Kind: "news", Target: "HPG", CreatedAt: created},
			Facts{News: []NewsItem{{Title: "x", PublishedAt: t0.Add(-time.Hour), Impact: 2}}}, true},
		{"news impact 1", Rule{Kind: "news", Target: "HPG", CreatedAt: created},
			Facts{News: []NewsItem{{Title: "x", PublishedAt: t0.Add(-time.Hour), Impact: 1}}}, false},
		{"news older than creation", Rule{Kind: "news", Target: "HPG", CreatedAt: created},
			Facts{News: []NewsItem{{Title: "x", PublishedAt: created.Add(-time.Hour), Impact: 3}}}, false},
		{"news older than FiredAt", Rule{Kind: "news", Target: "HPG", CreatedAt: created, FiredAt: &fired},
			Facts{News: []NewsItem{{Title: "x", PublishedAt: fired.Add(-time.Hour), Impact: 3}}}, false},
		{"nil price never fires", Rule{Kind: "above", Target: "HPG", Value: fp(1)}, Facts{}, false},
		{"nil vol never fires", Rule{Kind: "vol", Target: "HPG", Value: fp(1)}, Facts{}, false},
		{"nil convergence never fires", Rule{Kind: "score", Target: "HPG", Value: fp(1)}, Facts{}, false},
		{"nil value never fires", Rule{Kind: "above", Target: "HPG"}, Facts{Price: fp(30)}, false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			hit, ok := Evaluate(c.r, c.f, t0)
			if ok != c.want {
				t.Fatalf("ok = %v, want %v", ok, c.want)
			}
			if ok && !strings.Contains(hit.Title, c.r.Target) {
				t.Errorf("title %q lacks target %q", hit.Title, c.r.Target)
			}
		})
	}
}

func TestDue(t *testing.T) {
	today := t0.Add(-30 * time.Minute)   // 07:30 VN, 2026-11-09
	yesterday := t0.Add(-10 * time.Hour) // 22:00 VN, 2026-11-08
	cases := []struct {
		name string
		r    Rule
		want bool
	}{
		{"never fired", Rule{}, true},
		{"once and fired", Rule{Once: true, Fired: true, FiredAt: &yesterday}, false},
		{"repeating fired today", Rule{Fired: true, FiredAt: &today}, false},
		{"repeating fired yesterday VN", Rule{Fired: true, FiredAt: &yesterday}, true},
		{"once not fired", Rule{Once: true}, true},
		{"once re-armed same day", Rule{Once: true, Fired: false, FiredAt: &today}, true},
	}
	for _, c := range cases {
		if got := Due(c.r, t0); got != c.want {
			t.Errorf("%s: Due = %v, want %v", c.name, got, c.want)
		}
	}
}

func TestQuietHoursOvernight(t *testing.T) {
	vn := func(h, m int) time.Time {
		return time.Date(2026, 11, 9, h, m, 0, 0, time.FixedZone("ICT", 7*3600)).UTC()
	}
	night := Prefs{QuietFrom: "22:00", QuietTo: "07:00"}
	day := Prefs{QuietFrom: "12:00", QuietTo: "13:00"}
	cases := []struct {
		name string
		p    Prefs
		at   time.Time
		want bool
	}{
		{"23:30 in overnight", night, vn(23, 30), true},
		{"03:00 in overnight", night, vn(3, 0), true},
		{"12:00 out of overnight", night, vn(12, 0), false},
		{"07:00 end exclusive", night, vn(7, 0), false},
		{"22:00 start inclusive", night, vn(22, 0), true},
		{"empty never quiet", Prefs{}, vn(23, 30), false},
		{"same-day in", day, vn(12, 30), true},
		{"same-day out", day, vn(13, 0), false},
	}
	for _, c := range cases {
		if got := InQuiet(c.p, c.at); got != c.want {
			t.Errorf("%s: InQuiet = %v, want %v", c.name, got, c.want)
		}
	}
}
