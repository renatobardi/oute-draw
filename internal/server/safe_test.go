package server

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/renatobardi/oute-draw/internal/scene"
	"github.com/renatobardi/oute-draw/internal/store"
)

// hostileElements are elements of types the app does not draw, in both shapes. Every
// one carries the word "hostil", so a response can be searched for it.
var hostileElements = []string{
	`{"id":"h1","type":"iframe","version":1,"versionNonce":1,"x":0,"y":0,"width":300,"height":200,"name":"hostil","customData":{"generationData":{"status":"done","html":"<script>hostil</script>"}}}`,
	`{"id":"h2","type":"embeddable","version":1,"versionNonce":1,"x":0,"y":0,"width":300,"height":200,"name":"hostil","link":"https://example.com/hostil"}`,
	`{"id":"h3","type":"magicframe","version":1,"versionNonce":1,"name":"hostil"}`,
	`{"id":"h4","type":"rectangle","version":1,"versionNonce":1,"name":"hostil","type":"iframe"}`,
	`{"id":"h5","kind":"iframe","version":1,"nonce":1,"name":"hostil","custom":{"generationData":{"html":"hostil"}}}`,
	`{"id":"h6","kind":"","version":1,"nonce":1,"name":"hostil","ext":{"type":"embeddable","link":"https://example.com/hostil"}}`,
	`{"id":"h7","type":"IFrame","version":1,"versionNonce":1,"name":"hostil"}`,
	`{"id":"h8","type":7,"version":1,"versionNonce":1,"name":"hostil"}`,
}

// dirtyElements are of an accepted type and carry what has to be cleaned: extra
// customData and links that are not absolute http, https or mailto addresses.
var dirtyElements = []string{
	`{"id":"d1","type":"rectangle","version":1,"versionNonce":1,"customData":{"role":"dados","generationData":{"html":"<script>hostil</script>"},"hostil":1}}`,
	`{"id":"d2","type":"rectangle","version":1,"versionNonce":1,"link":"javascript:hostil()"}`,
	`{"id":"d3","type":"text","text":"sair","version":1,"versionNonce":1,"link":"/oauth2/sign_out?rd=hostil"}`,
	`{"id":"d4","type":"rectangle","version":1,"versionNonce":1,"link":"https:/hostil/sign_out"}`,
	`{"id":"d5","type":"rectangle","version":1,"versionNonce":1,"link":"//hostil.example/x"}`,
	`{"id":"d6","type":"rectangle","version":1,"versionNonce":1,"link":" https://hostil.example/"}`,
	`{"id":"d7","type":"rectangle","version":1,"versionNonce":1,"link":"data:text/html,hostil"}`,
	`{"id":"d8","kind":"rectangle","version":1,"nonce":1,"link":"javascript:hostil()","custom":{"generationData":"hostil"}}`,
	`{"id":"d9","type":"rectangle","version":1,"versionNonce":1,"link":{"href":"hostil"}}`,
}

const honestElement = `{"id":"ok","type":"rectangle","version":1,"versionNonce":1,"link":"https://example.com/a","customData":{"role":"dados"}}`

// checkServed fails when a served element list has a type outside the list, a
// customData key the app does not use, a link the app would not open, or anything left
// of the hostile input.
func checkServed(t *testing.T, where string, elements []json.RawMessage) map[string]bool {
	t.Helper()
	ids := map[string]bool{}
	for _, raw := range elements {
		if strings.Contains(string(raw), "hostil") || strings.Contains(string(raw), "generationData") {
			t.Errorf("%s: served %s", where, raw)
		}
		var el struct {
			ID         string                     `json:"id"`
			Type       *string                    `json:"type"`
			Link       *string                    `json:"link"`
			CustomData map[string]json.RawMessage `json:"customData"`
		}
		if err := json.Unmarshal(raw, &el); err != nil {
			t.Errorf("%s: %v: %s", where, err, raw)
			continue
		}
		ids[el.ID] = true
		if el.Type != nil && !scene.ElementTypes[*el.Type] {
			t.Errorf("%s: served type %q", where, *el.Type)
		}
		if el.Link != nil && !scene.ValidLink(*el.Link) {
			t.Errorf("%s: served link %q", where, *el.Link)
		}
		for k := range el.CustomData {
			if k != "role" && k != "dsl" && k != "icon" && k != "drawio" {
				t.Errorf("%s: served customData.%s", where, k)
			}
		}
	}
	return ids
}

func (e *env) served(where, path, email string) map[string]bool {
	e.t.Helper()
	var sc sceneResp
	e.want(e.do("GET", path, email, nil), 200).json(e.t, &sc)
	return checkServed(e.t, where, sc.Scene.Elements)
}

