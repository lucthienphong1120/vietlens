package alerter

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
	"unicode/utf8"
)

type fakeMessenger struct {
	sent []string // chat|text
	err  error
}

func (m *fakeMessenger) SendText(chat, text string) error {
	if m.err != nil {
		return m.err
	}
	m.sent = append(m.sent, chat+"|"+text)
	return nil
}

func linkedRule(prefs Prefs) RuleCtx {
	r := newRule(true, prefs)
	r.TelegramChat = "777"
	return r
}

func TestTelegramDelivery(t *testing.T) {
	ctx := context.Background()
	night := time.Date(2026, 11, 8, 16, 30, 0, 0, time.UTC) // 23:30 VN
	quiet := Prefs{QuietFrom: "22:00", QuietTo: "07:00"}

	t.Run("linked chat gets the message", func(t *testing.T) {
		s := &fakeStore{rules: []RuleCtx{linkedRule(Prefs{})}, facts: Facts{Price: fp(29)}}
		tg := &fakeMessenger{}
		e := newEngine(s, &fakeMailer{}, t0)
		e.Telegram = tg
		if n, err := e.Pass(ctx); err != nil || n != 1 {
			t.Fatalf("Pass = %d, %v", n, err)
		}
		if d, _ := s.byChannel("telegram"); d.Status != "sent" {
			t.Errorf("telegram = %+v", d)
		}
		if len(tg.sent) != 1 || !strings.HasPrefix(tg.sent[0], "777|🔔 ") {
			t.Errorf("sent = %v", tg.sent)
		}
	})

	t.Run("no bot configured is skipped", func(t *testing.T) {
		s := &fakeStore{rules: []RuleCtx{linkedRule(Prefs{})}, facts: Facts{Price: fp(29)}}
		_, _ = newEngine(s, &fakeMailer{}, t0).Pass(ctx)
		if d, _ := s.byChannel("telegram"); d.Status != "skipped" || !strings.Contains(d.Error, "cấu hình") {
			t.Errorf("telegram = %+v", d)
		}
	})

	t.Run("send failure marks failed", func(t *testing.T) {
		s := &fakeStore{rules: []RuleCtx{linkedRule(Prefs{})}, facts: Facts{Price: fp(29)}}
		e := newEngine(s, &fakeMailer{}, t0)
		e.Telegram = &fakeMessenger{err: errors.New("403 blocked")}
		_, _ = e.Pass(ctx)
		if d, _ := s.byChannel("telegram"); d.Status != "failed" {
			t.Errorf("telegram = %+v", d)
		}
	})

	t.Run("quiet hours queue then flush", func(t *testing.T) {
		s := &fakeStore{rules: []RuleCtx{linkedRule(quiet)}, facts: Facts{Price: fp(29)}}
		tg := &fakeMessenger{}
		e := newEngine(s, &fakeMailer{}, night)
		e.Telegram = tg
		_, _ = e.Pass(ctx)
		if d, _ := s.byChannel("telegram"); d.Status != "queued" || len(tg.sent) != 0 {
			t.Fatalf("at night telegram = %+v sent=%v", d, tg.sent)
		}
		e.Now = func() time.Time { return t0 }
		_, _ = e.Pass(ctx)
		if d, _ := s.byChannel("telegram"); d.Status != "sent" || len(tg.sent) != 1 {
			t.Errorf("after quiet telegram = %+v sent=%v", d, tg.sent)
		}
	})

	t.Run("queued but unlinked before flush is skipped", func(t *testing.T) {
		s := &fakeStore{rules: []RuleCtx{linkedRule(quiet)}, facts: Facts{Price: fp(29)}}
		e := newEngine(s, &fakeMailer{}, night)
		e.Telegram = &fakeMessenger{}
		_, _ = e.Pass(ctx)
		s.rules[0].TelegramChat = ""
		e.Now = func() time.Time { return t0 }
		_, _ = e.Pass(ctx)
		if d, _ := s.byChannel("telegram"); d.Status != "skipped" {
			t.Errorf("telegram = %+v", d)
		}
	})
}

type fakeLinks struct {
	codes  map[string]string // code → owner
	linked map[string]string // chat → owner
	err    error
}

func (f *fakeLinks) LinkTelegram(_ context.Context, code, chat string) (bool, error) {
	if f.err != nil {
		return false, f.err
	}
	owner, ok := f.codes[code]
	if ok {
		delete(f.codes, code)
		f.linked[chat] = owner
	}
	return ok, nil
}

func (f *fakeLinks) UnlinkTelegram(_ context.Context, chat string) (int64, error) {
	if _, ok := f.linked[chat]; !ok {
		return 0, nil
	}
	delete(f.linked, chat)
	return 1, nil
}

func TestHandle(t *testing.T) {
	ctx := context.Background()
	code := "abcDEF123_-xyz7890"
	f := &fakeLinks{codes: map[string]string{code: "u1"}, linked: map[string]string{}}

	cases := []struct {
		name, chatType, text, want string
	}{
		{"group refused", "group", "/start " + code, "nhắn riêng"},
		{"bare start explains", "private", "/start", "Kết nối Telegram"},
		{"bad code", "private", "/start zzzzzzzzzzzzzzzzzz", "không hợp lệ"},
		{"good code links", "private", "/start " + code, "Đã kết nối"},
		{"code is one-time", "private", "/start " + code, "không hợp lệ"},
		{"stop unlinks", "private", "/stop", "Đã ngắt"},
		{"stop again", "private", "/stop", "chưa kết nối"},
		{"other text", "private", "hello", "/stop"},
	}
	for _, c := range cases {
		got, err := Handle(ctx, f, c.chatType, "42", c.text)
		if err != nil || !strings.Contains(got, c.want) {
			t.Errorf("%s: Handle(%q) = %q, %v; want it to contain %q", c.name, c.text, got, err, c.want)
		}
	}
	f.err = errors.New("db down")
	if _, err := Handle(ctx, f, "private", "42", "/start "+strings.Repeat("a", 20)); err == nil {
		t.Error("store error not returned")
	}
}

func TestTelegramText(t *testing.T) {
	if got := TelegramText("HPG vượt 28", " Giá 29 \n"); got != "🔔 HPG vượt 28\n\nGiá 29" {
		t.Errorf("got %q", got)
	}
	long := TelegramText("t", strings.Repeat("ạ", 5000))
	if n := utf8.RuneCountInString(long); n != maxText || !strings.HasSuffix(long, "…") {
		t.Errorf("long message has %d runes", n)
	}
}

func TestTelegramBotAPI(t *testing.T) {
	var got map[string]any
	var path string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		path = r.URL.Path
		_ = json.NewDecoder(r.Body).Decode(&got)
		if got["chat_id"] == "bad" {
			_, _ = w.Write([]byte(`{"ok":false,"description":"Forbidden: bot was blocked by the user"}`))
			return
		}
		_, _ = w.Write([]byte(`{"ok":true,"result":{}}`))
	}))
	defer srv.Close()
	b := NewTelegramBot("TOKEN")
	b.Base = srv.URL
	if err := b.SendText("42", "hi"); err != nil {
		t.Fatal(err)
	}
	if path != "/botTOKEN/sendMessage" || got["chat_id"] != "42" || got["text"] != "hi" {
		t.Errorf("path=%s body=%v", path, got)
	}
	if err := b.SendText("bad", "hi"); err == nil || !strings.Contains(err.Error(), "blocked") {
		t.Errorf("err = %v", err)
	}
}
