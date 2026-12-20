// Package mailtest is a tiny SMTP server for tests: it takes every message and keeps it.
// Only tests import it, so it never reaches the binary.
package mailtest

import (
	"bufio"
	"encoding/base64"
	"net"
	"strconv"
	"strings"
	"sync"
	"testing"
)

// Mail is one message the server took.
type Mail struct {
	From, To string
	Data     string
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
}

// Start listens on 127.0.0.1 and stops with the test.
func Start(t testing.TB) *Server {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	a := ln.Addr().(*net.TCPAddr)
	s := &Server{Host: "127.0.0.1", Port: a.Port, ln: ln}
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
	defer c.Close()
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
			if s.User != "" {
				say("250-mailtest")
				say("250 AUTH PLAIN")
			} else {
				say("250 mailtest")
			}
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
			cur = Mail{From: addr(line)}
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
