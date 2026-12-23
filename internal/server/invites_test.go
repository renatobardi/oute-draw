package server

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"log/slog"
	"mime"
	"mime/quotedprintable"
	"net/http"
	"net/mail"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode"

	"github.com/coder/websocket"

	"github.com/renatobardi/oute-draw/internal/mailer"
	"github.com/renatobardi/oute-draw/internal/store"
)

type invited struct {
	Invite  store.Invite `json:"invite"`
	Link    string       `json:"link"`
	Emailed bool         `json:"emailed"`
}

func (i invited) token() string { _, t, _ := strings.Cut(i.Link, "#"); return t }

func (e *env) invite(path, who, email, role string) invited {
	e.t.Helper()
	var out invited
	e.want(e.do("POST", path, who, map[string]string{"email": email, "role": role}), 201).json(e.t, &out)
	if len(out.token()) < 20 {
		e.t.Fatalf("the invitation came without a token: %q", out.Link)
	}
	return out
}

func (e *env) accept(who, token string) resp {
	e.t.Helper()
	return e.do("POST", "/api/invites/accept", who, map[string]string{"token": token})
}

// A fresh pace for tests that are not about the pace.
func freeInvites(e *env) {
	e.srv.inviteLimit = newLimiter(6000, 1000)
	e.srv.acceptLimit = newLimiter(6000, 1000)
}

// An admin invites an address; the account of that address, and no other, comes in with
// the role it was invited to, once.
func TestAnInvitationIsForOneAddressAndWorksOnce(t *testing.T) {
	e, _, b := twoTenants(t)
	freeInvites(e)
	const carol, mallory = "carol@exemplo.test", "mallory@exemplo.test"
	for _, who := range []string{carol, mallory} {
		e.want(e.do("GET", "/api/me", who, nil), 200)
		e.sql(`DELETE FROM memberships WHERE user_id = (SELECT id FROM users WHERE email = $1)`, who)
	}
	e.srv.forgetUsers()
	inv := e.invite("/api/w/vizinho/invites", bob, "Carol@Exemplo.test", "editor")
	if inv.Invite.Email != carol || inv.Invite.Role != "editor" || inv.Emailed {
		t.Fatalf("invitation: %+v", inv)
	}
	if !strings.Contains(inv.Link, "/convite#") {
		t.Errorf("the token is not after a # in the link: %s", inv.Link)
	}
	// The token is nowhere in the database, and in no later answer.
	conn := testConn(t)
	var stored int
	if err := conn.QueryRow(context.Background(), `SELECT count(*) FROM invites i WHERE i::text LIKE '%' || $1 || '%'`, inv.token()).Scan(&stored); err != nil || stored != 0 {
		t.Errorf("the token is stored as it is (%d rows, %v)", stored, err)
	}
	if r := e.want(e.do("GET", "/api/w/vizinho/invites", bob, nil), 200); bytes.Contains(r.body, []byte(inv.token())) || !bytes.Contains(r.body, []byte(carol)) {
		t.Errorf("the list of invitations: %s", r.body)
	}
	// Not for another account, however the token got to it; and trying does not spend it.
	for _, who := range []string{mallory, alice, bob} {
		if r := e.accept(who, inv.token()); r.status != http.StatusNotFound {
			t.Errorf("%s using carol's invitation = %d, want 404", who, r.status)
		}
	}
	if r := e.accept("", inv.token()); r.status != http.StatusUnauthorized {
		t.Errorf("using an invitation without signing in = %d, want 401", r.status)
	}
	e.want(e.do("GET", "/api/w/vizinho/scenes", carol, nil), 404)

	var joined store.MemberWorkspace
	e.want(e.accept(carol, inv.token()), 200).json(t, &joined)
	if joined.ID != b || joined.Slug != "vizinho" || joined.Role != "editor" {
		t.Fatalf("carol joined %+v", joined)
	}
	e.want(e.do("GET", "/api/w/vizinho/scenes", carol, nil), 200)
	e.want(e.do("POST", "/api/w/vizinho/scenes", carol, map[string]any{"title": "da Carol"}), 201)
	// Into that workspace and no other.
	e.want(e.do("GET", "/api/w/oute/scenes", carol, nil), 404)
	e.want(e.do("GET", "/api/scenes", carol, nil), 404)
	// Once.
	if r := e.accept(carol, inv.token()); r.status != http.StatusNotFound {
		t.Errorf("the same invitation again = %d, want 404", r.status)
	}
	if n := countRows(t, conn, "invites", ""); n != 0 {
		t.Errorf("%d invitations left after it was accepted", n)
	}
	// Somebody who is in is not invited again.
	if r := e.do("POST", "/api/w/vizinho/invites", bob, map[string]string{"email": carol, "role": "admin"}); r.status != http.StatusConflict {
		t.Errorf("inviting a member = %d, want 409", r.status)
	}
}

