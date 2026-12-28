package server

import (
	"bytes"
	"context"
	"io"
	"log/slog"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/renatobardi/oute-draw/internal/store"
)

// other is an editor who did not make the drawings of the tests below.
const other = "other@oute.pro"

// inTrash lists the drawings of the trash as the token sees them.
func (e *env) inTrash(secret string) []sceneSummary {
	e.t.Helper()
	var list []sceneSummary
	e.want(e.agent("GET", "/api/v1/scenes?trash=1", secret, nil), 200).json(e.t, &list)
	return list
}

func (e *env) liveList(secret string) []sceneSummary {
	e.t.Helper()
	var list []sceneSummary
	e.want(e.agent("GET", "/api/v1/scenes", secret, nil), 200).json(e.t, &list)
	return list
}

func hasScene(list []sceneSummary, id string) bool {
	return slices.ContainsFunc(list, func(s sceneSummary) bool { return s.ID == id })
}

// exists says whether the row is there, in any state.
func exists(t *testing.T, id string) bool {
	t.Helper()
	return countRows(t, testConn(t), "scenes", "WHERE id = $1", id) == 1
}

// The way of the issue over REST: to the trash, seen there, back as it was, to the trash
// again and gone for good, with the answers of every step that is not allowed.
func TestTrashRestoreAndDeleteOverREST(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write", "delete")
	made := e.create(tok, diagram)
	path := "/api/v1/scenes/" + made.ID

	// Out of the trash, deleting for good is refused and nothing is lost.
	e.want(e.agent("DELETE", "/api/v1/trash/"+made.ID, tok.Secret, nil), 409)
	e.want(e.agent("GET", path, tok.Secret, nil), 200)
	// And so is restoring what is not there.
	e.want(e.agent("POST", path+"/restore", tok.Secret, nil), 409)

	var trashed sceneSummary
	e.want(e.agent("DELETE", path, tok.Secret, nil), 200).json(t, &trashed)
	if trashed.ID != made.ID || trashed.TrashedAt == nil {
		t.Fatalf("trashed = %+v", trashed)
	}
	if hasScene(e.liveList(tok.Secret), made.ID) || !hasScene(e.inTrash(tok.Secret), made.ID) {
		t.Fatal("the drawing is not in the trash list only")
	}
	for _, s := range e.inTrash(tok.Secret) {
		if s.TrashedAt == nil {
			t.Errorf("%s is in the trash list without trashedAt", s.ID)
		}
	}
	// The trash is not a place to work in: what is there answers like a drawing that is not.
	e.want(e.agent("GET", path, tok.Secret, nil), 404)
	e.want(e.agent("PUT", path+"/code", tok.Secret, map[string]any{"code": "a\n"}), 404)
	// Twice is a mistake the agent is told of.
	e.want(e.agent("DELETE", path, tok.Secret, nil), 409)

	// Back with the same content and version.
	var back sceneSummary
	e.want(e.agent("POST", path+"/restore", tok.Secret, nil), 200).json(t, &back)
	if back.TrashedAt != nil || back.Version != made.Version || back.Title != made.Title {
		t.Fatalf("restored = %+v, made = %+v", back, made)
	}
	var again sceneRead
	e.want(e.agent("GET", path, tok.Secret, nil), 200).json(t, &again)
	if again.Code != made.Code || again.Version != made.Version {
		t.Errorf("after the trash the drawing says %q v%d, was %q v%d", again.Code, again.Version, made.Code, made.Version)
	}
	e.want(e.agent("POST", path+"/restore", tok.Secret, nil), 409)

	// For good: first to the trash, then out.
	e.want(e.agent("DELETE", path, tok.Secret, nil), 200)
	var gone purged
	e.want(e.agent("DELETE", "/api/v1/trash/"+made.ID, tok.Secret, nil), 200).json(t, &gone)
	if gone.ID != made.ID || !gone.Deleted || exists(t, made.ID) {
		t.Fatalf("purged = %+v, row there: %v", gone, exists(t, made.ID))
	}
	if hasScene(e.inTrash(tok.Secret), made.ID) {
		t.Error("a drawing deleted for good is still in the trash")
	}
	// There is no way back, and nothing to say it twice.
	e.want(e.agent("POST", path+"/restore", tok.Secret, nil), 404)
	e.want(e.agent("DELETE", "/api/v1/trash/"+made.ID, tok.Secret, nil), 404)
}

