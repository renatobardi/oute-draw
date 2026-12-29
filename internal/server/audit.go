package server

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/renatobardi/oute-draw/internal/store"
)

// The trail of a workspace (docs/auditoria.md): who did what, to what, from where. It is
// written in one place, from the table below, after the handler answered with success; the
// handlers only add what the address does not say (auditNote). What agents do by token has
// its own trail, api_calls, and is not repeated here.

// auditRule is what one route writes: the action, and the target, whose id is the value of
// a parameter of the address (none: the handler says it, or there is no target).
type auditRule struct {
	action, kind, param string
	// purge is the action when the address carries ?permanent=1.
	purge string
	// gone: the person no longer exists when the line is written.
	gone bool
}

var auditRules = map[string]auditRule{
	"DELETE /api/scenes/{id}":                      {action: "scene.trashed", purge: "scene.purged", kind: "scene", param: "id"},
	"POST /api/scenes/{id}/restore":                {action: "scene.restored", kind: "scene", param: "id"},
	"POST /api/scenes/{id}/versions/{vid}/restore": {action: "version.restored", kind: "scene", param: "id"},
	"DELETE /api/scenes/{id}/versions/{vid}":       {action: "version.deleted", kind: "scene", param: "id"},
	"DELETE /api/scenes/{id}/comments/{cid}":       {action: "comment.deleted", kind: "scene", param: "id"},
	"DELETE /api/collections/{id}":                 {action: "collection.deleted", kind: "collection", param: "id"},
	"DELETE /api/icons/{id}":                       {action: "icon.deleted", kind: "icon", param: "id"},
	"DELETE /api/team-styles/{id}":                 {action: "style.deleted", kind: "style", param: "id"},
	"DELETE /api/team-templates/{id}":              {action: "template.deleted", kind: "template", param: "id"},
	"POST /api/scenes/{id}/shares":                 {action: "link.created", kind: "scene", param: "id"},
	"DELETE /api/scenes/{id}/shares/{sid}":         {action: "link.revoked", kind: "scene", param: "id"},
	"POST /api/scenes/{id}/embeds":                 {action: "embed.created", kind: "scene", param: "id"},
	"DELETE /api/scenes/{id}/embeds/{eid}":         {action: "embed.revoked", kind: "scene", param: "id"},
	"POST /api/invites":                            {action: "invite.created", kind: "invite"},
	"DELETE /api/invites/{id}":                     {action: "invite.cancelled", kind: "invite", param: "id"},
	"POST /api/invites/accept":                     {action: "invite.accepted"},
	"PATCH /api/users/{id}":                        {action: "member.role_changed", kind: "user", param: "id"},
	"DELETE /api/users/{id}":                       {action: "member.removed", kind: "user", param: "id"},
	"POST /api/leave":                              {action: "member.left"},
	"POST /api/tokens":                             {action: "token.created", kind: "token"},
	"DELETE /api/tokens/{id}":                      {action: "token.revoked", kind: "token", param: "id"},
	"POST /api/oauth/consent":                      {action: "oauth.authorized", kind: "client"},
	"PUT /api/ai/key":                              {action: "ai_key.saved"},
	"DELETE /api/ai/key":                           {action: "ai_key.deleted"},
	"PUT /api/ai/enabled":                          {action: "ai.switched"},
	"POST /api/workspaces":                         {action: "workspace.created"},
	"PATCH /api/workspace":                         {action: "workspace.renamed"},
	"DELETE /api/workspace":                        {action: "workspace.deletion_asked"},
	"GET /api/workspace/export":                    {action: "workspace.exported"},
	"POST /api/workspaces/{slug}/keep":             {action: "workspace.kept"},
	"DELETE /api/account":                          {action: "account.deleted", gone: true},
}

