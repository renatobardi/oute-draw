package config

import (
	"strings"
	"testing"
)

func loadWith(t *testing.T, secretKey string) (Config, error) {
	t.Helper()
	t.Setenv("DRAW_DATABASE_URL", "postgres://x")
	t.Setenv("DRAW_AUTH_MODE", "dev")
	t.Setenv("DRAW_SECRET_KEY", secretKey)
	return Load()
}

func TestSecretKeyIsOptionalAndMustBe32Bytes(t *testing.T) {
	if c, err := loadWith(t, ""); err != nil || c.AIKeySecret != nil {
		t.Fatalf("unset: %v, %v", c.AIKeySecret, err)
	}
	if c, err := loadWith(t, strings.Repeat("ab", 32)); err != nil || len(c.AIKeySecret) != 32 {
		t.Fatalf("valid: %d bytes, %v", len(c.AIKeySecret), err)
	}
	for _, bad := range []string{"curta", strings.Repeat("zz", 32), strings.Repeat("ab", 16)} {
		_, err := loadWith(t, bad)
		if err == nil || !strings.Contains(err.Error(), "DRAW_SECRET_KEY") {
			t.Errorf("%q: err = %v, want a DRAW_SECRET_KEY error", bad, err)
		}
		if err != nil && strings.Contains(err.Error(), bad) {
			t.Errorf("the error repeats the secret: %v", err)
		}
	}
}

func TestAIModelMustBeInThePriceTable(t *testing.T) {
	t.Setenv("DRAW_DATABASE_URL", "postgres://x")
	t.Setenv("DRAW_AUTH_MODE", "dev")
	if c, err := Load(); err != nil || c.AIModel != "openai/gpt-6-luna" || c.AIVisionModel != "" {
		t.Fatalf("defaults: %q, %q, %v", c.AIModel, c.AIVisionModel, err)
	}
	t.Setenv("DRAW_AI_MODEL", "vendor/mystery-9")
	if _, err := Load(); err == nil || !strings.Contains(err.Error(), "DRAW_AI_MODEL") {
		t.Fatalf("a model with no price was accepted: %v", err)
	}
	t.Setenv("DRAW_AI_MODEL", "openai/gpt-6-luna")
	t.Setenv("DRAW_AI_VISION_MODEL", "vision/not-priced")
	if _, err := Load(); err == nil || !strings.Contains(err.Error(), "DRAW_AI_VISION_MODEL") {
		t.Fatalf("a vision model with no price was accepted: %v", err)
	}
	t.Setenv("DRAW_AI_VISION_MODEL", "openai/gpt-6-luna")
	if c, err := Load(); err != nil || c.AIVisionModel != "openai/gpt-6-luna" {
		t.Fatalf("vision model: %q, %v", c.AIVisionModel, err)
	}
}

func TestOpenRouterKeyComesFromItsOwnVariable(t *testing.T) {
	t.Setenv("DRAW_DATABASE_URL", "postgres://x")
	t.Setenv("DRAW_AUTH_MODE", "dev")
	t.Setenv("OPENROUTER_API_KEY", "sk-or-v1-house")
	if c, err := Load(); err != nil || c.OpenRouterAPIKey != "sk-or-v1-house" {
		t.Fatalf("house key: %q, %v", c.OpenRouterAPIKey, err)
	}
}

func TestSMTPIsOffUnlessHostAndFromAreSet(t *testing.T) {
	t.Setenv("DRAW_DATABASE_URL", "postgres://x")
	t.Setenv("DRAW_AUTH_MODE", "dev")
	c, err := Load()
	if err != nil || c.SMTP.Enabled() || len(c.SMTP.Missing()) != 0 {
		t.Fatalf("nothing set: enabled=%v missing=%v err=%v", c.SMTP.Enabled(), c.SMTP.Missing(), err)
	}
	t.Setenv("DRAW_SMTP_HOST", "smtp.exemplo.test")
	c, err = Load()
	if err != nil || c.SMTP.Enabled() || len(c.SMTP.Missing()) != 1 || c.SMTP.Missing()[0] != "DRAW_SMTP_FROM" {
		t.Fatalf("host only: enabled=%v missing=%v err=%v", c.SMTP.Enabled(), c.SMTP.Missing(), err)
	}
	t.Setenv("DRAW_SMTP_FROM", "draw@exemplo.test")
	t.Setenv("DRAW_SMTP_PORT", "2525")
	t.Setenv("DRAW_SMTP_USER", "u")
	t.Setenv("DRAW_SMTP_PASSWORD", "senha-que-nao-vaza")
	c, err = Load()
	if err != nil || !c.SMTP.Enabled() || c.SMTP.Port != 2525 || c.SMTP.Password != "senha-que-nao-vaza" {
		t.Fatalf("complete: %+v, %v", c.SMTP, err)
	}
	for _, bad := range []string{"abc", "0", "70000", "-1"} {
		t.Setenv("DRAW_SMTP_PORT", bad)
		_, err := Load()
		if err == nil || !strings.Contains(err.Error(), "DRAW_SMTP_PORT") {
			t.Errorf("port %q: err = %v, want a DRAW_SMTP_PORT error", bad, err)
		}
	}
}

