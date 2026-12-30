package server

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/renatobardi/oute-draw/internal/store"
)

type auditView struct {
	Events []store.AuditEvent `json:"events"`
	Next   string             `json:"next"`
}

func (e *env) audit(path, email string) auditView {
	e.t.Helper()
	var out auditView
	e.want(e.do("GET", path, email, nil), 200).json(e.t, &out)
	return out
}

// Every route that writes, or exports, is on one of the two lists: the one of what leaves a
// line, or the one that says why it leaves none. The routes are the ones the server registered.
func TestEveryWriteIsAuditedOrSaysWhyNot(t *testing.T) {
	s := &Server{}
	s.setLimits(defaultLimits())
	s.Handler()
	if len(s.routes) < 60 || len(s.personal) < 9 {
		t.Fatalf("%d workspace routes and %d personal ones; the walk would prove little", len(s.routes), len(s.personal))
	}
	seen := map[string]bool{}
	for _, named := range slices.Concat(s.routes, s.personal, s.platform) {
		pattern := withoutWorkspace(named)
		seen[pattern] = true
		_, audited := auditRules[pattern]
		_, excused := notAudited[pattern]
		reads := strings.HasPrefix(pattern, "GET ") && !strings.Contains(pattern, "export")
		switch {
		case audited && excused:
			t.Errorf("%s is on both lists", pattern)
		case !audited && !excused && !reads:
			t.Errorf("%s writes, or exports, and is on no list: give it a rule in auditRules or a reason in notAudited", pattern)
		}
	}
	for pattern := range auditRules {
		if !seen[pattern] {
			t.Errorf("auditRules has %s, which is not a route", pattern)
		}
	}
	for pattern, why := range notAudited {
		if !seen[pattern] {
			t.Errorf("notAudited has %s, which is not a route", pattern)
		}
		if why == "" {
			t.Errorf("notAudited has %s without a reason", pattern)
		}
		// What takes something away, or gives access, has no excuse.
		if strings.HasPrefix(pattern, "DELETE ") {
			t.Errorf("%s deletes and is excused", pattern)
		}
	}
	// And the screen has words for each action.
	src, err := os.ReadFile("../../web/src/pages/workspace/auditText.ts")
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range auditRules {
		for _, a := range []string{r.action, r.purge} {
			if a != "" && !strings.Contains(string(src), `"`+a+`"`) {
				t.Errorf("the screen has no text for %s", a)
			}
		}
	}
	for _, a := range []store.PlatformAction{store.PlatformSuspend, store.PlatformReactivate, store.PlatformDelete} {
		if !strings.Contains(string(src), `"`+string(a)+`"`) {
			t.Errorf("the screen has no text for %s", a)
		}
	}
}

