package alerter

import (
	"fmt"
	"mime"
	"net/mail"
	"net/smtp"
	"net/url"
	"strings"
	"time"
)

// SMTPMailer sends plain-text mail without auth (Mailpit in dev).
type SMTPMailer struct{ Addr, From string }

// NewSMTPMailer parses smtp://host[:port]; from may be "Name <addr>" or a bare address.
func NewSMTPMailer(rawURL, from string) (*SMTPMailer, error) {
	u, err := url.Parse(rawURL)
	if err != nil || u.Scheme != "smtp" || u.Hostname() == "" {
		return nil, fmt.Errorf("alerter: SMTP_URL must look like smtp://host:port, got %q", rawURL)
	}
	port := u.Port()
	if port == "" {
		port = "25"
	}
	return &SMTPMailer{Addr: u.Hostname() + ":" + port, From: from}, nil
}

func (m *SMTPMailer) Send(to, subject, body string) error {
	sender, err := mail.ParseAddress(m.From)
	if err != nil {
		return fmt.Errorf("alerter: bad MAIL_FROM: %w", err)
	}
	return smtp.SendMail(m.Addr, nil, sender.Address, []string{to}, BuildMessage(m.From, to, subject, body))
}

// BuildMessage renders an RFC 5322 message with a MIME-encoded subject and CRLF line ends.
func BuildMessage(from, to, subject, body string) []byte {
	body = strings.ReplaceAll(strings.ReplaceAll(body, "\r\n", "\n"), "\n", "\r\n")
	h := []string{
		"From: " + from,
		"To: " + to,
		"Subject: " + mime.QEncoding.Encode("UTF-8", subject),
		"Date: " + time.Now().Format(time.RFC1123Z),
		"MIME-Version: 1.0",
		"Content-Type: text/plain; charset=UTF-8",
		"Content-Transfer-Encoding: 8bit",
	}
	return []byte(strings.Join(h, "\r\n") + "\r\n\r\n" + body + "\r\n")
}
