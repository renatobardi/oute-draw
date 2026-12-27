package server

import (
	"errors"
	"net/http"
	"strings"

	"github.com/renatobardi/oute-draw/internal/store"
)

type teamStylesView struct {
	Styles []store.StyleEntry `json:"styles"`
	// Default is "Padrão do Draw", so the screen can offer starting a style from it.
	Default store.TeamStyle `json:"default"`
	Max     int             `json:"max"`
}

func (s *Server) writeStyles(w http.ResponseWriter, r *http.Request, status int) {
	list, err := s.store.ListTeamStyles(r.Context())
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, status, teamStylesView{Styles: list, Default: store.DefaultTeamStyle(), Max: store.MaxTeamStyles})
}

// styleBody reads and checks a style from the body; false when it already answered.
func styleBody(w http.ResponseWriter, r *http.Request) (store.TeamStyle, bool) {
	var style store.TeamStyle
	if !readJSON(w, r, &style) {
		return style, false
	}
	if err := style.Validate(); err != nil {
		writeError(w, http.StatusBadRequest, strings.TrimPrefix(err.Error(), "invalid: "))
		return style, false
	}
	return style, true
}

// styleFailure answers what the list of styles refuses; the rest is the server's.
func (s *Server) styleFailure(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, store.ErrConflict):
		writeError(w, http.StatusConflict, "there is already a style with this name")
	case errors.Is(err, store.ErrTooMany):
		writeError(w, http.StatusUnprocessableEntity, "the workspace has the most styles it can keep")
	case errors.Is(err, store.ErrDefaultStyle):
		writeError(w, http.StatusConflict, "the default style cannot be deleted: choose another default first")
	default:
		s.fail(w, r, err)
	}
}

// handleListTeamStyles: every member reads the list; only an admin writes (see Handler).
func (s *Server) handleListTeamStyles(w http.ResponseWriter, r *http.Request, _ store.User) {
	s.writeStyles(w, r, http.StatusOK)
}

func (s *Server) handleCreateTeamStyle(w http.ResponseWriter, r *http.Request, u store.User) {
	style, ok := styleBody(w, r)
	if !ok {
		return
	}
	if _, err := s.store.CreateTeamStyle(r.Context(), style, u.ID); err != nil {
		s.styleFailure(w, r, err)
		return
	}
	s.writeStyles(w, r, http.StatusCreated)
}

func (s *Server) handleUpdateTeamStyle(w http.ResponseWriter, r *http.Request, u store.User) {
	style, ok := styleBody(w, r)
	if !ok {
		return
	}
	if err := s.store.UpdateTeamStyle(r.Context(), r.PathValue("id"), style, u.ID); err != nil {
		s.styleFailure(w, r, err)
		return
	}
	s.writeStyles(w, r, http.StatusOK)
}

func (s *Server) handleDefaultTeamStyle(w http.ResponseWriter, r *http.Request, u store.User) {
	if err := s.store.SetDefaultTeamStyle(r.Context(), r.PathValue("id"), u.ID); err != nil {
		s.styleFailure(w, r, err)
		return
	}
	s.writeStyles(w, r, http.StatusOK)
}

// handleDeleteTeamStyle: a style in use can go. The drawings that picked it follow the default from then
// on, and the answer says how many did. The default itself is refused (409).
func (s *Server) handleDeleteTeamStyle(w http.ResponseWriter, r *http.Request, _ store.User) {
	n, err := s.store.DeleteTeamStyle(r.Context(), r.PathValue("id"))
	if err != nil {
		s.styleFailure(w, r, err)
		return
	}
	list, err := s.store.ListTeamStyles(r.Context())
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, struct {
		teamStylesView
		Released int `json:"released"`
	}{teamStylesView{Styles: list, Default: store.DefaultTeamStyle(), Max: store.MaxTeamStyles}, n})
}
