package server

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"github.com/renatobardi/oute-draw/internal/scene"
)

type shapeAnswer struct {
	Version  int64
	IDs      []string
	Warnings []string
	Error    string
}

const wireframe = `[
	{"id":"tela","type":"rectangle","x":0,"y":400,"width":360,"height":640,"rounded":true},
	{"id":"entrar","type":"rectangle","x":40,"y":700,"width":280,"height":48,"text":"Entrar"},
	{"id":"home","type":"ellipse","x":500,"y":690,"width":160,"height":80,"text":"Home"},
	{"id":"seta","type":"arrow","from":"entrar","to":"home","text":"clique"}]`

func (e *env) canvas(id string) []json.RawMessage {
	e.t.Helper()
	sc, err := e.first().GetScene(e.t.Context(), id)
	if err != nil {
		e.t.Fatal(err)
	}
	return scene.Excalidraw(sc.Elements)
}

func rawBody(s string) map[string]any {
	var v map[string]any
	if err := json.Unmarshal([]byte(s), &v); err != nil {
		panic(err)
	}
	return v
}

// The two doors, from an empty drawing to a removed shape: what is saved, whose name it is
// in, the version that was read, and the picture.
func TestDrawingFreely(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	s, _ := e.tools(tok.Secret)
	made := e.create(tok, "")
	path := "/api/v1/scenes/" + made.ID + "/elements"

	var got shapeAnswer
	e.want(e.agent("POST", path, tok.Secret, rawBody(`{"elements":`+wireframe+`,"version":0}`)), 201).json(t, &got)
	if strings.Join(got.IDs, " ") != "tela entrar home seta" || got.Version != made.Version+1 {
		t.Fatalf("%+v", got)
	}
	var list shapeList
	if text, failed := e.call(s, "list_elements", map[string]any{"id": made.ID}, &list); failed || len(list.Elements) != 4 || list.Version != got.Version {
		t.Fatalf("%v %s %+v", failed, text, list)
	}
	// The version read counts.
	e.want(e.agent("PATCH", path, tok.Secret, rawBody(`{"elements":[{"id":"home","x":600}],"version":0}`)), 409)
	if text, failed := e.call(s, "update_elements", map[string]any{"id": made.ID, "version": got.Version, "elements": []any{map[string]any{"id": "home", "x": 600}}}, &got); failed {
		t.Fatal(text)
	}
	// The picture shows it.
	if r := e.want(e.agent("GET", "/api/v1/scenes/"+made.ID+"/export", tok.Secret, nil), 200); !strings.Contains(string(r.body), "clique") || !strings.Contains(string(r.body), "Entrar") {
		t.Error("the export does not show the shapes")
	}
	if text, failed := e.call(s, "remove_elements", map[string]any{"id": made.ID, "ids": []string{"entrar"}}, &got); failed {
		t.Fatal(text)
	}
	e.want(e.agent("GET", path, tok.Secret, nil), 200).json(t, &list)
	if len(list.Elements) != 3 || list.Elements[2].From != nil || list.Elements[2].To == nil {
		t.Errorf("after removing: %+v", list.Elements)
	}
	e.want(e.agent("POST", path+"/remove", tok.Secret, rawBody(`{"ids":["entrar"]}`)), 422)
	// It is in the history under the name of the person and of the token, and in the trail.
	var n int
	if e.sqlRow(`SELECT count(*) FROM scene_versions WHERE scene_id = $1 AND author_name LIKE '%(API: agente)%'`, []any{made.ID}, &n); n == 0 {
		t.Error("the history does not say who drew")
	}
	if e.sqlRow(`SELECT count(*) FROM api_calls WHERE tool = 'remove_elements' AND scene_id = $1`, []any{made.ID}, &n); n != 1 {
		t.Errorf("%d lines in the trail for the tool", n)
	}
	// Scopes: who only reads, reads.
	reads := e.token(editor, "read").Secret
	e.want(e.agent("GET", path, reads, nil), 200)
	e.want(e.agent("POST", path, reads, rawBody(`{"elements":`+wireframe+`}`)), 403)
	e.want(e.agent("GET", path, e.token(editor, "write").Secret, nil), 403)
}

