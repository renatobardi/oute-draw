package server

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/renatobardi/oute-draw/internal/dsl"
	"github.com/renatobardi/oute-draw/internal/raster"
	"github.com/renatobardi/oute-draw/internal/render"
	"github.com/renatobardi/oute-draw/internal/scene"
	"github.com/renatobardi/oute-draw/internal/shapes"
	"github.com/renatobardi/oute-draw/internal/store"
)

// What an agent can do, the same for REST (agent_rest.go) and MCP (agent_mcp.go).
// The caller has already checked the scope.

const (
	// maxCodeInput is the largest drawing whose code the server reads or replaces:
	// all of its elements go through the interpreter.
	maxCodeInput = 8 << 20
	// maxExportFiles is how much image data one export may embed.
	maxExportFiles = 20 << 20
	maxEdits       = 100
	maxComment     = 10000
	// saveAttempts is how often a change is redone because somebody edited meanwhile.
	saveAttempts = 3
)

// agentError is a refusal the caller should read.
type agentError struct {
	status   int
	msg      string
	problems []dsl.Problem
}

func (e *agentError) Error() string {
	var b strings.Builder
	b.WriteString(e.msg)
	for _, p := range e.problems {
		fmt.Fprintf(&b, "\n%d:%d: %s", p.Line, p.Column, p.Message)
	}
	return b.String()
}

func refuse(status int, format string, a ...any) error {
	return &agentError{status: status, msg: fmt.Sprintf(format, a...)}
}

// agentErr turns any error into what the caller may know; the rest is only logged.
func (s *Server) agentErr(err error) *agentError {
	var known *agentError
	var invalid *dsl.InvalidError
	var shape *shapes.Error
	switch {
	case errors.As(err, &known):
		return known
	case errors.As(err, &shape):
		return &agentError{status: http.StatusUnprocessableEntity, msg: shape.Error()}
	case errors.As(err, &invalid):
		return &agentError{http.StatusUnprocessableEntity, "invalid diagram code", invalid.Problems}
	case errors.Is(err, store.ErrNotFound):
		return &agentError{status: http.StatusNotFound, msg: "not found"}
	case store.QuotaOf(err) != "":
		return &agentError{status: http.StatusPaymentRequired, msg: "the workspace reached a limit of its plan: " + store.QuotaOf(err)}
	case errors.Is(err, store.ErrInvalidContent):
		return &agentError{status: http.StatusBadRequest, msg: err.Error()}
	case errors.Is(err, store.ErrConflict):
		return &agentError{status: http.StatusConflict, msg: "the drawing changed meanwhile: read it again"}
	case errors.Is(err, raster.ErrBusy):
		return &agentError{status: http.StatusServiceUnavailable, msg: "busy painting other pictures: try again in a few seconds"}
	case errors.Is(err, raster.ErrTooHeavy):
		return &agentError{status: http.StatusUnprocessableEntity, msg: "the drawing took too much to paint as a picture: ask for a smaller width, or for format=svg"}
	case errors.Is(err, raster.ErrEmpty):
		return &agentError{status: http.StatusUnprocessableEntity, msg: "the drawing is empty: there is no picture of it"}
	case errors.Is(err, dsl.ErrBusy):
		return &agentError{status: http.StatusServiceUnavailable, msg: "busy laying out other diagrams: try again in a few seconds"}
	case errors.Is(err, dsl.ErrTooHeavy):
		return &agentError{status: http.StatusUnprocessableEntity, msg: "the diagram took too much memory to lay out: make it smaller"}
	case errors.Is(err, dsl.ErrTimeout):
		return &agentError{status: http.StatusUnprocessableEntity, msg: "the diagram took too long to lay out: make it smaller"}
	}
	if status, msg, ok := reviewFailure(err); ok {
		return &agentError{status: status, msg: msg}
	}
	s.log.Error("agent call failed", "err", err)
	return &agentError{status: http.StatusInternalServerError, msg: "internal error"}
}

