package server

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/jackc/pgx/v5"

	"github.com/renatobardi/oute-draw/internal/store"
)

const linksMigration = "0023_link_token_hash.sql"

func (e *env) embed(id string) (l store.Embed) {
	e.t.Helper()
	e.want(e.do("POST", "/api/scenes/"+id+"/embeds", admin, nil), 201).json(e.t, &l)
	return l
}

// listed is the token the share screen gets for a link, by the kind of list.
func (e *env) listed(id, kind, linkID string) string {
	e.t.Helper()
	var list []store.Embed
	e.want(e.do("GET", "/api/scenes/"+id+"/"+kind, admin, nil), 200).json(e.t, &list)
	for _, l := range list {
		if l.ID == linkID {
			return l.Token
		}
	}
	e.t.Fatalf("%s: %s is not on the list", kind, linkID)
	return ""
}

// holders walks every table of the schema and names those with a row that has the secret:
// as text, or as the bytes of the text or of what it encodes, in any column of any type.
func holders(t *testing.T, conn *pgx.Conn, secret string) (found []string) {
	t.Helper()
	ctx := context.Background()
	rows, err := conn.Query(ctx, `SELECT tablename FROM pg_tables WHERE schemaname = $1`, testSchema())
	if err != nil {
		t.Fatal(err)
	}
	tables, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil || len(tables) < 20 {
		t.Fatalf("%d tables, %v", len(tables), err)
	}
	needles := []string{secret, hex.EncodeToString([]byte(secret)), base64.StdEncoding.EncodeToString([]byte(secret))}
	if raw, err := base64.RawURLEncoding.DecodeString(secret); err == nil {
		needles = append(needles, hex.EncodeToString(raw), base64.StdEncoding.EncodeToString(raw))
	}
	for _, table := range tables {
		for _, n := range needles {
			if countRows(t, conn, table, `AS r WHERE strpos(r::text, $1) > 0`, n) > 0 {
				found = append(found, table)
				break
			}
		}
	}
	return found
}

func TestNoColumnHoldsALinkToken(t *testing.T) {
	e := setup(t)
	conn := testConn(t)
	id := e.newScene("Fluxo")
	view, locked, gone := e.share(id, map[string]any{"mode": "view"}), e.share(id, map[string]any{"mode": "edit", "password": "senha-longa"}), e.share(id, map[string]any{"mode": "view"})
	pic := e.embed(id)
	// Used, listed and revoked: none of it leaves the token behind.
	e.want(e.do("GET", pub(view.Token), "", nil), 200)
	e.want(e.do("GET", pub(pic.Token)+"/embed.svg", "", nil), 200)
	e.want(e.do("DELETE", "/api/scenes/"+id+"/shares/"+gone.ID, admin, nil), 204)
	for name, token := range map[string]string{"view": view.Token, "locked": locked.Token, "revoked": gone.Token, "embed": pic.Token} {
		if raw, err := base64.RawURLEncoding.DecodeString(token); err != nil || len(raw) != 24 {
			t.Errorf("%s: a token of %d bytes (%v); a plain hash asks for 24 random ones", name, len(raw), err)
		}
		if found := holders(t, conn, token); len(found) != 0 {
			t.Errorf("%s: the token is in %v", name, found)
		}
	}
	// The screen still shows them.
	for _, c := range [][3]string{{"shares", view.ID, view.Token}, {"shares", locked.ID, locked.Token}, {"embeds", pic.ID, pic.Token}} {
		if got := e.listed(id, c[0], c[1]); got != c[2] {
			t.Errorf("%s: the list shows %q, want the token of the creation", c[0], got)
		}
	}
	if r := e.want(e.do("GET", pub(gone.Token)+"/info", "", nil), 404); !strings.Contains(string(r.body), `"revoked"`) {
		t.Errorf("a revoked link says %s", r.body)
	}
	// What is in the database opens nothing when sent as a token.
	var hash string
	if err := conn.QueryRow(context.Background(), `SELECT encode(token_hash, 'hex') FROM share_links WHERE id = $1`, view.ID).Scan(&hash); err != nil {
		t.Fatal(err)
	}
	raw, _ := hex.DecodeString(hash)
	for _, try := range []string{hash, base64.RawURLEncoding.EncodeToString(raw), view.ID, "%20", "%00", "%ff"} {
		e.want(e.do("GET", pub(try)+"/info", "", nil), 404)
		e.want(e.do("GET", pub(try)+"/embed.svg", "", nil), 404)
	}
	// The walk does find a token in the clear, as the binary of before wrote it.
	e.sql(`INSERT INTO share_links (id, scene_id, token, mode, workspace_id) SELECT gen_random_uuid(), id, 'token-em-claro', 'view', workspace_id FROM scenes WHERE id = $1`, id)
	if found := holders(t, conn, "token-em-claro"); len(found) != 1 || found[0] != "share_links" {
		t.Errorf("the walk found the clear token in %v, want share_links", found)
	}
}