// One of each action, through its route: each leaves one line, with who, what, where from
// and in which workspace, and with nothing that should not be kept.
func TestEachActionLeavesALine(t *testing.T) {
	e := withAI(t, true, true)
	freeInvites(e.env)
	e.srv.cfg.TrustedProxies = 1
	e.srv.cfg.Signup, e.srv.cfg.MaxWorkspaces = "open", 3
	conn := testConn(t)
	const ip, forged = "2001:db8:1:2:aaaa:bbbb:cccc:dddd", "198.51.100.66"
	do := func(method, path, who string, body any, want int) resp {
		t.Helper()
		return e.want(e.do(method, path, who, body, "X-Forwarded-For", forged+", "+ip), want)
	}
	first := e.srv.first
	ed, boss := e.me(editor), e.me(admin)
	e.sql(`INSERT INTO memberships (workspace_id, user_id, role) SELECT $1, id, 'editor' FROM users WHERE email = $2 ON CONFLICT DO NOTHING`, first, editor)
	e.sql(`INSERT INTO memberships (workspace_id, user_id, role) SELECT $1, id, 'admin' FROM users WHERE email = $2 ON CONFLICT DO NOTHING`, first, admin)
	e.srv.forgetUsers()

	covered := map[string]bool{}
	// last is the only line written since the one before, and what it must say.
	lines := countRows(t, conn, "audit_events", "")
	last := func(action, ws, actor, kind, target, detail string) {
		t.Helper()
		covered[action] = true
		lines++
		if n := countRows(t, conn, "audit_events", ""); n != lines {
			t.Fatalf("%s: %d lines, want %d", action, n, lines)
		}
		var got struct{ action, ws, actor, kind, target, detail, ip string }
		if err := conn.QueryRow(context.Background(), `SELECT action, workspace_id::text, coalesce(actor_id::text, ''), target_kind, coalesce(target_id::text, ''), detail::text, host(ip)
			FROM audit_events ORDER BY created_at DESC, id LIMIT 1`).Scan(&got.action, &got.ws, &got.actor, &got.kind, &got.target, &got.detail, &got.ip); err != nil {
			t.Fatal(err)
		}
		if got.action != action || got.ws != ws || got.actor != actor || got.kind != kind || got.target != target {
			t.Errorf("%s: the line is %+v; want workspace %s, actor %s, target %s %s", action, got, ws, actor, kind, target)
		}
		if got.ip != ip {
			t.Errorf("%s: the address kept is %s, want the one the proxy saw, whole (%s)", action, got.ip, ip)
		}
		if ok, _ := regexp.MatchString("^"+detail+"$", got.detail); !ok {
			t.Errorf("%s: detail %s, want %s", action, got.detail, detail)
		}
	}
	none := func(what string) {
		t.Helper()
		if n := countRows(t, conn, "audit_events", ""); n != lines {
			t.Errorf("%s left a line", what)
			lines = n
		}
	}
	const uuid = `[0-9a-f-]{36}`

	id := e.newScene("Título secreto do desenho", `{"id":"a","type":"text","text":"conteúdo secreto","version":1,"versionNonce":1}`)
	sc := "/api/scenes/" + id
	none("creating a drawing")

	var link store.ShareLink
	do("POST", sc+"/shares", editor, map[string]string{"mode": "edit", "password": "senha-secreta"}, 201).json(t, &link)
	last("link.created", first, ed.ID, "scene", id, `{"link": "`+link.ID+`", "mode": "edit", "password": true}`)
	do("DELETE", sc+"/shares/"+link.ID, editor, nil, 204)
	last("link.revoked", first, ed.ID, "scene", id, `{"link": "`+link.ID+`"}`)
	do("DELETE", sc+"/shares/"+link.ID, editor, nil, 204)
	none("revoking a link that is not there")
	var embed store.Embed
	do("POST", sc+"/embeds", editor, nil, 201).json(t, &embed)
	last("embed.created", first, ed.ID, "scene", id, `{"embed": "`+embed.ID+`"}`)
	do("DELETE", sc+"/embeds/"+embed.ID, editor, nil, 204)
	last("embed.revoked", first, ed.ID, "scene", id, `{"embed": "`+embed.ID+`"}`)
	do("DELETE", sc+"/embeds/"+embed.ID, editor, nil, 204)
	none("revoking an embed that is not there")

	var v struct{ ID string }
	do("POST", sc+"/versions", editor, map[string]string{"label": "v1"}, 201).json(t, &v)
	none("saving a version")
	do("POST", sc+"/versions/"+v.ID+"/restore", editor, nil, 200)
	last("version.restored", first, ed.ID, "scene", id, `{"version": "`+v.ID+`"}`)
	do("DELETE", sc+"/versions/"+v.ID, editor, nil, 204)
	last("version.deleted", first, ed.ID, "scene", id, `{"version": "`+v.ID+`"}`)
	do("DELETE", sc+"/versions/"+v.ID, editor, nil, 204)
	none("deleting a version that is not there")
	var c store.Comment
	do("POST", sc+"/comments", editor, map[string]any{"body": "comentário secreto"}, 201).json(t, &c)
	do("DELETE", "/api/w/oute/scenes/"+id+"/comments/"+c.ID, admin, nil, 204)
	last("comment.deleted", first, boss.ID, "scene", id, `{"own": false, "comment": "`+c.ID+`"}`)

	do("DELETE", sc, editor, nil, 204)
	last("scene.trashed", first, ed.ID, "scene", id, `{}`)
	do("POST", sc+"/restore", editor, nil, 204)
	last("scene.restored", first, ed.ID, "scene", id, `{}`)
	do("DELETE", sc+"?permanent=1", admin, nil, 404)
	none("a purge that was refused")
	do("DELETE", sc, editor, nil, 204)
	last("scene.trashed", first, ed.ID, "scene", id, `{}`)
	do("DELETE", sc+"?permanent=1", admin, nil, 204)
	last("scene.purged", first, boss.ID, "scene", id, `{}`)

	var col store.Collection
	do("POST", "/api/collections", editor, map[string]string{"name": "Coleção"}, 201).json(t, &col)
	do("DELETE", "/api/collections/"+col.ID, editor, nil, 204)
	last("collection.deleted", first, ed.ID, "collection", col.ID, `{}`)
	do("DELETE", "/api/collections/"+col.ID, editor, nil, 204)
	none("deleting a collection that is not there")
	icon := store.NewID()
	e.sql(`INSERT INTO team_icons (id, workspace_id, slug, name, hash, png) VALUES ($1, $2, 'icone', 'ícone', 'h', '\x89504e47')`, icon, first)
	do("DELETE", "/api/icons/"+icon, editor, nil, 204)
	last("icon.deleted", first, ed.ID, "icon", icon, `{}`)
	style := store.NewID()
	e.sql(`INSERT INTO team_styles (id, workspace_id, name, style) VALUES ($1, $2, 'Estilo secreto do cliente', '{}')`, style, first)
	do("DELETE", "/api/team-styles/"+style, editor, nil, 403)
	none("an editor deleting a style")
	do("DELETE", "/api/team-styles/"+style, admin, nil, 200)
	last("style.deleted", first, boss.ID, "style", style, `{}`)
	do("DELETE", "/api/team-styles/"+style, admin, nil, 404)
	none("deleting a style that is not there")
	tmpl := store.NewID()
	e.sql(`INSERT INTO team_templates (id, workspace_id, name, stage, elements) VALUES ($1, $2, 'Modelo secreto do cliente', 'testar', '[]')`, tmpl, first)
	do("DELETE", "/api/team-templates/"+tmpl, editor, nil, 403) // not the editor's own: it has no creator
	none("an editor deleting a template that is not theirs")
	do("DELETE", "/api/team-templates/"+tmpl, admin, nil, 204)
	last("template.deleted", first, boss.ID, "template", tmpl, `{}`)
	do("DELETE", "/api/team-templates/"+tmpl, admin, nil, 404)
	none("deleting a template that is not there")

	const guest = "convidada.secreta@exemplo.test"
	var inv struct {
		Invite store.Invite
		Link   string
	}
	do("POST", "/api/invites", admin, map[string]string{"email": guest, "role": "viewer"}, 201).json(t, &inv)
	last("invite.created", first, boss.ID, "invite", inv.Invite.ID, `{"role": "viewer"}`)
	do("DELETE", "/api/invites/"+inv.Invite.ID, admin, nil, 204)
	last("invite.cancelled", first, boss.ID, "invite", inv.Invite.ID, `{}`)
	do("POST", "/api/invites", admin, map[string]string{"email": guest, "role": "viewer"}, 201).json(t, &inv)
	last("invite.created", first, boss.ID, "invite", inv.Invite.ID, `{"role": "viewer"}`)
	her := e.me(guest)
	_, token, _ := strings.Cut(inv.Link, "#")
	// Never the token itself: one that already starts with x gets a y.
	wrong := "x" + token[1:]
	if wrong == token {
		wrong = "y" + token[1:]
	}
	do("POST", "/api/invites/accept", guest, map[string]string{"token": wrong}, 404)
	none("an invitation that does not open")
	do("POST", "/api/invites/accept", guest, map[string]string{"token": token}, 200)
	last("invite.accepted", first, her.ID, "", "", `{"role": "viewer"}`)
	do("PATCH", "/api/users/"+her.ID, admin, map[string]string{"role": "editor"}, 204)
	last("member.role_changed", first, boss.ID, "user", her.ID, `{"to": "editor", "from": "viewer"}`)
	do("DELETE", "/api/users/"+her.ID, admin, nil, 204)
	last("member.removed", first, boss.ID, "user", her.ID, `{}`)

	var tok tokenResp
	do("POST", "/api/tokens", editor, map[string]any{"name": "agente", "scopes": []string{"read"}}, 201).json(t, &tok)
	last("token.created", first, ed.ID, "token", tok.Token.ID, `{"scopes": \["read"\]}`)
	do("DELETE", "/api/tokens/"+tok.Token.ID, editor, nil, 204)
	last("token.revoked", first, ed.ID, "token", tok.Token.ID, `{}`)
	// The yes to a client (OAuth): the line is of the workspace the person chose. A no, and a
	// request that is not taken, leave none.
	client := e.register("Agente secreto", callback)
	answer := map[string]any{"client_id": client, "redirect_uri": callback, "response_type": "code", "code_challenge": pkce(verifier),
		"code_challenge_method": "S256", "allow": true, "workspace": "oute", "scopes": []string{"read"}}
	do("POST", "/api/oauth/consent", editor, answer, 200)
	last("oauth.authorized", first, ed.ID, "client", client, `{"scopes": \["read"\]}`)
	answer["allow"] = false
	do("POST", "/api/oauth/consent", editor, answer, 200)
	none("saying no to a client")
	answer["allow"], answer["redirect_uri"] = true, "https://evil.test/cb"
	do("POST", "/api/oauth/consent", editor, answer, 400)
	none("a request for a connection that is not taken")
	const key = "sk-or-v1-chave-secreta-da-pessoa-1234567890"
	do("PUT", "/api/ai/key", editor, map[string]string{"key": key}, 200)
	last("ai_key.saved", first, ed.ID, "", "", `{"provider": "openrouter"}`)
	do("DELETE", "/api/ai/key?provider=openrouter", editor, nil, 200)
	last("ai_key.deleted", first, ed.ID, "", "", `{"provider": "openrouter"}`)
	do("PUT", "/api/ai/enabled", editor, map[string]bool{"enabled": false}, 403)
	none("an action the role does not allow")
	do("PUT", "/api/ai/enabled", admin, map[string]bool{"enabled": false}, 204)
	last("ai.switched", first, boss.ID, "", "", `{"on": false}`)
	do("POST", "/api/leave", editor, nil, 204)
	last("member.left", first, ed.ID, "", "", `{}`)

	do("POST", "/api/invites/preview", guest, map[string]string{"token": token}, 404)
	none("asking about an invitation")

	var ws store.MemberWorkspace
	do("POST", "/api/workspaces", guest, map[string]string{"name": "Da convidada", "slug": "convidada"}, 201).json(t, &ws)
	last("workspace.created", ws.ID, her.ID, "", "", `{}`)
	do("PATCH", "/api/w/convidada/workspace", guest, map[string]string{"name": "Outro nome secreto"}, 204)
	last("workspace.renamed", ws.ID, her.ID, "", "", `{}`)
	do("GET", "/api/w/convidada/workspace/export?check=1", guest, nil, 204)
	none("asking whether an export could start")
	do("GET", "/api/w/convidada/workspace/export", guest, nil, 200)
	last("workspace.exported", ws.ID, her.ID, "", "", `{}`)
	do("DELETE", "/api/w/convidada/workspace", guest, map[string]string{"confirm": "convidada"}, 202)
	last("workspace.deletion_asked", ws.ID, her.ID, "", "", `{}`)
	do("POST", "/api/workspaces/convidada/keep", guest, nil, 200)
	last("workspace.kept", ws.ID, her.ID, "", "", `{}`)
	do("DELETE", "/api/account", guest, map[string]string{"confirm": guest}, 204)
	last("account.deleted", ws.ID, "", "", "", `{}`)

	for pattern, r := range auditRules {
		if !covered[r.action] || (r.purge != "" && !covered[r.purge]) {
			t.Errorf("this test does not exercise %s", pattern)
		}
	}
	// Nothing that does not belong in the trail got into it.
	var all string
	if err := conn.QueryRow(context.Background(), `SELECT string_agg(a::text, E'\n') FROM audit_events a`).Scan(&all); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{"secret", link.Token, embed.Token, token, tok.Secret, key, guest, "@", forged} {
		if strings.Contains(all, bad) {
			t.Errorf("the trail keeps %q", bad)
		}
	}
}

