package server

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/renatobardi/oute-draw/internal/store"
)

// Tables that hold no customer data, and so carry no workspace_id.
var globalTables = map[string]bool{
	"schema_migrations": true,
	"users":             true, // one row per login, shared by every workspace of the person
	"user_avatars":      true,
	"workspaces":        true,
	"memberships":       true,
	"plans":             true, // what each plan allows; the same for everybody
	"ai_grant_accounts": true, // a keyed hash of an account, kept to bound its credits (0022)
	"access_log":        true, // accesses by account, not by workspace (0025)
	"legal_acceptances": true, // who accepted which version of the terms, by person (0027)
	"oauth_clients":     true, // a client registers before anybody chooses a workspace (0033)
	"platform_events":   true, // what the platform's admins did; it outlives the workspace (0026)
	"workspace_usage":   true, // one row per workspace, kept by the database itself (0019)
}

// Global tables that carry workspace_id all the same: it is their key, or half of it.
var keyedByWorkspace = map[string]bool{"memberships": true, "workspace_usage": true}

// Tables that still have to be given an owner, each with the issue that decides it. An
// entry leaves this list in the pull request that settles it.
var pendingTables = map[string]string{
	"notification_prefs": "#274: por pessoa ou por associação",
	"ai_credit_balances": "#281: sem uso desde a 0022; sai numa migração futura",
	"ai_credit_entries":  "#281: sem uso desde a 0022; sai numa migração futura",
	"ai_credit_holds":    "#281: sem uso desde a 0022; sai numa migração futura",
	"ai_user_keys":       "#281: tabela vazia desde a 0011",
	"ai_provider_keys":   "#281: a chave própria é da pessoa (decisão de 23/12/2026)",
	"ai_user_choice":     "#281: a escolha acompanha a chave, que é da pessoa",
}

func testSchema() string {
	if s := os.Getenv("DRAW_TEST_DB_SCHEMA"); s != "" {
		return s
	}
	return "draw_test"
}

// seeEveryWorkspace lets a connection of the tests, which looks at the tables from outside
// the app, read and write the rows of every workspace (migration 0014). What it writes
// without naming a workspace lands, like what the app writes, in the first one.
func seeEveryWorkspace(t testing.TB, conn *pgx.Conn) {
	t.Helper()
	ctx := context.Background()
	if _, err := conn.Exec(ctx, `SET app.cross_workspace = 'on'`); err != nil {
		t.Fatal(err)
	}
	var ws *string
	if err := conn.QueryRow(ctx, `SELECT to_regclass('workspaces')::text`).Scan(&ws); err != nil {
		t.Fatal(err)
	}
	if ws == nil {
		return // a schema from before workspaces
	}
	if _, err := conn.Exec(ctx, `SELECT set_config('app.workspace_id', coalesce((SELECT id::text FROM workspaces ORDER BY created_at, id LIMIT 1), ''), false)`); err != nil {
		t.Fatal(err)
	}
}

