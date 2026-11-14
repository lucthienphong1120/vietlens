package alerter

import (
	"bufio"
	"context"
	"io"
	"net"
	"testing"
	"time"
)

func TestPSubscribeParsesMessages(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()

	const wantCmd = "*2\r\n$10\r\nPSUBSCRIBE\r\n$7\r\nquote:*\r\n"
	gotCmd := make(chan string, 1)
	go func() {
		c, err := ln.Accept()
		if err != nil {
			return
		}
		defer c.Close()
		buf := make([]byte, len(wantCmd))
		if _, err := io.ReadFull(bufio.NewReader(c), buf); err != nil {
			gotCmd <- "read error: " + err.Error()
			return
		}
		gotCmd <- string(buf)
		io.WriteString(c, "*3\r\n$10\r\npsubscribe\r\n$7\r\nquote:*\r\n:1\r\n")
		io.WriteString(c, "*4\r\n$8\r\npmessage\r\n$7\r\nquote:*\r\n$9\r\nquote:HPG\r\n$2\r\n{}\r\n")
		io.WriteString(c, "*4\r\n$8\r\npmessage\r\n$7\r\nquote:*\r\n$9\r\nquote:VNM\r\n$2\r\n{}\r\n")
		io.Copy(io.Discard, c) // hold open until client closes
	}()

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	msgs := make(chan string, 4)
	done := make(chan error, 1)
	go func() {
		done <- PSubscribe(ctx, ln.Addr().String(), "quote:*", func(ch string) { msgs <- ch })
	}()

	for _, want := range []string{"quote:HPG", "quote:VNM"} {
		select {
		case got := <-msgs:
			if got != want {
				t.Errorf("channel = %q, want %q", got, want)
			}
		case <-ctx.Done():
			t.Fatalf("timed out waiting for %s", want)
		}
	}
	if c := <-gotCmd; c != wantCmd {
		t.Errorf("command = %q, want %q", c, wantCmd)
	}
	cancel()
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("PSubscribe did not return after ctx cancel")
	}
}
