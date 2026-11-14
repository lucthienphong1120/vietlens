package alerter

import (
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
	if _, err := NewSMTPMailer("http://localhost:1025", "x@y.z"); err == nil {
		t.Error("expected error for non-smtp scheme")
	}
}
