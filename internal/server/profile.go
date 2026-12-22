package server

import (
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/renatobardi/oute-draw/internal/avatar"
	"github.com/renatobardi/oute-draw/internal/render"
	"github.com/renatobardi/oute-draw/internal/store"
)

// How long each line of a profile may be, in characters.
const (
	maxAlias = 40
	maxTitle = 60
	maxTeam  = 60
	maxBio   = 280
)

// avatarColors are the names of the colours the initials may sit on; the screen owns the
// actual colours. "" is the neutral default.
var avatarColors = map[string]bool{"": true, "azul": true, "sakura": true, "verde": true, "ambar": true, "violeta": true, "grafite": true}

// cleanLine makes one line of text a person typed safe to hand to everyone else: no control
// characters, no invisible formatting characters (the ones that reorder or hide text, such
// as bidi overrides and zero-width joiners), runs of space folded into one, and a length
// limit counted in characters. The alias travels to the other people of a drawing as it is
// (presence, comments, mentions), so this is the one place it is cleaned.
func cleanLine(s string, limit int) string {
	var b strings.Builder
	space := false
	for _, r := range s {
		switch {
		case unicode.IsSpace(r):
			space = true
			continue
		case unicode.IsControl(r), unicode.In(r, unicode.Cf, unicode.Co, unicode.Cs, unicode.Zl, unicode.Zp), r == unicode.ReplacementChar:
			continue
		}
		if space && b.Len() > 0 {
			b.WriteByte(' ')
		}
		space = false
		b.WriteRune(r)
	}
	out := []rune(b.String())
	if len(out) > limit {
		out = out[:limit]
	}
	return strings.TrimSpace(string(out))
}

func (s *Server) writeProfile(w http.ResponseWriter, p store.Profile) {
	// The shown name is cached for a few seconds per person (auth.go): drop it so the next
	// request, and the next drawing opened, already carry the new one.
	s.forgetUsers()
	writeJSON(w, http.StatusOK, p)
}

func (s *Server) handleGetProfile(w http.ResponseWriter, r *http.Request, u store.User) {
	p, err := s.store.Profile(r.Context(), u.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, p)
}

func (s *Server) handlePutProfile(w http.ResponseWriter, r *http.Request, u store.User) {
	var body struct {
		Alias       string `json:"alias"`
		Title       string `json:"title"`
		Team        string `json:"team"`
		Bio         string `json:"bio"`
		Timezone    string `json:"timezone"`
		AvatarColor string `json:"avatarColor"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
	if !readJSON(w, r, &body) {
		return
	}
	in := store.Profile{
		Alias: cleanLine(body.Alias, maxAlias), Title: cleanLine(body.Title, maxTitle),
		Team: cleanLine(body.Team, maxTeam), Bio: cleanLine(body.Bio, maxBio),
		Timezone: strings.TrimSpace(body.Timezone), AvatarColor: body.AvatarColor,
	}
	if !avatarColors[in.AvatarColor] {
		writeError(w, http.StatusBadRequest, "unknown avatar colour")
		return
	}
	if in.Timezone != "" {
		if _, err := time.LoadLocation(in.Timezone); err != nil || len(in.Timezone) > 64 || in.Timezone == "Local" {
			writeError(w, http.StatusBadRequest, "unknown time zone")
			return
		}
	}
	p, err := s.store.SetProfile(r.Context(), u.ID, in)
	switch {
	case errors.Is(err, store.ErrNameTaken):
		writeJSON(w, http.StatusConflict, map[string]string{"error": "this name is already in use by someone else", "code": "name_taken"})
	case err != nil:
		s.fail(w, r, err)
	default:
		s.writeProfile(w, p)
	}
}

// avatarError answers for a picture that could not be had.
func (s *Server) avatarError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, avatar.ErrNotFound):
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "no picture found for this account", "code": "avatar_not_found"})
	case errors.Is(err, avatar.ErrBadUser):
		writeError(w, http.StatusBadRequest, "that is not a GitHub user name")
	case errors.Is(err, avatar.ErrUnreachable):
		writeError(w, http.StatusBadGateway, "the picture could not be fetched")
	case errors.Is(err, render.ErrNotAnImage):
		writeError(w, http.StatusBadRequest, "send a PNG, JPEG or WebP image")
	default:
		s.fail(w, r, err)
	}
}

// handlePutAvatar chooses where the avatar comes from. For Gravatar and GitHub the server
// fetches the picture now and stores its own copy; initials and the generated drawing need
// no picture. A sent picture goes through handleUploadAvatar.
func (s *Server) handlePutAvatar(w http.ResponseWriter, r *http.Request, u store.User) {
	var body struct {
		Kind   string `json:"kind"`
		Github string `json:"github"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4<<10)
	if !readJSON(w, r, &body) {
		return
	}
	var raw []byte
	var err error
	github := ""
	switch body.Kind {
	case "initials", "generated":
	case "gravatar":
		raw, err = s.avatars.Gravatar(r.Context(), u.Email)
	case "github":
		github = strings.TrimPrefix(strings.TrimSpace(body.Github), "@")
		raw, err = s.avatars.Github(r.Context(), github)
	default:
		writeError(w, http.StatusBadRequest, "unknown avatar kind")
		return
	}
	if err != nil {
		s.avatarError(w, r, err)
		return
	}
	var png []byte
	if raw != nil {
		if png, err = render.Avatar(raw); err != nil {
			// What the site sent is not a picture: to the person it is the site that failed.
			s.avatarError(w, r, avatar.ErrUnreachable)
			return
		}
	}
	p, err := s.store.SetAvatar(r.Context(), u.ID, body.Kind, github, png)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	s.writeProfile(w, p)
}

// handleUploadAvatar takes the picture itself as the body. Its type is read from the bytes;
// what is stored is the PNG the server painted from them.
func (s *Server) handleUploadAvatar(w http.ResponseWriter, r *http.Request, u store.User) {
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, avatar.MaxBytes))
	if err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			writeError(w, http.StatusRequestEntityTooLarge, "the image is too large")
		} else {
			writeError(w, http.StatusBadRequest, "the image could not be read")
		}
		return
	}
	png, err := render.Avatar(raw)
	if err != nil {
		s.avatarError(w, r, err)
		return
	}
	p, err := s.store.SetAvatar(r.Context(), u.ID, "upload", "", png)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	s.writeProfile(w, p)
}

// handleUserAvatar serves the stored picture of a person to the signed-in people.
func (s *Server) handleUserAvatar(w http.ResponseWriter, r *http.Request, _ store.User) {
	png, version, err := s.store.AvatarPNG(r.Context(), r.PathValue("id"))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	h := w.Header()
	h.Set("Content-Type", "image/png")
	h.Set("Content-Security-Policy", "default-src 'none'; sandbox")
	// The address carries the version, so a given address never changes its picture.
	if r.URL.Query().Get("v") == strconv.FormatInt(version, 10) {
		h.Set("Cache-Control", "private, max-age=31536000, immutable")
	} else {
		h.Set("Cache-Control", "private, no-cache")
	}
	_, _ = w.Write(png)
}