// A drawing with a diagram by code: shapes go beside it, the code does not change, and
// applying the code again leaves the shapes.
func TestShapesBesideADiagram(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	made := e.create(tok, diagram)
	path := "/api/v1/scenes/" + made.ID
	e.want(e.agent("POST", path+"/elements", tok.Secret, rawBody(`{"elements":`+wireframe+`}`)), 201)
	var after sceneRead
	e.want(e.agent("GET", path, tok.Secret, nil), 200).json(t, &after)
	if after.Code != made.Code {
		t.Errorf("the code became\n%s", after.Code)
	}
	before := map[string]string{}
	for _, raw := range e.canvas(made.ID) {
		var el struct{ ID string }
		_ = json.Unmarshal(raw, &el)
		before[el.ID] = string(raw)
	}
	e.want(e.agent("PUT", path+"/code", tok.Secret, map[string]any{"code": made.Code + "\nnovo \"Novo\""}), 200)
	kept := 0
	for _, raw := range e.canvas(made.ID) {
		var el struct{ ID string }
		_ = json.Unmarshal(raw, &el)
		if !strings.HasPrefix(el.ID, "dsl-") {
			kept++
			if before[el.ID] != string(raw) {
				t.Errorf("applying the code changed %s", el.ID)
			}
		}
	}
	if kept != 7 { // four shapes and three labels
		t.Errorf("%d shapes kept", kept)
	}
}

// Hostile input, by the two doors: it is refused, nothing is saved, and nothing of it comes
// back out in what is served to who has the drawing open.
func TestHostileShapesAreNotSaved(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	s, _ := e.tools(tok.Secret)
	made := e.create(tok, "")
	path := "/api/v1/scenes/" + made.ID + "/elements"
	for name, c := range map[string]struct {
		el     string
		status int
	}{
		"a type that loads a page": {`{"type":"embeddable","x":0,"y":0,"width":9,"height":9,"link":"https://evil.test"}`, 422},
		"a type with markup":       {`{"type":"<script>","x":0,"y":0,"width":9,"height":9}`, 422},
		"a script for a link":      {`{"type":"rectangle","x":0,"y":0,"width":9,"height":9,"link":"javascript:alert(1)"}`, 422},
		"css for a color":          {`{"type":"rectangle","x":0,"y":0,"width":9,"height":9,"fill":"url(https://evil.test/x)"}`, 422},
		"a key of the canvas":      {`{"type":"rectangle","x":0,"y":0,"width":9,"height":9,"customData":{"dsl":{"k":"node","id":"x"}}}`, 400},
		"the prototype":            {`{"type":"rectangle","x":0,"y":0,"width":9,"height":9,"__proto__":{"a":1}}`, 400},
		"words for numbers":        {`{"type":"rectangle","x":"0","y":0,"width":9,"height":9}`, 400},
		"far too large":            {`{"type":"rectangle","x":0,"y":0,"width":1e308,"height":9}`, 422},
	} {
		good := `{"id":"boa","type":"text","x":0,"y":0,"text":"boa"}`
		body := rawBody(`{"elements":[` + good + `,` + c.el + `]}`)
		if r := e.agent("POST", path, tok.Secret, body); r.status != c.status {
			t.Errorf("%s: %d %s", name, r.status, r.body)
		}
		body["id"] = made.ID
		if text, failed := e.call(s, "add_elements", body, nil); !failed {
			t.Errorf("%s: the tool took it: %s", name, text)
		}
	}
	if left := e.canvas(made.ID); len(left) != 0 {
		t.Errorf("%d elements were saved: %s", len(left), left)
	}
	// Text is text: what looks like markup is kept as it was written, and drawn escaped.
	e.want(e.agent("POST", path, tok.Secret, rawBody(`{"elements":[{"type":"text","x":0,"y":0,"text":"<img src=x onerror=alert(1)>"}]}`)), 201)
	if svg := string(e.want(e.agent("GET", "/api/v1/scenes/"+made.ID+"/export", tok.Secret, nil), 200).body); strings.Contains(svg, "<img") {
		t.Error("the picture carries the markup")
	}
	// Another workspace, or no drawing at all.
	e.want(e.agent("POST", "/api/v1/scenes/00000000-0000-4000-8000-000000000000/elements", tok.Secret, rawBody(`{"elements":`+wireframe+`}`)), 404)
	// A body over the limit.
	big := fmt.Sprintf(`{"elements":[{"type":"text","x":0,"y":0,"text":"%s"}]}`, strings.Repeat("a", maxAgentBody))
	if r := e.agent("POST", path, tok.Secret, json.RawMessage(big)); r.status != 413 {
		t.Errorf("a huge body: %d", r.status)
	}
}

