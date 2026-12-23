package server

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"net/http"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/renatobardi/oute-draw/internal/store"
)

// smallPlan puts the neighbour on a plan small enough to reach every limit in a test. The
// neighbour starts with what twoWorkspaces seeded: 2 members, 1 drawing, 1 collection, a
// file of 4 bytes, 1 link and 1 embed token.
func smallPlan(t *testing.T, e *env) {
	t.Helper()
	e.sql(`INSERT INTO plans VALUES ('teste', 4, 3, 2, 1000, 600, 2, 2, 1)`)
	e.sql(`UPDATE workspaces SET plan = 'teste' WHERE slug = 'vizinho'`)
}

func quotaOf(t *testing.T, r resp) string {
	t.Helper()
	if r.status != http.StatusPaymentRequired {
		t.Fatalf("status = %d, want 402; body: %s", r.status, r.body)
	}
	var out struct{ Quota string }
	r.json(t, &out)
	return out.Quota
}

// realUsage counts what the workspace really holds, the slow way.
func realUsage(t *testing.T, conn *pgx.Conn, ws string) store.Usage {
	t.Helper()
	var u store.Usage
	err := conn.QueryRow(context.Background(), `SELECT
		(SELECT count(*) FROM memberships WHERE workspace_id = $1), (SELECT count(*) FROM invites WHERE workspace_id = $1),
		(SELECT count(*) FROM scenes WHERE workspace_id = $1), (SELECT count(*) FROM collections WHERE workspace_id = $1),
		(SELECT coalesce(sum(octet_length(data)), 0) FROM scene_files WHERE workspace_id = $1)`, ws).
		Scan(&u.Members, &u.Invites, &u.Scenes, &u.Collections, &u.FileBytes)
	if err != nil {
		t.Fatal(err)
	}
	return u
}

func (e *env) usage(slug, who string) store.Usage {
	e.t.Helper()
	var u store.Usage
	e.want(e.do("GET", "/api/w/"+slug+"/usage", who, nil), 200).json(e.t, &u)
	return u
}

func sameUse(a, b store.Usage) bool {
	return a.Members == b.Members && a.Invites == b.Invites && a.Scenes == b.Scenes && a.Collections == b.Collections && a.FileBytes == b.FileBytes
}

// The count the database keeps is the real one, after everything that adds and removes.
func TestUsageIsWhatTheWorkspaceHolds(t *testing.T) {
	e, a, b := twoTenants(t)
	freeInvites(e)
	conn := testConn(t)
	check := func(when string) {
		t.Helper()
		for slug, ws := range map[string]string{"oute": a, "vizinho": b} {
			who := alice
			if slug == "vizinho" {
				who = bob
			}
			if got, want := e.usage(slug, who), realUsage(t, conn, ws); !sameUse(got, want) {
				t.Errorf("%s, %s: the database counts %+v and the workspace holds %+v", when, slug, got, want)
			}
		}
	}
	check("at the start")
	var sc struct{ ID string }
	e.want(e.do("POST", "/api/w/vizinho/scenes", bob, map[string]any{"title": "um"}), 201).json(t, &sc)
	base := "/api/w/vizinho/scenes/" + sc.ID
	e.want(e.do("PUT", base+"/files/a", bob, []byte("\x89PNG\r\n\x1a\n-123456"), "Content-Type", "image/png"), 204)
	e.want(e.do("PUT", base+"/files/a", bob, []byte("\x89PNG\r\n\x1a\n-the same id again, which is not stored twice"), "Content-Type", "image/png"), 204)
	e.want(e.do("PUT", base+"/files/b", bob, []byte("\x89PNG\r\n\x1a\n-b"), "Content-Type", "image/png"), 204)
	e.want(e.do("POST", "/api/w/vizinho/collections", bob, map[string]string{"name": "c"}), 201)
	inv := e.invite("/api/w/vizinho/invites", bob, "carol@exemplo.test", "viewer")
	check("after adding")
	e.want(e.do("DELETE", base, bob, nil), 204) // to the trash: still held
	check("after trashing")
	e.want(e.do("POST", base+"/restore", bob, nil), 204)
	e.want(e.do("POST", base+"/duplicate", bob, map[string]string{"title": "cópia"}), 201)
	check("after duplicating")
	e.want(e.do("DELETE", base, bob, nil), 204)
	e.want(e.do("DELETE", base+"?permanent=1", bob, nil), 204) // gone, and its files with it
	e.want(e.do("DELETE", "/api/w/vizinho/invites/"+inv.Invite.ID, bob, nil), 204)
	check("after purging")
	e.want(e.do("GET", "/api/me", "carol@exemplo.test", nil), 200)
	e.want(e.accept("carol@exemplo.test", e.invite("/api/w/vizinho/invites", bob, "carol@exemplo.test", "viewer").token()), 200)
	check("after an invitation was accepted")
	e.want(e.do("POST", "/api/w/vizinho/leave", "carol@exemplo.test", nil), 204)
	check("after she left")
	// The first workspace is on the plan without limits; the neighbour, a new one, on the free plan.
	if u := e.usage("oute", alice); u.Plan != "internal" || u.MaxScenes != nil || u.MaxFileBytes != nil {
		t.Errorf("the first workspace: %+v", u)
	}
	e.sql(`UPDATE workspaces SET plan = 'free' WHERE slug = 'vizinho'`)
	if u := e.usage("vizinho", bob); u.Plan != "free" || u.MaxScenes == nil || *u.MaxScenes != 200 {
		t.Errorf("the neighbour on the free plan: %+v", u)
	}
	// A workspace that goes takes its count along.
	e.sql(`DELETE FROM workspaces WHERE id = $1`, b)
	if n := countRows(t, conn, "workspace_usage", "WHERE workspace_id = $1", b); n != 0 {
		t.Error("the count of a deleted workspace is still there")
	}
	// Usage is of the workspace: nobody from outside reads it.
	e.want(e.do("GET", "/api/w/oute/usage", bob, nil), 404)
}

