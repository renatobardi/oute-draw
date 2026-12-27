package server

import (
	"encoding/json"
	"io"
	"net/http"
	"regexp"
	"strings"
	"testing"
)

// The text says what is true: every call it lists is a route, every route is in it, and
// the example it gives works as written.
func TestTheTextForAgentsMatchesTheAPI(t *testing.T) {
	e := setup(t)
	text := string(e.want(e.do("GET", "/llms.txt", "", nil), 200).body)
	if strings.Contains(text, "{{") || !strings.Contains(text, e.url+"/mcp") || !strings.Contains(text, "## Linguagem: uma instrução por linha") {
		t.Fatalf("the text was not filled in:\n%.400s", text)
	}
	listed := map[string]bool{}
	for _, m := range regexp.MustCompile(`(?m)^    (GET|POST|PUT|PATCH|DELETE) +(/api/v1/[^ ?]+)`).FindAllStringSubmatch(text, -1) {
		listed[m[1]+" "+m[2]] = true
	}
	for _, rt := range e.srv.agentRoutes() {
		what := rt.method + " " + rt.path
		// The review spends the person's credit: an agent finds it in the OpenAPI, not here.
		if !listed[what] && !strings.HasSuffix(rt.path, "/review") {
			t.Errorf("the text does not list %s", what)
		}
		delete(listed, what)
	}
	for what := range listed {
		t.Errorf("the text lists %s, which is not a route", what)
	}
	// The body of the example, as a shell would hand it to curl.
	m := regexp.MustCompile(`(?s)-d '(\{.*?\})'`).FindStringSubmatch(text)
	if m == nil || !json.Valid([]byte(m[1])) {
		t.Fatalf("the example is not JSON: %v", m)
	}
	tok := e.token(editor, "read", "write", "comment")
	var made sceneRead
	e.want(e.do("POST", "/api/v1/scenes", "", []byte(m[1]), "Authorization", "Bearer "+tok.Secret, "Content-Type", "application/json"), 201).json(t, &made)
	if made.ID == "" || !strings.Contains(made.Code, "web > api") {
		t.Errorf("the example made %+v", made)
	}
	// And the diagram of the guide is one the language takes.
	code := strings.Join(regexp.MustCompile(`(?m)^  (web|grupo|  api|  db|\}|web >|api -->)[^\n]*`).FindAllString(mcpGuide, -1), "\n")
	code = regexp.MustCompile(` {4,}\(.*`).ReplaceAllString(code, "")
	e.want(e.agent("POST", "/api/v1/scenes", tok.Secret, map[string]any{"title": "Do guia", "code": code}), 201)
}

// It answers without a login. Nothing of the request comes back in it, it makes nobody,
// and only this address and this method pass the login proxy.
func TestTheTextForAgentsWithHostileInput(t *testing.T) {
	e := setup(t)
	e.srv.cfg.PublicURL = "https://draw.exemplo.test"
	plain := e.want(e.do("GET", "/llms.txt", "", nil), 200)
	if ct := plain.header.Get("Content-Type"); ct != "text/plain; charset=utf-8" || plain.header.Get("X-Content-Type-Options") != "nosniff" {
		t.Errorf("it is served as %q", ct)
	}
	for name, r := range map[string]resp{
		"query":           e.do("GET", "/llms.txt?base=https://evil.test&x=<script>alert(1)</script>", "", nil),
		"forged identity": e.do("GET", "/llms.txt", "forjado@evil.test", nil),
		"forged host":     e.do("GET", "/llms.txt", "", nil, "X-Forwarded-Host", "evil.test", "X-Forwarded-Proto", "javascript"),
		"a token":         e.do("GET", "/llms.txt", "", nil, "Authorization", "Bearer draw_x"),
	} {
		if r.status != 200 || string(r.body) != string(plain.body) {
			t.Errorf("%s changed the answer: %d", name, r.status)
		}
	}
	if n := countRows(t, testConn(t), "users", "WHERE email = 'forjado@evil.test'"); n != 0 {
		t.Error("asking for the text made an account")
	}
	// Without a configured address, a host that is not a plain one is not repeated.
	e.srv.cfg.PublicURL = ""
	for _, host := range []string{"evil.test/<script>", `evil"test`, "evil.test@x", "evil test"} {
		req, _ := http.NewRequest("GET", e.url+"/llms.txt", nil)
		req.Host = host
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			continue // the client itself refused to send it
		}
		body, _ := io.ReadAll(res.Body)
		res.Body.Close()
		if strings.Contains(string(body), "evil") {
			t.Errorf("host %q came back in the text", host)
		}
	}
	for _, method := range []string{"POST", "PUT", "DELETE", "PATCH"} {
		if r := e.do(method, "/llms.txt", "", map[string]any{}); r.status != 405 {
			t.Errorf("%s /llms.txt = %d", method, r.status)
		}
	}
	open := skipAuth(t)
	if !open("GET", "/llms.txt") || open("POST", "/llms.txt") || open("GET", "/llms.txt/x") || open("GET", "/llmsxtxt") || open("GET", "/x/llms.txt") {
		t.Error("the login proxy lets through something else than GET /llms.txt")
	}
}
