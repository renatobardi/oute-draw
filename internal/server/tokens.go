package server

import (
	"errors"
	"net/http"
	"slices"
	"time"

	"github.com/renatobardi/oute-draw/internal/store"
)

// Managing API tokens takes a signed-in person: a token cannot create or list tokens.

const (
	defaultTokenDays = 90
	maxTokenDays     = 365
	callsShown       = 100
)

// tokenOwner is whose tokens the request is about: the user's own, or everybody's
// ("") when an admin asks with ?all=1.
func tokenOwner(r *http.Request, u store.User) string {
	if isAdmin(u.Role) && r.URL.Query().Get("all") == "1" {
		return ""
	}
	return u.ID
}

func (s *Server) handleListTokens(w http.ResponseWriter, r *http.Request, u store.User) {
	list, err := s.store.ListTokens(r.Context(), tokenOwner(r, u))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) handleCreateToken(w http.ResponseWriter, r *http.Request, u store.User) {
	var body struct {
		Name   string   `json:"name"`
		Scopes []string `json:"scopes"`
		Days   int      `json:"days"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	slices.Sort(body.Scopes)
	scopes := slices.Compact(body.Scopes)
	if len(scopes) == 0 {
		writeError(w, http.StatusBadRequest, "choose at least one scope")
		return
	}
	for _, sc := range scopes {
		role, ok := scopeRole[sc]
		if !ok {
			writeError(w, http.StatusBadRequest, "unknown scope")
			return
		}
		if roleRank[u.Role] < roleRank[role] {
			writeError(w, http.StatusForbidden, "your role does not allow this scope")
			return
		}
	}
	if body.Days == 0 {
		body.Days = defaultTokenDays
	}
	if body.Days < 1 || body.Days > maxTokenDays {
		writeError(w, http.StatusBadRequest, "a token lasts from 1 to 365 days")
		return
	}
	token, secret, err := s.store.CreateToken(r.Context(), u.ID, cleanTitle(body.Name, "Token"), scopes, time.Now().AddDate(0, 0, body.Days))
	if errors.Is(err, store.ErrTooMany) {
		writeError(w, http.StatusConflict, "too many tokens: revoke one first")
		return
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	noteOf(r).target, noteOf(r).detail = token.ID, map[string]any{"scopes": token.Scopes}
	// The only time the secret is shown.
	writeJSON(w, http.StatusCreated, map[string]any{"token": token, "secret": secret})
}

// handleRevokeToken: an admin may revoke anybody's token.
func (s *Server) handleRevokeToken(w http.ResponseWriter, r *http.Request, u store.User) {
	owner := u.ID
	if isAdmin(u.Role) {
		owner = ""
	}
	if err := s.store.RevokeToken(r.Context(), r.PathValue("id"), owner); err != nil {
		s.fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleListCalls(w http.ResponseWriter, r *http.Request, u store.User) {
	list, err := s.store.ListCalls(r.Context(), tokenOwner(r, u), callsShown)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}
