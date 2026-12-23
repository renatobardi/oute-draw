package server

import (
	"bytes"
	"context"
	"html"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/renatobardi/oute-draw/internal/legal"
	"github.com/renatobardi/oute-draw/internal/store"
)

// The privacy page, the terms and their acceptance (#298, docs/privacidade-e-termos.md).
// Everything here is off while cfg.Legal is nil.

// legalRoutes registers what is served without a login. Nothing in these answers comes from
// the request.
func (s *Server) legalRoutes(mux *http.ServeMux) {
	page := func(of func(*legal.Documents) []byte) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			d := s.cfg.Legal
			if d == nil {
				http.NotFound(w, r)
				return
			}
			h := w.Header()
			// Enforced whatever DRAW_CSP says: the page is plain text, with nothing to break.
			h.Set("Content-Security-Policy", legal.PagePolicy)
			h.Del("Content-Security-Policy-Report-Only")
			h.Set("Content-Type", "text/html; charset=utf-8")
			h.Set("Cache-Control", "no-cache")
			_, _ = w.Write(of(d))
		}
	}
	mux.HandleFunc("GET /privacidade", page(func(d *legal.Documents) []byte { return d.Privacy }))
	mux.HandleFunc("GET /termos", page(func(d *legal.Documents) []byte { return d.Terms }))
	mux.HandleFunc("GET /.well-known/security.txt", func(w http.ResponseWriter, r *http.Request) {
		if s.cfg.SecurityContact == "" {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache")
		_, _ = io.WriteString(w, legal.SecurityTxt(s.cfg.SecurityContact, s.cfg.PublicURL, time.Now()))
	})
}

// legalMark tells the web app, in the page itself, that the documents are published, so
// that the screens without a login can link to them without asking the API.
func (s *Server) legalMark(index []byte) []byte {
	d := s.cfg.Legal
	if d == nil {
		return index
	}
	return bytes.Replace(index, []byte("</head>"), []byte(`<meta name="draw-legal" content="`+html.EscapeString(d.Version)+`"></head>`), 1)
}

// beforeAcceptance are the only routes of the API with a login that answer somebody who has
// not accepted the current version: who am I, accepting it, and leaving with one's data.
var beforeAcceptance = map[string]bool{
	"GET /api/me":             true,
	"POST /api/legal/accept":  true,
	"GET /api/account/export": true,
	"DELETE /api/account":     true,
}

// acceptanceGate stands in front of every route: one that is not in beforeAcceptance, nor
// answers without a login, is refused to whoever has not accepted the current version. It
// reads the pattern the request will match, so a new route is behind it from the start; the
// live connection is one of them. Agents come in by token and are refused in agentGate, by
// the same function; so are the admins of the platform, in withPlatformAdmin, after everybody
// else got the answer of an address that does not exist.
func (s *Server) acceptanceGate(mux *http.ServeMux) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if s.cfg.Legal != nil {
			_, pattern := mux.Handler(r)
			_, path, _ := strings.Cut(pattern, " ")
			private := strings.HasPrefix(path, "/api/") && !strings.HasPrefix(path, "/api/public/") && !strings.HasPrefix(path, "/api/admin/") && !beforeAcceptance[pattern]
			if private {
				// Without a session the route itself says so.
				if u, ok := s.currentUser(r); ok && !s.mayProceed(w, r, u) {
					return
				}
			}
		}
		mux.ServeHTTP(w, r)
	})
}

// mayProceed is the one place that decides, and says, that an account has to accept the
// current version first. It answers the request when the account may not go on.
func (s *Server) mayProceed(w http.ResponseWriter, r *http.Request, u store.User) bool {
	ok, err := s.hasAccepted(r.Context(), u.ID)
	if err != nil {
		unread(w, r)
		s.fail(w, r, err)
		return false
	}
	if !ok {
		unread(w, r)
		writeJSON(w, http.StatusForbidden, map[string]string{
			"error": "sign in to the app and accept the current terms and privacy policy first",
			"code":  "legal_acceptance_required", "version": s.cfg.Legal.Version,
		})
	}
	return ok
}

// hasAccepted reports whether the person accepted the current version, or there is nothing
// to accept. A yes is remembered: an acceptance is never taken back.
func (s *Server) hasAccepted(ctx context.Context, userID string) (bool, error) {
	if s.cfg.Legal == nil {
		return true, nil
	}
	version := s.cfg.Legal.Version
	s.usersMu.Lock()
	known := s.accepted[userID] == version
	s.usersMu.Unlock()
	if known {
		return true, nil
	}
	yes, err := s.store.HasAccepted(ctx, userID, version)
	if err != nil || !yes {
		return false, err
	}
	s.usersMu.Lock()
	s.accepted[userID] = version
	s.usersMu.Unlock()
	return true, nil
}

// handleAccept records the acceptance. The body names the version the person read: if
// another one was published meanwhile, nothing is recorded.
func (s *Server) handleAccept(w http.ResponseWriter, r *http.Request, u store.User) {
	d := s.cfg.Legal
	if d == nil {
		writeError(w, http.StatusNotFound, "not found")
		return
	}
	var body struct {
		Version string `json:"version"`
	}
	if !readJSONMax(w, r, &body, 1<<10) {
		return
	}
	if body.Version != d.Version {
		writeError(w, http.StatusConflict, "the documents have another version now: read it and accept again")
		return
	}
	if err := s.store.Accept(r.Context(), u.ID, d.Version, d.Hash); err != nil {
		s.fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
