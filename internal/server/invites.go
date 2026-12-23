package server

import (
	"errors"
	"net/http"
	"net/mail"
	"strings"
	"time"
	"unicode"

	"github.com/renatobardi/oute-draw/internal/mailer"
	"github.com/renatobardi/oute-draw/internal/store"
)

const (
	// inviteTTL is how long an invitation waits to be accepted.
	inviteTTL = 7 * 24 * time.Hour
	// The pace at which one workspace may invite: each invitation may send an e-mail to an
	// address its people chose, so it is bounded on top of how many may wait.
	invitesPerMinute = 1
	invitesBurst     = 20
)

// invitedEmail is the address as an invitation keeps it: one plain address, lower-case.
// What a person typed with a name around it, or more than one address, is refused rather
// than guessed at.
func invitedEmail(raw string) (string, bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" || len(raw) > 254 || strings.ContainsFunc(raw, func(r rune) bool { return unicode.IsControl(r) || unicode.IsSpace(r) }) {
		return "", false
	}
	a, err := mail.ParseAddress(raw)
	if err != nil || a.Name != "" || a.Address != raw {
		return "", false
	}
	local, domain, ok := strings.Cut(raw, "@")
	if !ok || local == "" || !strings.Contains(domain, ".") || strings.ContainsAny(raw, `"<>(),;:\`) {
		return "", false
	}
	return strings.ToLower(raw), true
}

func (s *Server) handleListInvites(w http.ResponseWriter, r *http.Request, _ store.User) {
	list, err := s.store.ListInvites(r.Context())
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if list == nil {
		list = []store.Invite{}
	}
	writeJSON(w, http.StatusOK, list)
}

// handleCreateInvite invites a person by e-mail. The answer carries the link once: it is
// what the person who invites copies where there is no e-mail, and the only place the
// token is ever shown.
func (s *Server) handleCreateInvite(w http.ResponseWriter, r *http.Request, me store.User) {
	wsID := store.WorkspaceOf(r.Context())
	if !s.inviteLimit.allow(wsID) {
		w.Header().Set("Retry-After", "60")
		writeError(w, http.StatusTooManyRequests, "too many invitations in a short time")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4<<10)
	var body struct {
		Email string `json:"email"`
		Role  string `json:"role"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	email, ok := invitedEmail(body.Email)
	if !ok {
		writeError(w, http.StatusBadRequest, "email must be one e-mail address")
		return
	}
	// Nobody is invited as owner: ownership is handed over between members.
	if body.Role != "viewer" && body.Role != "editor" && body.Role != "admin" {
		writeError(w, http.StatusBadRequest, "role must be viewer, editor or admin")
		return
	}
	inv, token, err := s.store.CreateInvite(r.Context(), email, body.Role, me.ID, inviteTTL)
	switch {
	case errors.Is(err, store.ErrAlreadyMember):
		writeError(w, http.StatusConflict, "this person is already in the workspace")
		return
	case errors.Is(err, store.ErrTooMany):
		writeError(w, http.StatusForbidden, "too many invitations waiting; cancel some first")
		return
	case err != nil:
		s.fail(w, r, err)
		return
	}
	noteOf(r).target, noteOf(r).detail = inv.ID, map[string]any{"role": inv.Role}
	// The token goes after the "#": browsers send that part to no server, so it stays out
	// of access logs and of the Referer of whatever the page loads.
	link := s.cfg.PublicURL + "/convite#" + token
	sent := false
	if s.cfg.SMTP.Enabled() && s.cfg.PublicURL != "" {
		ws, _, _ := s.workspace(r.Context(), wsID, false)
		who := excerpt(me.Name, 60)
		msg := mailer.Message{
			To:      email,
			Subject: who + " convidou você para o workspace “" + ws.Name + "” no Draw",
			Body: who + " convidou você para o workspace “" + ws.Name + "” no Draw.\n\n" +
				"Para entrar, abra o endereço abaixo e faça login com este e-mail (" + email + "):\n\n" + link + "\n\n" +
				"O convite vale por 7 dias e só funciona uma vez. Se você não esperava este convite, ignore este e-mail.\n",
		}
		if err := s.send(r.Context(), msg); err != nil {
			s.log.Warn("invite e-mail failed", "invite", inv.ID, "err", err)
		} else {
			sent = true
		}
	}
	s.log.Info("invite created", "invite", inv.ID, "workspace", wsID, "by", me.ID, "emailed", sent)
	writeJSON(w, http.StatusCreated, map[string]any{"invite": inv, "link": link, "emailed": sent})
}

