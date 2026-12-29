package server

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"unicode"

	"github.com/renatobardi/oute-draw/internal/dsl"
	"github.com/renatobardi/oute-draw/internal/store"
	"github.com/renatobardi/oute-draw/internal/svgicon"
)

const (
	// maxIconBody leaves room for the JSON escaping of a full-size SVG.
	maxIconBody = 6*svgicon.MaxSize + 4<<10
	// Each one may cost a painter for seconds; a person sends a set of icons at once.
	iconsPerMinute = 30
	iconsBurst     = 120
	maxIconName    = 60
	maxIconSlug    = 40
)

// handleListIcons sends the library without the pictures: an editor that opens a drawing needs the
// names, not the up to 200 PNGs (~1 MB), and takes each picture from handleIconPNG when something on
// screen uses it (#127). The tag changes only when an icon comes or goes, so an editor that already
// has the list asks and gets a 304.
func (s *Server) handleListIcons(w http.ResponseWriter, r *http.Request, _ store.User) {
	icons, err := s.store.TeamIconNames(r.Context())
	if err != nil {
		s.fail(w, r, err)
		return
	}
	tag := iconsETag(icons)
	h := w.Header()
	h.Set("ETag", tag)
	// Stored, but asked about every time: a deleted icon must not outlive the next open.
	h.Set("Cache-Control", "private, no-cache")
	if r.Header.Get("If-None-Match") == tag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	h.Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(icons)
}

// handleIconPNG sends one icon's picture. Its tag is the picture's hash, and the cache asks every
// time, like the list: a deleted icon answers 404 on the next look, an unchanged one answers 304.
func (s *Server) handleIconPNG(w http.ResponseWriter, r *http.Request, _ store.User) {
	id := r.PathValue("id")
	icons, err := s.store.TeamIconNames(r.Context())
	if err != nil {
		s.fail(w, r, err)
		return
	}
	i := slices.IndexFunc(icons, func(i store.TeamIcon) bool { return i.ID == id })
	if i < 0 {
		s.fail(w, r, store.ErrNotFound)
		return
	}
	tag := `"` + icons[i].Hash + `"`
	h := w.Header()
	h.Set("ETag", tag)
	h.Set("Cache-Control", "private, no-cache")
	if r.Header.Get("If-None-Match") == tag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	png, err := s.store.TeamIconPNG(r.Context(), id)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	h.Set("Content-Type", "image/png")
	h.Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(png)
}

// iconsETag names a library by which icons it holds: the hash is the picture's, so a picture that
// changes under the same id would change the tag too.
func iconsETag(icons []store.TeamIcon) string {
	sum := sha256.New()
	for _, i := range icons {
		fmt.Fprintf(sum, "%s %s %s\n", i.ID, i.Slug, i.Hash)
	}
	return `"` + hex.EncodeToString(sum.Sum(nil)[:12]) + `"`
}

// handleAddIcon is the only door into the team's library. The SVG stops here: what is
// stored, and what every browser gets, is the PNG painted from it.
func (s *Server) handleAddIcon(w http.ResponseWriter, r *http.Request, u store.User) {
	var body struct {
		Name string `json:"name"`
		SVG  string `json:"svg"`
	}
	if !s.iconLimit.allow(u.ID) {
		w.Header().Set("Retry-After", "10")
		writeError(w, http.StatusTooManyRequests, "too many icons sent in a short time")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxIconBody)
	if !readJSON(w, r, &body) {
		return
	}
	if len(body.SVG) > svgicon.MaxSize {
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
	png, err := s.painter.PNG(r.Context(), []byte(body.SVG))
	switch {
	case errors.Is(err, svgicon.ErrInvalid), errors.Is(err, svgicon.ErrUnsupported), errors.Is(err, svgicon.ErrTooHeavy):
		writeError(w, http.StatusBadRequest, err.Error())
		return
	case errors.Is(err, svgicon.ErrBusy):
		writeError(w, http.StatusServiceUnavailable, err.Error())
		return
	case err != nil:
		s.fail(w, r, err)
		return
	}
	icon, err := s.store.AddTeamIcon(r.Context(), slug, name, png, u.ID)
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

// teamIcons is the team's library as the language wants it, and the id of each icon by the
// file id the diagram gives its picture.
func (s *Server) teamIcons(ctx context.Context) ([]dsl.TeamIcon, map[string]string, error) {
	icons, err := s.store.TeamIconNames(ctx)
	if err != nil {
		return nil, nil, err
	}
	team := make([]dsl.TeamIcon, len(icons))
	ids := make(map[string]string, len(icons))
	for i, icon := range icons {
		team[i] = dsl.TeamIcon{Slug: icon.Slug, Name: icon.Name, Hash: icon.Hash}
		ids["dsl-icon-team-"+icon.Slug+"-"+icon.Hash] = icon.ID
	}
	return team, ids, nil
}

// applyCode runs the diagram language with the team's icons known to it, and puts the
// pictures of the ones the diagram uses into its files. styleID is the team's style the drawing
// picked, nil for the default; it only matters when there are elements.
func (s *Server) applyCode(ctx context.Context, code string, elements []json.RawMessage, styleID *string) (dsl.Result, error) {
	team, ids, err := s.teamIcons(ctx)
	if err != nil {
		return dsl.Result{}, err
	}
	var style json.RawMessage
	if len(elements) > 0 {
		t, err := s.store.SceneStyle(ctx, styleID)
		if err != nil {
			return dsl.Result{}, err
		}
		if style, err = json.Marshal(t); err != nil {
			return dsl.Result{}, err
		}
	}
	res, err := s.dsl.ApplyWith(ctx, code, elements, team, style)
	if err != nil {
		return dsl.Result{}, err
	}
	for i, f := range res.Files {
		id, ours := ids[f.ID]
		if !ours {
			continue
		}
		png, err := s.store.TeamIconPNG(ctx, id)
		if errors.Is(err, store.ErrNotFound) {
			// Deleted while the diagram was being laid out.
			return dsl.Result{}, store.ErrConflict
		}
		if err != nil {
			return dsl.Result{}, err
		}
		res.Files[i].MimeType = "image/png"
		res.Files[i].DataURL = "data:image/png;base64," + base64.StdEncoding.EncodeToString(png)
	}
	return res, nil
}
