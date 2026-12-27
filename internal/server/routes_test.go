package server

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/jackc/pgx/v5"

	"github.com/renatobardi/oute-draw/internal/store"
)

const alice, bob = "alice@exemplo.test", "bob@exemplo.test"

// twoTenants is twoWorkspaces with a person on each side: alice owns the first workspace
// (slug "oute") and is nobody in the neighbour ("vizinho"); bob is the reverse.
func twoTenants(t *testing.T) (e *env, a, b string) {
	t.Helper()
	e, a, b = twoWorkspaces(t)
	// Signing in is what creates a person, and (until #277) makes them a member of the first workspace.
	e.want(e.do("GET", "/api/me", alice, nil), 200)
	e.want(e.do("GET", "/api/me", bob, nil), 200)
	e.sql(`UPDATE memberships SET role = 'owner' WHERE workspace_id = $1 AND user_id = (SELECT id FROM users WHERE email = $2)`, a, alice)
	e.sql(`DELETE FROM memberships WHERE user_id = (SELECT id FROM users WHERE email = $1)`, bob)
	e.sql(`INSERT INTO memberships (workspace_id, user_id, role) SELECT $1, id, 'owner' FROM users WHERE email = $2`, b, bob)
	e.srv.forgetUsers()
	return e, a, b
}

// fill writes a real address out of a route pattern, with the keys of seed n (the rows
// twoWorkspaces wrote: seed 1 in the first workspace, seed 2 in the neighbour).
func fill(t *testing.T, pattern, slug string, n int) (method, path string) {
	t.Helper()
	method, path, _ = strings.Cut(pattern, " ")
	what := map[string]int{"users": 1, "collections": 2, "scenes": 3, "trash": 3, "tokens": 7, "icons": 9, "invites": 10, "team-styles": 11, "team-templates": 12}
	parts := strings.Split(path, "/")
	for i, p := range parts {
		switch p {
		case "{workspace}":
			parts[i] = slug
		case "{id}":
			k, ok := what[parts[i-1]]
			if !ok {
				t.Fatalf("%s: {id} of %q is of what? Teach fill.", pattern, parts[i-1])
			}
			parts[i] = seedID(n, k)
		case "{vid}":
			parts[i] = seedID(n, 4)
		case "{sid}":
			parts[i] = seedID(n, 5)
		case "{cid}":
			parts[i] = seedID(n, 6)
		case "{eid}":
			parts[i] = seedID(n, 8)
		case "{fileId}":
			parts[i] = "f1"
		default:
			if strings.HasPrefix(p, "{") {
				t.Fatalf("%s: unknown parameter %s. Teach fill.", pattern, p)
			}
		}
	}
	return method, strings.Join(parts, "/")
}

// ask sends the request a route might accept: a body with the fields the handlers read,
// pointing wherever it can at the rows of seed n.
func (e *env) ask(method, path, email string, n int) resp {
	e.t.Helper()
	if strings.Contains(path, "/files/") && method == "PUT" {
		return e.do(method, path, email, []byte("\x89PNG\r\n\x1a\nintruso"), "Content-Type", "image/png")
	}
	if method == "GET" || method == "DELETE" {
		return e.do(method, path, email, nil)
	}
	return e.do(method, path, email, map[string]any{
		"title": "intruso", "name": "intruso", "label": "intruso", "body": "intruso", "role": "viewer", "mode": "edit",
		"collectionId": seedID(n, 2), "threadId": seedID(n, 6), "mentions": []string{seedID(n, 1)},
		"elements": []json.RawMessage{json.RawMessage(`{"id":"intruso","type":"rectangle","version":9,"versionNonce":1}`)},
		"appState": map[string]any{}, "slideOrder": []string{}, "resolved": true, "x": 1, "y": 1,
		"scopes": []string{"read"}, "style": map[string]any{}, "presets": []any{}, "data": "AA==",
	}, "Content-Type", "application/json")
}

// What only the neighbour has: nothing of this may come back to somebody of the first workspace.
func neighbourMarks() []string {
	marks := []string{"vivo-2", "morto-2", "embed-2", "icone-2", "p2@exemplo.test"}
	for k := 1; k <= 9; k++ {
		marks = append(marks, seedID(2, k))
	}
	marks = append(marks, seedID(2, 11), seedID(2, 12), "estilo-2", "modelo-2")
	return marks
}

