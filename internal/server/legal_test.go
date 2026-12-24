package server

import (
	"bytes"
	"context"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"os"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/renatobardi/oute-draw/internal/legal"
	"github.com/renatobardi/oute-draw/internal/store"
)

func legalDocs(t *testing.T, version string) *legal.Documents {
	t.Helper()
	d, err := legal.New(legal.Settings{Version: version, Controller: "Empresa de Teste", Privacy: "privacidade@exemplo.test",
		Providers: "hospedagem=Casa Teste; backup=Cofre Teste", Backup: "7/396"}, legal.Facts{})
	if err != nil {
		t.Fatal(err)
	}
	return d
}

const needsAcceptance = `"code":"legal_acceptance_required"`

func (e *env) acceptTerms(email, version string) resp {
	e.t.Helper()
	return e.do("POST", "/api/legal/accept", email, map[string]string{"version": version})
}

// Off, as it is born: the pages and the file are 404, and nothing is said or asked.
func TestLegalOffChangesNothing(t *testing.T) {
	e := setup(t)
	for _, p := range []string{"/privacidade", "/termos", "/.well-known/security.txt"} {
		e.want(e.do("GET", p, "", nil), 404)
	}
	if r := e.want(e.do("GET", "/api/me", editor, nil), 200); bytes.Contains(r.body, []byte(`"legal"`)) {
		t.Errorf("/api/me speaks of terms that are off: %s", r.body)
	}
	e.want(e.do("GET", "/api/scenes", editor, nil), 200)
	e.want(e.acceptTerms(editor, "2026-12-23"), 404)
	if r := e.want(e.do("GET", "/api/account/export", editor, nil), 200); bytes.Contains(r.body, []byte("acceptances")) {
		t.Error("the export speaks of acceptances that are not there")
	}
	if r := e.do("GET", "/", "", nil); bytes.Contains(r.body, []byte("draw-legal")) {
		t.Error("the page carries the mark of documents that are off")
	}
}

// On: whoever has no login reads them, under their own policy, and nothing the request
// brings comes back in the answer.
func TestLegalPagesTakeNothingFromTheRequest(t *testing.T) {
	e := setup(t)
	e.srv.cfg.Legal = legalDocs(t, "2026-12-23")
	e.srv.cfg.SecurityContact = "mailto:seguranca@exemplo.test"
	const evil = "hostil-9f3"
	for path, mark := range map[string]string{"/privacidade": "Versão de 23/12/2026", "/termos": "Versão de 23/12/2026", "/.well-known/security.txt": "Contact: mailto:seguranca@exemplo.test\n"} {
		plain := e.want(e.do("GET", path, "", nil), 200)
		if !strings.Contains(string(plain.body), mark) {
			t.Errorf("%s does not say %q", path, mark)
		}
		hostile := e.want(e.do("GET", path+"?x=<script>"+evil+"</script>&embed=1&version="+evil, "<b>"+evil+"@x.test", nil,
			"X-Forwarded-Host", evil+".test", "X-Forwarded-Proto", evil, "Referer", "https://"+evil+".test/", "Accept-Language", evil, "User-Agent", "<script>"+evil, "Cookie", "a="+evil, "Origin", "https://"+evil+".test"), 200)
		if !bytes.Equal(plain.body, hostile.body) && path != "/.well-known/security.txt" || bytes.Contains(hostile.body, []byte(evil)) {
			t.Errorf("%s changed with what the request brought", path)
		}
		for name, values := range hostile.header {
			if strings.Contains(strings.Join(values, " "), evil) {
				t.Errorf("%s: header %s carries what the request brought: %q", path, name, values)
			}
		}
		if hostile.header.Get("Set-Cookie") != "" {
			t.Errorf("%s sets a cookie", path)
		}
		// Only this address, and only to read.
		for _, method := range []string{"POST", "PUT", "DELETE", "PATCH"} {
			if r := e.do(method, path, "", map[string]string{"a": evil}); r.status != 405 || bytes.Contains(r.body, []byte(evil)) {
				t.Errorf("%s %s = %d %.80s", method, path, r.status, r.body)
			}
		}
		for _, near := range []string{path + "/", path + "/x", path + ".html", strings.ToUpper(path), path + "%2f..%2fapi%2fme", path + "%00"} {
			if r := e.do("GET", near, "", nil); bytes.Contains(r.body, []byte(mark)) || bytes.Contains(r.body, []byte(evil)) {
				t.Errorf("GET %s answered with the page (%d)", near, r.status)
			}
		}
	}
	for _, path := range []string{"/privacidade", "/termos"} {
		h := e.do("GET", path, "", nil).header
		if h.Get("Content-Security-Policy") != legal.PagePolicy || h.Get("Content-Security-Policy-Report-Only") != "" || h.Get("Content-Type") != "text/html; charset=utf-8" {
			t.Errorf("%s: headers %v", path, h)
		}
	}
	if ct := e.do("GET", "/.well-known/security.txt", "", nil).header.Get("Content-Type"); ct != "text/plain; charset=utf-8" {
		t.Errorf("security.txt is %s", ct)
	}
	e.want(e.do("HEAD", "/privacidade", "", nil), 200)
	if e.srv.cfg.SecurityContact = ""; e.do("GET", "/.well-known/security.txt", "", nil).status != 404 {
		t.Error("security.txt without a contact")
	}
}

