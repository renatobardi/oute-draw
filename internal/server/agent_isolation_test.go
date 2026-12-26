package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
)

// A token with every scope, and the ids of the neighbour, through every route and every tool
// that takes one, as the server registered them: the answer is that of an id nobody has, and
// the neighbour's rows stay as they were. A new route or tool is walked without anybody
// remembering to. The review answers here that there is no AI; the next test has one.
func TestATokenReachesNothingOfAnotherWorkspace(t *testing.T) {
	e, _, b := twoTenants(t)
	t.Run("pasted", func(t *testing.T) {
		e.t = t
		neighbourIsOutOfReach(t, e, b, e.token(alice, "read", "write", "comment", "delete"))
	})
	// A connection made by OAuth (#366) is one more credential of the same door.
	t.Run("oauth", func(t *testing.T) {
		e.t = t
		e.srv.agentLimit = newLimiter(agentPerMinute, agentBurst) // the walk above spent alice's
		neighbourIsOutOfReach(t, e, b, tokenResp{Secret: e.connect(alice, "oute", "read", "write", "comment", "delete").Access})
	})
}

func neighbourIsOutOfReach(t *testing.T, e *env, b string, tok tokenResp) {
	conn := testConn(t)
	before := snapshot(t, conn, b)

	// The same request about the neighbour's thing (n = 2) and about one that does not exist.
	args := func(n int) map[string]any {
		return map[string]any{
			"id": seedID(n, 3), "collectionId": seedID(n, 2), "collection": seedID(n, 2), "threadId": seedID(n, 6), "nodeId": "a",
			"title": "intruso", "name": "intruso", "code": "a\n", "body": "intruso", "text": "intruso", "format": "svg",
			"edits":    []codeEdit{{"a", "b"}},
			"elements": []any{map[string]any{"id": "intruso", "type": "text", "x": 1, "y": 1, "text": "intruso"}}, "ids": []string{"a"},
		}
	}
	const nobody = 77
	same := func(what, theirs, none string) {
		t.Helper()
		if strings.ReplaceAll(theirs, seedID(2, 3), seedID(nobody, 3)) != none {
			t.Errorf("%s tells the neighbour's id from one that does not exist:\n%.300s\n%.300s", what, theirs, none)
		}
		for _, mark := range neighbourMarks() {
			if mark != seedID(2, 3) && strings.Contains(theirs, mark) {
				t.Errorf("%s answered with %q, which is the neighbour's: %.300s", what, mark, theirs)
			}
		}
	}

	walked := 0
	for _, rt := range e.srv.agentRoutes() {
		if !strings.Contains(rt.path, "{") {
			continue
		}
		ask := func(n int) resp {
			_, path := fill(t, rt.method+" "+rt.path, "", n)
			if rt.method == "GET" {
				return e.agent(rt.method, path, tok.Secret, nil)
			}
			body := args(n)
			if strings.Contains(rt.path, "/elements") {
				// These refuse a key they do not know before looking for the drawing.
				key := map[bool]string{true: "ids", false: "elements"}[strings.HasSuffix(rt.path, "/remove")]
				body = map[string]any{key: body[key]}
			}
			return e.agent(rt.method, path, tok.Secret, body)
		}
		theirs, none := ask(2), ask(nobody)
		// 501 is the server saying it has no AI configured, before it looks at anything.
		if theirs.status != http.StatusNotFound && !(theirs.status == http.StatusNotImplemented && strings.HasSuffix(rt.path, "/review")) {
			t.Errorf("%s %s = %d, want 404; %.200s", rt.method, rt.path, theirs.status, theirs.body)
		}
		same(rt.method+" "+rt.path, fmt.Sprint(theirs.status, string(theirs.body)), fmt.Sprint(none.status, string(none.body)))
		walked++
	}
	if walked < 7 {
		t.Errorf("walked %d routes: it proves little", walked)
	}
	e.srv.agentLimit = newLimiter(agentPerMinute, agentBurst) // two calls a route spent it

	s, err := e.mcp(tok.Secret)
	if err != nil {
		t.Fatal(err)
	}
	tools, err := s.ListTools(t.Context(), nil)
	if err != nil {
		t.Fatal(err)
	}
	walked = 0
	for _, tool := range tools.Tools {
		var schema struct {
			Properties map[string]any `json:"properties"`
			Required   []string       `json:"required"`
		}
		raw, _ := json.Marshal(tool.InputSchema)
		if err := json.Unmarshal(raw, &schema); err != nil {
			t.Fatal(err)
		}
		if schema.Properties["id"] == nil {
			continue
		}
		ask := func(n int) (string, bool) {
			given, all := map[string]any{}, args(n)
			for name := range schema.Properties {
				if v, ok := all[name]; ok {
					given[name] = v
				}
			}
			for _, name := range schema.Required {
				if given[name] == nil {
					t.Fatalf("%s requires %q. Teach args.", tool.Name, name)
				}
			}
			return e.call(s, tool.Name, given, nil)
		}
		theirs, failed := ask(2)
		none, _ := ask(nobody)
		if !failed {
			t.Errorf("%s worked on the neighbour's drawing: %.200s", tool.Name, theirs)
		}
		same(tool.Name, theirs, none)
		walked++
	}
	if walked < 7 {
		t.Errorf("walked %d tools: it proves little", walked)
	}
	// A collection of the neighbour takes no drawing, and lists none.
	if r := e.agent("POST", "/api/v1/scenes", tok.Secret, args(2)); r.status != http.StatusNotFound && r.status != http.StatusBadRequest {
		t.Errorf("a drawing in the neighbour's collection = %d %.200s", r.status, r.body)
	}
	if r := e.agent("GET", "/api/v1/scenes?collection="+seedID(2, 2), tok.Secret, nil); strings.TrimSpace(string(r.body)) != "[]" {
		t.Errorf("listing by the neighbour's collection = %d %.200s", r.status, r.body)
	}

	after := snapshot(t, conn, b)
	for _, table := range scopedTables {
		if before[table] != after[table] {
			t.Errorf("%s: the neighbour's rows changed", table)
		}
	}
}

// The review with the AI on: the drawing of another workspace is not found, the model is not
// called and nothing is written on it.
func TestTheReviewReachesNoDrawingOfAnotherWorkspace(t *testing.T) {
	e := withAI(t, true, false)
	id := e.referenceScene()
	other := e.workspaceOf("vizinho", person)
	var tok tokenResp
	e.want(e.do("POST", "/api/w/vizinho/tokens", person, map[string]any{"name": "agente", "scopes": []string{"read", "write", "comment"}}), 201).json(t, &tok)
	if tok.Token.ID == "" || other == e.srv.first {
		t.Fatal("no token of another workspace")
	}
	calls := len(e.fake.calls())
	e.want(e.agent("POST", "/api/v1/scenes/"+id+"/review", tok.Secret, nil), 404)
	s, err := e.mcp(tok.Secret)
	if err != nil {
		t.Fatal(err)
	}
	if text, failed := e.call(s, "review_scene", map[string]any{"id": id}, nil); !failed || !strings.Contains(text, "not found") {
		t.Errorf("review_scene: %v %s", failed, text)
	}
	if n := len(e.comments(id)); n != 0 || len(e.fake.calls()) != calls {
		t.Errorf("%d comments, %d calls to the model", n, len(e.fake.calls())-calls)
	}
}