func TestInvitationsThatNoLongerWork(t *testing.T) {
	e, _, _ := twoTenants(t)
	freeInvites(e)
	const carol = "carol@exemplo.test"
	e.want(e.do("GET", "/api/me", carol, nil), 200)
	e.sql(`DELETE FROM memberships WHERE user_id = (SELECT id FROM users WHERE email = $1)`, carol)
	e.srv.forgetUsers()

	// Cancelled.
	inv := e.invite("/api/w/vizinho/invites", bob, carol, "viewer")
	e.want(e.do("DELETE", "/api/w/vizinho/invites/"+inv.Invite.ID, bob, nil), 204)
	e.want(e.accept(carol, inv.token()), 404)
	e.want(e.do("DELETE", "/api/w/vizinho/invites/"+inv.Invite.ID, bob, nil), 404)
	// Replaced: inviting again makes a new token and ends the old one.
	old := e.invite("/api/w/vizinho/invites", bob, carol, "viewer")
	fresh := e.invite("/api/w/vizinho/invites", bob, carol, "editor")
	if old.token() == fresh.token() || old.Invite.ID != fresh.Invite.ID {
		t.Errorf("inviting again: same token = %v, same invitation = %v", old.token() == fresh.token(), old.Invite.ID == fresh.Invite.ID)
	}
	e.want(e.accept(carol, old.token()), 404)
	// Expired.
	e.sql(`UPDATE invites SET expires_at = now() - interval '1 second'`)
	e.want(e.accept(carol, fresh.token()), 404)
	if r := e.want(e.do("GET", "/api/w/vizinho/invites", bob, nil), 200); strings.TrimSpace(string(r.body)) != "[]" {
		t.Errorf("an expired invitation is still listed: %s", r.body)
	}
	if n, err := e.srv.store.PruneInvites(context.Background()); err != nil || n != 1 {
		t.Errorf("pruning expired invitations: %d, %v", n, err)
	}
	// Into a workspace that was suspended meanwhile.
	inv = e.invite("/api/w/vizinho/invites", bob, carol, "viewer")
	e.sql(`UPDATE workspaces SET status = 'suspended' WHERE slug = 'vizinho'`)
	e.srv.forgetUsers()
	e.want(e.accept(carol, inv.token()), 404)
	e.sql(`UPDATE workspaces SET status = 'active' WHERE slug = 'vizinho'`)
	e.srv.forgetUsers()
	// Hostile tokens.
	for _, tok := range []string{"", "x", strings.Repeat("a", 127), strings.Repeat("a", 5000), inv.token() + "x", strings.ToUpper(inv.token()), "' OR 1=1 --", inv.token()[:20]} {
		// A body too big to be a token is refused before it is read to the end.
		if r := e.accept(carol, tok); r.status != http.StatusNotFound && r.status != http.StatusRequestEntityTooLarge {
			t.Errorf("token %.20q = %d, want 404", tok, r.status)
		}
	}
	// After all the wrong tries the right one still works, and of ten at once, one.
	var wg sync.WaitGroup
	won := 0
	var mu sync.Mutex
	for i := 0; i < 10; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if r := e.accept(carol, inv.token()); r.status == 200 {
				mu.Lock()
				won++
				mu.Unlock()
			} else if r.status != 404 {
				t.Errorf("accepting at once: %d", r.status)
			}
		}()
	}
	wg.Wait()
	if n := countRows(t, testConn(t), "memberships", "WHERE user_id = (SELECT id FROM users WHERE email = $1)", carol); won != 1 || n != 1 {
		t.Errorf("ten accepts at once: %d succeeded, %d memberships; want 1 and 1", won, n)
	}
}

