package server

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/renatobardi/oute-draw/internal/store"
)

// reference is one foreign key between two tables of customer data.
type reference struct {
	Name, Child, Col, Target string
	Whole                    bool   // it carries the workspace of both sides
	OnDelete                 string // c: cascade, n: set null
}

func references(t *testing.T, conn *pgx.Conn) []reference {
	t.Helper()
	rows, err := conn.Query(context.Background(), `
		WITH owned AS (SELECT a.attrelid, a.attnum FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
			WHERE c.relnamespace = $1::regnamespace AND c.relkind = 'r' AND a.attname = 'workspace_id' AND NOT a.attisdropped)
		SELECT k.conname, k.conrelid::regclass::text, coalesce((SELECT a.attname FROM pg_attribute a
				WHERE a.attrelid = k.conrelid AND a.attnum = ANY(k.conkey) AND a.attname <> 'workspace_id' LIMIT 1), ''),
			k.confrelid::regclass::text,
			EXISTS (SELECT 1 FROM unnest(k.conkey, k.confkey) AS p (here, there) WHERE p.here = child.attnum AND p.there = target.attnum),
			k.confdeltype::text
		FROM pg_constraint k JOIN owned child ON child.attrelid = k.conrelid JOIN owned target ON target.attrelid = k.confrelid
		WHERE k.contype = 'f' ORDER BY 2, 3`, testSchema())
	if err != nil {
		t.Fatal(err)
	}
	list, err := pgx.CollectRows(rows, pgx.RowToStructByPos[reference])
	if err != nil {
		t.Fatal(err)
	}
	return list
}

