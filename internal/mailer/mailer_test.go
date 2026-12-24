package mailer

import (
	"context"
	"net"
	"strings"
	"testing"
	"time"

	"github.com/renatobardi/oute-draw/internal/mailtest"
)

func TestBuildCannotAddHeadersFromText(t *testing.T) {
	raw, err := Build("Draw <draw@exemplo.test>", Message{To: "bia@exemplo.test", Subject: "Plano\r\nBcc: alvo@exemplo.test", Body: "linha\r\n.\r\nQUIT\r\nBcc: alvo@exemplo.test"}, time.Unix(0, 0))
	if err != nil {
		t.Fatal(err)
	}
	head, _, _ := strings.Cut(string(raw), "\r\n\r\n")
	for _, line := range strings.Split(head, "\r\n") {
		if strings.HasPrefix(strings.ToLower(line), "bcc:") {
			t.Fatalf("header injected: %q", head)
		}
	}
	if !strings.Contains(head, "Subject: ") || strings.Count(head, "\r\nSubject:") != 1 {
		t.Fatalf("head = %q", head)
	}
}

func TestBuildRefusesBadAddresses(t *testing.T) {
	for _, to := range []string{"", "sem-arroba", "a@b.test\r\nBcc: c@d.test", "a@b.test, c@d.test"} {
		if _, err := Build("draw@exemplo.test", Message{To: to, Subject: "s", Body: "b"}, time.Now()); err == nil {
			t.Errorf("to %q accepted", to)
		}
	}
	if _, err := Build("lixo", Message{To: "a@b.test", Subject: "s", Body: "b"}, time.Now()); err == nil {
		t.Error("bad from accepted")
	}
}

func TestSendDeliversAndOffIsAnError(t *testing.T) {
	srv := mailtest.Start(t)
	cfg := Config{Host: srv.Host, Port: srv.Port, From: "Draw <draw@exemplo.test>"}
	if err := Send(context.Background(), cfg, Message{To: "bia@exemplo.test", Subject: "Olá ação", Body: "Texto com acentuação\n.ponto\n"}); err != nil {
		t.Fatal(err)
	}
	got := srv.Messages()
	if len(got) != 1 || got[0].To != "bia@exemplo.test" || got[0].From != "draw@exemplo.test" {
		t.Fatalf("messages = %+v", got)
	}
	if err := Send(context.Background(), Config{}, Message{To: "bia@exemplo.test"}); err == nil {
		t.Fatal("sending with no config must fail, not pretend")
	}
}

func TestSendAuthenticatesOnALocalServerAndRefusesWrongPassword(t *testing.T) {
	srv := mailtest.Start(t)
	srv.User, srv.Password = "draw", "certa"
	cfg := Config{Host: srv.Host, Port: srv.Port, From: "draw@exemplo.test", User: "draw", Password: "certa"}
	if err := Send(context.Background(), cfg, Message{To: "bia@exemplo.test", Subject: "s", Body: "b"}); err != nil || srv.Authenticated() != 1 {
		t.Fatalf("right password: %v, authed=%d", err, srv.Authenticated())
	}
	cfg.Password = "errada"
	err := Send(context.Background(), cfg, Message{To: "bia@exemplo.test", Subject: "s", Body: "b"})
	if err == nil || strings.Contains(err.Error(), "errada") {
		t.Fatalf("wrong password: err = %v", err)
	}
	if len(srv.Messages()) != 1 {
		t.Fatalf("a refused login sent a message: %+v", srv.Messages())
	}
}

func TestSendReportsAServerThatRefusesAndOneThatIsDown(t *testing.T) {
	srv := mailtest.Start(t)
	srv.Fail(1)
	cfg := Config{Host: srv.Host, Port: srv.Port, From: "draw@exemplo.test"}
	if err := Send(context.Background(), cfg, Message{To: "bia@exemplo.test", Subject: "s", Body: "b"}); err == nil {
		t.Fatal("a 451 must be an error")
	}
	cfg.Port = 1 // nothing listens there
	if err := Send(context.Background(), cfg, Message{To: "bia@exemplo.test", Subject: "s", Body: "b"}); err == nil {
		t.Fatal("a closed port must be an error")
	}
}