func TestWhoInvitesAndHostileInvitations(t *testing.T) {
	e, a, b := twoTenants(t)
	freeInvites(e)
	// Only who administers the workspace, and only theirs.
	e.sql(`INSERT INTO memberships (workspace_id, user_id, role) SELECT $1, id, 'editor' FROM users WHERE email = 'p1@exemplo.test' ON CONFLICT DO NOTHING`, a)
	for _, c := range []struct {
		who, path string
		want      int
	}{
		{"p1@exemplo.test", "/api/w/oute/invites", 403}, {"p1@exemplo.test", "/api/invites", 403},
		{alice, "/api/w/vizinho/invites", 404}, {bob, "/api/w/oute/invites", 404}, {bob, "/api/invites", 404}, {"", "/api/w/oute/invites", 401},
	} {
		if r := e.do("POST", c.path, c.who, map[string]string{"email": "x@exemplo.test", "role": "viewer"}); r.status != c.want {
			t.Errorf("POST %s as %q = %d, want %d", c.path, c.who, r.status, c.want)
		}
		if r := e.do("GET", c.path, c.who, nil); r.status != c.want {
			t.Errorf("GET %s as %q = %d, want %d", c.path, c.who, r.status, c.want)
		}
	}
	emails := map[string]string{
		"vazio": "", "sem arroba": "carol", "sem domínio": "carol@", "sem ponto": "carol@localhost", "dois": "a@exemplo.test, b@exemplo.test",
		"com nome": "Carol <carol@exemplo.test>", "espaço": "ca rol@exemplo.test", "quebra de linha": "carol@exemplo.test\nBcc: x@exemplo.test",
		"cr": "carol@exemplo.test\rBcc: x@exemplo.test", "nulo": "carol\x00@exemplo.test", "aspas": `"carol"@exemplo.test`,
		"comentário": "carol(x)@exemplo.test", "longo": strings.Repeat("a", 250) + "@exemplo.test", "enorme": strings.Repeat("a", 1<<14) + "@exemplo.test",
		"ponto e vírgula": "a@exemplo.test;b@exemplo.test", "html": "<script>@exemplo.test",
	}
	for what, email := range emails {
		r := e.do("POST", "/api/w/vizinho/invites", bob, map[string]string{"email": email, "role": "viewer"})
		if r.status != http.StatusBadRequest && !(what == "enorme" && r.status == http.StatusRequestEntityTooLarge) {
			t.Errorf("e-mail %s (%.30q) = %d, want 400", what, email, r.status)
		}
	}
	for _, role := range []string{"owner", "", "root", "Admin", "editor ", "viewer\n"} {
		if r := e.do("POST", "/api/w/vizinho/invites", bob, map[string]string{"email": "carol@exemplo.test", "role": role}); r.status != http.StatusBadRequest {
			t.Errorf("role %q = %d, want 400", role, r.status)
		}
	}
	conn := testConn(t)
	if n := countRows(t, conn, "invites", ""); n != 0 {
		t.Fatalf("%d invitations after only refused requests", n)
	}
	// One workspace's invitations are nothing to the other, in the routes and in the table.
	theirs := e.invite("/api/w/vizinho/invites", bob, "carol@exemplo.test", "viewer")
	if r := e.want(e.do("GET", "/api/w/oute/invites", alice, nil), 200); strings.TrimSpace(string(r.body)) != "[]" {
		t.Errorf("alice lists the neighbour's invitations: %s", r.body)
	}
	e.want(e.do("DELETE", "/api/w/oute/invites/"+theirs.Invite.ID, alice, nil), 404)
	inA := wsConn(t, a)
	if n := countRows(t, inA, "invites", ""); n != 0 {
		t.Error("from inside the first workspace, the neighbour's invitation is read")
	}
	for _, sql := range []string{"UPDATE invites SET role = 'admin'", "DELETE FROM invites"} {
		if tag, err := inA.Exec(context.Background(), sql); err != nil || tag.RowsAffected() != 0 {
			t.Errorf("%s from inside the first workspace: %d rows, %v", sql, tag.RowsAffected(), err)
		}
	}
	if _, err := inA.Exec(context.Background(), `INSERT INTO invites (id, workspace_id, email, role, token_hash, expires_at) VALUES (gen_random_uuid(), $1, 'x@exemplo.test', 'admin', '\x00', now() + interval '1 day')`, b); err == nil {
		t.Error("an invitation was written into the neighbour's workspace from the first")
	}
	if n := countRows(t, wsConn(t, ""), "invites", ""); n != 0 {
		t.Error("an invitation is read without a workspace")
	}
	if n := countRows(t, conn, "invites", "WHERE workspace_id = $1 AND role = 'viewer'", b); n != 1 {
		t.Error("the neighbour's invitation is not as it was")
	}
	// The same address may be invited to both.
	e.invite("/api/w/oute/invites", alice, "carol@exemplo.test", "admin")

	// The pace, per workspace.
	now := time.Now()
	e.srv.inviteLimit = newLimiter(invitesPerMinute, 2)
	e.srv.inviteLimit.now = func() time.Time { return now }
	e.invite("/api/w/vizinho/invites", bob, "d1@exemplo.test", "viewer")
	e.invite("/api/w/vizinho/invites", bob, "d2@exemplo.test", "viewer")
	if r := e.do("POST", "/api/w/vizinho/invites", bob, map[string]string{"email": "d3@exemplo.test", "role": "viewer"}); r.status != http.StatusTooManyRequests {
		t.Errorf("past the pace = %d, want 429", r.status)
	}
	e.invite("/api/w/oute/invites", alice, "d3@exemplo.test", "viewer") // another workspace is not held back
}

