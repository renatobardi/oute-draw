package server

import (
	_ "embed"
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
}

func (s *Server) agentRoutes() []agentRoute {
	return []agentRoute{
		{"GET", "/api/v1/openapi.json", "", func(w http.ResponseWriter, _ *http.Request, _ *agentCall) error {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write(openAPI)
			return nil
		}},
		{"GET", "/api/v1/me", "", s.v1Me},
		{"GET", "/api/v1/collections", scopeRead, s.v1Collections},
		{"POST", "/api/v1/collections", scopeWrite, s.v1CreateCollection},
		{"GET", "/api/v1/scenes", scopeRead, s.v1Scenes},
		{"POST", "/api/v1/scenes", scopeWrite, s.v1CreateScene},
		{"GET", "/api/v1/scenes/{id}", scopeRead, s.v1Scene},
		{"PUT", "/api/v1/scenes/{id}/code", scopeWrite, s.v1PutCode},
		{"POST", "/api/v1/scenes/{id}/code/edits", scopeWrite, s.v1EditCode},
		{"GET", "/api/v1/scenes/{id}/export", scopeRead, s.v1Export},
		{"GET", "/api/v1/scenes/{id}/comments", scopeRead, s.v1Comments},
		{"POST", "/api/v1/scenes/{id}/comments", scopeComment, s.v1Comment},
		{"POST", "/api/v1/scenes/{id}/review", scopeWrite, s.v1Review},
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
	scopes := []string{}
	for _, sc := range c.token.Scopes {
		if c.can(sc) {
			scopes = append(scopes, sc)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"user":  map[string]string{"name": c.user.Name, "email": c.user.Email, "role": c.user.Role},
		"token": map[string]any{"name": c.token.Name, "scopes": scopes, "expiresAt": c.token.ExpiresAt},
	})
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
	col, err := s.store.CreateCollection(r.Context(), cleanTitle(body.Name, "Nova coleção"), c.user.ID)
	if err == nil {
		writeJSON(w, http.StatusCreated, col)
	}
	return err
}

func (s *Server) v1Scenes(w http.ResponseWriter, r *http.Request, _ *agentCall) error {
	q := r.URL.Query()
	list, err := s.agentList(r.Context(), q.Get("q"), q.Get("collection"))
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

func (s *Server) v1Scene(w http.ResponseWriter, r *http.Request, _ *agentCall) error {
	sc, err := s.agentGet(r.Context(), r.PathValue("id"))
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
	id := r.PathValue("id")
	if _, err := s.liveScene(r.Context(), id); err != nil {
		return err
	}
	list, err := s.store.ListComments(r.Context(), id)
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