// The example of the guide is what an agent copies: it has to work as it is.
func TestTheShapesOfTheGuide(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	made := e.create(tok, "")
	i, j := strings.Index(shapesGuide, "[{"), strings.Index(shapesGuide, "}]")
	var got shapeAnswer
	e.want(e.agent("POST", "/api/v1/scenes/"+made.ID+"/elements", tok.Secret, rawBody(`{"elements":`+shapesGuide[i:j+2]+`}`)), 201).json(t, &got)
	if len(got.IDs) != 4 || len(got.Warnings) != 0 {
		t.Errorf("%+v", got)
	}
}

// The order of painting (#390), by the two doors: the shape goes over or under the rest, the
// list shows it, the version is the one that was read, and a word that is not in the list saves
// nothing.
func TestChangingTheOrderOfPainting(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	s, _ := e.tools(tok.Secret)
	made := e.create(tok, "")
	path := "/api/v1/scenes/" + made.ID + "/elements"
	var got shapeAnswer
	e.want(e.agent("POST", path, tok.Secret, rawBody(`{"elements":`+wireframe+`}`)), 201).json(t, &got)
	order := func() string {
		var list shapeList
		e.want(e.agent("GET", path, tok.Secret, nil), 200).json(t, &list)
		out := make([]string, len(list.Elements))
		for i, el := range list.Elements {
			out[i] = el.ID
		}
		return strings.Join(out, " ")
	}
	if got := order(); got != "tela entrar home seta" {
		t.Fatal(got)
	}
	// REST: to the front, with the version that was read.
	e.want(e.agent("PATCH", path, tok.Secret, rawBody(`{"elements":[{"id":"tela","order":"front"}],"version":0}`)), 409)
	e.want(e.agent("PATCH", path, tok.Secret, rawBody(`{"elements":[{"id":"tela","order":"front"}],"version":`+fmt.Sprint(got.Version)+`}`)), 200).json(t, &got)
	if got := order(); got != "entrar home seta tela" {
		t.Errorf("front: %s", got)
	}
	// MCP: to the back, and the same shape is the one that is seen again.
	if text, failed := e.call(s, "update_elements", map[string]any{"id": made.ID, "elements": []any{map[string]any{"id": "seta", "order": "back"}}}, &got); failed {
		t.Fatal(text)
	}
	if got := order(); got != "seta entrar home tela" {
		t.Errorf("back: %s", got)
	}
	// The picture follows: the screen, now on top, hides the button.
	if r := e.want(e.agent("GET", "/api/v1/scenes/"+made.ID+"/export", tok.Secret, nil), 200); !strings.Contains(string(r.body), "Entrar") {
		t.Error("the export does not show the label")
	}
	// What is not in the list, or is not for this call, saves nothing, by the two doors.
	saved := order()
	before, err := e.first().GetScene(t.Context(), made.ID)
	if err != nil {
		t.Fatal(err)
	}
	for name, el := range map[string]string{
		"a number":        `{"id":"tela","order":7}`,
		"css":             `{"id":"tela","order":"z-index:99999"}`,
		"markup":          `{"id":"tela","order":"<script>alert(1)</script>"}`,
		"another word":    `{"id":"tela","order":"top"}`,
		"empty":           `{"id":"tela","order":""}`,
		"a long word":     `{"id":"tela","order":"` + strings.Repeat("front", 10_000) + `"}`,
		"a key":           `{"id":"tela","index":"a0"}`,
		"the second only": `{"id":"tela","order":"front"},{"id":"nada","order":"front"}`,
	} {
		body := rawBody(`{"elements":[` + el + `]}`)
		if r := e.agent("PATCH", path, tok.Secret, body); r.status != 400 && r.status != 422 {
			t.Errorf("%s: %d %s", name, r.status, r.body)
		}
		body["id"] = made.ID
		if text, failed := e.call(s, "update_elements", body, nil); !failed {
			t.Errorf("%s: the tool took it: %s", name, text)
		}
	}
	if r := e.agent("POST", path, tok.Secret, rawBody(`{"elements":[{"type":"text","x":0,"y":0,"text":"a","order":"back"}]}`)); r.status != 422 {
		t.Errorf("order in add: %d %s", r.status, r.body)
	}
	after, err := e.first().GetScene(t.Context(), made.ID)
	if err != nil {
		t.Fatal(err)
	}
	if after.Version != before.Version || order() != saved {
		t.Errorf("a refusal saved something: version %d -> %d, %s", before.Version, after.Version, order())
	}
}
