// Package legal has the privacy page, the terms of use and security.txt (#298,
// docs/privacidade-e-termos.md). It is off until the deployment says who answers for it:
// the texts are a draft that states what the code does, and nothing here makes up a company,
// a contact or a jurisdiction.
package legal

import (
	"bytes"
	"crypto/sha256"
	"embed"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"html/template"
	"net"
	"net/mail"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

// Settings are the variables as the environment gives them.
type Settings struct {
	Version    string // DRAW_LEGAL_VERSION, the date of the texts: 2026-12-23
	Controller string // DRAW_LEGAL_CONTROLLER, who answers for the data
	Privacy    string // DRAW_PRIVACY_CONTACT, an e-mail address, with or without a name
	Providers  string // DRAW_LEGAL_PROVIDERS, the companies the code cannot know
	Forum      string // DRAW_LEGAL_FORUM, optional
	// DRAW_LEGAL_BACKUP, how often the database is copied and how long a copy is kept, in
	// days: "7/396". It is what an accident may lose, and how long deleted data lasts.
	Backup string
}

// Facts are what the texts say of this deployment, read from the rest of the configuration.
type Facts struct {
	AICredit, AIOwnKey bool
	// AIDenyCollection and AIZeroRetention are what is asked of OpenRouter (ai.Routing).
	AIDenyCollection, AIZeroRetention bool
	Mail                              bool
	ICEServers                        json.RawMessage
	TrashDays, AutoVersionDays        int

	hosts []string
	relay bool
}

func (f Facts) calls(host string) bool { return slices.Contains(f.hosts, host) }

// Documents are the two pages, ready to be sent. nil means they are off.
type Documents struct {
	Version        string
	Privacy, Terms []byte
	// Hash identifies the text of the two pages, without the style: it is kept with each
	// acceptance, to tell what was accepted.
	Hash []byte
}

//go:embed base.html privacidade.html termos.html page.css
var files embed.FS

var css = func() string {
	b, err := files.ReadFile("page.css")
	if err != nil {
		panic(err)
	}
	return string(b)
}()

// PagePolicy is the content policy of the two pages. They have no script, and their only
// style is the one written here.
var PagePolicy = func() string {
	sum := sha256.Sum256([]byte(css))
	return "default-src 'none'; style-src 'sha256-" + base64.StdEncoding.EncodeToString(sum[:]) + "'; font-src 'self'; img-src 'self'; " +
		"base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
}()

var pages = template.Must(template.New("").Funcs(template.FuncMap{"days": days}).ParseFS(files, "*.html"))

func days(n int) string {
	if n == 1 {
		return "1 dia"
	}
	return fmt.Sprintf("%d dias", n)
}

// New checks the settings and writes the two pages. With none of them set it returns nil:
// the pages are off. With some of them, or a wrong one, it returns an error that names it.
func New(s Settings, f Facts) (*Documents, error) {
	if s == (Settings{}) {
		return nil, nil
	}
	var missing []string
	for _, v := range []struct{ name, value string }{
		{"DRAW_LEGAL_VERSION", s.Version}, {"DRAW_LEGAL_CONTROLLER", s.Controller},
		{"DRAW_PRIVACY_CONTACT", s.Privacy}, {"DRAW_LEGAL_PROVIDERS", s.Providers},
		{"DRAW_LEGAL_BACKUP", s.Backup},
	} {
		if v.value == "" {
			missing = append(missing, v.name)
		}
	}
	if len(missing) > 0 {
		return nil, fmt.Errorf("the privacy page and the terms are half configured: set %s too, or unset all of them (docs/privacidade-e-termos.md)", strings.Join(missing, ", "))
	}
	var errs []error
	date, err := time.Parse(time.DateOnly, s.Version)
	if err != nil {
		errs = append(errs, errors.New("DRAW_LEGAL_VERSION must be a date like 2026-12-23"))
	}
	for _, v := range []struct{ name, value string }{{"DRAW_LEGAL_CONTROLLER", s.Controller}, {"DRAW_LEGAL_FORUM", s.Forum}} {
		if !oneLine(v.value) {
			errs = append(errs, fmt.Errorf("%s must be one line of up to 500 characters", v.name))
		}
	}
	contact, err := mail.ParseAddress(s.Privacy)
	if err != nil || !oneLine(s.Privacy) {
		errs = append(errs, errors.New("DRAW_PRIVACY_CONTACT must be one e-mail address, like privacidade@exemplo.com or Nome <privacidade@exemplo.com>"))
	}
	if f.hosts, f.relay, err = iceHosts(f.ICEServers); err != nil {
		errs = append(errs, err)
	}
	every, keep, err := backupDays(s.Backup)
	if err != nil {
		errs = append(errs, err)
	}
	list, err := received(s.Providers, f)
	if err != nil {
		errs = append(errs, err)
	}
	if len(errs) > 0 {
		return nil, errors.Join(errs...)
	}
	data := map[string]any{
		"Date": date.Format("02/01/2006"), "Controller": s.Controller, "Forum": s.Forum,
		"ContactName": contact.Name, "Contact": contact.Address,
		"Parties": list, "Facts": f, "AI": anyAI(f), "Relay": f.relay,
		"BackupEvery": every, "BackupKeep": keep,
	}
	d := &Documents{Version: s.Version}
	sum := sha256.New()
	for _, p := range []struct {
		name, title string
		out         *[]byte
	}{{"privacidade.html", "Política de privacidade", &d.Privacy}, {"termos.html", "Termos de uso", &d.Terms}} {
		var body, page bytes.Buffer
		if err := pages.ExecuteTemplate(&body, p.name, data); err != nil {
			return nil, err
		}
		sum.Write(body.Bytes())
		if err := pages.ExecuteTemplate(&page, "base.html", map[string]any{
			"Title": p.title, "Date": data["Date"], "Privacy": p.name == "privacidade.html",
			// Both come from this package: the style is a file of it, and the body was just
			// written, with every value escaped, by the template above.
			"CSS": template.CSS(css), "Body": template.HTML(body.String()),
		}); err != nil {
			return nil, err
		}
		*p.out = page.Bytes()
	}
	d.Hash = sum.Sum(nil)
	return d, nil
}

// backupDays reads DRAW_LEGAL_BACKUP.
func backupDays(v string) (every, keep int, err error) {
	a, b, _ := strings.Cut(v, "/")
	every, errA := strconv.Atoi(strings.TrimSpace(a))
	keep, errB := strconv.Atoi(strings.TrimSpace(b))
	if errA != nil || errB != nil || every < 1 || keep < every || keep > 3650 {
		return 0, 0, errors.New("DRAW_LEGAL_BACKUP must be the days between copies and the days a copy is kept, like 7/396")
	}
	return every, keep, nil
}

func oneLine(s string) bool {
	return utf8.ValidString(s) && utf8.RuneCountInString(s) <= 500 && !strings.ContainsFunc(s, unicode.IsControl)
}

// iceHosts are the servers a browser contacts to join a call, and whether one of them may
// relay the call itself (TURN).
func iceHosts(raw json.RawMessage) (hosts []string, relay bool, err error) {
	if len(raw) == 0 {
		return nil, false, nil
	}
	var servers []struct {
		URLs json.RawMessage `json:"urls"`
		URL  string          `json:"url"`
	}
	if err := json.Unmarshal(raw, &servers); err != nil {
		return nil, false, errors.New("DRAW_ICE_SERVERS cannot be read, and the privacy page lists its servers")
	}
	for _, s := range servers {
		var many []string
		if len(s.URLs) > 0 && json.Unmarshal(s.URLs, &many) != nil {
			var one string
			if json.Unmarshal(s.URLs, &one) == nil {
				many = []string{one}
			}
		}
		if s.URL != "" {
			many = append(many, s.URL)
		}
		if len(many) == 0 {
			return nil, false, errors.New("DRAW_ICE_SERVERS has a server without an address, and the privacy page lists its servers")
		}
		for _, u := range many {
			scheme, rest, _ := strings.Cut(strings.ToLower(u), ":")
			rest, _, _ = strings.Cut(rest, "?")
			if host, _, err := net.SplitHostPort(rest); err == nil {
				rest = host
			}
			relay = relay || strings.HasPrefix(scheme, "turn")
			if !slices.Contains(hosts, rest) {
				hosts = append(hosts, rest)
			}
		}
	}
	return hosts, relay, nil
}

// declared are the companies only the deployment knows. DRAW_LEGAL_PROVIDERS names them:
// "hospedagem=Empresa, país; backup=Empresa, país".
var declared = []struct {
	key    string
	party  Party
	needed func(Facts) bool
}{
	{"hospedagem", Party{Use: "Hospedagem do servidor e do banco de dados", Data: "tudo o que o Draw guarda", When: "sempre"}, func(Facts) bool { return true }},
	{"backup", Party{Use: "Cópias de segurança do banco de dados", Data: "tudo o que o Draw guarda", When: "sempre"}, func(Facts) bool { return true }},
	{"email", Party{Use: "Envio de e-mail", Data: "o endereço de quem recebe; no aviso de menção, os nomes, o título do desenho e o começo do comentário; no convite, o nome de quem convidou, o do workspace e o link",
		When: "quando alguém é mencionado ou convidado"}, func(f Facts) bool { return f.Mail }},
	{"chamada", Party{Use: "Servidores de conexão da chamada", When: "ao entrar numa chamada de voz"},
		func(f Facts) bool { return slices.ContainsFunc(f.hosts, func(h string) bool { return !knownHost(h) }) }},
}

// received is the table of who receives data in this deployment. What was declared and this
// deployment does not use (an e-mail company with the e-mail off) stays out of it.
func received(raw string, f Facts) ([]Party, error) {
	given := map[string]string{}
	for _, item := range strings.Split(raw, ";") {
		if item = strings.TrimSpace(item); item == "" {
			continue
		}
		key, value, _ := strings.Cut(item, "=")
		key, value = strings.ToLower(strings.TrimSpace(key)), strings.TrimSpace(value)
		known := false
		for _, d := range declared {
			known = known || d.key == key
		}
		if _, twice := given[key]; !known || twice || value == "" || !oneLine(value) {
			return nil, fmt.Errorf("DRAW_LEGAL_PROVIDERS: %q is not an item like hospedagem=Empresa, país (the names are hospedagem, backup, email and chamada, once each)", item)
		}
		given[key] = value
	}
	var out []Party
	for _, d := range declared {
		if !d.needed(f) {
			continue
		}
		if given[d.key] == "" {
			return nil, fmt.Errorf("DRAW_LEGAL_PROVIDERS must also say %s=Empresa, país: this deployment uses it, and the privacy page lists who receives data", d.key)
		}
		p := d.party
		p.Company = given[d.key]
		if d.key == "chamada" {
			p.Data = "o endereço IP, enviado pelo navegador"
			if f.relay {
				p.Data += "; quando a conexão direta não é possível, também a voz e a tela, cifradas"
			}
		}
		out = append(out, p)
	}
	for _, p := range parties {
		if p.only(f) {
			out = append(out, p)
		}
	}
	return out, nil
}

// ---------------------------------------------------------------- security.txt

// disclosure is the policy the file points to: SECURITY.md of this repository.
const disclosure = "https://github.com/renatobardi/oute-draw/blob/main/SECURITY.md"

// securityTxtLife is how far ahead Expires is. RFC 9116 recommends less than a year.
const securityTxtLife = 180 * 24 * time.Hour

// SecurityContact reads DRAW_SECURITY_CONTACT: an e-mail address or an https address. It
// returns it as the URI that security.txt asks for; empty stays empty.
func SecurityContact(v string) (string, error) {
	if v == "" {
		return "", nil
	}
	if a, err := mail.ParseAddress(v); err == nil && a.Address == v && oneLine(v) {
		return (&url.URL{Scheme: "mailto", Opaque: url.PathEscape(v)}).String(), nil
	}
	if u, err := url.Parse(v); err == nil && u.Scheme == "https" && u.Host != "" && u.User == nil && oneLine(v) && !strings.Contains(v, " ") {
		return u.String(), nil
	}
	return "", errors.New("DRAW_SECURITY_CONTACT must be an e-mail address or an https:// address")
}

// SecurityTxt is the file of RFC 9116. publicURL, when it is https, gives the canonical address.
func SecurityTxt(contact, publicURL string, now time.Time) string {
	var b strings.Builder
	b.WriteString("Contact: " + contact + "\n")
	b.WriteString("Expires: " + now.UTC().Add(securityTxtLife).Truncate(24*time.Hour).Format(time.RFC3339) + "\n")
	b.WriteString("Policy: " + disclosure + "\n")
	b.WriteString("Preferred-Languages: pt-BR, en\n")
	if strings.HasPrefix(publicURL, "https://") {
		b.WriteString("Canonical: " + publicURL + "/.well-known/security.txt\n")
	}
	return b.String()
}