func TestContentPolicyModeAndHSTS(t *testing.T) {
	t.Setenv("DRAW_DATABASE_URL", "postgres://x")
	t.Setenv("DRAW_AUTH_MODE", "dev")
	if c, err := Load(); err != nil || c.CSP != CSPReport || c.HSTS {
		t.Fatalf("defaults: %q, %v, %v", c.CSP, c.HSTS, err)
	}
	for _, mode := range []string{CSPReport, CSPEnforce, CSPOff, "Enforce"} {
		t.Setenv("DRAW_CSP", mode)
		if c, err := Load(); err != nil || c.CSP != strings.ToLower(mode) {
			t.Fatalf("DRAW_CSP=%s: %q, %v", mode, c.CSP, err)
		}
	}
	for _, bad := range []string{"on", "true", "report-only", "enforce;off"} {
		t.Setenv("DRAW_CSP", bad)
		if _, err := Load(); err == nil || !strings.Contains(err.Error(), "DRAW_CSP") {
			t.Fatalf("DRAW_CSP=%s was accepted: %v", bad, err)
		}
	}
	t.Setenv("DRAW_CSP", "")

	// HSTS follows the public address, and only an https one.
	for url, want := range map[string]bool{
		"https://draw.exemplo.test":  true,
		"HTTPS://draw.exemplo.test/": true,
		"http://draw.exemplo.test":   false,
		"draw.exemplo.test":          false,
		"httpsx://draw.exemplo.test": false,
		"":                           false,
	} {
		t.Setenv("DRAW_PUBLIC_URL", url)
		if c, err := Load(); err != nil || c.HSTS != want {
			t.Fatalf("DRAW_PUBLIC_URL=%q: HSTS = %v, %v", url, c.HSTS, err)
		}
	}
	t.Setenv("DRAW_PUBLIC_URL", "https://draw.exemplo.test")
	t.Setenv("DRAW_HSTS", "off")
	if c, err := Load(); err != nil || c.HSTS {
		t.Fatalf("DRAW_HSTS=off: %v, %v", c.HSTS, err)
	}
	t.Setenv("DRAW_HSTS", "always")
	if _, err := Load(); err == nil || !strings.Contains(err.Error(), "DRAW_HSTS") {
		t.Fatalf("DRAW_HSTS=always was accepted: %v", err)
	}
}

func TestTrustedProxiesDefaultToTheOneInFrontAndOnlyInProxyMode(t *testing.T) {
	t.Setenv("DRAW_DATABASE_URL", "postgres://x")
	t.Setenv("DRAW_AUTH_MODE", "dev")
	if c, err := Load(); err != nil || c.TrustedProxies != 0 {
		t.Fatalf("dev: %d, %v", c.TrustedProxies, err)
	}
	t.Setenv("DRAW_AUTH_MODE", "proxy")
	t.Setenv("DRAW_SECRET", strings.Repeat("s", 32))
	if c, err := Load(); err != nil || c.TrustedProxies != 1 {
		t.Fatalf("proxy: %d, %v", c.TrustedProxies, err)
	}
	for v, want := range map[string]int{"0": 0, "2": 2} {
		t.Setenv("DRAW_TRUSTED_PROXIES", v)
		if c, err := Load(); err != nil || c.TrustedProxies != want {
			t.Fatalf("%s: %d, %v", v, c.TrustedProxies, err)
		}
	}
	for _, bad := range []string{"-1", "dois", "9", "1.5"} {
		t.Setenv("DRAW_TRUSTED_PROXIES", bad)
		if _, err := Load(); err == nil || !strings.Contains(err.Error(), "DRAW_TRUSTED_PROXIES") {
			t.Errorf("%q: err = %v", bad, err)
		}
	}
}

