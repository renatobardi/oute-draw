// Package config reads the process environment once, at startup.
package config

import (
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"os"
	"regexp"
	"strconv"
	"strings"

	"github.com/renatobardi/oute-draw/internal/ai"
	"github.com/renatobardi/oute-draw/internal/legal"
	"github.com/renatobardi/oute-draw/internal/mailer"
)

type Config struct {
	Listen      string
	DatabaseURL string
	DBSchema    string

	// AuthMode "proxy" trusts the identity header set by oauth2-proxy; "dev" signs
	// everyone in as DevEmail and must never face a network.
	AuthMode    string
	EmailHeader string
	NameHeader  string
	DevEmail    string
	// ProxySecret (DRAW_PROXY_SECRET) is what the login proxy sends along with the identity,
	// to prove that the request went through it. Empty: the identity header alone is believed.
	ProxySecret []byte
	AdminEmails map[string]bool
	DefaultRole string
	// PlatformAdmins are the e-mails of who administers the platform: they list, suspend and
	// delete workspaces, and see nothing of what is in them. Empty: nobody.
	PlatformAdmins map[string]bool
	// Signup says who may create a workspace: "closed" (nobody: the people of the first
	// workspace are the ones the deployment lets in) or "open" (anybody who signs in).
	Signup string
	// MaxWorkspaces is how many workspaces one account may own.
	MaxWorkspaces int
	// EmailsFile is the list of who may sign in, the same one the login proxy reads.
	// A token of someone out of it is refused. With Signup open there is no such list: who
	// is not a member of a workspace gets nothing from it, by token or by browser.
	EmailsFile string

	// TrustedProxies is how many proxies in front of the app append to X-Forwarded-For
	// the address they were called from. The limits per address read the entry written
	// by the outermost of them; 0 reads the peer of the connection.
	TrustedProxies int

	// Secret signs the tokens that prove a share-link password was given.
	Secret []byte

	// OpenRouterAPIKey is the house key: it pays the credit of each workspace.
	OpenRouterAPIKey string
	AIModel          string
	// AIVisionModel reads images (#149). Empty: no model chosen yet.
	AIVisionModel string
	// AIRouting narrows which of OpenRouter's providers may serve a call (ai.Routing).
	AIRouting ai.Routing
	// AIDailyLimitMicro is the most the house key pays in a day, in micro-dollars
	// (DRAW_AI_DAILY_LIMIT_USD); 0 is no limit.
	AIDailyLimitMicro int64
	// AIKeySecret seals the people's own API keys (AES-256-GCM, 32 bytes). Without it
	// the own-key field is off and only the credit applies.
	AIKeySecret []byte

	// SMTP is the e-mail for mentions (#150). Without DRAW_SMTP_HOST and DRAW_SMTP_FROM
	// it is off and only the notice inside the app applies.
	SMTP mailer.Config
	// PublicURL is the address people open the app at; it makes the link in the e-mail.
	PublicURL string

	// CSP is how the content policy of the web app is sent (DRAW_CSP): CSPReport only reports
	// what it would block, CSPEnforce blocks, CSPOff sends none. Who may frame a page is
	// enforced in all three.
	CSP string
	// HSTS tells browsers to come back by HTTPS only. The app itself speaks HTTP behind the
	// proxy, so this follows the public address (https in DRAW_PUBLIC_URL), never a header of
	// the request; DRAW_HSTS=off leaves it to the proxy in front.
	HSTS bool

	// Retention is after how many days the daily job deletes what nobody asked to keep. Zero,
	// the default, is never: turning one on deletes what is already there past the limit.
	Retention Retention

	// Legal are the privacy page and the terms of use (DRAW_LEGAL_*, DRAW_PRIVACY_CONTACT),
	// which everyone with an account then has to accept. nil, the default, is off: no page, no
	// link and nothing to accept.
	Legal *legal.Documents
	// SecurityContact is the contact in /.well-known/security.txt, as a URI. Empty: no file.
	SecurityContact string

	// ICEServers is handed to browsers for voice calls, as WebRTC RTCIceServer JSON.
	ICEServers json.RawMessage
}

