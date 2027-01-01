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
	// TelegramChat is the owner's verified Telegram chat id, "" when not linked.
	TelegramChat string
}

type Delivery struct {
	ID                               int64
	RuleID, OwnerID, Channel, Status string
	Title, Body, Error               string
}

// Queued is an email or Telegram delivery held back by quiet hours.
type Queued struct {
	Delivery
	Email        string
	TelegramChat string // "" when the owner unlinked Telegram after the delivery was queued
	Prefs        Prefs
}

type Store interface {
	DueRules(ctx context.Context) ([]RuleCtx, error)
	Facts(ctx context.Context, r Rule) (Facts, error)
	InsertDelivery(ctx context.Context, d Delivery) (int64, error)
	// ExpectedSession is the last trading day whose daily data should be in by now.
	ExpectedSession(ctx context.Context, now time.Time) (time.Time, error)
	// MarkFired records a fire; dataDate is the session it was based on (zero for phase and news).
	MarkFired(ctx context.Context, ruleID string, at, dataDate time.Time) error
	QueuedDeliveries(ctx context.Context) ([]Queued, error)
	SetStatus(ctx context.Context, id int64, status, errText string) error
}

type Mailer interface {
	Send(to, subject, body string) error
}

// Messenger sends a plain-text message to a chat (TelegramBot implements it).
type Messenger interface {
	SendText(chatID, text string) error
}

type Engine struct {
	Store  Store
	Mailer Mailer
	// Telegram is nil when TELEGRAM_BOT_TOKEN is unset; telegram deliveries are then skipped.
	Telegram Messenger
	Now      func() time.Time
	Log      *slog.Logger
}

// Pass flushes queued emails and Telegram messages whose quiet window ended, then evaluates every due
// rule. It returns how many rules fired; per-rule errors are logged, not returned.
func (e *Engine) Pass(ctx context.Context) (int, error) {
	now := e.Now()
	e.flush(ctx, now)
	rules, err := e.Store.DueRules(ctx)
	if err != nil {
		return 0, err
	}
	expected, err := e.Store.ExpectedSession(ctx, now)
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
		if !Usable(rc.Rule, facts, expected) {
			continue
		}
		hit, ok := Evaluate(rc.Rule, facts, now)
		if !ok {
			continue
		}
		if err := e.deliver(ctx, rc, hit, now, facts.DataDate); err != nil {
			e.Log.Error("deliver", "rule", rc.ID, "err", err)
			continue
		}
		fired++
	}
	return fired, nil
}

// deliver claims the rule first (MarkFired) so a later write error can never make
// the next pass fire it again; per-channel errors are logged and the loop continues.
func (e *Engine) deliver(ctx context.Context, rc RuleCtx, hit Hit, now, dataDate time.Time) error {
	if err := e.Store.MarkFired(ctx, rc.ID, now, dataDate); err != nil {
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
		case "telegram":
			switch {
			case e.Telegram == nil:
				_, err = add(ch, "skipped", msgTelegramNoBot)
			case rc.TelegramChat == "":
				_, err = add(ch, "skipped", msgTelegramUnlinked)
			default:
				var id int64
				if id, err = add(ch, "queued", ""); err == nil && !InQuiet(rc.Prefs, now) {
					err = e.sendTelegram(ctx, id, rc.TelegramChat, hit.Title, hit.Body)
				}
			}
		case "push":
			// The Node push worker owns VAPID and sends queued push deliveries.
			_, err = add(ch, "queued", "")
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

const (
	msgTelegramNoBot    = "Máy chủ chưa cấu hình bot Telegram."
	msgTelegramUnlinked = "Chưa kết nối Telegram."
)

func (e *Engine) sendTelegram(ctx context.Context, id int64, chat, title, body string) error {
	if e.Telegram == nil {
		return e.Store.SetStatus(ctx, id, "skipped", msgTelegramNoBot)
	}
	if chat == "" {
		return e.Store.SetStatus(ctx, id, "skipped", msgTelegramUnlinked)
	}
	if err := e.Telegram.SendText(chat, TelegramText(title, body)); err != nil {
		e.Log.Error("send telegram", "delivery", id, "err", err)
		return e.Store.SetStatus(ctx, id, "failed", "Gửi Telegram thất bại.")
	}
	return e.Store.SetStatus(ctx, id, "sent", "")
}

func (e *Engine) flush(ctx context.Context, now time.Time) {
	queued, err := e.Store.QueuedDeliveries(ctx)
	if err != nil {
		e.Log.Error("queued deliveries", "err", err)
		return
	}
	for _, q := range queued {
		if InQuiet(q.Prefs, now) {
			continue
		}
		switch q.Channel {
		case "email":
			err = e.sendEmail(ctx, q.ID, q.Email, q.Title, q.Body)
		case "telegram":
			err = e.sendTelegram(ctx, q.ID, q.TelegramChat, q.Title, q.Body)
		default:
			continue
		}
		if err != nil {
			e.Log.Error("flush", "delivery", q.ID, "channel", q.Channel, "err", err)
		}
	}
}