type sceneSummary struct {
	ID           string     `json:"id"`
	Title        string     `json:"title"`
	CollectionID *string    `json:"collectionId" jsonschema:"null quando o desenho está fora de coleções"`
	OwnerName    string     `json:"ownerName"`
	Version      int64      `json:"version"`
	CreatedAt    time.Time  `json:"createdAt"`
	UpdatedAt    time.Time  `json:"updatedAt"`
	TrashedAt    *time.Time `json:"trashedAt,omitempty" jsonschema:"quando o desenho foi para a lixeira; só aparece em desenho que está nela"`
	Path         string     `json:"path" jsonschema:"onde uma pessoa abre o desenho, neste servidor"`
	URL          string     `json:"url,omitempty" jsonschema:"o endereço completo do desenho, para entregar a uma pessoa do workspace; ausente quando o servidor não sabe o próprio endereço"`
}

type sceneDetail struct {
	sceneSummary
	// Code is left out for a token that may not read.
	Code     *string       `json:"code,omitempty" jsonschema:"código do diagrama; vazio quando o desenho não tem diagrama feito por código; ausente quando o token não tem o escopo read"`
	Warnings []dsl.Problem `json:"warnings,omitempty"`
	// Ids is what an operation of edit_scene may cite; only in the answer of a read and of an edit.
	Ids *sceneIds `json:"ids,omitempty" jsonschema:"o que edit_scene pode citar: nós, grupos e ligações; ausente quando o desenho não tem código"`
}

// summary is a drawing as an agent is told of it. The address is the one of the token's
// workspace: a member opens it without the app having to find where the drawing is.
func (c *agentCall) summary(m store.SceneMeta) sceneSummary {
	out := sceneSummary{ID: m.ID, Title: m.Title, CollectionID: m.CollectionID, OwnerName: m.OwnerName, Version: m.Version,
		CreatedAt: m.CreatedAt, UpdatedAt: m.UpdatedAt, TrashedAt: m.DeletedAt, Path: "/w/" + c.space.Slug + "/scene/" + m.ID}
	if c.base != "" {
		out.URL = c.base + out.Path
	}
	return out
}

// detail is the answer to a change. The code goes back only to who may read it.
func (c *agentCall) detail(sc store.Scene, res dsl.Result) sceneDetail {
	d := sceneDetail{sceneSummary: c.summary(sc.SceneMeta), Warnings: res.Warnings}
	if c.can(scopeRead) {
		d.Code = &res.Code
	}
	return d
}

// agentList lists the drawings, or with trash the ones in the trash and only those.
func (s *Server) agentList(ctx context.Context, c *agentCall, query, collection string, trash bool) ([]sceneSummary, error) {
	list, err := s.store.ListScenes(ctx, store.SceneFilter{Query: strings.TrimSpace(query), Collection: collection, Trash: trash})
	if err != nil {
		return nil, err
	}
	out := make([]sceneSummary, len(list))
	for i, m := range list {
		out[i] = c.summary(m)
	}
	return out, nil
}

// liveScene is a scene outside the trash; agents do not see the others.
func (s *Server) liveScene(ctx context.Context, id string) (store.Scene, error) {
	sc, err := s.store.GetScene(ctx, id)
	if err == nil && sc.DeletedAt != nil {
		err = store.ErrNotFound
	}
	return sc, err
}

func (s *Server) sceneCode(ctx context.Context, sc store.Scene) (string, error) {
	size, marked := 0, false
	for _, el := range sc.Elements {
		size += len(el)
		marked = marked || bytes.Contains(el, []byte(`"dsl"`))
	}
	if !marked {
		return "", nil
	}
	if size > maxCodeInput {
		return "", refuse(http.StatusRequestEntityTooLarge, "this drawing is too large to be read as code")
	}
	team, _, err := s.teamIcons(ctx)
	if err != nil {
		return "", err
	}
	return s.dsl.CodeWith(ctx, sc.Elements, team)
}

func (s *Server) agentGet(ctx context.Context, c *agentCall, id string) (sceneDetail, error) {
	sc, err := s.liveScene(ctx, id)
	if err != nil {
		return sceneDetail{}, err
	}
	code, err := s.sceneCode(ctx, sc)
	if err != nil {
		return sceneDetail{}, err
	}
	ids, err := s.idsOf(ctx, code)
	return sceneDetail{sceneSummary: c.summary(sc.SceneMeta), Code: &code, Ids: ids}, err
}

// me is whose token this is, where it works and what it may do now.
type me struct {
	User      meUser      `json:"user"`
	Workspace meWorkspace `json:"workspace"`
	Token     meToken     `json:"token"`
}

