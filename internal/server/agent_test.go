package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/renatobardi/oute-draw/internal/dsl"
	"github.com/renatobardi/oute-draw/internal/scene"
	"github.com/renatobardi/oute-draw/internal/store"
)

type tokenResp struct {
	Token  store.APIToken `json:"token"`
	Secret string         `json:"secret"`
}

func (e *env) token(email string, scopes ...string) tokenResp {
	e.t.Helper()
	var t tokenResp
	e.want(e.do("POST", "/api/tokens", email, map[string]any{"name": "agente", "scopes": scopes}), 201).json(e.t, &t)
	return t
}

// agent calls with a token and nothing else: no identity header.
func (e *env) agent(method, path, secret string, body any) resp {
	e.t.Helper()
	return e.do(method, path, "", body, "Authorization", "Bearer "+secret)
}

// sql runs a statement on the test schema, for states the API does not offer.
func (e *env) sql(q string, args ...any) {
	e.t.Helper()
	ctx := context.Background()
	conn, err := pgx.Connect(ctx, os.Getenv("DRAW_TEST_DATABASE_URL"))
	if err != nil {
		e.t.Fatal(err)
	}
	defer conn.Close(ctx)
	seeEveryWorkspace(e.t, conn)
	schema := os.Getenv("DRAW_TEST_DB_SCHEMA")
	if schema == "" {
		schema = "draw_test"
	}
	if _, err := conn.Exec(ctx, "SET search_path TO "+pgx.Identifier{schema}.Sanitize()); err != nil {
		e.t.Fatal(err)
	}
	if _, err := conn.Exec(ctx, q, args...); err != nil {
		e.t.Fatal(err)
	}
}

type bearerTransport struct{ secret string }

func (b bearerTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	r.Header.Set("Authorization", "Bearer "+b.secret)
	return http.DefaultTransport.RoundTrip(r)
}

// mcp connects the official client, as an agent would.
func (e *env) mcp(secret string) (*mcp.ClientSession, error) {
	client := mcp.NewClient(&mcp.Implementation{Name: "test", Version: "1"}, nil)
	s, err := client.Connect(context.Background(), &mcp.StreamableClientTransport{
		Endpoint: e.url + "/mcp", HTTPClient: &http.Client{Transport: bearerTransport{secret}}, DisableStandaloneSSE: true,
	}, nil)
	if err == nil {
		e.t.Cleanup(func() { _ = s.Close() })
	}
	return s, err
}

// call runs a tool and returns its text; structured content goes to out.
func (e *env) call(s *mcp.ClientSession, name string, args map[string]any, out any) (text string, failed bool) {
	e.t.Helper()
	res, err := s.CallTool(context.Background(), &mcp.CallToolParams{Name: name, Arguments: args})
	if err != nil {
		e.t.Fatalf("%s: %v", name, err)
	}
	for _, c := range res.Content {
		if tc, ok := c.(*mcp.TextContent); ok {
			text += tc.Text
		}
	}
	if out != nil && !res.IsError {
		raw, _ := json.Marshal(res.StructuredContent)
		if err := json.Unmarshal(raw, out); err != nil {
			e.t.Fatalf("%s: %v in %s", name, err, raw)
		}
	}
	return text, res.IsError
}

// sceneRead is a sceneDetail as a client with the read scope sees it.
type sceneRead struct {
	sceneSummary
	Code string `json:"code"`
}

const diagram = `web "Site" [icone: globo]
grupo "Servidor" papel: servico {
  api "API"
}
web > api : HTTPS
`

// The gate of the issue: an agent creates a diagram, changes it, checks the picture
// and comments, with nothing but its token.
func TestAgentOverMCP(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write", "comment")
	s, err := e.mcp(tok.Secret)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(s.InitializeResult().Instructions, "create_scene") {
		t.Fatal("the agent is not told where to learn how to write a diagram")
	}
	var made sceneRead
	if text, failed := e.call(s, "create_scene", map[string]any{"title": "Arquitetura", "code": diagram}, &made); failed {
		t.Fatal(text)
	}
	var read sceneRead
	e.call(s, "get_scene", map[string]any{"id": made.ID}, &read)
	if read.Code != diagram || read.Title != "Arquitetura" {
		t.Fatalf("read back %+v", read)
	}
	var changed sceneRead
	text, failed := e.call(s, "apply_diff", map[string]any{"id": made.ID, "version": read.Version, "edits": []map[string]string{
		{"old": `  api "API"`, "new": "  api \"API v2\"\n  db \"Postgres\" [icone: banco]"},
		{"old": "web > api : HTTPS", "new": "web > api : HTTPS\napi > db"},
	}}, &changed)
	if failed {
		t.Fatal(text)
	}
	if changed.Version != read.Version+1 || !strings.Contains(changed.Code, "api > db") {
		t.Fatalf("after the diff: %+v", changed)
	}
	if svg, failed := e.call(s, "export_image", map[string]any{"id": made.ID}, nil); failed || !strings.HasPrefix(svg, "<svg") || !strings.Contains(svg, "API v2") || !strings.Contains(svg, "data:image/svg+xml;base64,") {
		t.Fatalf("svg = %.300s", svg)
	}
	var c store.Comment
	if text, failed := e.call(s, "add_comment", map[string]any{"id": made.ID, "node": "db", "body": "Falta backup"}, &c); failed {
		t.Fatal(text)
	}
	if c.AuthorName != "ed (API: agente)" || (c.X == 0 && c.Y == 0) {
		t.Fatalf("comment = %+v", c)
	}
	var list listScenesOut
	e.call(s, "list_scenes", map[string]any{"query": "API v2"}, &list)
	if len(list.Scenes) != 1 {
		t.Fatalf("found %d scenes by text", len(list.Scenes))
	}
	if text, failed := e.call(s, "update_scene", map[string]any{"id": made.ID, "code": "so \"Só\"\n"}, &changed); failed || changed.Code != "so \"Só\"\n" {
		t.Fatalf("update: %s %+v", text, changed)
	}
	for _, name := range []string{"list_comments", "list_collections"} {
		if text, failed := e.call(s, name, map[string]any{"id": made.ID}, nil); failed && name == "list_comments" {
			t.Fatal(text)
		}
	}
	// A person sees the result in the workspace, icons included.
	var sc sceneResp
	e.want(e.do("GET", "/api/scenes/"+made.ID, editor, nil), 200).json(t, &sc)
	if len(sc.Scene.FileIDs) != 2 {
		t.Fatalf("files = %v", sc.Scene.FileIDs)
	}

	// Mistakes come back as something the agent can read and fix.
	for name, args := range map[string]map[string]any{
		"1:1":          {"id": made.ID, "code": "a > b\n"},
		"not found":    {"id": store.NewID(), "code": "a\n"},
		"read it agai": {"id": made.ID, "code": "a\n", "version": 1},
	} {
		if text, failed := e.call(s, "update_scene", args, nil); !failed || !strings.Contains(text, name) {
			t.Errorf("want an error with %q, got %v %q", name, failed, text)
		}
	}
}

