package server

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/renatobardi/oute-draw/internal/store"
)

// Os modelos do time (#460): desenhos que o workspace guarda como ponto de partida. O editor cria, quem
// criou ou o admin apaga, todo membro lê. Cada rota é do workspace (u(...) as registra também em
// /api/w/{workspace}/…), e o isolamento é o da política de linha da tabela.

type teamTemplatesView struct {
	Templates []store.TeamTemplate `json:"templates"`
	Max       int                  `json:"max"`
	Stages    []string             `json:"stages"`
}

func (s *Server) handleListTeamTemplates(w http.ResponseWriter, r *http.Request, _ store.User) {
	list, err := s.store.ListTeamTemplates(r.Context())
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if list == nil {
		list = []store.TeamTemplate{}
	}
	writeJSON(w, http.StatusOK, teamTemplatesView{Templates: list, Max: store.MaxTeamTemplates, Stages: store.TemplateStages})
}

func (s *Server) handleGetTeamTemplate(w http.ResponseWriter, r *http.Request, _ store.User) {
	t, err := s.store.GetTeamTemplate(r.Context(), r.PathValue("id"))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, t)
}

// handleCreateTeamTemplate saves a drawing as a template. The body is the content the editor has (so
// that what is on the screen is what is saved), cleaned as a drawing's is; "fromScene" says which
// drawing the images come from. Nothing else of that drawing goes: no comment, version or link.
func (s *Server) handleCreateTeamTemplate(w http.ResponseWriter, r *http.Request, u store.User) {
	var body struct {
		Name      string            `json:"name"`
		Stage     string            `json:"stage"`
		Phrase    string            `json:"phrase"`
		Code      string            `json:"code"`
		Elements  []json.RawMessage `json:"elements"`
		AppState  json.RawMessage   `json:"appState"`
		FromScene string            `json:"fromScene"`
	}
	if !readJSONMax(w, r, &body, maxSceneBody) || tooMany(w, body.Elements) {
		return
	}
	// The same cleaning the profile gives a name (no invisible or reordering characters, one space between
	// words); the length is judged after it, by Validate.
	n := store.NewTemplate{Name: cleanLine(body.Name, 1000), Stage: body.Stage, Phrase: cleanLine(body.Phrase, 1000), Code: body.Code,
		Elements: body.Elements, AppState: sent(body.AppState), FromScene: body.FromScene, CreatedBy: u.ID}
	if err := n.Validate(); err != nil {
		writeError(w, http.StatusBadRequest, trimInvalid(err))
		return
	}
	t, err := s.store.CreateTeamTemplate(r.Context(), n)
	switch {
	case errors.Is(err, store.ErrConflict):
		writeError(w, http.StatusConflict, "there is already a template with this name")
	case errors.Is(err, store.ErrTooMany):
		writeError(w, http.StatusUnprocessableEntity, "the workspace has the most templates it can keep")
	case errors.Is(err, store.ErrTemplateFiles):
		writeError(w, http.StatusRequestEntityTooLarge, err.Error())
	case err != nil:
		s.fail(w, r, err)
	default:
		writeJSON(w, http.StatusCreated, t)
	}
}

// handleDeleteTeamTemplate: who made it, or an admin. A drawing made from it stays as it is.
func (s *Server) handleDeleteTeamTemplate(w http.ResponseWriter, r *http.Request, u store.User) {
	id := r.PathValue("id")
	if !isAdmin(u.Role) {
		by, err := s.store.TemplateCreator(r.Context(), id)
		if err != nil {
			s.fail(w, r, err)
			return
		}
		if by == "" || by != u.ID {
			writeError(w, http.StatusForbidden, "only who made the template, or an admin, deletes it")
			return
		}
	}
	if err := s.store.DeleteTeamTemplate(r.Context(), id); err != nil {
		s.fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// handleUseTeamTemplate makes a new drawing from a template.
func (s *Server) handleUseTeamTemplate(w http.ResponseWriter, r *http.Request, u store.User) {
	var body struct {
		Title        string `json:"title"`
		CollectionID string `json:"collectionId"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	id := r.PathValue("id")
	title := body.Title
	if title == "" {
		t, err := s.store.GetTeamTemplate(r.Context(), id)
		if err != nil {
			s.fail(w, r, err)
			return
		}
		title = t.Name
	}
	newID, err := s.store.UseTeamTemplate(r.Context(), id, cleanTitle(title, "Sem título"), body.CollectionID, u.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]string{"id": newID})
}

// trimInvalid is the reason of a refusal of the store, without its prefix.
func trimInvalid(err error) string { return strings.TrimPrefix(err.Error(), "invalid: ") }
