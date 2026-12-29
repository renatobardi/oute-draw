package server

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/renatobardi/oute-draw/internal/dsl"
)

// edited is an answer to edit_scene as a client with the read scope sees it.
type edited struct {
	sceneRead
	Ids     *sceneIds   `json:"ids"`
	Changes dsl.Preview `json:"changes"`
}

type ops = []map[string]any

// editDoor is one way to the same edit: the REST route or the MCP tool. status is 0 over MCP,
// which says no more than that it failed.
type editDoor struct {
	name string
	run  func(id string, ops ops, version *int64) (out edited, status int, text string)
}

func (e *env) doors(tok tokenResp) []editDoor {
	e.t.Helper()
	s, err := e.mcp(tok.Secret)
	if err != nil {
		e.t.Fatal(err)
	}
	return []editDoor{
		{"REST", func(id string, o ops, version *int64) (out edited, status int, text string) {
			r := e.agent("POST", "/api/v1/scenes/"+id+"/code/ops", tok.Secret, map[string]any{"ops": o, "version": version})
			if r.status == http.StatusOK {
				r.json(e.t, &out)
				return out, r.status, string(r.body)
			}
			var refused struct{ Error string }
			r.json(e.t, &refused)
			return out, r.status, refused.Error
		}},
		{"MCP", func(id string, o ops, version *int64) (out edited, status int, text string) {
			args := map[string]any{"id": id, "ops": o}
			if version != nil {
				args["version"] = *version
			}
			text, failed := e.call(s, "edit_scene", args, &out)
			if failed {
				return out, 0, text
			}
			return out, http.StatusOK, text
		}},
	}
}

func (e *env) read(tok tokenResp, id string) sceneRead {
	e.t.Helper()
	var d sceneRead
	e.want(e.agent("GET", "/api/v1/scenes/"+id, tok.Secret, nil), 200).json(e.t, &d)
	return d
}

func groupIDOf(ids *sceneIds, name string) string {
	for _, g := range ids.Groups {
		if g.Name == name {
			return g.ID
		}
	}
	return ""
}