// snapshot is a fingerprint of every row a workspace has, table by table.
func snapshot(t *testing.T, conn *pgx.Conn, ws string) map[string]string {
	t.Helper()
	out := map[string]string{}
	tables := scopedTables
	var styles bool
	if err := conn.QueryRow(context.Background(), `SELECT to_regclass('team_styles') IS NOT NULL`).Scan(&styles); err != nil {
		t.Fatal(err)
	}
	if styles { // the table of the styles is from migration 0035; some tests run on a schema from before
		tables = append([]string{"team_styles"}, scopedTables...)
	}
	var templates bool
	if err := conn.QueryRow(context.Background(), `SELECT to_regclass('team_templates') IS NOT NULL`).Scan(&templates); err != nil {
		t.Fatal(err)
	}
	if templates { // from migration 0036
		tables = append([]string{"team_templates", "team_template_files"}, tables...)
	}
	for _, table := range tables {
		var sum string
		q := "SELECT count(*) || ':' || coalesce(md5(string_agg(md5(x::text), '' ORDER BY md5(x::text))), '') FROM " + pgx.Identifier{table}.Sanitize() + " x WHERE workspace_id = $1"
		if err := conn.QueryRow(context.Background(), q, ws).Scan(&sum); err != nil {
			t.Fatal(err)
		}
		out[table] = sum
	}
	return out
}

// Every route that names a workspace, walked by an owner of ANOTHER workspace: each one
// answers 404, as it would for a workspace that does not exist. The list of routes is the
// one the server registered, so a new route is walked without anybody remembering to.
func TestEveryWorkspaceRouteIsClosedToOutsiders(t *testing.T) {
	e, _, b := twoTenants(t)
	if len(e.srv.routes) < 60 {
		t.Fatalf("the server registered %d workspace routes; the walk would prove little", len(e.srv.routes))
	}
	before := snapshot(t, testConn(t), b)
	for _, pattern := range e.srv.routes {
		method, path := fill(t, pattern, "vizinho", 2)
		for _, p := range []string{path, path + "?permanent=1&all=1&trash=1&q=Desenho"} {
			r := e.ask(method, p, alice, 2)
			if r.status != http.StatusNotFound {
				t.Errorf("%s %s as an owner of another workspace = %d, want 404; body: %.200s", method, p, r.status, r.body)
			}
			for _, mark := range neighbourMarks() {
				if bytes.Contains(r.body, []byte(mark)) {
					t.Errorf("%s %s answered with %q, which is the neighbour's", method, p, mark)
				}
			}
		}
		// A workspace that does not exist answers the same, so the two cannot be told apart.
		method, ghost := fill(t, pattern, "nao-existe", 2)
		if r := e.ask(method, ghost, alice, 2); r.status != http.StatusNotFound {
			t.Errorf("%s %s (no such workspace) = %d, want 404", method, ghost, r.status)
		}
		// And the address from before workspaces means the first one: bob is nobody there.
		legacy := strings.Replace(path, "/api/w/vizinho/", "/api/", 1)
		method, _ = fill(t, pattern, "x", 1)
		legacy = strings.NewReplacer(seedID(2, 1), seedID(1, 1), seedID(2, 2), seedID(1, 2), seedID(2, 3), seedID(1, 3), seedID(2, 4), seedID(1, 4),
			seedID(2, 5), seedID(1, 5), seedID(2, 6), seedID(1, 6), seedID(2, 7), seedID(1, 7), seedID(2, 8), seedID(1, 8), seedID(2, 9), seedID(1, 9), seedID(2, 11), seedID(1, 11), seedID(2, 12), seedID(1, 12)).Replace(legacy)
		if r := e.ask(method, legacy, bob, 1); r.status != http.StatusNotFound {
			t.Errorf("%s %s as somebody who is not in the first workspace = %d, want 404; body: %.200s", method, legacy, r.status, r.body)
		}
	}
	after := snapshot(t, testConn(t), b)
	for table := range before {
		if before[table] != after[table] {
			t.Errorf("%s: the neighbour's rows changed during the walk (%s → %s)", table, before[table], after[table])
		}
	}
	// Hostile names where the workspace goes.
	for _, slug := range []string{"VIZINHO", "vizinho%2f..", "..", "%2e%2e", "oute%00", "vizinho;x", b, "*", "%25", strings.Repeat("a", 5000)} {
		r := e.do("GET", "/api/w/"+slug+"/scenes", alice, nil)
		// A name that the address cleans away ("..") lands on her own workspace; whatever
		// the name does, it never opens the neighbour's.
		for _, mark := range neighbourMarks() {
			if bytes.Contains(r.body, []byte(mark)) {
				t.Errorf("GET /api/w/%.40s/scenes = %d, with %q of the neighbour", slug, r.status, mark)
			}
		}
		if r.status == http.StatusOK && !strings.Contains(slug, "..") && !strings.Contains(slug, "%2e") {
			t.Errorf("GET /api/w/%.40s/scenes = 200: %.100s", slug, r.body)
		}
	}
}