// Retention has the periods in days (docs/retencao.md).
type Retention struct {
	TrashDays       int // DRAW_RETENTION_TRASH_DAYS
	AutoVersionDays int // DRAW_RETENTION_AUTO_VERSIONS_DAYS
	RevokedLinkDays int // DRAW_RETENTION_REVOKED_LINKS_DAYS
	UnusedImageDays int // DRAW_RETENTION_UNUSED_IMAGES_DAYS
}

// maxRetentionDays keeps a period inside what the database can subtract from today.
const maxRetentionDays = 3650

// The values of DRAW_CSP.
const (
	CSPReport  = "report"
	CSPEnforce = "enforce"
	CSPOff     = "off"
)

func env(key, def string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return def
}

func Load() (Config, error) {
	c := Config{
		Listen:           env("DRAW_LISTEN", ":8080"),
		DatabaseURL:      env("DRAW_DATABASE_URL", ""),
		DBSchema:         env("DRAW_DB_SCHEMA", ""),
		AuthMode:         env("DRAW_AUTH_MODE", "proxy"),
		EmailHeader:      env("DRAW_AUTH_EMAIL_HEADER", "X-Forwarded-Email"),
		NameHeader:       env("DRAW_AUTH_NAME_HEADER", "X-Forwarded-Preferred-Username"),
		DevEmail:         strings.ToLower(env("DRAW_DEV_EMAIL", "dev@localhost")),
		DefaultRole:      env("DRAW_DEFAULT_ROLE", "editor"),
		Signup:           env("DRAW_SIGNUP", "closed"),
		MaxWorkspaces:    3,
		Secret:           []byte(env("DRAW_SECRET", "")),
		ProxySecret:      []byte(env("DRAW_PROXY_SECRET", "")),
		OpenRouterAPIKey: env("OPENROUTER_API_KEY", ""),
		AIModel:          env("DRAW_AI_MODEL", "openai/gpt-6-luna"),
		AIVisionModel:    env("DRAW_AI_VISION_MODEL", ""),
		AdminEmails:      map[string]bool{},
		EmailsFile:       env("DRAW_EMAILS_FILE", ""),
		PublicURL:        strings.TrimRight(env("DRAW_PUBLIC_URL", ""), "/"),
		SMTP: mailer.Config{
			Host: env("DRAW_SMTP_HOST", ""), User: env("DRAW_SMTP_USER", ""),
			Password: os.Getenv("DRAW_SMTP_PASSWORD"), From: env("DRAW_SMTP_FROM", ""),
		},
		CSP:        strings.ToLower(env("DRAW_CSP", CSPReport)),
		ICEServers: json.RawMessage(env("DRAW_ICE_SERVERS", `[{"urls":"stun:stun.l.google.com:19302"}]`)),
	}
	for _, e := range strings.Split(env("DRAW_ADMIN_EMAILS", ""), ",") {
		if e = strings.ToLower(strings.TrimSpace(e)); e != "" {
			c.AdminEmails[e] = true
		}
	}
	var errs []error
	c.PlatformAdmins = map[string]bool{}
	for i, e := range strings.Split(env("DRAW_PLATFORM_ADMINS", ""), ",") {
		e = strings.ToLower(strings.TrimSpace(e))
		if e == "" {
			continue
		}
		// The message says which, not what: the log is no place for an address.
		if user, domain, ok := strings.Cut(e, "@"); !ok || user == "" || domain == "" || strings.ContainsAny(domain, "@;") || strings.ContainsAny(e, " \t\r\n") {
			errs = append(errs, fmt.Errorf("DRAW_PLATFORM_ADMINS must be e-mails separated by commas; number %d is not one", i+1))
			continue
		}
		c.PlatformAdmins[e] = true
	}
	if c.Signup != "closed" && c.Signup != "open" {
		errs = append(errs, fmt.Errorf("DRAW_SIGNUP must be closed or open, got %q", c.Signup))
	}
	// DRAW_LOGIN_DOMAINS is read by the login proxy (deploy/compose.yaml): whose accounts it
	// lets in besides the list. With signup closed, whoever gets in is made a member of the
	// first workspace, so the two only make sense together.
	if env("DRAW_LOGIN_DOMAINS", "") != "" && c.Signup != "open" {
		errs = append(errs, errors.New("DRAW_LOGIN_DOMAINS lets in accounts out of the list, which with DRAW_SIGNUP=closed would become members of the first workspace: set DRAW_SIGNUP=open first"))
	}
	if v := env("DRAW_MAX_WORKSPACES", ""); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 || n > 100 {
			errs = append(errs, errors.New("DRAW_MAX_WORKSPACES must be a number between 1 and 100"))
		}
		c.MaxWorkspaces = n
	}
	for _, r := range []struct {
		key  string
		days *int
	}{
		{"DRAW_RETENTION_TRASH_DAYS", &c.Retention.TrashDays},
		{"DRAW_RETENTION_AUTO_VERSIONS_DAYS", &c.Retention.AutoVersionDays},
		{"DRAW_RETENTION_REVOKED_LINKS_DAYS", &c.Retention.RevokedLinkDays},
		{"DRAW_RETENTION_UNUSED_IMAGES_DAYS", &c.Retention.UnusedImageDays},
	} {
		n, err := strconv.Atoi(env(r.key, "0"))
		if err != nil || n < 0 || n > maxRetentionDays {
			errs = append(errs, fmt.Errorf("%s must be a number of days between 0 (never) and %d", r.key, maxRetentionDays))
			continue
		}
		*r.days = n
	}
	if v := env("DRAW_SMTP_PORT", ""); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 || n > 65535 {
			errs = append(errs, errors.New("DRAW_SMTP_PORT must be a port number between 1 and 65535"))
		}
		c.SMTP.Port = n
	}
	if r, err := ai.ParseRouting(env("DRAW_AI_DATA_POLICY", ""), env("DRAW_AI_PROVIDERS", "")); err != nil {
		errs = append(errs, fmt.Errorf("DRAW_AI_DATA_POLICY / DRAW_AI_PROVIDERS: %w", err))
	} else {
		c.AIRouting = r
	}
	if v := env("DRAW_AI_DAILY_LIMIT_USD", ""); v != "" {
		n, ok := dollars(v)
		if !ok {
			errs = append(errs, errors.New("DRAW_AI_DAILY_LIMIT_USD must be an amount in dollars above zero, such as 5 or 2.50"))
		}
		c.AIDailyLimitMicro = n
	}
	// By default only the proxy right in front is believed: what it writes is the
	// address of whoever called it.
	if c.AuthMode == "proxy" {
		c.TrustedProxies = 1
	}
	if v := env("DRAW_TRUSTED_PROXIES", ""); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 0 || n > 8 {
			errs = append(errs, errors.New("DRAW_TRUSTED_PROXIES must be a number between 0 and 8"))
		}
		c.TrustedProxies = n
	}
	if !ai.Priced(c.AIModel) {
		errs = append(errs, fmt.Errorf("DRAW_AI_MODEL %q is not in the price table (internal/ai/price.go)", c.AIModel))
	}
	if c.AIVisionModel != "" && !ai.Priced(c.AIVisionModel) {
		errs = append(errs, fmt.Errorf("DRAW_AI_VISION_MODEL %q is not in the price table (internal/ai/price.go)", c.AIVisionModel))
	}
	if c.DatabaseURL == "" {
		errs = append(errs, errors.New("DRAW_DATABASE_URL is required"))
	}
	switch c.AuthMode {
	case "proxy":
		if len(c.Secret) < 32 {
			errs = append(errs, errors.New("DRAW_SECRET must have at least 32 characters"))
		}
	case "dev":
		if len(c.Secret) == 0 {
			c.Secret = []byte("dev-only-secret-never-use-in-production")
		}
	default:
		errs = append(errs, fmt.Errorf("DRAW_AUTH_MODE must be proxy or dev, got %q", c.AuthMode))
	}
	if n := len(c.ProxySecret); n > 0 && n < 32 {
		errs = append(errs, errors.New("DRAW_PROXY_SECRET must have at least 32 characters (openssl rand -hex 32)"))
	}
	if v := env("DRAW_SECRET_KEY", ""); v != "" {
		k, err := ai.ParseSecretKey(v)
		if err != nil {
			errs = append(errs, fmt.Errorf("DRAW_SECRET_KEY %w", err))
		}
		c.AIKeySecret = k
	}
	switch c.CSP {
	case CSPReport, CSPEnforce, CSPOff:
	default:
		errs = append(errs, fmt.Errorf("DRAW_CSP must be report, enforce or off, got %q", c.CSP))
	}
	switch v := strings.ToLower(env("DRAW_HSTS", "auto")); v {
	case "auto":
		c.HSTS = strings.HasPrefix(strings.ToLower(c.PublicURL), "https://")
	case "off":
	default:
		errs = append(errs, fmt.Errorf("DRAW_HSTS must be auto or off, got %q", v))
	}
	var ice []map[string]any
	if err := json.Unmarshal(c.ICEServers, &ice); err != nil {
		errs = append(errs, fmt.Errorf("DRAW_ICE_SERVERS must be a JSON array of ICE servers: %w", err))
	}
	// The privacy page states what this deployment does, so it is written from the rest of
	// the configuration.
	docs, err := legal.New(legal.Settings{
		Version: env("DRAW_LEGAL_VERSION", ""), Controller: env("DRAW_LEGAL_CONTROLLER", ""),
		Privacy: env("DRAW_PRIVACY_CONTACT", ""), Providers: env("DRAW_LEGAL_PROVIDERS", ""), Forum: env("DRAW_LEGAL_FORUM", ""),
		Backup: env("DRAW_LEGAL_BACKUP", ""),
	}, legal.Facts{
		AICredit: c.OpenRouterAPIKey != "", AIOwnKey: c.AIKeySecret != nil,
		AIDenyCollection: c.AIRouting.DenyDataCollection, AIZeroRetention: c.AIRouting.ZeroRetention,
		Mail: c.SMTP.Enabled(), ICEServers: c.ICEServers,
		TrashDays: c.Retention.TrashDays, AutoVersionDays: c.Retention.AutoVersionDays,
	})
	if err != nil {
		errs = append(errs, err)
	}
	c.Legal = docs
	if c.SecurityContact, err = legal.SecurityContact(env("DRAW_SECURITY_CONTACT", "")); err != nil {
		errs = append(errs, err)
	}
	switch c.DefaultRole {
	case "editor", "viewer":
	default:
		errs = append(errs, fmt.Errorf("DRAW_DEFAULT_ROLE must be editor or viewer, got %q", c.DefaultRole))
	}
	return c, errors.Join(errs...)
}