// The nine operations, on each door: the second half of the list undoes the first.
func TestEditSceneRunsTheNineOperationsOnBothDoors(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	for _, d := range e.doors(tok) {
		t.Run(d.name, func(t *testing.T) {
			id := e.create(tok, diagram).ID
			before := e.read(tok, id)

			// get_scene says what can be cited.
			var ids struct {
				Ids *sceneIds `json:"ids"`
			}
			e.want(e.agent("GET", "/api/v1/scenes/"+id, tok.Secret, nil), 200).json(t, &ids)
			if ids.Ids == nil || len(ids.Ids.Nodes) != 2 || len(ids.Ids.Groups) != 1 || len(ids.Ids.Edges) != 1 ||
				ids.Ids.Groups[0].ID != "g1" || ids.Ids.Groups[0].Name != "Servidor" ||
				ids.Ids.Nodes[1].ID != "api" || ids.Ids.Nodes[1].Group == nil || *ids.Ids.Nodes[1].Group != "g1" ||
				ids.Ids.Edges[0].From != "web" || ids.Ids.Edges[0].Label != "HTTPS" {
				t.Fatalf("ids = %+v", ids.Ids)
			}

			// add_node, add_edge, add_group, update_node, update_edge, update_group.
			out, status, text := d.run(id, ops{
				{"op": "add_node", "id": "cache", "label": "Cache", "icon": "banco", "role": "dados"},
				{"op": "add_edge", "from": "api", "to": "cache", "label": "GET"},
				{"op": "add_group", "id": "dados", "name": "Dados", "role": "dados"},
				{"op": "update_node", "id": "cache", "group": "dados"},
				{"op": "update_node", "id": "api", "label": "API v2", "caption": "Go"},
				{"op": "update_edge", "from": "web", "to": "api", "async": true, "label": nil},
				{"op": "update_group", "id": "g1", "name": "Serviços"},
			}, &before.Version)
			if status != http.StatusOK {
				t.Fatalf("%d %s", status, text)
			}
			if out.Version != before.Version+1 {
				t.Errorf("version %d after %d", out.Version, before.Version)
			}
			for _, want := range []string{`cache "Cache" [icone: banco, papel: dados]`, `api "API v2"`, "web --> api", "api > cache : GET", `grupo "Serviços"`, `grupo "Dados" papel: dados`} {
				if !strings.Contains(out.Code, want) {
					t.Errorf("code lacks %q:\n%s", want, out.Code)
				}
			}
			if strings.Contains(out.Code, "HTTPS") {
				t.Errorf("the label cleared with null is still there:\n%s", out.Code)
			}
			if len(out.Changes.Added) != 3 || len(out.Changes.Changed) < 3 || len(out.Changes.Removed) != 0 {
				t.Errorf("changes = %+v", out.Changes)
			}
			if out.Ids == nil || len(out.Ids.Nodes) != 3 || groupIDOf(out.Ids, "Dados") != "g2" || len(out.Ids.Edges) != 2 {
				t.Fatalf("ids after = %+v", out.Ids)
			}
			// What the drawing says now is what the answer says.
			if now := e.read(tok, id); now.Code != out.Code || now.Version != out.Version {
				t.Errorf("stored %d\n%s\nanswered %d\n%s", now.Version, now.Code, out.Version, out.Code)
			}

			// remove_edge, remove_node (and its edges), remove_group (what was inside goes up).
			out, status, text = d.run(id, ops{
				{"op": "remove_edge", "from": "api", "to": "cache"},
				{"op": "remove_node", "id": "cache"},
				{"op": "remove_group", "id": "g1"},
			}, &out.Version)
			if status != http.StatusOK {
				t.Fatalf("%d %s", status, text)
			}
			if strings.Contains(out.Code, "cache") || strings.Contains(out.Code, "Serviços") || !strings.Contains(out.Code, `api "API v2"`) || !strings.Contains(out.Code, "web --> api") {
				t.Errorf("code:\n%s", out.Code)
			}
			if len(out.Changes.Removed) < 3 || out.Ids == nil || len(out.Ids.Nodes) != 2 || len(out.Ids.Groups) != 1 || out.Ids.Groups[0].Name != "Dados" || out.Ids.Groups[0].ID != "g1" {
				t.Errorf("after the removals: %+v, ids %+v", out.Changes, out.Ids)
			}
			if api := out.Ids.Nodes[1]; api.ID != "api" || api.Group != nil {
				t.Errorf("api should have come up to the top: %+v", api)
			}
		})
	}
}

// One operation that does not hold refuses all of them, says which and why, and keeps the drawing.
func TestEditSceneRefusesAllAndSaysWhich(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	for _, d := range e.doors(tok) {
		t.Run(d.name, func(t *testing.T) {
			id := e.create(tok, diagram).ID
			before := e.read(tok, id)
			for name, c := range map[string]struct {
				ops  ops
				want []string
			}{
				"a node that is not there":  {ops{{"op": "add_node", "id": "novo"}, {"op": "update_node", "id": "nada", "label": "x"}}, []string{"Operação 2", `"nada"`, "não existe"}},
				"an edge that is not there": {ops{{"op": "remove_edge", "from": "api", "to": "web"}}, []string{"Operação 1", "não há ligação"}},
				"a node that is taken":      {ops{{"op": "add_node", "id": "api"}}, []string{"Operação 1", "já existe"}},
				"an unknown operation":      {ops{{"op": "drop_everything"}}, []string{"Operação 1", "add_node"}},
				"a field it does not have":  {ops{{"op": "remove_node", "id": "api", "force": true}}, []string{"Operação 1", `"force"`}},
				"a wrong type":              {ops{{"op": "add_edge", "from": "web", "to": "api", "async": "yes"}}, []string{"Operação 1", `"async"`}},
				"a group that is not there": {ops{{"op": "add_node", "id": "x", "group": "g9"}}, []string{"Operação 1", `"g9"`}},
				"nothing to change":         {ops{{"op": "update_node", "id": "api"}}, []string{"Operação 1", "não muda nada"}},
			} {
				_, status, text := d.run(id, c.ops, nil)
				if d.name == "REST" && status != http.StatusUnprocessableEntity {
					t.Errorf("%s: %d %s", name, status, text)
				}
				if d.name == "MCP" && status != 0 {
					t.Errorf("%s: worked: %s", name, text)
				}
				for _, w := range c.want {
					if !strings.Contains(text, w) {
						t.Errorf("%s: the refusal does not say %q: %s", name, w, text)
					}
				}
				if !strings.Contains(text, "nothing was changed") {
					t.Errorf("%s: the refusal does not say that nothing changed: %s", name, text)
				}
			}
			if after := e.read(tok, id); after.Code != before.Code || after.Version != before.Version {
				t.Fatalf("a refused edit left a mark: %+v", after)
			}
		})
	}
}

