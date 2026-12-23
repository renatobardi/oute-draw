package server

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net/http"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/renatobardi/oute-draw/internal/store"
)

const chief = "chefia@plataforma.test"

// withChief is twoTenants with one admin of the platform, who is in no workspace.
func withChief(t *testing.T) (e *env, a, b string) {
	t.Helper()
	e, a, b = twoTenants(t)
	e.srv.cfg.PlatformAdmins = map[string]bool{chief: true}
	e.want(e.do("GET", "/api/me", chief, nil), 200)
	e.sql(`DELETE FROM memberships WHERE user_id = (SELECT id FROM users WHERE email = $1)`, chief)
	e.srv.forgetUsers()
	return e, a, b
}

func (e *env) platform(id, action string, body any) resp {
	e.t.Helper()
	return e.do("POST", "/api/admin/workspaces/"+id+"/"+action, chief, body)
}

type platformPageView struct {
	Workspaces []struct {
		store.PlatformWorkspace
		First bool
	}
	Next string
}

func (e *env) platformList(query string) platformPageView {
	e.t.Helper()
	var out platformPageView
	e.want(e.do("GET", "/api/admin/workspaces"+query, chief, nil), 200).json(e.t, &out)
	return out
}

func (e *env) dialAs(path, email string) (*websocket.Conn, int) {
	e.t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	h := http.Header{}
	if email != "" {
		h.Set("X-Forwarded-Email", email)
	}
	c, res, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(e.url, "http")+path, &websocket.DialOptions{HTTPHeader: h})
	if err != nil {
		if res == nil {
			return nil, -1
		}
		return nil, res.StatusCode
	}
	e.t.Cleanup(func() { c.CloseNow() })
	return c, 0
}

// Every route of the platform's admins, as the server registered them: for whoever is not
// on the list the answer is, to the last byte, that of an address that does not exist.
func TestThePlatformRoutesDoNotExistForAnybodyElse(t *testing.T) {
	e, _, b := withChief(t)
	if len(e.srv.platform) < 4 {
		t.Fatalf("the server registered %d platform routes", len(e.srv.platform))
	}
	same := func(r resp) string {
		h := r.header.Clone()
		h.Del("Date")
		return fmt.Sprint(r.status, h, string(r.body))
	}
	users := countRows(t, testConn(t), "users", "")
	for _, pattern := range e.srv.platform {
		method, path, _ := strings.Cut(pattern, " ")
		if !strings.HasPrefix(path, "/api/admin/") {
			t.Errorf("%s is outside /api/admin/", pattern)
		}
		path = strings.Replace(path, "{id}", b, 1)
		body := map[string]string{"confirm": "vizinho"}
		// alice and bob own a workspace each; "admin" administers the first; the last ones
		// try to pass for the one on the list.
		for _, who := range []string{alice, bob, admin, "", "ninguem@exemplo.test", "x" + chief, chief + ".br", chief + "," + alice} {
			ghost := e.do(method, "/api/nao-existe/workspaces", who, body)
			for _, p := range []string{path, path + "?q=vizinho"} {
				r := e.do(method, p, who, body)
				if r.status != http.StatusNotFound || same(r) != same(ghost) {
					t.Errorf("%s %s as %q = %s; want what an address that does not exist answers: %s", method, p, who, same(r), same(ghost))
				}
			}
		}
		// Asking from another site is refused like any other write.
		if method != "GET" {
			if r := e.do(method, path, chief, body, "Origin", "https://outro.test"); r.status != http.StatusForbidden {
				t.Errorf("%s %s from another site = %d, want 403", method, path, r.status)
			}
			if r := e.do(method, path, chief, body, "Sec-Fetch-Site", "cross-site"); r.status != http.StatusForbidden {
				t.Errorf("%s %s cross-site = %d, want 403", method, path, r.status)
			}
		}
	}
	conn := testConn(t)
	if n := countRows(t, conn, "workspaces", "WHERE status <> 'active'") + countRows(t, conn, "platform_events", ""); n != 0 {
		t.Errorf("refused requests changed or recorded %d things", n)
	}
	if n := countRows(t, conn, "users", ""); n != users {
		t.Errorf("knocking on these routes created %d people", n-users)
	}
	// With nobody on the list, not even an e-mail that is empty gets in.
	e.srv.cfg.PlatformAdmins = nil
	for _, who := range []string{chief, ""} {
		if r := e.do("GET", "/api/admin/workspaces", who, nil); r.status != http.StatusNotFound {
			t.Errorf("with an empty list, as %q = %d, want 404", who, r.status)
		}
	}
}