func TestTheAppPageSaysTheDocumentsArePublished(t *testing.T) {
	s := &Server{}
	page := []byte("<html><head><title>x</title></head><body></body></html>")
	if got := s.legalMark(page); !bytes.Equal(got, page) {
		t.Errorf("off: %s", got)
	}
	s.cfg.Legal = legalDocs(t, "2026-12-23")
	if got := string(s.legalMark(page)); !strings.Contains(got, `<meta name="draw-legal" content="2026-12-23"></head>`) {
		t.Errorf("on: %s", got)
	}
}

// Every route the server registered, walked by the owner of the workspace: without the
// acceptance each one is refused with the same code, but the four that let a person see who
// they are, accept, and leave with their data. The list is the server's, so a new route is
// walked without anybody remembering to.
func TestNoRouteWithALoginAnswersBeforeTheAcceptance(t *testing.T) {
	e, a, b := twoTenants(t)
	e.srv.cfg.Legal = legalDocs(t, "2026-12-23")
	routes := append(append([]string{}, e.srv.routes...), e.srv.personal...)
	if len(e.srv.routes) < 60 || len(e.srv.personal) < 9 {
		t.Fatalf("%d and %d routes; the walk would prove little", len(e.srv.routes), len(e.srv.personal))
	}
	before := [2]map[string]string{snapshot(t, testConn(t), a), snapshot(t, testConn(t), b)}
	open := map[string]bool{}
	walk := func(pattern string, visit func(method, path string)) {
		method, path := fill(t, strings.Replace(pattern, "{slug}", "oute", 1), "oute", 1)
		visit(method, path)
		// The address from before workspaces is the same door.
		if strings.HasPrefix(path, "/api/w/oute/") {
			visit(method, strings.Replace(path, "/api/w/oute/", "/api/", 1))
		}
	}
	for _, pattern := range routes {
		if beforeAcceptance[pattern] {
			open[pattern] = true
			continue
		}
		walk(pattern, func(method, path string) {
			for _, p := range []string{path, path + "?permanent=1&check=1"} {
				if r := e.ask(method, p, alice, 1); r.status != http.StatusForbidden || !bytes.Contains(r.body, []byte(needsAcceptance)) {
					t.Errorf("%s %s before the acceptance = %d %.120s", method, p, r.status, r.body)
				}
			}
			if r := e.ask(method, path, "", 1); r.status != http.StatusUnauthorized {
				t.Errorf("%s %s without a session = %d, want 401", method, path, r.status)
			}
		})
	}
	if len(open) != len(beforeAcceptance) || len(open) != 4 {
		t.Errorf("open before the acceptance: %v; each must be a registered route", open)
	}
	after := [2]map[string]string{snapshot(t, testConn(t), a), snapshot(t, testConn(t), b)}
	for i := range before {
		for _, table := range scopedTables {
			if before[i][table] != after[i][table] {
				t.Errorf("%s changed while every request was refused", table)
			}
		}
	}
	// The way to the same routes around the gate: other spellings of the address.
	for _, p := range []string{"//api/scenes", "/api//scenes", "/x/../api/scenes", "/api/./scenes", "/%61pi/scenes", "/api/w/oute/../../scenes", "/api/public/../scenes", "/api/v1/../scenes"} {
		if r := e.do("GET", p, alice, nil); r.status == 200 && bytes.Contains(r.body, []byte(seedID(1, 3))) {
			t.Errorf("GET %s listed the drawings before the acceptance", p)
		}
	}
	e.want(e.do("GET", "/api/me", alice, nil), 200)
	e.want(e.do("GET", "/api/account/export?check=1", alice, nil), 204)

	e.want(e.acceptTerms(alice, "2026-12-23"), 204)
	for _, pattern := range routes {
		if strings.HasPrefix(pattern, "GET ") {
			walk(pattern, func(method, path string) {
				if r := e.ask(method, path, alice, 1); bytes.Contains(r.body, []byte(needsAcceptance)) || r.status == http.StatusUnauthorized {
					t.Errorf("%s %s after the acceptance = %d %.120s", method, path, r.status, r.body)
				}
			})
		}
	}
	// One person's acceptance is not the other's.
	if r := e.do("GET", "/api/w/vizinho/scenes", bob, nil); r.status != 403 {
		t.Errorf("bob, who accepted nothing = %d", r.status)
	}
}

