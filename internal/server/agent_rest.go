package server

import (
	_ "embed"
	"encoding/json"
	"mime"
	"net/http"
	"strings"

	"github.com/renatobardi/oute-draw/internal/dsl"
)

// openAPI documents the routes below; a test keeps the two in step.
//
//go:embed openapi.json
var openAPI []byte

type agentRoute struct {
	method, path, scope string
	handle              func(http.ResponseWriter, *http.Request, *agentCall) error
	// tools are the MCP tools that do the same; only says why there is none. A test keeps
	// the two doors in step: every route has one or the other, and every tool has a route.
	tools []string
	only  string
}

func (s *Server) agentRoutes() []agentRoute {
	return []agentRoute{
		{method: "GET", path: "/api/v1/openapi.json", only: "é a descrição da própria REST; no MCP, cada ferramenta já traz a sua",
			handle: func(w http.ResponseWriter, _ *http.Request, _ *agentCall) error {
				w.Header().Set("Content-Type", "application/json")
				_, _ = w.Write(openAPI)
				return nil
			}},
		{method: "GET", path: "/api/v1/me", handle: s.v1Me, tools: []string{"whoami"}},
		{method: "GET", path: "/api/v1/collections", scope: scopeRead, handle: s.v1Collections, tools: []string{"list_collections"}},
		{method: "POST", path: "/api/v1/collections", scope: scopeWrite, handle: s.v1CreateCollection, tools: []string{"create_collection"}},
		{method: "GET", path: "/api/v1/scenes", scope: scopeRead, handle: s.v1Scenes, tools: []string{"list_scenes"}},
		{method: "POST", path: "/api/v1/scenes", scope: scopeWrite, handle: s.v1CreateScene, tools: []string{"create_scene"}},
		{method: "GET", path: "/api/v1/scenes/{id}", scope: scopeRead, handle: s.v1Scene, tools: []string{"get_scene"}},
		{method: "GET", path: "/api/v1/scenes/{id}/document", scope: scopeRead, handle: s.v1Document, tools: []string{"get_document"}},
		{method: "PUT", path: "/api/v1/scenes/{id}/document", scope: scopeWrite, handle: s.v1PutDocument, tools: []string{"update_document"}},
		{method: "POST", path: "/api/v1/scenes/{id}/document/edits", scope: scopeWrite, handle: s.v1EditDocument, tools: []string{"edit_document"}},
		{method: "DELETE", path: "/api/v1/scenes/{id}", scope: scopeWrite, handle: s.v1Trash, tools: []string{"trash_scene"}},
		{method: "POST", path: "/api/v1/scenes/{id}/restore", scope: scopeWrite, handle: s.v1Restore, tools: []string{"restore_scene"}},
		{method: "DELETE", path: "/api/v1/trash/{id}", scope: scopeDelete, handle: s.v1Purge, tools: []string{"delete_scene"}},
		{method: "PATCH", path: "/api/v1/scenes/{id}", scope: scopeWrite, handle: s.v1PatchScene, tools: []string{"rename_scene", "move_scene"}},
		{method: "PUT", path: "/api/v1/scenes/{id}/code", scope: scopeWrite, handle: s.v1PutCode, tools: []string{"update_scene"}},
		{method: "POST", path: "/api/v1/scenes/{id}/code/edits", scope: scopeWrite, handle: s.v1EditCode, tools: []string{"apply_diff"}},
		{method: "POST", path: "/api/v1/scenes/{id}/code/ops", scope: scopeWrite, handle: s.v1EditScene, tools: []string{"edit_scene"}},
		{method: "GET", path: "/api/v1/scenes/{id}/elements", scope: scopeRead, handle: s.v1Shapes, tools: []string{"list_elements"}},
		{method: "POST", path: "/api/v1/scenes/{id}/elements", scope: scopeWrite, handle: s.v1AddShapes, tools: []string{"add_elements"}},
		{method: "PATCH", path: "/api/v1/scenes/{id}/elements", scope: scopeWrite, handle: s.v1UpdateShapes, tools: []string{"update_elements"}},
		{method: "POST", path: "/api/v1/scenes/{id}/elements/remove", scope: scopeWrite, handle: s.v1RemoveShapes, tools: []string{"remove_elements"}},
		{method: "GET", path: "/api/v1/scenes/{id}/export", scope: scopeRead, handle: s.v1Export, tools: []string{"export_image", "export_scene"}},
		{method: "GET", path: "/api/v1/scenes/{id}/comments", scope: scopeRead, handle: s.v1Comments, tools: []string{"list_comments"}},
		{method: "POST", path: "/api/v1/scenes/{id}/comments", scope: scopeComment, handle: s.v1Comment, tools: []string{"add_comment"}},
		{method: "POST", path: "/api/v1/scenes/{id}/review", scope: scopeWrite, handle: s.v1Review, tools: []string{"review_scene"}},
	}
}

