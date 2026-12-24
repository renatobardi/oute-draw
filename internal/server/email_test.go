package server

import (
	"bytes"
	"encoding/base64"
	"html"
	"image/png"
	"io"
	"mime"
	"mime/multipart"
	"mime/quotedprintable"
	"net/mail"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/renatobardi/oute-draw/internal/mailer"
	"github.com/renatobardi/oute-draw/internal/store"
)

// readEmail opens a message the way a client does: the text of each part by its type, and
// each image by "cid:" and its id.
func readEmail(t *testing.T, raw string) map[string]string {
	t.Helper()
	m, err := mail.ReadMessage(strings.NewReader(raw))
	if err != nil {
		t.Fatal(err)
	}
	out := map[string]string{}
	var walk func(kind string, body io.Reader)
	walk = func(kind string, body io.Reader) {
		_, params, err := mime.ParseMediaType(kind)
		if err != nil {
			t.Fatalf("%q: %v", kind, err)
		}
		r := multipart.NewReader(body, params["boundary"])
		for {
			p, err := r.NextRawPart()
			if err == io.EOF {
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			kind, _, _ := mime.ParseMediaType(p.Header.Get("Content-Type"))
			var data io.Reader = p
			switch p.Header.Get("Content-Transfer-Encoding") {
			case "quoted-printable":
				data = quotedprintable.NewReader(p)
			case "base64":
				data = base64.NewDecoder(base64.StdEncoding, p)
			}
			if strings.HasPrefix(kind, "multipart/") {
				walk(p.Header.Get("Content-Type"), data)
				continue
			}
			b, err := io.ReadAll(data)
			if err != nil {
				t.Fatal(err)
			}
			if id := strings.Trim(p.Header.Get("Content-ID"), "<>"); id != "" {
				kind = "cid:" + id
			}
			out[kind] = string(b)
		}
	}
	walk(m.Header.Get("Content-Type"), m.Body)
	return out
}

func builtEmail(t *testing.T, m mailer.Message) map[string]string {
	t.Helper()
	raw, err := mailer.Build("Draw <draw@exemplo.test>", m, time.Unix(0, 0))
	if err != nil {
		t.Fatal(err)
	}
	for _, line := range strings.Split(string(raw), "\r\n") {
		if len(line) > 998 || strings.ContainsAny(line, "\r\n") {
			t.Fatalf("a line of %d bytes or with a bare break: %.80q", len(line), line)
		}
	}
	return readEmail(t, string(raw))
}

const mailHome = "https://draw.exemplo.test"

func sampleEmails(name string) map[string]mailer.Message {
	return map[string]mailer.Message{
		"convite": inviteMail("bia@exemplo.test", name, name, mailHome+"/convite#abcDEF_-123", mailHome),
		"mencao": mentionMail(store.MailJob{To: "bia@exemplo.test", ToName: name, AuthorName: name, SceneTitle: name, Body: name,
			SceneID: "0b9f7c1e-0000-4000-8000-000000000000"}, mailHome),
	}
}

var (
	emailRef = regexp.MustCompile(`(?i)\b(?:src|href|background|srcset)\s*=\s*"([^"]*)"`)
	emailTag = regexp.MustCompile(`<[^>]*>`)
)

// The page shows only images that travel with it, and every one of them: nothing is asked of
// a server when the e-mail is opened, and no image is left as a loose attachment.
func TestEmailsCarryTheirOwnImages(t *testing.T) {
	for name, m := range sampleEmails("Ana") {
		parts := builtEmail(t, m)
		page := parts["text/html"]
		if page == "" || parts["text/plain"] == "" {
			t.Fatalf("%s: parts %d, want text and page", name, len(parts))
		}
		for _, src := range regexp.MustCompile(`src="([^"]*)"`).FindAllStringSubmatch(page, -1) {
			data, ok := parts[src[1]]
			if !ok {
				t.Errorf("%s: the page shows %q, which did not come with it", name, src[1])
				continue
			}
			if _, err := png.DecodeConfig(strings.NewReader(data)); err != nil {
				t.Errorf("%s: %s: %v", name, src[1], err)
			}
		}
		for part := range parts {
			if strings.HasPrefix(part, "cid:") && !strings.Contains(page, `src="`+part+`"`) {
				t.Errorf("%s: %s came and is not shown", name, part)
			}
		}
		if strings.Contains(page, "url(") || strings.Contains(page, "@import") {
			t.Errorf("%s: the style loads something", name)
		}
	}
}

// Names, titles and comments come from people. In the page they are text: no tag, no
// address and no attribute of theirs, and none of the characters that reorder a line.
func TestHostileTextStaysTextInTheEmailPage(t *testing.T) {
	tags := func(page string) string {
		// The same tags, whatever the text; the title and the name are never inside one.
		return strings.Join(emailTag.FindAllString(page, -1), "\n")
	}
	plain := map[string]string{}
	for name, m := range sampleEmails("Ana") {
		plain[name] = tags(builtEmail(t, m)["text/html"])
	}
	for _, evil := range []string{
		`<script>alert(1)</script>`, `<img src=x onerror=alert(1)>`, `"><a href="https://mal.test">Entrar</a>`, `</td></tr></table><h1>Conta bloqueada</h1>`,
		`{{.Link}}`, `<!--`, `]]>`, `</style><style>*{display:none}`, `' onmouseover='alert(1)`, "&lt;b&gt;", "javascript:alert(1)",
		"\u202egro.elpmaxe\u202c", "\u2066Ana\u2069", "Ana\r\n--limite\r\nContent-Type: text/html\r\n\r\n<b>oi</b>", "\x00\x1b[31m", "\xff\xfe",
		strings.Repeat("😀", 5000), strings.Repeat("<", 5000), "",
	} {
		for name, m := range sampleEmails(evil) {
			parts := builtEmail(t, m)
			page := parts["text/html"]
			if page == "" {
				t.Errorf("%s: %.30q left no page", name, evil)
				continue
			}
			if got := tags(page); got != plain[name] {
				t.Errorf("%s: %.30q changed the tags of the page", name, evil)
			}
			for _, ref := range emailRef.FindAllStringSubmatch(page, -1) {
				if to := html.UnescapeString(ref[1]); !strings.HasPrefix(to, "cid:") && to != mailHome && !strings.HasPrefix(to, mailHome+"/") {
					t.Errorf("%s: %.30q points to %q", name, evil, to)
				}
			}
			for kind, text := range map[string]string{"page": page, "text": parts["text/plain"], "subject": m.Subject} {
				if strings.ContainsAny(text, "\u202e\u202c\u2066\u2069\x00\x1b") {
					t.Errorf("%s: %.30q: the %s has characters that rewrite it", name, evil, kind)
				}
			}
			if len(page) > 40<<10 {
				t.Errorf("%s: %.30q made a page of %d bytes", name, evil, len(page))
			}
		}
	}
}

// Without a public address there is nowhere to point: no button, no broken link.
func TestMentionEmailWithoutAPublicAddressHasNoLink(t *testing.T) {
	m := mentionMail(store.MailJob{To: "bia@exemplo.test", ToName: "Bia", AuthorName: "Ana", SceneTitle: "Plano", Body: "oi"}, "")
	if strings.Contains(m.HTML, "<a ") || strings.Contains(m.HTML, "Abrir o desenho") || strings.Contains(m.Body, "Abrir o desenho") || !strings.Contains(m.HTML, "Plano") {
		t.Fatalf("page = %s\ntext = %s", m.HTML, m.Body)
	}
}

// DRAW_EMAIL_PREVIEW=<folder> writes the e-mails there as pages, to look at in a browser.
func TestEmailPreview(t *testing.T) {
	dir := os.Getenv("DRAW_EMAIL_PREVIEW")
	if dir == "" {
		t.Skip("DRAW_EMAIL_PREVIEW not set")
	}
	for name, m := range map[string]mailer.Message{
		"convite": inviteMail("bia@exemplo.test", "Ana Souza", "Produto", mailHome+"/convite#q3Zt8vXk2LmN5pRs7TwYb4Cd6FgHj9Ka", mailHome),
		"mencao": mentionMail(store.MailJob{To: "bia@exemplo.test", ToName: "Bia", AuthorName: "Ana Souza", SceneTitle: "Fluxo de compra",
			Body: "@Bia, a fila entre o pedido e o pagamento ainda é necessária? Acho que dá para chamar direto e tirar um passo.", SceneID: "0b9f7c1e-0000-4000-8000-000000000000"}, mailHome),
	} {
		page := m.HTML
		for _, img := range m.Images {
			page = strings.ReplaceAll(page, "cid:"+img.ID, "data:image/png;base64,"+base64.StdEncoding.EncodeToString(img.PNG))
		}
		if err := os.WriteFile(filepath.Join(dir, name+".html"), []byte(page), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, name+".txt"), bytes.TrimSpace([]byte(m.Body)), 0o600); err != nil {
			t.Fatal(err)
		}
	}
}
