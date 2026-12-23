package server

import (
	"context"
	"errors"
	"testing"

	"github.com/renatobardi/oute-draw/internal/store"
)

// An icon's short name is unique inside a workspace: two workspaces may each have an icon
// called the same, and neither sees the other's.
func TestIconNamesAreOfEachWorkspace(t *testing.T) {
	e, a, b := twoTenants(t)
	ctx := context.Background()
	inA, inB := e.srv.store.In(a), e.srv.store.In(b)
	var aliceID string
	if err := testConn(t).QueryRow(ctx, `SELECT id FROM users WHERE email = $1`, alice).Scan(&aliceID); err != nil {
		t.Fatal(err)
	}
	mine, err := inA.AddTeamIcon(ctx, "logo", "Logo", []byte("\x89PNG-a"), aliceID)
	if err != nil {
		t.Fatalf("an icon in the first workspace: %v", err)
	}
	theirs, err := inB.AddTeamIcon(ctx, "logo", "Logo", []byte("\x89PNG-b"), aliceID)
	if err != nil {
		t.Fatalf("an icon of the same name in the neighbour: %v", err)
	}
	if _, err := inA.AddTeamIcon(ctx, "logo", "Outro", []byte("\x89PNG-c"), aliceID); !errors.Is(err, store.ErrConflict) {
		t.Errorf("the same name twice in one workspace: %v, want a conflict", err)
	}
	if png, err := inA.TeamIconPNG(ctx, mine.ID); err != nil || string(png) != "\x89PNG-a" {
		t.Errorf("its own icon: %q, %v", png, err)
	}
	if _, err := inA.TeamIconPNG(ctx, theirs.ID); !errors.Is(err, store.ErrNotFound) {
		t.Errorf("the neighbour's icon by its id: %v, want not found", err)
	}
	names, err := inB.TeamIconNames(ctx)
	if err != nil {
		t.Fatal(err)
	}
	for _, n := range names {
		if n.ID == mine.ID {
			t.Error("the neighbour lists the icon of the first workspace")
		}
	}
	if err := inB.DeleteTeamIcon(ctx, mine.ID); err == nil {
		if _, err := inA.TeamIconPNG(ctx, mine.ID); err != nil {
			t.Error("the neighbour deleted the icon of the first workspace")
		}
	}
	// Through the routes: the picture of the neighbour's icon is a 404 for alice, in her workspace and in theirs.
	for _, path := range []string{"/api/w/oute/icons/" + theirs.ID + "/png", "/api/w/vizinho/icons/" + theirs.ID + "/png", "/api/icons/" + theirs.ID + "/png"} {
		if r := e.do("GET", path, alice, nil); r.status != 404 {
			t.Errorf("GET %s as alice = %d, want 404", path, r.status)
		}
	}
	e.want(e.do("GET", "/api/w/vizinho/icons/"+theirs.ID+"/png", bob, nil), 200)
}

// This step only adds the uniqueness by workspace. Over a database that holds a style and
// icons, everything stays, and both ways of writing the style go on working in the first
// workspace: the one of this binary and the one of the binary before, which names the old key.
func TestStyleAndIconsMigrationKeepsBothWaysOfWriting(t *testing.T) {
	setup(t)
	conn := testConn(t)
	ctx := context.Background()
	const step = "0015_style_and_icons_by_workspace.sql"
	run := schemaUpTo(t, conn, step)
	var first string
	if err := conn.QueryRow(ctx, `SELECT id FROM workspaces`).Scan(&first); err != nil {
		t.Fatal(err)
	}
	before := wsConn(t, first)
	seedEveryScopedTable(t, before, 1, "admin")
	seedEveryScopedTable(t, before, 2, "editor")

	run(step)

	if n := countRows(t, conn, "team_icons", ""); n != 2 {
		t.Errorf("%d icons after the migration, want the 2 there were", n)
	}
	if n := countRows(t, conn, "team_style", ""); n != 1 {
		t.Errorf("%d rows of style after the migration, want the 1 there was", n)
	}
	inside := wsConn(t, first)
	const old = `INSERT INTO team_style (singleton, style, updated_by) VALUES (true, $1, NULL)
		ON CONFLICT (singleton) DO UPDATE SET style = EXCLUDED.style, updated_by = EXCLUDED.updated_by, updated_at = now()`
	const now = `INSERT INTO team_style (style, updated_by) VALUES ($1, NULL)
		ON CONFLICT (workspace_id) DO UPDATE SET style = EXCLUDED.style, updated_by = EXCLUDED.updated_by, updated_at = now()`
	for i, sql := range []string{old, now, old, now} {
		want := `{"n": ` + string(rune('0'+i)) + `}`
		if _, err := inside.Exec(ctx, sql, want); err != nil {
			t.Fatalf("write %d of the style: %v", i, err)
		}
		var got string
		if err := inside.QueryRow(ctx, `SELECT style::text FROM team_style`).Scan(&got); err != nil || got != want {
			t.Fatalf("after write %d the style is %s (%v), want %s", i, got, err, want)
		}
	}
	if n := countRows(t, conn, "team_style", ""); n != 1 {
		t.Errorf("%d rows of style after writing both ways, want 1", n)
	}
	// The binary before refuses a repeated icon name by the database's refusal, and still gets it.
	if _, err := inside.Exec(ctx, `INSERT INTO team_icons (id, slug, name, hash, png) VALUES (gen_random_uuid(), 'icone-1', 'x', 'h', '\x00')`); err == nil {
		t.Error("a repeated icon name was accepted inside the workspace")
	}
}