// Links from before the migration open after it, after the clear and after the restore,
// and so does what the binary of before writes on the new schema.
func TestLinksFromBeforeGoOnOpening(t *testing.T) {
	e := setup(t)
	conn := testConn(t)
	ctx := context.Background()
	run := schemaUpTo(t, conn, linksMigration)
	var first string
	if err := conn.QueryRow(ctx, `SELECT id FROM workspaces`).Scan(&first); err != nil {
		t.Fatal(err)
	}
	before := wsConn(t, first)
	seedEveryScopedTable(t, before, 1, "admin")
	run(linksMigration)
	files, _ := filepath.Glob("../store/migrations/*.sql")
	for _, f := range files {
		if name := filepath.Base(f); name > linksMigration {
			run(name)
		}
	}
	seedEveryScopedTable(t, before, 2, "editor") // the statements of the binary of before
	st := e.srv.store
	open := func(when string) {
		t.Helper()
		for _, n := range []string{"1", "2"} {
			if _, err := st.ShareByToken(ctx, "vivo-"+n); err != nil {
				t.Errorf("%s: link %s: %v", when, n, err)
			}
			if _, err := st.PictureByEmbed(ctx, "embed-"+n); err != nil {
				t.Errorf("%s: embed %s: %v", when, n, err)
			}
			if _, err := st.ShareByToken(ctx, "morto-"+n); err != store.ErrLinkRevoked {
				t.Errorf("%s: revoked link %s: %v", when, n, err)
			}
		}
		e.want(e.do("GET", pub("vivo-1")+"/info", "", nil), 200)
		e.want(e.do("GET", pub("embed-1")+"/embed.svg", "", nil), 200)
	}
	step := func(action string, want store.LinksReport) {
		t.Helper()
		if got, err := st.LinkTokens(ctx, action); err != nil || got != want {
			t.Errorf("%s = %+v, %v; want %+v", action, got, err, want)
		}
		open(action)
	}
	open("migrated")
	step(store.LinksStatus, store.LinksReport{Clear: 4, ClearRevoked: 2})
	step(store.LinksClear, store.LinksReport{Sealed: 4})
	for _, token := range []string{"vivo-1", "embed-1", "morto-1", "vivo-2", "embed-2", "morto-2"} {
		if found := holders(t, conn, token); len(found) != 0 {
			t.Errorf("after clear, %s is in %v", token, found)
		}
	}
	step(store.LinksClear, store.LinksReport{Sealed: 4}) // again: nothing to do
	step(store.LinksRestore, store.LinksReport{Clear: 4})
	// The binary of before finds them again by the column it reads.
	if n := countRows(t, conn, "share_links", "WHERE token IN ('vivo-1', 'vivo-2')"); n != 2 {
		t.Errorf("%d links back in the clear, want 2", n)
	}
	step(store.LinksClear, store.LinksReport{Sealed: 4})

	// The binary of before revokes a link that only has the hash, twice in a row.
	for _, share := range []string{seedID(1, 5), seedID(2, 5)} {
		if _, err := before.Exec(ctx, `WITH gone AS (DELETE FROM share_links WHERE id = $1 RETURNING token, scene_id)
			INSERT INTO revoked_links (token, scene_id) SELECT token, scene_id FROM gone`, share); err != nil {
			t.Errorf("the binary of before does not revoke: %v", err)
		}
	}
	e.want(e.do("GET", pub("vivo-1")+"/info", "", nil), 404)
	if _, err := st.LinkTokens(ctx, "drop"); err == nil {
		t.Error("an unknown action was accepted")
	}
}