// The trail only grows. What the app's own role can do to it is what the cascades and the
// six months allow, and nothing else.
func TestTheTrailOnlyGrows(t *testing.T) {
	e, _, b := twoTenants(t)
	conn := testConn(t)
	ctx := context.Background()
	e.want(e.do("DELETE", "/api/scenes/"+seedID(1, 3), alice, nil), 204)
	e.want(e.do("DELETE", "/api/w/vizinho/scenes/"+seedID(2, 3), bob, nil), 204)
	var before, after string
	const sum = `SELECT string_agg(a::text, '|' ORDER BY id) FROM audit_events a`
	if err := conn.QueryRow(ctx, sum).Scan(&before); err != nil {
		t.Fatal(err)
	}
	for _, sql := range []string{
		`UPDATE audit_events SET action = 'scene.restored'`,
		`UPDATE audit_events SET actor_id = NULL`,
		`UPDATE audit_events SET created_at = now() - interval '1 year'`,
		`UPDATE audit_events SET ip = NULL`,
		`DELETE FROM audit_events`,
		`DELETE FROM audit_events WHERE actor_id IS NOT NULL`,
		`TRUNCATE audit_events`,
		`UPDATE access_log SET ip = '192.0.2.1'`,
		`DELETE FROM access_log`,
		`TRUNCATE access_log`,
	} {
		if _, err := conn.Exec(ctx, sql); err == nil || !strings.Contains(err.Error(), "append-only") {
			t.Errorf("%s: %v; want it refused", sql, err)
		}
	}
	if err := conn.QueryRow(ctx, sum).Scan(&after); err != nil || after != before {
		t.Errorf("the trail changed: %s → %s (%v)", before, after, err)
	}
	// What is not of the shape of an action, or is large, does not get in.
	for _, v := range []string{`('x', '{}')`, `('scene.<b>', '{}')`, `('scene.trashed', '[]')`, `('scene.trashed', jsonb_build_object('x', repeat('y', 2000)))`} {
		if _, err := conn.Exec(ctx, `INSERT INTO audit_events (id, action, detail) SELECT gen_random_uuid(), v.a, v.d::jsonb FROM (VALUES `+v+`) v(a, d)`); err == nil {
			t.Errorf("the table accepted %s", v)
		}
	}
	// A workspace that goes takes its lines, and only its.
	if _, err := conn.Exec(ctx, `DELETE FROM workspaces WHERE id = $1`, b); err != nil {
		t.Fatalf("a workspace with a trail cannot be purged: %v", err)
	}
	if n := countRows(t, conn, "audit_events", "WHERE workspace_id = $1", b); n != 0 {
		t.Errorf("%d lines of the purged workspace are left", n)
	}
	if n := countRows(t, conn, "audit_events", ""); n != 1 {
		t.Errorf("%d lines left, want the 1 of the other workspace", n)
	}
}