// Nothing is deleted by age unless the deployment says so, and a value that is not a
// number of days stops the start instead of becoming some period.
func TestRetentionIsOffByDefault(t *testing.T) {
	c, err := loadWith(t, "")
	if err != nil || c.Retention != (Retention{}) {
		t.Fatalf("defaults: %+v, %v", c.Retention, err)
	}
	t.Setenv("DRAW_RETENTION_TRASH_DAYS", "30")
	t.Setenv("DRAW_RETENTION_AUTO_VERSIONS_DAYS", "90")
	t.Setenv("DRAW_RETENTION_REVOKED_LINKS_DAYS", "180")
	t.Setenv("DRAW_RETENTION_UNUSED_IMAGES_DAYS", "7")
	if c, err = Load(); err != nil || c.Retention != (Retention{TrashDays: 30, AutoVersionDays: 90, RevokedLinkDays: 180, UnusedImageDays: 7}) {
		t.Fatalf("set: %+v, %v", c.Retention, err)
	}
	for _, key := range []string{"DRAW_RETENTION_TRASH_DAYS", "DRAW_RETENTION_AUTO_VERSIONS_DAYS", "DRAW_RETENTION_REVOKED_LINKS_DAYS", "DRAW_RETENTION_UNUSED_IMAGES_DAYS"} {
		for _, bad := range []string{"-1", "30d", "1.5", "3651", "99999999999999999999", "sim"} {
			t.Setenv(key, bad)
			if _, err := Load(); err == nil || !strings.Contains(err.Error(), key) {
				t.Errorf("%s=%q: err = %v", key, bad, err)
			}
		}
		t.Setenv(key, "0")
	}
}

// Everyone is an admin in the dev mode: it does not listen where others reach.
func TestTheDevModeStaysOnThisMachine(t *testing.T) {
	for _, c := range []struct {
		mode, listen, anywhere string
		ok                     bool
	}{
		{"dev", "127.0.0.1:8080", "", true},
		{"dev", "localhost:8080", "", true},
		{"dev", "[::1]:8080", "", true},
		{"dev", ":8080", "", false},
		{"dev", "0.0.0.0:8080", "", false},
		{"dev", "[::]:8080", "", false},
		{"dev", "10.0.0.5:8080", "", false},
		{"dev", "localhost.exemplo.test:8080", "", false},
		{"dev", "127.0.0.1", "", false},
		{"dev", ":8080", "true", false},
		{"dev", ":8080", "1", true},
		{"proxy", ":8080", "", true},
	} {
		t.Setenv("DRAW_DEV_ANYWHERE", c.anywhere)
		if err := (Config{AuthMode: c.mode, Listen: c.listen}).CheckExposure(); (err == nil) != c.ok {
			t.Errorf("%s on %q (anywhere=%q): %v", c.mode, c.listen, c.anywhere, err)
		}
	}
}

// The legal pages are off by default; half of their configuration stops the app from going
// up, and what they say comes from the rest of the configuration.
func TestLegalIsOffByDefaultAndNeverHalf(t *testing.T) {
	t.Setenv("DRAW_DATABASE_URL", "postgres://x")
	t.Setenv("DRAW_AUTH_MODE", "dev")
	if c, err := Load(); err != nil || c.Legal != nil || c.SecurityContact != "" {
		t.Fatalf("nothing set: %v, %q, %v", c.Legal, c.SecurityContact, err)
	}
	t.Setenv("DRAW_LEGAL_VERSION", "2026-12-23")
	if _, err := Load(); err == nil || !strings.Contains(err.Error(), "DRAW_LEGAL_CONTROLLER, DRAW_PRIVACY_CONTACT, DRAW_LEGAL_PROVIDERS, DRAW_LEGAL_BACKUP") {
		t.Fatalf("version only: %v", err)
	}
	t.Setenv("DRAW_LEGAL_CONTROLLER", "Empresa de Teste")
	t.Setenv("DRAW_PRIVACY_CONTACT", "privacidade@exemplo.test")
	t.Setenv("DRAW_LEGAL_PROVIDERS", "hospedagem=Casa, Brasil; backup=Cofre, Brasil")
	t.Setenv("DRAW_LEGAL_BACKUP", "7/396")
	t.Setenv("DRAW_RETENTION_TRASH_DAYS", "45")
	c, err := Load()
	if err != nil || c.Legal == nil || c.Legal.Version != "2026-12-23" || !strings.Contains(string(c.Legal.Privacy), "45 dias") {
		t.Fatalf("all set: %v, %v", c.Legal, err)
	}
	// The default call server is the one the code names.
	if !strings.Contains(string(c.Legal.Privacy), "STUN") {
		t.Error("the page does not name the default server of the calls")
	}
	t.Setenv("DRAW_SMTP_HOST", "smtp.exemplo.test")
	t.Setenv("DRAW_SMTP_FROM", "draw@exemplo.test")
	if _, err := Load(); err == nil || !strings.Contains(err.Error(), "email=") {
		t.Fatalf("e-mail on without saying who sends it: %v", err)
	}
	t.Setenv("DRAW_SMTP_HOST", "")
	t.Setenv("DRAW_SECURITY_CONTACT", "nada")
	if _, err := Load(); err == nil || !strings.Contains(err.Error(), "DRAW_SECURITY_CONTACT") {
		t.Fatalf("a bad security contact: %v", err)
	}
}

