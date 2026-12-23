package server

import (
	"bytes"
	"context"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/renatobardi/oute-draw/internal/store"
)

func openSignup(t *testing.T) *env {
	t.Helper()
	e := setup(t)
	// The people of the first workspace came in while signup was closed.
	e.want(e.do("GET", "/api/me", admin, nil), 200)
	e.want(e.do("GET", "/api/me", editor, nil), 200)
	e.srv.cfg.Signup, e.srv.cfg.MaxWorkspaces = "open", 3
	e.srv.forgetUsers()
	// The pace is its own test; the others are not about it.
	e.srv.spaceLimit = newLimiter(6000, 1000)
	e.srv.spaceIPLimit = newLimiter(6000, 1000)
	return e
}

func (e *env) createSpace(email, name, slug string) resp {
	e.t.Helper()
	return e.do("POST", "/api/workspaces", email, map[string]string{"name": name, "slug": slug})
}

// Where the deployment chooses its people, nobody creates a workspace.
func TestCreatingAWorkspaceNeedsOpenSignup(t *testing.T) {
	e := setup(t)
	for _, who := range []string{admin, editor} {
		if r := e.createSpace(who, "Acme", "acme"); r.status != http.StatusForbidden {
			t.Errorf("creating a workspace as %s with signup closed = %d, want 403", who, r.status)
		}
	}
	if r := e.createSpace("", "Acme", "acme"); r.status != http.StatusUnauthorized {
		t.Errorf("creating a workspace without signing in = %d, want 401", r.status)
	}
	if n := countRows(t, testConn(t), "workspaces", ""); n != 1 {
		t.Errorf("%d workspaces, want only the first", n)
	}
}

// With signup open: whoever signs in creates a workspace, owns it, works in it, and
// nobody else is in it.
func TestSomebodyCreatesAWorkspaceAndOwnsIt(t *testing.T) {
	e := openSignup(t)
	var made store.MemberWorkspace
	e.want(e.createSpace(alice, "  Acme   Indústria ", "acme"), 201).json(t, &made)
	if made.Slug != "acme" || made.Name != "Acme Indústria" || made.Role != "owner" || made.Status != "active" {
		t.Fatalf("created %+v", made)
	}
	var me struct{ Workspaces []store.MemberWorkspace }
	e.want(e.do("GET", "/api/me", alice, nil), 200).json(t, &me)
	found := false
	for _, w := range me.Workspaces {
		found = found || (w.ID == made.ID && w.Role == "owner")
	}
	if !found {
		t.Errorf("/api/me does not list the workspace she made: %+v", me.Workspaces)
	}
	var scene struct{ ID string }
	e.want(e.do("POST", "/api/w/acme/scenes", alice, map[string]any{"title": "Primeiro"}), 201).json(t, &scene)
	e.want(e.do("GET", "/api/w/acme/scenes/"+scene.ID, alice, nil), 200)
	if n := countRows(t, testConn(t), "scenes", "WHERE id = $1 AND workspace_id = $2", scene.ID, made.ID); n != 1 {
		t.Error("the drawing is not in the workspace she made")
	}
	// Nobody else is in it: not the admin of the first workspace, not another newcomer.
	for _, who := range []string{admin, bob} {
		for _, path := range []string{"/api/w/acme/scenes", "/api/w/acme/scenes/" + scene.ID, "/api/w/acme/users"} {
			if r := e.do("GET", path, who, nil); r.status != http.StatusNotFound {
				t.Errorf("GET %s as %s = %d, want 404", path, who, r.status)
			}
		}
	}
	// And the drawing is not in the first workspace's list.
	if r := e.want(e.do("GET", "/api/scenes", admin, nil), 200); bytes.Contains(r.body, []byte(scene.ID)) {
		t.Error("the first workspace lists a drawing of the new one")
	}
	// The address is taken now, for her and for anyone.
	for _, who := range []string{alice, bob} {
		if r := e.createSpace(who, "Outra", "acme"); r.status != http.StatusConflict {
			t.Errorf("the same address again, as %s = %d, want 409", who, r.status)
		}
	}
}

