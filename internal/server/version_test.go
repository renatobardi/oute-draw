package server

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/renatobardi/oute-draw/internal/scene"
	"github.com/renatobardi/oute-draw/internal/store"
)

// hostileVersions are version fields no honest editor sends for an element stored
// at version 1.
var hostileVersions = []string{
	`{"id":"a","type":"text","text":"x","version":9223372036854775807,"versionNonce":1}`,
	`{"id":"a","type":"text","text":"x","version":9007199254740992,"versionNonce":1}`,
	`{"id":"a","type":"text","text":"x","version":9007199254740991,"versionNonce":1}`,
	`{"id":"a","type":"text","text":"x","version":1048578,"versionNonce":1}`,
	`{"id":"a","type":"text","text":"x","version":-1,"versionNonce":1}`,
	`{"id":"a","type":"text","text":"x","version":1e30,"versionNonce":1}`,
	`{"id":"a","type":"text","text":"x","version":2.5,"versionNonce":1}`,
	`{"id":"a","type":"text","text":"x","version":"2","versionNonce":1}`,
	`{"id":"a","type":"text","text":"x","version":2,"versionNonce":9223372036854775807}`,
	`{"id":"a","type":"text","text":"x","version":2,"versionNonce":-9223372036854775808}`,
	`{"id":"a","kind":"text","text":{"value":"x"},"version":9223372036854775807,"nonce":1}`,
	`{"id":"a","kind":"text","text":{"value":"x"},"version":2,"nonce":1e99}`,
}

type storedEl struct {
	ID        string `json:"id"`
	Text      string `json:"text"`
	Version   int64  `json:"version"`
	Nonce     int64  `json:"versionNonce"`
	IsDeleted bool   `json:"isDeleted"`
}

// stored reads the drawing through the route and fails on any version outside the range.
func (e *env) stored(path, email string) map[string]storedEl {
	e.t.Helper()
	var sc sceneResp
	e.want(e.do("GET", path, email, nil), 200).json(e.t, &sc)
	out := map[string]storedEl{}
	for _, raw := range sc.Scene.Elements {
		if !scene.ValidVersions(raw) {
			e.t.Fatalf("the server serves a version out of range: %s", raw)
		}
		var el storedEl
		if err := json.Unmarshal(raw, &el); err != nil {
			e.t.Fatalf("%v: %s", err, raw)
		}
		out[el.ID] = el
	}
	return out
}

