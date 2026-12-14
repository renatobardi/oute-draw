package server

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"unicode"

	"github.com/renatobardi/oute-draw/internal/dsl"
	"github.com/renatobardi/oute-draw/internal/store"
	"github.com/renatobardi/oute-draw/internal/svgclean"
)

const (
	// maxIconBody leaves room for the JSON escaping of a full-size SVG.
	maxIconBody = 4 * svgclean.MaxSize
	maxIconName = 60
	maxIconSlug = 40
)

func (s *Server) handleListIcons(w http.ResponseWriter, r *http.Request, _ store.User) {
	icons, err := s.store.TeamIcons(r.Context())
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, icons)
}

// handleAddIcon is the only door into the team's library, and only the cleaned
// version of the file goes through it.
func (s *Server) handleAddIcon(w http.ResponseWriter, r *http.Request, u store.User) {
	var body struct {
		Name string `json:"name"`
		SVG  string `json:"svg"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxIconBody)
	if !readJSON(w, r, &body) {
		return
	}
	if len(body.SVG) > svgclean.MaxSize {
		writeError(w, http.StatusRequestEntityTooLarge, "the SVG is too large")
		return
	}
	name := strings.TrimSpace(body.Name)
	if r := []rune(name); len(r) > maxIconName {
		name = strings.TrimSpace(string(r[:maxIconName]))
	}
	slug := iconSlug(name)
	if slug == "" {
		writeError(w, http.StatusBadRequest, "the icon needs a name with letters or numbers")
		return
	}
	clean, err := svgclean.Clean([]byte(body.SVG))
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	icon, err := s.store.AddTeamIcon(r.Context(), slug, name, string(clean), u.ID)
	switch {
	case errors.Is(err, store.ErrConflict):
		writeError(w, http.StatusConflict, "there is already an icon with this name")
	case errors.Is(err, store.ErrTooMany):
		writeError(w, http.StatusUnprocessableEntity, "the team library is full")
	case err != nil:
		s.fail(w, r, err)
	default:
		writeJSON(w, http.StatusCreated, icon)
	}
}

func (s *Server) handleDeleteIcon(w http.ResponseWriter, r *http.Request, _ store.User) {
	if err := s.store.DeleteTeamIcon(r.Context(), r.PathValue("id")); err != nil {
		s.fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

var unaccented = strings.NewReplacer("á", "a", "à", "a", "â", "a", "ã", "a", "ä", "a", "é", "e", "ê", "e", "è", "e", "ë", "e",
	"í", "i", "î", "i", "ï", "i", "ó", "o", "ô", "o", "õ", "o", "ö", "o", "ú", "u", "û", "u", "ü", "u", "ç", "c", "ñ", "n")

// iconSlug is how the diagram code names the icon: lower-case letters, digits and hyphens.
func iconSlug(name string) string {
	words := strings.FieldsFunc(unaccented.Replace(strings.ToLower(name)), func(r rune) bool {
		return r > unicode.MaxASCII || !unicode.IsLetter(r) && !unicode.IsDigit(r)
	})
	slug := strings.Join(words, "-")
	if len(slug) > maxIconSlug {
		slug = strings.TrimRight(slug[:maxIconSlug], "-")
	}
	return slug
}

// teamIcons is the library in the shape the diagram language takes.
func (s *Server) teamIcons(ctx context.Context) ([]dsl.TeamIcon, error) {
	icons, err := s.store.TeamIcons(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]dsl.TeamIcon, len(icons))
	for i, icon := range icons {
		out[i] = dsl.TeamIcon{Slug: icon.Slug, Name: icon.Name, SVG: icon.SVG}
	}
	return out, nil
}