func TestEditSceneAnOldVersionIs409(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	for _, d := range e.doors(tok) {
		t.Run(d.name, func(t *testing.T) {
			id := e.create(tok, diagram).ID
			read := e.read(tok, id)
			// Somebody else changes the drawing after the read.
			e.want(e.agent("POST", "/api/v1/scenes/"+id+"/code/edits", tok.Secret, map[string]any{"edits": []codeEdit{{`"API"`, `"API 2"`}}}), 200)
			_, status, text := d.run(id, ops{{"op": "add_node", "id": "cache"}}, &read.Version)
			if d.name == "REST" && status != http.StatusConflict {
				t.Errorf("status %d: %s", status, text)
			}
			if d.name == "MCP" && (status != 0 || !strings.Contains(text, "changed meanwhile")) {
				t.Errorf("status %d: %s", status, text)
			}
			if now := e.read(tok, id); strings.Contains(now.Code, "cache") || now.Version != read.Version+1 {
				t.Fatalf("the old version wrote: %+v", now)
			}
			// With the version it has now, it goes in.
			now := e.read(tok, id)
			if _, status, text := d.run(id, ops{{"op": "add_node", "id": "cache"}}, &now.Version); status != http.StatusOK {
				t.Fatalf("%d %s", status, text)
			}
			// Without a version the edit is made over what was saved meanwhile.
			if _, status, text := d.run(id, ops{{"op": "add_node", "id": "fila"}}, nil); status != http.StatusOK {
				t.Fatalf("%d %s", status, text)
			}
		})
	}
}

// It takes both scopes, follows the role the person has now, and a drawing without code has nothing to edit.
func TestEditSceneScopesRoleAndEmptyDrawing(t *testing.T) {
	e := setup(t)
	one := ops{{"op": "add_node", "id": "cache"}}
	writer := e.token(editor, "write")
	reader := e.token(editor, "read")
	both := e.token(editor, "read", "write")
	id := e.create(both, diagram).ID
	path := "/api/v1/scenes/" + id + "/code/ops"

	e.want(e.agent("POST", path, writer.Secret, map[string]any{"ops": one}), 403)
	e.want(e.agent("POST", path, reader.Secret, map[string]any{"ops": one}), 403)
	for name, tok := range map[string]tokenResp{"write only": writer, "read only": reader} {
		_, offered := e.tools(tok.Secret)
		if offered["edit_scene"] != nil {
			t.Errorf("a token with %s is offered edit_scene", name)
		}
	}
	if _, offered := e.tools(both.Secret); offered["edit_scene"] == nil {
		t.Fatal("edit_scene is not offered to a token with read and write")
	} else if a := offered["edit_scene"].Annotations; a.ReadOnlyHint || a.DestructiveHint == nil || !*a.DestructiveHint {
		t.Errorf("edit_scene says it is harmless: %+v", a)
	}
	if now := e.read(both, id); now.Version != 0 {
		t.Fatalf("a refused call wrote: %+v", now)
	}

	var blank sceneRead
	e.want(e.agent("POST", "/api/v1/scenes", both.Secret, map[string]any{"title": "vazio"}), 201).json(t, &blank)
	e.want(e.agent("POST", "/api/v1/scenes/"+blank.ID+"/code/ops", both.Secret, map[string]any{"ops": one}), 422)

	// Losing the role takes the write scope away, and the edit with it.
	e.want(e.agent("POST", path, both.Secret, map[string]any{"ops": one}), 200)
	e.want(e.do("PATCH", "/api/users/"+both.Token.UserID, admin, map[string]string{"role": "viewer"}), 204)
	e.want(e.agent("POST", path, both.Secret, map[string]any{"ops": ops{{"op": "add_node", "id": "fila"}}}), 403)
	if _, offered := e.tools(both.Secret); offered["edit_scene"] != nil {
		t.Error("a viewer is offered edit_scene")
	}
	if now := e.read(both, id); strings.Contains(now.Code, "fila") {
		t.Fatalf("a viewer changed the drawing: %s", now.Code)
	}
}