// With e-mail on, the invitation is sent to the address invited, and to nobody else.
func TestTheInvitationEmail(t *testing.T) {
	e, _, _ := twoTenants(t)
	freeInvites(e)
	e.srv.cfg.SMTP = mailer.Config{Host: "smtp.exemplo.test", From: "draw@exemplo.test"}
	e.srv.cfg.PublicURL = "https://draw.exemplo.test"
	var sent []mailer.Message
	e.srv.send = func(_ context.Context, m mailer.Message) error { sent = append(sent, m); return nil }
	inv := e.invite("/api/w/vizinho/invites", bob, "carol@exemplo.test", "editor")
	if !inv.Emailed || len(sent) != 1 {
		t.Fatalf("emailed = %v, %d messages", inv.Emailed, len(sent))
	}
	m := sent[0]
	if m.To != "carol@exemplo.test" || !strings.Contains(m.Body, "https://draw.exemplo.test/convite#"+inv.token()) || !strings.Contains(m.Subject, "Vizinho") {
		t.Errorf("message: to %q, subject %q, body %q", m.To, m.Subject, m.Body)
	}
	// The address of the link is the configured one, whatever the request says its host is.
	sent = nil
	var hostile invited
	e.want(e.do("POST", "/api/w/vizinho/invites", bob, map[string]string{"email": "dan@exemplo.test", "role": "viewer"},
		"X-Forwarded-Host", "mal.exemplo.test", "Host", "mal.exemplo.test"), 201).json(t, &hostile)
	if len(sent) != 1 || strings.Contains(sent[0].Body, "mal.exemplo.test") || !strings.HasPrefix(hostile.Link, "https://draw.exemplo.test/") {
		t.Errorf("the link followed the request's host: %q", hostile.Link)
	}
	// A send that fails still leaves an invitation that can be copied.
	e.srv.send = func(context.Context, mailer.Message) error { return fmt.Errorf("smtp fora do ar") }
	failed := e.invite("/api/w/vizinho/invites", bob, "eva@exemplo.test", "viewer")
	if failed.Emailed {
		t.Error("a failed send was reported as sent")
	}
}

