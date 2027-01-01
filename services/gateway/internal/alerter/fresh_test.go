package alerter

import (
	"context"
	"math/rand"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

// Alerts on old data. What must always hold for price, volume and score rules:
//
//  1. Data older than the last session that should be in never fires (stuck pipeline, halted symbol).
//  2. A repeating rule fires at most once per session of data, so never again on a day off.
//  3. A new session whose condition holds still fires, also when its data arrives late.
//  4. A re-armed or new once-rule may use the latest session, whatever fired before.
//  5. The message says which session the number belongs to.

func day(d int) time.Time { return time.Date(2026, 11, d, 0, 0, 0, 0, time.UTC) }
func at(d, h int) time.Time {
	return time.Date(2026, 11, d, h, 0, 0, 0, vn)
}
func tp(t time.Time) *time.Time { return &t }

func TestUsable(t *testing.T) {
	// 2026-11-06 is a Friday.
	cases := []struct {
		name     string
		r        Rule
		data     time.Time
		expected time.Time
		want     bool
	}{
		{"fresh, never fired", Rule{}, day(6), day(6), true},
		{"newer than expected (live snapshot)", Rule{}, day(9), day(6), true},
		{"one session behind", Rule{}, day(5), day(6), false},
		{"one session behind, once", Rule{Once: true}, day(5), day(6), false},
		{"no data date", Rule{}, time.Time{}, day(6), false},
		{"no expected session", Rule{}, day(6), time.Time{}, false},
		{"repeating, same session", Rule{FiredAt: tp(at(6, 17)), FiredData: tp(day(6))}, day(6), day(6), false},
		{"repeating, next session", Rule{FiredAt: tp(at(6, 17)), FiredData: tp(day(6))}, day(9), day(9), true},
		{"fired this morning on yesterday's data", Rule{FiredAt: tp(at(10, 8)), FiredData: tp(day(9))}, day(10), day(10), true},
		{"fired before the migration, same session", Rule{FiredAt: tp(at(6, 17))}, day(6), day(6), false},
		{"fired before the migration, next session", Rule{FiredAt: tp(at(6, 17))}, day(9), day(9), true},
		{"once re-armed on the same session", Rule{Once: true, FiredAt: tp(at(6, 17)), FiredData: tp(day(6))}, day(6), day(6), true},
	}
	for _, c := range cases {
		for _, kind := range []string{"above", "below", "vol", "score"} {
			c.r.Kind = kind
			if got := Usable(c.r, Facts{DataDate: c.data}, c.expected); got != c.want {
				t.Errorf("%s (%s): Usable = %v, want %v", c.name, kind, got, c.want)
			}
		}
	}
	for _, kind := range []string{"phase", "news"} {
		if !Usable(Rule{Kind: kind}, Facts{}, day(6)) {
			t.Errorf("%s has its own date check and must pass", kind)
		}
	}
}

func TestMessageNamesSession(t *testing.T) {
	f := Facts{Price: fp(30), VolRatio: fp(3), Convergence: fp(80), DataDate: day(6)}
	for kind, v := range map[string]float64{"above": 28, "below": 31, "vol": 2, "score": 70} {
		hit, ok := Evaluate(Rule{Kind: kind, Target: "HPG", Value: fp(v)}, f, t0)
		if !ok || !strings.HasSuffix(hit.Body, " Dữ liệu phiên 06/11/2026.") {
			t.Errorf("%s: %v %q", kind, ok, hit.Body)
		}
	}
}

// simStore is a market where session data arrives at a random time, or never.
type simStore struct {
	fakeStore
	now     time.Time
	trading map[int]bool      // dayKey → session
	arrives map[int]time.Time // dayKey → when its data is in
	days    []time.Time
	hits    []time.Time // DataDate of each fire
}

func (s *simStore) Facts(context.Context, Rule) (Facts, error) {
	f := Facts{}
	for _, d := range s.days {
		if a, ok := s.arrives[dayKey(d, time.UTC)]; ok && !a.After(s.now) {
			f = Facts{Price: fp(29), DataDate: d}
		}
	}
	return f, nil
}
func (s *simStore) ExpectedSession(_ context.Context, now time.Time) (time.Time, error) {
	cut := now.In(vn)
	if cut.Hour() < eodDueHour {
		cut = cut.AddDate(0, 0, -1)
	}
	var out time.Time
	for _, d := range s.days {
		if s.trading[dayKey(d, time.UTC)] && dayKey(d, time.UTC) <= dayKey(cut, vn) {
			out = d
		}
	}
	return out, nil
}
func (s *simStore) MarkFired(ctx context.Context, id string, at, data time.Time) error {
	s.hits = append(s.hits, data)
	return s.fakeStore.MarkFired(ctx, id, at, data)
}

func TestRepeatingRuleOverRandomWeeks(t *testing.T) {
	rng := rand.New(rand.NewSource(20270101))
	var fires, lost, off int
	for run := 0; run < 200; run++ {
		s := &simStore{trading: map[int]bool{}, arrives: map[int]time.Time{}}
		s.rules = []RuleCtx{newRule(false, Prefs{})}
		for i := 0; i < 21; i++ {
			d := time.Date(2026, 11, 2+i, 0, 0, 0, 0, time.UTC)
			s.days = append(s.days, d)
			k := dayKey(d, time.UTC)
			if wd := d.Weekday(); wd == time.Saturday || wd == time.Sunday || rng.Intn(10) == 0 {
				off++
				continue
			}
			s.trading[k] = true
			if rng.Intn(6) == 0 {
				lost++ // never loaded
				continue
			}
			// 17:00 on time; otherwise up to 11 hours late, past midnight
			s.arrives[k] = time.Date(2026, 11, 2+i, 17+rng.Intn(12), 0, 0, 0, vn)
		}
		for h := 0; h < 21*24; h++ {
			s.now = time.Date(2026, 11, 2, h, 30, 0, 0, vn)
			before := len(s.hits)
			if _, err := newEngine(&s.fakeStore, &fakeMailer{}, s.now).withStore(s).Pass(context.Background()); err != nil {
				t.Fatal(err)
			}
			if len(s.hits) == before {
				continue
			}
			exp, _ := s.ExpectedSession(context.Background(), s.now)
			if s.hits[before].Before(exp) {
				t.Fatalf("run %d: fired at %v on %v, expected session %v", run, s.now, s.hits[before], exp)
			}
		}
		seen := map[int]bool{}
		for _, d := range s.hits {
			k := dayKey(d, time.UTC)
			if seen[k] {
				t.Fatalf("run %d: fired twice on %v", run, d)
			}
			seen[k] = true
		}
		// A session loaded the same evening, before the next one is due, must not be missed.
		for k, a := range s.arrives {
			if a.Hour() >= 17 && !seen[k] {
				t.Fatalf("run %d: session %d arrived %v and never fired", run, k, a)
			}
		}
		fires += len(s.hits)
	}
	if fires == 0 || lost == 0 || off == 0 {
		t.Fatalf("simulation too tame: fires %d, lost %d, days off %d", fires, lost, off)
	}
}

func (e *Engine) withStore(s Store) *Engine { e.Store = s; return e }

// The freshness queries against a throw-away database holding only the tables they read.
// Needs an admin URL; plain Postgres is enough:
//
//	HM_TEST_ADMIN_URL=postgres://... go test ./internal/alerter -run TestPGStoreFreshness
func TestPGStoreFreshness(t *testing.T) {
	admin := os.Getenv("HM_TEST_ADMIN_URL")
	if admin == "" {
		t.Skip("HM_TEST_ADMIN_URL not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	cfg, err := pgx.ParseConfig(admin)
	if err != nil {
		t.Fatal(err)
	}
	root, err := pgx.ConnectConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close(ctx)
	const name = "hm_test_alert_fresh"
	for _, q := range []string{`DROP DATABASE IF EXISTS ` + name + ` WITH (FORCE)`, `CREATE DATABASE ` + name} {
		if _, err := root.Exec(ctx, q); err != nil {
			t.Fatal(err)
		}
	}
	defer root.Exec(context.Background(), `DROP DATABASE IF EXISTS `+name+` WITH (FORCE)`)
	i := strings.LastIndex(admin, "/")
	rest := ""
	if q := strings.Index(admin[i:], "?"); q >= 0 {
		rest = admin[i+q:]
	}
	s, err := NewPGStore(ctx, admin[:i+1]+name+rest)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	exec := func(sql string) {
		t.Helper()
		if _, err := s.pool.Exec(ctx, sql); err != nil {
			t.Fatal(err)
		}
	}
	exec(`CREATE SCHEMA mkt; CREATE SCHEMA app;
CREATE TABLE mkt.trading_calendar (d DATE PRIMARY KEY, is_trading BOOLEAN NOT NULL);
CREATE TABLE mkt.ohlcv_daily (symbol TEXT, d DATE, c BIGINT, v BIGINT);
CREATE TABLE mkt.quotes_snapshot (symbol TEXT PRIMARY KEY, ts TIMESTAMPTZ, last BIGINT, total_v BIGINT);
CREATE TABLE mkt.scores_daily (symbol TEXT, d DATE, convergence NUMERIC, vol_x NUMERIC, verdict TEXT);
CREATE TABLE app.watchlist_items (owner_id TEXT, symbol TEXT);
CREATE TABLE app.alert_rules (id TEXT PRIMARY KEY, once BOOLEAN, fired BOOLEAN DEFAULT false, fired_at TIMESTAMPTZ,
  fired_data_date DATE, updated_at TIMESTAMPTZ);
INSERT INTO app.alert_rules (id, once) VALUES ('r', false);
INSERT INTO mkt.ohlcv_daily VALUES ('HPG', '2026-11-05', 28000, 100), ('HPG', '2026-11-06', 29000, 100);
INSERT INTO mkt.scores_daily VALUES ('HPG', '2026-11-06', 75, 2.5);
INSERT INTO mkt.quotes_snapshot VALUES ('HPG', '2026-11-07 10:00+07', 29500, 500);`)

	session := func(now time.Time, want string) {
		t.Helper()
		d, err := s.ExpectedSession(ctx, now)
		if err != nil || d.Format(time.DateOnly) != want {
			t.Errorf("ExpectedSession(%v) = %v, %v; want %s", now, d, err, want)
		}
	}
	session(at(6, 17), "2026-11-05") // before the EOD load is due
	session(at(6, 18), "2026-11-06")
	session(at(8, 20), "2026-11-06") // Sunday, calendar empty
	session(at(9, 9), "2026-11-06")  // Monday morning

	facts := func(kind string) Facts {
		t.Helper()
		f, err := s.Facts(ctx, Rule{Kind: kind, Target: "HPG"})
		if err != nil {
			t.Fatal(err)
		}
		return f
	}
	// The Saturday snapshot is ignored: Friday's close, dated Friday.
	if f := facts("above"); f.Price == nil || *f.Price != 29 || !f.DataDate.Equal(day(6)) {
		t.Errorf("price on a weekend snapshot = %+v", f)
	}
	if f := facts("score"); f.Convergence == nil || *f.Convergence != 75 || !f.DataDate.Equal(day(6)) {
		t.Errorf("score = %+v", f)
	}
	if f := facts("vol"); f.VolRatio == nil || *f.VolRatio != 2.5 || !f.DataDate.Equal(day(6)) {
		t.Errorf("vol = %+v", f)
	}
	exec(`INSERT INTO mkt.trading_calendar VALUES ('2026-11-06', false), ('2026-11-07', true)`)
	session(at(6, 18), "2026-11-05") // holiday
	session(at(8, 20), "2026-11-07") // make-up Saturday session
	if f := facts("above"); f.Price == nil || *f.Price != 29.5 || !f.DataDate.Equal(day(7)) {
		t.Errorf("price on a trading-day snapshot = %+v", f)
	}
	// Today's snapshot drives volume when today is a session, whatever the weekday.
	exec(`UPDATE mkt.quotes_snapshot SET ts = now();
INSERT INTO mkt.trading_calendar VALUES ((now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, true)
ON CONFLICT (d) DO UPDATE SET is_trading = true`)
	if f := facts("vol"); f.VolRatio == nil || *f.VolRatio != 5 || dayKey(f.DataDate, time.UTC) != dayKey(time.Now(), vn) {
		t.Errorf("live vol = %+v", f)
	}
	exec(`UPDATE mkt.trading_calendar SET is_trading = false WHERE d > '2026-11-07'`)
	if f := facts("vol"); f.VolRatio == nil || *f.VolRatio != 2.5 || !f.DataDate.Equal(day(6)) {
		t.Errorf("vol on a day off = %+v", f)
	}

	if f := facts("verdict"); f.Verdict != "" || !f.DataDate.IsZero() {
		t.Errorf("no verdict stored = %+v", f)
	}
	exec(`INSERT INTO mkt.scores_daily VALUES ('VCB', '2026-11-04', 50, 1, 'out'), ('VCB', '2026-11-05', 60, 1, 'watch'),
  ('VCB', '2026-11-06', 72, 1, 'early'), ('FPT', '2026-11-06', 72, 1, 'early'), ('HPG', '2026-11-07', 10, 1, 'out')`)
	f, err := s.Facts(ctx, Rule{Kind: "verdict", Target: "VCB"})
	if err != nil || f.Verdict != "early" || f.PrevVerdict != "watch" || *f.Convergence != 72 || !f.DataDate.Equal(day(6)) {
		t.Errorf("verdict = %+v, %v", f, err)
	}
	if f, err := s.Facts(ctx, Rule{Kind: "verdict", Target: "FPT"}); err != nil || f.Verdict != "early" || f.PrevVerdict != "" {
		t.Errorf("first verdict ever = %+v, %v", f, err)
	}

	watch := func(owner string) Facts {
		t.Helper()
		f, err := s.Facts(ctx, Rule{Kind: "verdict", Target: Watchlist, OwnerID: owner})
		if err != nil {
			t.Fatal(err)
		}
		return f
	}
	exec(`INSERT INTO mkt.scores_daily VALUES ('SSI', '2026-11-05', 1, 1, 'out'), ('SSI', '2026-11-06', 1, 1, 'out'),
  ('OLD', '2026-11-04', 1, 1, 'out'), ('OLD', '2026-11-05', 1, 1, 'early'), ('MWG', '2026-11-05', 1, 1, 'early'), ('MWG', '2026-11-06', 1, 1, 'out')`)
	exec(`INSERT INTO app.watchlist_items VALUES ('u1', 'VCB'), ('u1', 'FPT'), ('u1', 'SSI'), ('u1', 'OLD'), ('u1', 'NONE'), ('u2', 'MWG'), ('u2', 'OLD')`)
	if f := watch("u1"); !f.DataDate.Equal(day(6)) || len(f.Changes) != 1 || f.Changes[0] != (VerdictChange{"VCB", "watch", "early"}) {
		t.Errorf("watchlist u1 = %+v", f)
	}
	if f := watch("u2"); len(f.Changes) != 1 || f.Changes[0] != (VerdictChange{"MWG", "early", "out"}) {
		t.Errorf("watchlist u2 = %+v", f)
	}
	if f := watch("nobody"); !f.DataDate.IsZero() || f.Changes != nil {
		t.Errorf("empty watchlist = %+v", f)
	}

	for _, c := range []struct {
		data time.Time
		want string
	}{{day(6), "2026-11-06"}, {time.Time{}, ""}} {
		if err := s.MarkFired(ctx, "r", at(6, 17), c.data); err != nil {
			t.Fatal(err)
		}
		var got string
		if err := s.pool.QueryRow(ctx, `SELECT COALESCE(fired_data_date::text, '') FROM app.alert_rules`).Scan(&got); err != nil || got != c.want {
			t.Errorf("fired_data_date = %q, %v; want %q", got, err, c.want)
		}
	}
}