// What the operations do not cite stays as it was, and so does what was drawn by hand.
func TestEditSceneLeavesWhatItDoesNotCite(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	code := `web "Site" [icone: globo, papel: externo, legenda: "público"]
grupo "Servidor" papel: servico {
  api "API" [icone: cubo]
  auth "Auth" [icone: escudo, papel: seguranca]
}
db "Postgres" [icone: banco, papel: dados]
web > api : HTTPS
api --> db : SQL
api > auth
`
	id := e.create(tok, code).ID
	e.want(e.agent("POST", "/api/v1/scenes/"+id+"/elements", tok.Secret, rawBody(`{"elements":`+wireframe+`}`)), 201)
	var ids struct{ Ids *sceneIds }
	e.want(e.agent("GET", "/api/v1/scenes/"+id, tok.Secret, nil), 200).json(t, &ids)
	byHand := func() map[string]string {
		out := map[string]string{}
		for _, raw := range e.canvas(id) {
			var el struct {
				ID   string          `json:"id"`
				Text string          `json:"text"`
				Data json.RawMessage `json:"customData"`
			}
			_ = json.Unmarshal(raw, &el)
			if !bytes.Contains(raw, []byte(`"dsl"`)) {
				out[el.ID] = string(raw)
			}
		}
		return out
	}
	hand := byHand()
	if len(hand) < 4 {
		t.Fatalf("the shapes drawn by hand are %d", len(hand))
	}
	out, status, text := e.doors(tok)[0].run(id, ops{{"op": "update_node", "id": "db", "label": "Postgres 17"}}, nil)
	if status != 200 {
		t.Fatalf("%d %s", status, text)
	}
	// Everything but the one node: the same ids, labels, icons, captions, roles, groups and edges.
	for _, keep := range []string{
		`web "Site" [icone: globo, legenda: "público", papel: externo]`, `grupo "Servidor" papel: servico {`,
		`api "API" [icone: cubo]`, `auth "Auth" [icone: escudo, papel: seguranca]`, `db "Postgres 17" [icone: banco, papel: dados]`,
		"web > api : HTTPS", "api --> db : SQL", "api > auth",
	} {
		if !strings.Contains(out.Code, keep) {
			t.Errorf("the edit lost %q:\n%s", keep, out.Code)
		}
	}
	if len(out.Changes.Added) != 0 || len(out.Changes.Removed) != 0 || len(out.Changes.Changed) != 1 || out.Changes.Changed[0].ID != "db" {
		t.Errorf("changes = %+v", out.Changes)
	}
	if after := byHand(); !slices.Equal(keysOf(after), keysOf(hand)) {
		t.Fatalf("shapes drawn by hand: %v, were %v", keysOf(after), keysOf(hand))
	} else {
		for k, v := range hand {
			if after[k] != v {
				t.Errorf("the hand-drawn %s changed:\n%s\n%s", k, v, after[k])
			}
		}
	}
	// A drawing that was changed meanwhile by hand and not through the code keeps that too.
	if got := e.read(tok, id); got.Code != out.Code {
		t.Errorf("code read back differs:\n%s\n%s", got.Code, out.Code)
	}
}

func keysOf(m map[string]string) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	slices.Sort(out)
	return out
}

// A label is text: one that tries to close its string and start another node adds that one node, with that text.
func TestEditSceneALabelIsOnlyText(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	id := e.create(tok, diagram).ID
	evil := `a" [icone: chave] // \ \" ${x} <script>`
	out, status, text := e.doors(tok)[0].run(id, ops{{"op": "add_node", "id": "novo", "label": evil}}, nil)
	if status != 200 {
		t.Fatalf("%d %s", status, text)
	}
	if out.Ids == nil || len(out.Ids.Nodes) != 3 || out.Ids.Nodes[2].ID != "novo" || out.Ids.Nodes[2].Label != evil {
		t.Fatalf("ids = %+v", out.Ids)
	}
	if len(out.Ids.Edges) != 1 || len(out.Ids.Groups) != 1 {
		t.Errorf("the label changed more than the node: %+v", out.Ids)
	}
}