// Being on the list opens no workspace: every route that names one, or that means the first
// one, is a 404, and so is the live room.
func TestAPlatformAdminReachesNoContent(t *testing.T) {
	e, _, b := withChief(t)
	before := snapshot(t, testConn(t), b)
	for _, pattern := range e.srv.routes {
		for slug, n := range map[string]int{"vizinho": 2, "oute": 1} {
			method, path := fill(t, pattern, slug, n)
			if r := e.ask(method, path, chief, n); r.status != http.StatusNotFound {
				t.Errorf("%s %s as an admin of the platform = %d, want 404; %.150s", method, path, r.status, r.body)
			}
			if slug == "oute" {
				legacy := strings.Replace(path, "/api/w/oute/", "/api/", 1)
				if r := e.ask(method, legacy, chief, n); r.status != http.StatusNotFound {
					t.Errorf("%s %s as an admin of the platform = %d, want 404", method, legacy, r.status)
				}
			}
		}
	}
	after := snapshot(t, testConn(t), b)
	for _, table := range scopedTables {
		if before[table] != after[table] {
			t.Errorf("%s changed during the walk", table)
		}
	}
	// The screen learns it from a boolean, which says nothing else.
	for who, want := range map[string]string{chief: `"platformAdmin":true`, alice: `"platformAdmin":false`} {
		if r := e.do("GET", "/api/me", who, nil); !bytes.Contains(r.body, []byte(want)) || (who == alice && bytes.Contains(r.body, []byte(chief))) {
			t.Errorf("/api/me of %s: %s; want %s", who, r.body, want)
		}
	}
}

// The list says who owns what and how much there is, and never what is in it.
func TestThePlatformListHasOnlyMetadata(t *testing.T) {
	e, a, b := withChief(t)
	const mark = "ZEBRA-9731"
	scene := "/api/w/vizinho/scenes/" + seedID(2, 3)
	e.want(e.do("PATCH", scene, bob, map[string]any{"title": mark + " título"}), 204)
	e.want(e.do("PUT", scene+"/content", bob, map[string]any{"elements": raw(`{"id":"t","type":"text","text":"` + mark + `","version":3,"versionNonce":1}`)}), 200)
	e.want(e.do("POST", scene+"/comments", bob, map[string]any{"body": mark + " comentário"}), 201)
	e.want(e.do("POST", scene+"/versions", bob, map[string]string{"label": mark + " versão"}), 201)
	e.want(e.do("POST", "/api/w/vizinho/collections", bob, map[string]string{"name": mark + " coleção"}), 201)
	e.want(e.do("POST", "/api/w/vizinho/tokens", bob, map[string]any{"name": mark + " token", "scopes": []string{"read"}}), 201)
	e.sql(`UPDATE scene_files SET file_id = $1 WHERE workspace_id = $2`, mark+"-arquivo", b)
	e.sql(`UPDATE team_icons SET name = $1 WHERE workspace_id = $2`, mark+" ícone", b)
	e.sql(`UPDATE workspaces SET name = 'Vizinho 100% _teste_' WHERE id = $1`, b)

	planted := []string{mark, "vivo-2", "embed-2", "icone-2"}
	var bodies [][]byte
	for _, q := range []string{"", "?q=vizinho", "?q=" + mark, "?q=" + seedID(2, 3)} {
		r := e.want(e.do("GET", "/api/admin/workspaces"+q, chief, nil), 200)
		bodies = append(bodies, r.body)
	}
	for _, c := range []struct {
		action string
		body   any
	}{{"suspend", map[string]string{}}, {"suspend", map[string]string{}}, {"reactivate", map[string]string{}}, {"delete", map[string]string{"confirm": "x"}}, {"delete", map[string]string{"confirm": "vizinho"}}} {
		bodies = append(bodies, e.platform(b, c.action, c.body).body)
	}
	for _, body := range bodies {
		for _, p := range planted {
			if bytes.Contains(body, []byte(p)) {
				t.Errorf("an answer to the platform's admin has %q: %.300s", p, body)
			}
		}
	}
	e.want(e.do("POST", "/api/workspaces/vizinho/keep", bob, nil), 200)

	got := e.platformList("")
	if len(got.Workspaces) != 2 || got.Next != "" {
		t.Fatalf("the list: %+v", got)
	}
	// The newest first.
	w, first := got.Workspaces[0], got.Workspaces[1]
	if w.ID != b || w.Slug != "vizinho" || w.Status != "active" || w.OwnerEmail != bob || w.OwnerName != "bob" || w.Owners != 1 || w.Members != 2 || w.Scenes != 1 ||
		w.LastSeenAt == nil || w.CreatedAt.IsZero() || w.First {
		t.Errorf("the neighbour in the list: %+v", w)
	}
	if first.ID != a || !first.First || first.OwnerEmail != alice {
		t.Errorf("the first workspace in the list: %+v", first)
	}
	// The search: name, address and owner; nothing in it is a pattern, and content is not searched.
	for q, want := range map[string]int{"VIZ": 1, "bob%40": 1, "oute": 1, "100%25": 1, "%25": 1, "_teste": 1, "%27": 0, "%5C": 0, "p2%40exemplo": 0, mark: 0,
		"%00viz": 1, "%FFviz": 1, strings.Repeat("z", 5000): 0, "%20%20": 2} {
		if n := len(e.platformList("?q=" + q).Workspaces); n != want {
			t.Errorf("searching %.20q found %d, want %d", q, n, want)
		}
	}
	for _, bad := range []string{"x", "1_x", "-1_" + b, "1%00_" + b} {
		if r := e.do("GET", "/api/admin/workspaces?before="+bad, chief, nil); r.status != http.StatusBadRequest {
			t.Errorf("before=%q = %d, want 400", bad, r.status)
		}
	}
}

