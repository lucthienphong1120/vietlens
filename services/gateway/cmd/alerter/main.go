// Command alerter is the Signal & Alert engine (docs/02-architecture.md §5 Flow 3):
// it evaluates user alert rules against Postgres market data, writes deliveries
// and sends email and Telegram messages. Passes run on a poll interval and on Redis
// quote:* wake-ups. With TELEGRAM_BOT_TOKEN set it also long-polls the bot to link chats.
package main

import (
	"context"
	"log/slog"
	"net/url"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/horsemoon/gateway/internal/alerter"
)

func main() {
	log := slog.New(slog.NewJSONHandler(os.Stdout, nil)).With("svc", "alerter")
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	dbURL := os.Getenv("ALERTER_DATABASE_URL")
	if dbURL == "" {
		log.Error("ALERTER_DATABASE_URL is required (postgres://hm_alerter:…@host:5432/horsemoon)")
		os.Exit(1)
	}
	store, err := alerter.NewPGStore(ctx, dbURL)
	if err != nil {
		log.Error("store", "err", err)
		os.Exit(1)
	}
	defer store.Close()

	mailer, err := alerter.NewSMTPMailer(env("SMTP_URL", "smtp://localhost:1025"), env("MAIL_FROM", "VietLens <no-reply@vietlens.local>"))
	if err != nil {
		log.Error("mailer", "err", err)
		os.Exit(1)
	}
	poll, err := time.ParseDuration(env("HM_ALERTER_POLL", "15s"))
	if err != nil || poll <= 0 {
		log.Error("HM_ALERTER_POLL must be a positive duration like 15s", "err", err)
		os.Exit(1)
	}

	wake := make(chan struct{}, 1)
	if addr := redisAddr(log, os.Getenv("REDIS_URL")); addr != "" {
		go subscribe(ctx, log, addr, wake)
	}

	eng := &alerter.Engine{Store: store, Mailer: mailer, Now: time.Now, Log: log}
	// Assign only when configured: a nil *TelegramBot in the interface would not compare nil.
	if token := os.Getenv("TELEGRAM_BOT_TOKEN"); token != "" {
		bot := alerter.NewTelegramBot(token)
		eng.Telegram = bot
		go bot.Run(ctx, store, log)
	}
	log.Info("starting", "poll", poll.String(), "telegram", eng.Telegram != nil)
	ticker := time.NewTicker(poll)
	defer ticker.Stop()
	var last time.Time
	for {
		last = time.Now()
		pass(ctx, log, eng)
		select {
		case <-ctx.Done():
			log.Info("shutting down")
			return
		case <-ticker.C:
		case <-wake:
			// debounce: a burst of quote messages causes a single pass,
			// and wakes trigger a pass at most once every 5s
			wait := max(time.Second, 5*time.Second-time.Since(last))
			select {
			case <-time.After(wait):
			case <-ctx.Done():
			}
			select {
			case <-wake:
			default:
			}
		}
	}
}

func pass(ctx context.Context, log *slog.Logger, eng *alerter.Engine) {
	start := time.Now()
	fired, err := eng.Pass(ctx)
	if err != nil {
		log.Error("pass", "err", err, "ms", time.Since(start).Milliseconds())
		return
	}
	log.Info("pass", "fired", fired, "ms", time.Since(start).Milliseconds())
}

// subscribe wakes the loop on every quote:* message and reconnects every 30s after a failure.
func subscribe(ctx context.Context, log *slog.Logger, addr string, wake chan<- struct{}) {
	for ctx.Err() == nil {
		err := alerter.PSubscribe(ctx, addr, "quote:*", func(string) {
			select {
			case wake <- struct{}{}:
			default:
			}
		})
		if ctx.Err() != nil {
			return
		}
		log.Warn("redis subscribe failed; polling continues", "err", err, "retry", "30s")
		select {
		case <-time.After(30 * time.Second):
		case <-ctx.Done():
		}
	}
}

func redisAddr(log *slog.Logger, raw string) string {
	if raw == "" {
		return ""
	}
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		log.Warn("REDIS_URL ignored; expected redis://host:port/db", "err", err)
		return ""
	}
	if u.Port() == "" {
		return u.Hostname() + ":6379"
	}
	return u.Host
}

func env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}
