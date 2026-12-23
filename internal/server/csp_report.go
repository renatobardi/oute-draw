package server

import (
	"log/slog"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/renatobardi/oute-draw/internal/config"
)

// The reports of what the content policy blocked, or would block (headers.go), which browsers
// send here by themselves. Anybody can write to this route, without a login, so what it keeps
// is a count: which directive, what kind of origin and on what kind of page, in the log and
// never in the database. No address goes to the log: a page's can be a link's token.

const (
	cspReportPath = "/api/public/csp-report"
	// maxCSPReport holds a report with long addresses; the browsers cut the rest.
	maxCSPReport = 8 << 10
	// One address, and all of them together: a page that violates sends a few at once.
	cspPerMinute, cspBurst       = 30, 60
	cspAllPerMinute, cspAllBurst = 600, 600
	// maxCSPKinds is how many different lines one round of the log has; what does not fit is
	// counted as one.
	maxCSPKinds = 50
	cspEvery    = 5 * time.Minute
)

// cspKind is one line of the log. Every value is one of a list, or a host.
type cspKind struct{ directive, blocked, page, mode string }

type cspReports struct {
	log  *slog.Logger
	ip   *limiter
	all  *limiter
	mu   sync.Mutex
	seen map[cspKind]int
}

func newCSPReports(log *slog.Logger) *cspReports {
	return &cspReports{log: log, ip: newLimiter(cspPerMinute, cspBurst), all: newLimiter(cspAllPerMinute, cspAllBurst), seen: map[cspKind]int{}}
}

func (s *Server) handleCSPReport(w http.ResponseWriter, r *http.Request) {
	if !s.csp.ip.allow(s.clientIP(r)) || !s.csp.all.allow("") {
		unread(w, r)
		tooMany429(w, time.Minute)
		return
	}
	var body struct {
		Report struct {
			Document    string `json:"document-uri"`
			Blocked     string `json:"blocked-uri"`
			Directive   string `json:"effective-directive"`
			Violated    string `json:"violated-directive"`
			Disposition string `json:"disposition"`
		} `json:"csp-report"`
	}
	if !readQuickJSON(w, r, &body, maxCSPReport) {
		return
	}
	p := body.Report
	directive, _, _ := strings.Cut(p.Directive, " ")
	if directive == "" {
		directive, _, _ = strings.Cut(p.Violated, " ")
	}
	if !slices.Contains(cspDirectives, directive) {
		writeError(w, http.StatusBadRequest, "not a report")
		return
	}
	// WebKit does not say which; then it is the mode the app is in.
	mode := config.CSPReport
	if p.Disposition == config.CSPEnforce || p.Disposition == "" && s.cfg.CSP == config.CSPEnforce {
		mode = config.CSPEnforce
	}
	s.csp.count(cspKind{directive, blockedKind(p.Blocked, r.Host), pageKind(p.Document), mode})
	w.WriteHeader(http.StatusNoContent)
}

// count adds one to a kind. The first of a round sets when the round goes to the log.
func (c *cspReports) count(k cspKind) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if len(c.seen) == 0 {
		time.AfterFunc(cspEvery, c.flush)
	}
	if _, known := c.seen[k]; !known && len(c.seen) >= maxCSPKinds {
		k = cspKind{"other", "other", "other", "other"}
	}
	c.seen[k]++
}

func (c *cspReports) flush() {
	c.mu.Lock()
	seen := c.seen
	c.seen = map[cspKind]int{}
	c.mu.Unlock()
	for k, n := range seen {
		c.log.Info("csp violation", "directive", k.directive, "blocked", k.blocked, "page", k.page, "mode", k.mode, "count", n)
	}
}

// cspDirectives are the ones a browser reports a violation of.
var cspDirectives = []string{
	"default-src", "script-src", "script-src-elem", "script-src-attr", "style-src", "style-src-elem", "style-src-attr",
	"img-src", "font-src", "connect-src", "media-src", "worker-src", "child-src", "frame-src", "object-src", "manifest-src",
	"base-uri", "form-action", "frame-ancestors",
}

var (
	cspKeywords = []string{"inline", "eval", "wasm-eval", "self", "data", "blob", "mediastream", "filesystem", "about"}
	hostForm    = regexp.MustCompile(`^[a-z0-9]([a-z0-9.-]{0,98}[a-z0-9])?(:[0-9]{1,5})?$`)
	webSchemes  = []string{"http", "https", "ws", "wss"}
)

// blockedKind keeps of what was blocked the scheme and the host, never the path.
func blockedKind(blocked, self string) string {
	blocked = strings.ToLower(blocked)
	if slices.Contains(cspKeywords, blocked) {
		return blocked
	}
	u, err := url.Parse(blocked)
	switch {
	case err != nil:
		return "other"
	case slices.Contains(webSchemes, u.Scheme) && u.Host == strings.ToLower(self):
		return "self"
	case slices.Contains(webSchemes, u.Scheme) && hostForm.MatchString(u.Host):
		return u.Scheme + "://" + u.Host
	case strings.HasSuffix(u.Scheme, "-extension"):
		return "extension"
	case slices.Contains(cspKeywords, u.Scheme):
		return u.Scheme
	}
	return "other"
}

// pageKind is the kind of page: the first part of its path when it is one of the app's, and
// nothing of what comes after it.
func pageKind(document string) string {
	u, err := url.Parse(document)
	if err != nil {
		return "other"
	}
	first, _, _ := strings.Cut(strings.TrimPrefix(u.Path, "/"), "/")
	if slices.Contains([]string{"", "login", "convite", "privacidade", "termos", "s", "scene", "w", "admin", "assets"}, first) {
		return "/" + first
	}
	return "other"
}