// agentREST is the REST API. It runs behind agentGate.
func (s *Server) agentREST() http.Handler {
	mux := http.NewServeMux()
	for _, rt := range s.agentRoutes() {
		mux.HandleFunc(rt.method+" "+rt.path, func(w http.ResponseWriter, r *http.Request) {
			c := callOf(r.Context())
			if rt.scope != "" && !c.can(rt.scope) {
				writeError(w, http.StatusForbidden, "this token, or your role, does not allow "+rt.scope)
				return
			}
			if err := rt.handle(w, r, c); err != nil {
				e := s.agentErr(err)
				if e.status == http.StatusServiceUnavailable {
					w.Header().Set("Retry-After", "5")
				}
				writeJSON(w, e.status, struct {
					Error    string        `json:"error"`
					Problems []dsl.Problem `json:"problems,omitempty"`
				}{e.msg, e.problems})
			}
		})
	}
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		writeError(w, http.StatusNotFound, "not found")
	})
	return mux
}

func (s *Server) v1Me(w http.ResponseWriter, _ *http.Request, c *agentCall) error {
	writeJSON(w, http.StatusOK, c.me())
	return nil
}

func (s *Server) v1Collections(w http.ResponseWriter, r *http.Request, _ *agentCall) error {
	list, err := s.store.ListCollections(r.Context())
	if err == nil {
		writeJSON(w, http.StatusOK, list)
	}
	return err
}

func (s *Server) v1CreateCollection(w http.ResponseWriter, r *http.Request, c *agentCall) error {
	var body struct {
		Name string `json:"name"`
	}
	if !readJSON(w, r, &body) {
		return nil
	}
	col, err := s.agentCreateCollection(r.Context(), c, body.Name)
	if err == nil {
		writeJSON(w, http.StatusCreated, col)
	}
	return err
}

func (s *Server) v1Scenes(w http.ResponseWriter, r *http.Request, c *agentCall) error {
	q := r.URL.Query()
	list, err := s.agentList(r.Context(), c, q.Get("q"), q.Get("collection"), q.Get("trash") == "1")
	if err == nil {
		writeJSON(w, http.StatusOK, list)
	}
	return err
}

func (s *Server) v1CreateScene(w http.ResponseWriter, r *http.Request, c *agentCall) error {
	var body struct {
		Title        string  `json:"title"`
		CollectionID *string `json:"collectionId"`
		Code         string  `json:"code"`
	}
	if !readJSON(w, r, &body) {
		return nil
	}
	sc, err := s.agentCreate(r.Context(), c, body.Title, body.CollectionID, body.Code)
	if err == nil {
		writeJSON(w, http.StatusCreated, sc)
	}
	return err
}

func (s *Server) v1Scene(w http.ResponseWriter, r *http.Request, c *agentCall) error {
	sc, err := s.agentGet(r.Context(), c, r.PathValue("id"))
	if err == nil {
		writeJSON(w, http.StatusOK, sc)
	}
	return err
}

func (s *Server) v1Document(w http.ResponseWriter, r *http.Request, c *agentCall) error {
	out, err := s.agentDocument(r.Context(), c, r.PathValue("id"))
	if err == nil {
		writeJSON(w, http.StatusOK, out)
	}
	return err
}

func (s *Server) v1PutDocument(w http.ResponseWriter, r *http.Request, c *agentCall) error {
	var body struct {
		Markdown *string `json:"markdown"`
		Version  *int64  `json:"version"`
	}
	if !readJSON(w, r, &body) {
		return nil
	}
	if body.Markdown == nil {
		return refuse(http.StatusBadRequest, "markdown is required")
	}
	out, err := s.agentWriteDocument(r.Context(), c, r.PathValue("id"), *body.Markdown, body.Version)
	if err == nil {
		writeJSON(w, http.StatusOK, out)
	}
	return err
}

func (s *Server) v1EditDocument(w http.ResponseWriter, r *http.Request, c *agentCall) error {
	// What an edit answers, even when refused, tells what the text says.
	if !c.can(scopeRead) {
		return refuse(http.StatusForbidden, "editing passages of a document also needs the read scope")
	}
	var body struct {
		Edits   []codeEdit `json:"edits"`
		Version *int64     `json:"version"`
	}
	if !readJSON(w, r, &body) {
		return nil
	}
	out, err := s.agentEditDocument(r.Context(), c, r.PathValue("id"), body.Edits, body.Version, maxAgentMarkdown)
	if err == nil {
		writeJSON(w, http.StatusOK, out)
	}
	return err
}

// v1Trash sends a drawing to the trash; v1Restore takes it back; v1Purge deletes for good a
// drawing that is already there.
func (s *Server) v1Trash(w http.ResponseWriter, r *http.Request, c *agentCall) error {
	sc, err := s.agentTrash(r.Context(), c, r.PathValue("id"))
	if err == nil {
		writeJSON(w, http.StatusOK, sc)
	}
	return err
}

func (s *Server) v1Restore(w http.ResponseWriter, r *http.Request, c *agentCall) error {
	sc, err := s.agentRestore(r.Context(), c, r.PathValue("id"))
	if err == nil {
		writeJSON(w, http.StatusOK, sc)
	}
	return err
}