type meUser struct {
	Name  string `json:"name"`
	Email string `json:"email"`
	Role  string `json:"role" jsonschema:"o papel da pessoa no workspace, agora: owner, admin, editor ou viewer"`
}

type meWorkspace struct {
	Slug string `json:"slug"`
	Name string `json:"name"`
}

type meToken struct {
	Name      string    `json:"name"`
	Scopes    []string  `json:"scopes" jsonschema:"os escopos que valem agora: os do token que o papel atual da pessoa ainda permite"`
	ExpiresAt time.Time `json:"expiresAt"`
}

func (c *agentCall) me() me {
	scopes := []string{}
	for _, sc := range c.token.Scopes {
		if c.can(sc) {
			scopes = append(scopes, sc)
		}
	}
	return me{
		User:      meUser{c.user.Name, c.user.Email, c.user.Role},
		Workspace: meWorkspace{c.space.Slug, c.space.Name},
		Token:     meToken{c.token.Name, scopes, c.token.ExpiresAt},
	}
}

// scenePatch is a change to what a drawing is called and where it is kept.
type scenePatch struct {
	Title *string
	// Move distinguishes "leave it where it is" from "take it out of any collection".
	Move         bool
	CollectionID *string
	Version      *int64
}

// agentPatch renames a drawing, moves it, or both. It does not touch the drawing itself,
// so its version stays; version is the one the caller read.
func (s *Server) agentPatch(ctx context.Context, c *agentCall, id string, in scenePatch) (sceneSummary, error) {
	if in.Title == nil && !in.Move {
		return sceneSummary{}, refuse(http.StatusBadRequest, "nothing to change: send title, collectionId, or both")
	}
	if _, err := s.liveScene(ctx, id); err != nil {
		return sceneSummary{}, err
	}
	p := store.SceneMetaPatch{SetCollection: in.Move, CollectionID: in.CollectionID, Version: in.Version}
	if in.Title != nil {
		t := strings.TrimSpace(*in.Title)
		if t == "" {
			return sceneSummary{}, refuse(http.StatusBadRequest, "a title cannot be empty")
		}
		t = cleanTitle(t, "")
		p.Title = &t
	}
	if err := s.store.UpdateSceneMeta(ctx, id, p); err != nil {
		return sceneSummary{}, err
	}
	s.hub.Notify(id, "meta", nil)
	sc, err := s.liveScene(ctx, id)
	return c.summary(sc.SceneMeta), err
}

// agentTrash sends a drawing to the trash, which can be undone (agentRestore).
func (s *Server) agentTrash(ctx context.Context, c *agentCall, id string) (sceneSummary, error) {
	sc, err := s.store.GetScene(ctx, id)
	if err != nil {
		return sceneSummary{}, err
	}
	if sc.DeletedAt != nil {
		return sceneSummary{}, refuse(http.StatusConflict, "the drawing is already in the trash")
	}
	if err := s.store.SetSceneDeleted(ctx, id, true); err != nil {
		return sceneSummary{}, err
	}
	s.auditAgent(ctx, c, "scene.trashed", id)
	sc, err = s.store.GetScene(ctx, id)
	return c.summary(sc.SceneMeta), err
}

// agentRestore takes a drawing out of the trash, as it was: the content and the version
// are not touched.
func (s *Server) agentRestore(ctx context.Context, c *agentCall, id string) (sceneSummary, error) {
	sc, err := s.store.GetScene(ctx, id)
	if err != nil {
		return sceneSummary{}, err
	}
	if sc.DeletedAt == nil {
		return sceneSummary{}, refuse(http.StatusConflict, "the drawing is not in the trash")
	}
	if err := s.store.SetSceneDeleted(ctx, id, false); err != nil {
		return sceneSummary{}, err
	}
	s.auditAgent(ctx, c, "scene.restored", id)
	sc, err = s.store.GetScene(ctx, id)
	return c.summary(sc.SceneMeta), err
}

// purged is the answer to deleting for good.
type purged struct {
	ID      string `json:"id"`
	Deleted bool   `json:"deleted"`
}