// The same routes, walked by an owner INSIDE her own workspace with the ids of the
// neighbour's rows: nothing of the neighbour comes back, and nothing of it changes. And so
// that this proves something, the neighbour's own owner does reach those rows.
func TestIdsOfAnotherWorkspaceReachNothing(t *testing.T) {
	e, a, b := twoTenants(t)
	conn := testConn(t)
	before := snapshot(t, conn, b)
	for _, pattern := range e.srv.routes {
		method, path := fill(t, pattern, "oute", 2)
		for _, p := range []string{path, path + "?permanent=1&all=1"} {
			r := e.ask(method, p, alice, 2)
			// 501 is the server saying it has no AI configured, before it looks at anything.
			if r.status >= 500 && r.status != http.StatusNotImplemented {
				t.Errorf("%s %s with the neighbour's ids = %d; body: %.200s", method, p, r.status, r.body)
			}
			for _, mark := range neighbourMarks() {
				// Her own request echoes what she sent: an id she typed is not a leak.
				if bytes.Contains(r.body, []byte(mark)) && r.status < 300 && method == "GET" {
					t.Errorf("%s %s answered %d with %q, which is the neighbour's: %.300s", method, p, r.status, mark, r.body)
				}
			}
			// With the neighbour's key in the address, a read finds nothing.
			if method == "GET" && strings.Contains(pattern, "{id}") && !strings.Contains(pattern, "/users/") && r.status == http.StatusOK {
				if s := strings.TrimSpace(string(r.body)); s != "[]" && s != "null" {
					t.Errorf("%s %s read something with the neighbour's id: %.200s", method, p, r.body)
				}
			}
		}
	}
	after := snapshot(t, conn, b)
	for _, table := range scopedTables {
		if before[table] != after[table] {
			t.Errorf("%s: the neighbour's rows changed (%s → %s)", table, before[table], after[table])
		}
	}
	// The neighbour's owner reaches them, through the same routes.
	var sc sceneResp
	e.want(e.do("GET", "/api/w/vizinho/scenes/"+seedID(2, 3), bob, nil), 200).json(t, &sc)
	if sc.Scene.ID != seedID(2, 3) {
		t.Fatalf("bob opened %q in his own workspace", sc.Scene.ID)
	}
	var list []struct{ ID string }
	e.want(e.do("GET", "/api/w/vizinho/scenes", bob, nil), 200).json(t, &list)
	if len(list) != 1 || list[0].ID != seedID(2, 3) {
		t.Fatalf("bob lists %+v in his workspace, want its one drawing", list)
	}
	e.want(e.do("GET", "/api/w/oute/scenes", alice, nil), 200).json(t, &list)
	for _, s := range list {
		if s.ID == seedID(2, 3) {
			t.Fatal("alice's list has the neighbour's drawing")
		}
	}
	// What bob writes through his address lands in his workspace, not in the first.
	var made struct{ ID string }
	e.want(e.do("POST", "/api/w/vizinho/scenes", bob, map[string]any{"title": "do vizinho"}), 201).json(t, &made)
	if n := countRows(t, conn, "scenes", "WHERE id = $1 AND workspace_id = $2", made.ID, b); n != 1 {
		t.Errorf("the drawing bob made is not in his workspace")
	}
	if n := countRows(t, conn, "scenes", "WHERE title = 'do vizinho' AND workspace_id = $1", a); n != 0 {
		t.Errorf("the drawing bob made is in the first workspace")
	}
}

