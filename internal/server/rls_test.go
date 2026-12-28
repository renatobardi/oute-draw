package server

import (
	"context"
	"errors"
	"fmt"
	"os"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/renatobardi/oute-draw/internal/store"
)

// wsConn is a connection that declared one workspace and nothing else, as a statement of
// the app does; with ws empty it declared none. Unlike testConn, it is under the policy.
func wsConn(t *testing.T, ws string) *pgx.Conn {
	t.Helper()
	ctx := context.Background()
	conn, err := pgx.Connect(ctx, os.Getenv("DRAW_TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close(ctx) })
	if _, err := conn.Exec(ctx, "SET search_path TO "+pgx.Identifier{testSchema()}.Sanitize()); err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Exec(ctx, `SELECT set_config('app.workspace_id', $1, false)`, ws); err != nil {
		t.Fatal(err)
	}
	return conn
}

// twoWorkspaces gives the first workspace (a) a neighbour (b), and each one row in every
// table: a's with the keys of seed 1, b's with those of seed 2. team_style still holds
// one row for the whole database (#280), so only a has one.
func twoWorkspaces(t *testing.T) (e *env, a, b string) {
	t.Helper()
	e = setup(t)
	ctx := context.Background()
	all := testConn(t)
	if err := all.QueryRow(ctx, `SELECT id FROM workspaces`).Scan(&a); err != nil {
		t.Fatal(err)
	}
	b = store.NewID()
	if _, err := all.Exec(ctx, `INSERT INTO workspaces (id, slug, name) VALUES ($1, 'vizinho', 'Vizinho')`, b); err != nil {
		t.Fatal(err)
	}
	seedEveryScopedTable(t, wsConn(t, a), 1, "editor")
	seedScopedTables(t, wsConn(t, b), 2, "editor", false)
	// A style of each, and a drawing of each that picks it: the walks below must not reach the other's.
	for n, ws := range map[int]string{1: a, 2: b} {
		in := wsConn(t, ws)
		if _, err := in.Exec(ctx, `INSERT INTO team_styles (id, name, style, is_default) VALUES ($1, $2, $3, false)`,
			seedID(n, 11), fmt.Sprintf("estilo-%d", n), `{}`); err != nil {
			t.Fatal(err)
		}
		if _, err := in.Exec(ctx, `INSERT INTO team_templates (id, name, stage, elements) VALUES ($1, $2, 'testar', '[]')`,
			seedID(n, 12), fmt.Sprintf("modelo-%d", n)); err != nil {
			t.Fatal(err)
		}
		if _, err := in.Exec(ctx, `INSERT INTO team_template_files (template_id, file_id, mime_type, data) VALUES ($1, $2, 'image/png', 'x')`, seedID(n, 12), fmt.Sprintf("f%d", n)); err != nil {
			t.Fatal(err)
		}
		if _, err := in.Exec(ctx, `UPDATE scenes SET style_id = $1 WHERE id = $2`, seedID(n, 11), seedID(n, 3)); err != nil {
			t.Fatal(err)
		}
	}
	// The person of seed 2 is of the neighbour only. (Until #277, whoever is created is
	// made a member of the first workspace; here that would blur who is of where.)
	if _, err := all.Exec(ctx, `DELETE FROM memberships WHERE user_id = $1`, seedID(2, 1)); err != nil {
		t.Fatal(err)
	}
	if _, err := all.Exec(ctx, `INSERT INTO memberships (workspace_id, user_id, role) VALUES ($1, $2, 'editor')`, b, seedID(2, 1)); err != nil {
		t.Fatal(err)
	}
	for _, table := range scopedTables {
		want := 1
		if table == "team_style" {
			want = 0
		}
		if n := countRows(t, all, table, "WHERE workspace_id = $1", b); n != want {
			t.Fatalf("%s: the neighbour has %d rows before the test starts, want %d", table, n, want)
		}
	}
	return e, a, b
}

// seedID is the key seedScopedTables gives the k-th thing of seed n.
func seedID(n, k int) string { return fmt.Sprintf("00000000-0000-4000-8000-%04d%08d", n, k) }

// Every table that belongs to a workspace is under the policy, and the policy binds the
// owner of the table too: the app is that owner, and without FORCE it would walk past.
func TestEveryWorkspaceTableIsUnderRowLevelSecurity(t *testing.T) {
	setup(t)
	conn := testConn(t)
	rows, err := conn.Query(context.Background(), `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity,
			(SELECT count(*) FROM pg_policy p WHERE p.polrelid = c.oid AND p.polcmd = '*'
				AND p.polqual IS NOT NULL AND p.polwithcheck IS NOT NULL),
			(SELECT count(*) FROM pg_policy p WHERE p.polrelid = c.oid)
		FROM pg_class c
		JOIN pg_namespace n ON n.oid = c.relnamespace
		JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'workspace_id' AND NOT a.attisdropped
		WHERE n.nspname = $1 AND c.relkind = 'r' AND c.relname NOT IN ('memberships', 'workspace_usage') ORDER BY 1`, testSchema())
	if err != nil {
		t.Fatal(err)
	}
	var name string
	var enabled, forced bool
	var whole, policies int
	n, err := pgx.ForEachRow(rows, []any{&name, &enabled, &forced, &whole, &policies}, func() error {
		if !enabled || !forced {
			t.Errorf("%s: row level security enabled = %v, forced = %v; want both", name, enabled, forced)
		}
		// One policy for every command, reading and writing. A second one would widen it:
		// permissive policies add up.
		if whole != 1 || policies != 1 {
			t.Errorf("%s: %d policies, %d of them for every command with USING and WITH CHECK; want 1 and 1", name, policies, whole)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if int(n.RowsAffected()) != len(scopedTables)+len(laterTables) {
		t.Errorf("%d tables carry workspace_id; scopedTables and laterTables list %d", n.RowsAffected(), len(scopedTables)+len(laterTables))
	}
}

// From inside one workspace, the rows of another cannot be read, changed, deleted, taken
// or written, in any table, whatever the statement says.
func TestAWorkspaceNeverReachesTheRowsOfAnother(t *testing.T) {
	_, a, b := twoWorkspaces(t)
	ctx := context.Background()
	inA := wsConn(t, a)
	for _, table := range scopedTables {
		q := pgx.Identifier{table}.Sanitize()
		if n := countRows(t, inA, table, ""); n != 1 {
			t.Errorf("%s: inside a workspace, %d rows are seen, want its own 1", table, n)
		}
		if n := countRows(t, inA, table, "WHERE workspace_id = $1", b); n != 0 {
			t.Errorf("%s: %d rows of the neighbour were read by naming its workspace", table, n)
		}
		if n := countRows(t, inA, table, "WHERE workspace_id IS DISTINCT FROM $1", a); n != 0 {
			t.Errorf("%s: %d rows that are not of the workspace were read", table, n)
		}
		for what, sql := range map[string]string{
			"changed": "UPDATE " + q + " SET workspace_id = workspace_id WHERE workspace_id = $1",
			"taken":   "UPDATE " + q + " SET workspace_id = '" + a + "' WHERE workspace_id = $1",
			"deleted": "DELETE FROM " + q + " WHERE workspace_id = $1",
		} {
			tag, err := inA.Exec(ctx, sql, b)
			if err != nil {
				t.Errorf("%s: %v", table, err)
			} else if tag.RowsAffected() != 0 {
				t.Errorf("%s: %d rows of the neighbour were %s", table, tag.RowsAffected(), what)
			}
		}
		// Its own row cannot be handed to the neighbour either.
		if _, err := inA.Exec(ctx, "UPDATE "+q+" SET workspace_id = $1", b); err == nil {
			t.Errorf("%s: a row was moved into the neighbour's workspace", table)
		}
	}
	// By the key of the neighbour's rows, which a person may have seen in an address.
	bScene, bComment, bShare := seedID(2, 3), seedID(2, 6), seedID(2, 5)
	for table, id := range map[string]string{"scenes": bScene, "comments": bComment, "share_links": bShare} {
		if n := countRows(t, inA, table, "WHERE id = $1", id); n != 0 {
			t.Errorf("%s: the neighbour's row was read by its id", table)
		}
	}
	if n := countRows(t, inA, "share_links", "WHERE token = 'vivo-2'"); n != 0 {
		t.Error("the neighbour's share link was read by its token")
	}
	// Writing a new row straight into the neighbour's workspace.
	for what, sql := range map[string]string{
		"scene":   `INSERT INTO scenes (id, title, workspace_id) VALUES (gen_random_uuid(), 'intruso', $1)`,
		"comment": `INSERT INTO comments (id, scene_id, author_name, body, workspace_id) VALUES (gen_random_uuid(), '` + bScene + `', 'x', 'x', $1)`,
		"file":    `INSERT INTO scene_files (scene_id, file_id, mime_type, data, workspace_id) VALUES ('` + bScene + `', 'intruso', 'image/png', '\x00', $1)`,
		"link":    `INSERT INTO share_links (id, scene_id, token, mode, workspace_id) VALUES (gen_random_uuid(), '` + bScene + `', 'intruso', 'edit', $1)`,
	} {
		if _, err := inA.Exec(ctx, sql, b); err == nil {
			t.Errorf("a %s was written into the neighbour's workspace", what)
		}
	}
	// Each workspace has its own team style: the neighbour does not read the first one's,
	// and writing its own leaves the first one's as it was.
	inB := wsConn(t, b)
	if n := countRows(t, inB, "team_style", ""); n != 0 {
		t.Error("the neighbour read the team style of the first workspace")
	}
	const write = `INSERT INTO team_style (style) VALUES ($1) ON CONFLICT (workspace_id) DO UPDATE SET style = EXCLUDED.style`
	for _, style := range []string{`{"de": "vizinho"}`, `{"de": "vizinho", "n": 2}`} {
		if _, err := inB.Exec(ctx, write, style); err != nil {
			t.Fatalf("the neighbour writing its own team style: %v", err)
		}
	}
	if n := countRows(t, inB, "team_style", ""); n != 1 {
		t.Errorf("the neighbour has %d rows of style after writing twice, want 1", n)
	}
	if _, err := inB.Exec(ctx, `INSERT INTO team_style (style, workspace_id) VALUES ('{}', $1) ON CONFLICT (workspace_id) DO UPDATE SET style = EXCLUDED.style`, a); err == nil {
		t.Error("the neighbour wrote over the team style of the first workspace by naming it")
	}

	// After all of that, the neighbour has what it had, and so has the first workspace.
	all := testConn(t)
	for _, table := range scopedTables {
		wantA, wantB := 1, 1
		if n := countRows(t, all, table, "WHERE workspace_id = $1", b); n != wantB {
			t.Errorf("%s: the neighbour ends with %d rows, want %d", table, n, wantB)
		}
		if n := countRows(t, all, table, "WHERE workspace_id = $1", a); n != wantA {
			t.Errorf("%s: the first workspace ends with %d rows, want %d", table, n, wantA)
		}
		if n := countRows(t, all, table, ""); n != wantA+wantB {
			t.Errorf("%s: %d rows in all, want %d", table, n, wantA+wantB)
		}
	}
	var style string
	if err := all.QueryRow(ctx, `SELECT style::text FROM team_style WHERE workspace_id = $1`, a).Scan(&style); err != nil || style != "{}" {
		t.Errorf("the team style of the first workspace is now %s (%v)", style, err)
	}
}

// A statement that declared no workspace sees nothing and writes nothing; one that
// declared something that is no workspace gets an error, not somebody's rows.
func TestWithoutAWorkspaceNothingIsSeen(t *testing.T) {
	twoWorkspaces(t)
	ctx := context.Background()
	none := wsConn(t, "")
	for _, table := range scopedTables {
		if n := countRows(t, none, table, ""); n != 0 {
			t.Errorf("%s: %d rows seen without a workspace", table, n)
		}
		q := pgx.Identifier{table}.Sanitize()
		for _, sql := range []string{"UPDATE " + q + " SET workspace_id = workspace_id", "DELETE FROM " + q} {
			if tag, err := none.Exec(ctx, sql); err != nil || tag.RowsAffected() != 0 {
				t.Errorf("%s without a workspace: %d rows, %v", sql, tag.RowsAffected(), err)
			}
		}
	}
	if _, err := none.Exec(ctx, `INSERT INTO scenes (id, title) VALUES (gen_random_uuid(), 'de ninguém')`); err == nil {
		t.Error("a scene was written without a workspace")
	}
	for _, hostile := range []string{"todos", "*", "' OR '1'='1", "00000000-0000-4000-8000", "null", "true"} {
		bad := wsConn(t, hostile)
		var n int
		if err := bad.QueryRow(ctx, `SELECT count(*) FROM scenes`).Scan(&n); err == nil {
			t.Errorf("with the workspace %q the scenes were counted: %d", hostile, n)
		}
	}
	// A workspace that does not exist is an empty one.
	if n := countRows(t, wsConn(t, store.NewID()), "scenes", ""); n != 0 {
		t.Errorf("%d scenes seen from a workspace that does not exist", n)
	}
	// What only opens the policy is the exact word, set by the store where it must be.
	for _, almost := range []string{"ON", "true", "1", "yes", " on"} {
		c := wsConn(t, "")
		if _, err := c.Exec(ctx, `SELECT set_config('app.cross_workspace', $1, false)`, almost); err != nil {
			t.Fatal(err)
		}
		if n := countRows(t, c, "scenes", ""); n != 0 {
			t.Errorf("app.cross_workspace = %q opened %d scenes", almost, n)
		}
	}
}

// Through the store, which is how the app reaches the database: inside one workspace it
// finds only that workspace's, by listing and by id, also with requests of both at once.
func TestTheStoreOfAWorkspaceFindsOnlyItsOwn(t *testing.T) {
	e, a, b := twoWorkspaces(t)
	ctx := context.Background()
	stores := map[string]*store.Store{a: e.srv.store.In(a), b: e.srv.store.In(b)}
	if e.srv.first != a {
		t.Fatalf("the first workspace of the app is %q", e.srv.first)
	}
	mine := map[string]int{a: 1, b: 2}
	check := func(ws string) error {
		st, n := stores[ws], mine[ws]
		other := 3 - n
		list, err := st.ListScenes(ctx, store.SceneFilter{})
		if err != nil {
			return err
		}
		if len(list) != 1 || list[0].ID != seedID(n, 3) {
			return fmt.Errorf("ListScenes inside workspace %d found %d scenes: %+v", n, len(list), list)
		}
		if _, err := st.GetScene(ctx, seedID(n, 3)); err != nil {
			return fmt.Errorf("its own scene: %w", err)
		}
		if _, err := st.GetScene(ctx, seedID(other, 3)); !errors.Is(err, store.ErrNotFound) {
			return fmt.Errorf("GetScene of the other workspace's scene: %v, want not found", err)
		}
		if _, _, err := st.GetFile(ctx, seedID(other, 3), "f1"); !errors.Is(err, store.ErrNotFound) {
			return fmt.Errorf("GetFile of the other workspace: %v, want not found", err)
		}
		if l, err := st.ListComments(ctx, seedID(other, 3)); err != nil || len(l) != 0 {
			return fmt.Errorf("ListComments of the other workspace's scene: %d, %v", len(l), err)
		}
		if l, err := st.ListShares(ctx, seedID(other, 3)); err != nil || len(l) != 0 {
			return fmt.Errorf("ListShares of the other workspace's scene: %d, %v", len(l), err)
		}
		// A share token is found from anywhere, on purpose: it is how a request without a
		// login learns which workspace it is about. What it tells is that workspace.
		for _, k := range []int{n, other} {
			want := a
			if k == 2 {
				want = b
			}
			if l, err := st.ShareByToken(ctx, fmt.Sprintf("vivo-%d", k)); err != nil || l.WorkspaceID != want || l.SceneID != seedID(k, 3) {
				return fmt.Errorf("ShareByToken of the link of workspace %d: %+v, %v", k, l, err)
			}
		}
		if cols, err := st.ListCollections(ctx); err != nil || len(cols) != 1 || cols[0].ID != seedID(n, 2) {
			return fmt.Errorf("ListCollections inside workspace %d: %+v, %v", n, cols, err)
		}
		if err := st.SetSceneDeleted(ctx, seedID(other, 3), true); !errors.Is(err, store.ErrNotFound) {
			return fmt.Errorf("trashing the other workspace's scene: %v, want not found", err)
		}
		if err := st.PurgeScene(ctx, seedID(other, 3)); err != nil && !errors.Is(err, store.ErrNotFound) {
			return fmt.Errorf("purging the other workspace's scene: %v", err)
		}
		return nil
	}
	for _, ws := range []string{a, b} {
		if err := check(ws); err != nil {
			t.Fatal(err)
		}
	}
	var wg sync.WaitGroup
	for g := 0; g < 16; g++ {
		ws := []string{a, b}[g%2]
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := 0; i < 25; i++ {
				if err := check(ws); err != nil {
					t.Error(err)
					return
				}
			}
		}()
	}
	wg.Wait()
	// Nothing of either was trashed or purged by the other on the way.
	all := testConn(t)
	if n := countRows(t, all, "scenes", "WHERE deleted_at IS NULL"); n != 2 {
		t.Errorf("%d live scenes at the end, want the 2 there were", n)
	}
	// A store outside any workspace finds nothing: a forgotten In shows as an empty answer.
	out, err := store.Open(ctx, os.Getenv("DRAW_TEST_DATABASE_URL"), testSchema())
	if err != nil {
		t.Fatal(err)
	}
	defer out.Close()
	if l, err := out.ListScenes(ctx, store.SceneFilter{}); err != nil || len(l) != 0 {
		t.Errorf("a store outside any workspace listed %d scenes (%v)", len(l), err)
	}
	if _, err := out.GetScene(ctx, seedID(1, 3)); !errors.Is(err, store.ErrNotFound) {
		t.Errorf("a store outside any workspace read a scene: %v", err)
	}
}

// A workspace that goes takes its rows in every table, and none of another's.
func TestDeletingAWorkspaceTakesItsRowsOnly(t *testing.T) {
	_, a, b := twoWorkspaces(t)
	// Asked from inside the other workspace on purpose: workspaces itself is under no
	// policy (who may delete one is the app's rule, #283), and the cascade must not depend
	// on what the asker is allowed to see.
	if _, err := wsConn(t, a).Exec(context.Background(), `DELETE FROM workspaces WHERE id = $1`, b); err != nil {
		t.Fatal(err)
	}
	all := testConn(t)
	for _, table := range scopedTables {
		if n := countRows(t, all, table, "WHERE workspace_id = $1", b); n != 0 {
			t.Errorf("%s: %d rows of the deleted workspace are left", table, n)
		}
		if n := countRows(t, all, table, "WHERE workspace_id = $1", a); n != 1 {
			t.Errorf("%s: the first workspace has %d rows after its neighbour went, want 1", table, n)
		}
	}
}

// Over a database that already holds data, turning the policy on leaves every row where
// it was: seen from inside the first workspace, and by nobody who declared none.
func TestRowLevelSecurityKeepsWhatIsThere(t *testing.T) {
	setup(t)
	conn := testConn(t)
	const step = "0014_row_level_security.sql"
	run := schemaUpTo(t, conn, step)
	// As the binary of before this step writes: inside the first workspace, naming none.
	var first string
	if err := conn.QueryRow(context.Background(), `SELECT id FROM workspaces`).Scan(&first); err != nil {
		t.Fatal(err)
	}
	before := wsConn(t, first)
	seedEveryScopedTable(t, before, 1, "admin")
	seedEveryScopedTable(t, before, 2, "editor")

	run(step)

	inside, none := wsConn(t, first), wsConn(t, "")
	for _, table := range scopedTables {
		want := 2
		if table == "team_style" {
			want = 1
		}
		if n := countRows(t, inside, table, ""); n != want {
			t.Errorf("%s: %d rows seen from the first workspace after the migration, want %d", table, n, want)
		}
		if n := countRows(t, none, table, ""); n != 0 {
			t.Errorf("%s: %d rows seen without a workspace after the migration", table, n)
		}
	}
	// And it goes on writing the same statements: they land in the workspace it declared.
	seedEveryScopedTable(t, inside, 3, "editor")
	for _, table := range scopedTables {
		if n := countRows(t, conn, table, "WHERE workspace_id IS DISTINCT FROM $1", first); n != 0 {
			t.Errorf("%s: %d rows written after the migration are not in the first workspace", table, n)
		}
	}
}