// The same, as an agent over MCP, with the official client.
func TestTrashRestoreAndDeleteOverMCP(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write", "delete")
	s, tools := e.tools(tok.Secret)
	for _, name := range []string{"trash_scene", "restore_scene", "delete_scene"} {
		if tools[name] == nil {
			t.Fatalf("a token with write and delete is not offered %s: %v", name, keys(tools))
		}
	}
	made := e.create(tok, diagram)
	args := map[string]any{"id": made.ID}

	if text, failed := e.call(s, "delete_scene", args, nil); !failed || !strings.Contains(text, "only a drawing already in the trash") {
		t.Errorf("delete_scene out of the trash: failed=%v %q", failed, text)
	}
	if !exists(t, made.ID) {
		t.Fatal("delete_scene took a drawing that was not in the trash")
	}
	var trashed sceneSummary
	if text, failed := e.call(s, "trash_scene", args, &trashed); failed || trashed.ID != made.ID || trashed.TrashedAt == nil {
		t.Fatalf("trash_scene: %v %q %+v", failed, text, trashed)
	}
	var listed listScenesOut
	e.call(s, "list_scenes", map[string]any{"trash": true}, &listed)
	if !hasScene(listed.Scenes, made.ID) {
		t.Errorf("list_scenes with trash does not list it: %+v", listed)
	}
	e.call(s, "list_scenes", nil, &listed)
	if hasScene(listed.Scenes, made.ID) {
		t.Error("list_scenes without trash lists a drawing of the trash")
	}
	if _, failed := e.call(s, "trash_scene", args, nil); !failed {
		t.Error("trashing a drawing that is in the trash worked")
	}
	var back sceneSummary
	if text, failed := e.call(s, "restore_scene", args, &back); failed || back.TrashedAt != nil || back.Version != made.Version {
		t.Fatalf("restore_scene: %v %q %+v", failed, text, back)
	}
	if _, failed := e.call(s, "restore_scene", args, nil); !failed {
		t.Error("restoring a drawing that is not in the trash worked")
	}
	e.call(s, "trash_scene", args, nil)
	var gone purged
	if text, failed := e.call(s, "delete_scene", args, &gone); failed || !gone.Deleted || gone.ID != made.ID {
		t.Fatalf("delete_scene: %v %q %+v", failed, text, gone)
	}
	if exists(t, made.ID) {
		t.Error("the row is still there")
	}
	if _, failed := e.call(s, "restore_scene", args, nil); !failed {
		t.Error("a drawing deleted for good was restored")
	}
}