// Every path of the agents' door refuses whoever has no live token, even with the
// identity header the login proxy would send.
func TestAgentRoutesNeedToken(t *testing.T) {
	e := setup(t)
	expired, revoked := e.token(editor, "read"), e.token(editor, "read")
	e.sql(`UPDATE api_tokens SET expires_at = now() - interval '1 hour' WHERE id = $1`, expired.Token.ID)
	e.want(e.do("DELETE", "/api/tokens/"+revoked.Token.ID, editor, nil), 204)
	credentials := map[string][]string{
		"nothing": nil, "identity header": {"X-Forwarded-Email", admin},
		"unknown":    {"Authorization", "Bearer " + store.TokenPrefix + strings.Repeat("A", 43)},
		"garbage":    {"Authorization", "Bearer x"},
		"basic":      {"Authorization", "Basic " + expired.Secret},
		"expired":    {"Authorization", "Bearer " + expired.Secret},
		"revoked":    {"Authorization", "Bearer " + revoked.Secret},
		"in a query": nil,
	}
	type target struct{ method, path string }
	targets := []target{{"GET", "/api/v1/"}, {"GET", "/api/v1/nope"}, {"DELETE", "/api/v1/scenes/x"}, {"GET", "/mcp"}, {"POST", "/mcp"}, {"DELETE", "/mcp"}}
	for _, rt := range (&Server{}).agentRoutes() {
		targets = append(targets, target{rt.method, strings.ReplaceAll(rt.path, "{id}", store.NewID())})
	}
	for _, tg := range targets {
		for name, headers := range credentials {
			path := tg.path
			if name == "in a query" {
				path += "?access_token=" + revoked.Secret
			}
			if r := e.do(tg.method, path, "", map[string]any{}, headers...); r.status != 401 {
				t.Errorf("%s %s with %s: %d, want 401", tg.method, tg.path, name, r.status)
			}
		}
	}
	// And a token opens nothing else.
	live := e.token(admin, "read", "write", "comment")
	for _, path := range []string{"/api/me", "/api/scenes", "/api/tokens", "/api/users", "/api/v1/../me", "/api/v1/%2e%2e/me"} {
		r := e.agent("GET", path, live.Secret, nil)
		if r.status != 401 && r.status != 404 {
			t.Errorf("a token opened %s: %d", path, r.status)
		}
	}
	e.want(e.agent("POST", "/api/tokens", live.Secret, map[string]any{"scopes": []string{"read"}}), 401)
}

func TestRevokedTokenLosesAccessAtOnce(t *testing.T) {
	e := setup(t)
	tok, other := e.token(editor, "read", "write"), e.token(editor, "read")
	s, err := e.mcp(tok.Secret)
	if err != nil {
		t.Fatal(err)
	}
	e.want(e.agent("GET", "/api/v1/scenes", tok.Secret, nil), 200)
	e.call(s, "list_scenes", nil, &listScenesOut{})

	// Nobody else may revoke it, except an admin.
	e.want(e.do("DELETE", "/api/tokens/"+tok.Token.ID, "other@oute.pro", nil), 404)
	e.want(e.do("DELETE", "/api/tokens/not-an-id", editor, nil), 404)
	e.want(e.agent("GET", "/api/v1/scenes", tok.Secret, nil), 200)
	e.want(e.do("DELETE", "/api/tokens/"+tok.Token.ID, editor, nil), 204)

	e.want(e.agent("GET", "/api/v1/scenes", tok.Secret, nil), 401)
	e.want(e.agent("POST", "/api/v1/scenes", tok.Secret, map[string]any{"title": "x"}), 401)
	// The MCP session that was already open too.
	if _, err := s.CallTool(context.Background(), &mcp.CallToolParams{Name: "list_scenes", Arguments: map[string]any{}}); err == nil {
		t.Fatal("an open MCP session outlived its token")
	}
	e.want(e.agent("GET", "/api/v1/scenes", other.Secret, nil), 200)
	e.want(e.do("DELETE", "/api/tokens/"+other.Token.ID, admin, nil), 204)
	e.want(e.agent("GET", "/api/v1/scenes", other.Secret, nil), 401)
}