func TestPlatformAdminsAreEmailsAndNobodyByDefault(t *testing.T) {
	if c, err := loadWith(t, ""); err != nil || len(c.PlatformAdmins) != 0 {
		t.Fatalf("unset: %v, %v", c.PlatformAdmins, err)
	}
	t.Setenv("DRAW_PLATFORM_ADMINS", "  Ana@Exemplo.Test , ,bia@exemplo.test,")
	c, err := Load()
	if err != nil || len(c.PlatformAdmins) != 2 || !c.PlatformAdmins["ana@exemplo.test"] || !c.PlatformAdmins["bia@exemplo.test"] {
		t.Fatalf("two addresses: %v, %v", c.PlatformAdmins, err)
	}
	for _, bad := range []string{"ana", "ana@exemplo.test,bia", "@", "@exemplo.test", "ana@", "*", "ana@exemplo.test;bia@exemplo.test", "ana@exemplo.test bia@exemplo.test"} {
		t.Setenv("DRAW_PLATFORM_ADMINS", bad)
		_, err := Load()
		if err == nil || !strings.Contains(err.Error(), "DRAW_PLATFORM_ADMINS") {
			t.Errorf("%q: err = %v, want a DRAW_PLATFORM_ADMINS error", bad, err)
		} else if strings.Contains(err.Error(), "exemplo") {
			t.Errorf("the error repeats the address: %v", err)
		}
	}
}

// Any account past the login, with signup closed, would be made a member of the first
// workspace: the app does not start like that.
func TestTheLoginIsNotOpenedBeforeSignup(t *testing.T) {
	for _, c := range []struct {
		domains, signup string
		ok              bool
	}{
		{"", "", true},
		{"", "open", true},
		{"*", "open", true},
		{"*", "", false},
		{"*", "closed", false},
		{"exemplo.test", "closed", false},
	} {
		t.Setenv("DRAW_DATABASE_URL", "postgres://x")
		t.Setenv("DRAW_SECRET", strings.Repeat("s", 32))
		t.Setenv("DRAW_LOGIN_DOMAINS", c.domains)
		t.Setenv("DRAW_SIGNUP", c.signup)
		_, err := Load()
		if refused := err != nil && strings.Contains(err.Error(), "DRAW_LOGIN_DOMAINS"); refused == c.ok {
			t.Errorf("DRAW_LOGIN_DOMAINS=%q DRAW_SIGNUP=%q: err = %v", c.domains, c.signup, err)
		}
	}
}

// A daily limit that does not read as money stops the start: a slip must not pass for "no limit".
func TestTheDailyAILimit(t *testing.T) {
	t.Setenv("DRAW_DATABASE_URL", "postgres://x")
	t.Setenv("DRAW_AUTH_MODE", "dev")
	for v, want := range map[string]int64{"": 0, "5": 5_000_000, "2.50": 2_500_000, " 0.000001 ": 1, "999999": 999_999_000_000} {
		t.Setenv("DRAW_AI_DAILY_LIMIT_USD", v)
		if c, err := Load(); err != nil || c.AIDailyLimitMicro != want {
			t.Errorf("%q = %d, %v; want %d", v, c.AIDailyLimitMicro, err, want)
		}
	}
	for _, bad := range []string{"0", "0.00", "-1", "2,50", "US$ 5", "$5", "5.", ".5", "1e3", "NaN", "Inf", "9999999", "0.0000001", "cinco"} {
		t.Setenv("DRAW_AI_DAILY_LIMIT_USD", bad)
		if _, err := Load(); err == nil || !strings.Contains(err.Error(), "DRAW_AI_DAILY_LIMIT_USD") {
			t.Errorf("%q: err = %v, want it refused", bad, err)
		}
	}
}

func TestTheProxySecretIsOptionalAndLong(t *testing.T) {
	t.Setenv("DRAW_DATABASE_URL", "postgres://x")
	t.Setenv("DRAW_AUTH_MODE", "dev")
	if c, err := Load(); err != nil || len(c.ProxySecret) != 0 {
		t.Fatalf("unset: %d bytes, %v", len(c.ProxySecret), err)
	}
	t.Setenv("DRAW_PROXY_SECRET", "curto-demais")
	if _, err := Load(); err == nil || !strings.Contains(err.Error(), "DRAW_PROXY_SECRET") || strings.Contains(err.Error(), "curto-demais") {
		t.Fatalf("a short secret: %v", err)
	}
	t.Setenv("DRAW_PROXY_SECRET", strings.Repeat("a1", 32))
	if c, err := Load(); err != nil || len(c.ProxySecret) != 64 {
		t.Fatalf("valid: %d bytes, %v", len(c.ProxySecret), err)
	}
}
