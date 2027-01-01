package alerter

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"testing"
	"time"
)

type fakeStore struct {
	rules      []RuleCtx
	facts      Facts
	deliveries []Delivery
	fired      []string
	insertErr  map[string]error // by channel
	markErr    error
}

func (s *fakeStore) DueRules(context.Context) ([]RuleCtx, error) { return s.rules, nil }

// friday is the session the fake store expects; facts without a date belong to it.
var friday = time.Date(2026, 11, 6, 0, 0, 0, 0, time.UTC)

func (s *fakeStore) Facts(context.Context, Rule) (Facts, error) {
	f := s.facts
	if f.DataDate.IsZero() {
		f.DataDate = friday
	}
	return f, nil
}
func (s *fakeStore) ExpectedSession(context.Context, time.Time) (time.Time, error) {
	return friday, nil
}
func (s *fakeStore) InsertDelivery(_ context.Context, d Delivery) (int64, error) {
	if err := s.insertErr[d.Channel]; err != nil {
		return 0, err
	}
	d.ID = int64(len(s.deliveries) + 1)
	s.deliveries = append(s.deliveries, d)
	return d.ID, nil
}
func (s *fakeStore) MarkFired(_ context.Context, id string, at, dataDate time.Time) error {
	if s.markErr != nil {
		return s.markErr
	}
	s.fired = append(s.fired, id)
	for i := range s.rules {
		if s.rules[i].ID == id {
			s.rules[i].Fired, s.rules[i].FiredAt, s.rules[i].FiredData = true, &at, &dataDate
		}
	}
	return nil
}
func (s *fakeStore) QueuedDeliveries(context.Context) ([]Queued, error) {
	var out []Queued
	for _, d := range s.deliveries {
		if (d.Channel != "email" && d.Channel != "telegram") || d.Status != "queued" {
			continue
		}
		for _, r := range s.rules {
			if r.ID == d.RuleID {
				out = append(out, Queued{Delivery: d, Email: r.Email, TelegramChat: r.TelegramChat, Prefs: r.Prefs})
			}
		}
	}
	return out, nil
}
func (s *fakeStore) SetStatus(_ context.Context, id int64, status, errText string) error {
	for i := range s.deliveries {
		if s.deliveries[i].ID == id {
			s.deliveries[i].Status, s.deliveries[i].Error = status, errText
		}
	}
	return nil
}
func (s *fakeStore) byChannel(ch string) (Delivery, bool) {
	for _, d := range s.deliveries {
		if d.Channel == ch {
			return d, true
		}
	}
	return Delivery{}, false
}

type fakeMailer struct {
	sent []string
	err  error
}

func (m *fakeMailer) Send(to, _, _ string) error {
	if m.err != nil {
		return m.err
	}
	m.sent = append(m.sent, to)
	return nil
}

func newRule(once bool, prefs Prefs) RuleCtx {
	return RuleCtx{
		Rule:  Rule{ID: "r1", OwnerID: "u1", Kind: "above", Target: "HPG", Value: fp(28), Channels: []string{"email", "telegram"}, Once: once},
		Email: "u@x.vn", Name: "U", Prefs: prefs,
	}
}

func newEngine(s *fakeStore, m *fakeMailer, now time.Time) *Engine {
	return &Engine{Store: s, Mailer: m, Now: func() time.Time { return now }, Log: slog.Default()}
}