func TestScopesAndRole(t *testing.T) {
	e := setup(t)
	reader := e.token(editor, "read")
	e.want(e.agent("POST", "/api/v1/scenes", reader.Secret, map[string]any{"title": "x"}), 403)
	s, err := e.mcp(reader.Secret)
	if err != nil {
		t.Fatal(err)
	}
	tools, err := s.ListTools(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, tl := range tools.Tools {
		names = append(names, tl.Name)
	}
	slices.Sort(names)
	if want := []string{"export_image", "export_scene", "get_document", "get_scene", "list_collections", "list_comments", "list_elements", "list_scenes", "whoami"}; !slices.Equal(names, want) {
		t.Fatalf("a read token sees %v", names)
	}
	if res, err := s.CallTool(context.Background(), &mcp.CallToolParams{Name: "create_scene", Arguments: map[string]any{"title": "x", "code": "a"}}); err == nil && !res.IsError {
		t.Fatal("a read token created a drawing over MCP")
	}

	// Losing the role takes the scope away, without touching the token.
	writer := e.token(editor, "write", "read")
	id := e.create(writer, "a\n").ID
	e.want(e.do("PATCH", "/api/users/"+writer.Token.UserID, admin, map[string]string{"role": "viewer"}), 204)
	e.want(e.agent("PUT", "/api/v1/scenes/"+id+"/code", writer.Secret, map[string]any{"code": "b\n"}), 403)
	e.want(e.agent("GET", "/api/v1/scenes/"+id, writer.Secret, nil), 200)
	var me struct {
		Token struct {
			Scopes []string `json:"scopes"`
		} `json:"token"`
	}
	e.want(e.agent("GET", "/api/v1/me", writer.Secret, nil), 200).json(t, &me)
	if !slices.Equal(me.Token.Scopes, []string{"read"}) {
		t.Fatalf("scopes in force = %v", me.Token.Scopes)
	}
	e.want(e.do("POST", "/api/tokens", editor, map[string]any{"scopes": []string{"write"}}), 403)
}

func (e *env) create(tok tokenResp, code string) sceneRead {
	e.t.Helper()
	var d sceneRead
	e.want(e.agent("POST", "/api/v1/scenes", tok.Secret, map[string]any{"title": "T", "code": code}), 201).json(e.t, &d)
	return d
}

func TestManagingTokens(t *testing.T) {
	e := setup(t)
	for name, body := range map[string]map[string]any{
		"no scope": {"name": "x"}, "unknown scope": {"scopes": []string{"root"}},
		"too long": {"scopes": []string{"read"}, "days": 366}, "negative": {"scopes": []string{"read"}, "days": -1},
	} {
		if r := e.do("POST", "/api/tokens", editor, body); r.status != 400 {
			t.Errorf("%s: %d", name, r.status)
		}
	}
	tok := e.token(editor, "read", "read")
	if len(tok.Token.Scopes) != 1 || !strings.HasSuffix(tok.Secret, tok.Token.Hint) {
		t.Fatalf("token = %+v", tok.Token)
	}
	if d := time.Until(tok.Token.ExpiresAt); d < 88*24*time.Hour || d > 92*24*time.Hour {
		t.Fatalf("expires in %v", d)
	}
	e.token(admin, "read")
	count := func(email, query string) (n int) {
		r := e.want(e.do("GET", "/api/tokens"+query, email, nil), 200)
		if strings.Contains(string(r.body), tok.Secret) {
			t.Fatal("the secret can be read again")
		}
		var list []store.APIToken
		r.json(t, &list)
		return len(list)
	}
	if a, b, c := count(editor, ""), count(editor, "?all=1"), count(admin, "?all=1"); a != 1 || b != 1 || c != 2 {
		t.Fatalf("own = %d, editor asking for all = %d, admin asking for all = %d", a, b, c)
	}
	for range 19 {
		e.token(editor, "read")
	}
	e.want(e.do("POST", "/api/tokens", editor, map[string]any{"scopes": []string{"read"}}), 409)
}

func TestAudit(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	id := e.create(tok, "a\n").ID
	e.want(e.agent("GET", "/api/v1/nope", tok.Secret, nil), 404)
	e.want(e.agent("PUT", "/api/v1/scenes/"+id+"/code", tok.Secret, map[string]any{"code": "a > z\n"}), 422)
	s, err := e.mcp(tok.Secret)
	if err != nil {
		t.Fatal(err)
	}
	e.call(s, "get_scene", map[string]any{"id": id}, nil)
	e.want(e.do("DELETE", "/api/tokens/"+tok.Token.ID, editor, nil), 204)
	e.want(e.agent("GET", "/api/v1/scenes/"+id, tok.Secret, nil), 401)

	var calls []store.APICall
	e.want(e.do("GET", "/api/tokens/calls", editor, nil), 200).json(t, &calls)
	var got []string
	for _, c := range calls {
		if c.UserEmail != editor || c.TokenName != "agente" {
			t.Fatalf("call = %+v", c)
		}
		got = append(got, strings.TrimSpace(fmt.Sprintf("%s %s %s %d %t", c.Method, c.Route, c.Tool, c.Status, c.SceneID == id)))
	}
	for _, want := range []string{
		"POST /api/v1/scenes  201 false", "GET (none)  404 false", "PUT /api/v1/scenes/{id}/code  422 true",
		"POST /mcp get_scene 200 true", "GET (none)  401 false",
	} {
		if !slices.Contains(got, want) {
			t.Errorf("no %q in the trail:\n%s", want, strings.Join(got, "\n"))
		}
	}
	e.want(e.do("GET", "/api/tokens/calls", "other@oute.pro", nil), 200).json(t, &calls)
	if len(calls) != 0 {
		t.Fatal("somebody else reads the trail")
	}
}

// A batch over the limit is refused call by call and leaves a line only for the calls
// that ran, so the limit also holds for writes to the trail.
func TestBatchOverTheLimitIsNotRecorded(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read")
	var batch []map[string]any
	for i := range 2 * agentBurst {
		batch = append(batch, map[string]any{"jsonrpc": "2.0", "id": i + 1, "method": "tools/call",
			"params": map[string]any{"name": "list_collections", "arguments": map[string]any{}}})
	}
	r := e.want(e.do("POST", "/mcp", "", batch, "Authorization", "Bearer "+tok.Secret, "Content-Type", "application/json",
		"Accept", "application/json, text/event-stream", "MCP-Protocol-Version", "2025-03-26"), 200)
	refused := strings.Count(string(r.body), "rate limit exceeded")
	if refused == 0 || refused >= len(batch) {
		t.Fatalf("%d of %d refused: %.300s", refused, len(batch), r.body)
	}
	calls, err := e.first().ListCalls(context.Background(), "", 1000)
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range calls {
		if c.Status != 200 {
			t.Errorf("recorded %+v", c)
		}
	}
	if len(calls) != len(batch)-refused {
		t.Fatalf("%d lines for %d calls that ran", len(calls), len(batch)-refused)
	}
}

// Writing is not a way around the read scope.
func TestWriteWithoutReadDoesNotSeeTheCode(t *testing.T) {
	e := setup(t)
	id := e.create(e.token(editor, "read", "write"), "segredo \"X\"\n").ID
	tok := e.token(editor, "write")
	base := "/api/v1/scenes/" + id
	e.want(e.agent("GET", base, tok.Secret, nil), 403)
	for _, ed := range []codeEdit{{"segredo", "segredo"}, {"palpite", "x"}} {
		r := e.want(e.agent("POST", base+"/code/edits", tok.Secret, map[string]any{"edits": []codeEdit{ed}}), 403)
		if strings.Contains(string(r.body), "segredo") || strings.Contains(string(r.body), "not in the code") {
			t.Errorf("the refusal tells the code: %s", r.body)
		}
	}
	noCode := func(where string, raw []byte) {
		var got map[string]any
		if err := json.Unmarshal(raw, &got); err != nil {
			t.Fatal(err)
		}
		if _, ok := got["code"]; ok || got["id"] == nil {
			t.Errorf("%s answered %s", where, raw)
		}
	}
	noCode("POST scenes", e.want(e.agent("POST", "/api/v1/scenes", tok.Secret, map[string]any{"code": "a\n"}), 201).body)
	noCode("PUT code", e.want(e.agent("PUT", base+"/code", tok.Secret, map[string]any{"code": "a\n"}), 200).body)
	// Renaming and moving say what the drawing is called and where it is, never what it says.
	noCode("PATCH scene", e.want(e.agent("PATCH", base, tok.Secret, map[string]any{"title": "Outro nome"}), 200).body)

	// Neither does drawing on it, nor a refusal.
	noCode("POST elements", e.want(e.agent("POST", base+"/elements", tok.Secret, map[string]any{"elements": []any{
		map[string]any{"id": "nota", "type": "text", "x": 0, "y": 0, "text": "segredo-escrito"}}}), 201).body)
	for _, body := range []map[string]any{{"id": "nota", "type": "ellipse"}, {"id": "a", "x": 1}, {"id": "nota", "text": ""}} {
		if r := e.want(e.agent("PATCH", base+"/elements", tok.Secret, map[string]any{"elements": []any{body}}), 422); strings.Contains(string(r.body), "segredo") {
			t.Errorf("the refusal tells what the shape says: %s", r.body)
		}
	}

	s, err := e.mcp(tok.Secret)
	if err != nil {
		t.Fatal(err)
	}
	tools, err := s.ListTools(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, tl := range tools.Tools {
		if !slices.Contains([]string{"create_scene", "update_scene", "create_collection", "rename_scene", "move_scene", "whoami", "add_elements", "update_elements", "remove_elements", "trash_scene", "restore_scene", "update_document"}, tl.Name) {
			t.Errorf("a write token sees %s", tl.Name)
		}
	}
	if res, err := s.CallTool(context.Background(), &mcp.CallToolParams{Name: "apply_diff", Arguments: map[string]any{
		"id": id, "edits": []codeEdit{{"a", "a"}}}}); err == nil && !res.IsError {
		t.Error("apply_diff ran without the read scope")
	}
	for name, args := range map[string]map[string]any{
		"create_scene": {"title": "x", "code": "a\n"}, "update_scene": {"id": id, "code": "b\n"},
	} {
		text, failed := e.call(s, name, args, nil)
		if failed {
			t.Fatalf("%s: %s", name, text)
		}
		noCode(name, []byte(text))
	}
	// The trash answers with the summary of the drawing, never its code.
	for _, name := range []string{"trash_scene", "restore_scene"} {
		text, failed := e.call(s, name, map[string]any{"id": id}, nil)
		if failed {
			t.Fatalf("%s: %s", name, text)
		}
		noCode(name, []byte(text))
	}
}

func TestAgentLimits(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	big := strings.Repeat("x", maxAgentBody)
	e.want(e.agent("POST", "/api/v1/scenes", tok.Secret, map[string]any{"title": "x", "code": big}), 413)
	e.want(e.do("POST", "/mcp", "", map[string]any{"jsonrpc": "2.0", "id": 1, "method": big}, "Authorization", "Bearer "+tok.Secret,
		"Content-Type", "application/json", "Accept", "application/json, text/event-stream"), 413)
	e.want(e.agent("POST", "/api/v1/scenes", tok.Secret, map[string]any{"title": "x", "code": strings.Repeat("x", 90_000)}), 422)

	// A revoked token hammering away does not use up its owner's calls.
	dead := e.token(editor, "read")
	e.want(e.do("DELETE", "/api/tokens/"+dead.Token.ID, editor, nil), 204)
	for range agentBurst + 5 {
		e.want(e.agent("GET", "/api/v1/me", dead.Secret, nil), 401)
	}
	// A second token of the same person shares the allowance.
	second, limited := e.token(editor, "read"), 0
	for i := range 2 * agentBurst {
		secret := tok.Secret
		if i%2 == 1 {
			secret = second.Secret
		}
		if r := e.agent("GET", "/api/v1/me", secret, nil); r.status == 429 {
			limited++
		} else if r.status != 200 {
			t.Fatalf("status %d", r.status)
		}
	}
	if limited == 0 {
		t.Fatal("never limited")
	}
	e.want(e.agent("GET", "/api/v1/me", e.token(admin, "read").Secret, nil), 200)
}

// The people of a workspace share an allowance on top of each one's; another workspace has its own.
func TestAgentLimitOfTheWorkspace(t *testing.T) {
	e, _, b := twoTenants(t)
	e.sql(`INSERT INTO memberships (workspace_id, user_id, role) SELECT $1, id, 'editor' FROM users WHERE email = $2`, b, alice)
	e.srv.forgetUsers()
	mint := func(who, slug string) tokenResp {
		var tok tokenResp
		e.want(e.do("POST", "/api/w/"+slug+"/tokens", who, map[string]any{"name": "a", "scopes": []string{"read"}}), 201).json(t, &tok)
		return tok
	}
	bobs, alices, elsewhere, gone := mint(bob, "vizinho"), mint(alice, "vizinho"), mint(alice, "oute"), mint(bob, "vizinho")
	e.want(e.do("DELETE", "/api/w/vizinho/tokens/"+gone.Token.ID, bob, nil), 204)
	now := time.Now()
	reset := func(perPerson, perSpace int) {
		e.srv.agentLimit, e.srv.agentSpaceLimit = newLimiter(60, perPerson), newLimiter(60, perSpace)
		e.srv.agentLimit.now = func() time.Time { return now }
		e.srv.agentSpaceLimit.now = e.srv.agentLimit.now
	}
	me := func(tok tokenResp) int { return e.agent("GET", "/api/v1/me", tok.Secret, nil).status }

	reset(3, 4)
	// A dead token takes nothing from the workspace.
	for range 3 {
		if got := me(gone); got != 401 {
			t.Fatalf("a revoked token = %d", got)
		}
	}
	// Bob goes past his own: what is refused him is not taken from the others.
	for i, want := range []int{200, 200, 200, 429, 429, 429} {
		if got := me(bobs); got != want {
			t.Errorf("bob's call %d = %d, want %d", i, got, want)
		}
	}
	if got := me(alices); got != 200 {
		t.Errorf("alice's first = %d", got)
	}
	r := e.agent("GET", "/api/v1/me", alices.Secret, nil)
	if r.status != 429 || r.header.Get("Retry-After") == "" {
		t.Errorf("past the workspace's = %d, Retry-After %q", r.status, r.header.Get("Retry-After"))
	}
	if got := me(elsewhere); got != 200 {
		t.Errorf("alice in the other workspace = %d", got)
	}

	// The calls of a batch count one by one here too.
	reset(100, 2)
	call := `{"jsonrpc":"2.0","id":%d,"method":"tools/call","params":{"name":"list_scenes","arguments":{}}}`
	batch := "[" + fmt.Sprintf(call, 1) + "," + fmt.Sprintf(call, 2) + "," + fmt.Sprintf(call, 3) + "," + fmt.Sprintf(call, 4) + "]"
	r = e.do("POST", "/mcp", "", []byte(batch), "Authorization", "Bearer "+bobs.Secret, "Content-Type", "application/json", "Accept", "application/json, text/event-stream", "MCP-Protocol-Version", "2025-03-26")
	if n := strings.Count(string(r.body), "rate limit exceeded"); n != 2 {
		t.Errorf("%d of 4 calls of a batch refused, want 2: %d %.300s", n, r.status, r.body)
	}
}

func TestLimiter(t *testing.T) {
	now := time.Unix(1000, 0)
	l := newLimiter(60, 2)
	l.now = func() time.Time { return now }
	if !l.allow("a") || !l.allow("a") || l.allow("a") || !l.allow("b") {
		t.Fatal("burst of two per key")
	}
	now = now.Add(1500 * time.Millisecond)
	if !l.allow("a") || l.allow("a") {
		t.Fatal("one more after a second")
	}
	for i := range 1000 {
		l.allow(fmt.Sprint(i))
	}
	now = now.Add(time.Hour)
	l.allow("z")
	if len(l.buckets) != 1 {
		t.Fatalf("%d buckets kept", len(l.buckets))
	}
}

func TestCodeEdits(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	id := e.create(tok, "aa \"X\"\nbb \"X\"\n").ID
	blank := e.create(tok, "").ID
	edit := func(id string, edits ...codeEdit) resp {
		return e.agent("POST", "/api/v1/scenes/"+id+"/code/edits", tok.Secret, map[string]any{"edits": edits})
	}
	for name, c := range map[string]struct {
		r    resp
		want int
	}{
		"none": {edit(id), 400}, "empty old": {edit(id, codeEdit{"", "x"}), 400},
		"twice": {edit(id, codeEdit{`"X"`, "x"}), 422}, "missing": {edit(id, codeEdit{"zz", "x"}), 422},
		// The first edit is fine, but nothing is kept when the second fails.
		"second fails": {edit(id, codeEdit{"aa", "cc"}, codeEdit{"zz", "x"}), 422},
		"too large":    {edit(id, codeEdit{"aa", strings.Repeat("y", 90_000)}), 413},
		"no code yet":  {edit(blank, codeEdit{"a", "b"}), 422},
		"no code sent": {e.agent("PUT", "/api/v1/scenes/"+id+"/code", tok.Secret, map[string]any{}), 400},
		"not JSON":     {e.agent("PUT", "/api/v1/scenes/"+id+"/code", tok.Secret, []byte("{")), 400},
	} {
		if c.r.status != c.want {
			t.Errorf("%s: %d, want %d: %s", name, c.r.status, c.want, c.r.body)
		}
	}
	var d sceneRead
	e.want(e.agent("GET", "/api/v1/scenes/"+id, tok.Secret, nil), 200).json(t, &d)
	if d.Code != "aa \"X\"\nbb \"X\"\n" || d.Version != 0 {
		t.Fatalf("a refused edit left a mark: %+v", d)
	}
	e.want(edit(id, codeEdit{"aa", "cc"}, codeEdit{"cc", "dd"}), 200).json(t, &d)
	if d.Code != "dd \"X\"\nbb \"X\"\n" {
		t.Fatalf("code = %q", d.Code)
	}
	var bad struct{ Problems []struct{ Line int } }
	e.want(e.agent("PUT", "/api/v1/scenes/"+id+"/code", tok.Secret, map[string]any{"code": "a\na > z\n"}), 422).json(t, &bad)
	if len(bad.Problems) == 0 || bad.Problems[0].Line != 2 {
		t.Fatalf("problems = %+v", bad)
	}
}

// apply_diff shares its rules with edit_document (#519) and answers what it always did in these
// cases: the first edit that fails names the refusal, in order. The one change is an old that
// overlaps itself, now counted (TestAnOldThatOverlapsItselfOccursMoreThanOnce).
func TestCodeEditRefusalsAreThoseOfAlways(t *testing.T) {
	e := setup(t)
	e.srv.agentLimit = newLimiter(6000, 1000)
	tok := e.token(editor, "read", "write")
	id := e.create(tok, "aa\n").ID
	blank := e.create(tok, "").ID
	for name, c := range map[string]struct {
		id     string
		edits  []codeEdit
		status int
		says   string
	}{
		"none":                  {id, nil, 400, `"send from 1 to 100 edits"`},
		"empty old":             {id, []codeEdit{{"", "x"}}, 400, `"edit 1: old is empty"`},
		"missing, then empty":   {id, []codeEdit{{"zz", "x"}, {"", "x"}}, 422, `"edit 1: old is not in the code; nothing was changed"`},
		"empty, on no code yet": {blank, []codeEdit{{"", "x"}}, 422, `"this drawing has no code yet: send the whole code instead"`},
		"too large":             {id, []codeEdit{{"aa", strings.Repeat("y", 90_000)}}, 413, `"the code became too large"`},
	} {
		r := e.agent("POST", "/api/v1/scenes/"+c.id+"/code/edits", tok.Secret, map[string]any{"edits": c.edits})
		if r.status != c.status || strings.TrimSpace(string(r.body)) != `{"error":`+c.says+`}` {
			t.Errorf("%s = %d %s, want %d %s", name, r.status, r.body, c.status, c.says)
		}
	}
}

// Agents that change the same drawing at once do not lose each other's edits.
func TestConcurrentEdits(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	id := e.create(tok, "a \"um\"\nb \"dois\"\n").ID
	var wg sync.WaitGroup
	for _, ed := range []codeEdit{{"um", "UM"}, {"dois", "DOIS"}} {
		wg.Go(func() {
			if r := e.agent("POST", "/api/v1/scenes/"+id+"/code/edits", tok.Secret, map[string]any{"edits": []codeEdit{ed}}); r.status != 200 {
				t.Errorf("%d %s", r.status, r.body)
			}
		})
	}
	wg.Wait()
	var d sceneRead
	e.want(e.agent("GET", "/api/v1/scenes/"+id, tok.Secret, nil), 200).json(t, &d)
	if d.Code != "a \"UM\"\nb \"DOIS\"\n" {
		t.Fatalf("code = %q", d.Code)
	}
}

func TestAgentExportCommentsAndTrash(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write", "comment")
	id := e.create(tok, diagram).ID
	base := "/api/v1/scenes/" + id
	// Something drawn by hand, a slide and an image whose upload never arrived.
	e.want(e.do("PUT", "/api/scenes/"+id+"/content", editor, map[string]any{
		"appState": map[string]any{"viewBackgroundColor": "#fafafa"},
		"elements": []any{
			map[string]any{"id": "s1", "type": "frame", "name": "Um", "x": 0, "y": 0, "width": 10, "height": 10, "version": 1, "versionNonce": 1},
			map[string]any{"id": "gone", "type": "ellipse", "x": 0, "y": 0, "width": 10, "height": 10, "version": 1, "versionNonce": 1, "isDeleted": true},
			map[string]any{"id": "img", "type": "image", "fileId": "never", "x": 0, "y": 0, "width": 10, "height": 10, "version": 1, "versionNonce": 1},
		},
	}), 200)
	e.want(e.do("PATCH", "/api/scenes/"+id, editor, map[string]any{"slideOrder": []string{"nope", "s1"}}), 204)

	if r := e.want(e.agent("GET", base+"/export", tok.Secret, nil), 200); !strings.Contains(string(r.body), `fill="#fafafa"`) {
		t.Fatalf("svg without the page colour: %.200s", r.body)
	}
	draw := e.want(e.agent("GET", base+"/export?format=draw", tok.Secret, nil), 200)
	doc, err := scene.Decode(draw.body)
	if err != nil {
		t.Fatal(err)
	}
	if len(doc.Files) != 1 || !slices.Equal(doc.Slides, []string{"s1"}) || strings.Contains(string(draw.body), `"gone"`) || !slices.Equal(scene.SlideOrder(doc.Elements), []string{"s1"}) {
		t.Fatalf("draw: %d files, slides %v", len(doc.Files), doc.Slides)
	}
	if _, err := scene.Import(e.want(e.agent("GET", base+"/export?format=excalidraw", tok.Secret, nil), 200).body); err != nil {
		t.Fatal(err)
	}
	// A format the server does not make; the PNG has its own test (agent_png_test.go).
	e.want(e.agent("GET", base+"/export?format=jpeg", tok.Secret, nil), 400)

	var first, reply store.Comment
	e.want(e.agent("POST", base+"/comments", tok.Secret, map[string]any{"body": "oi"}), 201).json(t, &first)
	e.want(e.agent("POST", base+"/comments", tok.Secret, map[string]any{"body": "resposta", "threadId": first.ID, "x": 3, "y": 4}), 201).json(t, &reply)
	if reply.X != 3 || reply.Y != 4 || *reply.ThreadID != first.ID {
		t.Fatalf("reply = %+v", reply)
	}
	e.want(e.agent("POST", base+"/comments", tok.Secret, map[string]any{"body": " "}), 400)
	e.want(e.agent("POST", base+"/comments", tok.Secret, map[string]any{"body": "x", "node": "nope"}), 422)
	var list []store.Comment
	e.want(e.agent("GET", base+"/comments", tok.Secret, nil), 200).json(t, &list)
	if len(list) != 2 {
		t.Fatalf("%d comments", len(list))
	}
	e.want(e.agent("POST", "/api/v1/collections", tok.Secret, map[string]any{"name": "C"}), 201)
	e.want(e.agent("GET", "/api/v1/collections", tok.Secret, nil), 200)
	e.want(e.agent("POST", "/api/v1/scenes", tok.Secret, map[string]any{"collectionId": store.NewID()}), 404)

	// Agents do not reach what is in the trash.
	e.want(e.do("DELETE", "/api/scenes/"+id, editor, nil), 204)
	for _, tg := range [][2]string{{"GET", ""}, {"GET", "/export"}, {"GET", "/comments"}, {"POST", "/comments"}, {"PUT", "/code"}} {
		if r := e.agent(tg[0], base+tg[1], tok.Secret, map[string]any{"body": "x", "code": "a\n"}); r.status != 404 {
			t.Errorf("%s %s on a trashed drawing: %d", tg[0], tg[1], r.status)
		}
	}
}

func TestDrawingTooLargeForCode(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	id := e.create(tok, "a\n").ID
	e.want(e.do("PUT", "/api/scenes/"+id+"/content", editor, map[string]any{"elements": []any{
		map[string]any{"id": "big", "type": "text", "text": strings.Repeat("x", maxCodeInput), "version": 1, "versionNonce": 1},
	}}), 200)
	e.want(e.agent("GET", "/api/v1/scenes/"+id, tok.Secret, nil), 413)
	e.want(e.agent("PUT", "/api/v1/scenes/"+id+"/code", tok.Secret, map[string]any{"code": "b\n"}), 413)
}

// The change is redone over what was saved meanwhile, a few times, and only when the
// caller did not name a version.
func TestRewriteOverANewerVersion(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	id := e.create(tok, "a\n").ID
	c := &agentCall{token: tok.Token, user: store.User{ID: tok.Token.UserID, Name: "ed", Role: "editor"}}
	// Past the gate, which is what puts the workspace of the token in the context.
	ctx, touched := store.WithWorkspace(context.Background(), e.srv.first), 0
	touch := func(times int) codeChange {
		touched = 0
		return func(func() (string, error)) (string, error) {
			if touched < times {
				touched++
				el := fmt.Sprintf(`{"id":"h%d-%d","type":"ellipse","version":1,"versionNonce":1}`, times, touched)
				if _, err := e.first().SaveContent(ctx, id, store.ContentSave{Elements: []json.RawMessage{json.RawMessage(el)}}); err != nil {
					t.Fatal(err)
				}
			}
			return "b\n", nil
		}
	}
	if d, err := e.srv.agentRewrite(ctx, c, id, nil, touch(2)); err != nil || *d.Code != "b\n" {
		t.Fatalf("%+v, %v", d, err)
	}
	if _, err := e.srv.agentRewrite(ctx, c, id, nil, touch(saveAttempts)); !errors.Is(err, store.ErrConflict) {
		t.Fatalf("err = %v, want a conflict after %d attempts", err, saveAttempts)
	}
	sc, _ := e.first().GetScene(ctx, id)
	if _, err := e.srv.agentRewrite(ctx, c, id, &sc.Version, touch(1)); !errors.Is(err, store.ErrConflict) || touched != 1 {
		t.Fatalf("err = %v after %d, want a conflict at once", err, touched)
	}
}

func TestAgentErrors(t *testing.T) {
	s := &Server{log: slog.New(slog.DiscardHandler)}
	for _, c := range []struct {
		err  error
		want int
	}{
		{dsl.ErrBusy, 503}, {dsl.ErrTimeout, 422}, {dsl.ErrTooHeavy, 422}, {dsl.ErrUnavailable, 500}, {store.ErrConflict, 409},
		{store.ErrNotFound, 404}, {errors.New("password=x"), 500}, {&dsl.InvalidError{}, 422},
	} {
		if e := s.agentErr(c.err); e.status != c.want || strings.Contains(e.msg, "password") {
			t.Errorf("%v: %d %q", c.err, e.status, e.msg)
		}
	}
}

func TestBusyAndBrokenLanguage(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	s, err := e.mcp(tok.Secret)
	if err != nil {
		t.Fatal(err)
	}
	e.srv.dsl = dsl.New([]byte(`globalThis.drawApply = () => { for (;;); }`), 1, 50*time.Millisecond)
	e.want(e.agent("POST", "/api/v1/scenes", tok.Secret, map[string]any{"code": "a"}), 422)
	// A panic inside a tool is an error for the agent, not the end of the server.
	e.srv.dsl = nil
	if text, failed := e.call(s, "create_scene", map[string]any{"title": "x", "code": "a"}, nil); !failed || text != "internal error" {
		t.Fatalf("%v %q", failed, text)
	}
	e.want(e.agent("GET", "/api/v1/me", tok.Secret, nil), 200)
}

func TestExportOfLargeImages(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	s, err := e.mcp(tok.Secret)
	if err != nil {
		t.Fatal(err)
	}
	id := e.create(tok, "").ID
	add := func(file string, size int) {
		e.want(e.do("PUT", "/api/scenes/"+id+"/files/"+file, editor, append([]byte("\x89PNG\r\n\x1a\n"), make([]byte, size-8)...), "Content-Type", "image/png"), 204)
		e.want(e.do("PUT", "/api/scenes/"+id+"/content", editor, map[string]any{"elements": []any{
			map[string]any{"id": file, "type": "image", "fileId": file, "x": 0, "y": 0, "width": 9, "height": 9, "version": 1, "versionNonce": 1},
		}}), 200)
	}
	add("one", 11<<20)
	e.want(e.agent("GET", "/api/v1/scenes/"+id+"/export", tok.Secret, nil), 200)
	if text, failed := e.call(s, "export_image", map[string]any{"id": id}, nil); !failed || !strings.Contains(text, "/api/v1/scenes/"+id) {
		t.Fatalf("%v %.200s", failed, text)
	}
	add("two", 11<<20)
	e.want(e.agent("GET", "/api/v1/scenes/"+id+"/export", tok.Secret, nil), 413)
}

func TestPruneCalls(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read")
	e.want(e.agent("GET", "/api/v1/me", tok.Secret, nil), 200)
	e.want(e.agent("GET", "/api/v1/me", tok.Secret, nil), 200)
	e.sql(`UPDATE api_calls SET at = now() - interval '100 days' WHERE id = (SELECT min(id) FROM api_calls)`)
	n, err := e.first().PruneCalls(context.Background(), 90*24*time.Hour)
	if err != nil || n != 1 {
		t.Fatalf("pruned %d, %v", n, err)
	}
}

// openapi.json lists exactly the routes there are.
func TestOpenAPIMatchesRoutes(t *testing.T) {
	var doc struct {
		Paths map[string]map[string]json.RawMessage `json:"paths"`
	}
	if err := json.Unmarshal(openAPI, &doc); err != nil {
		t.Fatal(err)
	}
	var documented, real []string
	for path, ops := range doc.Paths {
		for method := range ops {
			if method != "parameters" {
				documented = append(documented, strings.ToUpper(method)+" "+path)
			}
		}
	}
	for _, rt := range (&Server{}).agentRoutes() {
		real = append(real, rt.method+" "+rt.path)
	}
	slices.Sort(documented)
	slices.Sort(real)
	if !slices.Equal(documented, real) {
		t.Fatalf("documented:\n%s\nreal:\n%s", strings.Join(documented, "\n"), strings.Join(real, "\n"))
	}
}
