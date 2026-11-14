package alerter

import (
	"context"
	"log/slog"
	"time"
)

type RuleCtx struct {
	Rule
	Email, Name string
	Prefs       Prefs
}

type Delivery struct {
	ID                               int64
	RuleID, OwnerID, Channel, Status string
	Title, Body, Error               string
}

type Queued struct {
	Delivery
	Email string
	Prefs Prefs
}

type Store interface {
	DueRules(ctx context.Context) ([]RuleCtx, error)
	Facts(ctx context.Context, r Rule) (Facts, error)
	InsertDelivery(ctx context.Context, d Delivery) (int64, error)
	MarkFired(ctx context.Context, ruleID string, at time.Time) error
	QueuedEmails(ctx context.Context) ([]Queued, error)
	SetStatus(ctx context.Context, id int64, status, errText string) error
}

type Mailer interface {
	Send(to, subject, body string) error
}

type Engine struct {
	Store  Store
	Mailer Mailer
	Now    func() time.Time
	Log    *slog.Logger
}

// Pass flushes queued emails whose quiet window ended, then evaluates every due
// rule. It returns how many rules fired; per-rule errors are logged, not returned.
func (e *Engine) Pass(ctx context.Context) (int, error) {
	now := e.Now()
	e.flush(ctx, now)
	rules, err := e.Store.DueRules(ctx)
	if err != nil {
		return 0, err
	}
	fired := 0
	for _, rc := range rules {
		if !Due(rc.Rule, now) {
			continue
		}
		facts, err := e.Store.Facts(ctx, rc.Rule)
		if err != nil {
			e.Log.Error("facts", "rule", rc.ID, "err", err)
			continue
		}
		hit, ok := Evaluate(rc.Rule, facts, now)
		if !ok {
			continue
		}
		if err := e.deliver(ctx, rc, hit, now); err != nil {
			e.Log.Error("deliver", "rule", rc.ID, "err", err)
			continue
		}
		fired++
	}
	return fired, nil
}

// deliver claims the rule first (MarkFired) so a later write error can never make
// the next pass fire it again; per-channel errors are logged and the loop continues.
func (e *Engine) deliver(ctx context.Context, rc RuleCtx, hit Hit, now time.Time) error {
	if err := e.Store.MarkFired(ctx, rc.ID, now); err != nil {
		return err
	}
	d := Delivery{RuleID: rc.ID, OwnerID: rc.OwnerID, Title: hit.Title, Body: hit.Body}
	add := func(channel, status, errText string) (int64, error) {
		d.Channel, d.Status, d.Error = channel, status, errText
		return e.Store.InsertDelivery(ctx, d)
	}
	if _, err := add("inapp", "sent", ""); err != nil {
		e.Log.Error("deliver inapp", "rule", rc.ID, "err", err)
	}
	for _, ch := range rc.Channels {
		var err error
		switch ch {
		case "inapp":
		case "email":
			var id int64
			if id, err = add(ch, "queued", ""); err == nil && !InQuiet(rc.Prefs, now) {
				err = e.sendEmail(ctx, id, rc.Email, hit.Title, hit.Body)
			}
		default:
			_, err = add(ch, "skipped", "Kênh chưa hỗ trợ trong MVP")
		}
		if err != nil {
			e.Log.Error("deliver channel", "rule", rc.ID, "channel", ch, "err", err)
		}
	}
	return nil
}

func (e *Engine) sendEmail(ctx context.Context, id int64, to, title, body string) error {
	if err := e.Mailer.Send(to, title, body); err != nil {
		e.Log.Error("send", "delivery", id, "err", err)
		return e.Store.SetStatus(ctx, id, "failed", "Gửi email thất bại.")
	}
	return e.Store.SetStatus(ctx, id, "sent", "")
}

func (e *Engine) flush(ctx context.Context, now time.Time) {
	queued, err := e.Store.QueuedEmails(ctx)
	if err != nil {
		e.Log.Error("queued emails", "err", err)
		return
	}
	for _, q := range queued {
		if InQuiet(q.Prefs, now) {
			continue
		}
		if err := e.sendEmail(ctx, q.ID, q.Email, q.Title, q.Body); err != nil {
			e.Log.Error("flush", "delivery", q.ID, "err", err)
		}
	}
}