// Each limit: reached exactly, refused one above, by name, and nothing is written past it.
func TestEachQuotaAtItsLimit(t *testing.T) {
	e, _, b := twoTenants(t)
	freeInvites(e)
	smallPlan(t, e)
	conn := testConn(t)
	scene := "/api/w/vizinho/scenes/" + seedID(2, 3)

	// Drawings: 1 there, 3 allowed.
	for i := 0; i < 2; i++ {
		e.want(e.do("POST", "/api/w/vizinho/scenes", bob, map[string]any{"title": "cabe"}), 201)
	}
	if q := quotaOf(t, e.do("POST", "/api/w/vizinho/scenes", bob, map[string]any{"title": "não cabe"})); q != "scenes" {
		t.Errorf("quota = %q, want scenes", q)
	}
	if q := quotaOf(t, e.do("POST", scene+"/duplicate", bob, map[string]string{"title": "cópia"})); q != "scenes" {
		t.Errorf("duplicating past the limit: quota = %q, want scenes", q)
	}
	// Collections: 1 there, 2 allowed.
	e.want(e.do("POST", "/api/w/vizinho/collections", bob, map[string]string{"name": "cabe"}), 201)
	if q := quotaOf(t, e.do("POST", "/api/w/vizinho/collections", bob, map[string]string{"name": "não cabe"})); q != "collections" {
		t.Errorf("quota = %q, want collections", q)
	}
	// Links: 1 there, 2 allowed. Embed tokens: 1 there, 1 allowed.
	e.want(e.do("POST", scene+"/shares", bob, map[string]string{"mode": "view"}), 201)
	if q := quotaOf(t, e.do("POST", scene+"/shares", bob, map[string]string{"mode": "view"})); q != "links" {
		t.Errorf("quota = %q, want links", q)
	}
	if q := quotaOf(t, e.do("POST", scene+"/embeds", bob, map[string]string{})); q != "embeds" {
		t.Errorf("quota = %q, want embeds", q)
	}
	// Named versions: 2 allowed; the automatic ones are not counted.
	for i := 0; i < 2; i++ {
		e.want(e.do("POST", scene+"/versions", bob, map[string]string{"label": "cabe"}), 201)
	}
	if q := quotaOf(t, e.do("POST", scene+"/versions", bob, map[string]string{"label": "não cabe"})); q != "named_versions" {
		t.Errorf("quota = %q, want named_versions", q)
	}
	e.want(e.do("PUT", scene+"/content", bob, map[string]any{"elements": []json.RawMessage{json.RawMessage(`{"id":"a","type":"rectangle","version":2,"versionNonce":1}`)}}), 200)
	// People: 2 members, 4 allowed between members and invitations waiting.
	e.invite("/api/w/vizinho/invites", bob, "c1@exemplo.test", "viewer")
	last := e.invite("/api/w/vizinho/invites", bob, "c2@exemplo.test", "viewer")
	if q := quotaOf(t, e.do("POST", "/api/w/vizinho/invites", bob, map[string]string{"email": "c3@exemplo.test", "role": "viewer"})); q != "invites" {
		t.Errorf("quota = %q, want invites", q)
	}
	// Accepting an invitation that was counted does not need room of its own.
	e.want(e.do("GET", "/api/me", "c2@exemplo.test", nil), 200)
	e.want(e.accept("c2@exemplo.test", last.token()), 200)

	// Files, as a guest of an edit link, which is the door without a login: 600 bytes in
	// one drawing, 1000 in the workspace. The drawing holds 4.
	var link store.ShareLink
	e.sql(`DELETE FROM share_links WHERE scene_id = $1 AND mode = 'view' AND token <> 'vivo-2'`, seedID(2, 3))
	e.want(e.do("POST", scene+"/shares", bob, map[string]string{"mode": "edit"}), 201).json(t, &link)
	guest := "/api/public/s/" + link.Token + "/files/"
	png := func(n int) []byte { return append([]byte("\x89PNG\r\n\x1a\n"), make([]byte, n-8)...) }
	e.want(e.do("PUT", guest+"a", "", png(596), "Content-Type", "image/png"), 204) // 4 + 596 = 600, exactly
	if q := quotaOf(t, e.do("PUT", guest+"b", "", png(9), "Content-Type", "image/png")); q != "scene_file_bytes" {
		t.Errorf("a guest past the drawing's bytes: quota = %q, want scene_file_bytes", q)
	}
	// Another drawing of the same workspace: 400 more reach the 1000 of the workspace.
	var other []struct{ ID string }
	e.want(e.do("GET", "/api/w/vizinho/scenes", bob, nil), 200).json(t, &other)
	second := ""
	for _, s := range other {
		if s.ID != seedID(2, 3) {
			second = "/api/w/vizinho/scenes/" + s.ID
		}
	}
	e.want(e.do("PUT", second+"/files/a", bob, png(400), "Content-Type", "image/png"), 204)
	if q := quotaOf(t, e.do("PUT", second+"/files/b", bob, png(9), "Content-Type", "image/png")); q != "file_bytes" {
		t.Errorf("past the workspace's bytes: quota = %q, want file_bytes", q)
	}
	// What was refused was not written, and the count did not move.
	if got, want := e.usage("vizinho", bob), realUsage(t, conn, b); !sameUse(got, want) || got.Scenes != 3 || got.Collections != 2 || got.FileBytes != 1000 || got.Members+got.Invites != 4 {
		t.Errorf("after the refusals the database counts %+v and the workspace holds %+v", got, want)
	}
	// Room made is room there: purge a drawing, and one more fits.
	e.want(e.do("DELETE", second, bob, nil), 204)
	e.want(e.do("DELETE", second+"?permanent=1", bob, nil), 204)
	e.want(e.do("POST", "/api/w/vizinho/scenes", bob, map[string]any{"title": "cabe de novo"}), 201)
	// An agent meets the same limit, with the same answer.
	var tok tokenResp
	e.want(e.do("POST", "/api/w/vizinho/tokens", bob, map[string]any{"name": "agente", "scopes": []string{"read", "write"}}), 201).json(t, &tok)
	if r := e.agent("POST", "/api/v1/scenes", tok.Secret, map[string]any{"title": "do agente", "code": "a\n"}); r.status != http.StatusPaymentRequired {
		t.Errorf("an agent past the limit of drawings = %d, want 402; %s", r.status, r.body)
	}
	// And the first workspace, without limits, is not held by any of this.
	for i := 0; i < 5; i++ {
		e.want(e.do("POST", "/api/w/oute/scenes", alice, map[string]any{"title": "sem limite"}), 201)
	}
}