// The live room is named by the id of the drawing. Nobody joins the room of a drawing
// that is not of the workspace they came in through, whatever the id.
func TestTheLiveRoomOfAnotherWorkspaceIsClosed(t *testing.T) {
	e, _, _ := twoTenants(t)
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	wsURL := "ws" + strings.TrimPrefix(e.url, "http")
	dial := func(path, email string) (*websocket.Conn, int) {
		h := http.Header{}
		h.Set("X-Forwarded-Email", email)
		c, res, err := websocket.Dial(ctx, wsURL+path, &websocket.DialOptions{HTTPHeader: h})
		if err != nil {
			if res == nil {
				t.Fatalf("%s: %v", path, err)
			}
			return nil, res.StatusCode
		}
		t.Cleanup(func() { c.CloseNow() })
		return c, 0
	}
	theirs := seedID(2, 3)
	for _, path := range []string{
		"/api/w/vizinho/scenes/" + theirs + "/ws", // not her workspace
		"/api/w/oute/scenes/" + theirs + "/ws",    // her workspace, the neighbour's drawing
		"/api/scenes/" + theirs + "/ws",           // the address from before, the neighbour's drawing
		"/api/w/oute/scenes/" + store.NewID() + "/ws",
		"/api/w/oute/scenes/not-an-id/ws",
	} {
		if c, status := dial(path, alice); c != nil || status != http.StatusNotFound {
			t.Errorf("alice dialing %s: joined = %v, status %d; want 404", path, c != nil, status)
		}
	}
	// Bob is in the room of his drawing; alice, who tried, is not, and hears nothing of it.
	inside, _ := dial("/api/w/vizinho/scenes/"+theirs+"/ws", bob)
	if inside == nil {
		t.Fatal("bob could not join the room of his own drawing")
	}
	_, hello, err := inside.Read(ctx)
	if err != nil || !bytes.Contains(hello, []byte(`"peers":[]`)) {
		t.Fatalf("bob's hello = %s, %v; want an empty room", hello, err)
	}
	// And alice still joins her own.
	if c, status := dial("/api/w/oute/scenes/"+seedID(1, 3)+"/ws", alice); c == nil {
		t.Errorf("alice could not join the room of her own drawing: %d", status)
	}
}

// closes reports whether the server ends the connection within the wait.
func closes(c *websocket.Conn, wait time.Duration) bool {
	ctx, cancel := context.WithTimeout(context.Background(), wait)
	defer cancel()
	for {
		if _, _, err := c.Read(ctx); err != nil {
			return ctx.Err() == nil
		}
	}
}

// A connection lives as long as the access it came in with: revoking the link, or
// changing the member's role, ends it at once instead of at the next visit.
func TestALiveConnectionEndsWithItsAccess(t *testing.T) {
	e := setup(t)
	id := e.newScene("Ao vivo")
	var link store.ShareLink
	e.want(e.do("POST", "/api/scenes/"+id+"/shares", admin, map[string]string{"mode": "edit"}), 201).json(t, &link)
	var other store.ShareLink
	e.want(e.do("POST", "/api/scenes/"+id+"/shares", admin, map[string]string{"mode": "view"}), 201).json(t, &other)
	var me struct{ User store.User }
	e.want(e.do("GET", "/api/me", editor, nil), 200).json(t, &me)

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	wsURL := "ws" + strings.TrimPrefix(e.url, "http")
	dial := func(path, email string) *websocket.Conn {
		h := http.Header{}
		if email != "" {
			h.Set("X-Forwarded-Email", email)
		}
		c, _, err := websocket.Dial(ctx, wsURL+path, &websocket.DialOptions{HTTPHeader: h})
		if err != nil {
			t.Fatalf("%s: %v", path, err)
		}
		t.Cleanup(func() { c.CloseNow() })
		return c
	}
	guest := dial("/api/public/s/"+link.Token+"/ws", "")
	bystander := dial("/api/public/s/"+other.Token+"/ws", "")
	member := dial("/api/scenes/"+id+"/ws", editor)
	boss := dial("/api/scenes/"+id+"/ws", admin)

	e.want(e.do("DELETE", "/api/scenes/"+id+"/shares/"+link.ID, admin, nil), 204)
	if !closes(guest, 3*time.Second) {
		t.Error("the guest of a revoked link is still connected")
	}
	e.want(e.do("PATCH", "/api/users/"+me.User.ID, admin, map[string]string{"role": "viewer"}), 204)
	if !closes(member, 3*time.Second) {
		t.Error("a member whose role changed is still connected with the old one")
	}
	// The others stay: only the access that ended was cut.
	for name, c := range map[string]*websocket.Conn{"the guest of the other link": bystander, "the admin": boss} {
		if closes(c, 700*time.Millisecond) {
			t.Errorf("%s was disconnected too", name)
		}
	}
	// Coming back, each is judged again at the door.
	if _, res, err := websocket.Dial(ctx, wsURL+"/api/public/s/"+link.Token+"/ws", nil); err == nil || res == nil || res.StatusCode != http.StatusNotFound {
		t.Errorf("the revoked link opens the room again: %v", err)
	}
}

