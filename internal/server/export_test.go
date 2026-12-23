package server

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/renatobardi/oute-draw/internal/scene"
	"github.com/renatobardi/oute-draw/internal/store"
)

func freeExports(e *env) { e.srv.exportLimit = newLimiter(60_000, 1000) }

// unzip reads every entry; a name that repeats or leaves the folder is a failure of its own.
func unzip(t *testing.T, body []byte) map[string][]byte {
	t.Helper()
	z, err := zip.NewReader(bytes.NewReader(body), int64(len(body)))
	if err != nil {
		t.Fatalf("not a whole zip: %v", err)
	}
	out, folded := map[string][]byte{}, map[string]bool{}
	for _, f := range z.File {
		if folded[strings.ToLower(f.Name)] {
			t.Errorf("the name %q repeats", f.Name)
		}
		folded[strings.ToLower(f.Name)] = true
		if f.Name != path.Clean(f.Name) || path.IsAbs(f.Name) || strings.HasPrefix(f.Name, "..") || strings.ContainsAny(f.Name, "\\:\x00\n\u202e") || !utf8.ValidString(f.Name) {
			t.Errorf("unsafe name %q", f.Name)
		}
		for _, part := range strings.Split(f.Name, "/") {
			if len(part) > 255 || strings.HasSuffix(part, ".") || strings.HasSuffix(part, " ") {
				t.Errorf("a system would refuse the name %q", part)
			}
		}
		r, err := f.Open()
		if err != nil {
			t.Fatal(err)
		}
		if out[f.Name], err = io.ReadAll(r); err != nil {
			t.Fatalf("%s: %v", f.Name, err)
		}
	}
	return out
}

func manifestOf(t *testing.T, files map[string][]byte) exportManifest {
	t.Helper()
	var m exportManifest
	if err := json.Unmarshal(files["manifesto.json"], &m); err != nil {
		t.Fatalf("manifesto.json: %v", err)
	}
	return m
}

const exportPath = "/api/w/vizinho/workspace/export"