// The save route, for a member and for a guest with an edit link: an element with
// version fields out of range is left out, the answer says so, the rest of the save
// lands, and the element can still be edited, deleted and restored.
func TestSaveRefusesVersionsOutOfRange(t *testing.T) {
	e := setup(t)
	for _, who := range []string{"member", "guest"} {
		for _, hostile := range hostileVersions {
			id := e.newScene("Versões", `{"id":"a","type":"text","text":"original","version":1,"versionNonce":5,"index":"a0"}`)
			var v store.Version
			e.want(e.do("POST", "/api/scenes/"+id+"/versions", admin, map[string]string{"label": "Marco"}), 201).json(t, &v)
			path, email := "/api/scenes/"+id, admin
			if who == "guest" {
				var edit store.ShareLink
				e.want(e.do("POST", "/api/scenes/"+id+"/shares", admin, map[string]string{"mode": "edit"}), 201).json(t, &edit)
				path, email = "/api/public/s/"+edit.Token, ""
			}
			var save store.SaveResult
			e.want(e.do("PUT", path+"/content", email, map[string]any{"elements": raw(hostile,
				`{"id":"b","type":"text","text":"vizinho","version":1,"versionNonce":1,"index":"a1"}`)}), 200).json(t, &save)
			if save.Rejected != 1 || !save.Changed {
				t.Fatalf("%s %s: save = %+v", who, hostile, save)
			}
			got := e.stored(path, email)
			if a := got["a"]; a.Version != 1 || a.Text != "original" || got["b"].Text != "vizinho" {
				t.Fatalf("%s %s: stored = %+v", who, hostile, got)
			}
			// Alone, the hostile element changes nothing.
			save = store.SaveResult{}
			e.want(e.do("PUT", path+"/content", email, map[string]any{"elements": raw(hostile)}), 200).json(t, &save)
			if save.Rejected != 1 || save.Changed {
				t.Fatalf("%s %s: save = %+v", who, hostile, save)
			}
			// Editable.
			save = store.SaveResult{}
			e.want(e.do("PUT", path+"/content", email, map[string]any{"elements": raw(
				`{"id":"a","type":"text","text":"editado","version":2,"versionNonce":5,"index":"a0"}`)}), 200).json(t, &save)
			if a := e.stored(path, email)["a"]; save.Rejected != 0 || a.Version != 2 || a.Text != "editado" {
				t.Fatalf("%s %s: the element can no longer be edited: %+v", who, hostile, a)
			}
			// Deletable.
			e.want(e.do("PUT", path+"/content", email, map[string]any{"elements": raw(
				`{"id":"a","type":"text","text":"editado","version":3,"versionNonce":5,"index":"a0","isDeleted":true}`)}), 200)
			if a := e.stored(path, email)["a"]; !a.IsDeleted {
				t.Fatalf("%s %s: the element can no longer be deleted: %+v", who, hostile, a)
			}
			// Restorable.
			e.want(e.do("POST", "/api/scenes/"+id+"/versions/"+v.ID+"/restore", admin, nil), 200)
			if a := e.stored(path, email)["a"]; a.IsDeleted || a.Text != "original" || a.Version != 4 {
				t.Fatalf("%s %s: the element can no longer be restored: %+v", who, hostile, a)
			}
		}
	}
}

// A drawing is not created with such an element: here nobody else's work travels in
// the same request, so the whole of it is refused.
func TestCreateRefusesVersionsOutOfRange(t *testing.T) {
	e := setup(t)
	for _, hostile := range hostileVersions {
		if strings.Contains(hostile, `"version":1048578`) {
			hostile = strings.Replace(hostile, "1048578", "1048577", 1) // nothing stored: counts from zero
		}
		r := e.do("POST", "/api/scenes", admin, map[string]any{"title": "x", "elements": raw(
			`{"id":"ok","type":"text","text":"x","version":1,"versionNonce":1}`, hostile)})
		if r.status != 400 || !strings.Contains(string(r.body), "version out of range") {
			t.Errorf("%s: %d %s", hostile, r.status, r.body)
		}
	}
	var list []store.SceneMeta
	e.want(e.do("GET", "/api/scenes", admin, nil), 200).json(t, &list)
	if len(list) != 0 {
		t.Fatalf("%d drawings were created", len(list))
	}
}

