package alerter

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

// TelegramBot talks to the Bot API with long polling, so it needs no public webhook URL.
// Linking: the web app stores a one-time code in app.notify_channels (channel 'telegram',
// verified false) and sends the user to t.me/<bot>?start=<code>; Run sees "/start <code>"
// and binds that chat to the account.
type TelegramBot struct {
	Token  string
	Base   string // https://api.telegram.org, overridable in tests
	Client *http.Client
}

func NewTelegramBot(token string) *TelegramBot {
	return &TelegramBot{Token: token, Base: "https://api.telegram.org", Client: &http.Client{Timeout: 60 * time.Second}}
}

// maxText keeps messages under Telegram's 4096-character limit.
const maxText = 4000

// TelegramText renders a delivery as plain text (no parse_mode, so nothing needs escaping).
func TelegramText(title, body string) string {
	s := "🔔 " + title
	if body = strings.TrimSpace(body); body != "" {
		s += "\n\n" + body
	}
	if utf8.RuneCountInString(s) > maxText {
		s = string([]rune(s)[:maxText-1]) + "…"
	}
	return s
}

type tgResponse struct {
	OK          bool            `json:"ok"`
	Description string          `json:"description"`
	Result      json.RawMessage `json:"result"`
}

func (b *TelegramBot) call(ctx context.Context, method string, payload any, out any) error {
	body, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, b.Base+"/bot"+b.Token+"/"+method, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := b.Client.Do(req)
	if err != nil {
		// the URL carries the token; never let it reach the logs
		return fmt.Errorf("telegram %s: %w", method, errors.Unwrap(err))
	}
	defer res.Body.Close()
	var r tgResponse
	if err := json.NewDecoder(res.Body).Decode(&r); err != nil {
		return fmt.Errorf("telegram %s: HTTP %d: %w", method, res.StatusCode, err)
	}
	if !r.OK {
		return fmt.Errorf("telegram %s: HTTP %d: %s", method, res.StatusCode, r.Description)
	}
	if out != nil {
		return json.Unmarshal(r.Result, out)
	}
	return nil
}

func (b *TelegramBot) SendText(chatID, text string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	return b.call(ctx, "sendMessage", map[string]any{
		"chat_id": chatID, "text": text, "disable_web_page_preview": true,
	}, nil)
}

type tgUpdate struct {
	UpdateID int64 `json:"update_id"`
	Message  *struct {
		Text string `json:"text"`
		Chat struct {
			ID   int64  `json:"id"`
			Type string `json:"type"`
		} `json:"chat"`
	} `json:"message"`
}

func (b *TelegramBot) updates(ctx context.Context, offset int64) ([]tgUpdate, error) {
	var out []tgUpdate
	err := b.call(ctx, "getUpdates", map[string]any{
		"offset": offset, "timeout": 30, "allowed_updates": []string{"message"},
	}, &out)
	return out, err
}

// LinkStore binds and unbinds chats; PGStore implements it as hm_alerter.
type LinkStore interface {
	// LinkTelegram verifies a pending code (≤ 30 minutes old) and stores the chat; false if no match.
	LinkTelegram(ctx context.Context, code, chatID string) (bool, error)
	UnlinkTelegram(ctx context.Context, chatID string) (int64, error)
}

var startCmd = regexp.MustCompile(`^/start(?:@\w+)?(?:\s+([A-Za-z0-9_-]{16,64}))?\s*$`)
var stopCmd = regexp.MustCompile(`^/stop(?:@\w+)?\s*$`)

// Handle answers one message and returns the reply ("" for none).
func Handle(ctx context.Context, store LinkStore, chatType, chatID, text string) (string, error) {
	text = strings.TrimSpace(text)
	if m := startCmd.FindStringSubmatch(text); m != nil {
		if chatType != "private" {
			return "Hãy nhắn riêng cho bot để kết nối tài khoản VietLens.", nil
		}
		if m[1] == "" {
			return "Chào bạn! Để nhận cảnh báo, vào VietLens → Cài đặt → Thông báo và bấm \"Kết nối Telegram\".", nil
		}
		ok, err := store.LinkTelegram(ctx, m[1], chatID)
		if err != nil {
			return "Có lỗi khi kết nối, thử lại sau ít phút.", err
		}
		if !ok {
			return "Mã kết nối không hợp lệ hoặc đã hết hạn (30 phút). Hãy bấm \"Kết nối Telegram\" lại trên VietLens.", nil
		}
		return "✅ Đã kết nối VietLens. Cảnh báo có chọn kênh Telegram sẽ gửi về đây. Gõ /stop để ngắt kết nối.", nil
	}
	if stopCmd.MatchString(text) {
		n, err := store.UnlinkTelegram(ctx, chatID)
		if err != nil {
			return "Có lỗi khi ngắt kết nối, thử lại sau ít phút.", err
		}
		if n == 0 {
			return "Chat này chưa kết nối tài khoản VietLens nào.", nil
		}
		return "Đã ngắt kết nối. Bạn sẽ không nhận cảnh báo ở đây nữa.", nil
	}
	return "Bot chỉ gửi cảnh báo của VietLens. Lệnh: /stop để ngắt kết nối.", nil
}

// Run long-polls updates until ctx ends, retrying with backoff after errors.
func (b *TelegramBot) Run(ctx context.Context, store LinkStore, log *slog.Logger) {
	var offset int64
	backoff := time.Second
	for ctx.Err() == nil {
		ups, err := b.updates(ctx, offset)
		if err != nil {
			if ctx.Err() != nil {
				return
			}
			log.Warn("telegram updates", "err", err, "retry", backoff.String())
			select {
			case <-time.After(backoff):
			case <-ctx.Done():
				return
			}
			backoff = min(backoff*2, time.Minute)
			continue
		}
		backoff = time.Second
		for _, u := range ups {
			offset = u.UpdateID + 1
			if u.Message == nil || u.Message.Text == "" {
				continue
			}
			chat := strconv.FormatInt(u.Message.Chat.ID, 10)
			reply, err := Handle(ctx, store, u.Message.Chat.Type, chat, u.Message.Text)
			if err != nil {
				log.Error("telegram handle", "err", err)
			}
			if reply != "" {
				if err := b.SendText(chat, reply); err != nil {
					log.Warn("telegram reply", "err", err)
				}
			}
		}
	}
}
