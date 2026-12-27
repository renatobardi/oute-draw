package server

import (
	"errors"
	"net/http"
	"strings"

	"github.com/renatobardi/oute-draw/internal/store"
)

type teamStyleView struct {
	Style   store.TeamStyle `json:"style"`
	Presets store.AIPresets `json:"presets"`
	// Default is "Padrão do Draw", so the screen can offer going back to it.
	Default store.TeamStyle `json:"default"`
}

func (s *Server) teamStyleView(r *http.Request) (teamStyleView, error) {
	style, err := s.store.TeamStyle(r.Context())
	if err != nil {
		return teamStyleView{}, err
	}
	presets, err := s.store.AIPresets(r.Context())
	if err != nil {
		return teamStyleView{}, err
	}
	return teamStyleView{Style: style, Presets: presets, Default: store.DefaultTeamStyle()}, nil
}

// handleGetTeamStyle: every member reads the team style and the presets; only an admin writes (see Handler).
func (s *Server) handleGetTeamStyle(w http.ResponseWriter, r *http.Request, _ store.User) {
	v, err := s.teamStyleView(r)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

func (s *Server) handlePutTeamStyle(w http.ResponseWriter, r *http.Request, u store.User) {
	var style store.TeamStyle
	if !readJSON(w, r, &style) {
		return
	}
	if err := style.Validate(); err != nil {
		writeError(w, http.StatusBadRequest, strings.TrimPrefix(err.Error(), "invalid: "))
		return
	}
	if err := s.store.SetTeamStyle(r.Context(), style, u.ID); err != nil {
		s.styleFailure(w, r, err)
		return
	}
	s.handleGetTeamStyle(w, r, u)
}

func (s *Server) handlePutAIPresets(w http.ResponseWriter, r *http.Request, u store.User) {
	var presets store.AIPresets
	if !readJSON(w, r, &presets) {
		return
	}
	if err := presets.Validate(); err != nil {
		if errors.Is(err, store.ErrInvalid) {
			writeError(w, http.StatusBadRequest, strings.TrimPrefix(err.Error(), "invalid: "))
			return
		}
		s.fail(w, r, err)
		return
	}
	if err := s.store.SetAIPresets(r.Context(), presets, u.ID); err != nil {
		s.fail(w, r, err)
		return
	}
	s.handleGetTeamStyle(w, r, u)
}