// Hostile input: what the operations carry is whatever the caller wrote. Each case is refused
// with a status below 500, in a short answer, and the drawing stays as it was.
func TestEditSceneHostileInput(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	id := e.create(tok, diagram+`grupo "Dentro" {
  dentro "D"
}
`).ID
	before := e.read(tok, id)
	path := "/api/v1/scenes/" + id + "/code/ops"
	many := func(n int) ops {
		out := ops{}
		for i := range n {
			out = append(out, map[string]any{"op": "add_node", "id": fmt.Sprintf("n%d", i)})
		}
		return out
	}
	huge := strings.Repeat("x", 100_000)
	for name, c := range map[string]struct {
		body   any
		status int
	}{
		"51 operations":                 {map[string]any{"ops": many(51)}, 400},
		"no operations":                 {map[string]any{"ops": ops{}}, 400},
		"no ops key":                    {map[string]any{}, 400},
		"null operations":               {map[string]any{"ops": nil}, 400},
		"not JSON":                      {[]byte(`{"ops": [`), 400},
		"an operation that is a string": {[]byte(`{"ops": ["add_node"]}`), 400},
		"an id of 100,000 characters":   {map[string]any{"ops": ops{{"op": "remove_node", "id": huge}}}, 413},
		"an id of 81 characters":        {map[string]any{"ops": ops{{"op": "remove_node", "id": strings.Repeat("a", 81)}}}, 422},
		"a new id of 41 characters":     {map[string]any{"ops": ops{{"op": "add_node", "id": strings.Repeat("a", 41)}}}, 422},
		"a new id with markup":          {map[string]any{"ops": ops{{"op": "add_node", "id": "<img src=x onerror=alert(1)>"}}}, 422},
		"a label of 201 characters":     {map[string]any{"ops": ops{{"op": "add_node", "id": "a1", "label": strings.Repeat("l", 201)}}}, 422},
		"a label of 10,000 characters":  {map[string]any{"ops": ops{{"op": "add_node", "id": "a1", "label": strings.Repeat("l", 10_000)}}}, 422},
		"a label of 100,000 characters": {map[string]any{"ops": ops{{"op": "add_node", "id": "a1", "label": huge}}}, 413},
		"a label with a line break":     {map[string]any{"ops": ops{{"op": "add_node", "id": "a1", "label": "a\nb > c"}}}, 422},
		"a field name of 15,000":        {map[string]any{"ops": ops{{"op": "remove_node", "id": "api", strings.Repeat("k", 15_000): 1}}}, 422},
		"a group inside itself":         {map[string]any{"ops": ops{{"op": "update_group", "id": "g1", "parent": "g1"}}}, 422},
		"a group inside its own child":  {map[string]any{"ops": ops{{"op": "add_group", "id": "filho", "name": "F", "parent": "g1"}, {"op": "update_group", "id": "g1", "parent": "g3"}}}, 422},
		"nested too deep":               {map[string]any{"ops": nest(10)}, 422},
	} {
		start := time.Now()
		r := e.agent("POST", path, tok.Secret, c.body)
		if r.status != c.status {
			t.Errorf("%s: %d, want %d: %.300s", name, r.status, c.status, r.body)
		}
		if len(r.body) > 4000 {
			t.Errorf("%s: the answer is %d bytes", name, len(r.body))
		}
		if took := time.Since(start); took > 10*time.Second {
			t.Errorf("%s took %s", name, took)
		}
		if now := e.read(tok, id); now.Code != before.Code || now.Version != before.Version {
			t.Errorf("%s left a mark: %+v", name, now)
		}
	}
}