func TestHostileWorkspaceNamesAndAddresses(t *testing.T) {
	e := openSignup(t)
	slugs := map[string]string{
		"vazio": "", "curto": "ab", "longo": strings.Repeat("a", 41), "maiúscula": "Acme", "hífen na ponta": "acme-",
		"barra": "ac/me", "sobe diretório": "../oute", "espaço": "ac me", "acento": "ação", "cirílico": "аcme",
		"quebra de linha": "acme\n", "byte nulo": "acme\x00", "reservado api": "api", "reservado admin": "admin",
		"reservado login": "login", "reservado new": "new", "sql": "a'; drop table workspaces;--", "html": "<script>",
		"enorme": strings.Repeat("a", 1<<16), "percent": "ac%2fme",
	}
	for what, slug := range slugs {
		if r := e.createSpace(alice, "Acme", slug); r.status != http.StatusBadRequest {
			t.Errorf("address %s (%.30q) = %d, want 400", what, slug, r.status)
		}
	}
	names := map[string]string{
		"vazio": "", "só espaços": "   \t ", "longo": strings.Repeat("n", 81), "controle": "Ac\x07me", "quebra de linha no meio": "Ac\x00me",
	}
	for what, name := range names {
		if r := e.createSpace(alice, name, "acme"); r.status != http.StatusBadRequest {
			t.Errorf("name %s = %d, want 400", what, r.status)
		}
	}
	// A body that is not what is expected, or too big to be a name and an address.
	for what, body := range map[string]any{
		"lista": []byte(`[]`), "texto": []byte(`"acme"`), "lixo": []byte(`{`), "números": []byte(`{"name":1,"slug":2}`),
		"grande": []byte(`{"name":"` + strings.Repeat("n", 8<<10) + `","slug":"acme"}`),
	} {
		if r := e.do("POST", "/api/workspaces", alice, body); r.status != http.StatusBadRequest {
			t.Errorf("body %s = %d, want 400", what, r.status)
		}
	}
	if n := countRows(t, testConn(t), "workspaces", ""); n != 1 {
		t.Fatalf("%d workspaces after only hostile requests, want only the first", n)
	}
	// A name with markup is kept as the text it is, and comes back as JSON, not as a page.
	r := e.want(e.createSpace(alice, `<img src=x onerror=alert(1)>`, "acme"), 201)
	if ct := r.header.Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
		t.Errorf("the answer is %q, want JSON", ct)
	}
	if bytes.Contains(r.body, []byte("<img")) {
		t.Errorf("the answer carries the markup unescaped: %s", r.body)
	}
}

// One account owns at most MaxWorkspaces, also when it asks for many at once; and many
// people asking for the same address at once get it once.
func TestWorkspaceLimitAndRaces(t *testing.T) {
	e := openSignup(t)
	var wg sync.WaitGroup
	status := make([]int, 12)
	for i := range status {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			status[i] = e.createSpace(alice, "Acme", fmt.Sprintf("acme-%d", i)).status
		}(i)
	}
	wg.Wait()
	made, refused := 0, 0
	for _, s := range status {
		switch s {
		case http.StatusCreated:
			made++
		case http.StatusForbidden:
			refused++
		default:
			t.Errorf("a request answered %d", s)
		}
	}
	conn := testConn(t)
	owned := countRows(t, conn, "memberships", "WHERE role = 'owner' AND user_id = (SELECT id FROM users WHERE email = $1)", alice)
	if made != 3 || refused != 9 || owned != 3 {
		t.Errorf("12 at once: %d created, %d refused, %d owned; want 3, 9 and 3", made, refused, owned)
	}
	if r := e.createSpace(alice, "Mais uma", "mais-uma"); r.status != http.StatusForbidden {
		t.Errorf("one more than the limit = %d, want 403", r.status)
	}
	// A workspace that is going no longer counts.
	e.sql(`UPDATE workspaces SET status = 'deleting', deleting_at = now() WHERE slug = (SELECT slug FROM workspaces WHERE slug LIKE 'acme-%' LIMIT 1)`)
	e.want(e.createSpace(alice, "No lugar", "no-lugar"), 201)

	// The same address, by ten people at once.
	people := make([]string, 10)
	for i := range people {
		people[i] = fmt.Sprintf("pessoa%d@exemplo.test", i)
		e.want(e.do("GET", "/api/me", people[i], nil), 200)
	}
	won := 0
	var mu sync.Mutex
	for _, who := range people {
		wg.Add(1)
		go func(who string) {
			defer wg.Done()
			r := e.createSpace(who, "Disputado", "disputado")
			mu.Lock()
			defer mu.Unlock()
			switch r.status {
			case http.StatusCreated:
				won++
			case http.StatusConflict:
			default:
				t.Errorf("%s got %d", who, r.status)
			}
		}(who)
	}
	wg.Wait()
	if won != 1 || countRows(t, conn, "workspaces", "WHERE slug = 'disputado'") != 1 || countRows(t, conn, "memberships", "WHERE workspace_id = (SELECT id FROM workspaces WHERE slug = 'disputado')") != 1 {
		t.Errorf("ten people asked for one address: %d won", won)
	}
}