// A table without workspace_id is either global or waiting on a named issue. A new table
// that is neither breaks this test, so nobody adds customer data that belongs to no one.
func TestEveryTableBelongsToAWorkspace(t *testing.T) {
	setup(t)
	conn := testConn(t)
	ctx := context.Background()
	rows, err := conn.Query(ctx, `SELECT t.tablename,
			EXISTS (SELECT 1 FROM information_schema.columns c
				WHERE c.table_schema = t.schemaname AND c.table_name = t.tablename AND c.column_name = 'workspace_id')
		FROM pg_tables t WHERE t.schemaname = $1 ORDER BY 1`, testSchema())
	if err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	var name string
	var scoped bool
	if _, err := pgx.ForEachRow(rows, []any{&name, &scoped}, func() error {
		seen[name] = true
		exempt := globalTables[name] || pendingTables[name] != ""
		switch {
		case !scoped && !exempt:
			t.Errorf("table %s has no workspace_id and is neither global nor pending", name)
		case scoped && exempt && !keyedByWorkspace[name]:
			t.Errorf("table %s has workspace_id: take it off the exemption lists", name)
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	// A stale exemption would hide the next table of that name.
	for name := range globalTables {
		if !seen[name] {
			t.Errorf("globalTables lists %s, which does not exist", name)
		}
	}
	for name := range pendingTables {
		if !seen[name] {
			t.Errorf("pendingTables lists %s, which does not exist", name)
		}
	}
}

// Deleting a workspace must take its rows along, and finding them must not scan the table:
// every workspace_id is a reference that cascades and is the first column of some index.
func TestWorkspaceColumnsCascadeAndAreIndexed(t *testing.T) {
	setup(t)
	conn := testConn(t)
	ctx := context.Background()
	rows, err := conn.Query(ctx, `SELECT c.relname,
			EXISTS (SELECT 1 FROM pg_constraint k
				WHERE k.conrelid = c.oid AND k.contype = 'f' AND k.confdeltype = 'c'
					AND k.confrelid = (quote_ident($1) || '.workspaces')::regclass
					AND k.conkey = ARRAY[a.attnum]),
			EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.oid AND i.indkey[0] = a.attnum)
		FROM pg_class c
		JOIN pg_namespace n ON n.oid = c.relnamespace
		JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'workspace_id' AND NOT a.attisdropped
		WHERE n.nspname = $1 AND c.relkind = 'r' AND c.relname NOT IN ('memberships', 'workspace_usage') ORDER BY 1`, testSchema())
	if err != nil {
		t.Fatal(err)
	}
	var name string
	var cascades, indexed bool
	n, err := pgx.ForEachRow(rows, []any{&name, &cascades, &indexed}, func() error {
		if !cascades {
			t.Errorf("%s.workspace_id does not reference workspaces ON DELETE CASCADE", name)
		}
		if !indexed {
			t.Errorf("%s.workspace_id leads no index", name)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if n.RowsAffected() == 0 {
		t.Fatal("no table has workspace_id")
	}
}

// The table refuses, on its own, the slugs and the values the app refuses: what reaches
// the database by another road (a script, a future handler) meets the same rule.
func TestWorkspaceTableRefusesHostileRows(t *testing.T) {
	setup(t)
	conn := testConn(t)
	ctx := context.Background()
	insert := func(slug, name, status string) error {
		_, err := conn.Exec(ctx, `INSERT INTO workspaces (id, slug, name, status) VALUES ($1, $2, $3, $4)`,
			store.NewID(), slug, name, status)
		return err
	}
	if err := insert("acme", "Acme", "active"); err != nil {
		t.Fatalf("a plain workspace was refused: %v", err)
	}
	hostile := map[string][3]string{
		"slug repetido":            {"acme", "Outra", "active"},
		"slug vazio":               {"", "x", "active"},
		"slug curto":               {"ab", "x", "active"},
		"slug longo":               {strings.Repeat("a", 41), "x", "active"},
		"slug com maiúscula":       {"Acme2", "x", "active"},
		"slug com barra":           {"ac/me", "x", "active"},
		"slug com hífen na ponta":  {"acme-", "x", "active"},
		"slug com quebra de linha": {"acme2\n", "x", "active"},
		"slug com letra cirílica":  {"аcme", "x", "active"},
		"nome vazio":               {"acme3", "", "active"},
		"nome longo":               {"acme4", strings.Repeat("n", 201), "active"},
		"status desconhecido":      {"acme5", "x", "owned"},
	}
	for what, row := range hostile {
		if err := insert(row[0], row[1], row[2]); err == nil {
			t.Errorf("%s: the table accepted slug %q, name of %d chars, status %q", what, row[0], len(row[1]), row[2])
		}
	}
	// The table and store.ValidSlug agree on the shape; the reserved names are the app's.
	for _, slug := range []string{"acme", "ab", "Acme2", "acme-", strings.Repeat("a", 41), "a-b", strings.Repeat("b", 40)} {
		var fits bool
		if err := conn.QueryRow(ctx, `SELECT $1 ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'`, slug).Scan(&fits); err != nil {
			t.Fatal(err)
		}
		if fits != store.ValidSlug(slug) {
			t.Errorf("slug %q: the table says %v and store.ValidSlug says %v", slug, fits, store.ValidSlug(slug))
		}
	}

	var ws, user string
	if err := conn.QueryRow(ctx, `SELECT id FROM workspaces WHERE slug = 'acme'`).Scan(&ws); err != nil {
		t.Fatal(err)
	}
	user = store.NewID()
	if _, err := conn.Exec(ctx, `INSERT INTO users (id, email, name) VALUES ($1, 'ana@exemplo.test', 'Ana')`, user); err != nil {
		t.Fatal(err)
	}
	member := func(role string) error {
		_, err := conn.Exec(ctx, `INSERT INTO memberships (workspace_id, user_id, role) VALUES ($1, $2, $3)`, ws, user, role)
		return err
	}
	if err := member("root"); err == nil {
		t.Error("the table accepted the role \"root\"")
	}
	if err := member("owner"); err != nil {
		t.Fatalf("a plain membership was refused: %v", err)
	}
	if err := member("viewer"); err == nil {
		t.Error("the table accepted a second membership of the same person in the same workspace")
	}
	// A workspace that goes takes its memberships along, and leaves the person.
	if _, err := conn.Exec(ctx, `DELETE FROM workspaces WHERE id = $1`, ws); err != nil {
		t.Fatal(err)
	}
	var members, users int
	if err := conn.QueryRow(ctx, `SELECT (SELECT count(*) FROM memberships WHERE workspace_id = $1), (SELECT count(*) FROM users)`, ws).Scan(&members, &users); err != nil {
		t.Fatal(err)
	}
	if members != 0 || users != 1 {
		t.Errorf("after deleting the workspace: %d memberships of it and %d users, want 0 and 1", members, users)
	}
}

// The tables that got workspace_id in step 1, in an order that respects their references.
var scopedTables = []string{"collections", "scenes", "scene_files", "scene_versions", "scene_doc_updates", "share_links",
	"revoked_links", "embed_tokens", "comments", "comment_mentions", "team_icons", "team_style", "api_tokens", "api_calls"}

// laterTables belong to a workspace too, and were born after the fourteen: with the column
// and under the policy from their first day. Each has its own test of who reaches what.
var laterTables = []string{"invites", "workspace_ai_balances", "workspace_ai_entries", "workspace_ai_holds", "audit_events", "oauth_codes", "team_styles", "team_templates", "team_template_files"}

// applyMigration runs one migration file, whole or not at all.
func applyMigration(conn *pgx.Conn, name string) error {
	sql, err := os.ReadFile(filepath.Join("../store/migrations", name))
	if err == nil {
		_, err = conn.Exec(context.Background(), string(sql))
	}
	return err
}

// schemaUpTo empties the test schema and applies, as production got them, the migrations
// that come before the named one. It returns a function that applies one more by name.
func schemaUpTo(t *testing.T, conn *pgx.Conn, before string) (run func(name string)) {
	t.Helper()
	ctx := context.Background()
	rows, err := conn.Query(ctx, `SELECT tablename FROM pg_tables WHERE schemaname = $1`, testSchema())
	if err != nil {
		t.Fatal(err)
	}
	tables, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range tables {
		if _, err := conn.Exec(ctx, "DROP TABLE "+pgx.Identifier{name}.Sanitize()+" CASCADE"); err != nil {
			t.Fatal(err)
		}
	}
	files, err := filepath.Glob("../store/migrations/*.sql")
	if err != nil || len(files) == 0 {
		t.Fatalf("no migrations found: %v", err)
	}
	sort.Strings(files)
	run = func(name string) {
		t.Helper()
		if err := applyMigration(conn, name); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
	}
	for _, f := range files {
		if filepath.Base(f) == before {
			return run
		}
		run(filepath.Base(f))
	}
	t.Fatalf("%s not found", before)
	return nil
}

// seedEveryScopedTable writes one row in each table of scopedTables, plus the person they
// hang from, with the statements the binary of before #274 sends: none names a workspace.
// n tells the rows of one call from those of another.
func seedEveryScopedTable(t *testing.T, conn *pgx.Conn, n int, role string) (user string) {
	t.Helper()
	return seedScopedTables(t, conn, n, role, true)
}

// seedScopedTables is seedEveryScopedTable with the choice of leaving team_style out: that
// table still holds one row for the whole database (#280 gives each workspace its own).
func seedScopedTables(t *testing.T, conn *pgx.Conn, n int, role string, style bool) (user string) {
	t.Helper()
	id := func(k int) string { return fmt.Sprintf("00000000-0000-4000-8000-%04d%08d", n, k) }
	user = id(1)
	col, scene, version, share, comment, token, embed, icon := id(2), id(3), id(4), id(5), id(6), id(7), id(8), id(9)
	tag := fmt.Sprint(n)
	seed := []struct {
		sql  string
		args []any
	}{
		{`INSERT INTO users (id, email, name) VALUES ($1, $2, 'Ana')`, []any{user, "p" + tag + "@exemplo.test"}},
		{`INSERT INTO collections (id, name, owner_id) VALUES ($1, 'Coleção', $2)`, []any{col, user}},
		{`INSERT INTO scenes (id, title, collection_id, owner_id) VALUES ($1, 'Desenho', $2, $3)`, []any{scene, col, user}},
		{`INSERT INTO scene_files (scene_id, file_id, mime_type, data) VALUES ($1, 'f1', 'image/png', '\x89504e47')`, []any{scene}},
		{`INSERT INTO scene_versions (id, scene_id, label, author_name, elements, app_state) VALUES ($1, $2, 'v1', 'Ana', '[]', '{}')`, []any{version, scene}},
		{`INSERT INTO scene_doc_updates (scene_id, data) VALUES ($1, '\x00')`, []any{scene}},
		{`INSERT INTO share_links (id, scene_id, token, mode, created_by) VALUES ($1, $2, $3, 'view', $4)`, []any{share, scene, "vivo-" + tag, user}},
		{`INSERT INTO revoked_links (token, scene_id) VALUES ($1, $2)`, []any{"morto-" + tag, scene}},
		{`INSERT INTO embed_tokens (id, scene_id, token, created_by) VALUES ($1, $2, $3, $4)`, []any{embed, scene, "embed-" + tag, user}},
		{`INSERT INTO comments (id, scene_id, author_id, author_name, body) VALUES ($1, $2, $3, 'Ana', 'oi')`, []any{comment, scene, user}},
		{`INSERT INTO comment_mentions (comment_id, user_id, scene_id, in_app, email_state) VALUES ($1, $2, $3, true, 'none')`, []any{comment, user, scene}},
		{`INSERT INTO team_icons (id, slug, name, hash, png, created_by) VALUES ($1, $2, 'ícone', 'h', '\x89504e47', $3)`, []any{icon, "icone-" + tag, user}},
		{`INSERT INTO team_style (style) SELECT '{}' WHERE NOT EXISTS (SELECT 1 FROM team_style)`, nil}, // one row per workspace at most, in every shape the table had
		{`INSERT INTO api_tokens (id, user_id, name, hash, hint, scopes, expires_at) VALUES ($1, $2, 't', $3, 'abcd', '{read}', now() + interval '1 day')`, []any{token, user, []byte(tag)}},
		{`INSERT INTO api_calls (token_id, method, route, status, duration_ms) VALUES ($1, 'GET', '/api/v1/scenes', 200, 1)`, []any{token}},
	}
	// The role was a column of users, with no default, until migrations 0028 and 0032.
	if countRows(t, conn, "pg_attribute", `WHERE attrelid = 'users'::regclass AND attname = 'role' AND NOT attisdropped`) == 1 {
		seed[0].sql = `INSERT INTO users (id, email, name, role) VALUES ($1, $2, 'Ana', $3)`
		seed[0].args = append(seed[0].args, role)
	}
	if len(seed)-1 != len(scopedTables) {
		t.Fatalf("the seed covers %d tables and scopedTables has %d", len(seed)-1, len(scopedTables))
	}
	for _, s := range seed {
		if !style && strings.Contains(s.sql, "team_style") {
			continue
		}
		if _, err := conn.Exec(context.Background(), s.sql, s.args...); err != nil {
			t.Fatalf("seed %d: %s: %v", n, s.sql, err)
		}
	}
	return user
}

func countRows(t *testing.T, conn *pgx.Conn, table, where string, args ...any) int {
	t.Helper()
	var n int
	if err := conn.QueryRow(context.Background(), "SELECT count(*) FROM "+pgx.Identifier{table}.Sanitize()+" "+where, args...).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

// Step 1 of #274 only widens the schema. Over a database that already holds data it must
// leave every row as it was, with no workspace yet, and the statements the binary of
// before sends (which name no workspace) must go on working.
func TestWorkspaceMigrationKeepsWhatIsThere(t *testing.T) {
	setup(t) // skips without a database
	conn := testConn(t)
	const step = "0012_workspaces.sql"
	run := schemaUpTo(t, conn, step)
	seedEveryScopedTable(t, conn, 1, "admin")

	run(step)

	for _, table := range scopedTables {
		if n := countRows(t, conn, table, ""); n != 1 {
			t.Errorf("%s: %d rows after the migration, want the 1 that was there", table, n)
		}
		if n := countRows(t, conn, table, "WHERE workspace_id IS NOT NULL"); n != 0 {
			t.Errorf("%s: %d rows got a workspace in step 1, want none", table, n)
		}
	}
	if n := countRows(t, conn, "users", ""); n != 1 {
		t.Errorf("users: %d rows, want 1", n)
	}
	if n := countRows(t, conn, "workspaces", "") + countRows(t, conn, "memberships", ""); n != 0 {
		t.Errorf("step 1 created %d workspaces and memberships, want none", n)
	}
	// The binary of before goes on writing: the same statements, on fresh keys, still pass.
	seedEveryScopedTable(t, conn, 2, "editor")
}

// Step 2 of #274 hands everything there is to the first workspace: every row, every
// person with the role they had, and whatever the binary writes from then on.
func TestFirstWorkspaceTakesWhatIsThere(t *testing.T) {
	setup(t)
	conn := testConn(t)
	ctx := context.Background()
	const step = "0013_first_workspace.sql"
	run := schemaUpTo(t, conn, step)
	// Four people, written in this order. The first admin is the oldest.
	viewer := seedEveryScopedTable(t, conn, 1, "viewer")
	oldAdmin := seedEveryScopedTable(t, conn, 2, "admin")
	newAdmin := seedEveryScopedTable(t, conn, 3, "admin")
	editorID := seedEveryScopedTable(t, conn, 4, "editor")
	for i, u := range []string{viewer, oldAdmin, newAdmin, editorID} {
		if _, err := conn.Exec(ctx, `UPDATE users SET created_at = now() - make_interval(days => $2) WHERE id = $1`, u, 10-i); err != nil {
			t.Fatal(err)
		}
	}
	before := map[string]int{}
	for _, table := range scopedTables {
		before[table] = countRows(t, conn, table, "")
	}

	run(step)

	var ws, slug string
	if err := conn.QueryRow(ctx, `SELECT id, slug FROM workspaces`).Scan(&ws, &slug); err != nil {
		t.Fatalf("want exactly one workspace: %v", err)
	}
	if !store.ValidSlug(slug) {
		t.Errorf("the first workspace has the slug %q, which store.ValidSlug refuses", slug)
	}
	for _, table := range scopedTables {
		if n := countRows(t, conn, table, ""); n != before[table] {
			t.Errorf("%s: %d rows after the migration, want the %d that were there", table, n, before[table])
		}
		if n := countRows(t, conn, table, "WHERE workspace_id IS DISTINCT FROM $1", ws); n != 0 {
			t.Errorf("%s: %d rows are not in the first workspace", table, n)
		}
	}
	role := func(user string) string {
		t.Helper()
		var r string
		if err := conn.QueryRow(ctx, `SELECT role FROM memberships WHERE workspace_id = $1 AND user_id = $2`, ws, user).Scan(&r); err != nil {
			t.Fatalf("membership of %s: %v", user, err)
		}
		return r
	}
	for user, want := range map[string]string{viewer: "viewer", oldAdmin: "owner", newAdmin: "admin", editorID: "editor"} {
		if got := role(user); got != want {
			t.Errorf("user %s is %q in the first workspace, want %q", user, got, want)
		}
	}
	if n := countRows(t, conn, "memberships", ""); n != 4 {
		t.Errorf("%d memberships, want 4", n)
	}
	var creator *string
	if err := conn.QueryRow(ctx, `SELECT created_by FROM workspaces`).Scan(&creator); err != nil || creator == nil || *creator != oldAdmin {
		t.Errorf("the workspace was created by %v, want the oldest admin (%v)", creator, err)
	}

	// The binary of before goes on writing, naming no workspace: its rows land in the first
	// one, and the person it meets for the first time becomes a member.
	late := seedEveryScopedTable(t, conn, 5, "editor")
	for _, table := range scopedTables {
		if n := countRows(t, conn, table, "WHERE workspace_id IS DISTINCT FROM $1", ws); n != 0 {
			t.Errorf("%s: %d rows written after the migration are not in the first workspace", table, n)
		}
	}
	if got := role(late); got != "editor" {
		t.Errorf("a person who came after the migration is %q, want editor", got)
	}
	// A role changed where the app still changes it is the role of the membership.
	setRole := func(user, r string) {
		t.Helper()
		if _, err := conn.Exec(ctx, `UPDATE users SET role = $2 WHERE id = $1`, user, r); err != nil {
			t.Fatal(err)
		}
	}
	setRole(late, "viewer")
	if got := role(late); got != "viewer" {
		t.Errorf("after users.role became viewer the membership is %q", got)
	}
	// What EnsureUser does on every request of a configured admin, setting the role to what
	// it already is, leaves the owner alone and writes nothing to memberships.
	var stamp, again string
	if err := conn.QueryRow(ctx, `SELECT xmin::text FROM memberships WHERE user_id = $1`, oldAdmin).Scan(&stamp); err != nil {
		t.Fatal(err)
	}
	setRole(oldAdmin, "admin")
	if err := conn.QueryRow(ctx, `SELECT xmin::text FROM memberships WHERE user_id = $1`, oldAdmin).Scan(&again); err != nil {
		t.Fatal(err)
	}
	if got := role(oldAdmin); got != "owner" || stamp != again {
		t.Errorf("setting users.role to what it was: membership is %q (want owner) and was rewritten = %v", got, stamp != again)
	}
	// An owner who stops being admin gets the new role, and the workspace waits for an owner.
	setRole(oldAdmin, "editor")
	if got := role(oldAdmin); got != "editor" {
		t.Errorf("an owner who stopped being admin is %q, want editor", got)
	}
	if got := role(newAdmin); got != "admin" {
		t.Errorf("the other admin became %q without a change of role", got)
	}
	// The next person made admin takes the empty place; with an owner there, an admin is an admin.
	setRole(late, "admin")
	if got := role(late); got != "owner" {
		t.Errorf("the admin made in a workspace without owner is %q, want owner", got)
	}
	setRole(oldAdmin, "admin")
	if got := role(oldAdmin); got != "admin" {
		t.Errorf("an admin made while there is an owner is %q, want admin", got)
	}
	if n := countRows(t, conn, "memberships", "WHERE role = 'owner'"); n != 1 {
		t.Errorf("%d owners, want 1", n)
	}
}

// A fresh install has nobody yet: the first workspace is born empty and without an owner,
// and the first admin to sign in becomes its owner.
func TestFirstWorkspaceOnAnEmptyDatabase(t *testing.T) {
	setup(t)
	conn := testConn(t)
	ctx := context.Background()
	const step = "0013_first_workspace.sql"
	run := schemaUpTo(t, conn, step)
	run(step)
	var creator *string
	if err := conn.QueryRow(ctx, `SELECT created_by FROM workspaces`).Scan(&creator); err != nil {
		t.Fatalf("want exactly one workspace: %v", err)
	}
	if creator != nil || countRows(t, conn, "memberships", "") != 0 {
		t.Errorf("an empty database got an owner (%v) or a membership", creator)
	}
	seedEveryScopedTable(t, conn, 1, "admin")
	seedEveryScopedTable(t, conn, 2, "admin")
	seedEveryScopedTable(t, conn, 3, "editor")
	owners, admins, editors := countRows(t, conn, "memberships", "WHERE role = 'owner'"), countRows(t, conn, "memberships", "WHERE role = 'admin'"), countRows(t, conn, "memberships", "WHERE role = 'editor'")
	if owners != 1 || admins != 1 || editors != 1 {
		t.Errorf("an admin, another admin and an editor arrived: %d owners, %d admins, %d editors, want 1 of each", owners, admins, editors)
	}
}

// Through the app itself: whatever a request writes belongs to a workspace, and so passes
// the NOT NULL of step 3.
func TestWhatTheAppWritesHasAWorkspace(t *testing.T) {
	e := setup(t)
	id := e.newScene("Desenho", `{"id":"a","type":"rectangle","version":1,"versionNonce":1}`)
	e.want(e.do("PUT", "/api/scenes/"+id+"/files/f1", admin, []byte("\x89PNG\r\n\x1a\n"), "Content-Type", "image/png"), 204)
	e.want(e.do("POST", "/api/scenes/"+id+"/versions", admin, map[string]string{"label": "v1"}), 201)
	e.want(e.do("POST", "/api/scenes/"+id+"/shares", admin, map[string]string{"mode": "view"}), 201)
	e.want(e.do("POST", "/api/scenes/"+id+"/embeds", admin, map[string]string{}), 201)
	e.want(e.do("POST", "/api/scenes/"+id+"/comments", admin, map[string]any{"body": "oi"}), 201)
	e.want(e.do("POST", "/api/collections", admin, map[string]string{"name": "Coleção"}), 201)
	e.want(e.do("GET", "/api/me", editor, nil), 200)

	conn := testConn(t)
	written := 0
	for _, table := range scopedTables {
		if n := countRows(t, conn, table, "WHERE workspace_id IS NULL"); n != 0 {
			t.Errorf("%s: %d rows written by the app have no workspace", table, n)
		}
		written += countRows(t, conn, table, "")
	}
	if written < 6 {
		t.Fatalf("the requests wrote %d rows, want at least 6: the test checked nothing", written)
	}
	if n := countRows(t, conn, "users", "u WHERE NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = u.id)"); n != 0 {
		t.Errorf("%d people the app met have no membership", n)
	}
}

// first is the store inside the first workspace, for a test that reaches past the routes.
func (e *env) first() *store.Store { return e.srv.store.In(e.srv.first) }

// The owner, and nobody else, renames the workspace; its address stays, and everyone reads
// the new name on the next request.
func TestRenamingAWorkspace(t *testing.T) {
	e, a, b := twoTenants(t)
	e.sql(`INSERT INTO memberships (workspace_id, user_id, role) SELECT $1, id, 'admin' FROM users WHERE email = $2`, b, alice)
	e.srv.forgetUsers()
	rename := func(who, slug string, body any) resp {
		return e.do("PATCH", "/api/w/"+slug+"/workspace", who, body)
	}
	name := func(who, slug string) string {
		t.Helper()
		var me struct{ Workspaces []store.MemberWorkspace }
		e.want(e.do("GET", "/api/me", who, nil), 200).json(t, &me)
		for _, w := range me.Workspaces {
			if w.Slug == slug {
				return w.Name
			}
		}
		t.Fatalf("%s is not in %s", who, slug)
		return ""
	}
	first := name(alice, "oute")
	e.want(rename(alice, "vizinho", map[string]string{"name": "Da Alice"}), 403) // an admin
	e.want(rename(bob, "oute", map[string]string{"name": "Do Bob"}), 404)        // nobody there
	e.want(rename("", "vizinho", map[string]string{"name": "De ninguém"}), 401)
	for _, bad := range []any{"", "   ", "\t\n", strings.Repeat("ç", 81), "a\x00b", "a\x1b[31m", 1, nil, []string{"x"}} {
		if r := rename(bob, "vizinho", map[string]any{"name": bad}); r.status != 400 {
			t.Errorf("name %.20q = %d, want 400", bad, r.status)
		}
	}
	if got := name(bob, "vizinho"); got != "Vizinho" {
		t.Errorf("after only refused requests the name is %q", got)
	}
	for sent, want := range map[string]string{"  Estúdio \n Novo ": "Estúdio Novo", strings.Repeat("ç", 80): strings.Repeat("ç", 80), `<img src=x onerror=1> "aspas"`: `<img src=x onerror=1> "aspas"`} {
		// The slug cannot be sent along.
		e.want(rename(bob, "vizinho", map[string]string{"name": sent, "slug": "outro", "id": a}), 204)
		for _, who := range []string{bob, alice} {
			if got := name(who, "vizinho"); got != want {
				t.Errorf("%s reads %q, want %q", who, got, want)
			}
		}
	}
	if got := name(alice, "oute"); got != first {
		t.Errorf("the other workspace is now called %q", got)
	}
	// Suspended, nothing in it changes.
	e.sql(`UPDATE workspaces SET status = 'suspended' WHERE id = $1`, b)
	e.srv.forgetUsers()
	e.want(rename(bob, "vizinho", map[string]string{"name": "Suspenso"}), 403)
}

// One person in two workspaces: the calls of their tokens and the bell are of each one; the
// preferences are of the person.
func TestCallsAndTheBellAreOfEachWorkspace(t *testing.T) {
	e, _, b := twoTenants(t)
	e.sql(`INSERT INTO memberships (workspace_id, user_id, role) SELECT $1, id, 'admin' FROM users WHERE email = $2`, b, alice)
	e.srv.forgetUsers()
	aliceID := e.me(alice).ID
	type bell struct {
		Items  []store.Notification `json:"items"`
		Unread int                  `json:"unread"`
	}
	scene := map[string]string{"oute": seedID(1, 3), "vizinho": seedID(2, 3)}
	token := map[string]string{}
	// Somebody else in each workspace, to mention alice.
	e.want(e.do("GET", "/api/me", "dan@exemplo.test", nil), 200)
	e.sql(`INSERT INTO memberships (workspace_id, user_id, role) SELECT w.id, u.id, 'editor' FROM users u, workspaces w WHERE u.email = 'dan@exemplo.test' ON CONFLICT DO NOTHING`)
	e.srv.forgetUsers()
	for slug, id := range scene {
		var tok tokenResp
		e.want(e.do("POST", "/api/w/"+slug+"/tokens", alice, map[string]any{"name": "agente-" + slug, "scopes": []string{"read"}}), 201).json(t, &tok)
		token[slug] = tok.Token.ID
		e.want(e.agent("GET", "/api/v1/scenes", tok.Secret, nil), 200)
		e.want(e.do("POST", "/api/w/"+slug+"/scenes/"+id+"/comments", "dan@exemplo.test", map[string]any{"body": "@alice em " + slug, "mentions": []string{aliceID}}), 201)
	}
	for slug, id := range scene {
		for _, q := range []string{"", "?all=1"} {
			var calls []store.APICall
			e.want(e.do("GET", "/api/w/"+slug+"/tokens/calls"+q, alice, nil), 200).json(t, &calls)
			if len(calls) == 0 {
				t.Errorf("%s%s: no calls", slug, q)
			}
			for _, c := range calls {
				if c.TokenName == "agente-vizinho" && slug == "oute" || c.TokenName == "agente-oute" && slug == "vizinho" {
					t.Errorf("%s%s lists a call of the other workspace: %+v", slug, q, c)
				}
			}
			if q == "" && (len(calls) != 1 || calls[0].TokenID != token[slug]) {
				t.Errorf("%s: my calls are %+v", slug, calls)
			}
		}
		var got bell
		e.want(e.do("GET", "/api/w/"+slug+"/notifications", alice, nil), 200).json(t, &got)
		if got.Unread != 1 || len(got.Items) != 1 || got.Items[0].SceneID != id {
			t.Errorf("the bell in %s: %+v", slug, got)
		}
	}
	// Reading everything in one leaves the other as it was.
	e.want(e.do("POST", "/api/w/oute/notifications/read", alice, nil), 204)
	for slug, want := range map[string]int{"oute": 0, "vizinho": 1} {
		var got bell
		if e.want(e.do("GET", "/api/w/"+slug+"/notifications", alice, nil), 200).json(t, &got); got.Unread != want {
			t.Errorf("unread in %s = %d, want %d", slug, got.Unread, want)
		}
	}
	e.want(e.do("PUT", "/api/w/oute/notification-prefs", alice, map[string]bool{"inApp": true, "email": false}), 200)
	var prefs store.Prefs
	if e.want(e.do("GET", "/api/w/vizinho/notification-prefs", alice, nil), 200).json(t, &prefs); prefs.Email || !prefs.InApp {
		t.Errorf("the preference of the person did not follow them: %+v", prefs)
	}
}