// The export has what the workspace holds, in the format the importer reads, and nothing of
// another workspace.
func TestExportHasTheWholeWorkspace(t *testing.T) {
	e, _, _ := twoTenants(t)
	freeExports(e)
	var sc struct{ ID string }
	png := []byte("\x89PNG\r\n\x1a\numa imagem")
	svg := []byte(`<svg xmlns="http://www.w3.org/2000/svg"/>`)
	e.want(e.do("POST", "/api/w/vizinho/scenes", bob, map[string]any{"title": "Fluxo", "collectionId": seedID(2, 2), "elements": []json.RawMessage{
		json.RawMessage(`{"id":"s","type":"frame","version":1,"versionNonce":1}`),
		json.RawMessage(`{"id":"i","type":"image","fileId":"img1","version":1,"versionNonce":1}`),
		json.RawMessage(`{"id":"x","type":"rectangle","isDeleted":true,"version":1,"versionNonce":1}`),
	}, "appState": map[string]any{"viewBackgroundColor": "#123456"}}), 201).json(t, &sc)
	base := "/api/w/vizinho/scenes/" + sc.ID
	e.want(e.do("PATCH", base, bob, map[string]any{"slideOrder": []string{"s"}}), 204)
	e.want(e.do("PUT", base+"/files/img1", bob, png, "Content-Type", "image/png"), 204)
	e.want(e.do("PUT", base+"/files/orfa", bob, svg, "Content-Type", "image/svg+xml"), 204)
	e.want(e.do("POST", base+"/comments", bob, map[string]any{"body": "um comentário", "x": 3}), 201)
	raw, err := os.ReadFile("../dsl/testdata/document.json")
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		Updates  [][]byte
		Markdown string
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	for _, u := range doc.Updates {
		e.want(e.do("POST", base+"/document", bob, u), 204)
	}
	var gone struct{ ID string }
	e.want(e.do("POST", "/api/w/vizinho/scenes", bob, map[string]any{"title": "fluxo"}), 201).json(t, &gone)
	e.want(e.do("DELETE", "/api/w/vizinho/scenes/"+gone.ID, bob, nil), 204)

	r := e.want(e.do("GET", exportPath, bob, nil), 200)
	if ct, cd := r.header.Get("Content-Type"), r.header.Get("Content-Disposition"); ct != "application/zip" || !strings.HasPrefix(cd, `attachment; filename="draw-vizinho-`) || r.header.Get("Cache-Control") != "no-store" {
		t.Errorf("headers: %q, %q", ct, cd)
	}
	files := unzip(t, r.body)
	m := manifestOf(t, files)
	if m.Workspace["slug"] != "vizinho" || m.Members != 2 || len(m.Collections) != 1 || len(m.Drawings) != 3 {
		t.Fatalf("manifest: %+v", m)
	}
	by := map[string]exportDrawing{}
	for _, d := range m.Drawings {
		by[d.ID] = d
		if files[d.File] == nil {
			t.Errorf("the manifest names %q, which is not there", d.File)
		}
		if _, err := scene.Decode(files[d.File]); err != nil || !d.Importable {
			t.Errorf("%s: importable %v, %v", d.File, d.Importable, err)
		}
	}
	d := by[sc.ID]
	if d.File != "desenhos/Fluxo.draw" || d.Collection != "Coleção" || d.Elements != 2 || d.CommentCount != 1 || d.Problem != "" || d.DeletedAt != nil {
		t.Errorf("the drawing in the manifest: %+v", d)
	}
	read, _ := scene.Decode(files[d.File])
	if got, _ := base64.StdEncoding.DecodeString(strings.TrimPrefix(read.Files["img1"].DataURL, "data:image/png;base64,")); !bytes.Equal(got, png) {
		t.Error("the image inside the drawing is not the one stored")
	}
	if fmt.Sprint(read.Slides) != "[s]" || !strings.Contains(string(read.AppState), "#123456") {
		t.Errorf("slides %v, appState %s", read.Slides, read.AppState)
	}
	if !bytes.Equal(files["imagens/Fluxo/orfa.svg"], svg) || len(d.Images) != 2 {
		t.Errorf("the image nothing uses is not beside the drawing: %+v", d.Images)
	}
	if string(files["documentos/Fluxo.md"]) != doc.Markdown || d.Document != "documentos/Fluxo.md" {
		t.Errorf("document %q:\n%s", d.Document, files["documentos/Fluxo.md"])
	}
	var comments []exportComment
	if err := json.Unmarshal(files[d.Comments], &comments); err != nil || len(comments) != 1 || comments[0].Body != "um comentário" || comments[0].Author != "bob" {
		t.Errorf("comments: %+v, %v", comments, err)
	}
	if trash := by[gone.ID]; trash.DeletedAt == nil || trash.File != "lixeira/fluxo (2).draw" {
		t.Errorf("the drawing in the trash: %+v", trash)
	}
	// The document of the seed is one byte nobody can read: it goes as it is stored.
	var stored struct{ Updates [][]byte }
	if s := by[seedID(2, 3)]; s.Document != "documentos/Desenho.yjs.json" || json.Unmarshal(files[s.Document], &stored) != nil || len(stored.Updates) != 1 || !bytes.Equal(stored.Updates[0], []byte{0}) {
		t.Errorf("the document of the seed: %q, %s", s.Document, files[s.Document])
	}
	var members []exportMember
	if err := json.Unmarshal(files["membros.json"], &members); err != nil || len(members) != 2 {
		t.Errorf("members: %+v, %v", members, err)
	}
	for name, b := range files {
		for _, theirs := range []string{alice, "p1@exemplo.test", seedID(1, 3), seedID(1, 6)} {
			if bytes.Contains(b, []byte(theirs)) {
				t.Errorf("%s has %q, of the other workspace", name, theirs)
			}
		}
	}
	// A suspended workspace is read, and so taken out.
	e.sql(`UPDATE workspaces SET status = 'suspended' WHERE slug = 'vizinho'`)
	e.srv.forgetUsers()
	unzip(t, e.want(e.do("GET", exportPath, bob, nil), 200).body)
}