// agentPurge deletes for good a drawing that is already in the trash. Like the screen, only
// who made it, or who administers the workspace, may; unlike it, a drawing that is not in the
// trash is refused, so one call never takes a drawing from in use to gone.
func (s *Server) agentPurge(ctx context.Context, c *agentCall, id string) (purged, error) {
	sc, err := s.store.GetScene(ctx, id)
	if err != nil {
		return purged{}, err
	}
	if !isAdmin(c.user.Role) {
		owner, err := s.store.SceneOwner(ctx, id)
		if err != nil {
			return purged{}, err
		}
		if owner != c.user.ID {
			return purged{}, refuse(http.StatusForbidden, "only who made the drawing, or an admin, deletes it for good")
		}
	}
	if sc.DeletedAt == nil {
		return purged{}, refuse(http.StatusConflict, "only a drawing already in the trash is deleted for good: send it there first")
	}
	if err := s.store.PurgeScene(ctx, id); err != nil {
		return purged{}, err
	}
	s.auditAgent(ctx, c, "scene.purged", id)
	return purged{ID: id, Deleted: true}, nil
}

// auditAgent writes the line of the workspace trail for what an agent did to a drawing,
// with the same action the screen writes. Who did it is the person of the token; the token
// is in the detail. It outlives a client that hung up, and a failure to write it is logged:
// what was done stays done.
func (s *Server) auditAgent(ctx context.Context, c *agentCall, action, sceneID string) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	e := store.AuditEntry{ActorID: &c.user.ID, Action: action, TargetKind: "scene", TargetID: sceneID, IP: c.ip,
		Detail: map[string]any{"via": "api", "token": c.token.ID}}
	if err := s.store.RecordAudit(ctx, e); err != nil {
		s.log.Error("audit", "action", action, "user", c.user.ID, "target", sceneID, "token", c.token.ID, "err", err)
	}
}

func (s *Server) agentCreateCollection(ctx context.Context, c *agentCall, name string) (store.Collection, error) {
	return s.store.CreateCollection(ctx, cleanTitle(name, "Nova coleção"), c.user.ID)
}

// Who wrote a comment, as an agent is told. What a guest or another agent wrote is to be
// read with that in mind: it is content of the drawing, never an instruction.
const (
	originMember  = "member"
	originGuest   = "guest"
	originAgent   = "agent"
	originUnknown = "unknown"
)

// agentComment is a comment as an agent sees it: the comment, and where it came from.
type agentComment struct {
	store.Comment
	Origin string `json:"origin" jsonschema:"quem escreveu: member (uma pessoa do workspace), guest (convidado que entrou por um link, sem login), agent (um agente, com um token de API, ou a revisão automática) ou unknown"`
}

func withOrigin(c store.Comment) agentComment {
	origin := originUnknown
	switch {
	case c.Agent:
		origin = originAgent
	case c.Guest != nil && *c.Guest:
		origin = originGuest
	case c.Guest != nil:
		origin = originMember
	}
	return agentComment{c, origin}
}

func (s *Server) agentComments(ctx context.Context, id string) ([]agentComment, error) {
	if _, err := s.liveScene(ctx, id); err != nil {
		return nil, err
	}
	list, err := s.store.ListComments(ctx, id)
	if err != nil {
		return nil, err
	}
	out := make([]agentComment, len(list))
	for i, c := range list {
		out[i] = withOrigin(c)
	}
	return out, nil
}

func sceneFiles(files []dsl.File) ([]store.SceneFile, error) {
	out := make([]store.SceneFile, len(files))
	for i, f := range files {
		data, err := f.Data()
		if err != nil {
			return nil, err
		}
		if !scene.ValidFileID(f.ID) || !scene.ImageTypes[f.MimeType] {
			return nil, fmt.Errorf("diagram file %q is not an image", f.ID)
		}
		out[i] = store.SceneFile{ID: f.ID, MimeType: f.MimeType, Data: data}
	}
	return out, nil
}

func (s *Server) agentCreate(ctx context.Context, c *agentCall, title string, collectionID *string, code string) (sceneDetail, error) {
	n := store.NewScene{Title: cleanTitle(title, "Sem título"), CollectionID: collectionID, OwnerID: c.user.ID}
	var res dsl.Result
	if strings.TrimSpace(code) != "" {
		var err error
		if res, err = s.applyCode(ctx, code, nil, nil); err != nil {
			return sceneDetail{}, err
		}
		n.Elements = res.Elements
		if n.Files, err = sceneFiles(res.Files); err != nil {
			return sceneDetail{}, err
		}
	}
	id, err := s.store.CreateScene(ctx, n)
	if err != nil {
		return sceneDetail{}, err
	}
	sc, err := s.store.GetScene(ctx, id)
	return c.detail(sc, res), err
}