var dollarsForm = regexp.MustCompile(`^[0-9]{1,6}(\.[0-9]{1,6})?$`)

// dollars reads a plain amount such as 5 or 2.50 as micro-dollars.
func dollars(v string) (micro int64, ok bool) {
	if !dollarsForm.MatchString(v) {
		return 0, false
	}
	whole, cents, _ := strings.Cut(v, ".")
	n, err := strconv.ParseInt(whole+(cents + "000000")[:6], 10, 64)
	return n, err == nil && n > 0
}

// CheckExposure refuses to serve in the dev mode, where everyone is an admin without a
// login, on an address other machines reach. DRAW_DEV_ANYWHERE=1 says it is on purpose.
func (c Config) CheckExposure() error {
	if c.AuthMode != "dev" || env("DRAW_DEV_ANYWHERE", "") == "1" {
		return nil
	}
	host, _, err := net.SplitHostPort(c.Listen)
	if err == nil {
		if ip := net.ParseIP(host); host == "localhost" || (ip != nil && ip.IsLoopback()) {
			return nil
		}
	}
	return fmt.Errorf("DRAW_AUTH_MODE=dev signs everyone in as an admin: it only listens on this machine (DRAW_LISTEN=127.0.0.1:8080, not %q), unless DRAW_DEV_ANYWHERE=1", c.Listen)
}