// Nothing that opens a door is in the file: no token of a link, an embed or an agent, no
// invitation, no key, and no hash of any of them.
func TestExportHasNoSecret(t *testing.T) {
	e, _, b := twoTenants(t)
	freeExports(e)
	freeInvites(e)
	conn := testConn(t)
	base := "/api/w/vizinho/scenes/" + seedID(2, 3)
	e.want(e.do("POST", base+"/shares", bob, map[string]string{"mode": "edit", "password": "uma senha longa"}), 201)
	var link store.ShareLink
	e.want(e.do("POST", base+"/shares", bob, map[string]string{"mode": "view"}), 201).json(t, &link)
	var embed store.Embed
	e.want(e.do("POST", base+"/embeds", bob, nil), 201).json(t, &embed)
	var tok tokenResp
	e.want(e.do("POST", "/api/w/vizinho/tokens", bob, map[string]any{"name": "agente", "scopes": []string{"read"}}), 201).json(t, &tok)
	invite := e.invite("/api/w/vizinho/invites", bob, "carol@exemplo.test", "viewer").token()
	e.sql(`INSERT INTO ai_provider_keys (user_id, provider, ciphertext, hint) SELECT id, 'openai', 'cifra-da-chave', 'h1nt' FROM users WHERE email = $1`, bob)
	e.sql(`INSERT INTO ai_grant_accounts (id, account_key) VALUES ($1, 'hmac-da-conta')`, store.NewID())

	secrets := map[string]string{"the secret of an API token": tok.Secret, "an invitation": invite, "a new link": link.Token, "a new embed": embed.Token}
	add := func(what, q string, args ...any) {
		t.Helper()
		rows, err := conn.Query(context.Background(), q, args...)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		n := 0
		for rows.Next() {
			var v []byte
			if err := rows.Scan(&v); err != nil {
				t.Fatal(err)
			}
			if len(v) >= 4 { // the seed has a hash of one character, which is in any text
				secrets[fmt.Sprintf("%s %d", what, n)] = string(v)
				n++
			}
		}
		if n == 0 {
			t.Fatalf("no %s to look for: the test would prove nothing", what)
		}
	}
	add("link token", `SELECT token::bytea FROM share_links WHERE workspace_id = $1`, b)
	add("password hash", `SELECT password_hash::bytea FROM share_links WHERE workspace_id = $1 AND password_hash <> ''`, b)
	add("revoked token", `SELECT token::bytea FROM revoked_links WHERE workspace_id = $1`, b)
	add("link hash", `SELECT token_hash FROM share_links WHERE workspace_id = $1`, b)
	add("embed hash", `SELECT token_hash FROM embed_tokens WHERE workspace_id = $1`, b)
	add("sealed link", `SELECT token_sealed FROM share_links WHERE workspace_id = $1 AND token_sealed IS NOT NULL`, b)
	add("embed token", `SELECT token::bytea FROM embed_tokens WHERE workspace_id = $1`, b)
	add("API token hash", `SELECT hash FROM api_tokens WHERE workspace_id = $1`, b)
	add("invitation hash", `SELECT token_hash FROM invites WHERE workspace_id = $1`, b)
	add("sealed key", `SELECT ciphertext FROM ai_provider_keys`)
	add("account key", `SELECT account_key FROM ai_grant_accounts`)

	files := unzip(t, e.want(e.do("GET", exportPath, bob, nil), 200).body)
	files["(account)"] = e.want(e.do("GET", "/api/account/export", bob, nil), 200).body
	for what, secret := range secrets {
		for _, form := range []string{secret, hex.EncodeToString([]byte(secret)), base64.StdEncoding.EncodeToString([]byte(secret)), base64.RawURLEncoding.EncodeToString([]byte(secret))} {
			for name, content := range files {
				if bytes.Contains(content, []byte(form)) || strings.Contains(name, form) {
					t.Errorf("%s has %s", name, what)
				}
			}
		}
	}
	for name, content := range files {
		for _, word := range []string{"token", "hash", "ciphertext", "password", "hint"} {
			if name != "LEIA-ME.txt" && bytes.Contains(bytes.ToLower(content), []byte(`"`+word)) {
				t.Errorf("%s has a field %q", name, word)
			}
		}
	}
}