// Who comes in without an account has nothing to accept: a share link goes on opening.
func TestALinkOpensWithoutAnAcceptance(t *testing.T) {
	e := setup(t)
	id := e.newScene("Aberto")
	var link store.ShareLink
	e.want(e.do("POST", "/api/scenes/"+id+"/shares", admin, map[string]string{"mode": "edit"}), 201).json(t, &link)
	e.srv.cfg.Legal = legalDocs(t, "2026-12-23")
	e.want(e.do("GET", "/api/public/s/"+link.Token, "", nil), 200)
	// Even with the session of somebody who has not accepted: the link asks for no account.
	e.want(e.do("GET", "/api/public/s/"+link.Token, editor, nil), 200)
}

func TestTheLiveConnectionWaitsForTheAcceptance(t *testing.T) {
	e := setup(t)
	id := e.newScene("Ao vivo")
	e.srv.cfg.Legal = legalDocs(t, "2026-12-23")
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	dial := func() (*websocket.Conn, int) {
		c, res, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(e.url, "http")+"/api/scenes/"+id+"/ws", &websocket.DialOptions{HTTPHeader: http.Header{"X-Forwarded-Email": {admin}}})
		if err != nil {
			if res == nil {
				t.Fatal(err)
			}
			return nil, res.StatusCode
		}
		return c, 0
	}
	if c, status := dial(); c != nil || status != http.StatusForbidden {
		t.Fatalf("joined = %v, status %d; want 403", c != nil, status)
	}
	e.want(e.acceptTerms(admin, "2026-12-23"), 204)
	c, status := dial()
	if c == nil {
		t.Fatalf("after the acceptance: %d", status)
	}
	c.CloseNow()
}

// A token acts for its owner, so it waits for the same acceptance, by REST and by MCP.
func TestTokensWaitForTheAcceptanceOfTheirOwner(t *testing.T) {
	e := setup(t)
	var tok struct{ Secret string }
	e.want(e.do("POST", "/api/tokens", editor, map[string]any{"name": "robô", "scopes": []string{"read"}, "days": 30}), 201).json(t, &tok)
	auth := []string{"Authorization", "Bearer " + tok.Secret, "Content-Type", "application/json", "Accept", "application/json, text/event-stream"}
	rest := func() resp { return e.do("GET", "/api/v1/me", "", nil, auth...) }
	mcp := func() resp {
		return e.do("POST", "/mcp", "", map[string]any{"jsonrpc": "2.0", "id": 1, "method": "tools/list"}, auth...)
	}
	e.want(rest(), 200)
	e.srv.cfg.Legal = legalDocs(t, "2026-12-23")
	for name, r := range map[string]resp{"REST": rest(), "MCP": mcp()} {
		if r.status != 403 || !bytes.Contains(r.body, []byte(needsAcceptance)) {
			t.Errorf("%s before the acceptance = %d %s", name, r.status, r.body)
		}
	}
	// The refusal is on the trail of the token, as any other.
	if n := countRows(t, testConn(t), "api_calls", "WHERE status = 403"); n != 2 {
		t.Errorf("%d refusals on the trail, want 2", n)
	}
	// An unknown token learns nothing of the terms.
	if r := e.do("GET", "/api/v1/me", "", nil, "Authorization", "Bearer nada"); r.status != 401 || bytes.Contains(r.body, []byte("legal")) {
		t.Errorf("an unknown token = %d %s", r.status, r.body)
	}
	e.want(e.acceptTerms(editor, "2026-12-23"), 204)
	e.want(rest(), 200)
	if r := mcp(); r.status != 200 {
		t.Errorf("MCP after the acceptance = %d %s", r.status, r.body)
	}
}