// A sealed token that was changed, moved to another row or sealed with another secret is
// not shown, and the link goes on opening.
func TestASealedTokenThatDoesNotOpen(t *testing.T) {
	e := setup(t)
	conn := testConn(t)
	ctx := context.Background()
	id := e.newScene("Fluxo")
	a, b, pic := e.share(id, map[string]any{"mode": "view"}), e.share(id, map[string]any{"mode": "edit"}), e.embed(id)
	var good []byte
	if err := conn.QueryRow(ctx, `SELECT token_sealed FROM share_links WHERE id = $1`, a.ID).Scan(&good); err != nil {
		t.Fatal(err)
	}
	flipped := bytes.Clone(good)
	flipped[len(flipped)-1] ^= 1
	for name, sealed := range map[string][]byte{"flipped": flipped, "short": good[:5], "empty": {}, "missing": nil, "cut": good[:len(good)-1]} {
		e.sql(`UPDATE share_links SET token_sealed = $2 WHERE id = $1`, a.ID, sealed)
		if got := e.listed(id, "shares", a.ID); got != "" {
			t.Errorf("%s: shown as %q", name, got)
		}
		e.want(e.do("GET", pub(a.Token), "", nil), 200)
	}
	// From another row, of the same table and of the other one.
	e.sql(`UPDATE share_links SET token_sealed = (SELECT token_sealed FROM share_links WHERE id = $2) WHERE id = $1`, a.ID, b.ID)
	e.sql(`UPDATE embed_tokens SET token_sealed = $2 WHERE id = $1`, pic.ID, good)
	if s, p := e.listed(id, "shares", a.ID), e.listed(id, "embeds", pic.ID); s != "" || p != "" {
		t.Errorf("a token of another row is shown: %q, %q", s, p)
	}
	if got, err := e.srv.store.LinkTokens(ctx, store.LinksRestore); err != nil || got != (store.LinksReport{Clear: 1, Sealed: 2, Unreadable: 2}) {
		t.Errorf("restore = %+v, %v", got, err)
	}
	e.want(e.do("GET", pub(a.Token), "", nil), 200)
	e.want(e.do("GET", pub(pic.Token)+"/embed.svg", "", nil), 200)

	// Another DRAW_SECRET: everything opens, nothing sealed is shown, new links are.
	if _, err := e.srv.store.LinkTokens(ctx, store.LinksClear); err != nil {
		t.Fatal(err)
	}
	e.srv.store = e.srv.store.WithSecret([]byte("another-secret-another-secret-another"))
	if got := e.listed(id, "shares", b.ID); got != "" {
		t.Errorf("shown with another secret: %q", got)
	}
	e.want(e.do("GET", pub(b.Token), "", nil), 200)
	c := e.share(id, map[string]any{"mode": "view"})
	if got := e.listed(id, "shares", c.ID); got != c.Token {
		t.Errorf("a link made with the new secret is shown as %q", got)
	}
	// Without a secret nothing is written, rather than written in the clear.
	e.srv.store = e.srv.store.WithSecret(nil)
	e.want(e.do("POST", "/api/scenes/"+id+"/shares", admin, map[string]any{"mode": "view"}), 500)
	e.want(e.do("POST", "/api/scenes/"+id+"/embeds", admin, nil), 500)

	// A clear token beside a hash that is not its own is not erased.
	e.srv.store = e.srv.store.WithSecret(e.srv.cfg.Secret)
	e.sql(`UPDATE share_links SET token = 'outro' WHERE id = $1`, b.ID)
	if _, err := e.srv.store.LinkTokens(ctx, store.LinksClear); err == nil {
		t.Error("a token that does not match its hash was erased")
	}
}