func TestWhoMayExport(t *testing.T) {
	e, _, b := twoTenants(t)
	freeExports(e)
	const admin = "p1@exemplo.test"
	e.sql(`INSERT INTO memberships (workspace_id, user_id, role) SELECT $1, id, 'admin' FROM users WHERE email = $2`, b, admin)
	e.srv.forgetUsers()
	for _, q := range []string{"", "?check=1"} {
		for who, want := range map[string]int{"": 401, alice: 404, admin: 403, "p2@exemplo.test": 403} {
			if r := e.do("GET", exportPath+q, who, nil); r.status != want || bytes.HasPrefix(r.body, []byte("PK")) {
				t.Errorf("export%s as %q = %d, want %d", q, who, r.status, want)
			}
		}
	}
	// Another site cannot start one with the owner's session.
	for _, p := range []string{exportPath, "/api/account/export"} {
		for _, site := range []string{"cross-site", "same-site", "lixo"} {
			if r := e.do("GET", p, bob, nil, "Sec-Fetch-Site", site); r.status != 403 {
				t.Errorf("%s from %s = %d, want 403", p, site, r.status)
			}
		}
		e.want(e.do("GET", p, bob, nil, "Sec-Fetch-Site", "same-origin"), 200)
		if r := e.do("HEAD", p, bob, nil); r.status != 204 {
			t.Errorf("HEAD %s = %d, want 204", p, r.status)
		}
	}
	e.want(e.do("GET", "/api/account/export", "", nil), 401)
	e.want(e.do("DELETE", "/api/w/vizinho/workspace", bob, map[string]string{"confirm": "vizinho"}), 202)
	e.want(e.do("GET", exportPath, bob, nil), 404)
}

// Titles are anything a person typed; the names in the zip are safe and never repeat
// (unzip checks each one).
func TestExportNamesAreSafe(t *testing.T) {
	e, _, _ := twoTenants(t)
	freeExports(e)
	titles := []string{"../../etc/passwd", "..", ".", "...", "/", `C:\Windows\x`, "a", "A", "a (2)", "a", "á", "a\u0301", "CON", "con.txt", "nul", "fim.", "linha\nnova\x00",
		"\u202egnp.exe", strings.Repeat("ã", 200), strings.Repeat("ã", 199) + "b", strings.Repeat("🎉", 200), "<img src=x onerror=1>", "aux. ", "ﬁm", "fim", "nome.draw", "  ", "\u200b"}
	for _, title := range titles {
		e.sql(`INSERT INTO scenes (id, title, workspace_id) SELECT $1, $2, id FROM workspaces WHERE slug = 'vizinho'`, store.NewID(), strings.ReplaceAll(title, "\x00", ""))
	}
	m := manifestOf(t, unzip(t, e.want(e.do("GET", exportPath, bob, nil), 200).body))
	if len(m.Drawings) != len(titles)+1 {
		t.Fatalf("%d drawings in the manifest, want %d", len(m.Drawings), len(titles)+1)
	}
	seen := map[string]bool{}
	for _, d := range m.Drawings {
		if seen[fold(d.File)] || strings.Count(d.File, "/") != 1 {
			t.Errorf("%q → %q", d.Title, d.File)
		}
		seen[fold(d.File)] = true
	}
	for in, want := range map[string]string{"../../etc/passwd": "-..-etc-passwd", "..": "sem nome", "CON": "_CON", "con.txt": "_con.txt", "conta": "conta", "a\tb": "a b", "fim. ": "fim"} {
		if got := fileName(in); got != want {
			t.Errorf("fileName(%q) = %q, want %q", in, got, want)
		}
	}
	// Many equal names do not take time that grows with their square.
	start := time.Now()
	u := newUniqueNames()
	for range 100_000 {
		u.of("igual")
	}
	if took := time.Since(start); took > 5*time.Second {
		t.Errorf("100,000 equal names took %v", took)
	}
}