// Who deletes their account stays in the trail as a person who left: the line, the address
// it came from, and no name.
func TestTheTrailForgetsWhoDeletedTheAccount(t *testing.T) {
	e, _, b := twoTenants(t)
	conn := testConn(t)
	const zelia = "zelia.quintanilha@exemplo.test"
	her := e.me(zelia, "X-Forwarded-Preferred-Username", "Zélia Quintanilha")
	e.sql(`INSERT INTO memberships (workspace_id, user_id, role) VALUES ($1, $2, 'editor')`, b, her.ID)
	e.srv.forgetUsers()
	e.want(e.do("DELETE", "/api/w/vizinho/scenes/"+seedID(2, 3), zelia, nil, "X-Forwarded-Preferred-Username", "Zélia Quintanilha"), 204)
	e.want(e.do("PATCH", "/api/w/vizinho/users/"+her.ID, bob, map[string]string{"role": "viewer"}), 204)
	list := e.audit("/api/w/vizinho/audit", bob).Events
	if len(list) != 2 || list[1].Actor != "Zélia Quintanilha" || list[1].ActorEmail != zelia || list[0].Target != "Zélia Quintanilha" || list[1].Target != "Desenho" {
		t.Fatalf("before she goes: %+v", list)
	}
	e.want(e.do("DELETE", "/api/account", zelia, map[string]string{"confirm": zelia}), 204)
	list = e.audit("/api/w/vizinho/audit", bob).Events
	if len(list) != 3 {
		t.Fatalf("%d lines, want 3: %+v", len(list), list)
	}
	if list[0].Action != "account.deleted" || list[0].Actor != store.GoneName || list[2].Action != "scene.trashed" || list[2].Actor != store.GoneName || list[2].ActorEmail != "" || list[1].Target != "" {
		t.Errorf("after she left: %+v", list)
	}
	nowhere(t, conn, "her address", "zelia.quintanilha")
	nowhere(t, conn, "her name", "Quintanilha")
	// The access log outlives the account, and is found by the address and the secret.
	acc, err := e.srv.store.AccessOf(context.Background(), AccountKey(e.srv.cfg.Secret, " Zelia.Quintanilha@exemplo.test\n"))
	if err != nil || len(acc) != 1 || acc[0].IP.String() != "127.0.0.1/32" {
		t.Errorf("her accesses after the account is gone: %+v, %v", acc, err)
	}
}