// Clearing and restoring while links are made, opened, listed and revoked, by several runs
// at once: no link stops opening, none loses its address, no revoked one comes back.
func TestClearingLinksUnderLoad(t *testing.T) {
	e := setup(t)
	conn := testConn(t)
	ctx := context.Background()
	id := e.newScene("Fluxo")
	for i := range 40 {
		e.sql(`INSERT INTO share_links (id, scene_id, token, mode, workspace_id) SELECT gen_random_uuid(), id, $2, 'view', workspace_id FROM scenes WHERE id = $1`, id, fmt.Sprintf("antigo-%d", i))
	}
	st := e.srv.store
	var wg sync.WaitGroup
	fails := make(chan string, 1000)
	for g := range 4 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := range 6 {
				action := store.LinksClear
				if (g+i)%3 == 0 {
					action = store.LinksRestore
				}
				if rep, err := st.LinkTokens(ctx, action); err != nil || rep.Unreadable != 0 {
					fails <- fmt.Sprintf("%s: %+v, %v", action, rep, err)
				}
			}
		}()
	}
	for g := range 4 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := g; i < 40; i += 4 {
				token := fmt.Sprintf("antigo-%d", i)
				l, err := st.ShareByToken(ctx, token)
				if err != nil {
					fails <- token + ": " + err.Error()
					continue
				}
				if i%2 == 0 {
					if _, err := st.DeleteShare(store.WithWorkspace(ctx, l.WorkspaceID), id, l.ID); err != nil {
						fails <- "revoke " + token + ": " + err.Error()
					}
				}
			}
		}()
	}
	wg.Wait()
	close(fails)
	for f := range fails {
		t.Error(f)
	}
	if rep, err := st.LinkTokens(ctx, store.LinksClear); err != nil || rep != (store.LinksReport{Sealed: 20}) {
		t.Fatalf("clear = %+v, %v", rep, err)
	}
	var list []store.Embed
	e.want(e.do("GET", "/api/scenes/"+id+"/shares", admin, nil), 200).json(t, &list)
	shown := map[string]bool{}
	for _, l := range list {
		shown[l.Token] = true
	}
	for i := range 40 {
		token := fmt.Sprintf("antigo-%d", i)
		_, err := st.ShareByToken(ctx, token)
		if i%2 == 0 && (err != store.ErrLinkRevoked || shown[token]) {
			t.Errorf("%s was revoked: %v, on the list: %v", token, err, shown[token])
		}
		if i%2 == 1 && (err != nil || !shown[token]) {
			t.Errorf("%s: %v, on the list: %v", token, err, shown[token])
		}
		if found := holders(t, conn, token); i < 4 && len(found) != 0 {
			t.Errorf("%s is in %v", token, found)
		}
	}
}

func b64(s string) string { return base64.RawURLEncoding.EncodeToString([]byte(s)) }