func TestThePlatformListComesInPages(t *testing.T) {
	e, _, _ := withChief(t)
	// Many born in the same instant, so the page breaks inside a tie.
	e.sql(`INSERT INTO workspaces (id, slug, name, created_at) SELECT gen_random_uuid(), 'muitos-' || i, 'Muitos ' || i, now() - make_interval(mins => i / 40) FROM generate_series(1, 120) i`)
	seen := map[string]bool{}
	next, pages := "", 0
	for {
		p := e.platformList("?q=muitos&before=" + next)
		if len(p.Workspaces) > platformPage {
			t.Fatalf("a page of %d", len(p.Workspaces))
		}
		for _, w := range p.Workspaces {
			if seen[w.ID] {
				t.Fatalf("%s came twice", w.Slug)
			}
			seen[w.ID] = true
		}
		pages++
		if next = p.Next; next == "" {
			break
		}
	}
	if len(seen) != 120 || pages != 3 {
		t.Errorf("%d workspaces in %d pages, want 120 in 3", len(seen), pages)
	}
}

// Suspending, through the route: the whole of what a suspended workspace still answers. The
// writes are the ones the server registered, so a new route is walked without anybody
// remembering to.
func TestASuspendedWorkspaceOnlyReads(t *testing.T) {
	e, _, b := withChief(t)
	freeExports(e)
	conn := testConn(t)
	var tok tokenResp
	e.want(e.do("POST", "/api/w/vizinho/tokens", bob, map[string]any{"name": "agente", "scopes": []string{"read", "write"}}), 201).json(t, &tok)
	room := "/api/w/vizinho/scenes/" + seedID(2, 3) + "/ws"
	e.sql(`UPDATE share_links SET mode = 'edit' WHERE workspace_id = $1`, b)
	live, _ := e.dialAs(room, bob)
	guest, _ := e.dialAs("/api/public/s/vivo-2/ws", "")
	other, _ := e.dialAs("/api/w/oute/scenes/"+seedID(1, 3)+"/ws", alice)
	if live == nil || guest == nil || other == nil {
		t.Fatal("could not open the live connections")
	}
	e.want(e.do("GET", "/api/public/s/embed-2/embed.svg", "", nil), 200)

	e.want(e.platform(b, "suspend", map[string]string{"reason": "abuso"}), 204)

	if !closes(live, 3*time.Second) || !closes(guest, 3*time.Second) {
		t.Error("a live connection into the suspended workspace stayed open")
	}
	if closes(other, 500*time.Millisecond) {
		t.Error("a connection into another workspace was ended")
	}
	before := snapshot(t, conn, b)
	refused, read := 0, 0
	for _, pattern := range e.srv.routes {
		method, path := fill(t, pattern, "vizinho", 2)
		if withoutWorkspace(pattern) == "POST /api/leave" {
			continue // below
		}
		for _, p := range []string{path, path + "?permanent=1"} {
			r := e.ask(method, p, bob, 2)
			if method != "GET" || strings.HasSuffix(pattern, "/ws") {
				if r.status != http.StatusForbidden || !bytes.Contains(r.body, []byte(suspendedMessage)) {
					t.Errorf("%s %s in a suspended workspace = %d %.150s, want 403 saying why", method, p, r.status, r.body)
				}
				refused++
			} else {
				if r.status == http.StatusForbidden || r.status >= 500 && r.status != http.StatusNotImplemented {
					t.Errorf("%s %s in a suspended workspace = %d %.150s; its owner still reads", method, p, r.status, r.body)
				}
				read++
			}
		}
	}
	if refused < 80 || read < 40 {
		t.Fatalf("the walk refused %d and read %d: it proves little", refused, read)
	}
	after := snapshot(t, conn, b)
	for _, table := range scopedTables {
		if before[table] != after[table] {
			t.Errorf("%s changed in a suspended workspace", table)
		}
	}
	if c, status := e.dialAs(room, bob); c != nil || status != http.StatusForbidden {
		t.Errorf("the live room of a suspended workspace: %d, want 403", status)
	}
	if c, status := e.dialAs("/api/public/s/vivo-2/ws", ""); c != nil || status != http.StatusNotFound {
		t.Errorf("the live room by the link: %d, want 404", status)
	}
	for _, path := range []string{"/api/public/s/vivo-2", "/api/public/s/vivo-2/info", "/api/public/s/vivo-2/comments", "/api/public/s/vivo-2/document", "/api/public/s/embed-2/embed.svg"} {
		if r := e.do("GET", path, "", nil); r.status != http.StatusNotFound || bytes.Contains(r.body, []byte("suspend")) {
			t.Errorf("GET %s = %d %s, want a plain 404", path, r.status, r.body)
		}
	}
	for _, w := range [][2]string{{"PUT", "/content"}, {"POST", "/comments"}, {"POST", "/unlock"}, {"POST", "/document"}} {
		if r := e.do(w[0], "/api/public/s/vivo-2"+w[1], "", map[string]any{}); r.status != http.StatusNotFound {
			t.Errorf("%s %s by the link = %d, want 404", w[0], w[1], r.status)
		}
	}
	for _, c := range [][2]string{{"GET", "/api/v1/scenes"}, {"POST", "/api/v1/scenes"}, {"POST", "/mcp"}} {
		if r := e.agent(c[0], c[1], tok.Secret, map[string]any{}); r.status != http.StatusForbidden {
			t.Errorf("%s %s with a token = %d, want 403", c[0], c[1], r.status)
		}
	}
	// It takes its data out, its people may leave, and an owner does not undo it by asking
	// for the deletion and giving it up.
	e.want(e.do("GET", "/api/w/vizinho/workspace/export", bob, nil), 200)
	e.want(e.do("POST", "/api/w/vizinho/leave", "p2@exemplo.test", nil), 204)
	e.want(e.do("GET", "/api/w/vizinho/scenes", "p2@exemplo.test", nil), 404)
	if r := e.do("POST", "/api/w/vizinho/leave", bob, nil); r.status != http.StatusConflict {
		t.Errorf("the last owner leaving = %d, want 409 as always", r.status)
	}

	e.want(e.platform(b, "delete", map[string]string{"confirm": "vizinho"}), 204)
	e.want(e.do("GET", "/api/w/vizinho/scenes", bob, nil), 404)
	var kept store.MemberWorkspace
	e.want(e.do("POST", "/api/workspaces/vizinho/keep", bob, nil), 200).json(t, &kept)
	if kept.Status != "suspended" {
		t.Errorf("a suspended workspace whose deletion was given up is %q", kept.Status)
	}
	if r := e.do("POST", "/api/w/vizinho/scenes", bob, map[string]any{"title": "x"}); r.status != http.StatusForbidden {
		t.Errorf("writing after giving the deletion up = %d, want 403", r.status)
	}
	e.want(e.platform(b, "reactivate", map[string]string{}), 204)
	e.want(e.do("POST", "/api/w/vizinho/scenes", bob, map[string]any{"title": "x"}), 201)
	e.want(e.do("GET", "/api/public/s/vivo-2", "", nil), 200)
	e.want(e.do("GET", "/api/public/s/embed-2/embed.svg", "", nil), 200)
	e.want(e.agent("GET", "/api/v1/scenes", tok.Secret, nil), 200)
	if c, status := e.dialAs(room, bob); c == nil {
		t.Errorf("the live room after reactivating: %d", status)
	}
}