// appState has to be an object of bounded size, in creation and in the save, for a
// member and for a guest.
func TestAppStateShapeAndSize(t *testing.T) {
	e := setup(t)
	id := e.newScene("Estado")
	var edit store.ShareLink
	e.want(e.do("POST", "/api/scenes/"+id+"/shares", admin, map[string]string{"mode": "edit"}), 201).json(t, &edit)
	big := json.RawMessage(`{"a":"` + strings.Repeat("x", scene.MaxAppStateBytes) + `"}`)
	appState := func(path, email string) string {
		var sc struct {
			Scene struct {
				AppState json.RawMessage `json:"appState"`
			} `json:"scene"`
		}
		e.want(e.do("GET", path, email, nil), 200).json(t, &sc)
		return string(sc.Scene.AppState)
	}
	for _, target := range []struct{ path, email string }{{"/api/scenes/" + id, admin}, {"/api/public/s/" + edit.Token, ""}} {
		e.want(e.do("PUT", target.path+"/content", target.email, map[string]any{"elements": raw(), "appState": json.RawMessage(`{"gridSize":20}`)}), 200)
		for _, bad := range []json.RawMessage{json.RawMessage(`[]`), json.RawMessage(`"x"`), json.RawMessage(`7`), json.RawMessage(`[{"gridSize":1}]`), big} {
			r := e.do("PUT", target.path+"/content", target.email, map[string]any{
				"elements": raw(`{"id":"nope","type":"text","text":"x","version":1,"versionNonce":1}`), "appState": bad})
			if r.status != 400 {
				t.Errorf("save with appState %.30s: %d %s", bad, r.status, r.body)
			}
		}
		// A refused save stores nothing; null is the same as leaving the key out.
		e.want(e.do("PUT", target.path+"/content", target.email, map[string]any{"elements": raw(), "appState": nil}), 200)
		if got := appState(target.path, target.email); got != `{"gridSize": 20}` && got != `{"gridSize":20}` {
			t.Errorf("appState = %s", got)
		}
		if _, ok := e.stored(target.path, target.email)["nope"]; ok {
			t.Error("a refused save stored an element")
		}
	}
	for _, bad := range []json.RawMessage{json.RawMessage(`[]`), json.RawMessage(`"x"`), big} {
		if r := e.do("POST", "/api/scenes", admin, map[string]any{"title": "x", "appState": bad}); r.status != 400 {
			t.Errorf("create with appState %.30s: %d %s", bad, r.status, r.body)
		}
	}
	var out struct{ ID string }
	e.want(e.do("POST", "/api/scenes", admin, map[string]any{"title": "x", "appState": nil}), 201).json(t, &out)
	if got := appState("/api/scenes/"+out.ID, admin); got != `{}` {
		t.Errorf("appState of a new drawing = %s", got)
	}
}