// Taken out of a workspace, a person is nobody there from that moment: requests, live
// connection, API tokens and mentions.
func TestAMemberRemovedIsOutAtOnce(t *testing.T) {
	e, _, b := twoTenants(t)
	freeInvites(e)
	const carol = "carol@exemplo.test"
	e.want(e.do("GET", "/api/me", carol, nil), 200)
	e.sql(`DELETE FROM memberships WHERE user_id = (SELECT id FROM users WHERE email = $1)`, carol)
	e.srv.forgetUsers()
	e.want(e.accept(carol, e.invite("/api/w/vizinho/invites", bob, carol, "editor").token()), 200)
	var me struct{ User store.User }
	e.want(e.do("GET", "/api/me", carol, nil), 200).json(t, &me)
	var tok tokenResp
	e.want(e.do("POST", "/api/w/vizinho/tokens", carol, map[string]any{"name": "agente", "scopes": []string{"read"}}), 201).json(t, &tok)
	e.want(e.agent("GET", "/api/v1/scenes", tok.Secret, nil), 200)
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	h := http.Header{}
	h.Set("X-Forwarded-Email", carol)
	live, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(e.url, "http")+"/api/w/vizinho/scenes/"+seedID(2, 3)+"/ws", &websocket.DialOptions{HTTPHeader: h})
	if err != nil {
		t.Fatal(err)
	}
	defer live.CloseNow()

	// Who may remove whom.
	for _, c := range []struct {
		who, id string
		want    int
	}{
		{carol, me.User.ID, 403},  // an editor removes nobody
		{alice, me.User.ID, 404},  // an owner elsewhere is nobody here
		{bob, seedID(1, 1), 404},  // a person of another workspace is not a member to remove
		{bob, "not-an-id", 404},   //
		{bob, store.NewID(), 404}, //
	} {
		if r := e.do("DELETE", "/api/w/vizinho/users/"+c.id, c.who, nil); r.status != c.want {
			t.Errorf("DELETE users/%s as %s = %d, want %d", c.id, c.who, r.status, c.want)
		}
	}
	e.want(e.do("GET", "/api/w/vizinho/scenes", carol, nil), 200)

	e.want(e.do("DELETE", "/api/w/vizinho/users/"+me.User.ID, bob, nil), 204)
	if r := e.do("GET", "/api/w/vizinho/scenes", carol, nil); r.status != http.StatusNotFound {
		t.Errorf("her next request = %d, want 404", r.status)
	}
	if !closes(live, 3*time.Second) {
		t.Error("her live connection is still open")
	}
	if r := e.agent("GET", "/api/v1/scenes", tok.Secret, nil); r.status != http.StatusUnauthorized {
		t.Errorf("her API token = %d, want 401", r.status)
	}
	// Mentioning her now reaches nobody: no notice, no e-mail waiting.
	var c store.Comment
	e.want(e.do("POST", "/api/w/vizinho/scenes/"+seedID(2, 3)+"/comments", bob, map[string]any{"body": "oi @" + me.User.Name, "mentions": []string{me.User.ID}}), 201).json(t, &c)
	if n := countRows(t, testConn(t), "comment_mentions", "WHERE comment_id = $1", c.ID); n != 0 {
		t.Errorf("a person who left was mentioned (%d rows)", n)
	}
	// Signing in again does not bring her back, and removing her twice is a 404.
	e.srv.forgetUsers()
	e.want(e.do("GET", "/api/me", carol, nil), 200)
	e.want(e.do("GET", "/api/w/vizinho/scenes", carol, nil), 404)
	e.want(e.do("DELETE", "/api/w/vizinho/users/"+me.User.ID, bob, nil), 404)
	// A token she makes after coming back by a new invitation is a new token; the old stays dead.
	e.want(e.accept(carol, e.invite("/api/w/vizinho/invites", bob, carol, "viewer").token()), 200)
	if r := e.agent("GET", "/api/v1/scenes", tok.Secret, nil); r.status != http.StatusUnauthorized {
		t.Errorf("the token of before she left works again: %d", r.status)
	}
	_ = b
}