// The model is not called for a suspended workspace, and nothing is charged.
func TestASuspendedWorkspaceSpendsNoAI(t *testing.T) {
	e := withAI(t, true, true)
	e.me(admin)
	e.srv.cfg.PlatformAdmins = map[string]bool{chief: true}
	entries := countRows(t, e.pg, "workspace_ai_entries", "") + countRows(t, e.pg, "workspace_ai_holds", "")
	e.want(e.platform(e.srv.first, "suspend", map[string]string{}), 204)
	for _, p := range []string{"/api/ai/text-to-diagram", "/api/ai/edit-diagram", "/api/ai/image-to-diagram", "/api/scenes/" + store.NewID() + "/review"} {
		if r := e.do("POST", p, admin, map[string]string{"prompt": "fluxo de login", "dsl": "a"}); r.status != http.StatusForbidden {
			t.Errorf("POST %s = %d, want 403", p, r.status)
		}
	}
	calls := len(e.fake.calls())
	if n := countRows(t, e.pg, "workspace_ai_entries", "") + countRows(t, e.pg, "workspace_ai_holds", ""); n != entries || calls != 0 {
		t.Errorf("%d calls to the provider and %d new lines of credit, want none", calls, n-entries)
	}
}

// A write that starts after the suspension is in place writes nothing, whatever the server
// remembered; and no live connection outlives it.
func TestSuspendingWinsTheRace(t *testing.T) {
	e, _, b := withChief(t)
	e.srv.lim.connsPerUser = 1000
	conn := testConn(t)
	room := "/api/w/vizinho/scenes/" + seedID(2, 3)
	for round := range 12 {
		var suspended, wrote, late sync.Map
		stop := make(chan struct{})
		var wg sync.WaitGroup
		for w := range 6 {
			wg.Add(1)
			go func() {
				defer wg.Done()
				for i := 0; ; i++ {
					select {
					case <-stop:
						return
					default:
					}
					_, after := suspended.Load("yes")
					key := fmt.Sprintf("r%d-%d-%d", round, w, i)
					status := quick(e, "POST", "/api/w/vizinho/collections", bob, `{"name":"`+key+`"}`)
					if status == http.StatusCreated {
						wrote.Store(key, true)
						if after {
							late.Store(key, true)
						}
					}
					// Readers keep the memory of the server busy with the old state.
					quick(e, "GET", "/api/w/vizinho/collections", bob, "")
				}
			}()
		}
		conns := make(chan *websocket.Conn, 200)
		wg.Add(1)
		go func() {
			defer wg.Done()
			for range 25 {
				if c, _ := e.dialAs(room+"/ws", bob); c != nil {
					conns <- c
				}
			}
		}()
		time.Sleep(time.Duration(5+round*3) * time.Millisecond)
		e.want(e.platform(b, "suspend", map[string]string{}), 204)
		suspended.Store("yes", true)
		var sc sceneResp
		e.want(e.do("GET", room, bob, nil), 200).json(t, &sc)
		if sc.Access.CanEdit {
			t.Fatal("right after the suspension the server still says the drawing can be edited")
		}
		time.Sleep(20 * time.Millisecond)
		close(stop)
		wg.Wait()
		close(conns)
		late.Range(func(k, _ any) bool {
			t.Errorf("%v was written by a request that started after the suspension", k)
			return true
		})
		for c := range conns {
			if !closes(c, 3*time.Second) {
				t.Fatal("a live connection got in around the suspension and stayed")
			}
		}
		// What was not written is really not there.
		n := 0
		wrote.Range(func(_, _ any) bool { n++; return true })
		if got := countRows(t, conn, "collections", "WHERE workspace_id = $1 AND name LIKE $2", b, fmt.Sprintf("r%d-%%", round)); got != n {
			t.Errorf("round %d: %d rows, and %d requests answered 201", round, got, n)
		}
		e.want(e.platform(b, "reactivate", map[string]string{}), 204)
		e.sql(`DELETE FROM collections WHERE name LIKE 'r%-%-%'`)
	}
	// Suspended by another process (a deploy has two for a moment), which tells this one nothing.
	e.want(e.do("GET", "/api/w/vizinho/collections", bob, nil), 200)
	e.want(e.do("GET", "/api/public/s/vivo-2", "", nil), 200)
	e.sql(`UPDATE workspaces SET status = 'suspended', suspended_at = now() WHERE id = $1`, b)
	if r := e.do("POST", "/api/w/vizinho/collections", bob, map[string]string{"name": "x"}); r.status != http.StatusForbidden {
		t.Errorf("a write after another process suspended = %d, want 403", r.status)
	}
	if r := e.do("GET", "/api/public/s/vivo-2", "", nil); r.status != http.StatusNotFound {
		t.Errorf("the link after another process suspended = %d, want 404", r.status)
	}
}