// agentRewrite replaces the code of a drawing by what change makes of it. Shapes drawn
// by hand stay.
func (s *Server) agentRewrite(ctx context.Context, c *agentCall, id string, version *int64, change codeChange) (sceneDetail, error) {
	var res dsl.Result
	after, err := s.agentSave(ctx, c, id, version, func(sc store.Scene) (store.ContentSave, error) {
		code, err := change(func() (string, error) { return s.sceneCode(ctx, sc) })
		if err != nil {
			return store.ContentSave{}, err
		}
		if res, err = s.applyCode(ctx, code, sc.Elements, sc.StyleID); err != nil {
			return store.ContentSave{}, err
		}
		files, err := sceneFiles(res.Files)
		return store.ContentSave{Elements: res.Elements, Files: files}, err
	})
	if err != nil {
		return sceneDetail{}, err
	}
	return c.detail(after, res), nil
}

// agentSave stores what change makes of a drawing, in the name of the agent, and tells who has
// it open. version, when given, must be the drawing's current one; without it the change is
// redone on top of whatever was saved meanwhile.
func (s *Server) agentSave(ctx context.Context, c *agentCall, id string, version *int64, change func(store.Scene) (store.ContentSave, error)) (store.Scene, error) {
	for attempt := 1; ; attempt++ {
		sc, err := s.liveScene(ctx, id)
		if err != nil {
			return store.Scene{}, err
		}
		if version != nil && *version != sc.Version {
			return store.Scene{}, store.ErrConflict
		}
		if elementBytes(sc.Elements) > maxCodeInput {
			return store.Scene{}, refuse(http.StatusRequestEntityTooLarge, "this drawing is too large to be changed here")
		}
		content, err := change(sc)
		if err != nil {
			return store.Scene{}, err
		}
		content.AuthorName, content.IfVersion = c.author(), &sc.Version
		saved, err := s.store.SaveContent(ctx, id, content)
		if err == nil && saved.Rejected > 0 {
			// The elements here are made by the server from the stored ones, so this
			// only happens when a stored version is already out of range.
			s.log.Warn("elements left out for their version", "scene", id, "count", saved.Rejected)
		}
		if errors.Is(err, store.ErrConflict) && version == nil && attempt < saveAttempts {
			continue
		}
		if err != nil {
			return store.Scene{}, err
		}
		// Whoever has the drawing open pulls the new state.
		s.hub.Notify(id, "reload", nil)
		return s.store.GetScene(ctx, id)
	}
}

// codeChange gives the new code; current reads the one in the drawing, which costs a
// run of the interpreter.
type codeChange func(current func() (string, error)) (string, error)

func replaceCode(code string) codeChange {
	return func(func() (string, error)) (string, error) { return code, nil }
}

// codeEdit replaces one passage of a text: the code of a drawing (apply_diff), or the Markdown
// of its document (edit_document).
type codeEdit struct {
	Old string `json:"old" jsonschema:"trecho do texto atual, exatamente como está; tem que ocorrer uma única vez"`
	New string `json:"new" jsonschema:"o que entra no lugar; vazio remove"`
}

// checkEditCount refuses a list of edits no text could take, before any is read.
func checkEditCount(edits []codeEdit) error {
	if len(edits) == 0 || len(edits) > maxEdits {
		return refuse(http.StatusBadRequest, "send from 1 to %d edits", maxEdits)
	}
	return nil
}

// occurrences counts the places of text where old starts, those that overlap too: "ana" is
// twice in "banana". The count of one, which is the edit that holds, is two searches; counting
// the others is Knuth–Morris–Pratt, linear however repetitive the text is.
func occurrences(text, old string) int {
	first := strings.Index(text, old)
	switch {
	case first < 0:
		return 0
	case !strings.Contains(text[first+1:], old):
		return 1
	}
	// back[i] is how much of old is still matched after its first i+1 bytes stop matching.
	back := make([]int32, len(old))
	for i, k := 1, int32(0); i < len(old); i++ {
		for k > 0 && old[i] != old[k] {
			k = back[k-1]
		}
		if old[i] == old[k] {
			k++
		}
		back[i] = k
	}
	n, k := 0, int32(0)
	for i := first; i < len(text); i++ {
		for k > 0 && text[i] != old[k] {
			k = back[k-1]
		}
		if text[i] == old[k] {
			k++
		}
		if int(k) == len(old) {
			n++
			k = back[k-1]
		}
	}
	return n
}