// A workspace keeps an owner: the last one neither leaves nor is removed; with another
// owner in place, leaving is one request.
func TestLeavingAndTheLastOwner(t *testing.T) {
	e, _, b := twoTenants(t)
	freeInvites(e)
	const carol = "carol@exemplo.test"
	e.want(e.do("GET", "/api/me", carol, nil), 200)
	e.sql(`DELETE FROM memberships WHERE user_id = (SELECT id FROM users WHERE email = $1)`, carol)
	e.srv.forgetUsers()
	e.want(e.accept(carol, e.invite("/api/w/vizinho/invites", bob, carol, "admin").token()), 200)
	var bobMe, carolMe struct{ User store.User }
	e.want(e.do("GET", "/api/me", bob, nil), 200).json(t, &bobMe)
	e.want(e.do("GET", "/api/me", carol, nil), 200).json(t, &carolMe)

	if r := e.do("POST", "/api/w/vizinho/leave", bob, nil); r.status != http.StatusConflict {
		t.Errorf("the only owner leaving = %d, want 409", r.status)
	}
	if r := e.do("DELETE", "/api/w/vizinho/users/"+bobMe.User.ID, carol, nil); r.status != http.StatusForbidden {
		t.Errorf("an admin removing the owner = %d, want 403", r.status)
	}
	if r := e.do("DELETE", "/api/w/vizinho/users/"+bobMe.User.ID, bob, nil); r.status != http.StatusBadRequest {
		t.Errorf("removing oneself by the members' route = %d, want 400", r.status)
	}
	e.want(e.do("GET", "/api/w/vizinho/scenes", bob, nil), 200)
	// Hand it over, then leave.
	e.want(e.do("PATCH", "/api/w/vizinho/users/"+carolMe.User.ID, bob, map[string]string{"role": "owner"}), 204)
	e.want(e.do("POST", "/api/w/vizinho/leave", bob, nil), 204)
	e.want(e.do("GET", "/api/w/vizinho/scenes", bob, nil), 404)
	conn := testConn(t)
	if n := countRows(t, conn, "memberships", "WHERE workspace_id = $1 AND role = 'owner'", b); n != 1 {
		t.Errorf("%d owners after the handover, want 1", n)
	}
	// Two owners leaving at the same moment: one stays.
	e.sql(`INSERT INTO memberships (workspace_id, user_id, role) VALUES ($1, $2, 'owner')`, b, bobMe.User.ID)
	e.srv.forgetUsers()
	var wg sync.WaitGroup
	for _, who := range []string{bob, carol} {
		wg.Add(1)
		go func(who string) {
			defer wg.Done()
			e.do("POST", "/api/w/vizinho/leave", who, nil)
		}(who)
	}
	wg.Wait()
	if n := countRows(t, conn, "memberships", "WHERE workspace_id = $1 AND role = 'owner'", b); n != 1 {
		t.Errorf("two owners left at once and %d stayed, want 1", n)
	}
}

