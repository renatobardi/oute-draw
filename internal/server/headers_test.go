package server

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/renatobardi/oute-draw/internal/config"
)

const (
	cspHeader    = "Content-Security-Policy"
	reportHeader = "Content-Security-Policy-Report-Only"
	ownPolicy    = "default-src 'none'; sandbox"
)

// headersOf runs one request through the middleware alone. The handler behind it stands
// for the routes: "/api/own" sets a policy of its own, like the ones that serve a file.
func headersOf(cfg config.Config, target string, headers ...string) http.Header {
	s := &Server{cfg: cfg}
	h := s.securityHeaders(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/own" {
			w.Header().Set(cspHeader, ownPolicy)
		}
	}))
	r := httptest.NewRequest("GET", "http://draw.test"+target, nil)
	for i := 0; i+1 < len(headers); i += 2 {
		r.Header.Set(headers[i], headers[i+1])
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w.Result().Header
}

func TestContentPolicyByRouteAndMode(t *testing.T) {
	full := func(frame string) string { return appContentPolicy + "; frame-ancestors " + frame }
	pages := []struct{ path, frame string }{
		{"/", "'self'"},
		{"/login", "'self'"},
		{"/scene/x", "'self'"},
		{"/w/time/scene/x", "'self'"},
		{"/s/tok_EN-1", "'self'"},
		{"/s/tok_EN-1?embed=1", "*"},
		{"/s/tok_EN-1?present=1&embed=1", "*"},
		{"/assets/app.js", "'self'"},
		{"/fonts/inter.woff2", "'self'"},
		{"/favicon.svg", "'self'"},
	}
	for _, mode := range []string{"", config.CSPReport, config.CSPEnforce, config.CSPOff} {
		cfg := config.Config{CSP: mode}
		for _, p := range pages {
			h := headersOf(cfg, p.path)
			wantCSP, wantReport := "frame-ancestors "+p.frame, ""
			switch mode {
			case config.CSPEnforce:
				wantCSP = full(p.frame)
			case "", config.CSPReport:
				wantReport = appContentPolicy
			}
			if got := h.Get(cspHeader); got != wantCSP {
				t.Errorf("mode %q, %s: enforced policy = %q, want %q", mode, p.path, got, wantCSP)
			}
			if got := h.Get(reportHeader); got != wantReport {
				t.Errorf("mode %q, %s: report-only policy = %q, want %q", mode, p.path, got, wantReport)
			}
			// Who may frame the page is enforced in every mode, never only reported.
			if !strings.Contains(h.Get(cspHeader), "frame-ancestors "+p.frame) || strings.Contains(h.Get(reportHeader), "frame-ancestors") {
				t.Errorf("mode %q, %s: frame-ancestors is not in the enforced policy", mode, p.path)
			}
		}
		// An API answer is never framed and, enforced, loads nothing. It carries no report-only
		// policy, so a handler that sets its own policy replaces the whole of it.
		for _, path := range []string{"/api/me", "/api/public/s/tok/info", "/api/public/s/tok/info?embed=1", "/api/nope", "/mcp", "/healthz"} {
			h := headersOf(cfg, path)
			want := apiFramePolicy
			if mode == config.CSPEnforce {
				want = apiContentPolicy
			}
			if got := h.Get(cspHeader); got != want || h.Get(reportHeader) != "" {
				t.Errorf("mode %q, %s: policy = %q (report-only %q), want %q", mode, path, got, h.Get(reportHeader), want)
			}
		}
		if h := headersOf(cfg, "/api/own"); h.Get(cspHeader) != ownPolicy || len(h.Values(cspHeader)) != 1 || h.Get(reportHeader) != "" {
			t.Errorf("mode %q: a route's own policy was lost: %q, report-only %q", mode, h.Values(cspHeader), h.Get(reportHeader))
		}
	}
}

func TestHeadersOfEveryAnswer(t *testing.T) {
	for _, path := range []string{"/", "/s/tok?embed=1", "/assets/app.js", "/api/me", "/api/own"} {
		h := headersOf(config.Config{}, path)
		for name, want := range map[string]string{
			"X-Content-Type-Options":     "nosniff",
			"Referrer-Policy":            "same-origin",
			"Permissions-Policy":         "microphone=(self), display-capture=(self), camera=(), geolocation=()",
			"Cross-Origin-Opener-Policy": "same-origin",
		} {
			if got := h.Get(name); got != want {
				t.Errorf("%s: %s = %q, want %q", path, name, got, want)
			}
		}
	}
}