// notAudited are the other routes that write, each with the reason it leaves no line. A
// test walks every route the server registers: a new one that writes, or that exports,
// goes into one list or the other.
var notAudited = map[string]string{
	"POST /api/notifications/read":          "só da pessoa: os avisos dela",
	"PUT /api/notification-prefs":           "só da pessoa: as preferências dela",
	"POST /api/invites/preview":             "só lê: é POST para o token não ir no endereço",
	"GET /api/account/export":               "só da pessoa: os dados dela, e os workspaces não saem por aqui",
	"POST /api/legal/accept":                "só da pessoa: o aceite dela tem a própria tabela, legal_acceptances",
	"PUT /api/library":                      "só da pessoa: a biblioteca dela",
	"PUT /api/profile":                      "só da pessoa: o perfil dela",
	"PUT /api/profile/avatar":               "só da pessoa: o avatar dela",
	"POST /api/profile/avatar":              "só da pessoa: o avatar dela",
	"PUT /api/ai/choice":                    "só da pessoa: qual das chaves dela usar",
	"PUT /api/team-style":                   "aparência: não dá nem tira acesso, nem apaga",
	"POST /api/team-styles":                 "aparência: não dá nem tira acesso, nem apaga",
	"PUT /api/team-styles/{id}":             "aparência: não dá nem tira acesso, nem apaga",
	"PUT /api/team-styles/{id}/default":     "aparência: qual estilo os desenhos novos seguem; não dá nem tira acesso, nem apaga",
	"PUT /api/ai/presets":                   "texto de apoio da IA: não dá nem tira acesso, nem apaga",
	"POST /api/team-templates":              "criação: o modelo fica no workspace, com quem o criou",
	"POST /api/team-templates/{id}/use":     "criação: um desenho novo, cópia do modelo; o modelo não muda",
	"POST /api/icons":                       "criação: o ícone fica no workspace, com quem o enviou",
	"POST /api/collections":                 "criação",
	"PATCH /api/collections/{id}":           "nome de coleção",
	"POST /api/scenes":                      "criação: o desenho guarda quem o criou",
	"PATCH /api/scenes/{id}":                "título, coleção e ordem dos slides",
	"POST /api/scenes/{id}/duplicate":       "criação: o desenho guarda quem o criou",
	"POST /api/scenes/{id}/versions":        "criação: a versão guarda quem a salvou",
	"POST /api/ai/text-to-diagram":          "cada chamada paga pelo crédito já está em workspace_ai_entries",
	"POST /api/ai/image-to-diagram":         "cada chamada paga pelo crédito já está em workspace_ai_entries",
	"POST /api/ai/edit-diagram":             "cada chamada paga pelo crédito já está em workspace_ai_entries",
	"POST /api/scenes/{id}/chat":            "cada chamada paga pelo crédito já está em workspace_ai_entries; o texto da conversa não é guardado",
	"POST /api/scenes/{id}/review":          "cada chamada paga pelo crédito já está em workspace_ai_entries",
	"PUT /api/scenes/{id}/content":          "edição do desenho: as versões contam a história dele",
	"PUT /api/scenes/{id}/files/{fileId}":   "edição do desenho",
	"POST /api/scenes/{id}/document":        "edição do desenho",
	"PUT /api/scenes/{id}/document":         "edição do desenho",
	"POST /api/scenes/{id}/comments":        "conversa: o comentário guarda o autor",
	"PATCH /api/scenes/{id}/comments/{cid}": "conversa: o comentário guarda o autor",

	"POST /api/admin/workspaces/{id}/suspend":    "grava em platform_events e em audit_events, na transação da mudança (store.PlatformAct)",
	"POST /api/admin/workspaces/{id}/reactivate": "grava em platform_events e em audit_events, na transação da mudança (store.PlatformAct)",
	"POST /api/admin/workspaces/{id}/delete":     "grava em platform_events e em audit_events, na transação da mudança (store.PlatformAct)",
}

// auditNote is what a handler adds to the line its route writes.
type auditNote struct {
	target string
	detail map[string]any
	// spaces are the workspaces the action was in, when the address names none.
	spaces []string
	// nothing: the request was fine and there was nothing to do.
	nothing bool
	// begun: data already left, so the line is written even if the answer is cut halfway.
	begun bool
}

type auditNoteKey struct{}

// noteOf is the note of the request; one that nobody reads where the route is not audited.
func noteOf(r *http.Request) *auditNote {
	if n, ok := r.Context().Value(auditNoteKey{}).(*auditNote); ok {
		return n
	}
	return &auditNote{}
}

type userHandler = func(http.ResponseWriter, *http.Request, store.User)

// audited wraps the handler of a route that has a rule. pattern is the one without the
// workspace in the address. The line is written once the handler answered with success; if
// it cannot be, the log says so, and what was done stays done.
func (s *Server) audited(pattern string, h userHandler) userHandler {
	rule, ok := auditRules[pattern]
	if !ok {
		return h
	}
	return func(w http.ResponseWriter, r *http.Request, u store.User) {
		note := &auditNote{}
		if rule.param != "" {
			note.target = r.PathValue(rule.param)
		}
		rec := &statusRecorder{ResponseWriter: w, status: http.StatusOK}
		r = r.WithContext(context.WithValue(r.Context(), auditNoteKey{}, note))
		finished := false
		defer func() {
			if finished || note.begun {
				s.writeAudit(r, rule, note, rec.status, u)
			}
		}()
		h(rec, r, u)
		finished = true
	}
}