// Before accepting, the person invited sees the workspace, who invited and the role. Any
// token that would not be accepted says the same nothing.
func TestTheInvitationPreview(t *testing.T) {
	e, _, _ := twoTenants(t)
	freeInvites(e)
	const carol, mallory = "carol@exemplo.test", "mallory@exemplo.test"
	preview := func(who, token string) resp {
		return e.do("POST", "/api/invites/preview", who, map[string]string{"token": token})
	}
	inv := e.invite("/api/w/vizinho/invites", bob, carol, "editor")
	var p map[string]string
	e.want(preview(carol, inv.token()), 200).json(t, &p)
	if len(p) != 3 || p["workspace"] != "Vizinho" || p["role"] != "editor" || p["invitedBy"] != "bob" {
		t.Errorf("preview: %v", p)
	}
	if r := preview("", inv.token()); r.status != 401 {
		t.Errorf("without signing in = %d", r.status)
	}
	// Seeing it is not accepting it, and does not spend it.
	if n := countRows(t, testConn(t), "memberships", "WHERE user_id = (SELECT id FROM users WHERE email = $1) AND workspace_id = (SELECT id FROM workspaces WHERE slug = 'vizinho')", carol); n != 0 {
		t.Error("the preview made carol a member")
	}

	never := preview(mallory, strings.Repeat("a", len(inv.token())))
	same := func(what string, r resp) {
		t.Helper()
		if r.status != http.StatusNotFound || !bytes.Equal(r.body, never.body) {
			t.Errorf("%s = %d %s, want 404 %s", what, r.status, r.body, never.body)
		}
	}
	same("a token that never was", never)
	same("another address", preview(mallory, inv.token()))
	same("who invited", preview(bob, inv.token()))
	for _, tok := range []string{"", "x", strings.ToUpper(inv.token()), inv.token() + "x", inv.token()[:20], "' OR 1=1 --aaaaaaaa", "\x00" + inv.token(), inv.token() + "\r\n"} {
		same(fmt.Sprintf("token %.24q", tok), preview(carol, tok))
	}
	for _, body := range []string{"", "null", "[]", `{"token":1}`, `{"token":["` + inv.token() + `"]}`, `{"token":"` + strings.Repeat("a", 5000) + `"}`} {
		if r := e.do("POST", "/api/invites/preview", carol, []byte(body), "Content-Type", "application/json"); r.status < 400 || r.status >= 500 {
			t.Errorf("body %.30q = %d", body, r.status)
		}
	}
	e.sql(`UPDATE workspaces SET status = 'suspended' WHERE slug = 'vizinho'`)
	same("a suspended workspace", preview(carol, inv.token()))
	e.sql(`UPDATE workspaces SET status = 'active' WHERE slug = 'vizinho'`)
	e.sql(`UPDATE invites SET expires_at = now() - interval '1 second'`)
	same("expired", preview(carol, inv.token()))
	e.sql(`UPDATE invites SET expires_at = now() + interval '1 day'`)
	e.want(e.accept(carol, inv.token()), 200)
	same("used", preview(carol, inv.token()))
	cancelled := e.invite("/api/w/vizinho/invites", bob, mallory, "viewer")
	e.want(e.do("DELETE", "/api/w/vizinho/invites/"+cancelled.Invite.ID, bob, nil), 204)
	same("cancelled", preview(mallory, cancelled.token()))

	// Looking and accepting come out of the same allowance, per account.
	e.srv.acceptLimit = newLimiter(6, 2)
	same("within the pace", preview(mallory, "nao-e-um-token-de-verdade"))
	same("within the pace", e.accept(mallory, "nao-e-um-token-de-verdade"))
	if r := preview(mallory, "nao-e-um-token-de-verdade"); r.status != http.StatusTooManyRequests {
		t.Errorf("past the pace = %d, want 429", r.status)
	}
	if r := e.accept(mallory, "nao-e-um-token-de-verdade"); r.status != http.StatusTooManyRequests {
		t.Errorf("accepting past the pace = %d, want 429", r.status)
	}
	same("another account is not held back", preview(bob, "nao-e-um-token-de-verdade"))
}