// On top of the limit, a pace: an account that asks too fast waits.
func TestWorkspaceCreationHasAPace(t *testing.T) {
	e := openSignup(t)
	e.srv.cfg.MaxWorkspaces = 100
	now := time.Now()
	e.srv.spaceLimit = newLimiter(workspacesPerMinute, workspacesBurst)
	e.srv.spaceLimit.now = func() time.Time { return now }
	for i := 0; i < workspacesBurst; i++ {
		e.want(e.createSpace(alice, "Acme", fmt.Sprintf("acme-%d", i)), 201)
	}
	r := e.createSpace(alice, "Acme", "acme-a-mais")
	if r.status != http.StatusTooManyRequests || r.header.Get("Retry-After") == "" {
		t.Fatalf("past the pace = %d (Retry-After %q), want 429", r.status, r.header.Get("Retry-After"))
	}
	// Hostile requests spend the allowance too: the pace is counted before the body is read.
	if r := e.createSpace(alice, "", "!"); r.status != http.StatusTooManyRequests {
		t.Errorf("a bad request past the pace = %d, want 429", r.status)
	}
	// Another account is not held back by hers, and she is let through after the wait.
	e.want(e.createSpace(bob, "Do Bob", "do-bob"), 201)
	now = now.Add(61 * time.Second)
	e.want(e.createSpace(alice, "Acme", "acme-depois"), 201)
}

// One address does not make workspaces without end by changing accounts, and what the
// visitor writes in the header does not change the address.
func TestWorkspaceCreationHasAPaceByAddress(t *testing.T) {
	e := openSignup(t)
	e.srv.cfg.TrustedProxies = 1
	now := time.Now()
	e.srv.spaceIPLimit = newHourlyLimiter(workspacesPerIPHour, workspacesPerIPBurst)
	e.srv.spaceIPLimit.now = func() time.Time { return now }
	create := func(n int, from string) resp {
		who := fmt.Sprintf("conta-%d@exemplo.test", n)
		return e.do("POST", "/api/workspaces", who, map[string]string{"name": "X", "slug": fmt.Sprintf("espaco-%d", n)}, "X-Forwarded-For", from)
	}
	for i := range workspacesPerIPBurst {
		e.want(create(i, fmt.Sprintf("198.51.100.%d, 203.0.113.9", i)), 201)
	}
	if r := create(900, "198.51.100.200, 203.0.113.9"); r.status != http.StatusTooManyRequests || r.header.Get("Retry-After") == "" {
		t.Fatalf("past the pace of the address = %d (Retry-After %q), want 429", r.status, r.header.Get("Retry-After"))
	}
	e.want(create(901, "203.0.113.10"), 201)
	now = now.Add(time.Hour)
	e.want(create(902, "203.0.113.9"), 201)
}

// With signup closed, signing in is what makes a person a member of the first workspace,
// now by the app's own hand. With it open, signing in makes nobody a member of anything.
func TestWhoSignsInIsAMemberOnlyWhereSignupIsClosed(t *testing.T) {
	e := setup(t)
	var me struct {
		User       store.User
		Workspaces []store.MemberWorkspace
	}
	e.want(e.do("GET", "/api/me", "nova@oute.pro", nil), 200).json(t, &me)
	if len(me.Workspaces) != 1 || me.Workspaces[0].Role != "editor" {
		t.Errorf("signup closed: the newcomer is in %+v, want the first workspace as editor", me.Workspaces)
	}
	e.want(e.do("GET", "/api/scenes", "nova@oute.pro", nil), 200)
	// Signing in again changes nothing: it does not undo a role given since, and it does
	// not bring back who was taken out of the workspace.
	e.sql(`UPDATE memberships SET role = 'viewer' WHERE user_id = $1`, me.User.ID)
	e.srv.forgetUsers()
	e.want(e.do("GET", "/api/me", "nova@oute.pro", nil), 200).json(t, &me)
	if me.Workspaces[0].Role != "viewer" {
		t.Errorf("signing in again made the viewer %q", me.Workspaces[0].Role)
	}
	e.sql(`DELETE FROM memberships WHERE user_id = $1`, me.User.ID)
	e.srv.forgetUsers()
	e.want(e.do("GET", "/api/me", "nova@oute.pro", nil), 200).json(t, &me)
	if len(me.Workspaces) != 0 {
		t.Errorf("signing in again brought back who was taken out: %+v", me.Workspaces)
	}
	e.want(e.do("GET", "/api/scenes", "nova@oute.pro", nil), 404)

	e.srv.cfg.Signup = "open"
	e.srv.forgetUsers()
	e.want(e.do("GET", "/api/me", "estranho@exemplo.test", nil), 200).json(t, &me)
	if len(me.Workspaces) != 0 || me.User.Role != "" {
		t.Errorf("signup open: the newcomer is in %+v with role %q, want nowhere", me.Workspaces, me.User.Role)
	}
	for _, path := range []string{"/api/scenes", "/api/users", "/api/collections", "/api/w/oute/scenes", "/api/icons", "/api/team-style"} {
		if r := e.do("GET", path, "estranho@exemplo.test", nil); r.status != http.StatusNotFound {
			t.Errorf("GET %s as somebody who only signed in = %d, want 404", path, r.status)
		}
	}
}