// One at a time for a workspace, a few for the server, and so many an hour. The check says
// the same and takes nothing.
func TestExportLimits(t *testing.T) {
	e, _, b := twoTenants(t)
	msg := func(r resp) string { var m struct{ Error string }; r.json(t, &m); return m.Error }
	for range 5 {
		e.want(e.do("GET", exportPath+"?check=1", bob, nil), 204)
	}
	for range exportsBurst {
		e.want(e.do("GET", exportPath, bob, nil), 200)
	}
	for _, q := range []string{"", "?check=1"} {
		if r := e.do("GET", exportPath+q, bob, nil); r.status != 429 || r.header.Get("Retry-After") == "" || msg(r) != "too many exports in a short time" {
			t.Errorf("the export%s after %d = %d %s", q, exportsBurst, r.status, r.body)
		}
	}
	e.want(e.do("GET", "/api/w/oute/workspace/export", alice, nil), 200) // another workspace has its own allowance
	freeExports(e)
	key := "workspace:" + b
	if !e.srv.exporting.start(key) {
		t.Fatal("an export is left running after its answer")
	}
	for _, q := range []string{"", "?check=1"} {
		if r := e.do("GET", exportPath+q, bob, nil); r.status != 409 || msg(r) != "an export is already running" {
			t.Errorf("a second export%s = %d %s", q, r.status, r.body)
		}
	}
	e.srv.exporting.end(key)
	for range exportSlots {
		e.srv.exportSlot <- struct{}{}
	}
	for _, q := range []string{"", "?check=1"} {
		if r := e.do("GET", exportPath+q, bob, nil); r.status != 503 || msg(r) != "busy with other exports" {
			t.Errorf("an export%s with every slot taken = %d %s", q, r.status, r.body)
		}
	}
	for range exportSlots {
		<-e.srv.exportSlot
	}
	e.want(e.do("GET", exportPath, bob, nil), 200)
	if e.srv.exporting.has(key) || len(e.srv.exportSlot) != 0 {
		t.Error("an export that ended still holds its place")
	}
}

// bigFiles gives the neighbour's drawing n images of size bytes that do not compress.
func bigFiles(e *env, n, size int) {
	e.t.Helper()
	e.sql(`UPDATE workspaces SET plan = 'internal' WHERE slug = 'vizinho'`)
	seed := make([]byte, size)
	x := uint32(1)
	for i := range seed {
		x = x*1664525 + 1013904223
		seed[i] = byte(x >> 24)
	}
	for i := range n {
		e.sql(`INSERT INTO scene_files (scene_id, file_id, mime_type, data, workspace_id) SELECT id, $2, 'image/png', $3, workspace_id FROM scenes WHERE id = $1`, seedID(2, 3), fmt.Sprintf("g%d", i), seed)
	}
}

// slowServer is the app behind a server with short deadlines, as the real one has long ones.
func slowServer(t *testing.T, e *env, read, stall, total time.Duration) string {
	t.Helper()
	l := defaultLimits()
	l.exportStall, l.exportTime = stall, total
	e.srv.setLimits(l)
	srv := httptest.NewUnstartedServer(e.srv.Handler())
	srv.Config = NewHTTPServer("", e.srv.Handler())
	srv.Config.ReadTimeout = read
	srv.Start()
	t.Cleanup(srv.Close)
	return srv.URL
}

func openExport(t *testing.T, url, who string) *http.Response {
	t.Helper()
	req, _ := http.NewRequest("GET", url+exportPath, nil)
	req.Header.Set("X-Forwarded-Email", who)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { res.Body.Close() })
	if res.StatusCode != 200 {
		t.Fatalf("status %d", res.StatusCode)
	}
	return res
}

