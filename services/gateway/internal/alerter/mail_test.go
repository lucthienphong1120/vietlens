package alerter

import (
	"bufio"
	"fmt"
	"net"
	"strings"
	"testing"
)

func TestBuildMessage(t *testing.T) {
	msg := string(BuildMessage("alerts@horsemoon.vn", "a@b.vn", "HPG vượt 28.50", "Giá đạt 28.50"))
	head, body, ok := strings.Cut(msg, "\r\n\r\n")
	if !ok {
		t.Fatalf("no blank line between headers and body: %q", msg)
	}
	for _, h := range []string{
		"From: alerts@horsemoon.vn", "To: a@b.vn", "MIME-Version: 1.0",
		"Content-Type: text/plain; charset=UTF-8",
	} {
		if !strings.Contains(head, h) {
			t.Errorf("headers missing %q:\n%s", h, head)
		}
	}
	if !strings.Contains(head, "Subject: =?UTF-8?") {
		t.Errorf("subject not MIME-encoded:\n%s", head)
	}
	if strings.Contains(head, "vượt") {
		t.Errorf("raw non-ASCII leaked into headers:\n%s", head)
	}
	if strings.Contains(strings.ReplaceAll(head, "\r\n", ""), "\n") {
		t.Errorf("bare LF in headers")
	}
	if !strings.Contains(body, "Giá đạt 28.50") {
		t.Errorf("body missing: %q", body)
	}
}

func TestNewSMTPMailer(t *testing.T) {
	m, err := NewSMTPMailer("smtp://localhost:1025", "alerts@horsemoon.vn")
	if err != nil {
		t.Fatal(err)
	}
	if m.Addr != "localhost:1025" || m.From != "alerts@horsemoon.vn" {
		t.Errorf("got Addr=%q From=%q", m.Addr, m.From)
	}
	if m.Auth != nil {
		t.Error("no credentials in the URL must mean no AUTH (Mailpit in dev)")
	}
	if _, err := NewSMTPMailer("http://localhost:1025", "x@y.z"); err == nil {
		t.Error("expected error for non-smtp scheme")
	}

	m, err = NewSMTPMailer("smtp://user:s3cret@mail.example.vn:2525", "alerts@horsemoon.vn")
	if err != nil {
		t.Fatal(err)
	}
	if m.Addr != "mail.example.vn:2525" || m.Auth == nil {
		t.Errorf("credentials must enable AUTH: Addr=%q Auth=%v", m.Addr, m.Auth)
	}
}

// fakeSMTP speaks just enough ESMTP for one message; with requireAuth it answers 550 to MAIL
// until AUTH succeeds, like SMTP2GO's "relay access denied - please authenticate".
func fakeSMTP(t *testing.T, requireAuth bool) (addr string, done <-chan error) {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ln.Close() })
	out := make(chan error, 1)
	go func() {
		conn, err := ln.Accept()
		if err != nil {
			out <- err
			return
		}
		defer conn.Close()
		r := bufio.NewReader(conn)
		reply := func(s string) { _, _ = fmt.Fprintf(conn, "%s\r\n", s) }
		reply("220 fake ESMTP")
		authed := false
		for {
			line, err := r.ReadString('\n')
			if err != nil {
				out <- err
				return
			}
			up := strings.ToUpper(strings.TrimRight(line, "\r\n"))
			switch {
			case strings.HasPrefix(up, "EHLO"), strings.HasPrefix(up, "HELO"):
				reply("250-fake")
				reply("250-AUTH PLAIN")
				reply("250 OK")
			case strings.HasPrefix(up, "AUTH PLAIN"):
				authed = true
				reply("235 2.7.0 authenticated")
			case strings.HasPrefix(up, "MAIL FROM"):
				if requireAuth && !authed {
					reply("550 relay access denied - please authenticate")
					continue
				}
				reply("250 OK")
			case strings.HasPrefix(up, "RCPT TO"), strings.HasPrefix(up, "RSET"):
				reply("250 OK")
			case up == "DATA":
				reply("354 go ahead")
				for {
					l, err := r.ReadString('\n')
					if err != nil {
						out <- err
						return
					}
					if l == ".\r\n" {
						break
					}
				}
				reply("250 OK")
			case up == "QUIT":
				reply("221 bye")
				out <- nil
				return
			default:
				reply("250 OK")
			}
		}
	}()
	return ln.Addr().String(), out
}

func TestSendAuthenticatesWhenURLHasCredentials(t *testing.T) {
	addr, done := fakeSMTP(t, true)
	m, err := NewSMTPMailer("smtp://user:s3cret@"+addr, "alerts@horsemoon.vn")
	if err != nil {
		t.Fatal(err)
	}
	if err := m.Send("a@b.vn", "HPG vượt 28.50", "Giá đạt 28.50"); err != nil {
		t.Fatalf("send: %v", err)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
}

func TestSendWithoutCredentialsIsRejectedByAuthenticatedRelay(t *testing.T) {
	addr, _ := fakeSMTP(t, true)
	m, err := NewSMTPMailer("smtp://"+addr, "alerts@horsemoon.vn")
	if err != nil {
		t.Fatal(err)
	}
	err = m.Send("a@b.vn", "test", "body")
	if err == nil || !strings.Contains(err.Error(), "550") {
		t.Fatalf("want the relay's 550, got %v", err)
	}
}