func TestSendRefusesPlainTextToAServerThatIsNotLocal(t *testing.T) {
	srv := mailtest.Start(t) // no STARTTLS
	srv.User, srv.Password = "draw", "certa"
	isLoopback = func(net.Addr) bool { return false }
	t.Cleanup(func() {
		isLoopback = func(a net.Addr) bool { t, ok := a.(*net.TCPAddr); return ok && t.IP.IsLoopback() }
	})
	cfg := Config{Host: srv.Host, Port: srv.Port, From: "draw@exemplo.test", User: "draw", Password: "certa"}
	err := Send(context.Background(), cfg, Message{To: "bia@exemplo.test", Subject: "s", Body: "b"})
	if err == nil || !strings.Contains(err.Error(), "STARTTLS") {
		t.Fatalf("err = %v, want a refusal that names STARTTLS", err)
	}
	if len(srv.Messages()) != 0 || srv.Authenticated() != 0 {
		t.Fatalf("something went in clear text: %d messages, %d logins", len(srv.Messages()), srv.Authenticated())
	}
}

// trust makes Send accept the certificate of a test server and treat its port as it asks.
func trust(t *testing.T, srv *mailtest.Server, implicit bool) {
	t.Helper()
	oldRoots, oldImplicit, oldLoop := tlsRoots, implicitTLS, isLoopback
	tlsRoots = srv.Roots
	implicitTLS = func(p int) bool { return implicit && p == srv.Port }
	// Pretend the server is far away: only the encryption may justify sending the password.
	isLoopback = func(net.Addr) bool { return false }
	t.Cleanup(func() { tlsRoots, implicitTLS, isLoopback = oldRoots, oldImplicit, oldLoop })
}

func TestSendUpgradesWithSTARTTLSAgainstARealServer(t *testing.T) {
	srv := mailtest.StartTLS(t)
	srv.User, srv.Password = "draw", "certa"
	trust(t, srv, false)
	cfg := Config{Host: srv.Host, Port: srv.Port, From: "draw@exemplo.test", User: "draw", Password: "certa"}
	if err := Send(context.Background(), cfg, Message{To: "bia@exemplo.test", Subject: "s", Body: "b"}); err != nil {
		t.Fatal(err)
	}
	got := srv.Messages()
	if len(got) != 1 || !got[0].TLS || srv.Authenticated() != 1 {
		t.Fatalf("messages = %+v, logins = %d: want one message sent over TLS", got, srv.Authenticated())
	}
}

func TestSendSpeaksTLSFromTheFirstByteOnImplicitTLSPorts(t *testing.T) {
	srv := mailtest.StartImplicitTLS(t)
	srv.User, srv.Password = "draw", "certa"
	trust(t, srv, true)
	cfg := Config{Host: srv.Host, Port: srv.Port, From: "draw@exemplo.test", User: "draw", Password: "certa"}
	if err := Send(context.Background(), cfg, Message{To: "bia@exemplo.test", Subject: "s", Body: "b"}); err != nil {
		t.Fatal(err)
	}
	if got := srv.Messages(); len(got) != 1 || !got[0].TLS {
		t.Fatalf("messages = %+v: want one message sent over TLS", got)
	}
}

func TestSendRefusesACertificateItDoesNotTrust(t *testing.T) {
	for name, start := range map[string]func(testing.TB) *mailtest.Server{"STARTTLS": mailtest.StartTLS, "TLS": mailtest.StartImplicitTLS} {
		srv := start(t)
		srv.User, srv.Password = "draw", "certa"
		trust(t, srv, name == "TLS")
		tlsRoots = nil // the system's authorities do not know this certificate
		cfg := Config{Host: srv.Host, Port: srv.Port, From: "draw@exemplo.test", User: "draw", Password: "certa"}
		if err := Send(context.Background(), cfg, Message{To: "bia@exemplo.test", Subject: "s", Body: "b"}); err == nil {
			t.Errorf("%s: an untrusted certificate was accepted", name)
		}
		if len(srv.Messages()) != 0 || srv.Authenticated() != 0 {
			t.Errorf("%s: password or message went to a server that could not be verified", name)
		}
	}
}