// Deleting for good is for who made the drawing and for who administers the workspace.
// The trash, which can be undone, stays open to every editor.
func TestOnlyTheMakerOrAnAdminDeletesForGood(t *testing.T) {
	e := setup(t)
	const ana = "ana@oute.pro"
	create := func(email string) string {
		var out struct{ ID string }
		e.want(e.do("POST", "/api/scenes", email, map[string]any{"title": "de " + email}), 201).json(t, &out)
		return out.ID
	}
	mine, hers := create(editor), create(ana)
	// Another editor may trash it, and bring it back; not purge it.
	e.want(e.do("DELETE", "/api/scenes/"+mine, ana, nil), 204)
	if r := e.do("DELETE", "/api/scenes/"+mine+"?permanent=1", ana, nil); r.status != http.StatusForbidden {
		t.Fatalf("an editor purging somebody else's drawing = %d, want 403", r.status)
	}
	e.want(e.do("POST", "/api/scenes/"+mine+"/restore", ana, nil), 204)
	e.want(e.do("GET", "/api/scenes/"+mine, editor, nil), 200)
	e.want(e.do("DELETE", "/api/scenes/"+mine, ana, nil), 204)
	if r := e.do("DELETE", "/api/scenes/"+mine+"?permanent=1", ana, nil); r.status != http.StatusForbidden {
		t.Fatalf("an editor purging somebody else's drawing from the trash = %d, want 403", r.status)
	}
	e.want(e.do("POST", "/api/scenes/"+mine+"/restore", ana, nil), 204)
	if r := e.do("DELETE", "/api/scenes/"+mine+"?permanent=1", "leitor@oute.pro", nil); r.status != http.StatusForbidden {
		t.Fatalf("purging as whoever just arrived = %d, want 403", r.status)
	}
	// Who made it may; so may an admin, of somebody else's. (Only what is in the trash is purged.)
	e.want(e.do("DELETE", "/api/scenes/"+mine, editor, nil), 204)
	e.want(e.do("DELETE", "/api/scenes/"+hers, ana, nil), 204)
	e.want(e.do("DELETE", "/api/scenes/"+mine+"?permanent=1", editor, nil), 204)
	e.want(e.do("GET", "/api/scenes/"+mine, editor, nil), 404)
	e.want(e.do("DELETE", "/api/scenes/"+hers+"?permanent=1", admin, nil), 204)
	e.want(e.do("GET", "/api/scenes/"+hers, ana, nil), 404)
	// A drawing that is not there is a 404 for the editor, not a 403 that says it exists.
	if r := e.do("DELETE", "/api/scenes/"+store.NewID()+"?permanent=1", ana, nil); r.status != http.StatusNotFound {
		t.Fatalf("purging a drawing that does not exist = %d, want 404", r.status)
	}
}