func (s *Server) v1Purge(w http.ResponseWriter, r *http.Request, c *agentCall) error {
	out, err := s.agentPurge(r.Context(), c, r.PathValue("id"))
	if err == nil {
		writeJSON(w, http.StatusOK, out)
	}
	return err
}

// v1PatchScene renames a drawing, moves it to a collection or out of them, or both. A key
// that is absent leaves that as it is; "collectionId": null takes the drawing out.
func (s *Server) v1PatchScene(w http.ResponseWriter, r *http.Request, c *agentCall) error {
	var raw map[string]json.RawMessage
	if !readJSON(w, r, &raw) {
		return nil
	}
	var in scenePatch
	if v, ok := raw["title"]; ok {
		if json.Unmarshal(v, &in.Title) != nil || in.Title == nil {
			return refuse(http.StatusBadRequest, "title is a string")
		}
	}
	if v, ok := raw["collectionId"]; ok {
		in.Move = true
		if json.Unmarshal(v, &in.CollectionID) != nil {
			return refuse(http.StatusBadRequest, "collectionId is the id of a collection, or null")
		}
	}
	if v, ok := raw["version"]; ok {
		if json.Unmarshal(v, &in.Version) != nil {
			return refuse(http.StatusBadRequest, "version is a number")
		}
	}
	sc, err := s.agentPatch(r.Context(), c, r.PathValue("id"), in)
	if err == nil {
		writeJSON(w, http.StatusOK, sc)
	}
	return err
}

func (s *Server) v1PutCode(w http.ResponseWriter, r *http.Request, c *agentCall) error {
	var body struct {
		Code    *string `json:"code"`
		Version *int64  `json:"version"`
	}
	if !readJSON(w, r, &body) {
		return nil
	}
	if body.Code == nil {
		return refuse(http.StatusBadRequest, "code is required")
	}
	return s.rewrite(w, r, c, body.Version, replaceCode(*body.Code))
}

func (s *Server) v1EditCode(w http.ResponseWriter, r *http.Request, c *agentCall) error {
	// What a diff answers, even when refused, tells what the code says.
	if !c.can(scopeRead) {
		return refuse(http.StatusForbidden, "a diff also needs the read scope")
	}
	var body struct {
		Edits   []codeEdit `json:"edits"`
		Version *int64     `json:"version"`
	}
	if !readJSON(w, r, &body) {
		return nil
	}
	return s.rewrite(w, r, c, body.Version, editCode(body.Edits))
}

func (s *Server) rewrite(w http.ResponseWriter, r *http.Request, c *agentCall, version *int64, change codeChange) error {
	sc, err := s.agentRewrite(r.Context(), c, r.PathValue("id"), version, change)
	if err == nil {
		writeJSON(w, http.StatusOK, sc)
	}
	return err
}

func (s *Server) v1Export(w http.ResponseWriter, r *http.Request, _ *agentCall) error {
	width, err := exportWidth(r.URL.Query().Get("width"))
	if err != nil {
		return err
	}
	out, title, err := s.agentExport(r.Context(), r.PathValue("id"), r.URL.Query().Get("format"), width)
	if err != nil {
		return err
	}
	h := w.Header()
	h.Set("Content-Type", out.mime)
	// Like an embedded file: an SVG never renders as a document of this site.
	h.Set("Content-Security-Policy", "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox")
	name := strings.Map(func(r rune) rune {
		if r < 0x20 || strings.ContainsRune(`/\:*?"<>|`, r) {
			return '-'
		}
		return r
	}, title)
	h.Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": name + "." + out.ext}))
	h.Set("Cache-Control", "no-store")
	_, _ = w.Write(out.data)
	return nil
}

func (s *Server) v1Comments(w http.ResponseWriter, r *http.Request, _ *agentCall) error {
	list, err := s.agentComments(r.Context(), r.PathValue("id"))
	if err == nil {
		writeJSON(w, http.StatusOK, list)
	}
	return err
}

func (s *Server) v1Comment(w http.ResponseWriter, r *http.Request, c *agentCall) error {
	var body commentInput
	if !readJSON(w, r, &body) {
		return nil
	}
	out, err := s.agentComment(r.Context(), c, r.PathValue("id"), body)
	if err == nil {
		writeJSON(w, http.StatusCreated, out)
	}
	return err
}

// v1Review runs the architecture and security review (#27). It needs the write scope: it
// spends the person's AI credit and leaves comments, so a token that only reads or comments
// is refused. It needs read too: the findings quote the diagram, which a write-only token
// may not see.
func (s *Server) v1Review(w http.ResponseWriter, r *http.Request, c *agentCall) error {
	if !c.can(scopeRead) {
		return refuse(http.StatusForbidden, "the review needs the read scope too: its findings quote the diagram")
	}
	out, err := s.reviewScene(r.Context(), c.user.ID, c.author(), r.PathValue("id"))
	if err == nil {
		writeJSON(w, http.StatusOK, out)
	}
	return err
}