func TestLinkProofExpires(t *testing.T) {
	e := setup(t)
	id := e.newScene("Fluxo")
	l := e.share(id, map[string]any{"mode": "view", "password": "senha-longa"})
	other := e.share(id, map[string]any{"mode": "view", "password": "senha-longa"})
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	unlock := func(l store.ShareLink) string {
		var out struct {
			Access string `json:"access"`
		}
		e.want(e.do("POST", pub(l.Token)+"/unlock", "", map[string]string{"password": "senha-longa"}), 200).json(t, &out)
		return out.Access
	}
	link, err := e.srv.store.ShareByToken(ctx, l.Token)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	good := unlock(l)
	if until, ok := e.srv.proofUntil(link, good, now); !ok || until.Before(now.Add(proofTTL-time.Minute)) || until.After(now.Add(proofTTL+time.Minute)) {
		t.Fatalf("a fresh proof is good until %v (%v)", until, ok)
	}
	if _, ok := e.srv.proofUntil(link, good, now.Add(proofTTL+time.Minute)); ok {
		t.Error("the proof outlives its time")
	}
	_, mac, _ := strings.Cut(good, ".")
	later := fmt.Sprint(now.Add(1000 * time.Hour).Unix())
	bad := map[string]string{
		"expired": e.srv.shareProof(link, now.Add(-time.Second)), "of another link": unlock(other),
		"extended": later + "." + mac, "no moment": "." + mac, "no mac": later + ".", "plus": "+" + good, "zero": "0" + good,
		"spaces": strings.Replace(good, ".", " .", 1), "huge": strings.Repeat("9", 400) + "." + mac, "negative": "-1." + mac, "empty": "", "text": "x.y",
	}
	try := func(proof string, want int) (string, bool) {
		t.Helper()
		if r := e.do("GET", pub(l.Token), "", nil, "X-Share-Access", proof); r.status != want {
			return fmt.Sprintf("header: %d", r.status), false
		}
		c, res, err := e.dial(ctx, pub(l.Token)+"/ws", "Sec-WebSocket-Protocol", "oute-draw, name."+b64("Ana")+", access."+proof)
		if err == nil {
			defer c.CloseNow() //nolint:errcheck
		}
		if (err == nil) != (want == 200) || (err != nil && (res == nil || res.StatusCode != want)) {
			return fmt.Sprintf("live: %v", err), false
		}
		return "", true
	}
	if got, ok := try(good, 200); !ok {
		t.Errorf("the good proof: %s", got)
	}
	for name, proof := range bad {
		if got, ok := try(proof, 401); !ok {
			t.Errorf("%s: %s, want refused", name, got)
		}
	}
	// Nobody was let in the room to be refused later.
	for deadline := time.Now().Add(5 * time.Second); e.srv.hub.Count(id) != 0; time.Sleep(10 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatalf("%d still in the room", e.srv.hub.Count(id))
		}
	}

	// The proof of before, with no expiry: good in the grace, on an old page's address
	// too, and refused after it.
	old := e.srv.oldShareProof(link)
	oldWS := pub(l.Token) + "/ws?name=Ana&access=" + old
	e.want(e.do("GET", pub(l.Token), "", nil, "X-Share-Access", old), 200)
	c, _, err := e.dial(ctx, oldWS)
	if err != nil {
		t.Fatalf("an old page in the grace: %v", err)
	}
	c.CloseNow() //nolint:errcheck
	if d := time.Until(e.srv.oldProofs); d > oldProofGrace || d < oldProofGrace-10*time.Minute {
		t.Errorf("the grace ends in %v", d)
	}
	e.srv.oldProofs = time.Now().Add(-time.Second)
	e.want(e.do("GET", pub(l.Token), "", nil, "X-Share-Access", old), 401)
	if _, res, err := e.dial(ctx, oldWS); err == nil || res == nil || res.StatusCode != 401 {
		t.Errorf("an old proof after the grace: %v", err)
	}

	// A live connection ends with its proof.
	short, _, err := e.dial(ctx, pub(l.Token)+"/ws", "Sec-WebSocket-Protocol", "oute-draw, access."+e.srv.shareProof(link, time.Now().Add(2*time.Second)))
	if err != nil {
		t.Fatal(err)
	}
	for err == nil {
		_, _, err = short.Read(ctx)
	}
	if ctx.Err() != nil {
		t.Error("the connection outlived its proof")
	}
}

// The name and the proof go in the subprotocols, are not sent back, and a hostile offer
// neither breaks the handshake nor gets a name past the rules.
func TestGuestSaysWhoInTheSubprotocol(t *testing.T) {
	e := setup(t)
	id := e.newScene("Fluxo")
	l := e.share(id, map[string]any{"mode": "view"})
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	member := e.live(ctx, "/api/scenes/"+id+"/ws", "X-Forwarded-Email", admin)
	for _, c := range []struct{ offer, want string }{
		{"oute-draw, name." + b64("João 🙂"), "João 🙂"},
		{"oute-draw,name." + b64("50%25 +a"), "50%25 +a"}, // not decoded twice
		{"oute-draw, name." + b64(strings.Repeat("n", 2000)), strings.Repeat("n", 200)},
		{"oute-draw, name.%%%", "Convidado"},
		{"oute-draw, name." + b64("\xff\xfe"), "Convidado"},
		{"oute-draw, name.", "Convidado"},
		{"oute-draw, access.lixo, name." + b64(`<b>"x"</b>`), `<b>"x"</b>`},
		{"oute-draw, name." + b64("admin"), guestMarked("admin")},
	} {
		conn, res, err := e.dial(ctx, pub(l.Token)+"/ws", "Sec-WebSocket-Protocol", c.offer)
		if err != nil {
			t.Fatalf("%.60s: %v", c.offer, err)
		}
		if got := res.Header.Values("Sec-WebSocket-Protocol"); len(got) != 1 || got[0] != liveProtocol {
			t.Errorf("%.60s: the answer names %q", c.offer, got)
		}
		join := member.next(ctx)
		peer, _ := join["peer"].(map[string]any)
		if join["t"] != "join" || peer["name"] != c.want {
			t.Errorf("%.60s: join = %.200v, want the name %.60q", c.offer, join, c.want)
		}
		_ = conn.Close(websocket.StatusNormalClosure, "")
		if left := member.next(ctx); left["t"] != "leave" {
			t.Errorf("%.60s: after closing: %v", c.offer, left)
		}
	}
}