// The message as it leaves, read raw on the other side: whatever the names of the person
// and of the workspace hold, the headers are the ones the mailer writes, each once.
func TestNamesDoNotAddHeadersToTheInvitationEmail(t *testing.T) {
	e, _, _ := twoTenants(t)
	freeInvites(e)
	smtp := e.withMail()
	allowed := map[string]bool{"from": true, "to": true, "subject": true, "date": true, "mime-version": true, "content-type": true, "content-transfer-encoding": true, "auto-submitted": true}
	names := []string{
		"Ana\r\nBcc: alvo@exemplo.test", "Ana\nBcc: alvo@exemplo.test", "Ana\rBcc: alvo@exemplo.test", "Ana\r\n\r\ncorpo falso", "Ana\r\n.\r\nMAIL FROM:<x@exemplo.test>",
		`"Banco" <banco@exemplo.test>`, `Ana" <banco@exemplo.test>, "`, "=?utf-8?q?=0D=0ABcc:_alvo@exemplo.test?=", "?= =?utf-8?q?=0D=0ABcc=3A?=",
		"Ana\u2028Bcc: alvo@exemplo.test", "Ana\u0085Bcc: alvo@exemplo.test", "\u202egro.elpmaxe\u202c", "\u2066Ana\u2069", "Zoë 🧑‍💻 ação", strings.Repeat("😀", 80), "%0d%0aBcc: alvo@exemplo.test",
	}
	for i, name := range names {
		// Straight into the tables: the message must hold even if a name got past the door.
		e.sql(`UPDATE users SET alias = $1 WHERE email = $2`, name, bob)
		e.sql(`UPDATE workspaces SET name = $1 WHERE slug = 'vizinho'`, name)
		e.srv.forgetUsers()
		e.sql(`DELETE FROM invites`) // the plan has room for a few people
		to := fmt.Sprintf("carol%d@exemplo.test", i)
		inv := e.invite("/api/w/vizinho/invites", bob, to, "viewer")
		msgs := smtp.Messages()
		if !inv.Emailed || len(msgs) != i+1 {
			t.Fatalf("%q: emailed %v, %d messages", name, inv.Emailed, len(msgs))
		}
		got := msgs[i]
		if got.To != to || got.From != "draw@oute.pro" {
			t.Errorf("%q: envelope from %q to %q", name, got.From, got.To)
		}
		head, _, _ := strings.Cut(got.Data, "\r\n\r\n")
		seen := map[string]bool{}
		for _, line := range strings.Split(head, "\r\n") {
			if len(line) > 998 {
				t.Errorf("%q: a header line of %d bytes", name, len(line))
			}
			if strings.ContainsAny(line, "\r\n") || strings.ContainsFunc(line, func(r rune) bool { return r > 126 }) {
				t.Errorf("%q: raw bytes in the header: %q", name, line)
			}
			if strings.HasPrefix(line, " ") {
				continue // the folded rest of the line before
			}
			key, _, _ := strings.Cut(strings.ToLower(line), ":")
			if !allowed[key] || seen[key] {
				t.Errorf("%q: header %q", name, line)
			}
			seen[key] = true
		}
		m, err := mail.ReadMessage(strings.NewReader(got.Data))
		if err != nil {
			t.Fatalf("%q: %v", name, err)
		}
		if to, err := m.Header.AddressList("To"); err != nil || len(to) != 1 || to[0].Name != "" {
			t.Errorf("%q: To: %v %v", name, to, err)
		}
		if from, err := m.Header.AddressList("From"); err != nil || len(from) != 1 || from[0].Address != "draw@oute.pro" {
			t.Errorf("%q: From: %v %v", name, from, err)
		}
		subject, err := new(mime.WordDecoder).DecodeHeader(m.Header.Get("Subject"))
		if err != nil || !strings.HasSuffix(subject, "” no Draw") || strings.ContainsFunc(subject, func(r rune) bool { return unicode.IsControl(r) || unicode.Is(unicode.Bidi_Control, r) }) {
			t.Errorf("%q: subject %q %v", name, subject, err)
		}
		body, err := io.ReadAll(quotedprintable.NewReader(m.Body))
		if err != nil || !strings.Contains(string(body), "/convite#"+inv.token()) {
			t.Errorf("%q: the body lost the link: %v", name, err)
		}
	}
}

// The token of an invitation is not in the log: not when it is made and its e-mail does not
// leave, nor when it is looked at or used and the database fails.
func TestTheInvitationTokenStaysOutOfTheLog(t *testing.T) {
	e, _, _ := twoTenants(t)
	freeInvites(e)
	const carol = "carol@exemplo.test"
	e.want(e.do("GET", "/api/me", carol, nil), 200)
	var out bytes.Buffer
	e.srv.log = slog.New(slog.NewJSONHandler(&syncWriter{w: &out}, nil))
	e.srv.cfg.SMTP = mailer.Config{Host: "127.0.0.1", Port: 1, From: "draw@exemplo.test"}
	e.srv.send = func(_ context.Context, m mailer.Message) error { return fmt.Errorf("the server is away") }
	inv := e.invite("/api/w/vizinho/invites", bob, carol, "viewer")
	if inv.Emailed || out.Len() == 0 {
		t.Fatalf("emailed = %v and %d bytes in the log: the e-mail did not fail", inv.Emailed, out.Len())
	}
	conn := testConn(t)
	if _, err := conn.Exec(context.Background(), `ALTER TABLE invites RENAME TO fora`); err != nil {
		t.Fatal(err)
	}
	before := out.Len()
	e.want(e.do("POST", "/api/invites/preview", carol, map[string]string{"token": inv.token()}), 500)
	e.want(e.accept(carol, inv.token()), 500)
	if out.Len() == before {
		t.Error("a 500 left no line in the log")
	}
	if strings.Contains(out.String(), inv.token()) {
		t.Error("the log has the token")
	}
}