// What a token needs, and what the person still has to be: write and an editor for the
// trash, and its own scope, plus being the maker of the drawing or an admin, for deleting.
func TestTrashNeedsItsScopeAndRole(t *testing.T) {
	e := setup(t)
	reader := e.token(editor, "read")
	writer := e.token(editor, "read", "write")
	owner := e.token(editor, "read", "write", "delete")
	made := e.create(owner, diagram)
	id := made.ID
	trash, restore, purge := "/api/v1/scenes/"+id, "/api/v1/scenes/"+id+"/restore", "/api/v1/trash/"+id

	// A token that only reads, or comments, can do none of it.
	for _, secret := range []string{reader.Secret, e.token(editor, "comment").Secret} {
		e.want(e.agent("DELETE", trash, secret, nil), 403)
		e.want(e.agent("POST", restore, secret, nil), 403)
		e.want(e.agent("DELETE", purge, secret, nil), 403)
	}
	if !hasScene(e.liveList(owner.Secret), id) {
		t.Fatal("a refused call trashed the drawing")
	}
	// Write is enough for the way back, and not for the way out.
	e.want(e.agent("DELETE", trash, writer.Secret, nil), 200)
	e.want(e.agent("DELETE", purge, writer.Secret, nil), 403)
	if !exists(t, id) {
		t.Fatal("a token with write, and no delete, deleted for good")
	}
	// Not even an admin, with write, and the drawing in the trash.
	boss := e.token(admin, "read", "write", "comment")
	e.want(e.agent("DELETE", purge, boss.Secret, nil), 403)
	s, tools := e.tools(boss.Secret)
	if tools["delete_scene"] != nil || tools["trash_scene"] == nil || tools["restore_scene"] == nil {
		t.Errorf("an admin with write and no delete is offered %v", keys(tools))
	}
	// Asked for by name anyway, it is not there.
	if res, err := s.CallTool(t.Context(), &mcp.CallToolParams{Name: "delete_scene", Arguments: map[string]any{"id": id}}); err == nil && !res.IsError {
		t.Errorf("delete_scene worked without the scope: %+v", res)
	}
	if !exists(t, id) {
		t.Fatal("an admin without the scope deleted for good")
	}
	// Only who made the drawing, or an admin, with the scope.
	stranger := e.token(other, "read", "write", "delete")
	e.want(e.agent("DELETE", purge, stranger.Secret, nil), 403)
	s, _ = e.tools(stranger.Secret)
	if _, failed := e.call(s, "delete_scene", map[string]any{"id": id}, nil); !failed {
		t.Error("somebody else's editor deleted the drawing over MCP")
	}
	if !exists(t, id) {
		t.Fatal("somebody who did not make the drawing deleted it for good")
	}
	// The trash is for any editor, as on the screen.
	e.want(e.agent("POST", restore, stranger.Secret, nil), 200)
	e.want(e.agent("DELETE", trash, stranger.Secret, nil), 200)
	// An admin with the scope may.
	chief := e.token(admin, "read", "write", "delete")
	e.want(e.agent("DELETE", purge, chief.Secret, nil), 200)
	if exists(t, id) {
		t.Fatal("an admin with delete could not delete")
	}

	// The role of now counts: who went down to viewer loses the trash and the deleting, with the same token.
	again := e.create(owner, "a\n").ID
	e.want(e.do("PATCH", "/api/users/"+owner.Token.UserID, admin, map[string]string{"role": "viewer"}), 204)
	e.want(e.agent("DELETE", "/api/v1/scenes/"+again, owner.Secret, nil), 403)
	e.want(e.agent("DELETE", "/api/v1/trash/"+again, owner.Secret, nil), 403)
	if !exists(t, again) {
		t.Fatal("a viewer trashed or deleted")
	}
	// A viewer cannot be given the scope in the first place.
	e.want(e.do("POST", "/api/tokens", editor, map[string]any{"scopes": []string{"delete"}}), 403)
}

