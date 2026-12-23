package server

import (
	"errors"
	"net/http"
	"time"

	"github.com/renatobardi/oute-draw/internal/store"
)

// WorkspaceGrace is how long a workspace whose deletion was asked can still be kept.
const WorkspaceGrace = 7 * 24 * time.Hour

// handleDeleteWorkspace starts the deletion of the workspace. Its owner asks, naming the
// workspace again so that it is not done by a slip. From this moment the workspace is, for
// everyone, not there; for WorkspaceGrace its owner can keep it (handleKeepWorkspace).
func (s *Server) handleDeleteWorkspace(w http.ResponseWriter, r *http.Request, u store.User) {
	r.Body = http.MaxBytesReader(w, r.Body, 1<<10)
	var body struct {
		Confirm string `json:"confirm"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	id := store.WorkspaceOf(r.Context())
	ws, found, err := s.workspace(r.Context(), id, false)
	if err != nil || !found {
		s.fail(w, r, errors.Join(err, store.ErrNotFound))
		return
	}
	if body.Confirm != ws.Slug {
		writeError(w, http.StatusBadRequest, "confirm must be the address of the workspace")
		return
	}
	if err := s.store.MarkWorkspaceDeleting(r.Context(), id); err != nil {
		s.fail(w, r, err)
		return
	}
	s.forgetUsers()
	s.kickWorkspace(id)
	s.log.Info("workspace deletion asked", "workspace", id, "by", u.ID)
	writeJSON(w, http.StatusAccepted, map[string]any{"deletingAt": time.Now().UTC(), "keepUntil": time.Now().Add(WorkspaceGrace).UTC()})
}

// handleKeepWorkspace cancels a deletion. The workspace is out of every other route while
// it goes, so this one finds it by its address and checks by itself that who asks owns it.
func (s *Server) handleKeepWorkspace(w http.ResponseWriter, r *http.Request, u store.User) {
	slug := r.PathValue("slug")
	if !store.ValidSlug(slug) {
		writeError(w, http.StatusNotFound, "not found")
		return
	}
	ws, err := s.store.KeepWorkspace(r.Context(), slug, u.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	s.forgetUsers()
	noteOf(r).spaces = []string{ws.ID}
	s.log.Info("workspace kept", "workspace", ws.ID, "by", u.ID)
	writeJSON(w, http.StatusOK, store.MemberWorkspace{Workspace: ws, Role: "owner"})
}

// handleDeleteAccount removes the person who asks, naming their own address so that it is
// not done by a slip. It cannot be undone.
func (s *Server) handleDeleteAccount(w http.ResponseWriter, r *http.Request, u store.User) {
	r.Body = http.MaxBytesReader(w, r.Body, 1<<10)
	var body struct {
		Confirm string `json:"confirm"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	if body.Confirm != u.Email {
		writeError(w, http.StatusBadRequest, "confirm must be your e-mail address")
		return
	}
	spaces, err := s.store.DeleteAccount(r.Context(), u.ID)
	var owns *store.ErrOwnsWorkspace
	if errors.As(err, &owns) {
		writeJSON(w, http.StatusConflict, map[string]string{
			"error":     "you are the only owner of a workspace that has other people: hand it over, or delete it, first",
			"workspace": owns.Slug, "name": owns.Name,
		})
		return
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	s.forgetUsers()
	for _, ws := range spaces {
		s.hub.Kick(memberKey(u.ID, ws))
	}
	noteOf(r).spaces = append([]string{}, spaces...)
	// The id, not the address: the trail must not keep what was just deleted.
	s.log.Info("account deleted", "user", u.ID)
	w.WriteHeader(http.StatusNoContent)
}
