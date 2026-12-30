package server

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"image/png"
	"io"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"golang.org/x/crypto/bcrypt"

	"github.com/renatobardi/oute-draw/internal/scene"
	"github.com/renatobardi/oute-draw/internal/store"
)

// minLinkPassword is the shortest password a new link takes.
const minLinkPassword = 8

func jsonMarshal(v any) (json.RawMessage, error) { return json.Marshal(v) }

// ---------------------------------------------------------------- collections

func (s *Server) handleListCollections(w http.ResponseWriter, r *http.Request, u store.User) {
	cols, err := s.store.ListCollections(r.Context())
	if err != nil {
		s.fail(w, r, err)
		return
	}
	s.writeList(w, r, u, cols)
}

func (s *Server) handleCreateCollection(w http.ResponseWriter, r *http.Request, u store.User) {
	var body struct {
		Name string `json:"name"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	c, err := s.store.CreateCollection(r.Context(), cleanTitle(body.Name, "Nova coleção"), u.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, c)
}

func (s *Server) handleRenameCollection(w http.ResponseWriter, r *http.Request, _ store.User) {
	var body struct {
		Name string `json:"name"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	if err := s.store.RenameCollection(r.Context(), r.PathValue("id"), cleanTitle(body.Name, "Sem nome")); err != nil {
		s.fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleDeleteCollection(w http.ResponseWriter, r *http.Request, _ store.User) {
	gone, err := s.store.DeleteCollection(r.Context(), r.PathValue("id"))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	noteOf(r).nothing = !gone
	w.WriteHeader(http.StatusNoContent)
}

// ---------------------------------------------------------------- scenes (workspace)

// searchText is what a list is searched for. Postgres keeps no NUL in text: a search with
// one would be an error of the database, not a list.
func searchText(q string) string {
	return strings.TrimSpace(strings.ReplaceAll(q, "\x00", ""))
}

func (s *Server) handleListScenes(w http.ResponseWriter, r *http.Request, u store.User) {
	q := r.URL.Query()
	f := store.SceneFilter{
		Collection: q.Get("collection"),
		Query:      searchText(q.Get("q")),
		Trash:      q.Get("trash") == "1",
		Owner:      q.Get("owner"),
		Sort:       q.Get("sort"),
	}
	if !f.Listed() {
		writeError(w, http.StatusBadRequest, "sort, owner or collection is not on the list")
		return
	}
	list, err := s.store.ListScenes(r.Context(), f)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	s.writeList(w, r, u, list)
}

func (s *Server) handleCreateScene(w http.ResponseWriter, r *http.Request, u store.User) {
	var body struct {
		Title        string            `json:"title"`
		CollectionID *string           `json:"collectionId"`
		Elements     []json.RawMessage `json:"elements"`
		AppState     json.RawMessage   `json:"appState"`
	}
	if !readJSONMax(w, r, &body, maxSceneBody) || tooMany(w, body.Elements) {
		return
	}
	body.AppState = sent(body.AppState)
	id, err := s.store.CreateScene(r.Context(), store.NewScene{
		Title: cleanTitle(body.Title, "Sem título"), CollectionID: body.CollectionID, OwnerID: u.ID,
		Elements: body.Elements, AppState: body.AppState,
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]string{"id": id})
}

func (s *Server) handlePatchScene(w http.ResponseWriter, r *http.Request, _ store.User) {
	var raw map[string]json.RawMessage
	if !readJSON(w, r, &raw) {
		return
	}
	var p store.SceneMetaPatch
	if v, ok := raw["title"]; ok {
		var t string
		if json.Unmarshal(v, &t) != nil {
			writeError(w, http.StatusBadRequest, "invalid title")
			return
		}
		t = cleanTitle(t, "Sem título")
		p.Title = &t
	}
	if v, ok := raw["collectionId"]; ok {
		p.SetCollection = true
		if json.Unmarshal(v, &p.CollectionID) != nil {
			writeError(w, http.StatusBadRequest, "invalid collectionId")
			return
		}
	}
	if v, ok := raw["styleId"]; ok {
		p.SetStyle = true
		if json.Unmarshal(v, &p.StyleID) != nil {
			writeError(w, http.StatusBadRequest, "invalid styleId")
			return
		}
	}
	if v, ok := raw["slideOrder"]; ok {
		var order []string
		if json.Unmarshal(v, &order) != nil {
			writeError(w, http.StatusBadRequest, "invalid slideOrder")
			return
		}
		p.SlideOrder = v
	}
	id := r.PathValue("id")
	if err := s.store.UpdateSceneMeta(r.Context(), id, p); err != nil {
		s.fail(w, r, err)
		return
	}
	s.hub.Notify(id, "meta", nil)
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleDeleteScene(w http.ResponseWriter, r *http.Request, u store.User) {
	id := r.PathValue("id")
	var err error
	if r.URL.Query().Get("permanent") == "1" {
		// The trash can be undone; this cannot. Only who made the drawing, or who
		// administers the workspace, deletes it for good.
		if !isAdmin(u.Role) {
			owner, err := s.store.SceneOwner(r.Context(), id)
			if err != nil {
				s.fail(w, r, err)
				return
			}
			if owner != u.ID {
				writeError(w, http.StatusForbidden, "only who made the drawing, or an admin, deletes it for good")
				return
			}
		}
		err = s.store.PurgeScene(r.Context(), id)
	} else {
		err = s.store.SetSceneDeleted(r.Context(), id, true)
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleRestoreScene(w http.ResponseWriter, r *http.Request, _ store.User) {
	if err := s.store.SetSceneDeleted(r.Context(), r.PathValue("id"), false); err != nil {
		s.fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleDuplicateScene(w http.ResponseWriter, r *http.Request, u store.User) {
	var body struct {
		Title string `json:"title"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	id, err := s.store.DuplicateScene(r.Context(), r.PathValue("id"), cleanTitle(body.Title, "Cópia"), u.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]string{"id": id})
}

func (s *Server) handleThumbnail(w http.ResponseWriter, r *http.Request, _ store.User) {
	png, err := s.store.Thumbnail(r.Context(), r.PathValue("id"))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	w.Header().Set("Content-Type", "image/png")
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	_, _ = w.Write(png)
}

// ---------------------------------------------------------------- scene content (members and links)

func (s *Server) handleGetScene(w http.ResponseWriter, r *http.Request, sceneID string, a actor) {
	sc, err := s.store.GetScene(r.Context(), sceneID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	// A link never opens a trashed scene; a member may look at it from the trash.
	if sc.DeletedAt != nil && a.Guest {
		writeError(w, http.StatusNotFound, "not found")
		return
	}
	// A guest learns who shared the link, not who owns the drawing: for a guest,
	// ownerName carries that name.
	if a.Guest {
		sc.OwnerName = a.SharedBy
	}
	// The media servers of a call are handed only to who may be in one.
	ice := json.RawMessage("[]")
	if mayCall(a) {
		ice = s.cfg.ICEServers
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"scene": sc,
		"access": map[string]any{
			"canEdit": a.CanEdit && sc.DeletedAt == nil, "canComment": a.CanComment,
			"guest": a.Guest, "name": a.Name, "canCall": mayCall(a),
		},
		"iceServers": ice,
	})
}

func (s *Server) handlePutContent(w http.ResponseWriter, r *http.Request, sceneID string, a actor) {
	var body struct {
		Elements  []json.RawMessage `json:"elements"`
		AppState  json.RawMessage   `json:"appState"`
		Thumbnail string            `json:"thumbnail"`
	}
	limit := int64(maxSceneBody)
	if a.Guest {
		limit = maxLinkSceneBody
	}
	if !readJSONMax(w, r, &body, limit) || tooMany(w, body.Elements) {
		return
	}
	// The mark also goes in the name, for the binary before the column (migration 0030).
	author := a.Name
	if a.Guest {
		author = guestMarked(a.Name)
	}
	save := store.ContentSave{Elements: body.Elements, AppState: sent(body.AppState), AuthorName: author, Guest: a.Guest}
	if body.Thumbnail != "" {
		thumb, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(body.Thumbnail, "data:image/png;base64,"))
		if err != nil || !validThumbnail(thumb) {
			writeError(w, http.StatusBadRequest, "invalid thumbnail")
			return
		}
		save.Thumbnail = thumb
	}
	res, err := s.store.SaveContent(r.Context(), sceneID, save)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if res.Rejected > 0 {
		s.log.Warn("elements left out for their type or version", "scene", sceneID, "count", res.Rejected, "guest", a.Guest)
	}
	writeJSON(w, http.StatusOK, res)
}

// maxThumbnailSide is well above what the editor sends (480 pixels, twice on some screens).
const maxThumbnailSide = 2048

// validThumbnail reports whether the bytes are a PNG of a size a preview may have. The
// header is read, not the pixels: a small file that claims to be huge is refused here, and
// not left for the browser of whoever opens the dashboard.
func validThumbnail(data []byte) bool {
	if len(data) > 2<<20 {
		return false
	}
	cfg, err := png.DecodeConfig(bytes.NewReader(data))
	return err == nil && cfg.Width > 0 && cfg.Height > 0 && cfg.Width <= maxThumbnailSide && cfg.Height <= maxThumbnailSide
}

// sent is the optional JSON value of a request body: an explicit null is the same
// as leaving the key out.
func sent(raw json.RawMessage) json.RawMessage {
	if string(bytes.TrimSpace(raw)) == "null" {
		return nil
	}
	return raw
}

// tooMany refuses a request with more elements than a drawing may hold.
func tooMany(w http.ResponseWriter, elements []json.RawMessage) bool {
	if len(elements) <= scene.MaxElements {
		return false
	}
	writeError(w, http.StatusRequestEntityTooLarge, "too many elements")
	return true
}

// Only images are stored (scene.ImageTypes), and they are served back with the type
// they came with: SVG is the one that could carry script, so it never renders as a
// document.
func (s *Server) handleGetFile(w http.ResponseWriter, r *http.Request, sceneID string, _ actor) {
	mime, data, err := s.store.GetFile(r.Context(), sceneID, r.PathValue("fileId"))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	h := w.Header()
	h.Set("Content-Type", mime)
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox")
	h.Set("Content-Disposition", "attachment")
	h.Set("Cache-Control", "private, max-age=31536000, immutable")
	_, _ = w.Write(data)
}

func (s *Server) handlePutFile(w http.ResponseWriter, r *http.Request, sceneID string, _ actor) {
	fileID := r.PathValue("fileId")
	mime, _, _ := strings.Cut(r.Header.Get("Content-Type"), ";")
	mime = strings.TrimSpace(mime)
	if !scene.ValidFileID(fileID) || !scene.ImageTypes[mime] {
		writeError(w, http.StatusBadRequest, "unsupported file")
		return
	}
	if declaredTooLarge(w, r, maxFileBody, "file too large") {
		return
	}
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxFileBody))
	if err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			writeError(w, http.StatusRequestEntityTooLarge, "file too large")
		} else {
			writeError(w, http.StatusBadRequest, "upload interrupted")
		}
		return
	}
	if len(data) == 0 {
		writeError(w, http.StatusBadRequest, "empty file")
		return
	}
	// The type kept is the one of the bytes: the file is served back with it.
	mime, ok := scene.ImageType(mime, data)
	if !ok {
		writeError(w, http.StatusBadRequest, "this file is not a picture")
		return
	}
	if err := s.store.PutFile(r.Context(), sceneID, fileID, mime, data); err != nil {
		s.fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// ---------------------------------------------------------------- versions

func (s *Server) handleListVersions(w http.ResponseWriter, r *http.Request, _ store.User) {
	list, err := s.store.ListVersions(r.Context(), r.PathValue("id"))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) handleCreateVersion(w http.ResponseWriter, r *http.Request, u store.User) {
	var body struct {
		Label string `json:"label"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	v, err := s.store.CreateVersion(r.Context(), r.PathValue("id"), cleanTitle(body.Label, "Versão salva"), u.Name)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, v)
}

func (s *Server) handleGetVersion(w http.ResponseWriter, r *http.Request, _ store.User) {
	v, err := s.store.GetVersion(r.Context(), r.PathValue("id"), r.PathValue("vid"))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

func (s *Server) handleDeleteVersion(w http.ResponseWriter, r *http.Request, _ store.User) {
	gone, err := s.store.DeleteVersion(r.Context(), r.PathValue("id"), r.PathValue("vid"))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	noteOf(r).nothing, noteOf(r).detail = !gone, map[string]any{"version": r.PathValue("vid")}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleRestoreVersion(w http.ResponseWriter, r *http.Request, u store.User) {
	id := r.PathValue("id")
	res, err := s.store.RestoreVersion(r.Context(), id, r.PathValue("vid"), u.Name)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	noteOf(r).detail = map[string]any{"version": r.PathValue("vid")}
	// Everyone with the scene open pulls the restored state and converges on it.
	s.hub.Notify(id, "reload", nil)
	writeJSON(w, http.StatusOK, res)
}

// ---------------------------------------------------------------- share links

func (s *Server) handleListShares(w http.ResponseWriter, r *http.Request, _ store.User) {
	list, err := s.store.ListShares(r.Context(), r.PathValue("id"))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) handleCreateShare(w http.ResponseWriter, r *http.Request, u store.User) {
	var body struct {
		Mode      string     `json:"mode"`
		Password  string     `json:"password"`
		ExpiresAt *time.Time `json:"expiresAt"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	if body.Mode != "view" && body.Mode != "edit" {
		writeError(w, http.StatusBadRequest, "mode must be view or edit")
		return
	}
	if body.ExpiresAt != nil && body.ExpiresAt.Before(time.Now()) {
		writeError(w, http.StatusBadRequest, "expiry is in the past")
		return
	}
	hash := ""
	if body.Password != "" {
		if len(body.Password) > 72 {
			writeError(w, http.StatusBadRequest, "password too long")
			return
		}
		// Links made before this rule keep the password they have.
		if utf8.RuneCountInString(body.Password) < minLinkPassword {
			writeError(w, http.StatusBadRequest, "password too short")
			return
		}
		b, err := bcrypt.GenerateFromPassword([]byte(body.Password), bcrypt.DefaultCost)
		if err != nil {
			s.fail(w, r, err)
			return
		}
		hash = string(b)
	}
	link, err := s.store.CreateShare(r.Context(), r.PathValue("id"), body.Mode, hash, body.ExpiresAt, u.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	noteOf(r).detail = map[string]any{"link": link.ID, "mode": link.Mode, "password": link.HasPassword}
	writeJSON(w, http.StatusCreated, link)
}

func (s *Server) handleDeleteShare(w http.ResponseWriter, r *http.Request, _ store.User) {
	gone, err := s.store.DeleteShare(r.Context(), r.PathValue("id"), r.PathValue("sid"))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	noteOf(r).nothing, noteOf(r).detail = !gone, map[string]any{"link": r.PathValue("sid")}
	// Whoever is in the drawing through this link is out now, not at their next visit.
	s.hub.Kick(linkKey(r.PathValue("sid"), store.WorkspaceOf(r.Context())))
	w.WriteHeader(http.StatusNoContent)
}

// ---------------------------------------------------------------- comments

func (s *Server) handleListComments(w http.ResponseWriter, r *http.Request, sceneID string, a actor) {
	if !a.CanComment {
		writeJSON(w, http.StatusOK, []store.Comment{})
		return
	}
	list, err := s.store.ListComments(r.Context(), sceneID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) handleCreateComment(w http.ResponseWriter, r *http.Request, sceneID string, a actor) {
	if !a.CanComment {
		writeError(w, http.StatusForbidden, "comments are not available on this link")
		return
	}
	var body struct {
		ThreadID *string `json:"threadId"`
		X        float64 `json:"x"`
		Y        float64 `json:"y"`
		Body     string  `json:"body"`
		// Mentions are ids of members whose @name is in the body.
		Mentions []string `json:"mentions"`
	}
	if !readQuickJSON(w, r, &body, maxCommentBody) {
		return
	}
	text := strings.TrimSpace(body.Body)
	if text == "" || len(text) > 10000 {
		writeError(w, http.StatusBadRequest, "comment must have between 1 and 10000 characters")
		return
	}
	mentions, ok := mentionIDs(body.Mentions)
	if !ok {
		writeError(w, http.StatusBadRequest, "mentions must be at most 20 member ids")
		return
	}
	c, err := s.store.CreateComment(r.Context(), store.NewComment{
		SceneID: sceneID, ThreadID: body.ThreadID, AuthorID: a.UserID, AuthorName: a.Name,
		X: body.X, Y: body.Y, Body: text,
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	c.Mentions = s.recordMentions(r.Context(), sceneID, c, a, mentions, text)
	s.hub.Notify(sceneID, "comments", nil)
	writeJSON(w, http.StatusCreated, c)
}

// owns reports whether the actor may edit or delete the comment itself. Guests are
// anonymous, so nothing proves a guest wrote a given comment: only members own.
func owns(a actor, c store.Comment) bool {
	if a.Admin {
		return true
	}
	return a.UserID != nil && c.AuthorID != nil && *a.UserID == *c.AuthorID
}

func (s *Server) handlePatchComment(w http.ResponseWriter, r *http.Request, sceneID string, a actor) {
	if !a.CanComment {
		writeError(w, http.StatusForbidden, "comments are not available on this link")
		return
	}
	var p struct {
		Body     *string  `json:"body"`
		Resolved *bool    `json:"resolved"`
		X        *float64 `json:"x"`
		Y        *float64 `json:"y"`
		Mentions []string `json:"mentions"`
	}
	if !readQuickJSON(w, r, &p, maxCommentBody) {
		return
	}
	mentions, ok := mentionIDs(p.Mentions)
	if !ok {
		writeError(w, http.StatusBadRequest, "mentions must be at most 20 member ids")
		return
	}
	// Whoever comes by a link joins the conversation; closing one, or moving its pin, is for
	// the members. A guest has no account to tell their own comments by.
	if a.Guest && (p.Resolved != nil || p.X != nil || p.Y != nil) {
		writeError(w, http.StatusForbidden, "only members can resolve or move a comment")
		return
	}
	cid := r.PathValue("cid")
	var cur store.Comment
	if p.Body != nil {
		c, err := s.store.GetComment(r.Context(), sceneID, cid)
		if err != nil {
			s.fail(w, r, err)
			return
		}
		if !owns(a, c) {
			writeError(w, http.StatusForbidden, "only the author can edit a comment")
			return
		}
		cur = c
		t := strings.TrimSpace(*p.Body)
		if t == "" || len(t) > 10000 {
			writeError(w, http.StatusBadRequest, "comment must have between 1 and 10000 characters")
			return
		}
		p.Body = &t
	}
	if err := s.store.UpdateComment(r.Context(), sceneID, cid, store.CommentPatch{Body: p.Body, Resolved: p.Resolved, X: p.X, Y: p.Y}); err != nil {
		s.fail(w, r, err)
		return
	}
	if p.Body != nil {
		// Whoever is already recorded for this comment is not notified again.
		s.recordMentions(r.Context(), sceneID, cur, a, mentions, *p.Body)
	}
	s.hub.Notify(sceneID, "comments", nil)
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleDeleteComment(w http.ResponseWriter, r *http.Request, sceneID string, a actor) {
	cid := r.PathValue("cid")
	c, err := s.store.GetComment(r.Context(), sceneID, cid)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if !owns(a, c) {
		writeError(w, http.StatusForbidden, "only the author can delete a comment")
		return
	}
	if err := s.store.DeleteComment(r.Context(), sceneID, cid); err != nil {
		s.fail(w, r, err)
		return
	}
	noteOf(r).detail = map[string]any{"comment": cid, "own": a.UserID != nil && c.AuthorID != nil && *a.UserID == *c.AuthorID}
	s.hub.Notify(sceneID, "comments", nil)
	w.WriteHeader(http.StatusNoContent)
}