// The ReadTimeout of the server cancels a request that is still being answered when it
// passes. An export that takes longer than it arrives whole all the same.
func TestExportOutlivesTheReadTimeout(t *testing.T) {
	e, _, _ := twoTenants(t)
	freeExports(e)
	bigFiles(e, 6, 5<<20)
	url := slowServer(t, e, 300*time.Millisecond, 10*time.Second, time.Minute)
	res := openExport(t, url, bob)
	var body bytes.Buffer
	start := time.Now()
	for {
		n, err := io.CopyN(&body, res.Body, 2<<20)
		if err != nil && !errors.Is(err, io.EOF) {
			t.Fatalf("cut after %v and %d bytes: %v", time.Since(start), body.Len(), err)
		}
		if n < 2<<20 {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	if time.Since(start) < 600*time.Millisecond {
		t.Fatalf("read in %v: the test would prove nothing", time.Since(start))
	}
	unzip(t, body.Bytes())
}

// A reader that stops taking the answer, or takes for ever, loses it, and gives the place back.
func TestExportDropsAStuckReader(t *testing.T) {
	e, _, b := twoTenants(t)
	freeExports(e)
	bigFiles(e, 6, 5<<20)
	free := func(within time.Duration) bool {
		for end := time.Now().Add(within); time.Now().Before(end); time.Sleep(20 * time.Millisecond) {
			if !e.srv.exporting.has("workspace:"+b) && len(e.srv.exportSlot) == 0 {
				return true
			}
		}
		return false
	}
	for name, l := range map[string][2]time.Duration{"stopped": {400 * time.Millisecond, time.Minute}, "over the total": {time.Minute, 400 * time.Millisecond}} {
		res := openExport(t, slowServer(t, e, time.Minute, l[0], l[1]), bob)
		if !e.srv.exporting.has("workspace:" + b) {
			t.Fatalf("%s: the export ended before the reader stopped; the test would prove nothing", name)
		}
		if !free(10 * time.Second) {
			t.Fatalf("%s: the export is still running", name)
		}
		// What did arrive does not pass for a whole file.
		if _, err := io.ReadAll(res.Body); err == nil {
			t.Errorf("%s: the cut answer ended as if it were whole", name)
		}
	}
	// Who gives up gives the place back too.
	res := openExport(t, slowServer(t, e, time.Minute, time.Minute, time.Minute), bob)
	res.Body.Close()
	if !free(10 * time.Second) {
		t.Fatal("the export goes on after the reader left")
	}
	// Data went out in each of the three: a cut export leaves its line too.
	// The line is written right after the place is given back, so it may take a moment more.
	conn, n := testConn(t), 0
	for end := time.Now().Add(10 * time.Second); n != 3 && time.Now().Before(end); time.Sleep(20 * time.Millisecond) {
		n = countRows(t, conn, "audit_events", "WHERE action = 'workspace.exported'")
	}
	if n != 3 {
		t.Errorf("%d lines of export in the audit, want 3", n)
	}
}

// Who loses the workspace in the middle of an export gets no more of it.
func TestExportStopsWhenTheOwnerIsNoLongerOne(t *testing.T) {
	e, _, b := twoTenants(t)
	freeExports(e)
	bigFiles(e, 6, 5<<20)
	e.sql(`INSERT INTO scenes (id, title, workspace_id, created_at) VALUES ($1, 'depois', $2, now() + interval '1 hour')`, store.NewID(), b)
	res := openExport(t, slowServer(t, e, time.Minute, 20*time.Second, time.Minute), bob)
	e.sql(`UPDATE memberships SET role = 'admin' WHERE workspace_id = $1 AND user_id = (SELECT id FROM users WHERE email = $2)`, b, bob)
	e.srv.forgetUsers()
	if _, err := io.ReadAll(res.Body); err == nil {
		t.Error("the export went on to the end")
	}
}

// A person takes along what is theirs, from every workspace, and nothing of the others.
func TestExportAccount(t *testing.T) {
	e, a, b := twoTenants(t)
	freeExports(e)
	conn := testConn(t)
	e.want(e.do("PUT", "/api/profile", bob, map[string]any{"alias": "Beto", "bio": "sobre mim"}), 200)
	e.want(e.do("PUT", "/api/w/vizinho/library", bob, []any{map[string]any{"id": "minha forma"}}), 204)
	for i := range commentsPerPage + 5 {
		e.sql(`INSERT INTO comments (id, scene_id, workspace_id, author_id, author_name, body) SELECT $1, $2, $3, id, 'Beto', $4 FROM users WHERE email = $5`,
			store.NewID(), seedID(2, 3), b, fmt.Sprintf("dele %d", i), bob)
	}
	// One he wrote where he no longer is, and one of somebody else.
	e.sql(`UPDATE scenes SET title = 'segredo da casa' WHERE id = $1`, seedID(1, 3))
	e.sql(`INSERT INTO comments (id, scene_id, workspace_id, author_id, author_name, body) SELECT $1, $2, $3, id, 'Beto', 'de quando estava lá' FROM users WHERE email = $4`, store.NewID(), seedID(1, 3), a, bob)

	r := e.want(e.do("GET", "/api/account/export", bob, nil), 200)
	if !strings.HasPrefix(r.header.Get("Content-Disposition"), "attachment") {
		t.Error("the answer is not a download")
	}
	var got struct {
		Format     string
		Profile    store.Profile
		Workspaces []store.JoinedWorkspace
		Library    []map[string]any
		Comments   []store.PersonalComment
	}
	r.json(t, &got)
	if got.Format != "oute-draw-account" || got.Profile.Alias != "Beto" || got.Profile.Bio != "sobre mim" || len(got.Library) != 1 {
		t.Errorf("profile: %+v, library %v", got.Profile, got.Library)
	}
	if len(got.Workspaces) != 1 || got.Workspaces[0].Slug != "vizinho" || got.Workspaces[0].Role != "owner" {
		t.Errorf("workspaces: %+v", got.Workspaces)
	}
	if want := countRows(t, conn, "comments", "WHERE author_name = 'Beto'"); len(got.Comments) != want || want != commentsPerPage+6 {
		t.Errorf("%d comments, want %d", len(got.Comments), want)
	}
	for _, c := range got.Comments {
		if away := c.Body == "de quando estava lá"; away != (c.Workspace == nil) || away != (c.Drawing == nil) {
			t.Errorf("comment %+v", c)
		}
	}
	for _, theirs := range []string{"segredo da casa", alice, "p2@exemplo.test", `"oi"`, seedID(1, 3)} {
		if bytes.Contains(r.body, []byte(theirs)) {
			t.Errorf("the export of a person has %q", theirs)
		}
	}
	// Somebody in no workspace, with nothing written, gets a whole file too.
	e.sql(`DELETE FROM memberships WHERE user_id = (SELECT id FROM users WHERE email = $1)`, bob)
	e.sql(`DELETE FROM comments WHERE author_name = 'Beto'`)
	e.srv.forgetUsers()
	r = e.want(e.do("GET", "/api/account/export", bob, nil), 200)
	r.json(t, &got)
	if len(got.Workspaces) != 0 || len(got.Comments) != 0 {
		t.Errorf("after leaving: %+v", got)
	}
}

// Each kind of thing goes after its own period, only past it, and only when the period is
// on. A version with a name never goes.
func TestPurgeByRetention(t *testing.T) {
	e, a, b := twoTenants(t)
	conn := testConn(t)
	ctx := context.Background()
	st := e.srv.store
	const day = 24 * time.Hour
	for _, ws := range []string{a, b} {
		n := 1
		if ws == b {
			n = 2
		}
		for _, age := range []string{"29 days", "31 days"} {
			e.sql(`INSERT INTO scenes (id, title, workspace_id, deleted_at, created_at) VALUES ($1, 'lixo de ' || $3, $2, now() - $3::interval, now() - interval '400 days')`, store.NewID(), ws, age)
		}
		for _, age := range []string{"89 days", "91 days"} {
			for _, auto := range []bool{true, false} {
				e.sql(`INSERT INTO scene_versions (id, scene_id, workspace_id, auto, label, elements, app_state, created_at) VALUES ($1, $2, $3, $4, 'v ' || $5, '[]', '{}', now() - $5::interval)`,
					store.NewID(), seedID(n, 3), ws, auto, age)
			}
		}
		for _, age := range []string{"179 days", "181 days"} {
			// As the app writes them since #291: the hash alone, and nothing in the token column.
			hash := sha256.Sum256([]byte(store.NewToken()))
			e.sql(`INSERT INTO revoked_links (token_hash, scene_id, workspace_id, revoked_at) VALUES ($1, $2, $3, now() - $4::interval)`, hash[:], seedID(n, 3), ws, age)
		}
	}
	count := func() [3]int {
		return [3]int{countRows(t, conn, "scenes", ""), countRows(t, conn, "scene_versions", ""), countRows(t, conn, "revoked_links", "")}
	}
	before := count()
	if p, err := st.Purge(ctx, store.Retention{}); err != nil || p != (store.Purged{}) || count() != before {
		t.Fatalf("with every period off: %+v, %v, %v → %v", p, err, before, count())
	}
	if p, err := st.Purge(ctx, store.Retention{Trash: 30 * day}); err != nil || p != (store.Purged{Drawings: 2}) {
		t.Fatalf("the trash: %+v, %v", p, err)
	}
	if p, err := st.Purge(ctx, store.Retention{AutoVersions: 90 * day, RevokedLinks: 180 * day}); err != nil || p != (store.Purged{Versions: 2, Links: 2}) {
		t.Fatalf("the others: %+v, %v", p, err)
	}
	if got, want := count(), [3]int{before[0] - 2, before[1] - 2, before[2] - 2}; got != want {
		t.Errorf("rows left %v, want %v", got, want)
	}
	if n := countRows(t, conn, "scene_versions", "WHERE label = 'v 91 days' AND NOT auto"); n != 2 {
		t.Errorf("%d old versions with a name left, want 2", n)
	}
	if n := countRows(t, conn, "scenes", "WHERE title = 'lixo de 29 days'"); n != 2 {
		t.Errorf("%d drawings inside the period left, want 2", n)
	}
	if n := countRows(t, conn, "scenes", "WHERE deleted_at IS NULL"); n != 2 {
		t.Errorf("%d drawings out of the trash, want 2", n)
	}
	// More than one batch, and the count of the plan follows.
	e.sql(`UPDATE workspaces SET plan = 'internal' WHERE id = $1`, b)
	e.sql(`INSERT INTO scenes (id, title, workspace_id, deleted_at) SELECT gen_random_uuid(), 'muitos', $1, now() - interval '31 days' FROM generate_series(1, 450)`, b)
	if p, err := st.Purge(ctx, store.Retention{Trash: 30 * day}); err != nil || p.Drawings != 450 {
		t.Errorf("many: %+v, %v", p, err)
	}
	if got, want := e.usage("vizinho", bob), realUsage(t, conn, b); !sameUse(got, want) {
		t.Errorf("the database counts %+v and the workspace holds %+v", got, want)
	}
	// The screens are told the period.
	e.srv.cfg.Retention.TrashDays = 30
	var me struct{ Retention map[string]int }
	e.want(e.do("GET", "/api/me", bob, nil), 200).json(t, &me)
	if me.Retention["trashDays"] != 30 || me.Retention["autoVersionDays"] != 0 {
		t.Errorf("/api/me says %v", me.Retention)
	}
}

// A drawing taken out of the trash while the job runs stays.
func TestPurgeAndRestoreAtTheSameTime(t *testing.T) {
	e, _, b := twoTenants(t)
	conn := testConn(t)
	ctx := context.Background()
	id := store.NewID()
	e.sql(`INSERT INTO scenes (id, title, workspace_id, deleted_at) VALUES ($1, 'volta', $2, now() - interval '40 days')`, id, b)
	tx, err := conn.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(ctx, `UPDATE scenes SET deleted_at = NULL WHERE id = $1`, id); err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() { _, err := e.srv.store.Purge(ctx, store.Retention{Trash: 24 * time.Hour}); done <- err }()
	time.Sleep(200 * time.Millisecond)
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if n := countRows(t, conn, "scenes", "WHERE id = $1 AND deleted_at IS NULL", id); n != 1 {
		t.Error("the restored drawing was purged")
	}
}
