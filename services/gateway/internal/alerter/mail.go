package alerter

import (
	"crypto/tls"
	"fmt"
	"mime"
	"net"
	"net/mail"
	"net/smtp"
	"net/url"
	"strings"
	"time"
)

// SMTPMailer sends plain-text mail. When SMTP_URL carries credentials it authenticates with
// AUTH PLAIN over STARTTLS, which relays such as SMTP2GO require; without credentials it keeps
// the unauthenticated conversation Mailpit accepts in dev.
type SMTPMailer struct {
	Addr, From string
	Host       string
	Auth       smtp.Auth
}

// NewSMTPMailer parses smtp://[user:pass@]host[:port]; from may be "Name <addr>" or a bare address.
func NewSMTPMailer(rawURL, from string) (*SMTPMailer, error) {
	u, err := url.Parse(rawURL)
	if err != nil || u.Scheme != "smtp" || u.Hostname() == "" {
		return nil, fmt.Errorf("alerter: SMTP_URL must look like smtp://[user:pass@]host:port, got %q", rawURL)
	}
	port := u.Port()
	if port == "" {
		port = "25"
	}
	m := &SMTPMailer{Addr: net.JoinHostPort(u.Hostname(), port), From: from, Host: u.Hostname()}
	if u.User != nil {
		if user := u.User.Username(); user != "" {
			pass, _ := u.User.Password()
			m.Auth = smtp.PlainAuth("", user, pass, u.Hostname())
		}
	}
	return m, nil
}

func (m *SMTPMailer) Send(to, subject, body string) error {
	sender, err := mail.ParseAddress(m.From)
	if err != nil {
		return fmt.Errorf("alerter: bad MAIL_FROM: %w", err)
	}
	conn, err := net.DialTimeout("tcp", m.Addr, 10*time.Second)
	if err != nil {
		return err
	}
	_ = conn.SetDeadline(time.Now().Add(30 * time.Second))
	c, err := smtp.NewClient(conn, m.Host)
	if err != nil {
		_ = conn.Close()
		return err
	}
	defer c.Close()
	if ok, _ := c.Extension("STARTTLS"); ok {
		if err := c.StartTLS(&tls.Config{ServerName: m.Host}); err != nil {
			return err
		}
	}
	if m.Auth != nil {
		if ok, _ := c.Extension("AUTH"); !ok {
			return fmt.Errorf("alerter: %s does not offer AUTH", m.Host)
		}
		if err := c.Auth(m.Auth); err != nil {
			return err
		}
	}
	if err := c.Mail(sender.Address); err != nil {
		return err
	}
	if err := c.Rcpt(to); err != nil {
		return err
	}
	w, err := c.Data()
	if err != nil {
		return err
	}
	if _, err := w.Write(BuildMessage(m.From, to, subject, body)); err != nil {
		return err
	}
	if err := w.Close(); err != nil {
		return err
	}
	return c.Quit()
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