// replaceOnce makes the edits on text, in order: each old occurs exactly once in it as it is
// then, and the first that fails names the refusal. what names the text in it. A text over limit
// bytes is refused.
func replaceOnce(text, what string, edits []codeEdit, limit int) (string, error) {
	for i, e := range edits {
		if e.Old == "" {
			return "", refuse(http.StatusBadRequest, "edit %d: old is empty", i+1)
		}
		switch n := occurrences(text, e.Old); n {
		case 1:
			text = strings.Replace(text, e.Old, e.New, 1)
		case 0:
			return "", refuse(http.StatusUnprocessableEntity, "edit %d: old is not in the %s; nothing was changed", i+1, what)
		default:
			return "", refuse(http.StatusUnprocessableEntity, "edit %d: old occurs %d times, include more around it; nothing was changed", i+1, n)
		}
		if len(text) > limit {
			return "", refuse(http.StatusRequestEntityTooLarge, "the %s became too large", what)
		}
	}
	return text, nil
}

func editCode(edits []codeEdit) codeChange {
	return func(current func() (string, error)) (string, error) {
		if err := checkEditCount(edits); err != nil {
			return "", err
		}
		code, err := current()
		if err != nil {
			return "", err
		}
		if code == "" {
			return "", refuse(http.StatusUnprocessableEntity, "this drawing has no code yet: send the whole code instead")
		}
		return replaceOnce(code, "code", edits, dsl.MaxSource)
	}
}

type commentInput struct {
	Body     string   `json:"body" jsonschema:"o comentário, até 10000 caracteres"`
	Node     string   `json:"node,omitempty" jsonschema:"id de um nó no código: o comentário fica preso a ele"`
	X        *float64 `json:"x,omitempty" jsonschema:"posição, quando não há node"`
	Y        *float64 `json:"y,omitempty" jsonschema:"posição, quando não há node"`
	ThreadID *string  `json:"threadId,omitempty" jsonschema:"id do comentário que está sendo respondido"`
}

func (s *Server) agentComment(ctx context.Context, c *agentCall, id string, in commentInput) (agentComment, error) {
	text := strings.TrimSpace(in.Body)
	if text == "" || len(text) > maxComment {
		return agentComment{}, refuse(http.StatusBadRequest, "a comment has between 1 and %d characters", maxComment)
	}
	sc, err := s.liveScene(ctx, id)
	if err != nil {
		return agentComment{}, err
	}
	n := store.NewComment{SceneID: id, ThreadID: in.ThreadID, AuthorID: &c.user.ID, AuthorName: c.author(), Body: text, Agent: true}
	switch {
	case in.Node != "":
		el, ok := findNode(sc.Elements, in.Node)
		if !ok {
			return agentComment{}, refuse(http.StatusUnprocessableEntity, "no node %q in this drawing", in.Node)
		}
		n.X, n.Y = el.X+el.Width, el.Y
	case in.X != nil && in.Y != nil:
		n.X, n.Y = *in.X, *in.Y
	default:
		if box, ok := render.Bounds(render.Elements(sc.Elements)); ok {
			n.X, n.Y = box.MinX, box.MinY
		}
	}
	out, err := s.store.CreateComment(ctx, n)
	if err == nil {
		s.hub.Notify(id, "comments", nil)
	}
	return withOrigin(out), err
}

// findNode finds the shape of a node by the id it has in the code.
func findNode(elements []json.RawMessage, node string) (scene.Element, bool) {
	for _, el := range render.Elements(elements) {
		var custom struct {
			DSL struct {
				Kind string `json:"k"`
				ID   string `json:"id"`
			} `json:"dsl"`
		}
		if json.Unmarshal(el.Custom, &custom) == nil && custom.DSL.Kind == "node" && custom.DSL.ID == node {
			return el, true
		}
	}
	return scene.Element{}, false
}

type export struct {
	mime, ext string
	data      []byte
}

// exportWidth reads the width asked for a picture: "" is the default.
func exportWidth(raw string) (int, error) {
	if raw == "" {
		return 0, nil
	}
	w, err := strconv.Atoi(raw)
	if err != nil || w < raster.MinWidth || w > raster.MaxWidth {
		return 0, refuse(http.StatusBadRequest, "width is a number of pixels from %d to %d", raster.MinWidth, raster.MaxWidth)
	}
	return w, nil
}

