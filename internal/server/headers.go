package server

import (
	"net/http"
	"regexp"
	"strings"

	"github.com/renatobardi/oute-draw/internal/config"
)

// The content policy of the web app: everything comes from the app's own origin, with the
// exceptions the bundle needs. Each one was exercised in a browser with the policy enforced
// (docs/cabecalhos.md has the table).
//
//	script-src   'wasm-unsafe-eval' compiles the font-subsetting wasm of the export; no 'unsafe-eval'
//	             and no inline script (the theme script of index.html is a file under /assets/).
//	style-src    'unsafe-inline': React, the canvas and the document editor write style attributes,
//	             and the canvas library adds <style> elements at run time.
//	img-src      data: and blob: are how pasted and exported pictures travel inside the page.
//	font-src     data: because an exported SVG carries its fonts inline.
//	connect-src  'self' covers the API and the collaboration socket; data: and blob: because the
//	             editor turns a picture into bytes with fetch(dataURL).
//	media-src    the voice call and the shared screen play a MediaStream.
//	worker-src   blob: because the canvas library starts its workers from a blob.
//	frame-src    'none': the app frames nothing.
//	report-uri   where browsers tell what was blocked (csp_report.go).
//
// frame-ancestors is not here: it depends on the request (frameAncestors).
const appContentPolicy = "default-src 'self'; " +
	"script-src 'self' 'wasm-unsafe-eval'; " +
	"style-src 'self' 'unsafe-inline'; " +
	"img-src 'self' data: blob:; " +
	"font-src 'self' data:; " +
	"connect-src 'self' data: blob:; " +
	"media-src 'self' blob: mediastream:; " +
	"worker-src 'self' blob:; " +
	"frame-src 'none'; " +
	"object-src 'none'; " +
	"base-uri 'self'; " +
	"form-action 'self'; " +
	"report-uri " + cspReportPath

// An API answer is data, never a page: it loads nothing and no one frames it. The handlers
// that serve a file a browser could open (a stored image, an export, the public picture)
// set a policy of their own, and that one stays.
const (
	apiFramePolicy   = "frame-ancestors 'none'"
	apiContentPolicy = "default-src 'none'; " + apiFramePolicy
)

// The microphone and the screen are for the call, from the app's own pages only: a share
// page framed by another site gets neither. The app uses no camera and no location.
const permissionsPolicy = "microphone=(self), display-capture=(self), camera=(), geolocation=()"

// One year, this host only: the parent domain is not this app's to decide.
const hstsValue = "max-age=31536000"

// The address of a share page, exactly as the login proxy lets it through.
var sharePage = regexp.MustCompile(`^/s/[A-Za-z0-9_-]+$`)

// securityHeaders sets the headers of every answer. What the route decides is who may frame
// it and which content policy applies; nothing here reads a header of the request.
func (s *Server) securityHeaders(next http.Handler) http.Handler {
	mode := s.cfg.CSP
	if mode == "" {
		mode = config.CSPReport
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "same-origin")
		h.Set("Permissions-Policy", permissionsPolicy)
		h.Set("Cross-Origin-Opener-Policy", "same-origin")
		if s.cfg.HSTS {
			h.Set("Strict-Transport-Security", hstsValue)
		}
		if isAPI(r.URL.Path) {
			// No report-only here: a handler that sets its own policy replaces this one whole.
			if mode == config.CSPEnforce {
				h.Set("Content-Security-Policy", apiContentPolicy)
			} else {
				h.Set("Content-Security-Policy", apiFramePolicy)
			}
			next.ServeHTTP(w, r)
			return
		}
		// Who may frame the page was already enforced before the content policy existed, and
		// stays enforced in every mode.
		frame := "frame-ancestors " + frameAncestors(r)
		switch mode {
		case config.CSPEnforce:
			h.Set("Content-Security-Policy", appContentPolicy+"; "+frame)
		case config.CSPOff:
			h.Set("Content-Security-Policy", frame)
		default:
			h.Set("Content-Security-Policy", frame)
			h.Set("Content-Security-Policy-Report-Only", appContentPolicy)
		}
		next.ServeHTTP(w, r)
	})
}

func isAPI(p string) bool {
	return strings.HasPrefix(p, "/api/") || p == "/mcp" || p == "/healthz" || strings.HasPrefix(p, oauthMetaPrefix)
}

// frameAncestors says who may frame the page: any site for a share page asked for with
// exactly one embed=1, the app itself for everything else. The path is read as it came (a
// path with ".." is not a share page), and so is the query (a repeated, misspelt or
// malformed parameter does not open the frame).
func frameAncestors(r *http.Request) string {
	if !sharePage.MatchString(r.URL.Path) || r.URL.RawPath != "" {
		return "'self'"
	}
	q := r.URL.RawQuery
	if q == "" || strings.ContainsAny(q, "%+;") {
		return "'self'"
	}
	embed := 0
	for _, pair := range strings.Split(q, "&") {
		key, value, _ := strings.Cut(pair, "=")
		if key != "embed" {
			continue
		}
		if value != "1" {
			return "'self'"
		}
		embed++
	}
	if embed != 1 {
		return "'self'"
	}
	return "*"
}