func TestPassOnceAndQuiet(t *testing.T) {
	ctx := context.Background()
	day := t0                                               // 08:00 VN
	night := time.Date(2026, 11, 8, 16, 30, 0, 0, time.UTC) // 23:30 VN
	quiet := Prefs{QuietFrom: "22:00", QuietTo: "07:00"}

	t.Run("fires across channels", func(t *testing.T) {
		s := &fakeStore{rules: []RuleCtx{newRule(true, Prefs{})}, facts: Facts{Price: fp(29)}}
		m := &fakeMailer{}
		n, err := newEngine(s, m, day).Pass(ctx)
		if err != nil || n != 1 {
			t.Fatalf("Pass = %d, %v; want 1, nil", n, err)
		}
		if len(s.deliveries) != 3 || s.deliveries[0].Channel != "inapp" {
			t.Fatalf("deliveries = %+v", s.deliveries)
		}
		if d, _ := s.byChannel("inapp"); d.Status != "sent" {
			t.Errorf("inapp status %q", d.Status)
		}
		if d, _ := s.byChannel("email"); d.Status != "sent" {
			t.Errorf("email status %q", d.Status)
		}
		if d, _ := s.byChannel("telegram"); d.Status != "skipped" || d.Error == "" {
			t.Errorf("telegram = %+v", d)
		}
		if len(m.sent) != 1 || m.sent[0] != "u@x.vn" || len(s.fired) != 1 {
			t.Errorf("sent=%v fired=%v", m.sent, s.fired)
		}
		// second pass: once && fired → nothing new
		before := len(s.deliveries)
		if n, _ := newEngine(s, m, day).Pass(ctx); n != 0 || len(s.deliveries) != before {
			t.Errorf("once rule fired again: n=%d deliveries=%d", n, len(s.deliveries))
		}
	})

	t.Run("push is queued for the push worker", func(t *testing.T) {
		rc := newRule(true, Prefs{})
		rc.Channels = []string{"push"}
		s := &fakeStore{rules: []RuleCtx{rc}, facts: Facts{Price: fp(29)}}
		if _, err := newEngine(s, &fakeMailer{}, day).Pass(ctx); err != nil {
			t.Fatal(err)
		}
		if d, _ := s.byChannel("push"); d.Status != "queued" || d.Error != "" {
			t.Fatalf("push delivery = %+v, want queued", d)
		}
	})

	t.Run("quiet hours queue then flush", func(t *testing.T) {
		s := &fakeStore{rules: []RuleCtx{newRule(true, quiet)}, facts: Facts{Price: fp(29)}}
		m := &fakeMailer{}
		if n, _ := newEngine(s, m, night).Pass(ctx); n != 1 {
			t.Fatalf("n = %d", n)
		}
		if d, _ := s.byChannel("email"); d.Status != "queued" {
			t.Fatalf("email status %q, want queued", d.Status)
		}
		if len(m.sent) != 0 {
			t.Fatalf("mailer called during quiet hours")
		}
		// still quiet → stays queued
		newEngine(s, m, night).Pass(ctx)
		if len(m.sent) != 0 {
			t.Fatalf("flushed during quiet hours")
		}
		newEngine(s, m, day).Pass(ctx)
		if d, _ := s.byChannel("email"); d.Status != "sent" {
			t.Errorf("after quiet: email status %q, want sent", d.Status)
		}
		if len(m.sent) != 1 {
			t.Errorf("sent = %v", m.sent)
		}
	})

	t.Run("not firing produces nothing", func(t *testing.T) {
		s := &fakeStore{rules: []RuleCtx{newRule(true, Prefs{})}, facts: Facts{Price: fp(27)}}
		n, _ := newEngine(s, &fakeMailer{}, day).Pass(ctx)
		if n != 0 || len(s.deliveries) != 0 || len(s.fired) != 0 {
			t.Errorf("n=%d deliveries=%v fired=%v", n, s.deliveries, s.fired)
		}
	})

	t.Run("already fired once rule is skipped", func(t *testing.T) {
		r := newRule(true, Prefs{})
		r.Fired, r.FiredAt = true, &night
		s := &fakeStore{rules: []RuleCtx{r}, facts: Facts{Price: fp(29)}}
		n, _ := newEngine(s, &fakeMailer{}, day).Pass(ctx)
		if n != 0 || len(s.deliveries) != 0 {
			t.Errorf("n=%d deliveries=%v", n, s.deliveries)
		}
	})

	t.Run("mailer error marks failed", func(t *testing.T) {
		s := &fakeStore{rules: []RuleCtx{newRule(true, Prefs{})}, facts: Facts{Price: fp(29)}}
		m := &fakeMailer{err: errors.New("smtp down")}
		if n, _ := newEngine(s, m, day).Pass(ctx); n != 1 {
			t.Fatalf("n = %d", n)
		}
		if d, _ := s.byChannel("email"); d.Status != "failed" || d.Error != "Gửi email thất bại." || strings.Contains(d.Error, "smtp down") {
			t.Errorf("email = %+v", d)
		}
	})

	t.Run("insert error after claim does not re-fire", func(t *testing.T) {
		s := &fakeStore{rules: []RuleCtx{newRule(true, Prefs{})}, facts: Facts{Price: fp(29)},
			insertErr: map[string]error{"email": errors.New("db down")}}
		m := &fakeMailer{}
		newEngine(s, m, day).Pass(ctx)
		if len(s.fired) != 1 {
			t.Fatalf("MarkFired calls = %d, want 1", len(s.fired))
		}
		if _, ok := s.byChannel("telegram"); !ok {
			t.Errorf("loop stopped at failing channel")
		}
		before := len(s.deliveries)
		newEngine(s, m, day).Pass(ctx)
		if len(s.deliveries) != before || len(s.fired) != 1 {
			t.Errorf("re-fired: deliveries %d -> %d, fired %v", before, len(s.deliveries), s.fired)
		}
	})

	t.Run("claim failure writes nothing", func(t *testing.T) {
		s := &fakeStore{rules: []RuleCtx{newRule(true, Prefs{})}, facts: Facts{Price: fp(29)}, markErr: errors.New("db down")}
		n, _ := newEngine(s, &fakeMailer{}, day).Pass(ctx)
		if n != 0 || len(s.deliveries) != 0 {
			t.Errorf("n=%d deliveries=%v", n, s.deliveries)
		}
	})
}