// A 500 on a route of a link writes a line in the log, without the token.
func TestLinkTokenStaysOutOfTheLog(t *testing.T) {
	e := setup(t)
	conn := testConn(t)
	id := e.newScene("Fluxo")
	l, pic := e.share(id, map[string]any{"mode": "edit", "password": "senha-longa"}), e.embed(id)
	link, err := e.srv.store.ShareByToken(context.Background(), l.Token)
	if err != nil {
		t.Fatal(err)
	}
	proof := e.srv.shareProof(link, time.Now().Add(time.Hour))
	var out bytes.Buffer
	e.srv.log = slog.New(slog.NewJSONHandler(&syncWriter{w: &out}, nil))
	want500 := func(method, path string, headers ...string) {
		t.Helper()
		before := out.Len()
		e.want(e.do(method, path, "", nil, headers...), 500)
		if out.Len() == before {
			t.Errorf("%s: a 500 left no line in the log", path[len(path)-8:])
		}
	}
	without := func(table string) func() {
		if _, err := conn.Exec(context.Background(), `ALTER TABLE `+table+` RENAME TO fora`); err != nil {
			t.Fatal(err)
		}
		return func() {
			if _, err := conn.Exec(context.Background(), `ALTER TABLE fora RENAME TO `+table); err != nil {
				t.Fatal(err)
			}
		}
	}
	back := without("comments")
	want500("GET", pub(l.Token)+"/comments", "X-Share-Access", proof)
	back()
	back = without("share_links")
	for _, c := range [][2]string{{"GET", "/info"}, {"POST", "/unlock"}, {"GET", ""}, {"GET", "/ws"}} {
		want500(c[0], pub(l.Token)+c[1], "X-Share-Access", proof)
	}
	back()
	back = without("embed_tokens")
	want500("GET", pub(pic.Token)+"/embed.svg")
	back()
	for name, secret := range map[string]string{"link": l.Token, "embed": pic.Token, "proof": proof} {
		if strings.Contains(out.String(), secret) {
			t.Errorf("the log has the %s token: %s", name, strings.ReplaceAll(out.String(), secret, "[…]"))
		}
	}
	if !strings.Contains(out.String(), "/api/public/s/{token}/comments") {
		t.Errorf("the log does not say the route: %s", out.String())
	}

	for _, c := range []struct{ pattern, path, want string }{
		{"GET /api/public/s/{token}/files/{fileId}", "/api/public/s/x/abc/files/1", "/api/public/s/{token}/files/{fileId}"},
		{"/", "/s/abc", "/s/…"},
		{"", "/api/public/s/abc/info", "/api/public/…"},
		{"GET /api/scenes/{id}", "/api/scenes/1", "/api/scenes/1"},
	} {
		r, _ := http.NewRequest("GET", "http://x"+c.path, nil)
		r.Pattern = c.pattern
		if got := logPath(r); got != c.want {
			t.Errorf("logPath(%s, %s) = %s, want %s", c.pattern, c.path, got, c.want)
		}
	}
	// The path of a request reaches a log only through logPath.
	files, _ := filepath.Glob("*.go")
	raw := regexp.MustCompile(`(?i)\blog\.\w+\(.*(r\.URL|RequestURI|PathValue)`)
	for _, f := range files {
		if strings.HasSuffix(f, "_test.go") {
			continue
		}
		src, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		if m := raw.Find(src); m != nil {
			t.Errorf("%s logs the address of a request as it came: %s", f, m)
		}
	}
}