// The database no longer makes a member of whoever is created: a person written by any
// other hand than the app's sign-in (a script, an import) is in no workspace.
func TestThePersonCreatedIsNotAMemberByTheDatabase(t *testing.T) {
	e := setup(t)
	conn := testConn(t)
	e.sql(`INSERT INTO users (id, email, name, role) VALUES (gen_random_uuid(), 'direto@exemplo.test', 'Direto', 'admin')`)
	if n := countRows(t, conn, "memberships", "WHERE user_id = (SELECT id FROM users WHERE email = 'direto@exemplo.test')"); n != 0 {
		t.Errorf("a person written straight into the table has %d memberships, want none", n)
	}
	// Nor does it copy users.role, which nobody reads any more (#274, step 3).
	e.want(e.do("GET", "/api/me", "membro@oute.pro", nil), 200)
	e.sql(`UPDATE users SET role = 'admin' WHERE email = 'membro@oute.pro'`)
	if n := countRows(t, conn, "memberships", "WHERE role = 'editor' AND user_id = (SELECT id FROM users WHERE email = 'membro@oute.pro')"); n != 1 {
		t.Error("a change of users.role changed the membership")
	}
	e.srv.forgetUsers()
	e.want(e.do("PATCH", "/api/users/"+store.NewID(), "membro@oute.pro", map[string]string{"role": "viewer"}), 403)
}

// The admins the deployment configures are admins of the first workspace on every sign-in,
// whatever role the membership had, and only while they are in it.
func TestAConfiguredAdminIsAdminOnEverySignIn(t *testing.T) {
	e := setup(t)
	conn := testConn(t)
	role := func(email string) (r string) {
		t.Helper()
		if err := conn.QueryRow(context.Background(), `SELECT coalesce(max(m.role), '') FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.email = $1`, email).Scan(&r); err != nil {
			t.Fatal(err)
		}
		return r
	}
	const late = "tarde@oute.pro"
	e.want(e.do("GET", "/api/me", admin, nil), 200)
	e.want(e.do("GET", "/api/me", late, nil), 200)
	if role(admin) != "owner" || role(late) != "editor" {
		t.Fatalf("at first: %q and %q, want owner and editor", role(admin), role(late))
	}
	e.srv.cfg.AdminEmails[late] = true
	signIn := func(want string) {
		t.Helper()
		e.srv.forgetUsers()
		e.want(e.do("GET", "/api/me", late, nil), 200)
		if got := role(late); got != want {
			t.Errorf("after signing in: %q, want %q", got, want)
		}
	}
	signIn("admin")
	e.sql(`UPDATE memberships SET role = 'viewer' WHERE user_id = (SELECT id FROM users WHERE email = $1)`, late)
	signIn("admin")
	e.sql(`UPDATE memberships SET role = 'owner' WHERE user_id = (SELECT id FROM users WHERE email = $1)`, late)
	signIn("owner") // an owner is not brought down to admin
	e.sql(`UPDATE memberships SET role = 'editor'`)
	signIn("owner") // nobody owned it
	e.sql(`DELETE FROM memberships WHERE user_id = (SELECT id FROM users WHERE email = $1)`, late)
	signIn("") // taken out, stays out
}