// The content policy has no way in for a host other than the app's own, and neither inline
// script nor text turned into code.
func TestContentPolicyHasNoOutsideHostAndNoEval(t *testing.T) {
	for _, bad := range []string{"http:", "https:", "ws:", "wss:", "'unsafe-eval'", "*"} {
		if strings.Contains(appContentPolicy, bad) {
			t.Errorf("the app policy has %q: %s", bad, appContentPolicy)
		}
	}
	directives := map[string]string{}
	for _, d := range strings.Split(appContentPolicy, "; ") {
		name, value, _ := strings.Cut(d, " ")
		directives[name] = value
	}
	for name, want := range map[string]string{
		"default-src": "'self'",
		"script-src":  "'self' 'wasm-unsafe-eval'",
		"frame-src":   "'none'",
		"object-src":  "'none'",
		"base-uri":    "'self'",
		"form-action": "'self'",
	} {
		if directives[name] != want {
			t.Errorf("%s = %q, want %q", name, directives[name], want)
		}
	}
}

// What opens the frame is exactly one embed=1 on a share page. Everything else that looks
// like it keeps the page closed to other sites.
func TestOnlyAnExactEmbedOpensTheFrame(t *testing.T) {
	closed := []string{
		"/s/tok",
		"/s/tok?",
		"/s/tok?embed",
		"/s/tok?embed=",
		"/s/tok?embed=0",
		"/s/tok?embed=true",
		"/s/tok?embed=1&embed=0",
		"/s/tok?embed=0&embed=1",
		"/s/tok?embed=1&embed=1",
		"/s/tok?EMBED=1",
		"/s/tok?Embed=1",
		"/s/tok?embed=01",
		"/s/tok?embed=1%20",
		"/s/tok?embed=%31",
		"/s/tok?%65mbed=1",
		"/s/tok?embed=1;embed=0",
		"/s/tok?embed=1+",
		"/s/tok?embed[]=1",
		"/s/tok?xembed=1",
		"/s/tok?x=embed=1",
		"/s/x/../y?embed=1",
		"/s/./tok?embed=1",
		"/s//tok?embed=1",
		"/s/tok/?embed=1",
		"/s/tok/extra?embed=1",
		"/s/?embed=1",
		"/s?embed=1",
		"/S/tok?embed=1",
		"/s/tok%2F..%2F..%2Fscene%2Fx?embed=1",
		"/s/tok%3Fembed=1",
		"/s/tok.html?embed=1",
		"/s/tok;x?embed=1",
		"//s/tok?embed=1",
		"/x/../s/tok?embed=1",
		"/scene/x?embed=1",
		"/?embed=1",
		"/login?embed=1",
		"/assets/app.js?embed=1",
	}
	for _, mode := range []string{config.CSPReport, config.CSPEnforce, config.CSPOff} {
		for _, target := range closed {
			csp := headersOf(config.Config{CSP: mode}, target).Get(cspHeader)
			if !strings.HasSuffix(csp, "frame-ancestors 'self'") || strings.Contains(csp, "*") {
				t.Errorf("mode %q, %s: policy = %q, want the frame closed", mode, target, csp)
			}
		}
		for _, target := range []string{"/s/tok?embed=1", "/s/A-b_9?embed=1&present=1", "/s/tok?x=%20&embed=1"} {
			want := "frame-ancestors *"
			if target == "/s/tok?x=%20&embed=1" {
				want = "frame-ancestors 'self'" // an escaped query is not read at all
			}
			if csp := headersOf(config.Config{CSP: mode}, target).Get(cspHeader); !strings.HasSuffix(csp, want) {
				t.Errorf("mode %q, %s: policy = %q, want %q", mode, target, csp, want)
			}
		}
	}
}