// The live message: what the server passes on to the other connections has no
// element with version fields out of range, from a member or from a guest with an
// edit link; and what a browser saves after receiving one in range, but too far
// above the stored version, is left out by the save.
func TestLiveUpdateIsScreened(t *testing.T) {
	e := setup(t)
	id := e.newScene("Ao vivo", `{"id":"a","type":"text","text":"original","version":1,"versionNonce":5,"index":"a0"}`)
	var edit store.ShareLink
	e.want(e.do("POST", "/api/scenes/"+id+"/shares", admin, map[string]string{"mode": "edit"}), 201).json(t, &edit)

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	wsURL := "ws" + strings.TrimPrefix(e.url, "http")
	dial := func(path, email string) *websocket.Conn {
		h := http.Header{}
		if email != "" {
			h.Set("X-Forwarded-Email", email)
		}
		c, _, err := websocket.Dial(ctx, wsURL+path, &websocket.DialOptions{HTTPHeader: h})
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { c.CloseNow() })
		return c
	}
	type relayed struct {
		T string `json:"t"`
		M struct {
			T        string            `json:"t"`
			Mark     string            `json:"mark"`
			Elements []json.RawMessage `json:"elements"`
		} `json:"m"`
	}
	next := func(c *websocket.Conn) relayed {
		t.Helper()
		_, data, err := c.Read(ctx)
		if err != nil {
			t.Fatal(err)
		}
		var m relayed
		if err := json.Unmarshal(data, &m); err != nil {
			t.Fatalf("%v: %s", err, data)
		}
		return m
	}
	member := dial("/api/scenes/"+id+"/ws", admin)
	next(member) // hello
	guest := dial("/api/public/s/"+edit.Token+"/ws?name=Ana", "")
	next(guest)  // hello
	next(member) // join

	const good = `{"id":"b","type":"text","text":"bom","version":1,"versionNonce":1}`
	inRange := map[string]bool{hostileVersions[2]: true, hostileVersions[3]: true}
	for _, pair := range []struct{ from, to *websocket.Conn }{{guest, member}, {member, guest}} {
		for _, hostile := range hostileVersions {
			if inRange[hostile] {
				continue
			}
			// Alone, nothing is passed on; with an honest element, only that one is. The
			// pointer that follows shows nothing else was in the queue.
			_ = pair.from.Write(ctx, websocket.MessageText, []byte(`{"t":"update","elements":[`+hostile+`]}`))
			_ = pair.from.Write(ctx, websocket.MessageText, []byte(`{"t":"update","mark":"m","elements":[`+hostile+`,`+good+`,`+hostile+`]}`))
			_ = pair.from.Write(ctx, websocket.MessageText, []byte(`{"t":"pointer"}`))
			m := next(pair.to)
			if m.T != "relay" || m.M.T != "update" || m.M.Mark != "m" || len(m.M.Elements) != 1 || string(m.M.Elements[0]) != good {
				t.Fatalf("%s: relayed %+v", hostile, m)
			}
			if m := next(pair.to); m.M.T != "pointer" {
				t.Fatalf("%s: relayed %+v", hostile, m)
			}
		}
		// A message that is not a list of elements is not passed on either.
		for _, odd := range []string{`{"t":"update"}`, `{"t":"update","elements":{"id":"a"}}`, `{"t":"update","elements":[]}`, `{"t":"update","elements":"x"}`} {
			_ = pair.from.Write(ctx, websocket.MessageText, []byte(odd))
		}
		_ = pair.from.Write(ctx, websocket.MessageText, []byte(`{"t":"pointer"}`))
		if m := next(pair.to); m.M.T != "pointer" {
			t.Fatalf("relayed %+v", m)
		}
	}

	// In range but too far above what is stored: the relay cannot tell, so it goes
	// through. The browser that received it saves it later, and the save leaves it out.
	for hostile := range inRange {
		_ = guest.Write(ctx, websocket.MessageText, []byte(`{"t":"update","elements":[`+hostile+`]}`))
		m := next(member)
		if len(m.M.Elements) != 1 {
			t.Fatalf("relayed %+v", m)
		}
		var save store.SaveResult
		e.want(e.do("PUT", "/api/scenes/"+id+"/content", admin, map[string]any{"elements": m.M.Elements}), 200).json(t, &save)
		if save.Rejected != 1 || save.Changed {
			t.Fatalf("%s: save = %+v", hostile, save)
		}
	}
	if a := e.stored("/api/scenes/"+id, admin)["a"]; a.Version != 1 || a.Text != "original" {
		t.Fatalf("stored = %+v", a)
	}
}

// The agent API takes code, not elements: its writes go through the same save. After
// a hostile attempt on an element the code made, the agent still rewrites the drawing
// and no stored version leaves the range.
func TestAgentWritesAfterHostileVersion(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	d := e.create(tok, diagram)
	var edit store.ShareLink
	e.want(e.do("POST", "/api/scenes/"+d.ID+"/shares", admin, map[string]string{"mode": "edit"}), 201).json(t, &edit)
	var sc sceneResp
	e.want(e.do("GET", "/api/scenes/"+d.ID, admin, nil), 200).json(t, &sc)
	var hostile []json.RawMessage
	for _, el := range sc.Scene.Elements {
		var o map[string]json.RawMessage
		if err := json.Unmarshal(el, &o); err != nil {
			t.Fatal(err)
		}
		o["version"] = json.RawMessage(`9223372036854775807`)
		b, _ := json.Marshal(o)
		hostile = append(hostile, b)
	}
	var save store.SaveResult
	e.want(e.do("PUT", "/api/public/s/"+edit.Token+"/content", "", map[string]any{"elements": hostile}), 200).json(t, &save)
	if save.Rejected != len(hostile) || save.Changed {
		t.Fatalf("save = %+v, want %d rejected", save, len(hostile))
	}
	var after sceneRead
	e.want(e.agent("PUT", "/api/v1/scenes/"+d.ID+"/code", tok.Secret, map[string]any{"code": strings.Replace(diagram, `"Site"`, `"Portal"`, 1)}), 200).json(t, &after)
	if !strings.Contains(after.Code, "Portal") {
		t.Fatalf("code after the rewrite = %s", after.Code)
	}
	texts := ""
	for _, el := range e.stored("/api/scenes/"+d.ID, admin) {
		if !el.IsDeleted {
			texts += el.Text + "\n"
		}
	}
	if !strings.Contains(texts, "Portal") || strings.Contains(texts, "Site") {
		t.Fatalf("texts after the rewrite = %q", texts)
	}
}

