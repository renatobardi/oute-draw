package legal

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func settings() Settings {
	return Settings{Version: "2026-12-23", Controller: "Empresa de Teste, CNPJ de teste", Privacy: "Pessoa Teste <privacidade@exemplo.test>",
		Providers: "hospedagem=Casa Teste, Brasil; backup=Cofre Teste, Brasil; email=Correio Teste, Brasil", Forum: "Foro de teste.", Backup: "7/396"}
}

func everything() Facts {
	return Facts{AICredit: true, AIOwnKey: true, Mail: true, TrashDays: 30, AutoVersionDays: 1,
		ICEServers: json.RawMessage(`[{"urls":"stun:stun.l.google.com:19302"}]`)}
}

func mustNew(t *testing.T, s Settings, f Facts) *Documents {
	t.Helper()
	d, err := New(s, f)
	if err != nil || d == nil {
		t.Fatalf("New = %v, %v", d, err)
	}
	return d
}

func TestOffUnlessConfiguredAndNeverHalf(t *testing.T) {
	if d, err := New(Settings{}, everything()); d != nil || err != nil {
		t.Fatalf("nothing set: %v, %v; want off", d, err)
	}
	for _, c := range []struct {
		name   string
		change func(*Settings, *Facts)
		want   string
	}{
		{"no version", func(s *Settings, _ *Facts) { s.Version = "" }, "DRAW_LEGAL_VERSION"},
		{"no controller", func(s *Settings, _ *Facts) { s.Controller = "" }, "DRAW_LEGAL_CONTROLLER"},
		{"no contact", func(s *Settings, _ *Facts) { s.Privacy = "" }, "DRAW_PRIVACY_CONTACT"},
		{"no providers", func(s *Settings, _ *Facts) { s.Providers = "" }, "DRAW_LEGAL_PROVIDERS"},
		{"only the forum", func(s *Settings, _ *Facts) { *s = Settings{Forum: "x"} }, "DRAW_LEGAL_VERSION, DRAW_LEGAL_CONTROLLER"},
		{"not a date", func(s *Settings, _ *Facts) { s.Version = "23/12/2026" }, "DRAW_LEGAL_VERSION"},
		{"no such day", func(s *Settings, _ *Facts) { s.Version = "2026-02-30" }, "DRAW_LEGAL_VERSION"},
		{"two lines", func(s *Settings, _ *Facts) { s.Controller = "a\nb" }, "DRAW_LEGAL_CONTROLLER"},
		{"contact without @", func(s *Settings, _ *Facts) { s.Privacy = "privacidade" }, "DRAW_PRIVACY_CONTACT"},
		{"no backup days", func(s *Settings, _ *Facts) { s.Backup = "" }, "DRAW_LEGAL_BACKUP"},
		{"half the backup days", func(s *Settings, _ *Facts) { s.Backup = "7" }, "DRAW_LEGAL_BACKUP"},
		{"never copied", func(s *Settings, _ *Facts) { s.Backup = "0/30" }, "DRAW_LEGAL_BACKUP"},
		{"kept for less than the interval", func(s *Settings, _ *Facts) { s.Backup = "30/7" }, "DRAW_LEGAL_BACKUP"},
		{"markup for days", func(s *Settings, _ *Facts) { s.Backup = "7/<b>9</b>" }, "DRAW_LEGAL_BACKUP"},
		{"no backup", func(s *Settings, _ *Facts) { s.Providers = "hospedagem=a; email=c" }, "backup="},
		{"mail on, unsaid", func(s *Settings, _ *Facts) { s.Providers = "hospedagem=a; backup=b" }, "email="},
		{"unknown item", func(s *Settings, _ *Facts) { s.Providers += "; nuvem=x" }, "nuvem"},
		{"twice", func(s *Settings, _ *Facts) { s.Providers += "; backup=x" }, "backup=x"},
		{"empty item", func(s *Settings, _ *Facts) { s.Providers = "hospedagem=; backup=b" }, "hospedagem"},
		{"another call server, unsaid", func(_ *Settings, f *Facts) {
			f.ICEServers = json.RawMessage(`[{"urls":["turn:turn.exemplo.test:3478"]}]`)
		}, "chamada="},
	} {
		s, f := settings(), everything()
		c.change(&s, &f)
		d, err := New(s, f)
		if d != nil || err == nil || !strings.Contains(err.Error(), c.want) {
			t.Errorf("%s: %v, %v; want an error with %q", c.name, d != nil, err, c.want)
		}
	}
}