// writeAudit writes the line of a request that was answered, if there is something to tell.
func (s *Server) writeAudit(r *http.Request, rule auditRule, note *auditNote, status int, u store.User) {
	if status >= 400 || note.nothing {
		return
	}
	e := store.AuditEntry{ActorID: &u.ID, Action: rule.action, TargetKind: rule.kind, TargetID: note.target, Detail: note.detail, IP: s.sourceIP(r)}
	if rule.purge != "" && r.URL.Query().Get("permanent") == "1" {
		e.Action = rule.purge
	}
	if rule.gone {
		e.ActorID = nil
	}
	spaces := note.spaces
	if spaces == nil {
		spaces = []string{store.WorkspaceOf(r.Context())}
	}
	// It outlives a client that hung up.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 5*time.Second)
	defer cancel()
	for _, ws := range spaces {
		if err := s.store.RecordAudit(store.WithWorkspace(ctx, ws), e); err != nil {
			s.log.Error("audit", "action", e.Action, "workspace", ws, "user", u.ID, "target", e.TargetID, "err", err)
		}
	}
}

// auditedScene is audited for the routes that members and links share. What a guest does
// has no account behind it, and leaves no line.
func (s *Server) auditedScene(pattern string, h func(http.ResponseWriter, *http.Request, string, actor)) func(http.ResponseWriter, *http.Request, string, actor) {
	if _, ok := auditRules[pattern]; !ok {
		return h
	}
	return func(w http.ResponseWriter, r *http.Request, sceneID string, a actor) {
		if a.UserID == nil {
			h(w, r, sceneID, a)
			return
		}
		s.audited(pattern, func(w http.ResponseWriter, r *http.Request, _ store.User) { h(w, r, sceneID, a) })(w, r, store.User{ID: *a.UserID})
	}
}

// auditPage is how many lines one answer carries.
const auditPage = 50

// auditActions is the closed list of what the trail can be narrowed by: what the routes
// write, and what the platform does.
var auditActions = func() map[string]bool {
	list := map[string]bool{string(store.PlatformSuspend): true, string(store.PlatformReactivate): true, string(store.PlatformDelete): true}
	for _, r := range auditRules {
		list[r.action] = true
		if r.purge != "" {
			list[r.purge] = true
		}
	}
	return list
}()

// auditFilter reads ?action=, ?actor= (an id), ?from= and ?to= (RFC 3339, years 2000 to
// 9999); ok is false when one of them is not on the list.
func auditFilter(q url.Values) (f store.AuditFilter, ok bool) {
	f.Action, f.Actor = q.Get("action"), q.Get("actor")
	if f.Action != "" && !auditActions[f.Action] || !f.Listed() {
		return f, false
	}
	for name, into := range map[string]*time.Time{"from": &f.From, "to": &f.To} {
		if v := q.Get(name); v != "" {
			t, err := time.Parse(time.RFC3339, v)
			if err != nil || t.Year() < 2000 {
				return f, false
			}
			*into = t
		}
	}
	return f, true
}

// handleAudit is one page of the trail, newest first; ?before= is the "next" of the page
// before, and the filters narrow it (auditFilter). The first page also says who has lines,
// filtered or not: what the filter by person offers.
func (s *Server) handleAudit(w http.ResponseWriter, r *http.Request, u store.User) {
	f, ok := auditFilter(r.URL.Query())
	if !ok {
		writeError(w, http.StatusBadRequest, "action, actor, from or to is not on the list")
		return
	}
	before := r.URL.Query().Get("before")
	list, next, err := s.store.ListAudit(r.Context(), before, auditPage, f)
	if errors.Is(err, store.ErrBadCursor) {
		writeError(w, http.StatusBadRequest, "before is not a page of this list")
		return
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if list == nil {
		list = []store.AuditEvent{}
	}
	page := map[string]any{"events": list, "next": next}
	if before == "" {
		if page["people"], err = s.store.AuditPeople(r.Context()); err != nil {
			s.fail(w, r, err)
			return
		}
	}
	s.writeList(w, r, u, page)
}

// withoutWorkspace is inWorkspace the other way: the pattern as the tables above write it.
func withoutWorkspace(pattern string) string {
	return strings.Replace(pattern, " /api/w/{workspace}/", " /api/", 1)
}