// Each workspace reads its own trail, and only who administers it.
func TestTheTrailIsOfOneWorkspaceAndForWhoAdministers(t *testing.T) {
	e, a, b := twoTenants(t)
	e.want(e.do("DELETE", "/api/scenes/"+seedID(1, 3), alice, nil), 204)
	e.want(e.do("DELETE", "/api/w/vizinho/scenes/"+seedID(2, 3), bob, nil), 204)
	ours, theirs := e.audit("/api/w/oute/audit", alice), e.audit("/api/w/vizinho/audit", bob)
	if len(ours.Events) != 1 || ours.Events[0].TargetID != seedID(1, 3) || len(theirs.Events) != 1 || theirs.Events[0].TargetID != seedID(2, 3) {
		t.Fatalf("alice reads %+v, bob reads %+v; want one line each, their own", ours, theirs)
	}
	if r := e.do("GET", "/api/w/vizinho/audit", alice, nil); r.status != 404 {
		t.Errorf("alice reading the neighbour's trail = %d, want 404", r.status)
	}
	// The place of a line of the neighbour, as a page to start from, opens nothing of it.
	theirsAt := fmt.Sprintf("%d_%s", theirs.Events[0].At.UnixMicro()+1, theirs.Events[0].ID)
	for _, ev := range e.audit("/api/w/oute/audit?before="+theirsAt, alice).Events {
		if ev.TargetID != seedID(1, 3) {
			t.Errorf("alice read a line of the neighbour: %+v", ev)
		}
	}
	// A line of hers that names something of the neighbour does not show its name.
	e.sql(`INSERT INTO audit_events (id, workspace_id, action, target_kind, target_id) VALUES (gen_random_uuid(), $1, 'scene.trashed', 'scene', $2)`, a, seedID(2, 3))
	if got := e.audit("/api/w/oute/audit", alice).Events[0]; got.TargetID != seedID(2, 3) || got.Target != "" {
		t.Errorf("the title of the neighbour's drawing came through a line: %+v", got)
	}
	// Without a workspace the store reads and writes nothing.
	if list, _, err := e.srv.store.ListAudit(context.Background(), "", 50, store.AuditFilter{}); err != nil || len(list) != 0 {
		t.Errorf("outside any workspace: %d lines, %v", len(list), err)
	}
	if err := e.srv.store.RecordAudit(context.Background(), store.AuditEntry{Action: "scene.trashed"}); err == nil {
		t.Error("a line of no workspace was written")
	}
	for role, want := range map[string]int{"viewer": 403, "editor": 403, "admin": 200, "owner": 200} {
		e.sql(`UPDATE memberships SET role = $1 WHERE workspace_id = $2 AND user_id = (SELECT id FROM users WHERE email = $3)`, role, b, bob)
		e.srv.forgetUsers()
		if r := e.do("GET", "/api/w/vizinho/audit", bob, nil); r.status != want {
			t.Errorf("the trail as %s = %d, want %d", role, r.status, want)
		}
	}
	if r := e.do("GET", "/api/w/vizinho/audit", "", nil); r.status != 401 {
		t.Errorf("the trail without signing in = %d, want 401", r.status)
	}
}