// A row of one workspace cannot point at a row of another: every reference between two
// tables with workspace_id carries it on both sides. The check of a foreign key does not
// pass by the policy of the database, so a plain one would accept it. A new table with a
// plain reference breaks this test.
func TestEveryReferenceCarriesTheWorkspace(t *testing.T) {
	setup(t)
	conn := testConn(t)
	var got []string
	for _, r := range references(t, conn) {
		if !r.Whole {
			t.Errorf("%s: %s.%s references %s without workspace_id; make it (%s, workspace_id) → (id, workspace_id)", r.Name, r.Child, r.Col, r.Target, r.Col)
		}
		got = append(got, r.Child+"."+r.Col+" → "+r.Target+" "+r.OnDelete)
	}
	// What there is today, with what happens when the target goes.
	want := []string{
		"api_calls.token_id → api_tokens c",
		"comment_mentions.comment_id → comments c", "comment_mentions.scene_id → scenes c",
		"comments.scene_id → scenes c", "comments.thread_id → comments c",
		"embed_tokens.scene_id → scenes c", "revoked_links.scene_id → scenes c",
		"scene_doc_updates.scene_id → scenes c", "scene_files.scene_id → scenes c", "scene_versions.scene_id → scenes c",
		"scenes.collection_id → collections n", "scenes.style_id → team_styles n", "share_links.scene_id → scenes c", "team_template_files.template_id → team_templates c",
	}
	// Sorted here: the order of the database depends on its collation.
	slices.Sort(got)
	slices.Sort(want)
	if !slices.Equal(got, want) {
		t.Errorf("references between tables of customer data:\n%s\nwant:\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
	// And no table lets a row be of nobody.
	var loose []string
	if err := conn.QueryRow(context.Background(), `SELECT coalesce(array_agg(c.relname::text), '{}') FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
		WHERE c.relnamespace = $1::regnamespace AND c.relkind = 'r' AND a.attname = 'workspace_id' AND NOT a.attisdropped AND NOT a.attnotnull`,
		testSchema()).Scan(&loose); err != nil {
		t.Fatal(err)
	}
	if len(loose) > 0 {
		t.Errorf("workspace_id may be null in %v", loose)
	}
}

// refused fails the test unless err is the database refusing with the code.
func refused(t *testing.T, what string, err error, code string) {
	t.Helper()
	var pg *pgconn.PgError
	if !errors.As(err, &pg) || pg.Code != code {
		t.Errorf("%s: %v, want the database to refuse it (%s)", what, err, code)
	}
}

// The crossed reference, tried straight on the database in every relation there is: from
// inside one workspace, as the app is, and by a hand that sees every row.
func TestTheDatabaseRefusesACrossedReference(t *testing.T) {
	_, a, b := twoWorkspaces(t)
	ctx := context.Background()
	all := testConn(t)
	theirs := map[string]string{"scenes": seedID(2, 3), "collections": seedID(2, 2), "comments": seedID(2, 6), "api_tokens": seedID(2, 7), "team_styles": seedID(2, 11), "team_templates": seedID(2, 12)}
	// Out of the way of the key (scene_id, file_id), which would refuse it first.
	if _, err := all.Exec(ctx, `UPDATE scene_files SET file_id = 'dele' WHERE workspace_id = $1`, b); err != nil {
		t.Fatal(err)
	}
	list := references(t, all)
	if len(list) == 0 {
		t.Fatal("no reference to try")
	}
	for _, r := range list {
		id := theirs[r.Target]
		if id == "" {
			t.Fatalf("no row of the neighbour's %s to point at: teach the test", r.Target)
		}
		point := "UPDATE " + r.Child + " SET " + r.Col + " = $1 WHERE workspace_id = $2"
		for who, conn := range map[string]*pgx.Conn{"inside the workspace": wsConn(t, a), "seeing every row": all} {
			_, err := conn.Exec(ctx, point, id, a)
			refused(t, r.Child+"."+r.Col+" "+who, err, "23503")
		}
		if r.Col != "thread_id" { // the seed has no answer to a comment; see below
			_, err := all.Exec(ctx, "UPDATE "+r.Child+" SET workspace_id = $1 WHERE workspace_id = $2", b, a)
			refused(t, r.Child+" handed to the neighbour while "+r.Col+" stays", err, "23503")
		}
	}
	inA := wsConn(t, a)
	for what, sql := range map[string]string{
		"a file":     `INSERT INTO scene_files (scene_id, file_id, mime_type, data) VALUES ($1, 'novo', 'image/png', '\x00')`,
		"a link":     `INSERT INTO share_links (id, scene_id, token, mode) VALUES (gen_random_uuid(), $1, 'novo', 'edit')`,
		"a revoked":  `INSERT INTO revoked_links (token, scene_id) VALUES ('novo', $1)`,
		"an embed":   `INSERT INTO embed_tokens (id, scene_id, token) VALUES (gen_random_uuid(), $1, 'novo')`,
		"a version":  `INSERT INTO scene_versions (id, scene_id, elements, app_state) VALUES (gen_random_uuid(), $1, '[]', '{}')`,
		"a document": `INSERT INTO scene_doc_updates (scene_id, data) VALUES ($1, '\x00')`,
		"a comment":  `INSERT INTO comments (id, scene_id, author_name, body) VALUES (gen_random_uuid(), $1, 'x', 'x')`,
	} {
		_, err := inA.Exec(ctx, sql, theirs["scenes"])
		refused(t, what+" on the neighbour's drawing", err, "23503")
	}
	_, err := inA.Exec(ctx, `INSERT INTO comments (id, scene_id, thread_id, author_name, body) VALUES (gen_random_uuid(), $1, $2, 'x', 'x')`, seedID(1, 3), theirs["comments"])
	refused(t, "an answer to the neighbour's comment", err, "23503")
	_, err = all.Exec(ctx, `INSERT INTO scenes (id, title, workspace_id) VALUES (gen_random_uuid(), 'de ninguém', NULL)`)
	refused(t, "a drawing of nobody", err, "23502")
}

// By the routes: an owner in her own workspace, with the id of a drawing of the neighbour,
// hangs nothing on it. Before 0028 the database took the id, because it exists.
func TestNothingIsHungOnTheDrawingOfAnother(t *testing.T) {
	e, a, _ := twoTenants(t)
	conn := testConn(t)
	theirs := "/api/w/oute/scenes/" + seedID(2, 3)
	for _, mode := range []string{"view", "edit"} {
		if r := e.do("POST", theirs+"/shares", alice, map[string]string{"mode": mode}); r.status != http.StatusNotFound {
			t.Errorf("a link to the neighbour's drawing = %d, want 404", r.status)
		}
	}
	e.want(e.do("PUT", theirs+"/files/novo", alice, []byte("\x89PNG\r\n\x1a\n"), "Content-Type", "image/png"), 404)
	e.want(e.do("POST", theirs+"/embeds", alice, map[string]string{}), 404)
	e.want(e.do("POST", theirs+"/comments", alice, map[string]any{"body": "oi"}), 404)
	e.want(e.do("POST", theirs+"/versions", alice, map[string]string{"label": "x"}), 404)
	e.want(e.do("POST", theirs+"/document", alice, []byte{0}, "Content-Type", "application/octet-stream"), 404)
	mine := "/api/w/oute/scenes/" + seedID(1, 3)
	e.want(e.do("PATCH", mine, alice, map[string]any{"collectionId": seedID(2, 2)}), 404)
	e.want(e.do("POST", "/api/w/oute/scenes", alice, map[string]any{"title": "x", "collectionId": seedID(2, 2)}), 404)
	e.want(e.do("POST", mine+"/comments", alice, map[string]any{"body": "oi", "threadId": seedID(2, 6)}), 404)
	for _, table := range []string{"share_links", "scene_files", "embed_tokens", "comments", "scene_versions", "scene_doc_updates"} {
		if n := countRows(t, conn, table, "WHERE workspace_id = $1 AND scene_id = $2", a, seedID(2, 3)); n != 0 {
			t.Errorf("%s: %d rows of the first workspace hang on the neighbour's drawing", table, n)
		}
	}
	// With her own ids, the same requests pass.
	e.want(e.do("PATCH", mine, alice, map[string]any{"collectionId": seedID(1, 2)}), 204)
	e.want(e.do("POST", mine+"/comments", alice, map[string]any{"body": "oi", "threadId": seedID(1, 6)}), 201)
	e.want(e.do("POST", mine+"/shares", alice, map[string]string{"mode": "view"}), 201)
}

// What goes along with what is as before the references changed.
func TestDeletingTakesTheSameThingsAlong(t *testing.T) {
	e, a, b := twoTenants(t)
	conn := testConn(t)
	e.want(e.do("DELETE", "/api/w/oute/collections/"+seedID(1, 2), alice, nil), 204)
	if n := countRows(t, conn, "scenes", "WHERE id = $1 AND workspace_id = $2 AND collection_id IS NULL", seedID(1, 3), a); n != 1 {
		t.Error("deleting a collection did not leave its drawing in the workspace, out of any collection")
	}
	e.sql(`INSERT INTO comments (id, scene_id, thread_id, author_name, body, workspace_id) VALUES (gen_random_uuid(), $1, $2, 'x', 'resposta', $3)`, seedID(1, 3), seedID(1, 6), a)
	e.want(e.do("DELETE", "/api/w/oute/scenes/"+seedID(1, 3)+"/comments/"+seedID(1, 6), alice, nil), 204)
	if n := countRows(t, conn, "comments", "WHERE workspace_id = $1", a) + countRows(t, conn, "comment_mentions", "WHERE workspace_id = $1", a); n != 0 {
		t.Errorf("%d answers and mentions stayed after their comment", n)
	}
	e.sql(`DELETE FROM scenes WHERE id = $1`, seedID(1, 3))
	for _, table := range []string{"scene_files", "scene_versions", "scene_doc_updates", "share_links", "revoked_links", "embed_tokens"} {
		if n := countRows(t, conn, table, "WHERE workspace_id = $1", a); n != 0 {
			t.Errorf("%s: %d rows stayed after their drawing", table, n)
		}
	}
	e.sql(`DELETE FROM api_tokens WHERE workspace_id = $1`, a)
	if n := countRows(t, conn, "api_calls", "WHERE workspace_id = $1", a); n != 0 {
		t.Errorf("%d calls stayed after their token", n)
	}
	// A whole workspace at once, drawings inside a collection included.
	e.sql(`DELETE FROM workspaces WHERE id = $1`, b)
	for _, table := range append(slices.Clone(scopedTables), laterTables...) {
		if n := countRows(t, conn, table, "WHERE workspace_id = $1", b); n != 0 {
			t.Errorf("%s: %d rows stayed after their workspace", table, n)
		}
	}
}

// Step 3 of #274 over a database that holds data: every row stays, and what the binary of
// before sends still passes.
func TestIntegrityMigrationKeepsWhatIsThere(t *testing.T) {
	setup(t)
	conn := testConn(t)
	ctx := context.Background()
	const step = "0028_workspace_integrity.sql"
	run := schemaUpTo(t, conn, step)
	var ws string
	if err := conn.QueryRow(ctx, `SELECT id FROM workspaces`).Scan(&ws); err != nil {
		t.Fatal(err)
	}
	seedEveryScopedTable(t, wsConn(t, ws), 1, "admin")
	before := snapshot(t, conn, ws)
	run(step)
	after := snapshot(t, conn, ws)
	for _, table := range scopedTables {
		if before[table] != after[table] || strings.HasPrefix(after[table], "0:") {
			t.Errorf("%s: the rows changed: %s → %s", table, before[table], after[table])
		}
	}
	old := wsConn(t, ws)
	seedEveryScopedTable(t, old, 2, "editor")
	if n := countRows(t, conn, "scenes", "WHERE workspace_id = $1", ws); n != 2 {
		t.Errorf("%d drawings in the first workspace, want 2", n)
	}
	// The binary of before changes users.role; it no longer reaches the membership.
	members := countRows(t, conn, "memberships", "")
	if _, err := old.Exec(ctx, `UPDATE users SET role = 'viewer'`); err != nil {
		t.Fatal(err)
	}
	if n := countRows(t, conn, "memberships", ""); n != members {
		t.Errorf("a change of users.role made a member: %d → %d", members, n)
	}
}

// A row nobody can be sure about stops the migration, with nothing changed and the table
// and the count in the message: it is a person who decides whose the row is.
func TestIntegrityMigrationStopsAtARowWithoutOwner(t *testing.T) {
	setup(t)
	conn := testConn(t)
	ctx := context.Background()
	const step = "0028_workspace_integrity.sql"
	for what, c := range map[string]struct{ spoil, says string }{
		"sem workspace":   {`UPDATE scene_files SET workspace_id = NULL`, "scene_files: 1 sem workspace"},
		"link cruzado":    {`UPDATE share_links SET workspace_id = $1`, "share_links.scene_id: 1 de outro workspace"},
		"coleção cruzada": {`UPDATE collections SET workspace_id = $1`, "scenes.collection_id: 1 de outro workspace"},
	} {
		schemaUpTo(t, conn, step)
		var ws string
		if err := conn.QueryRow(ctx, `SELECT id FROM workspaces`).Scan(&ws); err != nil {
			t.Fatal(err)
		}
		seedEveryScopedTable(t, wsConn(t, ws), 1, "admin")
		other := store.NewID()
		if _, err := conn.Exec(ctx, `INSERT INTO workspaces (id, slug, name) VALUES ($1, 'outro', 'Outro')`, other); err != nil {
			t.Fatal(err)
		}
		var args []any
		if strings.Contains(c.spoil, "$1") {
			args = []any{other}
		}
		if _, err := conn.Exec(ctx, c.spoil, args...); err != nil {
			t.Fatal(err)
		}
		err := applyMigration(conn, step)
		if err == nil || !strings.Contains(err.Error(), c.says) || !strings.Contains(err.Error(), "docs/deploy.md") {
			t.Errorf("%s: %v, want it to stop and say %q", what, err, c.says)
		}
		var nullable bool
		if err := conn.QueryRow(ctx, `SELECT NOT attnotnull FROM pg_attribute WHERE attrelid = 'scenes'::regclass AND attname = 'workspace_id'`).Scan(&nullable); err != nil || !nullable {
			t.Errorf("%s: the migration stopped half way (%v)", what, err)
		}
	}
}