// quick is do for many goroutines: it fails nothing.
func quick(e *env, method, path, email, body string) int {
	req, _ := http.NewRequest(method, e.url+path, strings.NewReader(body))
	req.Header.Set("X-Forwarded-Email", email)
	req.Header.Set("Content-Type", "application/json")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return 0
	}
	defer res.Body.Close()
	_, _ = io.Copy(io.Discard, res.Body)
	return res.StatusCode
}

// Each action leaves one line in the register, which nothing changes and which outlives the
// workspace; the owners see it in their trail, by the platform and not by whom.
func TestWhatThePlatformDoesIsKept(t *testing.T) {
	e, a, b := withChief(t)
	conn := testConn(t)
	ctx := context.Background()
	const reason = "denúncia nº 12"
	act := func(id, action string, body map[string]string, want int) {
		t.Helper()
		before := countRows(t, conn, "platform_events", "") + countRows(t, conn, "audit_events", "WHERE action LIKE 'platform.%'")
		e.want(e.platform(id, action, body), want)
		lines := 0
		if want == http.StatusNoContent {
			lines = 2
		}
		if n := countRows(t, conn, "platform_events", "") + countRows(t, conn, "audit_events", "WHERE action LIKE 'platform.%'"); n != before+lines {
			t.Errorf("%s answered %d and left %d lines, want %d", action, want, n-before, lines)
		}
	}
	act(b, "reactivate", nil, 409)
	act(b, "suspend", map[string]string{"reason": "  " + reason + "\n\u202e " + strings.Repeat("x", 1000)}, 204)
	act(b, "suspend", nil, 409)
	act(b, "reactivate", nil, 204)
	act(b, "delete", nil, 400)
	act(b, "delete", map[string]string{"confirm": "VIZINHO"}, 400)
	act(b, "delete", map[string]string{"confirm": "oute"}, 400)
	act(a, "delete", map[string]string{"confirm": "oute"}, 409) // the first workspace
	act(store.NewID(), "suspend", nil, 404)
	act("nao-e-um-id", "suspend", nil, 404)
	e.want(e.do("POST", "/api/admin/workspaces/"+b+"/suspend", chief, []byte(`[`)), 400)
	// Two at once: one does it, one line is written.
	var wg sync.WaitGroup
	got := make([]int, 8)
	for i := range got {
		wg.Add(1)
		go func() {
			defer wg.Done()
			got[i] = quick(e, "POST", "/api/admin/workspaces/"+b+"/suspend", chief, "{}")
		}()
	}
	wg.Wait()
	slices.Sort(got)
	if got[0] != 204 || got[1] != 409 || got[7] != 409 {
		t.Errorf("eight suspensions at once answered %v, want one 204", got)
	}

	// The owner's trail.
	trail := e.audit("/api/w/vizinho/audit", bob)
	if len(trail.Events) != 3 || trail.Events[0].Action != "platform.suspended" || trail.Events[1].Action != "platform.reactivated" || trail.Events[2].Action != "platform.suspended" {
		t.Fatalf("the trail of the workspace: %+v", trail.Events)
	}
	for _, ev := range trail.Events {
		if ev.Actor != store.PlatformName || ev.ActorEmail != "" || ev.IP != "" || string(ev.Detail) != "{}" {
			t.Errorf("the owner sees more than what was done: %+v", ev)
		}
	}
	r := e.do("GET", "/api/w/vizinho/audit", bob, nil)
	if bytes.Contains(r.body, []byte("chefia")) || bytes.Contains(r.body, []byte("denúncia")) {
		t.Errorf("the owner's trail says who, or why: %s", r.body)
	}

	act(b, "delete", map[string]string{"confirm": "vizinho", "reason": "pedido do dono"}, 204)
	act(b, "delete", map[string]string{"confirm": "vizinho"}, 409)
	act(b, "reactivate", nil, 409)
	const sum = `SELECT string_agg(p::text, '|' ORDER BY created_at, id) FROM platform_events p`
	var before, after string
	if err := conn.QueryRow(ctx, sum).Scan(&before); err != nil {
		t.Fatal(err)
	}
	for _, sql := range []string{`UPDATE platform_events SET reason = ''`, `UPDATE platform_events SET created_at = now() - interval '1 year'`, `DELETE FROM platform_events`, `TRUNCATE platform_events`} {
		if _, err := conn.Exec(ctx, sql); err == nil || !strings.Contains(err.Error(), "append-only") {
			t.Errorf("%s: %v; want it refused", sql, err)
		}
	}
	// The workspace goes, and so does the account of the admin; the register stays.
	e.sql(`UPDATE workspaces SET deleting_at = now() - interval '8 days' WHERE id = $1`, b)
	if n, err := e.srv.store.PurgeWorkspaces(ctx, WorkspaceGrace); err != nil || n != 1 {
		t.Fatalf("purged %d (%v), want 1", n, err)
	}
	e.want(e.do("DELETE", "/api/account", chief, map[string]string{"confirm": chief}), 204)
	if err := conn.QueryRow(ctx, sum).Scan(&after); err != nil || after != before {
		t.Errorf("the register changed: %s → %s (%v)", before, after, err)
	}
	var who, slug, why, target string
	if err := conn.QueryRow(ctx, `SELECT admin_email, target_slug, reason, target_id::text FROM platform_events ORDER BY created_at LIMIT 1`).Scan(&who, &slug, &why, &target); err != nil {
		t.Fatal(err)
	}
	if who != chief || slug != "vizinho" || target != b || !strings.HasPrefix(why, reason+" xxx") || len([]rune(why)) != maxReason {
		t.Errorf("the first line: %s, %s, %s, %q", who, slug, target, why)
	}
}