func TestThePagesSayWhatThisDeploymentDoes(t *testing.T) {
	full := mustNew(t, settings(), everything())
	privacy, terms := string(full.Privacy), string(full.Terms)
	for _, want := range []string{"Versão de 23/12/2026", "Empresa de Teste", "Pessoa Teste", `href="mailto:privacidade@exemplo.test"`, "Casa Teste, Brasil", "Cofre Teste", "Correio Teste",
		"sai depois de 30 dias", "já feitas, por até 396 dias", "em até 15 dias", "gov.br/anpd", "por até 1 dia", "ver o seu endereço IP", "Descoberta de rede da chamada (STUN)", "pode guardar o conteúdo e usá-lo para treinar"} {
		if !strings.Contains(privacy, want) {
			t.Errorf("the privacy page does not say %q", want)
		}
	}
	for _, want := range []string{"Versão de 23/12/2026", "Empresa de Teste", "Foro de teste.", "privacidade@exemplo.test", "copiado a cada 7 dias", "até 7 dias de trabalho", "18 anos ou mais", "direitos que a lei garante"} {
		if !strings.Contains(terms, want) {
			t.Errorf("the terms do not say %q", want)
		}
	}
	// With nothing on, nothing is said of it, and the companies it would use are not listed.
	s := settings()
	s.Forum, s.Backup = "", "1/30"
	bare := mustNew(t, s, Facts{})
	for _, no := range []string{"Inteligência artificial", "OpenRouter", "DeepSeek", "STUN", "Correio Teste", "sai depois de", "Foro", "<no value>"} {
		if strings.Contains(string(bare.Privacy)+string(bare.Terms), no) {
			t.Errorf("with the AI, the e-mail, the call server and the terms of retention off, the pages say %q", no)
		}
	}
	if !strings.Contains(string(bare.Terms), "copiado todo dia") || !strings.Contains(string(bare.Terms), "até 1 dia de trabalho") {
		t.Error("a daily copy is not what the terms say")
	}
	// What is asked of the AI provider is what the page promises.
	f := everything()
	f.AIDenyCollection = true
	if p := string(mustNew(t, settings(), f).Privacy); !strings.Contains(p, "só provedores que não coletam o conteúdo.") || strings.Contains(p, "para treinar") {
		t.Error("data policy deny is not what the page says")
	}
	f.AIZeroRetention = true
	if p := string(mustNew(t, settings(), f).Privacy); !strings.Contains(p, "não o retêm") {
		t.Error("data policy zdr is not what the page says")
	}
	// A relay sees more than an address.
	s = settings()
	s.Providers += "; chamada=Ponte Teste, Brasil"
	f.ICEServers = json.RawMessage(`[{"urls":["stun:stun.l.google.com:19302","turn:turn.exemplo.test:3478?transport=udp"]}]`)
	if p := string(mustNew(t, s, f).Privacy); !strings.Contains(p, "Ponte Teste") || !strings.Contains(p, "também a voz e a tela") || !strings.Contains(p, "STUN") {
		t.Error("a relay is not what the page says")
	}
}

// What comes from the configuration is text: it never becomes markup, and the policy admits
// the style of the page and nothing else.
func TestThePagesAreControlledText(t *testing.T) {
	s := settings()
	s.Controller = `<script>alert(1)</script>"><img src=x onerror=alert(2)>`
	s.Forum = s.Controller
	s.Providers = `hospedagem=<script>alert(3)</script>, x; backup="><b>b</b>; email=c`
	d := mustNew(t, s, everything())
	for name, page := range map[string]string{"privacy": string(d.Privacy), "terms": string(d.Terms)} {
		for _, bad := range []string{"<script", "<img", "<b>", "javascript:", "http://", "https://", "xcalidraw"} {
			if strings.Contains(page, bad) {
				t.Errorf("%s has %q", name, bad)
			}
		}
		_, rest, _ := strings.Cut(page, "<style>")
		style, _, _ := strings.Cut(rest, "</style>")
		sum := sha256.Sum256([]byte(style))
		if style == "" || !strings.Contains(PagePolicy, "'sha256-"+base64.StdEncoding.EncodeToString(sum[:])+"'") {
			t.Errorf("%s: the policy does not admit the style of the page", name)
		}
	}
	if strings.Contains(PagePolicy, "unsafe") || !strings.HasPrefix(PagePolicy, "default-src 'none'") {
		t.Errorf("policy = %s", PagePolicy)
	}
}

// Whoever accepted a version accepted its text. A change of the text needs a new version,
// or it would pass for what people accepted before.
func TestTheTextChangesWithTheVersion(t *testing.T) {
	const pinned = "d229e7176579bc14850e665aa6c6dd7ef50cd47f66fb6518ca693f6f4c1441df"
	if got := hex.EncodeToString(mustNew(t, settings(), everything()).Hash); got != pinned {
		t.Errorf("the text of the privacy page or of the terms changed: say in the pull request that DRAW_LEGAL_VERSION has to change with the deploy, and put %s here", got)
	}
	a, s := mustNew(t, settings(), everything()), settings()
	s.Controller = "Outra"
	if b := mustNew(t, s, everything()); string(a.Hash) == string(b.Hash) {
		t.Error("another controller has the same hash")
	}
}

func TestSecurityTxt(t *testing.T) {
	for in, want := range map[string]string{
		"": "", "seguranca@exemplo.test": "mailto:seguranca@exemplo.test", "https://exemplo.test/relato": "https://exemplo.test/relato",
	} {
		if got, err := SecurityContact(in); err != nil || got != want {
			t.Errorf("%q = %q, %v; want %q", in, got, err, want)
		}
	}
	for _, bad := range []string{"seguranca", "http://exemplo.test", "javascript:alert(1)", "a@b.test\nContact: mailto:x@y.test", "https://exemplo.test/\nExpires: x", "https://u:p@exemplo.test", "https://", "https://exemplo.test/a b"} {
		if got, err := SecurityContact(bad); err == nil {
			t.Errorf("%q was accepted as %q", bad, got)
		}
	}
	now := time.Date(2026, 12, 23, 15, 4, 5, 0, time.UTC)
	got := SecurityTxt("mailto:s@exemplo.test", "https://draw.exemplo.test", now)
	want := "Contact: mailto:s@exemplo.test\nExpires: 2027-06-21T00:00:00Z\nPolicy: https://github.com/renatobardi/oute-draw/blob/main/SECURITY.md\nPreferred-Languages: pt-BR, en\nCanonical: https://draw.exemplo.test/.well-known/security.txt\n"
	if got != want {
		t.Errorf("security.txt:\n%s\nwant:\n%s", got, want)
	}
	if strings.Contains(SecurityTxt("mailto:s@exemplo.test", "http://localhost", now), "Canonical") {
		t.Error("a canonical address that is not https")
	}
}
