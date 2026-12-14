package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/renatobardi/oute-draw/internal/render"
	"github.com/renatobardi/oute-draw/internal/store"
)

const (
	// The picture is read by whoever opens a page it is embedded in, so the limit is
	// per token and generous enough for a busy page.
	embedPerMinute = 120
	embedBurst     = 40
	// maxEmbedElements is how much of a drawing is rendered without a login.
	maxEmbedElements = 8 << 20
	// embedSlots is how many pictures are drawn at the same time.
	embedSlots = 2
	embedWait  = 5 * time.Second
)

// ---------------------------------------------------------------- members

func (s *Server) handleListEmbeds(w http.ResponseWriter, r *http.Request, _ store.User) {
	list, err := s.store.ListEmbeds(r.Context(), r.PathValue("id"))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) handleCreateEmbed(w http.ResponseWriter, r *http.Request, u store.User) {
	embed, err := s.store.CreateEmbed(r.Context(), r.PathValue("id"), u.ID)
	if errors.Is(err, store.ErrTooMany) {
		writeError(w, http.StatusConflict, "this drawing has too many embed tokens; revoke one")
		return
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, embed)
}

func (s *Server) handleDeleteEmbed(w http.ResponseWriter, r *http.Request, _ store.User) {
	if err := s.store.DeleteEmbed(r.Context(), r.PathValue("id"), r.PathValue("eid")); err != nil {
		s.fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// ---------------------------------------------------------------- the picture, without a login

// handleEmbedImage serves the drawing as an SVG to anybody holding an embed token.
// It hands out the picture only: no elements, no document, no comments.
func (s *Server) handleEmbedImage(w http.ResponseWriter, r *http.Request) {
	token := r.PathValue("token")
	p, err := s.store.PictureByEmbed(r.Context(), token)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if !s.embedLimit.allow(token) {
		w.Header().Set("Retry-After", "5")
		writeError(w, http.StatusTooManyRequests, "too many requests")
		return
	}
	h := w.Header()
	// Always revalidate, so revoking the token takes effect on the next view.
	etag := fmt.Sprintf(`"%d-%d"`, p.Version, p.Updated.UnixMicro())
	h.Set("ETag", etag)
	h.Set("Cache-Control", "no-cache")
	h.Set("Cross-Origin-Resource-Policy", "cross-origin")
	if r.Header.Get("If-None-Match") == etag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	svg, err := s.drawPicture(r.Context(), p)
	if err != nil {
		var no *agentError
		if errors.As(err, &no) {
			if no.status == http.StatusServiceUnavailable {
				h.Set("Retry-After", "5")
			}
			h.Del("ETag")
			writeError(w, no.status, no.msg)
			return
		}
		s.fail(w, r, err)
		return
	}
	// Opened directly, the file is a document on this origin: it may run nothing.
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox")
	h.Set("Content-Type", "image/svg+xml")
	_, _ = w.Write(svg)
}

func (s *Server) drawPicture(ctx context.Context, p store.Picture) ([]byte, error) {
	wait, cancel := context.WithTimeout(ctx, embedWait)
	defer cancel()
	select {
	case s.embedSlot <- struct{}{}:
		defer func() { <-s.embedSlot }()
	case <-wait.Done():
		return nil, refuse(http.StatusServiceUnavailable, "busy, try again")
	}
	sc, err := s.store.GetScene(ctx, p.SceneID)
	if err != nil {
		return nil, err
	}
	size := 0
	for _, el := range sc.Elements {
		size += len(el)
	}
	if size > maxEmbedElements {
		return nil, refuse(http.StatusRequestEntityTooLarge, "this drawing is too large to embed")
	}
	elements := render.Elements(sc.Elements)
	files, err := s.exportFiles(ctx, p.SceneID, elements)
	if err != nil {
		return nil, err
	}
	var app struct {
		Background string `json:"viewBackgroundColor"`
	}
	_ = json.Unmarshal(p.AppState, &app)
	return render.SVG(elements, files, app.Background), nil
}