func TestTheTrailComesInPages(t *testing.T) {
	e := setup(t)
	// Many at the same instant: the order holds, and no line is lost or repeated between pages.
	e.sql(`INSERT INTO audit_events (id, workspace_id, action, created_at) SELECT gen_random_uuid(), $1, 'scene.trashed', now() - make_interval(hours => i / 40) FROM generate_series(1, 120) i`, e.srv.first)
	seen, pages, before := map[string]bool{}, 0, ""
	last := time.Now().Add(time.Hour)
	for {
		p := e.audit("/api/audit?before="+before, admin)
		pages++
		for _, ev := range p.Events {
			if seen[ev.ID] || ev.At.After(last) {
				t.Fatalf("page %d repeats or misorders %+v", pages, ev)
			}
			seen[ev.ID], last = true, ev.At
		}
		if before = p.Next; before == "" {
			break
		}
	}
	if len(seen) != 120 || pages != 3 {
		t.Errorf("%d lines in %d pages, want 120 in 3", len(seen), pages)
	}
	for _, bad := range []string{"x", "1", "_", "1_", "-1_" + store.NewID(), "99999999999999999999_" + store.NewID(), "9223372036854775807_" + store.NewID(), "1_' OR 1=1 --", "1_" + strings.ToUpper(store.NewID()[:35]) + "G", "1%00_" + store.NewID(), strings.Repeat("9", 3000)} {
		if r := e.do("GET", "/api/audit?before="+strings.NewReplacer(" ", "%20", "'", "%27").Replace(bad), admin, nil); r.status != 400 {
			t.Errorf("before=%.40s = %d, want 400", bad, r.status)
		}
	}
}

// What was done stays done when the line cannot be written; the log says so.
func TestATrailThatFailsDoesNotUndoTheRequest(t *testing.T) {
	e := withAI(t, false, false)
	id := e.newScene("x")
	e.exec(`ALTER TABLE audit_events ADD CONSTRAINT quebrada CHECK (false) NOT VALID`)
	e.want(e.do("DELETE", "/api/scenes/"+id, admin, nil), 204)
	if n := e.intq(`SELECT count(*) FROM scenes WHERE id = $1 AND deleted_at IS NOT NULL`, id); n != 1 {
		t.Error("the drawing is not in the trash")
	}
	if log := e.logText(); !strings.Contains(log, "msg=audit") || !strings.Contains(log, "scene.trashed") {
		t.Errorf("the log says nothing of the line that was lost: %s", log)
	}
}

// ---------------------------------------------------------------- the access log

func (e *env) accesses(where string, args ...any) []string {
	e.t.Helper()
	rows, err := testConn(e.t).Query(context.Background(), `SELECT ip::text FROM access_log `+where+` ORDER BY at, ip`, args...)
	if err != nil {
		e.t.Fatal(err)
	}
	out, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		e.t.Fatal(err)
	}
	return out
}

func TestEachAccessIsKeptOnceAnHourWithTheAddressOfTheClient(t *testing.T) {
	e := setup(t)
	e.srv.cfg.TrustedProxies = 1
	key := AccountKey(e.srv.cfg.Secret, editor)
	from := func(xff string) {
		t.Helper()
		e.want(e.do("GET", "/api/me", editor, nil, "X-Forwarded-For", xff), 200)
	}
	// The client writes what it wants to the left; the proxy adds what it saw to the right.
	for _, xff := range []string{"203.0.113.9", "198.51.100.66, 203.0.113.9", "' OR 1=1, 203.0.113.9", "203.0.113.9"} {
		from(xff)
	}
	from("198.51.100.66,2001:db8:1:2:aaaa:bbbb:cccc:dddd")
	// Junk where the proxy writes: the peer.
	from("198.51.100.66, <script>")
	got := e.accesses("WHERE account_key = $1", key)
	if want := []string{"203.0.113.9/32", "2001:db8:1:2:aaaa:bbbb:cccc:dddd/128", "127.0.0.1/32"}; fmt.Sprint(got) != fmt.Sprint(want) {
		t.Errorf("the accesses kept are %v, want %v", got, want)
	}
	// Another server on the same database, as after the container is made again: what was
	// kept is there, and the same hour is not written twice.
	again := New(e.srv.cfg, e.first(), e.srv.web, e.srv.log)
	r := httptest.NewRequest("GET", "/api/me", nil)
	r.RemoteAddr = "192.0.2.1:1000"
	r.Header.Set("X-Forwarded-Email", editor)
	r.Header.Set("X-Forwarded-For", "203.0.113.9")
	w := httptest.NewRecorder()
	again.Handler().ServeHTTP(w, r)
	if w.Code != 200 {
		t.Fatalf("the new server = %d", w.Code)
	}
	if n := len(e.accesses("WHERE account_key = $1", key)); n != 3 {
		t.Errorf("after a new server, %d lines, want the 3 there were", n)
	}
	// Nobody signed in: nothing.
	e.do("GET", "/api/me", "", nil, "X-Forwarded-For", "203.0.113.200")
	if n := len(e.accesses("WHERE ip = '203.0.113.200'")); n != 0 {
		t.Error("an access without an account was kept")
	}
	// An agent's token is an access of its owner.
	tok := e.token(editor, "read")
	e.want(e.do("GET", "/api/v1/me", "", nil, "Authorization", "Bearer "+tok.Secret, "X-Forwarded-For", "203.0.113.77"), 200)
	if n := len(e.accesses("WHERE account_key = $1 AND ip = '203.0.113.77'", key)); n != 1 {
		t.Errorf("the access by token was kept %d times, want 1", n)
	}
	nowhere(t, testConn(t), "nothing here", "198.51.100.66")
}

