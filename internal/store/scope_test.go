package store

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// These tests read only the setting the scoped store declares; they touch no table, so
// they can run beside the server suite, which owns the tables of the test schema.
func openTest(t *testing.T) *Store {
	t.Helper()
	url := os.Getenv("DRAW_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("DRAW_TEST_DATABASE_URL not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	t.Cleanup(cancel)
	st, err := Open(ctx, url, os.Getenv("DRAW_TEST_DB_SCHEMA"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(st.Close)
	return st
}

const declared = `SELECT coalesce(current_setting('app.workspace_id', true), '')`

// seen reads, through each of the four doors of the store, the workspace the database
// was told.
func seen(t *testing.T, ctx context.Context, st *Store) map[string]string {
	t.Helper()
	out := map[string]string{}

	var row string
	if err := st.db.QueryRow(ctx, declared).Scan(&row); err != nil {
		t.Fatalf("QueryRow: %v", err)
	}
	out["QueryRow"] = row

	rows, err := st.db.Query(ctx, declared+` FROM generate_series(1, 3)`)
	if err != nil {
		t.Fatalf("Query: %v", err)
	}
	all, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil || len(all) != 3 {
		t.Fatalf("Query: %d rows, %v", len(all), err)
	}
	out["Query"] = all[2]

	// Exec returns no row: it leaves what it saw where a later statement cannot have put it.
	tag, err := st.db.Exec(ctx, `SELECT 1 WHERE coalesce(current_setting('app.workspace_id', true), '') = $1`, st.Workspace())
	if err != nil {
		t.Fatalf("Exec: %v", err)
	}
	if tag.RowsAffected() == 1 {
		out["Exec"] = st.Workspace()
	} else {
		out["Exec"] = "(another)"
	}

	tx, err := st.db.Begin(ctx)
	if err != nil {
		t.Fatalf("Begin: %v", err)
	}
	var first, second string
	if err := tx.QueryRow(ctx, declared).Scan(&first); err != nil {
		t.Fatal(err)
	}
	if err := tx.QueryRow(ctx, declared).Scan(&second); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if first != second {
		t.Errorf("inside one transaction the workspace went from %q to %q", first, second)
	}
	out["Begin"] = second
	return out
}

func TestEveryStatementDeclaresTheWorkspace(t *testing.T) {
	st := openTest(t)
	ctx := context.Background()
	for door, got := range seen(t, ctx, st) {
		if got != "" {
			t.Errorf("%s: a store outside any workspace declared %q", door, got)
		}
	}
	const a, b = "00000000-0000-4000-8000-00000000000a", "00000000-0000-4000-8000-00000000000b"
	for _, ws := range []string{a, b, a} {
		in := st.In(ws)
		if in.Workspace() != ws {
			t.Fatalf("Workspace() = %q, want %q", in.Workspace(), ws)
		}
		for door, got := range seen(t, ctx, in) {
			if got != ws {
				t.Errorf("%s inside %s: the database saw %q", door, ws, got)
			}
		}
	}
	// In leaves the store it came from as it was.
	for door, got := range seen(t, ctx, st) {
		if got != "" {
			t.Errorf("%s: after In, the store outside any workspace declared %q", door, got)
		}
	}
}

// A connection goes back to the pool carrying no workspace. Every connection of the pool
// is used inside a workspace, in all four ways and with a statement that fails, and then
// every one of them is asked what it carries.
func TestTheWorkspaceEndsWithTheStatement(t *testing.T) {
	st := openTest(t)
	ctx := context.Background()
	in := st.In("00000000-0000-4000-8000-00000000000a")
	max := int(st.pool.Config().MaxConns)

	var wg sync.WaitGroup
	for i := 0; i < max*4; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			seen(t, ctx, in)
			if _, err := in.db.Exec(ctx, `SELECT 1/0`); err == nil {
				t.Error("a division by zero passed")
			}
			var n int
			if err := in.db.QueryRow(ctx, `SELECT 1/0`).Scan(&n); err == nil {
				t.Error("a division by zero passed")
			}
			if tx, err := in.db.Begin(ctx); err == nil {
				_ = tx.Rollback(ctx)
			}
		}()
	}
	wg.Wait()

	// Hold every connection at once, so each is looked at and none twice.
	conns := make([]*pgxpool.Conn, 0, max)
	for i := 0; i < max; i++ {
		c, err := st.pool.Acquire(ctx)
		if err != nil {
			t.Fatal(err)
		}
		conns = append(conns, c)
	}
	for _, c := range conns {
		var got string
		if err := c.QueryRow(ctx, declared).Scan(&got); err != nil {
			t.Fatal(err)
		}
		if got != "" {
			t.Errorf("a connection went back to the pool carrying the workspace %q", got)
		}
		c.Release()
	}
}

// Requests of two workspaces at the same time, sharing the pool: none ever reads the
// workspace of the other.
func TestWorkspacesDoNotCrossUnderLoad(t *testing.T) {
	st := openTest(t)
	ctx := context.Background()
	workspaces := []string{"00000000-0000-4000-8000-00000000000a", "00000000-0000-4000-8000-00000000000b", ""}
	var wg sync.WaitGroup
	for g := 0; g < 30; g++ {
		ws := workspaces[g%len(workspaces)]
		in := st
		if ws != "" {
			in = st.In(ws)
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := 0; i < 40; i++ {
				for door, got := range seen(t, ctx, in) {
					if got != ws {
						t.Errorf("%s inside %q read the workspace %q", door, ws, got)
						return
					}
				}
			}
		}()
	}
	wg.Wait()
}

// Rows that are dropped half read, or never read, give their connection back: with more
// of them than the pool has connections, a leak would hang here until the deadline.
func TestScopedRowsGiveTheConnectionBack(t *testing.T) {
	st := openTest(t)
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	in := st.In("00000000-0000-4000-8000-00000000000a")
	for i := 0; i < int(st.pool.Config().MaxConns)*5; i++ {
		rows, err := in.db.Query(ctx, `SELECT generate_series(1, 1000)`)
		if err != nil {
			t.Fatalf("query %d: %v", i, err)
		}
		switch i % 3 {
		case 0: // closed without a read
		case 1: // read in part
			rows.Next()
		case 2: // read to the end, never closed
			for rows.Next() {
			}
		}
		if i%3 != 2 {
			rows.Close()
			rows.Close() // closing twice is harmless
		}
		if err := rows.Err(); err != nil {
			t.Fatalf("query %d: %v", i, err)
		}
		if rows.Next() {
			t.Fatalf("query %d: a row after the end", i)
		}
	}
	if s := st.pool.Stat(); s.AcquiredConns() != 0 {
		t.Errorf("%d connections still held", s.AcquiredConns())
	}
}

// What names the workspace is a value, never a piece of the statement: a hostile one
// reaches the database as the text it is.
func TestTheWorkspaceIsAValueNotSQL(t *testing.T) {
	st := openTest(t)
	ctx := context.Background()
	for _, ws := range []string{
		`'; DROP TABLE users; --`,
		`a', false); SELECT set_config('app.workspace_id', 'b`,
		`$1`, `%s`, "linha\nnova", `"aspas"`, strings.Repeat("w", 1<<16),
	} {
		var got string
		if err := st.In(ws).db.QueryRow(ctx, declared).Scan(&got); err != nil {
			t.Errorf("%.30q: %v", ws, err)
			continue
		}
		if got != ws {
			t.Errorf("the database saw %.40q, want the %d bytes that were given", got, len(ws))
		}
	}
	// A value the database cannot take (a NUL byte) is an error, not another workspace.
	var got string
	if err := st.In("a\x00b").db.QueryRow(ctx, declared).Scan(&got); err == nil {
		t.Errorf("a workspace with a NUL byte was declared as %q", got)
	}
}

// Only what crosses workspaces by definition opens the policy of the database (migration
// 0014). The list is short on purpose and lives here: a new use has to be argued for by
// adding it, with its reason.
func TestWhoCrossesWorkspaces(t *testing.T) {
	// File, how many statements, and why.
	allowed := map[string]struct {
		n   int
		why string
	}{
		"store.go":      {1, "Migrate: a migration works on the rows of every workspace"},
		"format.go":     {1, "Format: the stored format is one for the whole database"},
		"scenes.go":     {2, "ShareByToken and missingShare: a share token names its drawing, and the drawing its workspace"},
		"embeds.go":     {1, "PictureByEmbed: the same, for an embed token"},
		"tokens.go":     {2, "UseToken: an API token names its workspace; PruneCalls: the trail of every workspace ages alike"},
		"lifecycle.go":  {1, "DeleteAccount: a person's trail is in every workspace they were in"},
		"invites.go":    {3, "AcceptInvite and PreviewInvite: an invitation's token names its workspace; PruneInvites: every workspace's expire alike"},
		"export.go":     {1, "CommentsBy: a person takes along what they wrote in every workspace"},
		"retention.go":  {2, "Purge and PruneFiles: the trash, the automatic versions, the revoked links and the unused images of every workspace age alike"},
		"mentions.go":   {5, "ClaimMail and FinishMail: one mailer sends the mentions of every workspace"},
		"linktokens.go": {2, "LinkTokens and ClearLinkTokens: the tokens of before leave the clear in the whole database at once"},
		"ai.go":         {2, "houseToday: the daily limit of the house key adds up what every workspace spent"},
		"audit.go":      {1, "PruneTrails: the trail of every workspace ages alike"},
		"oauth.go":      {5, "RedeemCode, RefreshGrant and RevokeGrant: a code and a token of a connection name their workspace; PruneClients (2): the codes and the clients of every workspace age alike"},
	}
	files, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatal(err)
	}
	seen := map[string]int{}
	for _, f := range files {
		if strings.HasSuffix(f, "_test.go") || f == "scope.go" { // scope.go only defines the door
			continue
		}
		src, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		text := string(src)
		if n := strings.Count(text, "crossWorkspaces") + strings.Count(text, "app.cross_workspace") + strings.Count(text, "everyWorkspace()"); n > 0 {
			seen[f] = n
		}
	}
	for f, n := range seen {
		if want, ok := allowed[f]; !ok {
			t.Errorf("%s opens the rows of every workspace (%d times) and is not on the list", f, n)
		} else if n != want.n {
			t.Errorf("%s opens the rows of every workspace %d times, want %d (%s)", f, n, want.n, want.why)
		}
	}
	for f := range allowed {
		if seen[f] == 0 {
			t.Errorf("%s is on the list and no longer crosses workspaces: take it off", f)
		}
	}
	// Outside the store, nobody: the server reaches the database only through it.
	for _, dir := range []string{"../server", "../ai", "../../cmd/oute-draw"} {
		others, _ := filepath.Glob(filepath.Join(dir, "*.go"))
		for _, f := range others {
			if strings.HasSuffix(f, "_test.go") {
				continue
			}
			src, err := os.ReadFile(f)
			if err != nil {
				t.Fatal(err)
			}
			if strings.Contains(string(src), "cross_workspace") {
				t.Errorf("%s names app.cross_workspace: only the store may", f)
			}
		}
	}
}
