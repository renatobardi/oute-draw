// Package mailtest is a tiny SMTP server for tests: it takes every message and keeps it.
// Only tests import it, so it never reaches the binary.
package mailtest

import (
	"bufio"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"math/big"
	"net"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

// Mail is one message the server took.
type Mail struct {
	From, To string
	Data     string
	// TLS says the message came in over an encrypted connection.
	TLS bool
}

type Server struct {
	Host string
	Port int

	mu   sync.Mutex
	mail []Mail
	// FailNext makes the next n messages end with a 451 after DATA.
	failNext int
	// User and Password, when set, are required (AUTH PLAIN).
	User, Password string
	authed         int
	ln             net.Listener

	// Roots trusts the certificate of a TLS server; nil for a clear-text one.
	Roots *x509.CertPool
	cert  *tls.Config
	// implicit: TLS from the first byte (port 465). Otherwise STARTTLS is offered when cert is set.
	implicit bool
}

// StartTLS is Start for a server that offers STARTTLS (port 587). Roots trusts its certificate.
func StartTLS(t testing.TB) *Server {
	t.Helper()
	return start(t, true, false)
}

// StartImplicitTLS is Start for a server that speaks TLS from the first byte (port 465).
func StartImplicitTLS(t testing.TB) *Server {
	t.Helper()
	return start(t, true, true)
}

// selfSigned makes a certificate for 127.0.0.1 and the pool that trusts it.
func selfSigned(t testing.TB) (*tls.Config, *x509.CertPool) {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	tpl := &x509.Certificate{
		SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: "mailtest"},
		NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(time.Hour),
		KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		IPAddresses: []net.IP{net.ParseIP("127.0.0.1")}, IsCA: true, BasicConstraintsValid: true,
	}
	der, err := x509.CreateCertificate(rand.Reader, tpl, tpl, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	leaf, err := x509.ParseCertificate(der)
	if err != nil {
		t.Fatal(err)
	}
	pool := x509.NewCertPool()
	pool.AddCert(leaf)
	return &tls.Config{Certificates: []tls.Certificate{{Certificate: [][]byte{der}, PrivateKey: key}}, MinVersion: tls.VersionTLS12}, pool
}

// Start listens on 127.0.0.1 and stops with the test.
func Start(t testing.TB) *Server {
	t.Helper()
	return start(t, false, false)
}

// start sets the TLS fields before the first connection can be accepted, so the serving
// goroutines never race with the setup.
func start(t testing.TB, withTLS, implicit bool) *Server {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	a := ln.Addr().(*net.TCPAddr)
	s := &Server{Host: "127.0.0.1", Port: a.Port, ln: ln, implicit: implicit}
	if withTLS {
		s.cert, s.Roots = selfSigned(t)
	}
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			go s.serve(c)
		}
	}()
	t.Cleanup(func() { ln.Close() })
	return s
}

func (s *Server) Messages() []Mail {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]Mail(nil), s.mail...)
}

// Fail makes the next n messages be refused with a temporary error.
func (s *Server) Fail(n int) {
	s.mu.Lock()
	s.failNext = n
	s.mu.Unlock()
}

// Authenticated is how many connections gave the right user and password.
func (s *Server) Authenticated() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.authed
}

func (s *Server) serve(c net.Conn) {
	defer func() { c.Close() }()
	secure := false
	if s.implicit {
		c = tls.Server(c, s.cert)
		secure = true
	}
	r := bufio.NewReader(c)
	say := func(line string) { _, _ = c.Write([]byte(line + "\r\n")) }
	say("220 mailtest ready")
	var cur Mail
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			return
		}
		line = strings.TrimRight(line, "\r\n")
		up := strings.ToUpper(line)
		switch {
		case strings.HasPrefix(up, "EHLO"), strings.HasPrefix(up, "HELO"):
			ext := []string{"mailtest"}
			if s.cert != nil && !secure {
				ext = append(ext, "STARTTLS")
			}
			if s.User != "" {
				ext = append(ext, "AUTH PLAIN")
			}
			for i, e := range ext {
				if i == len(ext)-1 {
					say("250 " + e)
				} else {
					say("250-" + e)
				}
			}
		case up == "STARTTLS" && s.cert != nil && !secure:
			say("220 go ahead")
			c = tls.Server(c, s.cert)
			r = bufio.NewReader(c)
			secure = true
		case strings.HasPrefix(up, "AUTH PLAIN"):
			f := strings.Fields(line)
			raw, _ := base64.StdEncoding.DecodeString(f[len(f)-1])
			parts := strings.Split(string(raw), "\x00")
			if len(parts) == 3 && parts[1] == s.User && parts[2] == s.Password {
				s.mu.Lock()
				s.authed++
				s.mu.Unlock()
				say("235 ok")
			} else {
				say("535 bad credentials")
			}
		case strings.HasPrefix(up, "MAIL FROM:"):
			if s.User != "" && s.Authenticated() == 0 {
				say("530 auth required")
				continue
			}
			cur = Mail{From: addr(line), TLS: secure}
			say("250 ok")
		case strings.HasPrefix(up, "RCPT TO:"):
			cur.To = addr(line)
			say("250 ok")
		case up == "DATA":
			say("354 go")
			var b strings.Builder
			for {
				l, err := r.ReadString('\n')
				if err != nil {
					return
				}
				if l == ".\r\n" {
					break
				}
				b.WriteString(strings.TrimPrefix(l, "."))
			}
			s.mu.Lock()
			fail := s.failNext > 0
			if fail {
				s.failNext--
			} else {
				cur.Data = b.String()
				s.mail = append(s.mail, cur)
			}
			s.mu.Unlock()
			if fail {
				say("451 try later")
			} else {
				say("250 queued " + strconv.Itoa(len(s.Messages())))
			}
		case up == "QUIT":
			say("221 bye")
			return
		default:
			say("250 ok")
		}
	}
}

func addr(line string) string {
	i, j := strings.Index(line, "<"), strings.LastIndex(line, ">")
	if i < 0 || j < i {
		return ""
	}
	return line[i+1 : j]
}