// A suspended workspace is read and not written, shows nothing in public and serves no
// agent. One that is being deleted is, for everyone, not there.
func TestASuspendedWorkspaceAndOneThatIsGoing(t *testing.T) {
	e := setup(t)
	id := e.newScene("Desenho")
	var link store.ShareLink
	e.want(e.do("POST", "/api/scenes/"+id+"/shares", admin, map[string]string{"mode": "edit"}), 201).json(t, &link)
	var embed struct{ Token string }
	e.want(e.do("POST", "/api/scenes/"+id+"/embeds", admin, map[string]string{}), 201).json(t, &embed)
	tok := e.token(admin, "read", "write")
	e.want(e.agent("GET", "/api/v1/scenes", tok.Secret, nil), 200)
	e.want(e.do("GET", "/api/public/s/"+link.Token, "", nil), 200)
	e.want(e.do("GET", "/api/public/s/"+embed.Token+"/embed.svg", "", nil), 200)

	status := func(s string) {
		e.sql(`UPDATE workspaces SET status = $1, deleting_at = CASE WHEN $1 = 'deleting' THEN now() END`, s)
		e.srv.forgetUsers()
	}
	status("suspended")
	e.want(e.do("GET", "/api/scenes", admin, nil), 200)
	e.want(e.do("GET", "/api/scenes/"+id, admin, nil), 200)
	for _, w := range [][2]string{{"POST", "/api/scenes"}, {"PATCH", "/api/scenes/" + id}, {"DELETE", "/api/scenes/" + id},
		{"PUT", "/api/scenes/" + id + "/content"}, {"POST", "/api/scenes/" + id + "/comments"}, {"POST", "/api/scenes/" + id + "/shares"},
		{"POST", "/api/w/oute/scenes"}, {"PUT", "/api/w/oute/scenes/" + id + "/content"}} {
		if r := e.ask(w[0], w[1], admin, 1); r.status != http.StatusForbidden {
			t.Errorf("%s %s in a suspended workspace = %d, want 403; %.120s", w[0], w[1], r.status, r.body)
		}
	}
	for _, path := range []string{"/api/public/s/" + link.Token, "/api/public/s/" + link.Token + "/info", "/api/public/s/" + link.Token + "/comments",
		"/api/public/s/" + embed.Token + "/embed.svg"} {
		if r := e.do("GET", path, "", nil); r.status != http.StatusNotFound {
			t.Errorf("GET %s of a suspended workspace = %d, want 404", path, r.status)
		}
	}
	if r := e.do("PUT", "/api/public/s/"+link.Token+"/content", "", map[string]any{"elements": []any{}}); r.status != http.StatusNotFound {
		t.Errorf("a guest writing into a suspended workspace = %d, want 404", r.status)
	}
	if r := e.agent("GET", "/api/v1/scenes", tok.Secret, nil); r.status != http.StatusForbidden {
		t.Errorf("an agent in a suspended workspace = %d, want 403", r.status)
	}
	var sc sceneResp
	e.want(e.do("GET", "/api/scenes/"+id, admin, nil), 200).json(t, &sc)
	if sc.Access.CanEdit {
		t.Error("a suspended workspace tells its admin the drawing can be edited")
	}

	status("deleting")
	for _, path := range []string{"/api/scenes", "/api/scenes/" + id, "/api/w/oute/scenes", "/api/users"} {
		if r := e.do("GET", path, admin, nil); r.status != http.StatusNotFound {
			t.Errorf("GET %s of a workspace being deleted = %d, want 404", path, r.status)
		}
	}
	if r := e.agent("GET", "/api/v1/scenes", tok.Secret, nil); r.status != http.StatusUnauthorized {
		t.Errorf("an agent of a workspace being deleted = %d, want 401", r.status)
	}
	if r := e.do("GET", "/api/public/s/"+link.Token, "", nil); r.status != http.StatusNotFound {
		t.Errorf("a link into a workspace being deleted = %d, want 404", r.status)
	}
	// The person still exists, and no longer sees that workspace in the list.
	var me struct {
		Workspaces []store.MemberWorkspace
	}
	e.want(e.do("GET", "/api/me", admin, nil), 200).json(t, &me)
	if len(me.Workspaces) != 0 {
		t.Errorf("/api/me lists a workspace that is being deleted: %+v", me.Workspaces)
	}

	status("active")
	e.want(e.do("POST", "/api/scenes", admin, map[string]any{"title": "de volta"}), 201)
	e.want(e.do("GET", "/api/public/s/"+link.Token, "", nil), 200)
	e.want(e.agent("GET", "/api/v1/scenes", tok.Secret, nil), 200)
}

// An API token works in the workspace it was made in, with the role its owner has there
// now, and nowhere else.
func TestATokenBelongsToOneWorkspace(t *testing.T) {
	e, _, b := twoTenants(t)
	var tok tokenResp
	e.want(e.do("POST", "/api/w/vizinho/tokens", bob, map[string]any{"name": "agente", "scopes": []string{"read", "write"}}), 201).json(t, &tok)
	if n := countRows(t, testConn(t), "api_tokens", "WHERE id = $1 AND workspace_id = $2", tok.Token.ID, b); n != 1 {
		t.Fatal("the token is not of the workspace it was made in")
	}
	r := e.want(e.agent("GET", "/api/v1/scenes", tok.Secret, nil), 200)
	if !bytes.Contains(r.body, []byte(seedID(2, 3))) || bytes.Contains(r.body, []byte(seedID(1, 3))) {
		t.Errorf("the token lists %s; want the drawing of its workspace and only that", r.body)
	}
	e.want(e.agent("GET", "/api/v1/scenes/"+seedID(2, 3), tok.Secret, nil), 200)
	for _, path := range []string{"/api/v1/scenes/" + seedID(1, 3), "/api/v1/scenes/" + seedID(1, 3) + "/comments"} {
		if r := e.agent("GET", path, tok.Secret, nil); r.status != http.StatusNotFound {
			t.Errorf("GET %s with a token of another workspace = %d, want 404; %.150s", path, r.status, r.body)
		}
	}
	if r := e.agent("PUT", "/api/v1/scenes/"+seedID(1, 3)+"/code", tok.Secret, map[string]any{"code": "a\n"}); r.status < 400 {
		t.Errorf("a token of another workspace rewrote a drawing: %d", r.status)
	}
	// The trail of the call is of the token's workspace.
	if n := countRows(t, testConn(t), "api_calls", "WHERE token_id = $1 AND workspace_id IS DISTINCT FROM $2", tok.Token.ID, b); n != 0 {
		t.Errorf("%d calls of the token were recorded outside its workspace", n)
	}
	// Its owner rebased to a reader: the token writes no more, from the next call.
	e.sql(`UPDATE memberships SET role = 'viewer' WHERE workspace_id = $1 AND user_id = $2`, b, tok.Token.UserID)
	e.srv.forgetUsers()
	if r := e.agent("POST", "/api/v1/scenes", tok.Secret, map[string]any{"title": "x", "code": "a\n"}); r.status != http.StatusForbidden {
		t.Errorf("a token whose owner became a reader created a drawing: %d", r.status)
	}
	// Its owner out of the workspace: the token is dead.
	e.sql(`DELETE FROM memberships WHERE workspace_id = $1 AND user_id = $2`, b, tok.Token.UserID)
	e.srv.forgetUsers()
	if r := e.agent("GET", "/api/v1/scenes", tok.Secret, nil); r.status != http.StatusUnauthorized {
		t.Errorf("a token whose owner left the workspace = %d, want 401", r.status)
	}
	// And bob, out of every workspace, reaches nothing, but is still somebody.
	e.want(e.do("GET", "/api/w/vizinho/scenes", bob, nil), 404)
	e.want(e.do("GET", "/api/me", bob, nil), 200)
}

