package server

import (
	"errors"
	"net/http"

	"github.com/renatobardi/oute-draw/internal/store"
)

// The admins of the platform (DRAW_PLATFORM_ADMINS): they list the workspaces, suspend and
// reactivate them, and start their deletion. It is not a role in any workspace, and it opens
// no content: these routes answer with metadata only, and every other route treats an admin
// of the platform as whoever they are there.

const (
	// platformPage is how many workspaces one answer carries.
	platformPage = 50
	// maxPlatformQuery and maxReason bound, in characters, what an admin types.
	maxPlatformQuery = 100
	maxReason        = 300
)

// withPlatformAdmin is the door of /api/admin/. Whoever is not on the list, signed in or
// not, gets the answer of an address that does not exist, before anything is looked up.
func (s *Server) withPlatformAdmin(h userHandler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if email, _ := s.identity(r); !s.cfg.PlatformAdmins[email] {
			noSuchRoute(w, r)
			return
		}
		u, ok := s.currentUser(r)
		if !ok {
			writeError(w, http.StatusInternalServerError, "internal error")
			return
		}
		if !s.mayProceed(w, r, u) {
			return
		}
		h(w, r, u)
	}
}

// noSuchRoute answers for an address of the API that does not exist.
func noSuchRoute(w http.ResponseWriter, _ *http.Request) {
	writeError(w, http.StatusNotFound, "not found")
}

// handlePlatformWorkspaces is one page of all the workspaces, newest first; ?q= searches the
// name, the address and the owner's e-mail, ?before= is the "next" of the page before.
func (s *Server) handlePlatformWorkspaces(w http.ResponseWriter, r *http.Request, _ store.User) {
	q := cleanLine(r.URL.Query().Get("q"), maxPlatformQuery)
	list, next, err := s.store.ListPlatformWorkspaces(r.Context(), q, r.URL.Query().Get("before"), platformPage)
	if errors.Is(err, store.ErrBadCursor) {
		writeError(w, http.StatusBadRequest, "before is not a page of this list")
		return
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	type row struct {
		store.PlatformWorkspace
		// First is the workspace of the deployment itself, which is not deleted from here.
		First bool `json:"first"`
	}
	rows := make([]row, len(list))
	for i, ws := range list {
		rows[i] = row{ws, ws.ID == s.first}
	}
	writeJSON(w, http.StatusOK, map[string]any{"workspaces": rows, "next": next})
}

// platformAct is the handler of one action over the workspace in the address. Deleting asks
// for its slug again, so that it is not done by a slip.
func (s *Server) platformAct(action store.PlatformAction) userHandler {
	return func(w http.ResponseWriter, r *http.Request, u store.User) {
		r.Body = http.MaxBytesReader(w, r.Body, 4<<10)
		var body struct {
			Reason  string `json:"reason"`
			Confirm string `json:"confirm"`
		}
		if !readJSON(w, r, &body) {
			return
		}
		ws, err := s.store.WorkspaceByID(r.Context(), r.PathValue("id"))
		if err != nil {
			s.fail(w, r, err)
			return
		}
		if action == store.PlatformDelete {
			if ws.ID == s.first {
				writeError(w, http.StatusConflict, "the first workspace is not deleted from here")
				return
			}
			if body.Confirm != ws.Slug {
				writeError(w, http.StatusBadRequest, "confirm must be the address of the workspace")
				return
			}
		}
		err = s.store.PlatformAct(r.Context(), action, ws.ID, u.Email, cleanLine(body.Reason, maxReason))
		if errors.Is(err, store.ErrWrongState) {
			writeError(w, http.StatusConflict, "the workspace is no longer in the state this starts from")
			return
		}
		if err != nil {
			s.fail(w, r, err)
			return
		}
		// First what is remembered, then the connections: one that comes back is judged again.
		s.forgetUsers()
		if action != store.PlatformReactivate {
			s.kickWorkspace(ws.ID)
		}
		s.log.Info("platform admin", "action", action, "workspace", ws.ID, "by", u.ID)
		w.WriteHeader(http.StatusNoContent)
	}
}