// delete is handed out on purpose: a token or a connection that was made without it does not
// have it, and a person who is offered it has to tick it.
func TestTheDeleteScopeIsNeverGivenByItself(t *testing.T) {
	e := setup(t)
	// A token made as before: the three scopes there were.
	old := e.token(editor, "read", "write", "comment")
	var who me
	e.want(e.agent("GET", "/api/v1/me", old.Secret, nil), 200).json(t, &who)
	if slices.Contains(who.Token.Scopes, "delete") || strings.Join(who.Token.Scopes, " ") != "comment read write" {
		t.Fatalf("an old token holds %v", who.Token.Scopes)
	}
	// A token row as it was written before the scope existed.
	e.sql(`UPDATE api_tokens SET scopes = ARRAY['read','write','comment'] WHERE id = $1`, old.Token.ID)
	id := e.create(old, "a\n").ID
	e.want(e.agent("DELETE", "/api/v1/scenes/"+id, old.Secret, nil), 200)
	e.want(e.agent("DELETE", "/api/v1/trash/"+id, old.Secret, nil), 403)
	if !exists(t, id) {
		t.Fatal("a token made before the scope deleted for good")
	}
	// Asked for, a token has it; an unknown scope is still refused.
	var made tokenResp
	e.want(e.do("POST", "/api/tokens", editor, map[string]any{"name": "apaga", "scopes": []string{"read", "delete"}}), 201).json(t, &made)
	if !slices.Contains(made.Token.Scopes, "delete") {
		t.Errorf("a token made with delete holds %v", made.Token.Scopes)
	}
	e.want(e.do("POST", "/api/tokens", editor, map[string]any{"scopes": []string{"destroy"}}), 400)

	// By OAuth: a client that does not ask for it is not offered it, and one that asks for
	// everything is offered it and gets it only if the person ticks it.
	c := e.register("Agente", callback)
	var shown struct {
		Scopes     []string `json:"scopes"`
		Workspaces []struct {
			Scopes []string `json:"scopes"`
		} `json:"workspaces"`
	}
	oldAsk := request(c)
	oldAsk.Scope = "read write comment"
	e.want(e.do("GET", "/api/oauth/request?"+queryOf(oldAsk), editor, nil), 200).json(t, &shown)
	if slices.Contains(shown.Scopes, "delete") {
		t.Errorf("a client that asked for three scopes is offered %v", shown.Scopes)
	}
	e.want(e.consent(editor, "oute", oldAsk, "read", "delete"), 400)

	all := request(c) // no scope: all there are
	e.want(e.do("GET", "/api/oauth/request?"+queryOf(all), editor, nil), 200).json(t, &shown)
	if !slices.Contains(shown.Scopes, "delete") || !slices.Contains(shown.Workspaces[0].Scopes, "delete") {
		t.Errorf("a client that asked for all is offered %v", shown.Scopes)
	}
	code := e.codeOf(e.consent(editor, "oute", all, "read", "write"))
	conn := connection{Client: c}
	e.want(e.form("/api/public/oauth/token", "grant_type", "authorization_code", "code", code, "client_id", c,
		"redirect_uri", callback, "code_verifier", verifier), 200).json(t, &conn)
	if strings.Contains(conn.Scope, "delete") {
		t.Errorf("a connection nobody ticked delete for holds %q", conn.Scope)
	}
	e.want(e.agent("DELETE", "/api/v1/trash/"+id, conn.Access, nil), 403)
	// And a renewal keeps what it had.
	var renewed connection
	e.want(e.refresh(conn), 200).json(t, &renewed)
	if strings.Contains(renewed.Scope, "delete") {
		t.Errorf("a renewal gave %q", renewed.Scope)
	}
	// Ticked, it is there.
	ticked := e.connect(editor, "oute", "read", "write", "delete")
	if !strings.Contains(ticked.Scope, "delete") {
		t.Fatalf("a connection with delete ticked holds %q", ticked.Scope)
	}
	e.want(e.agent("DELETE", "/api/v1/trash/"+id, ticked.Access, nil), 200)
}