func TestANewVersionAsksAgain(t *testing.T) {
	e := setup(t)
	me := func() (out struct {
		Legal struct {
			Version  string
			Accepted bool
		}
	}) {
		e.want(e.do("GET", "/api/me", editor, nil), 200).json(t, &out)
		return
	}
	first := legalDocs(t, "2026-12-23")
	e.srv.cfg.Legal = first
	if m := me(); m.Legal.Version != "2026-12-23" || m.Legal.Accepted {
		t.Fatalf("a new account: %+v", m)
	}
	// Only the version that is published can be accepted.
	for _, v := range []any{"", "2026-12-22", "2099-01-01", "2026-12-23' OR 1=1", nil, 1, map[string]any{"a": 1}} {
		if r := e.do("POST", "/api/legal/accept", editor, map[string]any{"version": v}); r.status != 409 && r.status != 400 {
			t.Errorf("accepting %v = %d", v, r.status)
		}
	}
	e.want(e.do("POST", "/api/legal/accept", editor, map[string]string{"version": strings.Repeat("9", 5000)}), 413)
	e.want(e.do("POST", "/api/legal/accept", "", map[string]string{"version": "2026-12-23"}), 401)
	if r := e.do("POST", "/api/legal/accept", editor, map[string]string{"version": "2026-12-23"}, "Origin", "https://hostil.example"); r.status != 403 {
		t.Errorf("accepting from another site = %d", r.status)
	}
	if me().Legal.Accepted {
		t.Fatal("a refused request was recorded")
	}
	// Accepting many times at once leaves one line.
	var wg sync.WaitGroup
	for range 12 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if r := e.acceptTerms(editor, "2026-12-23"); r.status != 204 {
				t.Errorf("accepting = %d %s", r.status, r.body)
			}
		}()
	}
	wg.Wait()
	conn := testConn(t)
	if n := countRows(t, conn, "legal_acceptances", ""); n != 1 {
		t.Fatalf("%d lines, want 1", n)
	}
	if !me().Legal.Accepted {
		t.Fatal("the acceptance is not in /api/me")
	}
	e.want(e.do("GET", "/api/scenes", editor, nil), 200)

	second := legalDocs(t, "2027-03-01")
	e.srv.cfg.Legal = second
	if m := me(); m.Legal.Accepted || m.Legal.Version != "2027-03-01" {
		t.Fatalf("a new version: %+v", m)
	}
	e.want(e.do("GET", "/api/scenes", editor, nil), 403)
	e.want(e.acceptTerms(editor, "2026-12-23"), 409)
	e.want(e.acceptTerms(editor, "2027-03-01"), 204)
	e.want(e.do("GET", "/api/scenes", editor, nil), 200)

	// The person takes both along, with what identifies the text of each.
	var out struct{ Acceptances []store.Acceptance }
	e.want(e.do("GET", "/api/account/export", editor, nil), 200).json(t, &out)
	if len(out.Acceptances) != 2 || out.Acceptances[0].Version != "2026-12-23" || out.Acceptances[1].Version != "2027-03-01" ||
		out.Acceptances[0].TextHash != hex.EncodeToString(first.Hash) || out.Acceptances[1].TextHash != hex.EncodeToString(second.Hash) ||
		time.Since(out.Acceptances[1].AcceptedAt) > time.Minute {
		t.Errorf("exported %+v", out.Acceptances)
	}
}

// The table only grows; its lines go with the account, which may leave without accepting.
func TestAcceptancesAreAppendOnlyAndLeaveWithTheAccount(t *testing.T) {
	e := setup(t)
	e.srv.cfg.Legal = legalDocs(t, "2026-12-23")
	e.want(e.acceptTerms(admin, "2026-12-23"), 204)
	e.want(e.acceptTerms(editor, "2026-12-23"), 204)
	conn := testConn(t)
	for _, q := range []string{"UPDATE legal_acceptances SET accepted_at = now()", "DELETE FROM legal_acceptances", "TRUNCATE legal_acceptances"} {
		if _, err := conn.Exec(context.Background(), q); err == nil || !strings.Contains(err.Error(), "append-only") {
			t.Errorf("%s: %v", q, err)
		}
	}
	e.srv.cfg.Legal = legalDocs(t, "2027-03-01")
	e.srv.forgetUsers()
	e.want(e.do("GET", "/api/scenes", editor, nil), 403)
	e.want(e.do("DELETE", "/api/account", editor, map[string]string{"confirm": editor}), 204)
	if n := countRows(t, conn, "legal_acceptances", ""); n != 1 {
		t.Errorf("%d lines after the account left, want the other person's", n)
	}
	// The same address starts over, and is asked again.
	e.srv.cfg.Legal = legalDocs(t, "2026-12-23")
	e.want(e.do("GET", "/api/scenes", editor, nil), 403)
}