func (s *Server) handleDeleteInvite(w http.ResponseWriter, r *http.Request, _ store.User) {
	if err := s.store.DeleteInvite(r.Context(), r.PathValue("id")); err != nil {
		s.fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// handleAcceptInvite lets whoever is signed in use an invitation. It works only for the
// account whose e-mail was invited; for any other, as for a token that does not exist, it
// is a plain 404, so a token says nothing to who it was not meant for.
func (s *Server) handleAcceptInvite(w http.ResponseWriter, r *http.Request, u store.User) {
	token, ok := s.triedInvite(w, r, u)
	if !ok {
		return
	}
	ws, role, err := s.store.AcceptInvite(r.Context(), token, u.ID, u.Email)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	s.forgetUsers()
	noteOf(r).spaces, noteOf(r).detail = []string{ws.ID}, map[string]any{"role": role}
	s.log.Info("invite accepted", "workspace", ws.ID, "user", u.ID)
	writeJSON(w, http.StatusOK, store.MemberWorkspace{Workspace: ws, Role: role})
}

// handlePreviewInvite says what an invitation is for before it is accepted: the workspace,
// who invited and the role. It tells no more than accepting would, and to the same person:
// every token that would not be accepted gets the same 404. It counts as an attempt.
func (s *Server) handlePreviewInvite(w http.ResponseWriter, r *http.Request, u store.User) {
	token, ok := s.triedInvite(w, r, u)
	if !ok {
		return
	}
	p, err := s.store.PreviewInvite(r.Context(), token, u.Email)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, p)
}

// triedInvite reads the token of an invitation out of the body, within the attempts of the
// account. When it answers false the request was already answered.
func (s *Server) triedInvite(w http.ResponseWriter, r *http.Request, u store.User) (string, bool) {
	if !s.acceptLimit.allow(u.ID) {
		w.Header().Set("Retry-After", "60")
		writeError(w, http.StatusTooManyRequests, "too many attempts")
		return "", false
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4<<10)
	var body struct {
		Token string `json:"token"`
	}
	if !readJSON(w, r, &body) {
		return "", false
	}
	if len(body.Token) < 16 || len(body.Token) > 128 {
		writeError(w, http.StatusNotFound, "not found")
		return "", false
	}
	return body.Token, true
}

// handleRemoveMember takes a person out of the workspace. An owner is removed by an owner
// only; nobody removes themselves here (that is leaving).
func (s *Server) handleRemoveMember(w http.ResponseWriter, r *http.Request, me store.User) {
	id, ws := r.PathValue("id"), store.WorkspaceOf(r.Context())
	if id == me.ID {
		writeError(w, http.StatusBadRequest, "to go yourself, leave the workspace")
		return
	}
	role, err := s.store.Membership(r.Context(), ws, id)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if role == "owner" && me.Role != "owner" {
		writeError(w, http.StatusForbidden, "only an owner removes an owner")
		return
	}
	s.removeMember(w, r, id, ws)
}

// handleLeave takes the person who asks out of the workspace.
func (s *Server) handleLeave(w http.ResponseWriter, r *http.Request, me store.User) {
	s.removeMember(w, r, me.ID, store.WorkspaceOf(r.Context()))
}

func (s *Server) removeMember(w http.ResponseWriter, r *http.Request, id, ws string) {
	if err := s.store.RemoveMember(r.Context(), id); err != nil {
		if errors.Is(err, store.ErrLastOwner) {
			writeError(w, http.StatusConflict, "a workspace keeps at least one owner: hand it over first")
			return
		}
		s.fail(w, r, err)
		return
	}
	// From this request on they are nobody here, and what they had open ends.
	s.forgetUsers()
	s.hub.Kick(memberKey(id, ws))
	s.log.Info("member removed", "workspace", ws, "user", id)
	w.WriteHeader(http.StatusNoContent)
}

// handleUsage says what the workspace holds and what its plan allows.
func (s *Server) handleUsage(w http.ResponseWriter, r *http.Request, _ store.User) {
	u, err := s.store.WorkspaceUsage(r.Context(), store.WorkspaceOf(r.Context()))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, u)
}