// Many writes at the same moment do not get past a limit together.
func TestQuotasHoldUnderConcurrency(t *testing.T) {
	e, _, b := twoTenants(t)
	smallPlan(t, e)
	conn := testConn(t)
	var wg sync.WaitGroup
	run := func(n int, f func(i int) int) (ok, refused int) {
		var mu sync.Mutex
		for i := 0; i < n; i++ {
			wg.Add(1)
			go func(i int) {
				defer wg.Done()
				s := f(i)
				mu.Lock()
				defer mu.Unlock()
				switch s {
				case 200, 201, 204:
					ok++
				case http.StatusPaymentRequired:
					refused++
				default:
					t.Errorf("a request answered %d", s)
				}
			}(i)
		}
		wg.Wait()
		return
	}
	ok, refused := run(16, func(i int) int {
		return e.do("POST", "/api/w/vizinho/scenes", bob, map[string]any{"title": fmt.Sprint("d", i)}).status
	})
	if n := countRows(t, conn, "scenes", "WHERE workspace_id = $1", b); ok != 2 || refused != 14 || n != 3 {
		t.Errorf("16 drawings at once with room for 2: %d created, %d refused, %d in the workspace", ok, refused, n)
	}
	scene := "/api/w/vizinho/scenes/" + seedID(2, 3)
	body := append([]byte("\x89PNG\r\n\x1a\n"), make([]byte, 92)...) // 100 bytes each; the drawing holds 4 of 600
	ok, refused = run(16, func(i int) int {
		return e.do("PUT", scene+"/files/"+fmt.Sprint("novo", i), bob, body, "Content-Type", "image/png").status
	})
	var bytes int64
	if err := conn.QueryRow(context.Background(), `SELECT coalesce(sum(octet_length(data)), 0) FROM scene_files WHERE scene_id = $1`, seedID(2, 3)).Scan(&bytes); err != nil {
		t.Fatal(err)
	}
	if ok != 5 || refused != 11 || bytes != 504 {
		t.Errorf("16 files of 100 bytes at once with room for 5: %d stored, %d refused, %d bytes in the drawing", ok, refused, bytes)
	}
	ok, refused = run(12, func(i int) int {
		return e.do("POST", scene+"/shares", bob, map[string]string{"mode": "view"}).status
	})
	if n := countRows(t, conn, "share_links", "WHERE scene_id = $1", seedID(2, 3)); ok != 1 || refused != 11 || n != 2 {
		t.Errorf("12 links at once with room for 1: %d created, %d refused, %d on the drawing", ok, refused, n)
	}
	if got, want := e.usage("vizinho", bob), realUsage(t, conn, b); !sameUse(got, want) {
		t.Errorf("after the races the database counts %+v and the workspace holds %+v", got, want)
	}
}