// Who am I: the workspaces I am in, each with my role there. The role at the top is the
// one the screens from before workspaces read, which know no "owner".
func TestMeListsMyWorkspaces(t *testing.T) {
	e, a, b := twoTenants(t)
	var me struct {
		User       store.User
		Workspaces []store.MemberWorkspace
	}
	e.want(e.do("GET", "/api/me", alice, nil), 200).json(t, &me)
	if me.User.Role != "admin" || len(me.Workspaces) != 1 || me.Workspaces[0].ID != a || me.Workspaces[0].Slug != "oute" || me.Workspaces[0].Role != "owner" {
		t.Errorf("alice: role %q, workspaces %+v", me.User.Role, me.Workspaces)
	}
	e.want(e.do("GET", "/api/me", bob, nil), 200).json(t, &me)
	if me.User.Role != "" || len(me.Workspaces) != 1 || me.Workspaces[0].ID != b || me.Workspaces[0].Role != "owner" {
		t.Errorf("bob: role %q, workspaces %+v", me.User.Role, me.Workspaces)
	}
	// The people of a workspace are its members, with the role they have in it.
	var people []store.User
	e.want(e.do("GET", "/api/w/vizinho/users", bob, nil), 200).json(t, &people)
	if len(people) != 2 || people[0].Email != bob || people[0].Role != "owner" || people[1].Email != "p2@exemplo.test" || people[1].Role != "editor" {
		t.Errorf("the neighbour's people: %+v", people)
	}
	e.want(e.do("GET", "/api/w/oute/users", alice, nil), 200).json(t, &people)
	for _, p := range people {
		if p.Email == bob {
			t.Error("bob is listed among the people of a workspace he is not in")
		}
	}
	// An owner is changed by an owner only, and the last one stays.
	var aliceID, bobID string
	c := testConn(t)
	if err := c.QueryRow(context.Background(), `SELECT (SELECT id FROM users WHERE email = $1), (SELECT id FROM users WHERE email = $2)`, alice, bob).Scan(&aliceID, &bobID); err != nil {
		t.Fatal(err)
	}
	if r := e.do("PATCH", "/api/w/oute/users/"+bobID, alice, map[string]string{"role": "admin"}); r.status != http.StatusNotFound {
		t.Errorf("giving a role to somebody of another workspace = %d, want 404", r.status)
	}
	if r := e.do("PATCH", "/api/w/vizinho/users/"+aliceID, bob, map[string]string{"role": "admin"}); r.status != http.StatusNotFound {
		t.Errorf("giving a role to somebody who is not a member = %d, want 404", r.status)
	}
	if n := countRows(t, c, "memberships", "WHERE user_id = $1 AND workspace_id = $2", aliceID, b); n != 0 {
		t.Error("alice became a member of the neighbour by a change of role")
	}
	if r := e.do("PATCH", "/api/w/oute/users/"+aliceID, admin, map[string]string{"role": "viewer"}); r.status != http.StatusForbidden {
		t.Errorf("an admin demoting an owner = %d, want 403", r.status)
	}
	if r := e.do("PATCH", "/api/w/oute/users/"+aliceID, admin, map[string]string{"role": "owner"}); r.status != http.StatusForbidden {
		t.Errorf("an admin naming an owner = %d, want 403", r.status)
	}
}