// Each of the three leaves the line the screen leaves, with the person of the token as the
// author and where it came from, and what is refused leaves none.
func TestTheTrashByAnAgentIsInTheTrail(t *testing.T) {
	e := setup(t)
	conn := testConn(t)
	tok := e.token(editor, "read", "write", "delete")
	id := e.create(tok, diagram).ID
	line := func(action string) int {
		return countRows(t, conn, "audit_events", `WHERE action = $1 AND target_kind = 'scene' AND target_id = $2
			AND actor_id = (SELECT id FROM users WHERE email = $3) AND detail->>'via' = 'api' AND detail->>'token' = $4 AND host(ip) = '127.0.0.1'`,
			action, id, editor, tok.Token.ID)
	}
	total := func() int { return countRows(t, conn, "audit_events", "WHERE target_id = $1", id) }

	// Refused, or nothing to do: no line.
	e.want(e.agent("POST", "/api/v1/scenes/"+id+"/restore", tok.Secret, nil), 409)
	e.want(e.agent("DELETE", "/api/v1/trash/"+id, tok.Secret, nil), 409)
	e.want(e.agent("DELETE", "/api/v1/trash/"+id, e.token(other, "read", "write", "delete").Secret, nil), 403)
	if total() != 0 {
		t.Fatalf("what was refused left %d lines", total())
	}

	s, _ := e.tools(tok.Secret)
	e.want(e.agent("DELETE", "/api/v1/scenes/"+id, tok.Secret, nil), 200)
	e.want(e.agent("POST", "/api/v1/scenes/"+id+"/restore", tok.Secret, nil), 200)
	e.call(s, "trash_scene", map[string]any{"id": id}, nil)
	e.call(s, "delete_scene", map[string]any{"id": id}, nil)
	for action, n := range map[string]int{"scene.trashed": 2, "scene.restored": 1, "scene.purged": 1} {
		if got := line(action); got != n {
			t.Errorf("%s: %d lines, want %d", action, got, n)
		}
	}
	if total() != 4 {
		t.Errorf("%d lines for the drawing, want 4", total())
	}
	// The admin reads them where the screen reads its own, with the same actions.
	var actions []string
	for _, ev := range e.audit("/api/audit", admin).Events {
		if ev.TargetID == id {
			actions = append(actions, ev.Action)
			if ev.ActorEmail != editor {
				t.Errorf("%s by %q, want the person of the token", ev.Action, ev.ActorEmail)
			}
		}
	}
	slices.Sort(actions)
	if strings.Join(actions, " ") != "scene.purged scene.restored scene.trashed scene.trashed" {
		t.Errorf("the trail says %v", actions)
	}
	// The calls of the token are in its own record too.
	var calls []store.APICall
	e.want(e.do("GET", "/api/tokens/calls", editor, nil), 200).json(t, &calls)
	seen := map[string]bool{}
	for _, c := range calls {
		seen[c.Method+" "+c.Route+" "+c.Tool] = true
	}
	for _, want := range []string{"DELETE /api/v1/scenes/{id} ", "POST /api/v1/scenes/{id}/restore ", "DELETE /api/v1/trash/{id} ", "POST /mcp delete_scene", "POST /mcp trash_scene"} {
		if !seen[want] {
			t.Errorf("no %q in the record of calls: %v", want, keys(seen))
		}
	}
}

// What an agent sends where an id goes: nothing is deleted, trashed or restored, and the
// answer is the one of a drawing that does not exist.
func TestTrashWithHostileIds(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write", "delete")
	made := e.create(tok, diagram)
	e.want(e.agent("DELETE", "/api/v1/scenes/"+made.ID, tok.Secret, nil), 200)
	s, _ := e.tools(tok.Secret)
	// Each id is tried against three routes and three tools: the limit of the token is not what is under test.
	e.srv.agentLimit = newLimiter(100000, 100000)
	for _, id := range []string{"' OR 1=1 --", "%00", "../" + made.ID, made.ID + "/../" + made.ID, strings.Repeat("a", 5000), "*", "00000000-0000-4000-8000-000000000000"} {
		for _, r := range []resp{
			e.agent("DELETE", "/api/v1/scenes/"+escapePath(id), tok.Secret, nil),
			e.agent("POST", "/api/v1/scenes/"+escapePath(id)+"/restore", tok.Secret, nil),
			e.agent("DELETE", "/api/v1/trash/"+escapePath(id), tok.Secret, nil),
		} {
			if r.status != 404 && r.status != 400 {
				t.Errorf("id %.30q answered %d %.100s", id, r.status, r.body)
			}
		}
		for _, name := range []string{"trash_scene", "restore_scene", "delete_scene"} {
			if _, failed := e.call(s, name, map[string]any{"id": id}, nil); !failed {
				t.Errorf("%s with id %.30q worked", name, id)
			}
		}
	}
	if !exists(t, made.ID) || !hasScene(e.inTrash(tok.Secret), made.ID) {
		t.Fatal("a hostile id touched the drawing")
	}
	// The body of a call is not read: nothing in it can say which drawing, or "permanent".
	e.want(e.agent("POST", "/api/v1/scenes/"+made.ID+"/restore", tok.Secret, map[string]any{"id": store.NewID(), "permanent": true}), 200)
	if !exists(t, made.ID) || hasScene(e.inTrash(tok.Secret), made.ID) {
		t.Fatal("a body changed what a restore does")
	}
	// ?permanent=1 is the screen's: here it does not turn a trash into a deletion.
	e.want(e.agent("DELETE", "/api/v1/scenes/"+made.ID+"?permanent=1", tok.Secret, nil), 200)
	if !exists(t, made.ID) {
		t.Fatal("?permanent=1 on the trash route deleted for good")
	}
}