// Nothing a client sends changes a header: not the scheme it claims, not the host.
func TestForgedRequestHeadersChangeNothing(t *testing.T) {
	forged := []string{
		"X-Forwarded-Proto", "https",
		"X-Forwarded-Scheme", "https",
		"X-Forwarded-Ssl", "on",
		"X-Forwarded-Host", "evil.example",
		"X-Forwarded-Uri", "/s/tok?embed=1",
		"X-Original-Url", "/s/tok?embed=1",
		"X-Forwarded-Prefix", "/s/tok",
		"Forwarded", "proto=https;host=evil.example",
		"Front-End-Https", "on",
		"X-Url-Scheme", "https",
		"Origin", "https://evil.example",
		"Referer", "https://evil.example/s/tok?embed=1",
		"Sec-Fetch-Dest", "iframe",
	}
	for _, mode := range []string{config.CSPReport, config.CSPEnforce, config.CSPOff} {
		for _, path := range []string{"/", "/scene/x", "/s/tok", "/s/tok?embed=1", "/assets/app.js", "/api/me"} {
			plain := headersOf(config.Config{CSP: mode}, path)
			got := headersOf(config.Config{CSP: mode}, path, forged...)
			if got.Get("Strict-Transport-Security") != "" {
				t.Errorf("mode %q, %s: a request header turned HSTS on", mode, path)
			}
			for _, name := range []string{cspHeader, reportHeader, "Permissions-Policy", "Cross-Origin-Opener-Policy", "Referrer-Policy"} {
				if got.Get(name) != plain.Get(name) {
					t.Errorf("mode %q, %s: %s changed with forged headers: %q, was %q", mode, path, name, got.Get(name), plain.Get(name))
				}
			}
		}
	}
	// HSTS comes from the configuration alone, on every answer.
	for _, path := range []string{"/", "/s/tok?embed=1", "/assets/app.js", "/api/me"} {
		if got := headersOf(config.Config{HSTS: true}, path).Get("Strict-Transport-Security"); got != "max-age=31536000" {
			t.Errorf("%s: HSTS = %q", path, got)
		}
		if got := headersOf(config.Config{}, path).Get("Strict-Transport-Security"); got != "" {
			t.Errorf("%s: HSTS without https in the public address = %q", path, got)
		}
	}
}