// A viewer reads the drawing and never the keys to it: neither the links nor the embed
// tokens come out of the server for them, by the address with a workspace or without.
func TestAViewerNeverReceivesTheTokensOfADrawing(t *testing.T) {
	e := setup(t)
	id := e.newScene("Segredos")
	link := e.share(id, map[string]any{"mode": "edit"})
	var embed store.Embed
	e.want(e.do("POST", "/api/scenes/"+id+"/embeds", admin, nil), 201).json(t, &embed)
	const viewer = "leitora@oute.pro"
	e.me(viewer)
	e.sql(`UPDATE memberships SET role = 'viewer' WHERE user_id = (SELECT id FROM users WHERE email = $1)`, viewer)
	e.srv.forgetUsers()
	e.want(e.do("GET", "/api/scenes/"+id, viewer, nil), 200)
	for _, p := range []string{"", "/shares", "/embeds", "/versions", "/comments"} {
		for _, prefix := range []string{"/api/", "/api/w/oute/"} {
			r := e.do("GET", prefix+"scenes/"+id+p, viewer, nil)
			if want := map[bool]int{true: 403, false: 200}[p == "/shares" || p == "/embeds"]; r.status != want {
				t.Errorf("viewer, GET %sscenes/{id}%s = %d, want %d", prefix, p, r.status, want)
			}
			if strings.Contains(string(r.body), link.Token) || strings.Contains(string(r.body), embed.Token) {
				t.Errorf("viewer, GET %sscenes/{id}%s hands out a token", prefix, p)
			}
		}
	}
	// Who edits still sees them.
	e.want(e.do("GET", "/api/scenes/"+id+"/shares", editor, nil), 200)
	e.want(e.do("GET", "/api/scenes/"+id+"/embeds", editor, nil), 200)
}

// Nothing is hung on a drawing the workspace does not have, by any route that writes to one;
// and no link can be made to point across.
func TestADrawingOfAnotherWorkspaceTakesNothing(t *testing.T) {
	e, a, _ := twoTenants(t)
	conn := testConn(t)
	theirs := "/api/w/oute/scenes/" + seedID(2, 3)
	png := []byte("\x89PNG\r\n\x1a\n")
	for _, mode := range []string{"view", "edit"} {
		e.want(e.do("POST", theirs+"/shares", alice, map[string]string{"mode": mode}), 404)
	}
	e.want(e.do("PUT", theirs+"/files/novo", alice, png, "Content-Type", "image/png"), 404)
	e.want(e.do("POST", theirs+"/embeds", alice, map[string]string{}), 404)
	e.want(e.do("POST", theirs+"/comments", alice, map[string]any{"body": "oi"}), 404)
	e.want(e.do("POST", theirs+"/versions", alice, map[string]string{"label": "x"}), 404)
	e.want(e.do("POST", theirs+"/document", alice, []byte{0}, "Content-Type", "application/octet-stream"), 404)
	for _, table := range []string{"share_links", "scene_files", "embed_tokens", "comments", "scene_versions", "scene_doc_updates"} {
		if n := countRows(t, conn, table, "WHERE workspace_id = $1 AND scene_id = $2", a, seedID(2, 3)); n != 0 {
			t.Errorf("%s: %d rows of one workspace hang on the drawing of another", table, n)
		}
	}
	// With her own drawing the same requests pass, and an image sent twice is no error.
	mine := "/api/w/oute/scenes/" + seedID(1, 3)
	e.want(e.do("PUT", mine+"/files/novo", alice, png, "Content-Type", "image/png"), 204)
	e.want(e.do("PUT", mine+"/files/novo", alice, png, "Content-Type", "image/png"), 204)
	e.want(e.do("POST", mine+"/comments", alice, map[string]any{"body": "oi"}), 201)
	var link store.ShareLink
	e.want(e.do("POST", mine+"/shares", alice, map[string]string{"mode": "edit"}), 201).json(t, &link)
	e.want(e.do("GET", "/api/public/s/"+link.Token, "", nil), 200)
	// And the database itself refuses a link that points across (migration 0028).
	if _, err := conn.Exec(context.Background(), `UPDATE share_links SET scene_id = $1 WHERE id = $2`, seedID(2, 3), link.ID); err == nil {
		t.Error("a link was pointed at the drawing of another workspace")
	}
}