// What the search costs with many workspaces: DRAW_MEASURE=1 go test -run MeasureThePlatformList -v.
func TestMeasureThePlatformList(t *testing.T) {
	if os.Getenv("DRAW_MEASURE") == "" {
		t.Skip("DRAW_MEASURE not set")
	}
	e, _, _ := withChief(t)
	e.sql(`INSERT INTO users (id, email, name, role) SELECT gen_random_uuid(), 'dono' || i || '@exemplo.test', 'Dono ' || i, '' || 'viewer' FROM generate_series(1, 10000) i`)
	e.sql(`INSERT INTO workspaces (id, slug, name) SELECT gen_random_uuid(), 'muitos-' || i, 'Muitos ' || i FROM generate_series(1, 10000) i`)
	e.sql(`INSERT INTO memberships (workspace_id, user_id, role) SELECT w.id, u.id, 'owner' FROM workspaces w JOIN users u ON u.email = 'dono' || substr(w.slug, 8) || '@exemplo.test' ON CONFLICT DO NOTHING`)
	e.sql(`ANALYZE`)
	for _, q := range []string{"", "?q=muitos", "?q=nao-ha-nenhum", "?q=" + strings.Repeat("a", 100)} {
		start := time.Now()
		const n = 10
		for range n {
			e.platformList(q)
		}
		t.Logf("%-20.20q %v", q, time.Since(start)/n)
	}
}
