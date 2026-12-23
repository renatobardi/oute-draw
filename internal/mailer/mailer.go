// Package mailer sends plain-text e-mail through any SMTP server (#150). It is off
// unless the host and the sender are set, and it never logs the password.
package mailer

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"mime"
	"mime/quotedprintable"
	"net"
	"net/mail"
	"net/smtp"
	"strconv"
	"strings"
	"time"
	"unicode"
)

// Config comes from DRAW_SMTP_*. Port 465 means TLS from the first byte; any other
// port starts in clear text and upgrades with STARTTLS when the server offers it.
type Config struct {
	Host     string
	Port     int
	User     string
	Password string
	From     string
}

// Enabled reports whether there is enough to send: a host and a sender.
func (c Config) Enabled() bool { return c.Host != "" && c.From != "" }

// Missing names the variables that keep e-mail off, for the startup log. Empty when
// the whole set is absent (off on purpose) or complete.
func (c Config) Missing() []string {
	if c.Host == "" && c.From == "" {
		return nil
	}
	var out []string
	if c.Host == "" {
		out = append(out, "DRAW_SMTP_HOST")
	}
	if c.From == "" {
		out = append(out, "DRAW_SMTP_FROM")
	}
	return out
}

// Message is one e-mail. Subject and body are text from people: the sender cleans them.
type Message struct {
	To      string
	Subject string
	Body    string
}

const (
	dialTimeout = 10 * time.Second
	ioTimeout   = 30 * time.Second
)

// oneLine turns any text into a single line with no control characters, so a name or a
// title cannot add a header or end the message. The characters that reorder text go away:
// they would let a name rewrite how the rest of the subject reads.
func oneLine(s string) string {
	var b strings.Builder
	for _, r := range s {
		if unicode.Is(unicode.Bidi_Control, r) {
			continue
		}
		if unicode.IsControl(r) {
			r = ' '
		}
		b.WriteRune(r)
	}
	return strings.Join(strings.Fields(b.String()), " ")
}

// Build returns the bytes of the message, headers included.
func Build(from, to, subject, body string, now time.Time) ([]byte, error) {
	f, err := mail.ParseAddress(from)
	if err != nil {
		return nil, fmt.Errorf("from address: %w", err)
	}
	t, err := mail.ParseAddress(to)
	if err != nil {
		return nil, fmt.Errorf("to address: %w", err)
	}
	var b strings.Builder
	b.WriteString("From: " + f.String() + "\r\n")
	b.WriteString("To: " + t.String() + "\r\n")
	// Encode puts a space between encoded words; there the header may be folded, and has to
	// be: a line of a message holds at most 998 bytes.
	b.WriteString("Subject: " + strings.ReplaceAll(mime.QEncoding.Encode("utf-8", oneLine(subject)), "?= =?", "?=\r\n =?") + "\r\n")
	b.WriteString("Date: " + now.UTC().Format(time.RFC1123Z) + "\r\n")
	b.WriteString("MIME-Version: 1.0\r\n")
	b.WriteString("Content-Type: text/plain; charset=utf-8\r\n")
	b.WriteString("Content-Transfer-Encoding: quoted-printable\r\n")
	b.WriteString("Auto-Submitted: auto-generated\r\n\r\n")
	w := quotedprintable.NewWriter(&b)
	if _, err := w.Write([]byte(strings.ReplaceAll(body, "\r\n", "\n"))); err != nil {
		return nil, err
	}
	if err := w.Close(); err != nil {
		return nil, err
	}
	return []byte(b.String()), nil
}

// isLoopback says whether addr is this machine. A variable so a test can pretend it is not.
var isLoopback = func(addr net.Addr) bool {
	t, ok := addr.(*net.TCPAddr)
	return ok && t.IP.IsLoopback()
}

// tlsRoots is the set of authorities that vouch for the server; nil means the system's.
// A variable so a test can trust its own certificate.
var tlsRoots *x509.CertPool

// implicitTLS says whether a port speaks TLS from the first byte. A variable so a test
// can use a port that is not 465.
var implicitTLS = func(port int) bool { return port == 465 }

func tlsConfig(host string) *tls.Config {
	return &tls.Config{ServerName: host, MinVersion: tls.VersionTLS12, RootCAs: tlsRoots}
}

// Send delivers m. It returns after the server accepted the message or on the first error.
func Send(ctx context.Context, c Config, m Message) error {
	if !c.Enabled() {
		return errors.New("smtp is not configured")
	}
	raw, err := Build(c.From, m.To, m.Subject, m.Body, time.Now())
	if err != nil {
		return err
	}
	from, _ := mail.ParseAddress(c.From)
	to, _ := mail.ParseAddress(m.To)

	port := c.Port
	if port == 0 {
		port = 587
	}
	addr := net.JoinHostPort(c.Host, strconv.Itoa(port))
	d := net.Dialer{Timeout: dialTimeout}
	conn, err := d.DialContext(ctx, "tcp", addr)
	if err != nil {
		return fmt.Errorf("connect: %w", err)
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(ioTimeout))
	if implicitTLS(port) {
		conn = tls.Client(conn, tlsConfig(c.Host))
	}
	cl, err := smtp.NewClient(conn, c.Host)
	if err != nil {
		return fmt.Errorf("greeting: %w", err)
	}
	defer cl.Close()
	if !implicitTLS(port) {
		if ok, _ := cl.Extension("STARTTLS"); ok {
			if err := cl.StartTLS(tlsConfig(c.Host)); err != nil {
				return fmt.Errorf("starttls: %w", err)
			}
		} else if !isLoopback(conn.RemoteAddr()) {
			// Texto puro só vale na própria máquina: fora dela, a mensagem e a senha iriam sem cifra.
			return errors.New("server does not offer STARTTLS and is not local: use port 465 or a server with STARTTLS")
		}
	}
	if c.User != "" {
		// PlainAuth refuses to send the password over a connection that is neither TLS nor local.
		if err := cl.Auth(smtp.PlainAuth("", c.User, c.Password, c.Host)); err != nil {
			return fmt.Errorf("auth: %w", err)
		}
	}
	if err := cl.Mail(from.Address); err != nil {
		return fmt.Errorf("mail from: %w", err)
	}
	if err := cl.Rcpt(to.Address); err != nil {
		return fmt.Errorf("rcpt to: %w", err)
	}
	w, err := cl.Data()
	if err != nil {
		return fmt.Errorf("data: %w", err)
	}
	if _, err := w.Write(raw); err != nil {
		return fmt.Errorf("data: %w", err)
	}
	if err := w.Close(); err != nil {
		return fmt.Errorf("data: %w", err)
	}
	return cl.Quit()
}