// Every way of writing elements: creating a drawing, and saving as a member and as a
// guest with an edit link. Elements of a type outside the list are left out and
// counted, the others are cleaned, and the honest one in the same request lands.
func TestWritesKeepOnlyTheElementTypesOfTheApp(t *testing.T) {
	e := setup(t)
	all := append(append([]string{honestElement}, hostileElements...), dirtyElements...)
	wantIDs := 1 + len(dirtyElements)

	// Creation.
	id := e.newScene("Tipos", all...)
	if ids := e.served("created", "/api/scenes/"+id, admin); len(ids) != wantIDs || !ids["ok"] || !ids["d3"] {
		t.Fatalf("created with %v", ids)
	}

	// Save, member and guest.
	var edit, view store.ShareLink
	for _, who := range []string{"member", "guest"} {
		id := e.newScene("Tipos " + who)
		e.want(e.do("POST", "/api/scenes/"+id+"/shares", admin, map[string]string{"mode": "edit"}), 201).json(t, &edit)
		e.want(e.do("POST", "/api/scenes/"+id+"/shares", admin, map[string]string{"mode": "view"}), 201).json(t, &view)
		path, email := "/api/scenes/"+id, admin
		if who == "guest" {
			path, email = "/api/public/s/"+edit.Token, ""
		}
		var save store.SaveResult
		e.want(e.do("PUT", path+"/content", email, map[string]any{"elements": raw(all...)}), 200).json(t, &save)
		if save.Rejected != len(hostileElements) || !save.Changed {
			t.Fatalf("%s: save = %+v, want %d rejected", who, save, len(hostileElements))
		}
		// Alone, the hostile elements change nothing.
		save = store.SaveResult{}
		e.want(e.do("PUT", path+"/content", email, map[string]any{"elements": raw(hostileElements...)}), 200).json(t, &save)
		if save.Rejected != len(hostileElements) || save.Changed {
			t.Fatalf("%s: save = %+v", who, save)
		}
		for where, target := range map[string][2]string{
			"member": {"/api/scenes/" + id, admin}, "edit link": {"/api/public/s/" + edit.Token, ""}, "view link": {"/api/public/s/" + view.Token, ""},
		} {
			if ids := e.served(who+" save read by "+where, target[0], target[1]); len(ids) != wantIDs || !ids["ok"] {
				t.Fatalf("%s: read by %s: %v", who, where, ids)
			}
		}
		// A hostile type does not replace a stored element of the same id either.
		e.want(e.do("PUT", path+"/content", email, map[string]any{"elements": raw(
			`{"id":"ok","type":"iframe","version":9,"versionNonce":1,"customData":{"generationData":{"html":"hostil"}}}`)}), 200).json(t, &save)
		if save.Rejected != 1 || save.Changed {
			t.Fatalf("%s: save = %+v", who, save)
		}
		e.served(who+" after replacing", path, email)
	}
}

// What was stored before the rules existed is never handed out: the drawing, a saved
// version, the restore of that version, the copy, and the agent API.
func TestStoredHostileElementsAreNotServed(t *testing.T) {
	e := setup(t)
	id := e.newScene("Antigo", honestElement)
	var edit store.ShareLink
	e.want(e.do("POST", "/api/scenes/"+id+"/shares", admin, map[string]string{"mode": "edit"}), 201).json(t, &edit)
	// The server no longer stores these: they are planted straight in the table.
	planted, _ := json.Marshal(raw(append(append([]string{honestElement}, hostileElements...), dirtyElements...)...))
	e.sql(`UPDATE scenes SET elements = $1::jsonb WHERE id = $2`, string(planted), id)
	wantIDs := 1 + len(dirtyElements)

	if ids := e.served("member", "/api/scenes/"+id, admin); len(ids) != wantIDs {
		t.Fatalf("member read %v", ids)
	}
	e.served("guest", "/api/public/s/"+edit.Token, "")

	var v store.Version
	e.want(e.do("POST", "/api/scenes/"+id+"/versions", admin, map[string]string{"label": "Marco"}), 201).json(t, &v)
	var got struct {
		Elements []json.RawMessage `json:"elements"`
	}
	e.want(e.do("GET", "/api/scenes/"+id+"/versions/"+v.ID, admin, nil), 200).json(t, &got)
	if ids := checkServed(t, "version", got.Elements); len(ids) != wantIDs {
		t.Fatalf("version read %v", ids)
	}
	e.want(e.do("POST", "/api/scenes/"+id+"/versions/"+v.ID+"/restore", admin, nil), 200)
	e.served("after restore", "/api/scenes/"+id, admin)

	var dup struct{ ID string }
	e.want(e.do("POST", "/api/scenes/"+id+"/duplicate", admin, map[string]string{"title": "Cópia"}), 201).json(t, &dup)
	e.served("copy", "/api/scenes/"+dup.ID, admin)

	tok := e.token(editor, "read", "write")
	for _, format := range []string{"excalidraw", "draw", "svg"} {
		r := e.want(e.agent("GET", "/api/v1/scenes/"+id+"/export?format="+format, tok.Secret, nil), 200)
		for _, bad := range []string{"hostil", "generationData", "iframe", "embeddable", "magicframe", "javascript:", "sign_out"} {
			if strings.Contains(string(r.body), bad) {
				t.Errorf("agent export %s has %q", format, bad)
			}
		}
	}
}