func TestAGuestOfALinkIsInTheAccessLog(t *testing.T) {
	e := setup(t)
	e.srv.cfg.TrustedProxies = 1
	id := e.newScene("x")
	open := e.share(id, map[string]any{"mode": "view"})
	shut := e.share(id, map[string]any{"mode": "view", "password": "uma-senha-boa"})
	for range 3 {
		e.want(e.do("GET", pub(open.Token), "", nil, "X-Forwarded-For", "198.51.100.66, 203.0.113.9"), 200)
	}
	e.want(e.do("GET", pub(shut.Token), "", nil, "X-Forwarded-For", "203.0.113.9"), 401)
	e.want(e.do("GET", pub("nao-existe"), "", nil, "X-Forwarded-For", "203.0.113.9"), 404)
	if got := e.accesses("WHERE link_id IS NOT NULL"); fmt.Sprint(got) != "[203.0.113.9/32]" {
		t.Errorf("accesses by link: %v, want one", got)
	}
	// The link goes; the line stays, and the trail says whose link it was.
	e.want(e.do("DELETE", "/api/scenes/"+id+"/shares/"+open.ID, admin, nil), 204)
	if n := len(e.accesses("WHERE link_id = $1", open.ID)); n != 1 {
		t.Error("the access went with the link")
	}
}

// The hour, the addresses of one IPv6 network and a write that failed.
func TestWhatTheAccessLogWrites(t *testing.T) {
	var a accessSeen
	now := time.Date(2026, 12, 23, 10, 59, 0, 0, time.UTC)
	ip := netip.MustParseAddr("203.0.113.9")
	take := func(who string, ip netip.Addr, at time.Time) bool { _, ok := a.take(who, ip, at); return ok }
	if !take("ana", ip, now) || take("ana", ip, now.Add(30*time.Second)) || !take("bia", ip, now) {
		t.Error("the first access of the hour is written, once per person")
	}
	if !take("ana", ip, now.Add(2*time.Minute)) {
		t.Error("the next hour is another line")
	}
	// A late request of the hour before does not bring the old hour back.
	if take("ana", ip, now) || take("ana", ip, now.Add(3*time.Minute)) {
		t.Error("a late request made the hour start again")
	}
	key, _ := a.take("caio", ip, now.Add(4*time.Minute))
	a.failed(key, now.Add(4*time.Minute))
	if take("caio", ip, now.Add(4*time.Minute+time.Second)) {
		t.Error("a write that failed is tried again at once")
	}
	if !take("caio", ip, now.Add(4*time.Minute+accessRetry)) {
		t.Error("a write that failed is never tried again")
	}
	// Somebody walking through the addresses of one network.
	writes, wide := 0, 0
	for i := range 20_000 {
		b := netip.MustParseAddr("2001:db8:1:2::").As16()
		b[14], b[15] = byte(i>>8), byte(i)
		if key, ok := a.take("link:x", netip.AddrFrom16(b), now.Add(5*time.Minute)); ok {
			writes++
			if key.ip.Bits() == 64 {
				wide++
			}
		}
	}
	if writes != accessPer64+1 || wide != 1 {
		t.Errorf("20,000 addresses of one /64 made %d lines, %d of them for the whole network; want %d and 1", writes, wide, accessPer64+1)
	}
	if len(a.seen) > accessPer64+10 {
		t.Errorf("%d entries in memory", len(a.seen))
	}
}

func TestAnAccessLogThatFailsDoesNotStopTheRequest(t *testing.T) {
	e := withAI(t, false, false)
	e.exec(`ALTER TABLE access_log ADD CONSTRAINT quebrada CHECK (false) NOT VALID`)
	for range 3 {
		e.want(e.do("GET", "/api/me", editor, nil), 200)
	}
	if n := strings.Count(e.logText(), `msg="access log"`); n != 1 {
		t.Errorf("the failure is in the log %d times, want 1", n)
	}
}

// Six months, and not a day less.
func TestTheTrailsLastSixMonths(t *testing.T) {
	e, a, b := twoTenants(t)
	conn := testConn(t)
	for _, ws := range []string{a, b} {
		e.sql(`INSERT INTO audit_events (id, workspace_id, action, created_at)
			SELECT gen_random_uuid(), $1, 'scene.trashed', now() - v.age FROM (VALUES (interval '6 months 1 hour'), (interval '2 years'), (interval '6 months' - interval '1 hour'), (interval '0')) v(age)`, ws)
	}
	e.sql(`INSERT INTO access_log (hour, link_id, ip, at)
		SELECT date_trunc('hour', now() - v.age), gen_random_uuid(), '192.0.2.1', now() - v.age FROM (VALUES (interval '6 months 1 hour'), (interval '6 months' - interval '1 hour')) v(age)`)
	kept := countRows(t, conn, "access_log", "")
	events, accesses, err := e.srv.store.PruneTrails(context.Background())
	if err != nil || events != 4 || accesses != 1 {
		t.Fatalf("pruned %d events and %d accesses (%v), want 4 and 1", events, accesses, err)
	}
	for _, ws := range []string{a, b} {
		if n := countRows(t, conn, "audit_events", "WHERE workspace_id = $1", ws); n != 2 {
			t.Errorf("%d lines left, want the 2 younger than six months", n)
		}
	}
	if n := countRows(t, conn, "access_log", ""); n != kept-1 {
		t.Errorf("%d accesses left, want %d", n, kept-1)
	}
	if events, accesses, err := e.srv.store.PruneTrails(context.Background()); err != nil || events+accesses != 0 {
		t.Errorf("pruning again took %d and %d (%v)", events, accesses, err)
	}
}