// The page says how long things are kept; these are the periods of the code.
func TestThePrivacyPageKeepsUpWithTheCode(t *testing.T) {
	if WorkspaceGrace != 7*24*time.Hour {
		t.Error("the grace of a workspace changed: privacidade.html and termos.html say 7 days")
	}
	// The browser of whoever uses the app talks to nobody else: the policy admits no host.
	if m := regexp.MustCompile(`[a-z0-9-]+\.[a-z]{2,}|https?:|wss?:|\*`).FindString(appContentPolicy); m != "" {
		t.Errorf("the content policy admits %q: whoever is there receives data, and goes into internal/legal/parties.go", m)
	}
}

// skipAuth reads the routes the login proxy lets through, as deploy/compose.yaml has them.
func skipAuth(t *testing.T) func(method, path string) bool {
	t.Helper()
	raw, err := os.ReadFile("../../deploy/compose.yaml")
	if err != nil {
		t.Fatal(err)
	}
	m := regexp.MustCompile(`(?m)^\s+OAUTH2_PROXY_SKIP_AUTH_ROUTES: (".*")$`).FindSubmatch(raw)
	var list string
	if m == nil || json.Unmarshal(m[1], &list) != nil {
		t.Fatal("OAUTH2_PROXY_SKIP_AUTH_ROUTES is not where it was")
	}
	type rule struct {
		method string
		path   *regexp.Regexp
	}
	var rules []rule
	for _, item := range strings.Split(strings.ReplaceAll(list, "$$", "$"), ",") {
		method, expr, ok := strings.Cut(item, "=")
		if !ok {
			method, expr = "", item
		}
		if !strings.HasPrefix(expr, "^") {
			t.Errorf("%s is not anchored", item)
		}
		rules = append(rules, rule{method, regexp.MustCompile(expr)})
	}
	return func(method, path string) bool {
		for _, r := range rules {
			if (r.method == "" || r.method == method) && r.path.MatchString(path) {
				return true
			}
		}
		return false
	}
}

func TestTheProxyLetsOnlyTheDocumentsThrough(t *testing.T) {
	open := skipAuth(t)
	for _, p := range []string{"/privacidade", "/termos", "/.well-known/security.txt"} {
		if !open("GET", p) {
			t.Errorf("GET %s asks for a login", p)
		}
		for _, method := range []string{"POST", "PUT", "DELETE", "PATCH"} {
			if open(method, p) {
				t.Errorf("%s %s passes without a login", method, p)
			}
		}
		for _, near := range []string{p + "/", p + "/x", p + "x", "/x" + p, p + "/../api/me", p + "\n", "//" + p[1:]} {
			if open("GET", near) {
				t.Errorf("GET %q passes without a login", near)
			}
		}
	}
	for _, p := range []string{"/.well-known/", "/.well-known/securityXtxt", "/xwell-known/security.txt", "/.well-known/openid-configuration", "/api/me", "/api/legal/accept", "/api/account", "/api/scenes", "/w/oute"} {
		if open("GET", p) || open("POST", p) {
			t.Errorf("%s passes without a login", p)
		}
	}
}

// The admins of the platform accept like everybody else, on each of their routes; and who is
// not one gets, before and after accepting, the answer of an address that does not exist.
func TestThePlatformAdminsAcceptToo(t *testing.T) {
	e, _, b := twoTenants(t)
	e.srv.cfg.Legal = legalDocs(t, "2026-12-23")
	e.srv.cfg.PlatformAdmins = map[string]bool{alice: true}
	if len(e.srv.platform) < 4 {
		t.Fatalf("%d routes of the platform; the walk would prove little", len(e.srv.platform))
	}
	nobody := func(who string) {
		t.Helper()
		want := e.want(e.do("GET", "/api/nada", who, nil), 404)
		for _, pattern := range e.srv.platform {
			method, path, _ := strings.Cut(strings.Replace(pattern, "{id}", b, 1), " ")
			if r := e.ask(method, path, who, 2); r.status != 404 || !bytes.Equal(r.body, want.body) {
				t.Errorf("%q, %s: %d %s", who, pattern, r.status, r.body)
			}
		}
	}
	nobody(bob)
	nobody("")
	for _, pattern := range e.srv.platform {
		method, path, _ := strings.Cut(strings.Replace(pattern, "{id}", b, 1), " ")
		if r := e.ask(method, path, alice, 2); r.status != 403 || !bytes.Contains(r.body, []byte(needsAcceptance)) {
			t.Errorf("an admin before accepting, %s: %d %s", pattern, r.status, r.body)
		}
	}
	e.want(e.acceptTerms(alice, "2026-12-23"), 204)
	e.want(e.acceptTerms(bob, "2026-12-23"), 204)
	e.want(e.do("GET", "/api/admin/workspaces", alice, nil), 200)
	nobody(bob)
}