// The agent API writes code, not elements, so it has no way to choose a type; what it
// writes goes through the same save, next to elements a guest tried to plant.
func TestAgentWritesOnlyTheElementTypesOfTheApp(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	d := e.create(tok, diagram)
	if ids := e.served("agent create", "/api/scenes/"+d.ID, admin); len(ids) == 0 {
		t.Fatal("the diagram has no elements")
	}
	var edit store.ShareLink
	e.want(e.do("POST", "/api/scenes/"+d.ID+"/shares", admin, map[string]string{"mode": "edit"}), 201).json(t, &edit)
	var save store.SaveResult
	e.want(e.do("PUT", "/api/public/s/"+edit.Token+"/content", "", map[string]any{"elements": raw(hostileElements...)}), 200).json(t, &save)
	if save.Rejected != len(hostileElements) {
		t.Fatalf("save = %+v", save)
	}
	e.want(e.agent("PUT", "/api/v1/scenes/"+d.ID+"/code", tok.Secret, map[string]any{"code": strings.Replace(diagram, `"Site"`, `"Portal"`, 1)}), 200)
	before := e.served("agent rewrite", "/api/scenes/"+d.ID, admin)
	s, err := e.mcp(tok.Secret)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if text, failed := e.call(s, "update_scene", map[string]any{"id": d.ID, "code": strings.Replace(diagram, `"Site"`, `"Loja"`, 1)}, nil); failed {
		t.Fatalf("update_scene: %s", text)
	}
	if after := e.served("agent rewrite over MCP", "/api/scenes/"+d.ID, admin); len(after) < len(before) {
		t.Fatalf("elements after = %d, before = %d", len(after), len(before))
	}
}

// The stroke and fill set by hand (#425) are saved with the element, by a member and by
// a guest with an edit link; what is not a stroke or a fill of the lists is not served.
func TestByHandIsSavedWithKnownTexturesOnly(t *testing.T) {
	e := setup(t)
	id := e.newScene("Nota")
	var edit store.ShareLink
	e.want(e.do("POST", "/api/scenes/"+id+"/shares", admin, map[string]string{"mode": "edit"}), 201).json(t, &edit)
	for n, path := range []struct{ url, email string }{{"/api/scenes/" + id, admin}, {"/api/public/s/" + edit.Token, ""}} {
		el := fmt.Sprintf(`{"id":"n%d","type":"rectangle","version":1,"versionNonce":1,"customData":{"role":"dados","byHand":{"strokeStyle":"dashed","fillStyle":"cross-hatch","html":"hostil"}}}`, n)
		bad := fmt.Sprintf(`{"id":"h%d","type":"rectangle","version":1,"versionNonce":1,"customData":{"role":"dados","byHand":{"fillStyle":"hostil"}}}`, n)
		var save store.SaveResult
		e.want(e.do("PUT", path.url+"/content", path.email, map[string]any{"elements": raw(el, bad)}), 200).json(t, &save)
		var sc struct {
			Scene struct {
				Elements []json.RawMessage `json:"elements"`
			} `json:"scene"`
		}
		r := e.want(e.do("GET", path.url, path.email, nil), 200)
		r.json(t, &sc)
		got := map[string]string{}
		for _, raw := range sc.Scene.Elements {
			var el struct {
				ID         string
				CustomData map[string]json.RawMessage
			}
			if err := json.Unmarshal(raw, &el); err != nil {
				t.Fatal(err)
			}
			got[el.ID] = string(el.CustomData["byHand"])
		}
		var note map[string]string
		if err := json.Unmarshal([]byte(got[fmt.Sprintf("n%d", n)]), &note); err != nil || len(note) != 2 || note["strokeStyle"] != "dashed" || note["fillStyle"] != "cross-hatch" {
			t.Errorf("%s: byHand = %q", path.url, got[fmt.Sprintf("n%d", n)])
		}
		if got[fmt.Sprintf("h%d", n)] != "" || strings.Contains(string(r.body), "hostil") {
			t.Errorf("%s served %s", path.url, r.body)
		}
	}
}