// Over a database that holds data, the step counts what is there and limits none of it.
func TestQuotaMigrationCountsWhatIsThere(t *testing.T) {
	setup(t)
	conn := testConn(t)
	ctx := context.Background()
	const step = "0019_quotas.sql"
	run := schemaUpTo(t, conn, step)
	var first string
	if err := conn.QueryRow(ctx, `SELECT id FROM workspaces`).Scan(&first); err != nil {
		t.Fatal(err)
	}
	before := wsConn(t, first)
	for n := 1; n <= 3; n++ {
		who := seedEveryScopedTable(t, before, n, "editor")
		if _, err := conn.Exec(ctx, `INSERT INTO memberships (workspace_id, user_id, role) VALUES ($1, $2, 'editor') ON CONFLICT DO NOTHING`, first, who); err != nil {
			t.Fatal(err)
		}
	}

	run(step)

	var plan string
	var u store.Usage
	if err := conn.QueryRow(ctx, `SELECT w.plan, u.members, u.invites, u.scenes, u.collections, u.file_bytes
		FROM workspaces w JOIN workspace_usage u ON u.workspace_id = w.id`).Scan(&plan, &u.Members, &u.Invites, &u.Scenes, &u.Collections, &u.FileBytes); err != nil {
		t.Fatal(err)
	}
	if want := realUsage(t, conn, first); plan != "internal" || !sameUse(u, want) || u.Scenes != 3 || u.FileBytes != 12 {
		t.Errorf("after the migration: plan %q, counted %+v, held %+v", plan, u, want)
	}
	// The binary of before goes on writing, and the count follows.
	seedEveryScopedTable(t, wsConn(t, first), 4, "editor")
	if err := conn.QueryRow(ctx, `SELECT scenes, file_bytes FROM workspace_usage`).Scan(&u.Scenes, &u.FileBytes); err != nil || u.Scenes != 4 || u.FileBytes != 16 {
		t.Errorf("after one more write: %d drawings, %d bytes (%v)", u.Scenes, u.FileBytes, err)
	}
	// A workspace made from now on starts on the free plan, counted from zero.
	if _, err := conn.Exec(ctx, `INSERT INTO workspaces (id, slug, name) VALUES (gen_random_uuid(), 'novo', 'Novo')`); err != nil {
		t.Fatal(err)
	}
	if n := countRows(t, conn, "workspace_usage", "u JOIN workspaces w ON w.id = u.workspace_id WHERE w.slug = 'novo' AND w.plan = 'free' AND u.scenes = 0"); n != 1 {
		t.Error("a new workspace did not start on the free plan with an empty count")
	}
	// A plan that does not exist is not a plan.
	if _, err := conn.Exec(ctx, `UPDATE workspaces SET plan = 'ilimitado-de-mentira'`); err == nil {
		t.Error("a workspace was put on a plan that does not exist")
	}
}