// The same headers on what the server really answers, in the three modes: the pages, a
// static file, the API, and the routes that already had a policy of their own.
func TestSecurityHeadersOnTheServedRoutes(t *testing.T) {
	e := setup(t)
	id := e.newScene("Diagrama", boxElement)
	embed := e.newEmbed(id)
	tok := e.token(admin, "read")
	e.want(e.do("PUT", "/api/scenes/"+id+"/files/abc123", admin, testPNG(4, 4), "Content-Type", "image/png"), 204)
	e.want(e.do("POST", "/api/profile/avatar", admin, testPNG(64, 64), "Content-Type", "image/png"), 200)
	userID := e.me(admin).ID
	var link struct{ Token string }
	e.want(e.do("POST", "/api/scenes/"+id+"/shares", admin, map[string]any{"mode": "view"}), 201).json(t, &link)
	if link.Token == "" {
		t.Fatal("no share token")
	}

	web := fstest.MapFS{
		"index.html":    {Data: []byte("<html>app</html>")},
		"assets/app.js": {Data: []byte("console.log(1)")},
	}
	// The client does not follow a redirect: the header of each answer is what is checked.
	client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

	for _, mode := range []string{config.CSPReport, config.CSPEnforce, config.CSPOff} {
		cfg := e.srv.cfg
		cfg.CSP = mode
		srv := httptest.NewServer(New(cfg, e.srv.store, web, slog.New(slog.NewTextHandler(io.Discard, nil))).Handler())
		get := func(path string, headers ...string) *http.Response {
			t.Helper()
			req, err := http.NewRequest("GET", srv.URL+path, nil)
			if err != nil {
				t.Fatal(err)
			}
			for i := 0; i+1 < len(headers); i += 2 {
				req.Header.Set(headers[i], headers[i+1])
			}
			res, err := client.Do(req)
			if err != nil {
				t.Fatal(err)
			}
			res.Body.Close()
			return res
		}
		enforced := func(frame string) string {
			if mode == config.CSPEnforce {
				return appContentPolicy + "; frame-ancestors " + frame
			}
			return "frame-ancestors " + frame
		}
		reported := ""
		if mode == config.CSPReport {
			reported = appContentPolicy
		}

		for _, p := range []struct {
			path, frame string
			status      int
		}{
			{"/", "'self'", 200},
			{"/login", "'self'", 200},
			{"/scene/" + id, "'self'", 200},
			{"/w/time", "'self'", 200},
			{"/s/" + link.Token, "'self'", 200},
			{"/s/" + link.Token + "?embed=1", "*", 200},
			{"/s/" + link.Token + "?embed=1&embed=0", "'self'", 200},
			{"/s/" + link.Token + "?EMBED=1", "'self'", 200},
			{"/s/" + link.Token + "?embed=true", "'self'", 200},
			{"/s/x/../" + link.Token + "?embed=1", "'self'", 307}, // the redirect itself stays closed
			{"/assets/app.js", "'self'", 200},
			{"/assets/missing.js", "'self'", 404},
		} {
			res := get(p.path, "X-Forwarded-Proto", "https", "Forwarded", "proto=https")
			if res.StatusCode != p.status {
				t.Errorf("mode %q, %s: status = %d, want %d", mode, p.path, res.StatusCode, p.status)
			}
			if got := res.Header.Get(cspHeader); got != enforced(p.frame) || len(res.Header.Values(cspHeader)) != 1 {
				t.Errorf("mode %q, %s: policy = %q, want %q", mode, p.path, res.Header.Values(cspHeader), enforced(p.frame))
			}
			if got := res.Header.Get(reportHeader); got != reported {
				t.Errorf("mode %q, %s: report-only = %q, want %q", mode, p.path, got, reported)
			}
			if res.Header.Get("Permissions-Policy") != permissionsPolicy || res.Header.Get("Cross-Origin-Opener-Policy") != "same-origin" ||
				res.Header.Get("X-Content-Type-Options") != "nosniff" || res.Header.Get("Referrer-Policy") != "same-origin" {
				t.Errorf("mode %q, %s: headers = %v", mode, p.path, res.Header)
			}
			if res.Header.Get("Strict-Transport-Security") != "" {
				t.Errorf("mode %q, %s: HSTS on a server whose public address is not https", mode, p.path)
			}
		}

		api := apiFramePolicy
		if mode == config.CSPEnforce {
			api = apiContentPolicy
		}
		for _, p := range []struct {
			path   string
			status int
			as     string
		}{
			{"/api/me", 200, admin},
			{"/api/me", 401, ""},
			{"/api/scenes/" + id, 200, admin},
			{"/api/public/s/" + link.Token + "/info", 200, ""},
			{"/api/public/s/" + link.Token + "/info?embed=1", 200, ""},
			{"/api/nope", 404, admin},
			{"/healthz", 200, ""},
		} {
			res := get(p.path, "X-Forwarded-Email", p.as)
			if res.StatusCode != p.status || res.Header.Get(cspHeader) != api || res.Header.Get(reportHeader) != "" {
				t.Errorf("mode %q, %s: status %d, policy %q, report-only %q; want %d and %q", mode, p.path, res.StatusCode, res.Header.Get(cspHeader), res.Header.Get(reportHeader), p.status, api)
			}
		}

		// The routes that serve a file keep the policy they set, whole, in every mode.
		for _, p := range []struct {
			path, want string
			headers    []string
		}{
			{"/api/scenes/" + id + "/files/abc123", "default-src 'none'; style-src 'unsafe-inline'; sandbox", []string{"X-Forwarded-Email", admin}},
			{picture(embed.Token), "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox", nil},
			{"/api/v1/scenes/" + id + "/export", "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox", []string{"Authorization", "Bearer " + tok.Secret}},
			{"/api/users/" + userID + "/avatar?v=1", "default-src 'none'; sandbox", []string{"X-Forwarded-Email", admin}},
		} {
			res := get(p.path, p.headers...)
			if res.StatusCode != 200 {
				t.Errorf("mode %q, %s: status = %d", mode, p.path, res.StatusCode)
			}
			if got := res.Header.Values(cspHeader); len(got) != 1 || got[0] != p.want || res.Header.Get(reportHeader) != "" {
				t.Errorf("mode %q, %s: policy = %q, report-only %q; want only %q", mode, p.path, got, res.Header.Get(reportHeader), p.want)
			}
		}
		srv.Close()
	}

	// With https in the public address, HSTS goes on every answer.
	cfg := e.srv.cfg
	cfg.HSTS = true
	srv := httptest.NewServer(New(cfg, e.srv.store, web, slog.New(slog.NewTextHandler(io.Discard, nil))).Handler())
	defer srv.Close()
	for _, path := range []string{"/", "/s/" + link.Token + "?embed=1", "/assets/app.js", "/api/me", picture(embed.Token)} {
		res, err := client.Get(srv.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if got := res.Header.Get("Strict-Transport-Security"); got != hstsValue {
			t.Errorf("%s: HSTS = %q, want %q", path, got, hstsValue)
		}
	}
}