// The live message: what the server passes on to the other connections has no element
// of a type outside the list, no extra customData and no link the app would not open,
// whether it comes from a member or from a guest with an edit link.
func TestLiveUpdateRelaysOnlyTheElementTypesOfTheApp(t *testing.T) {
	e := setup(t)
	id := e.newScene("Ao vivo")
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
	next := func(c *websocket.Conn) (relayed, string) {
		t.Helper()
		_, data, err := c.Read(ctx)
		if err != nil {
			t.Fatal(err)
		}
		var m relayed
		if err := json.Unmarshal(data, &m); err != nil {
			t.Fatalf("%v: %s", err, data)
		}
		return m, string(data)
	}
	member := dial("/api/scenes/"+id+"/ws", admin)
	next(member) // hello
	guest := dial("/api/public/s/"+edit.Token+"/ws?name=Ana", "")
	next(guest)  // hello
	next(member) // join

	send := func(c *websocket.Conn, msg string) {
		t.Helper()
		if err := c.Write(ctx, websocket.MessageText, []byte(msg)); err != nil {
			t.Fatal(err)
		}
	}
	for _, pair := range []struct{ from, to *websocket.Conn }{{guest, member}, {member, guest}} {
		for _, hostile := range hostileElements {
			// Alone, nothing is passed on; with an honest element, only that one is. The
			// pointer that follows shows nothing else was in the queue.
			send(pair.from, `{"t":"update","elements":[`+hostile+`]}`)
			send(pair.from, `{"t":"update","mark":"m","elements":[`+hostile+`,`+honestElement+`,`+hostile+`]}`)
			send(pair.from, `{"t":"pointer"}`)
			m, data := next(pair.to)
			if m.T != "relay" || m.M.T != "update" || m.M.Mark != "m" || len(m.M.Elements) != 1 || string(m.M.Elements[0]) != honestElement || strings.Contains(data, "hostil") {
				t.Fatalf("%s: relayed %s", hostile, data)
			}
			if m, data := next(pair.to); m.M.T != "pointer" {
				t.Fatalf("%s: relayed %s", hostile, data)
			}
		}
		// Accepted types are passed on clean.
		send(pair.from, `{"t":"update","elements":[`+strings.Join(dirtyElements, ",")+`]}`)
		m, data := next(pair.to)
		if ids := checkServed(t, "relayed", m.M.Elements); len(ids) != len(dirtyElements) {
			t.Fatalf("relayed %s", data)
		}
		// The stroke and fill set by hand (#425) are passed on; nothing else in byHand is.
		send(pair.from, `{"t":"update","elements":[{"id":"n","type":"rectangle","version":2,"versionNonce":1,"customData":{"byHand":{"fillStyle":"cross-hatch","strokeStyle":"hostil","html":"hostil"}}}]}`)
		if _, data := next(pair.to); !strings.Contains(data, `"customData":{"byHand":{"fillStyle":"cross-hatch"}}`) || strings.Contains(data, "hostil") {
			t.Fatalf("relayed %s", data)
		}
		// An honest message goes on as it came.
		honest := `{"t":"update","elements":[` + honestElement + `],"extra":{"a":1}}`
		send(pair.from, honest)
		if _, data := next(pair.to); !strings.Contains(data, honest) {
			t.Fatalf("an honest update was rewritten: %s", data)
		}
		// A message that is not a list of elements is not passed on.
		for _, odd := range []string{`{"t":"update"}`, `{"t":"update","elements":{"id":"a","type":"iframe"}}`, `{"t":"update","elements":[]}`, `{"t":"update","elements":"iframe"}`} {
			send(pair.from, odd)
		}
		send(pair.from, `{"t":"pointer"}`)
		if m, data := next(pair.to); m.M.T != "pointer" {
			t.Fatalf("relayed %s", data)
		}
	}
}

func TestScreenUpdate(t *testing.T) {
	if out := screenUpdate([]byte(`{"t":"update","elements":[` + hostileElements[0] + `]}`)); out != nil {
		t.Fatalf("relayed %s", out)
	}
	in := `{"t":"update","elements":[` + honestElement + `]}`
	if out := screenUpdate([]byte(in)); string(out) != in {
		t.Fatalf("rewrote %s", out)
	}
	// A second "elements" key: the last is the one the browsers read.
	out := screenUpdate([]byte(`{"t":"update","elements":[` + honestElement + `],"elements":[` + hostileElements[0] + `,` + honestElement + `]}`))
	if strings.Contains(string(out), "iframe") || strings.Count(string(out), `"elements"`) != 1 {
		t.Fatalf("relayed %s", out)
	}
}