// The same hostile operations through the MCP tool: each one fails (the tool answers with an
// error, not with a crash), in a short text, in time, and the drawing stays as it was. The
// shape cases of the REST test (not JSON, null) are the SDK's to refuse before the tool runs.
func TestEditSceneHostileInputOverMCP(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	id := e.create(tok, diagram+`grupo "Dentro" {
  dentro "D"
}
`).ID
	before := e.read(tok, id)
	mcpDoor := e.doors(tok)[1]
	many := func(n int) ops {
		out := ops{}
		for i := range n {
			out = append(out, map[string]any{"op": "add_node", "id": fmt.Sprintf("n%d", i)})
		}
		return out
	}
	huge := strings.Repeat("x", 100_000)
	for name, o := range map[string]ops{
		"51 operations":                 many(51),
		"no operations":                 {},
		"an id of 100,000 characters":   {{"op": "remove_node", "id": huge}},
		"an id of 81 characters":        {{"op": "remove_node", "id": strings.Repeat("a", 81)}},
		"a new id of 41 characters":     {{"op": "add_node", "id": strings.Repeat("a", 41)}},
		"a new id with markup":          {{"op": "add_node", "id": "<img src=x onerror=alert(1)>"}},
		"a label of 201 characters":     {{"op": "add_node", "id": "a1", "label": strings.Repeat("l", 201)}},
		"a label of 100,000 characters": {{"op": "add_node", "id": "a1", "label": huge}},
		"a label with a line break":     {{"op": "add_node", "id": "a1", "label": "a\nb > c"}},
		"a field name of 15,000":        {{"op": "remove_node", "id": "api", strings.Repeat("k", 15_000): 1}},
		"an unknown operation":          {{"op": "drop_database"}},
		"a group inside itself":         {{"op": "update_group", "id": "g1", "parent": "g1"}},
		"a group inside its own child":  {{"op": "add_group", "id": "filho", "name": "F", "parent": "g1"}, {"op": "update_group", "id": "g1", "parent": "g3"}},
		"nested too deep":               nest(10),
	} {
		start := time.Now()
		_, status, text := mcpDoor.run(id, o, nil)
		if status != 0 {
			t.Errorf("%s: the tool did not fail: %.300s", name, text)
		}
		if len(text) > 4000 {
			t.Errorf("%s: the answer is %d bytes", name, len(text))
		}
		if took := time.Since(start); took > 10*time.Second {
			t.Errorf("%s took %s", name, took)
		}
		if now := e.read(tok, id); now.Code != before.Code || now.Version != before.Version {
			t.Errorf("%s left a mark: %+v", name, now)
		}
	}
}

func nest(depth int) ops {
	out := ops{}
	parent := any(nil)
	for i := range depth {
		out = append(out, map[string]any{"op": "add_group", "id": fmt.Sprintf("n%d", i), "name": "N", "parent": parent})
		parent = fmt.Sprintf("n%d", i)
	}
	return out
}

// The budget of a frame (9 nodes, 12 connections) is the rule of the AI of the app, not of an
// agent outside (the ceilings of the language are in the dsl package, and the time they take in
// agent_edit_limit_test.go).
func TestEditSceneIsNotHeldToTheBudgetOfTheAI(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	edit := func(id string, o ops) (edited, int, string, time.Duration) {
		start := time.Now()
		out, status, text := e.doors(tok)[0].run(id, o, nil)
		return out, status, text, time.Since(start)
	}

	// A frame of 14 nodes and 20 connections: the AI of the app would refuse it.
	id := e.create(tok, "a \"A\"\n").ID
	o := ops{{"op": "add_group", "id": "quadro", "name": "Quadro"}}
	for i := range 13 {
		o = append(o, map[string]any{"op": "add_node", "id": fmt.Sprintf("n%d", i), "label": "N", "group": "quadro"})
	}
	for i := range 12 {
		o = append(o, map[string]any{"op": "add_edge", "from": fmt.Sprintf("n%d", i), "to": fmt.Sprintf("n%d", i+1)})
	}
	if out, status, text, _ := edit(id, o); status != 200 || len(out.Ids.Nodes) != 14 || len(out.Ids.Edges) != 12 {
		t.Fatalf("a frame over the budget of the AI: %d %.300s", status, text)
	}
}