// Storing a file on a plan with a limit per drawing adds up the files of that drawing, with
// the row of the workspace locked. The sum reads sizes and not contents, and grows with how
// many files there are. The ceiling is what the editor waits between two saves (1.2 s); with
// 100,000 files in the drawing it measured 10 ms, and 23 ms under the race detector.
func TestTheSumOfADrawingsFilesWithinTheTimeLimit(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	st := e.first()
	id := e.newScene("Desenho")
	put := func(what string, n int) time.Duration {
		t.Helper()
		body := append([]byte("\x89PNG\r\n\x1a\n"), make([]byte, 100<<10)...)
		_, _ = rand.Read(body[8:]) // a picture does not compress
		start := time.Now()
		for i := 0; i < n; i++ {
			if err := st.PutFile(ctx, id, store.NewID(), "image/png", body); err != nil {
				t.Fatal(err)
			}
		}
		took := time.Since(start) / time.Duration(n)
		t.Logf("%s: %v for each file of 100 KB", what, took)
		return took
	}
	put("no limit, first files", 100)
	e.sql(`UPDATE workspaces SET plan = 'free'`)
	put("free, 100 files (10 MB) there", 100)
	// As many as somebody who sends 40 a second stores in 40 minutes, written straight in.
	e.sql(`ALTER TABLE scene_files DISABLE TRIGGER count_file_bytes`)
	e.sql(`INSERT INTO scene_files (scene_id, file_id, mime_type, data, workspace_id)
		SELECT $1, 'p' || g, 'image/png', '\x89504e470d0a1a0a', $2 FROM generate_series(1, 100000) g`, id, e.srv.first)
	e.sql(`ALTER TABLE scene_files ENABLE TRIGGER count_file_bytes`)
	if took := put("free, 100,200 files there", 5); took > 1200*time.Millisecond {
		t.Errorf("a file took %v to be stored", took)
	}
	// The job that removes the unused ones, on 5,000 of them: a run that marks every one, and
	// a run that removes every one, with the count following.
	e.sql(`ALTER TABLE scene_files DISABLE TRIGGER count_file_bytes`)
	e.sql(`DELETE FROM scene_files WHERE file_id LIKE 'p_____'`)
	e.sql(`ALTER TABLE scene_files ENABLE TRIGGER count_file_bytes`)
	for range 2 {
		start := time.Now()
		out, err := st.PruneFiles(ctx, fileKeep)
		if err != nil {
			t.Fatal(err)
		}
		t.Logf("PruneFiles: %+v in %v", out, time.Since(start))
		e.sql(`UPDATE scene_files SET unused_since = now() - interval '8 days'`)
	}
	if n := countRows(t, testConn(t), "scene_files", ""); n != 0 {
		t.Errorf("%d files left", n)
	}
}