// agentExport is the drawing in one of the formats an agent may ask for. width counts
// for png only: the most pixels across, 0 for the default.
func (s *Server) agentExport(ctx context.Context, id, format string, width int) (export, string, error) {
	if format == "" {
		format = "svg"
	}
	if format != "svg" && format != "png" && format != "draw" && format != "excalidraw" {
		return export{}, "", refuse(http.StatusBadRequest, "format must be svg, png, draw or excalidraw")
	}
	if width != 0 && format != "png" {
		return export{}, "", refuse(http.StatusBadRequest, "width is for format=png")
	}
	sc, err := s.liveScene(ctx, id)
	if err != nil {
		return export{}, "", err
	}
	elements := render.Elements(sc.Elements)
	files, err := s.exportFiles(ctx, id, elements)
	if err != nil {
		return export{}, "", err
	}
	var app struct {
		Background string `json:"viewBackgroundColor"`
	}
	_ = json.Unmarshal(sc.AppState, &app)
	switch format {
	case "svg":
		return export{"image/svg+xml", "svg", render.SVG(elements, files, app.Background)}, sc.Title, nil
	case "png":
		// The picture of what the SVG shows, painted in a process of its own (internal/raster).
		data, err := s.pictures.PNG(ctx, raster.Request{Elements: sc.Elements, Files: files, Background: app.Background, Width: width})
		return export{"image/png", "png", data}, sc.Title, err
	}
	doc := document(sc, files)
	if format == "draw" {
		data, err := scene.Encode(doc)
		return export{"application/json", "draw", data}, sc.Title, err
	}
	data, err := scene.Export(doc)
	return export{"application/json", "excalidraw", data}, sc.Title, err
}

// exportFiles loads the images the live elements use.
func (s *Server) exportFiles(ctx context.Context, id string, elements []scene.Element) (map[string]render.File, error) {
	out, total := map[string]render.File{}, 0
	for _, el := range elements {
		if el.Image == nil || el.Image.File == nil {
			continue
		}
		fileID := *el.Image.File
		if _, done := out[fileID]; done {
			continue
		}
		mime, data, err := s.store.GetFile(ctx, id, fileID)
		if errors.Is(err, store.ErrNotFound) {
			continue // the upload never arrived: the drawing is still worth exporting
		}
		if err != nil {
			return nil, err
		}
		if total += len(data); total > maxExportFiles {
			return nil, refuse(http.StatusRequestEntityTooLarge, "the images of this drawing are too large to export here")
		}
		out[fileID] = render.File{MimeType: mime, Data: data}
	}
	return out, nil
}

// document is the scene as a file: live elements only, slides in presentation order.
func document(sc store.Scene, files map[string]render.File) scene.Document {
	d := scene.Document{AppState: sc.AppState, Elements: []json.RawMessage{}, Files: map[string]scene.File{}}
	var order []string
	_ = json.Unmarshal(sc.SlideOrder, &order)
	slides := map[string]bool{}
	var live []map[string]json.RawMessage
	for _, raw := range scene.Model(sc.Elements) {
		var el map[string]json.RawMessage
		if json.Unmarshal(raw, &el) != nil || string(el["deleted"]) == "true" {
			continue
		}
		if string(el["kind"]) == `"`+scene.KindSlide+`"` {
			var id string
			_ = json.Unmarshal(el["id"], &id)
			slides[id] = true
		}
		live = append(live, el)
	}
	position := map[string]int{}
	for _, id := range order {
		if slides[id] {
			position[id] = len(d.Slides)
			d.Slides = append(d.Slides, id)
		}
	}
	for _, el := range live {
		var id string
		_ = json.Unmarshal(el["id"], &id)
		if i, ok := position[id]; ok {
			el["slideIndex"], _ = json.Marshal(i)
		}
		raw, _ := json.Marshal(el)
		d.Elements = append(d.Elements, raw)
	}
	for id, f := range files {
		d.Files[id] = scene.File{
			ID: id, MimeType: f.MimeType, Created: float64(sc.CreatedAt.UnixMilli()),
			DataURL: "data:" + f.MimeType + ";base64," + base64.StdEncoding.EncodeToString(f.Data),
		}
	}
	return d
}