// A sequence on each door (#382): the ids carry the order of the messages, the operations cite a message by it, and
// the same code is read, drawn and edited the same way through REST and MCP.
func TestEditSceneOfASequenceByPositionOnBothDoors(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	const sequence = "sequencia\ncliente\nloja\ncliente > loja : pede\nloja --> cliente : ok\ncliente > loja : pede\n"
	for _, d := range e.doors(tok) {
		t.Run(d.name, func(t *testing.T) {
			made := e.create(tok, sequence)
			if !strings.HasPrefix(made.Code, "sequencia\n") {
				t.Fatalf("the code of the sequence came back as %q", made.Code)
			}
			var read struct {
				Ids *sceneIds `json:"ids"`
			}
			e.want(e.agent("GET", "/api/v1/scenes/"+made.ID, tok.Secret, nil), 200).json(t, &read)
			if read.Ids == nil || len(read.Ids.Edges) != 3 || read.Ids.Edges[0].Position != 1 || read.Ids.Edges[2].Position != 3 || len(read.Ids.Groups) != 0 {
				t.Fatalf("ids = %+v", read.Ids)
			}

			// Two equal messages: the operation alone is refused, with the position it is told apart by.
			_, status, text := d.run(made.ID, ops{{"op": "update_edge", "from": "cliente", "to": "loja", "label": "x"}}, nil)
			if status == http.StatusOK || !strings.Contains(text, "index") {
				t.Fatalf("status %d: %s", status, text)
			}
			out, status, text := d.run(made.ID, ops{
				{"op": "update_edge", "from": "cliente", "to": "loja", "label": "pede de novo", "index": 3},
				{"op": "add_edge", "from": "loja", "to": "loja", "label": "grava", "index": 2},
			}, nil)
			if status != http.StatusOK {
				t.Fatalf("%d %s", status, text)
			}
			const want = "cliente > loja : pede\nloja > loja : grava\nloja --> cliente : ok\ncliente > loja : pede de novo\n"
			if !strings.Contains(out.Code, want) {
				t.Errorf("code:\n%s", out.Code)
			}
			if out.Ids == nil || len(out.Ids.Edges) != 4 || out.Ids.Edges[1].Position != 2 || out.Ids.Edges[1].From != "loja" {
				t.Errorf("ids after = %+v", out.Ids)
			}
		})
	}
	// A drawing that is not a sequence has no position in its ids.
	plain := e.create(tok, diagram)
	var read struct {
		Ids *sceneIds `json:"ids"`
	}
	e.want(e.agent("GET", "/api/v1/scenes/"+plain.ID, tok.Secret, nil), 200).json(t, &read)
	for _, edge := range read.Ids.Edges {
		if edge.Position != 0 {
			t.Errorf("a plain diagram has positions: %+v", read.Ids.Edges)
		}
	}
}

// A swimlane (#439) comes in as code through the agent's door, reads back with its ids, and changes by the
// code; the edit by operations refuses all of them, on both doors, and saves nothing.
const swimlane = "raia\ngrupo \"Cliente\" {\n  pedir \"Faz o pedido\"\n}\ngrupo \"Vendas\" {\n  conferir \"Confere\"\n}\npedir > conferir : pede\n"

func TestEditSceneRefusesASwimlaneOnBothDoors(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	for _, d := range e.doors(tok) {
		t.Run(d.name, func(t *testing.T) {
			made := e.create(tok, swimlane)
			if made.Code != swimlane {
				t.Fatalf("the code of the swimlane came back as %q", made.Code)
			}
			before := e.read(tok, made.ID)
			_, status, text := d.run(made.ID, ops{{"op": "update_node", "id": "pedir", "label": "x"}, {"op": "remove_edge", "from": "pedir", "to": "conferir"}}, nil)
			if status == http.StatusOK || !strings.Contains(text, "edit_scene ainda não vale para a raia: use update_scene ou apply_diff com o código.") {
				t.Fatalf("status %d: %s", status, text)
			}
			if d.name == "REST" && status != http.StatusUnprocessableEntity {
				t.Errorf("status %d, want 422", status)
			}
			after := e.read(tok, made.ID)
			if after.Version != before.Version || after.Code != before.Code {
				t.Errorf("the refused edit changed the drawing: version %d to %d, code %q", before.Version, after.Version, after.Code)
			}
		})
	}
	// The ways the refusal names do work.
	s, err := e.mcp(tok.Secret)
	if err != nil {
		t.Fatal(err)
	}
	id := e.create(tok, swimlane).ID
	if text, failed := e.call(s, "apply_diff", map[string]any{"id": id, "edits": []map[string]any{{"old": "\"Confere\"", "new": "\"Confere o pedido\""}}}, nil); failed {
		t.Fatalf("apply_diff: %s", text)
	}
	next := strings.Replace(swimlane, "Vendas", "Comercial", 1)
	if text, failed := e.call(s, "update_scene", map[string]any{"id": id, "code": next}, nil); failed {
		t.Fatalf("update_scene: %s", text)
	}
	if got := e.read(tok, id).Code; got != next {
		t.Errorf("code = %q", got)
	}
}

