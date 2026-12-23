package server

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/jackc/pgx/v5"

	"github.com/renatobardi/oute-draw/internal/store"
)

// tablesWith lists the tables of the test schema that have the column.
func tablesWith(t *testing.T, conn *pgx.Conn, column string) []string {
	t.Helper()
	rows, err := conn.Query(context.Background(), `SELECT table_name FROM information_schema.columns
		WHERE table_schema = $1 AND column_name = $2 ORDER BY 1`, testSchema(), column)
	if err != nil {
		t.Fatal(err)
	}
	out, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		t.Fatal(err)
	}
	return out
}

// Its owner deletes a workspace: at once it is, for everyone, not there; for a while it
// can be kept; after that it is gone from every table, and nothing of another workspace is.
func TestDeletingAWorkspaceHasAGraceAndThenIsForGood(t *testing.T) {
	e, a, b := twoTenants(t)
	freeInvites(e)
	conn := testConn(t)
	e.invite("/api/w/vizinho/invites", bob, "carol@exemplo.test", "viewer")
	var tok tokenResp
	e.want(e.do("POST", "/api/w/vizinho/tokens", bob, map[string]any{"name": "agente", "scopes": []string{"read"}}), 201).json(t, &tok)
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	h := http.Header{}
	h.Set("X-Forwarded-Email", bob)
	wsURL := "ws" + strings.TrimPrefix(e.url, "http")
	live, _, err := websocket.Dial(ctx, wsURL+"/api/w/vizinho/scenes/"+seedID(2, 3)+"/ws", &websocket.DialOptions{HTTPHeader: h})
	if err != nil {
		t.Fatal(err)
	}
	defer live.CloseNow()
	guest, _, err := websocket.Dial(ctx, wsURL+"/api/public/s/vivo-2/ws", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer guest.CloseNow()

	// Only its owner, and only naming it.
	e.sql(`INSERT INTO memberships (workspace_id, user_id, role) SELECT $1, id, 'admin' FROM users WHERE email = 'p1@exemplo.test'`, b)
	e.srv.forgetUsers()
	del := func(who, path string, body any) int { return e.do("DELETE", path, who, body).status }
	ok := map[string]string{"confirm": "vizinho"}
	for what, got := range map[string]int{
		"an admin":               del("p1@exemplo.test", "/api/w/vizinho/workspace", ok) - 403,
		"an owner of another":    del(alice, "/api/w/vizinho/workspace", ok) - 404,
		"nobody":                 del("", "/api/w/vizinho/workspace", ok) - 401,
		"without naming it":      del(bob, "/api/w/vizinho/workspace", map[string]string{}) - 400,
		"naming another":         del(bob, "/api/w/vizinho/workspace", map[string]string{"confirm": "oute"}) - 400,
		"naming it in capitals":  del(bob, "/api/w/vizinho/workspace", map[string]string{"confirm": "VIZINHO"}) - 400,
		"her own, naming theirs": del(alice, "/api/w/oute/workspace", ok) - 400,
	} {
		if got != 0 {
			t.Errorf("deleting the workspace as %s: off by %d from the expected status", what, got)
		}
	}
	if n := countRows(t, conn, "workspaces", "WHERE status = 'active'"); n != 2 {
		t.Fatalf("%d active workspaces after only refused requests, want 2", n)
	}

	e.want(e.do("DELETE", "/api/w/vizinho/workspace", bob, ok), 202)
	for _, c := range []struct {
		who, path string
		want      int
	}{
		{bob, "/api/w/vizinho/scenes", 404}, {"p1@exemplo.test", "/api/w/vizinho/scenes", 404}, {bob, "/api/w/vizinho/usage", 404},
		{"", "/api/public/s/vivo-2", 404}, {"", "/api/public/s/embed-2/embed.svg", 404},
	} {
		if r := e.do("GET", c.path, c.who, nil); r.status != c.want {
			t.Errorf("GET %s as %q while it goes = %d, want %d", c.path, c.who, r.status, c.want)
		}
	}
	if r := e.agent("GET", "/api/v1/scenes", tok.Secret, nil); r.status != http.StatusUnauthorized {
		t.Errorf("its agent while it goes = %d, want 401", r.status)
	}
	if !closes(live, 3*time.Second) || !closes(guest, 3*time.Second) {
		t.Error("a live connection into the workspace stayed open")
	}
	// Its owner sees it on the way out; nobody else does.
	var me struct {
		Workspaces []store.MemberWorkspace
		Deleting   []store.DeletingWorkspace
	}
	e.want(e.do("GET", "/api/me", bob, nil), 200).json(t, &me)
	if len(me.Workspaces) != 0 || len(me.Deleting) != 1 || me.Deleting[0].Slug != "vizinho" || me.Deleting[0].DeletingAt.IsZero() {
		t.Errorf("/api/me of the owner: %+v", me)
	}
	e.want(e.do("GET", "/api/me", "p1@exemplo.test", nil), 200).json(t, &me)
	if len(me.Deleting) != 0 {
		t.Errorf("/api/me of an admin lists the workspace on its way out: %+v", me.Deleting)
	}
	// Within the grace nothing is purged, and only its owner keeps it.
	if n, err := e.srv.store.PurgeWorkspaces(ctx, WorkspaceGrace); err != nil || n != 0 {
		t.Fatalf("purged %d workspaces inside the grace (%v)", n, err)
	}
	for who, want := range map[string]int{"p1@exemplo.test": 404, alice: 404, "": 401} {
		if r := e.do("POST", "/api/workspaces/vizinho/keep", who, nil); r.status != want {
			t.Errorf("keeping it as %q = %d, want %d", who, r.status, want)
		}
	}
	for _, slug := range []string{"oute", "nao-existe", "..", "VIZINHO", strings.Repeat("a", 500)} {
		if r := e.do("POST", "/api/workspaces/"+slug+"/keep", bob, nil); r.status == 200 {
			t.Errorf("keeping %.20q answered 200", slug)
		}
	}
	e.want(e.do("POST", "/api/workspaces/vizinho/keep", bob, nil), 200)
	e.want(e.do("GET", "/api/w/vizinho/scenes", bob, nil), 200)
	e.want(e.do("GET", "/api/public/s/vivo-2", "", nil), 200)

	// Asked again, and the grace passes.
	e.want(e.do("DELETE", "/api/w/vizinho/workspace", bob, ok), 202)
	e.sql(`UPDATE workspaces SET deleting_at = now() - interval '8 days' WHERE id = $1`, b)
	if n, err := e.srv.store.PurgeWorkspaces(ctx, WorkspaceGrace); err != nil || n != 1 {
		t.Fatalf("purged %d workspaces after the grace (%v), want 1", n, err)
	}
	// Every table that has a workspace_id, whatever tables there are by then.
	tables := tablesWith(t, conn, "workspace_id")
	if len(tables) < len(scopedTables)+len(laterTables) {
		t.Fatalf("only %d tables carry workspace_id", len(tables))
	}
	for _, table := range tables {
		if n := countRows(t, conn, table, "WHERE workspace_id = $1", b); n != 0 {
			t.Errorf("%s: %d rows of the deleted workspace are left", table, n)
		}
	}
	if n := countRows(t, conn, "workspaces", "WHERE id = $1", b); n != 0 {
		t.Error("the workspace is still there")
	}
	for _, table := range scopedTables {
		if n := countRows(t, conn, table, "WHERE workspace_id = $1", a); n == 0 {
			t.Errorf("%s: the first workspace lost its rows", table)
		}
	}
	// Its people are still people, in nothing; the address is free again.
	e.want(e.do("GET", "/api/me", bob, nil), 200).json(t, &me)
	if len(me.Workspaces) != 0 || len(me.Deleting) != 0 {
		t.Errorf("/api/me of the former owner: %+v", me)
	}
	e.want(e.do("POST", "/api/workspaces/vizinho/keep", bob, nil), 404)
	if r := e.agent("GET", "/api/v1/scenes", tok.Secret, nil); r.status != http.StatusUnauthorized {
		t.Errorf("the token of a deleted workspace = %d, want 401", r.status)
	}
}

// nowhere fails if any text or json column of any table still holds the needle.
func nowhere(t *testing.T, conn *pgx.Conn, what, needle string) {
	t.Helper()
	ctx := context.Background()
	rows, err := conn.Query(ctx, `SELECT table_name, column_name FROM information_schema.columns
		WHERE table_schema = $1 AND data_type IN ('text', 'jsonb', 'json', 'character varying', 'ARRAY') ORDER BY 1, 2`, testSchema())
	if err != nil {
		t.Fatal(err)
	}
	type col struct{ table, column string }
	cols, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (col, error) {
		var c col
		return c, r.Scan(&c.table, &c.column)
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(cols) < 30 {
		t.Fatalf("only %d text columns found: the scan would prove little", len(cols))
	}
	for _, c := range cols {
		var n int
		q := fmt.Sprintf(`SELECT count(*) FROM %s WHERE strpos(lower(%s::text), lower($1)) > 0`, pgx.Identifier{c.table}.Sanitize(), pgx.Identifier{c.column}.Sanitize())
		if err := conn.QueryRow(ctx, q, needle).Scan(&n); err != nil {
			t.Fatalf("%s.%s: %v", c.table, c.column, err)
		}
		if n != 0 {
			t.Errorf("%s is still in %s.%s (%d rows)", what, c.table, c.column, n)
		}
	}
}

// A person deletes their account: nothing in the database says their address or their
// name any more, what they made with others stays with the others, and they are out at once.
func TestDeletingAnAccountLeavesNoTraceOfThePerson(t *testing.T) {
	e, _, b := twoTenants(t)
	freeInvites(e)
	conn := testConn(t)
	const zelia = "zelia.quintanilha@exemplo.test"
	e.want(e.do("GET", "/api/me", zelia, nil), 200)
	e.sql(`DELETE FROM memberships WHERE user_id = (SELECT id FROM users WHERE email = $1)`, zelia)
	e.sql(`UPDATE users SET name = 'Zélia Quintanilha', login_name = 'Zélia Quintanilha', alias = 'Zélia Quintanilha', title = 'Arquiteta Quintanilha', team = 'Time Quintanilha', bio = 'Quintanilha' WHERE email = $1`, zelia)
	e.srv.forgetUsers()
	e.want(e.accept(zelia, e.invite("/api/w/vizinho/invites", bob, zelia, "editor").token()), 200)
	e.invite("/api/w/oute/invites", alice, zelia, "viewer") // an invitation that waits, elsewhere
	// What she leaves behind in the neighbour: a drawing, a comment, a named version, a link, a token, a mention of her.
	scene := "/api/w/vizinho/scenes/" + seedID(2, 3)
	var made struct{ ID string }
	e.want(e.do("POST", "/api/w/vizinho/scenes", zelia, map[string]any{"title": "da Zélia, sem o sobrenome"}), 201).json(t, &made)
	e.want(e.do("POST", scene+"/comments", zelia, map[string]any{"body": "comentário dela"}), 201)
	e.want(e.do("POST", scene+"/versions", zelia, map[string]string{"label": "versão dela"}), 201)
	e.want(e.do("POST", scene+"/shares", zelia, map[string]string{"mode": "view"}), 201)
	var tok tokenResp
	e.want(e.do("POST", "/api/w/vizinho/tokens", zelia, map[string]any{"name": "agente", "scopes": []string{"read"}}), 201).json(t, &tok)
	var me struct{ User store.User }
	e.want(e.do("GET", "/api/me", zelia, nil), 200).json(t, &me)
	e.want(e.do("POST", scene+"/comments", bob, map[string]any{"body": "oi @Zélia Quintanilha", "mentions": []string{me.User.ID}}), 201)
	e.sql(`UPDATE comments SET body = 'oi' WHERE body LIKE 'oi @%'`) // what others wrote about her is theirs; here only her own trail is followed
	e.want(e.do("PUT", "/api/profile", zelia, map[string]any{"alias": "Zélia Quintanilha"}), 200)

	// Naming her own address, and nobody else's account.
	for what, body := range map[string]any{"nothing": map[string]string{}, "another address": map[string]string{"confirm": bob}, "capitals": map[string]string{"confirm": strings.ToUpper(zelia)}, "junk": []byte(`[`)} {
		if r := e.do("DELETE", "/api/account", zelia, body); r.status != http.StatusBadRequest {
			t.Errorf("deleting the account confirming %s = %d, want 400", what, r.status)
		}
	}
	if r := e.do("DELETE", "/api/account", "", map[string]string{"confirm": zelia}); r.status != http.StatusUnauthorized {
		t.Errorf("deleting an account without signing in = %d, want 401", r.status)
	}
	e.want(e.do("GET", "/api/w/vizinho/scenes", zelia, nil), 200)

	// Before: she is there, in more than one table. (Otherwise finding nothing after would prove nothing.)
	for table, where := range map[string]string{
		"users": "WHERE email = '" + zelia + "'", "comments": "WHERE author_name LIKE '%Quintanilha%'",
		"scene_versions": "WHERE author_name LIKE '%Quintanilha%'", "invites": "WHERE email = '" + zelia + "'",
		"memberships": "WHERE user_id = '" + me.User.ID + "'", "api_tokens": "WHERE user_id = '" + me.User.ID + "'",
	} {
		if n := countRows(t, conn, table, where); n == 0 {
			t.Fatalf("before the deletion there is nothing of her in %s: the test would prove nothing", table)
		}
	}

	e.want(e.do("DELETE", "/api/account", zelia, map[string]string{"confirm": zelia}), 204)

	for _, table := range []string{"memberships", "api_tokens", "comment_mentions", "notification_prefs", "user_avatars"} {
		if n := countRows(t, conn, table, "WHERE user_id = $1", me.User.ID); n != 0 {
			t.Errorf("%s: %d rows of her are left", table, n)
		}
	}
	nowhere(t, conn, "her address", "zelia.quintanilha")
	nowhere(t, conn, "her name", "Quintanilha")
	// Out at once.
	if r := e.agent("GET", "/api/v1/scenes", tok.Secret, nil); r.status != http.StatusUnauthorized {
		t.Errorf("her API token = %d, want 401", r.status)
	}
	// What she made with the others stays with them, without her name.
	e.want(e.do("GET", "/api/w/vizinho/scenes/"+made.ID, bob, nil), 200)
	if n := countRows(t, conn, "comments", "WHERE body = 'comentário dela' AND author_name = $1 AND author_id IS NULL", store.GoneName); n != 1 {
		t.Error("her comment is not there signed as a person who left")
	}
	if n := countRows(t, conn, "scene_versions", "WHERE label = 'versão dela' AND author_name = $1", store.GoneName); n != 1 {
		t.Error("her version is not there signed as a person who left")
	}
	if n := countRows(t, conn, "share_links", "WHERE scene_id = $1 AND created_by IS NULL", seedID(2, 3)); n != 1 {
		t.Error("the link she made is not there, without her")
	}
	if n := countRows(t, conn, "workspaces", "WHERE id = $1 AND status = 'active'", b); n != 1 {
		t.Error("the workspace she was a guest in is not as it was")
	}
	// Signing in again makes a new person, who is in nothing (the deployment in the test
	// lets her in; with signup closed that is its choice).
	e.srv.cfg.Signup = "open"
	e.want(e.do("GET", "/api/me", zelia, nil), 200).json(t, &me)
	e.want(e.do("GET", "/api/w/vizinho/scenes", zelia, nil), 404)
}

// The only owner of a workspace with other people does not leave them without one; alone
// in a workspace, the workspace goes too.
func TestDeletingTheAccountOfAnOwner(t *testing.T) {
	e, _, b := twoTenants(t)
	conn := testConn(t)
	// Bob owns the neighbour, where the person of seed 2 also is.
	r := e.do("DELETE", "/api/account", bob, map[string]string{"confirm": bob})
	if r.status != http.StatusConflict || !strings.Contains(string(r.body), `"workspace":"vizinho"`) {
		t.Fatalf("the only owner deleting the account = %d %s, want 409 naming the workspace", r.status, r.body)
	}
	if n := countRows(t, conn, "users", "WHERE email = $1", bob); n != 1 {
		t.Fatal("a refused deletion deleted the person")
	}
	e.want(e.do("GET", "/api/w/vizinho/scenes", bob, nil), 200)
	// With another owner in place, he goes; the workspace stays with her.
	e.want(e.do("PATCH", "/api/w/vizinho/users/"+seedID(2, 1), bob, map[string]string{"role": "owner"}), 204)
	e.want(e.do("DELETE", "/api/account", bob, map[string]string{"confirm": bob}), 204)
	if n := countRows(t, conn, "workspaces", "WHERE id = $1 AND status = 'active'", b); n != 1 {
		t.Error("the workspace did not stay with its other owner")
	}
	if n := countRows(t, conn, "memberships", "WHERE workspace_id = $1 AND role = 'owner'", b); n != 1 {
		t.Errorf("%d owners left in the workspace, want 1", n)
	}
	// Somebody alone in a workspace: it starts its way out, and is purged like any other.
	e.srv.cfg.Signup, e.srv.cfg.MaxWorkspaces = "open", 3
	e.srv.spaceLimit = newLimiter(6000, 100)
	e.srv.spaceIPLimit = newLimiter(6000, 100)
	const dora = "dora@exemplo.test"
	e.want(e.do("GET", "/api/me", dora, nil), 200)
	e.want(e.createSpace(dora, "Só da Dora", "so-da-dora"), 201)
	e.want(e.do("POST", "/api/w/so-da-dora/scenes", dora, map[string]any{"title": "sozinha"}), 201)
	e.want(e.do("DELETE", "/api/account", dora, map[string]string{"confirm": dora}), 204)
	if n := countRows(t, conn, "workspaces", "WHERE slug = 'so-da-dora' AND status = 'deleting'"); n != 1 {
		t.Fatal("the workspace of somebody who was alone in it did not start its deletion")
	}
	e.sql(`UPDATE workspaces SET deleting_at = now() - interval '8 days' WHERE slug = 'so-da-dora'`)
	if n, err := e.srv.store.PurgeWorkspaces(context.Background(), WorkspaceGrace); err != nil || n != 1 {
		t.Fatalf("purged %d (%v), want 1", n, err)
	}
	if n := countRows(t, conn, "scenes", "WHERE title = 'sozinha'"); n != 0 {
		t.Error("the drawing of the purged workspace is still there")
	}
}