// escapePath keeps a hostile id one path segment, as a client would send it.
func escapePath(id string) string {
	return strings.NewReplacer("/", "%2F", "%00", "%00", "?", "%3F", "#", "%23", " ", "%20", "'", "%27").Replace(id)
}

// safeBuffer is a log sink the server writes to from its handlers while the test reads it.
type safeBuffer struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (w *safeBuffer) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.b.Write(p)
}

func (w *safeBuffer) String() string {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.b.String()
}

// When the line of the trail cannot be written, what the agent did stays done and the
// answer is the same as always; the failure is in the log, with the action, the token and
// the drawing, so someone can find what the trail is missing.
func TestAFailedTrailLineDoesNotUndoWhatTheAgentDid(t *testing.T) {
	e := setup(t)
	conn := testConn(t)
	var logs safeBuffer
	e.srv.log = slog.New(slog.NewTextHandler(io.Writer(&logs), nil))
	tok := e.token(editor, "read", "write", "delete")
	id := e.create(tok, diagram).ID

	// The database refuses every line of the trail from here on. The function outlives the
	// tables setup drops, so a run that was killed leaves it in the schema: drop it first.
	drop := func() {
		if _, err := conn.Exec(context.Background(), `DROP FUNCTION IF EXISTS refuse_audit() CASCADE`); err != nil {
			t.Error(err)
		}
	}
	drop()
	t.Cleanup(drop)
	for _, q := range []string{
		`CREATE FUNCTION refuse_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'trail down'; END $$`,
		`CREATE TRIGGER refuse_audit BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION refuse_audit()`,
	} {
		if _, err := conn.Exec(context.Background(), q); err != nil {
			t.Fatal(err)
		}
	}
	e.want(e.agent("DELETE", "/api/v1/scenes/"+id, tok.Secret, nil), 200)
	if hasScene(e.liveList(tok.Secret), id) || !hasScene(e.inTrash(tok.Secret), id) {
		t.Fatal("the drawing is not in the trash")
	}
	e.want(e.agent("POST", "/api/v1/scenes/"+id+"/restore", tok.Secret, nil), 200)
	s, _ := e.tools(tok.Secret)
	e.call(s, "trash_scene", map[string]any{"id": id}, nil)
	e.call(s, "delete_scene", map[string]any{"id": id}, nil)
	if exists(t, id) {
		t.Fatal("the drawing is still there after delete_scene")
	}
	if n := countRows(t, conn, "audit_events", "WHERE target_id = $1", id); n != 0 {
		t.Fatalf("%d lines in the trail, want none: the database refused them", n)
	}
	out := logs.String()
	for _, want := range []string{"audit", "scene.trashed", "scene.restored", "scene.purged", "target=" + id, "token=" + tok.Token.ID, "trail down"} {
		if !strings.Contains(out, want) {
			t.Errorf("the log has no %q:\n%s", want, out)
		}
	}
}