// A table (#440), of entities or a plain one, goes the same way: in as code, out as the same code, and changed by the code.
const (
	entityTable = "tabela\nusuario \"Usuário\" { id: uuid chave }\ndesenho \"Desenho\" { dono: uuid ref }\nusuario 1 > * desenho : cria\n"
	plainTable  = "tabela\ncolunas: \"Atividade\", \"Ana\"\nlinha: \"Especificar\", R\n"
)

func TestEditSceneRefusesATableOnBothDoors(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	for _, d := range e.doors(tok) {
		for name, code := range map[string]string{"entities": entityTable, "plain": plainTable} {
			t.Run(d.name+" "+name, func(t *testing.T) {
				made := e.create(tok, code)
				if made.Code != code {
					t.Fatalf("the code of the table came back as %q", made.Code)
				}
				before := e.read(tok, made.ID)
				_, status, text := d.run(made.ID, ops{{"op": "add_node", "id": "x", "label": "x"}}, nil)
				if status == http.StatusOK || !strings.Contains(text, "edit_scene ainda não vale para a tabela: use update_scene ou apply_diff com o código.") {
					t.Fatalf("status %d: %s", status, text)
				}
				if after := e.read(tok, made.ID); after.Version != before.Version || after.Code != before.Code {
					t.Errorf("the refused edit changed the drawing: version %d to %d, code %q", before.Version, after.Version, after.Code)
				}
			})
		}
	}
	s, err := e.mcp(tok.Secret)
	if err != nil {
		t.Fatal(err)
	}
	id := e.create(tok, entityTable).ID
	if text, failed := e.call(s, "apply_diff", map[string]any{"id": id, "edits": []map[string]any{{"old": "1 > *", "new": "0..1 > 1..*"}}}, nil); failed {
		t.Fatalf("apply_diff: %s", text)
	}
	if text, failed := e.call(s, "update_scene", map[string]any{"id": id, "code": plainTable}, nil); failed {
		t.Fatalf("update_scene: %s", text)
	}
	if got := e.read(tok, id).Code; got != plainTable {
		t.Errorf("code = %q", got)
	}
}

// A grid (#441) goes the same way.
const cardGrid = "grade\ncolunas: \"Agora\", \"Depois\"\nc1 \"Login\" [coluna: \"Agora\"]\n"

func TestEditSceneRefusesAGridOnBothDoors(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	var id string
	for _, d := range e.doors(tok) {
		t.Run(d.name, func(t *testing.T) {
			made := e.create(tok, cardGrid)
			if id = made.ID; made.Code != cardGrid {
				t.Fatalf("the code of the grid came back as %q", made.Code)
			}
			before := e.read(tok, made.ID)
			_, status, text := d.run(made.ID, ops{{"op": "add_node", "id": "x", "label": "x"}}, nil)
			if status == http.StatusOK || !strings.Contains(text, "edit_scene ainda não vale para a grade: use update_scene ou apply_diff com o código.") {
				t.Fatalf("status %d: %s", status, text)
			}
			if after := e.read(tok, made.ID); after.Version != before.Version || after.Code != before.Code {
				t.Errorf("the refused edit changed the drawing: version %d to %d, code %q", before.Version, after.Version, after.Code)
			}
		})
	}
	s, err := e.mcp(tok.Secret)
	if err != nil {
		t.Fatal(err)
	}
	if text, failed := e.call(s, "apply_diff", map[string]any{"id": id, "edits": []map[string]any{{"old": "[coluna: \"Agora\"]", "new": "[coluna: \"Depois\"]"}}}, nil); failed {
		t.Fatalf("apply_diff: %s", text)
	}
	if got, want := e.read(tok, id).Code, strings.Replace(cardGrid, "[coluna: \"Agora\"]", "[coluna: \"Depois\"]", 1); got != want {
		t.Errorf("code = %q, want %q", got, want)
	}
}