// Prints, when asked, what the two trails cost (docs/auditoria.md); checks nothing:
//
//	DRAW_MEASURE=1 go test -count=1 -run MeasureTheTrails -v ./internal/server/
func TestMeasureTheTrails(t *testing.T) {
	if os.Getenv("DRAW_MEASURE") == "" {
		t.Skip("DRAW_MEASURE not set")
	}
	e := setup(t)
	e.srv.cfg.TrustedProxies = 1
	e.me(admin)
	h := e.srv.Handler()
	run := func(n int, path string, addr func(i int) string) time.Duration {
		start := time.Now()
		for i := range n {
			r := httptest.NewRequest("GET", path, nil)
			r.Header.Set("X-Forwarded-Email", admin)
			r.Header.Set("X-Forwarded-For", addr(i))
			w := httptest.NewRecorder()
			h.ServeHTTP(w, r)
			if w.Code != http.StatusOK {
				t.Fatalf("%s = %d: %s", path, w.Code, w.Body)
			}
		}
		return time.Since(start) / time.Duration(n)
	}
	same := func(int) string { return "203.0.113.9" }
	round := 0
	other := func(i int) string { return fmt.Sprintf("10.%d.%d.%d", round, i>>8&255, i&255) }
	run(500, "/api/me", same)
	for range 3 {
		t.Logf("GET /api/me, endereço já visto na hora: %v; endereço novo a cada pedido: %v", run(3000, "/api/me", same), run(3000, "/api/me", other))
		round++
	}
	r := httptest.NewRequest("GET", "/", nil)
	start := time.Now()
	for range 1_000_000 {
		e.srv.noteAccount(r, admin)
	}
	t.Logf("só a conferência em memória: %v", time.Since(start)/1_000_000)

	e.sql(`INSERT INTO audit_events (id, workspace_id, action, target_kind, target_id, actor_id, detail, ip, created_at)
		SELECT gen_random_uuid(), $1, 'link.created', 'scene', gen_random_uuid(), (SELECT id FROM users LIMIT 1), '{"mode": "view"}', '203.0.113.9', now() - make_interval(secs => i * 100) FROM generate_series(1, 100000) i`, e.srv.first)
	small := store.NewID()
	e.sql(`INSERT INTO workspaces (id, slug, name) VALUES ($1, 'pequeno', 'Pequeno')`, small)
	e.sql(`INSERT INTO audit_events (id, workspace_id, action, created_at) SELECT gen_random_uuid(), $1, 'scene.trashed', now() - interval '100 days' FROM generate_series(1, 10) i`, small)
	e.sql(`ANALYZE audit_events`)
	t.Logf("100 mil eventos, primeira página: %v", run(200, "/api/audit", same))
	var at time.Time
	var id string
	if err := testConn(t).QueryRow(context.Background(), `SELECT created_at, id FROM audit_events ORDER BY created_at, id OFFSET 100 LIMIT 1`).Scan(&at, &id); err != nil {
		t.Fatal(err)
	}
	t.Logf("100 mil eventos, uma das últimas páginas: %v", run(200, fmt.Sprintf("/api/audit?before=%d_%s", at.UnixMicro(), id), same))
	start = time.Now()
	for range 200 {
		if _, _, err := e.srv.store.ListAudit(store.WithWorkspace(context.Background(), small), "", auditPage, store.AuditFilter{}); err != nil {
			t.Fatal(err)
		}
	}
	t.Logf("no mesmo banco, um workspace de 10 eventos: %v", time.Since(start)/200)
	var plan []string
	rows, err := testConn(t).Query(context.Background(), `EXPLAIN (ANALYZE, COSTS OFF) SELECT * FROM audit_events WHERE workspace_id = $1 AND (created_at, id) < ($2, $3::uuid) ORDER BY created_at DESC, id DESC LIMIT 51`, e.srv.first, at, id)
	if err != nil {
		t.Fatal(err)
	}
	if plan, err = pgx.CollectRows(rows, pgx.RowTo[string]); err != nil {
		t.Fatal(err)
	}
	t.Log(strings.Join(plan, "\n"))

	e.sql(`INSERT INTO audit_events (id, workspace_id, action, created_at) SELECT gen_random_uuid(), $1, 'scene.trashed', now() - interval '1 year' FROM generate_series(1, 100000)`, e.srv.first)
	start = time.Now()
	n, _, err := e.srv.store.PruneTrails(context.Background())
	t.Logf("expurgo de %d eventos: %v (%v)", n, time.Since(start), err)

}