// VersionAuditSQL counts, per table and field, the stored elements whose version
// fields are outside the accepted range. No rows means there is none.
const versionAuditSQL = `
WITH els AS (
    SELECT 'scenes' AS tabela, s.id AS linha, e
      FROM scenes s, jsonb_array_elements(s.elements) AS e
    UNION ALL
    SELECT 'scene_versions', v.id, e
      FROM scene_versions v, jsonb_array_elements(v.elements) AS e
), campos AS (
    SELECT tabela, linha, k AS campo, e -> k AS v
      FROM els, unnest(ARRAY['version', 'versionNonce', 'nonce']) AS k
     WHERE jsonb_typeof(e) = 'object' AND e ? k
)
SELECT tabela, campo, count(*) AS elementos, count(DISTINCT linha) AS desenhos
  FROM campos
 WHERE CASE jsonb_typeof(v)
         WHEN 'null' THEN false
         WHEN 'number' THEN (v #>> '{}')::numeric <> trunc((v #>> '{}')::numeric)
                         OR (v #>> '{}')::numeric > 9007199254740991
                         OR (v #>> '{}')::numeric < CASE campo WHEN 'version' THEN 0 ELSE -9007199254740991 END
         ELSE true
       END
 GROUP BY tabela, campo
 ORDER BY tabela, campo`

func TestVersionAuditQuery(t *testing.T) {
	e := setup(t)
	id := e.newScene("Conferência", `{"id":"a","type":"text","text":"x","version":1,"versionNonce":5}`)
	e.want(e.do("POST", "/api/scenes/"+id+"/versions", admin, map[string]string{"label": "Marco"}), 201)
	total := func() (n int) {
		e.sqlRow(`SELECT coalesce(sum(elementos), 0) FROM (`+versionAuditSQL+`) q`, nil, &n)
		return n
	}
	// The API no longer stores such elements, so they are planted straight in the tables.
	if got := total(); got != 0 {
		t.Fatalf("clean database: %d", got)
	}
	e.sql(`UPDATE scenes SET elements = $1::jsonb`, `[
		{"id":"ok","type":"text","version":9007199254740991,"versionNonce":-9007199254740991},
		{"id":"ok2","kind":"text","version":0,"nonce":0},
		{"id":"ok3","type":"text"},
		{"id":"ok4","type":"text","version":null},
		7, "x",
		{"id":"v1","type":"text","version":9223372036854775807,"versionNonce":1},
		{"id":"v2","type":"text","version":9007199254740992,"versionNonce":1},
		{"id":"v3","type":"text","version":-1,"versionNonce":1},
		{"id":"v4","type":"text","version":1.5,"versionNonce":1},
		{"id":"v5","type":"text","version":"3","versionNonce":1},
		{"id":"v6","type":"text","version":1e30,"versionNonce":1},
		{"id":"n1","type":"text","version":1,"versionNonce":9223372036854775807},
		{"id":"n2","kind":"text","version":1,"nonce":-9223372036854775808}
	]`)
	if got := total(); got != 8 {
		t.Fatalf("planted 8 elements out of range, the query counts %d", got)
	}
	e.sql(`UPDATE scene_versions SET elements = '[{"id":"s","type":"text","version":1e30}]'::jsonb`)
	if got := total(); got != 9 {
		t.Fatalf("with one more in a saved version, the query counts %d", got)
	}
}
