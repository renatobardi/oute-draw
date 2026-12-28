package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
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
	// embedWrite is how long a reader has to take the picture, which holds a slot.
	embedWrite = 30 * time.Second
	// embedDraw is how long one picture may take to build.
	embedDraw = 8 * time.Second
	// embedCacheBytes is how much of the pictures already built is kept.
	embedCacheBytes = 48 << 20
	// embedRefusedBytes is how much is kept of which drawings do not fit.
	embedRefusedBytes = 1 << 20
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
	noteOf(r).detail = map[string]any{"embed": embed.ID}
	writeJSON(w, http.StatusCreated, embed)
}

func (s *Server) handleDeleteEmbed(w http.ResponseWriter, r *http.Request, _ store.User) {
	gone, err := s.store.DeleteEmbed(r.Context(), r.PathValue("id"), r.PathValue("eid"))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	noteOf(r).nothing, noteOf(r).detail = !gone, map[string]any{"embed": r.PathValue("eid")}
	w.WriteHeader(http.StatusNoContent)
}

// ---------------------------------------------------------------- the picture, without a login

// handleEmbedImage serves the drawing as an SVG to anybody holding an embed token.
// It hands out the picture only: no elements, no document, no comments. With exactly
// ?animated=1 the dots run along the arrows (render.Moving); anything else is the still picture.
func (s *Server) handleEmbedImage(w http.ResponseWriter, r *http.Request) {
	token := r.PathValue("token")
	p, err := s.store.PictureByEmbed(r.Context(), token)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	// The token names the drawing, and the drawing its workspace: the rest of the request
	// works inside it. A workspace that is suspended or going shows no picture.
	if ws, _, err := s.workspaceNow(r.Context(), p.WorkspaceID, false); err != nil {
		s.fail(w, r, err)
		return
	} else if refusal(ws, doorPublic, r) != 0 {
		writeError(w, http.StatusNotFound, "not found")
		return
	}
	r = r.WithContext(store.WithWorkspace(r.Context(), p.WorkspaceID))
	if !s.embedLimit.allow(token) {
		w.Header().Set("Retry-After", "5")
		writeError(w, http.StatusTooManyRequests, "too many requests")
		return
	}
	h := w.Header()
	// Always revalidate, so revoking the token takes effect on the next view.
	asked := r.URL.Query()["animated"]
	moving := len(asked) == 1 && asked[0] == "1"
	etag := fmt.Sprintf(`"%d-%d-%d"`, p.Version, p.Updated.UnixMicro(), p.Files)
	if moving {
		etag = etag[:len(etag)-1] + `-a"`
	}
	h.Set("ETag", etag)
	h.Set("Cache-Control", "no-cache")
	h.Set("Cross-Origin-Resource-Policy", "cross-origin")
	// Opened directly, the file is a document on this origin: it may run nothing. Set
	// before the 304, which would otherwise put the app's policy on the cached copy.
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox")
	if r.Header.Get("If-None-Match") == etag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	key := p.SceneID + etag
	svg, built := s.embedPics.Get(key)
	if _, refused := s.embedTooBig.Get(key); refused && !built {
		err = render.ErrTooLarge
	} else if !built {
		// The slot is kept until the picture is sent: it bounds what sits in memory.
		var release func()
		if release, err = s.takeEmbedSlot(r.Context()); err == nil {
			defer release()
			// Whoever asks for the same picture while it is built waits for that one.
			var v any
			v, err, _ = s.embedFlight.Do(key, func() (any, error) {
				if out, ok := s.embedPics.Get(key); ok {
					return out, nil
				}
				ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), embedDraw)
				defer cancel()
				s.embedDrawn.Add(1)
				out, err := s.drawPicture(ctx, p, moving)
				if err == nil {
					s.embedPics.Put(key, out)
				} else if errors.Is(err, render.ErrTooLarge) {
					s.embedTooBig.Put(key, key)
				}
				return out, err
			})
			if err == nil {
				svg = v.(string)
			}
		}
	}
	if err != nil {
		if errors.Is(err, context.DeadlineExceeded) {
			err = refuse(http.StatusServiceUnavailable, "busy, try again")
		}
		if errors.Is(err, render.ErrTooLarge) {
			err = refuse(http.StatusRequestEntityTooLarge, "this drawing is too large to embed")
		}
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
	h.Set("Content-Type", "image/svg+xml")
	h.Set("Content-Length", strconv.Itoa(len(svg)))
	rc := http.NewResponseController(w)
	_ = rc.SetWriteDeadline(time.Now().Add(embedWrite))
	_, _ = io.WriteString(w, svg)
	_ = rc.Flush()
	// The connection may serve other requests: they do not inherit the deadline.
	_ = rc.SetWriteDeadline(time.Time{})
}

func (s *Server) takeEmbedSlot(ctx context.Context) (release func(), err error) {
	wait, cancel := context.WithTimeout(ctx, embedWait)
	defer cancel()
	select {
	case s.embedSlot <- struct{}{}:
		return func() { <-s.embedSlot }, nil
	case <-wait.Done():
		return nil, refuse(http.StatusServiceUnavailable, "busy, try again")
	}
}

func (s *Server) drawPicture(ctx context.Context, p store.Picture, moving bool) (string, error) {
	sc, err := s.store.GetScene(ctx, p.SceneID)
	if err != nil {
		return "", err
	}
	size := 0
	for _, el := range sc.Elements {
		size += len(el)
	}
	if size > maxEmbedElements {
		return "", render.ErrTooLarge
	}
	elements := render.Elements(sc.Elements)
	// Only the files of the images that will be shown are read at all.
	files, err := s.exportFiles(ctx, p.SceneID, render.Images(render.Shows(elements, nil)))
	if err != nil {
		return "", err
	}
	types := map[string]string{}
	for id, f := range files {
		types[id] = f.MimeType
	}
	var app struct {
		Background string `json:"viewBackgroundColor"`
	}
	_ = json.Unmarshal(p.AppState, &app)
	if moving {
		return render.Moving(ctx, render.Shows(elements, types), files, app.Background)
	}
	return render.Public(ctx, render.Shows(elements, types), files, app.Background)
}
