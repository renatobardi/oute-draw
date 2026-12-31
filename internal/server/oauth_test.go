package server

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/auth"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/modelcontextprotocol/go-sdk/oauthex"

	"github.com/renatobardi/oute-draw/internal/store"
)

const callback = "http://127.0.0.1:7777/callback"

// form posts a form without a login, as a client does.
func (e *env) form(path string, fields ...string) resp {
	e.t.Helper()
	v := url.Values{}
	for i := 0; i+1 < len(fields); i += 2 {
		v.Add(fields[i], fields[i+1])
	}
	return e.do("POST", path, "", []byte(v.Encode()), "Content-Type", "application/x-www-form-urlencoded")
}

// register registers a client and returns its id.
func (e *env) register(name string, redirects ...string) string {
	e.t.Helper()
	var out struct {
		ID string `json:"client_id"`
	}
	e.want(e.do("POST", "/api/public/oauth/register", "", map[string]any{"client_name": name, "redirect_uris": redirects}), 201).json(e.t, &out)
	return out.ID
}

func pkce(verifier string) string {
	h := sha256.Sum256([]byte(verifier))
	return base64.RawURLEncoding.EncodeToString(h[:])
}

const verifier = "v-0123456789-0123456789-0123456789-0123456789"

// consent is the person saying yes on the screen; it returns the address the screen goes to.
func (e *env) consent(email, slug string, q authRequest, scopes ...string) resp {
	e.t.Helper()
	return e.do("POST", "/api/oauth/consent", email, map[string]any{
		"client_id": q.ClientID, "redirect_uri": q.RedirectURI, "response_type": q.ResponseType, "state": q.State,
		"code_challenge": q.Challenge, "code_challenge_method": q.Method, "scope": q.Scope, "resource": q.Resource,
		"allow": true, "workspace": slug, "scopes": scopes,
	})
}

// codeOf reads the code out of the address a yes sends the person to.
func (e *env) codeOf(r resp) string {
	e.t.Helper()
	var out struct{ Redirect string }
	e.want(r, 200).json(e.t, &out)
	u, err := url.Parse(out.Redirect)
	if err != nil || u.Query().Get("code") == "" {
		e.t.Fatalf("no code in %q (%v)", out.Redirect, err)
	}
	return u.Query().Get("code")
}

func request(client string) authRequest {
	return authRequest{ClientID: client, RedirectURI: callback, ResponseType: "code", State: "s1", Challenge: pkce(verifier), Method: "S256"}
}

type connection struct {
	Client  string
	Access  string `json:"access_token"`
	Refresh string `json:"refresh_token"`
	Scope   string `json:"scope"`
	Expires int    `json:"expires_in"`
	Type    string `json:"token_type"`
}

// connect is the whole way: a client registers, the person says yes for a workspace, and
// the client trades the code.
func (e *env) connect(email, slug string, scopes ...string) connection {
	e.t.Helper()
	c := connection{Client: e.register("Agente de teste", callback)}
	code := e.codeOf(e.consent(email, slug, request(c.Client), scopes...))
	e.want(e.form("/api/public/oauth/token", "grant_type", "authorization_code", "code", code, "client_id", c.Client,
		"redirect_uri", callback, "code_verifier", verifier), 200).json(e.t, &c)
	return c
}

func (e *env) refresh(c connection) resp {
	e.t.Helper()
	return e.form("/api/public/oauth/token", "grant_type", "refresh_token", "refresh_token", c.Refresh, "client_id", c.Client)
}

// The gate of the issue: a client that knows only the address of /mcp finds the documents,
// registers, sends the person to the consent, and calls tools. The client is the official
// one of the protocol; the "browser" is the test saying yes as the editor.
func TestAClientConnectsKnowingOnlyTheAddress(t *testing.T) {
	e := setup(t)
	asked := url.Values{}
	handler, err := auth.NewAuthorizationCodeHandler(&auth.AuthorizationCodeHandlerConfig{
		DynamicClientRegistrationConfig: &auth.DynamicClientRegistrationConfig{Metadata: &oauthex.ClientRegistrationMetadata{
			ClientName: "Cliente oficial", RedirectURIs: []string{callback}, GrantTypes: []string{"authorization_code", "refresh_token"},
		}},
		AuthorizationCodeFetcher: func(_ context.Context, args *auth.AuthorizationArgs) (*auth.AuthorizationResult, error) {
			u, err := url.Parse(args.URL)
			if err != nil {
				return nil, err
			}
			if got := strings.TrimPrefix(args.URL, e.url); !strings.HasPrefix(got, "/oauth/authorize?") {
				return nil, fmt.Errorf("the person is sent to %s", args.URL)
			}
			asked = u.Query()
			// The screen asks what is being asked, and the person says yes.
			var shown struct {
				Client     struct{ Name string }
				RedirectTo string
				Workspaces []workspaceChoice
			}
			e.want(e.do("GET", "/api/oauth/request?"+u.RawQuery, editor, nil), 200).json(t, &shown)
			if shown.Client.Name != "Cliente oficial" || shown.RedirectTo != "127.0.0.1:7777" || len(shown.Workspaces) != 1 {
				return nil, fmt.Errorf("the screen is told %+v", shown)
			}
			var out struct{ Redirect string }
			e.want(e.consent(editor, shown.Workspaces[0].Slug, authRequestOf(asked), "read", "write"), 200).json(t, &out)
			back, err := url.Parse(out.Redirect)
			if err != nil || !strings.HasPrefix(out.Redirect, callback+"?") {
				return nil, fmt.Errorf("the answer goes to %q", out.Redirect)
			}
			return &auth.AuthorizationResult{Code: back.Query().Get("code"), State: back.Query().Get("state"), Iss: back.Query().Get("iss")}, nil
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	client := mcp.NewClient(&mcp.Implementation{Name: "test", Version: "1"}, nil)
	s, err := client.Connect(t.Context(), &mcp.StreamableClientTransport{Endpoint: e.url + "/mcp", OAuthHandler: handler, DisableStandaloneSSE: true}, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	if asked.Get("code_challenge_method") != "S256" || asked.Get("resource") != e.url+"/mcp" {
		t.Errorf("the client asked %v", asked)
	}

	var made sceneRead
	if text, failed := e.call(s, "create_scene", map[string]any{"title": "Por OAuth", "code": diagram}, &made); failed {
		t.Fatal(text)
	}
	tools, err := s.ListTools(t.Context(), nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, tool := range tools.Tools {
		if tool.Name == "add_comment" {
			t.Error("the connection got a scope the person did not give")
		}
	}

	// It is a token like the others: in the list with the client's name, and in the trail.
	var tokens []store.APIToken
	e.want(e.do("GET", "/api/tokens", editor, nil), 200).json(t, &tokens)
	if len(tokens) != 1 || tokens[0].Client != "Cliente oficial" || strings.Join(tokens[0].Scopes, " ") != "read write" || tokens[0].LastUsedAt == nil {
		t.Fatalf("tokens = %+v", tokens)
	}
	var calls []store.APICall
	e.want(e.do("GET", "/api/tokens/calls", editor, nil), 200).json(t, &calls)
	if len(calls) == 0 || calls[0].TokenID != tokens[0].ID || calls[0].Status != 200 {
		t.Errorf("trail = %+v", calls)
	}
	// What was made says who made it, as with a pasted token.
	var events struct{ Events []store.AuditEvent }
	e.want(e.do("GET", "/api/audit", admin, nil), 200).json(t, &events)
	if len(events.Events) == 0 || events.Events[0].Action != "oauth.authorized" {
		t.Errorf("audit = %+v", events.Events)
	}

	// The pasted token goes on as it was.
	tok := e.token(editor, "read")
	e.want(e.agent("GET", "/api/v1/scenes/"+made.ID, tok.Secret, nil), 200)
}

func TestOAuthDocuments(t *testing.T) {
	e := setup(t)
	r := e.do("POST", "/mcp", "", map[string]any{})
	if h := r.header.Get("WWW-Authenticate"); r.status != 401 || h != `Bearer realm="oute-draw", resource_metadata="`+e.url+`/.well-known/oauth-protected-resource"` {
		t.Fatalf("401 of /mcp says %q", h)
	}
	for _, path := range []string{"/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"} {
		var doc struct {
			Resource string
			Servers  []string `json:"authorization_servers"`
		}
		e.want(e.do("GET", path, "", nil), 200).json(t, &doc)
		if doc.Resource != e.url+"/mcp" || len(doc.Servers) != 1 || doc.Servers[0] != e.url {
			t.Errorf("%s = %+v", path, doc)
		}
	}
	var meta map[string]any
	e.want(e.do("GET", "/.well-known/oauth-authorization-server", "", nil), 200).json(t, &meta)
	for key, want := range map[string]string{
		"issuer": e.url, "authorization_endpoint": e.url + "/oauth/authorize", "token_endpoint": e.url + "/api/public/oauth/token",
		"registration_endpoint": e.url + "/api/public/oauth/register",
	} {
		if meta[key] != want {
			t.Errorf("%s = %v, want %s", key, meta[key], want)
		}
	}
	// The configured address wins over whatever the request says.
	e.srv.cfg.PublicURL = "https://draw.exemplo.test"
	e.want(e.do("GET", "/.well-known/oauth-authorization-server", "", nil, "Host", "evil.test"), 200).json(t, &meta)
	if meta["issuer"] != "https://draw.exemplo.test" {
		t.Errorf("issuer = %v", meta["issuer"])
	}
}

// Without DRAW_PUBLIC_URL the address is the one the request came to. A host that is not
// a plain one is not repeated: neither in a header nor in a document.
func TestAHostileHostIsNotRepeated(t *testing.T) {
	e := setup(t)
	for _, host := range []string{`evil.test", error="x`, "evil.test/\r\nX: y", "evil.test@draw", `evil"test`, "evil test", "<script>"} {
		req, _ := http.NewRequest("POST", e.url+"/mcp", strings.NewReader("{}"))
		req.Host = host
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			continue // the client itself refused to send it
		}
		body, _ := io.ReadAll(res.Body)
		res.Body.Close()
		h := res.Header.Get("WWW-Authenticate")
		if strings.Contains(h, "evil") || strings.Contains(h, "script") || strings.Contains(string(body), "evil") {
			t.Errorf("host %q came back: %q %s", host, h, body)
		}
		req, _ = http.NewRequest("GET", e.url+"/.well-known/oauth-authorization-server", nil)
		req.Host = host
		if res, err := http.DefaultClient.Do(req); err == nil {
			body, _ := io.ReadAll(res.Body)
			res.Body.Close()
			if strings.Contains(string(body), "evil") || strings.Contains(string(body), "script") {
				t.Errorf("host %q came back in the document: %s", host, body)
			}
		}
	}
}

// Registering needs no login: what it takes is bounded, and what it keeps is plain.
func TestRegisteringWithHostileInput(t *testing.T) {
	e := setup(t)
	e.srv.oauthRegisterLimit = newHourlyLimiter(1000, 1000) // the limit has its own test
	long := "https://exemplo.test/" + strings.Repeat("a", maxRedirectURI)
	for name, uris := range map[string][]string{
		"none": {}, "javascript": {"javascript:alert(1)"}, "data": {"data:text/html,<script>alert(1)</script>"},
		"file": {"file:///etc/passwd"}, "http away": {"http://exemplo.test/cb"}, "http lookalike": {"http://localhost.exemplo.test/cb"},
		"http userinfo": {"http://localhost@exemplo.test/cb"}, "fragment": {"https://exemplo.test/cb#x"}, "empty fragment": {"https://exemplo.test/cb#"},
		"userinfo": {"https://user:pw@exemplo.test/cb"}, "relative": {"/cb"}, "no host": {"https:///cb"}, "space": {"https://exemplo.test/c b"},
		"newline": {"https://exemplo.test/cb\r\nLocation: https://evil.test"}, "nul": {"https://exemplo.test/cb\x00"},
		"unicode host": {"https://exämple.test/cb"}, "too long": {long}, "one bad among good": {callback, "javascript:alert(1)"},
		"too many": {"https://a.test/1", "https://a.test/2", "https://a.test/3", "https://a.test/4", "https://a.test/5", "https://a.test/6",
			"https://a.test/7", "https://a.test/8", "https://a.test/9", "https://a.test/10", "https://a.test/11"},
		"opaque": {"https:exemplo.test"}, "upper scheme": {"JAVASCRIPT:alert(1)"}, "intent": {"intent://x#Intent;end"},
		// The address is ASCII as written, and the host it names is not (U+0430 reads like "a").
		"encoded lookalike host": {"https://%D0%B0pple.test/cb"}, "encoded lookalike in an app scheme": {"cursor://%D0%B0pp/cb"},
		"encoded bidi host": {"https://exemplo%E2%80%AEtest/cb"}, "quote in host": {`https://exemplo.test"x/cb`},
		"zone": {"https://[fe80::1%25en0]/cb"},
	} {
		r := e.do("POST", "/api/public/oauth/register", "", map[string]any{"client_name": name, "redirect_uris": uris})
		if r.status != 400 || !strings.Contains(string(r.body), "invalid_redirect_uri") {
			t.Errorf("%s: %d %s", name, r.status, r.body)
		}
	}
	// What may be registered.
	for _, uri := range []string{callback, "http://localhost/cb", "http://[::1]:9/cb", "https://exemplo.test/cb?a=1", "cursor://anysphere.cursor-mcp/oauth/callback", "com.exemplo.app:/cb",
		"https://xn--pple-43d.test:8443/cb", "https://[::ffff:192.0.2.1]/cb", "my-app://oauth_callback/cb", "https://exemplo.test/%D0%B0"} {
		e.register("ok", uri)
	}

	// The name is text of the client: one line, nothing invisible, never markup that runs.
	hostile := "  <script>alert(1)</script>\u202e\u0000\r\n\tDraw \u200boficial " + strings.Repeat("x", 300)
	var out struct {
		ID     string `json:"client_id"`
		Name   string `json:"client_name"`
		Secret string `json:"client_secret"`
		Method string `json:"token_endpoint_auth_method"`
	}
	r := e.want(e.do("POST", "/api/public/oauth/register", "", map[string]any{
		"client_name": hostile, "redirect_uris": []string{callback}, "token_endpoint_auth_method": "client_secret_basic", "scope": "root", "client_id": "chosen",
	}), 201)
	r.json(t, &out)
	if len([]rune(out.Name)) > maxClientName || strings.ContainsAny(out.Name, "\u202e\u0000\r\n\t\u200b") || !strings.HasPrefix(out.Name, "<script>alert(1)</script> Draw oficial x") {
		t.Errorf("name kept as %q", out.Name)
	}
	if out.ID == "chosen" || out.Secret != "" || out.Method != "none" {
		t.Errorf("registration = %s", r.body)
	}
	if ct := r.header.Get("Content-Type"); ct != "application/json" || r.header.Get("X-Content-Type-Options") != "nosniff" {
		t.Errorf("the answer is %q", ct)
	}
	// The screen gets it as a JSON string, to show as text.
	var shown struct{ Client struct{ Name string } }
	q := request(out.ID)
	e.want(e.do("GET", "/api/oauth/request?"+queryOf(q), editor, nil), 200).json(t, &shown)
	if shown.Client.Name != out.Name {
		t.Errorf("the screen is told %q", shown.Client.Name)
	}

	// Bodies: not JSON, and too large.
	if r := e.do("POST", "/api/public/oauth/register", "", []byte("client_name=x")); r.status != 400 {
		t.Errorf("a form: %d", r.status)
	}
	if r := e.do("POST", "/api/public/oauth/register", "", map[string]any{"client_name": strings.Repeat("x", maxOAuthBody), "redirect_uris": []string{callback}}); r.status != 413 {
		t.Errorf("a large body: %d", r.status)
	}
	// From another site, in a browser: refused before anything is read.
	if r := e.do("POST", "/api/public/oauth/register", "", map[string]any{"redirect_uris": []string{callback}}, "Origin", "https://evil.test"); r.status != 403 {
		t.Errorf("cross-site: %d", r.status)
	}
	// With a session it is the same route: the identity is not read.
	e.want(e.do("POST", "/api/public/oauth/register", editor, map[string]any{"redirect_uris": []string{callback}}), 201)
}

func queryOf(q authRequest) string {
	v := url.Values{}
	for k, val := range map[string]string{"client_id": q.ClientID, "redirect_uri": q.RedirectURI, "response_type": q.ResponseType, "state": q.State,
		"code_challenge": q.Challenge, "code_challenge_method": q.Method, "scope": q.Scope, "resource": q.Resource} {
		if val != "" {
			v.Set(k, val)
		}
	}
	return v.Encode()
}

// An address kept before the host was checked is not shown to the person, nor sent to.
func TestAKeptAddressWithAnOddHostIsRefused(t *testing.T) {
	e := setup(t)
	client := e.register("Agente", callback)
	const odd = "https://%D0%B0pple.test/cb"
	e.sql(`UPDATE oauth_clients SET redirect_uris = ARRAY[$1] WHERE id = $2`, odd, client)
	q := request(client)
	q.RedirectURI = odd
	for _, r := range []resp{e.do("GET", "/api/oauth/request?"+queryOf(q), editor, nil), e.consent(editor, "oute", q, "read")} {
		if r.status != 400 || strings.Contains(string(r.body), "pple") || strings.Contains(string(r.body), "drawc_") {
			t.Errorf("%d %s", r.status, r.body)
		}
	}
}

// One address registers a few clients an hour, and there is a ceiling for all.
func TestRegisteringIsBounded(t *testing.T) {
	e := setup(t)
	e.srv.oauthRegisterLimit = newHourlyLimiter(30, 3)
	body := map[string]any{"redirect_uris": []string{callback}}
	for i := range 5 {
		want := 201
		if i >= 3 {
			want = 429
		}
		if r := e.do("POST", "/api/public/oauth/register", "", body); r.status != want {
			t.Errorf("registration %d = %d, want %d", i, r.status, want)
		}
	}
	e.srv.oauthRegisterLimit = newHourlyLimiter(30, 10)
	e.sql(`INSERT INTO oauth_clients (id, name, redirect_uris) SELECT gen_random_uuid(), 'x', ARRAY['https://a.test/cb'] FROM generate_series(1, $1)`, maxOAuthClients)
	if r := e.do("POST", "/api/public/oauth/register", "", body); r.status != 503 || r.header.Get("Retry-After") == "" {
		t.Errorf("over the ceiling = %d %s", r.status, r.body)
	}
	// With the list full, the oldest that nobody approved and that had its time gives up
	// its place. One that was approved never does.
	e.sql(`UPDATE oauth_clients SET created_at = now() - interval '1 hour', approved_at = now() WHERE id IN (SELECT id FROM oauth_clients LIMIT 1)`)
	e.sql(`UPDATE oauth_clients SET created_at = now() - interval '20 minutes' WHERE approved_at IS NULL`)
	e.sql(`UPDATE oauth_clients SET created_at = now() - interval '30 minutes', name = 'oldest'
		WHERE id IN (SELECT id FROM oauth_clients WHERE approved_at IS NULL LIMIT 1)`)
	full := testConn(t)
	start := time.Now()
	e.want(e.do("POST", "/api/public/oauth/register", "", body), 201)
	took := time.Since(start)
	t.Logf("registering with the list full: %s", took)
	// The request has 15 s to arrive; with room for the machine of CI, this is a small part.
	if took > 3*time.Second {
		t.Errorf("registering with the list full took %s", took)
	}
	for where, want := range map[string]int{"WHERE name = 'oldest'": 0, "WHERE approved_at IS NOT NULL": 1, "": maxOAuthClients} {
		if n := countRows(t, full, "oauth_clients", where); n != want {
			t.Errorf("clients %q = %d, want %d", where, n, want)
		}
	}
	e.sql(`UPDATE oauth_clients SET approved_at = now()`)
	e.want(e.do("POST", "/api/public/oauth/register", "", body), 503)
	// Who is never approved leaves; who holds a connection, or held one, stays.
	conn := testConn(t)
	e.sql(`DELETE FROM oauth_clients`)
	kept := e.connect(editor, "oute", "read")
	e.register("nunca aprovado", callback)
	e.sql(`UPDATE oauth_clients SET created_at = now() - interval '40 days', approved_at = approved_at - interval '40 days'`)
	if n, err := e.srv.store.PruneClients(t.Context(), OAuthUnapproved, OAuthIdle); err != nil || n != 1 {
		t.Fatalf("pruned %d, %v", n, err)
	}
	if n := countRows(t, conn, "oauth_clients", "WHERE id = $1", kept.Client); n != 1 {
		t.Error("a client with a connection was dropped")
	}
	e.want(e.agent("GET", "/api/v1/me", kept.Access, nil), 200)
}

// Registrations that arrive together on a list over the limit drop the excess once, not
// once each.
func TestRegisteringTogetherOverTheLimitDropsOnlyTheExcess(t *testing.T) {
	e := setup(t)
	full := testConn(t)
	// The race does not show every time.
	for round := range 20 {
		e.sql(`DELETE FROM oauth_clients`)
		e.sql(`INSERT INTO oauth_clients (id, name, redirect_uris, created_at)
			SELECT gen_random_uuid(), 'x', ARRAY['https://a.test/cb'], now() - interval '1 hour' FROM generate_series(1, 509)`)
		var wg sync.WaitGroup
		start := make(chan struct{})
		for range 40 {
			wg.Add(1)
			go func() {
				defer wg.Done()
				<-start
				if _, err := e.srv.store.RegisterClient(context.Background(), "novo", []string{callback}, 500, oauthGrace); err != nil {
					t.Error(err)
				}
			}()
		}
		close(start)
		wg.Wait()
		if n := countRows(t, full, "oauth_clients", ""); n != 500 {
			t.Fatalf("round %d: clients = %d, want 500", round, n)
		}
	}
}

// An app scheme may hand the answer to any site: the screen is told the whole address.
func TestTheScreenIsToldTheWholeAddressOfAnApp(t *testing.T) {
	e := setup(t)
	for uri, want := range map[string]string{
		"googlechromes://evil.test/cb":                       "googlechromes://evil.test/cb",
		"x-safari-https:/evil.test":                          "x-safari-https:/evil.test",
		"firefox://open-url?url=https%3A%2F%2Fevil.test%2Fc": "firefox://open-url?url=https%3A%2F%2Fevil.test%2Fc",
		"cursor://anysphere.cursor-mcp/oauth/callback":       "cursor://anysphere.cursor-mcp/oauth/callback",
		"app://open?url=a;&url=https%3A%2F%2Fevil.test":      "app://open?url=https%3A%2F%2Fevil.test",
		"https://exemplo.test/cb?a=1":                        "exemplo.test",
		"http://127.0.0.1:7777/callback":                     "127.0.0.1:7777",
	} {
		q := request(e.register("Agente", uri))
		q.RedirectURI = uri
		var shown struct{ RedirectTo string }
		e.want(e.do("GET", "/api/oauth/request?"+queryOf(q), editor, nil), 200).json(t, &shown)
		if shown.RedirectTo != want {
			t.Errorf("%s: shown %q", uri, shown.RedirectTo)
		}
	}
}

// Many /64 of one /48 count together; IPv4 and another /48 do not.
func TestRegisteringFromOneIPv6SiteIsBounded(t *testing.T) {
	e := setup(t)
	e.srv.cfg.TrustedProxies = 1
	e.srv.oauthRegisterSiteLimit = newHourlyLimiter(90, 3)
	body := map[string]any{"redirect_uris": []string{callback}}
	from := func(addr string) int {
		return e.do("POST", "/api/public/oauth/register", "", body, "X-Forwarded-For", addr).status
	}
	for i, want := range []int{201, 201, 201, 429, 429} {
		if got := from(fmt.Sprintf("2001:db8:1:%x::1", i)); got != want {
			t.Errorf("registration %d = %d, want %d", i, got, want)
		}
	}
	for _, other := range []string{"2001:db8:2::1", "192.0.2.7", "::ffff:192.0.2.8"} {
		if got := from(other); got != 201 {
			t.Errorf("%s = %d", other, got)
		}
	}
}

// What the screen and the consent refuse, and whom they tell.
func TestTheConsentChecksTheRequest(t *testing.T) {
	e := setup(t)
	client := e.register("Agente", callback, "https://exemplo.test/cb")
	ok := request(client)
	e.srv.oauthConsentLimit = newLimiter(1000, 1000) // the limit comes last

	// Without a session there is nothing to say yes to.
	e.want(e.do("GET", "/api/oauth/request?"+queryOf(ok), "", nil), 401)
	e.want(e.consent("", "oute", ok, "read"), 401)
	// A page of another site cannot say yes for the person.
	if r := e.do("POST", "/api/oauth/consent", editor, map[string]any{"client_id": client, "redirect_uri": callback, "allow": true}, "Origin", "https://evil.test"); r.status != 403 {
		t.Errorf("cross-site consent = %d", r.status)
	}

	// The person is told, and nothing is sent anywhere.
	for name, change := range map[string]func(*authRequest){
		"unknown client":    func(q *authRequest) { q.ClientID = store.NewID() },
		"client not an id":  func(q *authRequest) { q.ClientID = "' OR 1=1 --" },
		"client with a NUL": func(q *authRequest) { q.ClientID = "\x00" },
		"another address":   func(q *authRequest) { q.RedirectURI = "https://evil.test/cb" },
		"address plus path": func(q *authRequest) { q.RedirectURI = callback + "/../x" },
		"address prefix":    func(q *authRequest) { q.RedirectURI = "https://exemplo.test/cb.evil.test" },
		"another host port": func(q *authRequest) { q.RedirectURI = "https://exemplo.test:8443/cb" },
		"no address of two": func(q *authRequest) { q.RedirectURI = "" },
		"long state":        func(q *authRequest) { q.State = strings.Repeat("s", maxOAuthState+1) },
	} {
		q := ok
		change(&q)
		for _, r := range []resp{e.do("GET", "/api/oauth/request?"+queryOf(q), editor, nil), e.consent(editor, "oute", q, "read")} {
			if r.status != 400 || strings.Contains(string(r.body), `"redirect"`) || strings.Contains(string(r.body), "drawc_") {
				t.Errorf("%s: %d %s", name, r.status, r.body)
			}
		}
	}
	// On this machine the port may differ; nothing else may.
	other := ok
	other.RedirectURI = "http://127.0.0.1:50123/callback"
	e.want(e.do("GET", "/api/oauth/request?"+queryOf(other), editor, nil), 200)

	// The client is told, at its own address, with its state.
	for name, c := range map[string]struct {
		change func(*authRequest)
		code   string
	}{
		"token flow":   {func(q *authRequest) { q.ResponseType = "token" }, "unsupported_response_type"},
		"no pkce":      {func(q *authRequest) { q.Challenge, q.Method = "", "" }, "invalid_request"},
		"plain pkce":   {func(q *authRequest) { q.Method = "plain" }, "invalid_request"},
		"short pkce":   {func(q *authRequest) { q.Challenge = "abc" }, "invalid_request"},
		"other server": {func(q *authRequest) { q.Resource = "https://evil.test/mcp" }, "invalid_target"},
		"no scope":     {func(q *authRequest) { q.Scope = "root admin" }, "invalid_scope"},
	} {
		q := ok
		c.change(&q)
		for _, r := range []resp{e.do("GET", "/api/oauth/request?"+queryOf(q), editor, nil), e.consent(editor, "oute", q, "read")} {
			var out struct{ Code, Redirect string }
			r.json(t, &out)
			u, _ := url.Parse(out.Redirect)
			if r.status != 400 || out.Code != c.code || !strings.HasPrefix(out.Redirect, callback+"?") || u.Query().Get("error") != c.code || u.Query().Get("state") != "s1" || u.Query().Get("code") != "" {
				t.Errorf("%s: %d %s", name, r.status, r.body)
			}
		}
	}

	// A no goes back as a no.
	var out struct{ Redirect string }
	e.want(e.do("POST", "/api/oauth/consent", editor, map[string]any{"client_id": client, "redirect_uri": callback, "response_type": "code",
		"state": "s1", "code_challenge": pkce(verifier), "code_challenge_method": "S256", "allow": false}), 200).json(t, &out)
	if u, _ := url.Parse(out.Redirect); u.Query().Get("error") != "access_denied" || u.Query().Get("code") != "" {
		t.Errorf("a no = %s", out.Redirect)
	}

	// What the person may give: scopes asked for, that the role allows, in a workspace of theirs.
	e.want(e.consent(editor, "oute", ok), 400)
	e.want(e.consent(editor, "oute", ok, "root"), 400)
	narrow := ok
	narrow.Scope = "read"
	e.want(e.consent(editor, "oute", narrow, "read", "write"), 400)
	e.want(e.consent(editor, "nenhum", ok, "read"), 404)
	viewer := "leitora@oute.pro"
	e.want(e.do("GET", "/api/me", viewer, nil), 200)
	e.sql(`UPDATE memberships SET role = 'viewer' WHERE user_id = (SELECT id FROM users WHERE email = $1)`, viewer)
	e.srv.forgetUsers()
	e.want(e.consent(viewer, "oute", ok, "write"), 403)
	var shown struct{ Workspaces []workspaceChoice }
	e.want(e.do("GET", "/api/oauth/request?"+queryOf(ok), viewer, nil), 200).json(t, &shown)
	if len(shown.Workspaces) != 1 || strings.Join(shown.Workspaces[0].Scopes, " ") != "read comment" {
		t.Errorf("a viewer is offered %+v", shown.Workspaces)
	}
	e.codeOf(e.consent(viewer, "oute", ok, "read", "comment"))

	// The yes of one person at a time: a page cannot fire them in a row.
	e.srv.oauthConsentLimit = newLimiter(20, 1)
	e.codeOf(e.consent(editor, "oute", ok, "read"))
	e.want(e.consent(editor, "oute", ok, "read"), 429)
}

// A workspace of another person, or a suspended one, takes no connection.
func TestTheConsentIsForAWorkspaceOfThePerson(t *testing.T) {
	e, _, b := twoTenants(t)
	client := e.register("Agente", callback)
	e.want(e.consent(alice, "vizinho", request(client), "read"), 404)
	e.want(e.consent(alice, "nao-existe", request(client), "read"), 404)
	e.sql(`UPDATE workspaces SET status = 'suspended' WHERE id = $1`, b)
	e.srv.forgetUsers()
	e.want(e.consent(bob, "vizinho", request(client), "read"), 403)
	var shown struct{ Workspaces []workspaceChoice }
	e.want(e.do("GET", "/api/oauth/request?"+queryOf(request(client)), bob, nil), 200).json(t, &shown)
	if len(shown.Workspaces) != 0 {
		t.Errorf("a suspended workspace is offered: %+v", shown.Workspaces)
	}
	if n := countRows(t, testConn(t), "oauth_codes", ""); n != 0 {
		t.Errorf("%d codes were made", n)
	}
}

func (e *env) trade(code, client, redirect, v string) resp {
	e.t.Helper()
	return e.form("/api/public/oauth/token", "grant_type", "authorization_code", "code", code, "client_id", client, "redirect_uri", redirect, "code_verifier", v)
}

func invalidGrant(t *testing.T, name string, r resp) {
	t.Helper()
	if r.status != 400 || !strings.Contains(string(r.body), `"invalid_grant"`) || strings.Contains(string(r.body), "draw_") || strings.Contains(string(r.body), "drawr_") {
		t.Errorf("%s: %d %s", name, r.status, r.body)
	}
}

// A code is traded once, soon, by the client that asked, with the proof it kept.
func TestACodeIsRefused(t *testing.T) {
	e := setup(t)
	client := e.register("Agente", callback, "https://exemplo.test/cb")
	other := e.register("Outro", callback)
	fresh := func() string { return e.codeOf(e.consent(editor, "oute", request(client), "read")) }
	wrong := "w-0123456789-0123456789-0123456789-0123456789"

	// Each of these also uses the code up: the right trade after it gets nothing.
	for name, try := range map[string]func(code string) resp{
		"wrong verifier":  func(c string) resp { return e.trade(c, client, callback, wrong) },
		"the challenge":   func(c string) resp { return e.trade(c, client, callback, pkce(verifier)) },
		"another address": func(c string) resp { return e.trade(c, client, "https://exemplo.test/cb", verifier) },
		"another port":    func(c string) resp { return e.trade(c, client, "http://127.0.0.1:1/callback", verifier) },
		"another client":  func(c string) resp { return e.trade(c, other, callback, verifier) },
	} {
		code := fresh()
		invalidGrant(t, name, try(code))
		invalidGrant(t, name+", then right", e.trade(code, client, callback, verifier))
	}
	expired := fresh()
	e.sql(`UPDATE oauth_codes SET expires_at = now() - interval '1 second' WHERE used_at IS NULL`)
	invalidGrant(t, "expired", e.trade(expired, client, callback, verifier))

	// Who left the workspace between the yes and the trade gets nothing.
	left := "saiu@oute.pro"
	e.want(e.do("GET", "/api/me", left, nil), 200)
	code := e.codeOf(e.consent(left, "oute", request(client), "read"))
	e.want(e.do("DELETE", "/api/users/"+e.me(left).ID, admin, nil), 204)
	invalidGrant(t, "left the workspace", e.trade(code, client, callback, verifier))

	// Not codes at all.
	for name, code := range map[string]string{
		"empty": "", "garbage": "x", "a token": e.token(editor, "read").Secret, "sql": "drawc_' OR 1=1 --", "nul": "drawc_\x00",
		"long": store.CodePrefix + strings.Repeat("A", 5000), "right shape": store.CodePrefix + strings.Repeat("A", 43),
	} {
		invalidGrant(t, name, e.trade(code, client, callback, verifier))
	}
	// Malformed requests say so, and give nothing.
	good := fresh()
	for name, r := range map[string]resp{
		"no verifier":   e.trade(good, client, callback, ""),
		"json body":     e.do("POST", "/api/public/oauth/token", "", map[string]any{"grant_type": "authorization_code", "code": good}),
		"unknown grant": e.form("/api/public/oauth/token", "grant_type", "password", "username", editor, "password", "x"),
		"client grant":  e.form("/api/public/oauth/token", "grant_type", "client_credentials", "client_id", client),
		"twice a field": e.form("/api/public/oauth/token", "grant_type", "authorization_code", "code", good, "code", good, "client_id", client, "redirect_uri", callback, "code_verifier", verifier),
		"other server":  e.form("/api/public/oauth/token", "grant_type", "authorization_code", "code", good, "client_id", client, "redirect_uri", callback, "code_verifier", verifier, "resource", "https://evil.test/mcp"),
		"large":         e.form("/api/public/oauth/token", "grant_type", "authorization_code", "code", strings.Repeat("x", maxOAuthBody)),
		"in the query":  e.do("POST", "/api/public/oauth/token?grant_type=authorization_code&code="+good+"&client_id="+client+"&redirect_uri="+url.QueryEscape(callback)+"&code_verifier="+verifier, "", []byte(""), "Content-Type", "application/x-www-form-urlencoded"),
		"cross-site":    e.do("POST", "/api/public/oauth/token", "", []byte("grant_type=authorization_code"), "Content-Type", "application/x-www-form-urlencoded", "Origin", "https://evil.test"),
	} {
		if r.status < 400 || r.status == 500 || strings.Contains(string(r.body), "access_token") {
			t.Errorf("%s: %d %s", name, r.status, r.body)
		}
	}
	// None of that used the code up: only showing it does.
	var c connection
	e.want(e.trade(good, client, callback, verifier), 200).json(t, &c)
	if c.Type != "Bearer" || c.Scope != "read" || c.Expires < 3500 || c.Expires > 3600 || !strings.HasPrefix(c.Access, "draw_") || !strings.HasPrefix(c.Refresh, "drawr_") {
		t.Fatalf("connection = %+v", c)
	}
	e.want(e.agent("GET", "/api/v1/me", c.Access, nil), 200)
	// The code and the refresh token open nothing at the agents' door.
	e.want(e.agent("GET", "/api/v1/me", c.Refresh, nil), 401)
	e.want(e.agent("GET", "/api/v1/me", good, nil), 401)

	// The same code again: nothing, and the connection it made ends.
	invalidGrant(t, "used twice", e.trade(good, client, callback, verifier))
	e.want(e.agent("GET", "/api/v1/me", c.Access, nil), 401)
	c.Client = client
	invalidGrant(t, "refresh of an ended connection", e.refresh(c))

	// Only hashes are kept.
	conn := testConn(t)
	for _, q := range []string{
		`SELECT count(*) FROM oauth_codes WHERE encode(hash, 'escape') LIKE 'drawc_%'`,
		`SELECT count(*) FROM api_tokens WHERE encode(hash, 'escape') LIKE 'draw_%' OR encode(refresh_hash, 'escape') LIKE 'drawr_%'`,
	} {
		var n int
		if err := conn.QueryRow(t.Context(), q).Scan(&n); err != nil || n != 0 {
			t.Errorf("%s = %d, %v", q, n, err)
		}
	}
}

// The access token is short; the refresh token changes at each use, and the one before it,
// shown again, ends the connection.
func TestRenewingAConnection(t *testing.T) {
	e := setup(t)
	c := e.connect(editor, "oute", "read", "write")
	e.want(e.agent("GET", "/api/v1/me", c.Access, nil), 200)

	// The access token expires: the door says which kind of 401 it is, and where to go.
	e.sql(`UPDATE api_tokens SET access_expires_at = now() - interval '1 second' WHERE client_id IS NOT NULL`)
	r := e.want(e.agent("GET", "/api/v1/me", c.Access, nil), 401)
	if h := r.header.Get("WWW-Authenticate"); !strings.Contains(h, `error="invalid_token"`) || !strings.Contains(h, "resource_metadata=") {
		t.Errorf("an expired access token is told %q", h)
	}
	var next connection
	e.want(e.refresh(c), 200).json(t, &next)
	next.Client = c.Client
	if next.Access == c.Access || next.Refresh == c.Refresh || next.Scope != "read write" {
		t.Fatalf("renewed to %+v", next)
	}
	e.want(e.agent("GET", "/api/v1/me", next.Access, nil), 200)
	e.want(e.agent("GET", "/api/v1/me", c.Access, nil), 401)
	// One row all along: the list and the trail show one connection.
	var tokens []store.APIToken
	e.want(e.do("GET", "/api/tokens", editor, nil), 200).json(t, &tokens)
	if len(tokens) != 1 {
		t.Errorf("%d tokens after a renewal", len(tokens))
	}

	// Another client cannot renew it, nor can something that is not a refresh token.
	other := next
	other.Client = e.register("Outro", callback)
	invalidGrant(t, "another client", e.refresh(other))
	e.want(e.agent("GET", "/api/v1/me", next.Access, nil), 200)
	for name, secret := range map[string]string{"empty": "", "the access token": next.Access, "garbage": "drawr_x", "sql": "drawr_' OR 1=1 --"} {
		bad := next
		bad.Refresh = secret
		invalidGrant(t, name, e.refresh(bad))
	}

	// The refresh token of before, shown again: somebody has a copy. The connection ends.
	invalidGrant(t, "reused", e.refresh(c))
	e.want(e.agent("GET", "/api/v1/me", next.Access, nil), 401)
	invalidGrant(t, "after the reuse", e.refresh(next))
}

// Revoking on the screen ends the access token and the refresh token at the next call; an
// admin revokes anybody's; the client can hand its own back.
func TestRevokingAConnection(t *testing.T) {
	e := setup(t)
	c := e.connect(editor, "oute", "read")
	s, err := e.mcp(c.Access)
	if err != nil {
		t.Fatal(err)
	}
	var tokens []store.APIToken
	e.want(e.do("GET", "/api/tokens", editor, nil), 200).json(t, &tokens)
	e.want(e.do("DELETE", "/api/tokens/"+tokens[0].ID, editor, nil), 204)
	e.want(e.agent("GET", "/api/v1/me", c.Access, nil), 401)
	if _, err := s.ListTools(t.Context(), nil); err == nil {
		t.Error("an open MCP session outlived the revocation")
	}
	invalidGrant(t, "refresh after revoking", e.refresh(c))

	// An admin, somebody else's.
	c = e.connect(editor, "oute", "read")
	e.want(e.do("GET", "/api/tokens?all=1", admin, nil), 200).json(t, &tokens)
	e.want(e.do("DELETE", "/api/tokens/"+tokens[0].ID, admin, nil), 204)
	e.want(e.agent("GET", "/api/v1/me", c.Access, nil), 401)
	invalidGrant(t, "refresh after an admin revoked", e.refresh(c))

	// The client, its own: by either token. Another client's word does nothing.
	for _, by := range []string{"access", "refresh"} {
		c = e.connect(editor, "oute", "read")
		secret := c.Access
		if by == "refresh" {
			secret = c.Refresh
		}
		e.want(e.form("/api/public/oauth/revoke", "token", secret, "client_id", e.register("Outro", callback)), 200)
		e.want(e.agent("GET", "/api/v1/me", c.Access, nil), 200)
		e.want(e.form("/api/public/oauth/revoke", "token", secret, "client_id", c.Client), 200)
		e.want(e.agent("GET", "/api/v1/me", c.Access, nil), 401)
		invalidGrant(t, "refresh after the client revoked by "+by, e.refresh(c))
	}
	// A token that is not one, or a pasted one, gets the same answer and changes nothing.
	pasted := e.token(editor, "read")
	for _, secret := range []string{"", "x", pasted.Secret, "drawr_' OR 1=1 --"} {
		e.want(e.form("/api/public/oauth/revoke", "token", secret, "client_id", c.Client), 200)
		e.want(e.form("/api/public/oauth/revoke", "token", secret, "client_id", "' OR 1=1 --"), 200)
	}
	e.want(e.agent("GET", "/api/v1/me", pasted.Secret, nil), 200)
}

// A connection never outlives what its owner may do: leaving the workspace ends it, a
// lower role narrows it, and a suspended workspace shuts it.
func TestAConnectionFollowsItsOwner(t *testing.T) {
	e := setup(t)
	c := e.connect(editor, "oute", "read", "write")
	id := e.create(tokenResp{Secret: c.Access}, diagram).ID

	e.sql(`UPDATE memberships SET role = 'viewer' WHERE user_id = (SELECT id FROM users WHERE email = $1)`, editor)
	e.srv.forgetUsers()
	e.want(e.agent("GET", "/api/v1/scenes/"+id, c.Access, nil), 200)
	e.want(e.agent("PUT", "/api/v1/scenes/"+id+"/code", c.Access, map[string]any{"code": "a\n"}), 403)

	e.sql(`UPDATE workspaces SET status = 'suspended'`)
	e.srv.forgetUsers()
	e.want(e.agent("GET", "/api/v1/scenes/"+id, c.Access, nil), 403)
	e.sql(`UPDATE workspaces SET status = 'active'`)
	e.srv.forgetUsers()

	e.want(e.do("DELETE", "/api/users/"+e.me(editor).ID, admin, nil), 204)
	e.want(e.agent("GET", "/api/v1/scenes/"+id, c.Access, nil), 401)
	invalidGrant(t, "refresh after leaving", e.refresh(c))
}

// The connections count with the pasted tokens towards the ceiling of one person.
func TestConnectionsCountAsTokens(t *testing.T) {
	e := setup(t)
	client := e.register("Agente", callback)
	for range 20 {
		e.token(editor, "read")
	}
	invalidGrant(t, "the 21st", e.trade(e.codeOf(e.consent(editor, "oute", request(client), "read")), client, callback, verifier))
	var tokens []store.APIToken
	e.want(e.do("GET", "/api/tokens", editor, nil), 200).json(t, &tokens)
	if len(tokens) != 20 {
		t.Errorf("%d tokens", len(tokens))
	}
	if raw, _ := json.Marshal(tokens[0]); strings.Contains(string(raw), `"client"`) {
		t.Errorf("a pasted token says it has a client: %s", raw)
	}
}

// The login proxy lets through what a client reaches before anybody signed in, and nothing
// else of this: the screen where the person says yes, and what it calls, ask for a login.
func TestTheProxyLetsOnlyTheClientRoutesThrough(t *testing.T) {
	open := skipAuth(t)
	for _, rt := range [][2]string{
		{"GET", "/.well-known/oauth-protected-resource"}, {"GET", "/.well-known/oauth-protected-resource/mcp"},
		{"GET", "/.well-known/oauth-authorization-server"},
		{"POST", "/api/public/oauth/register"}, {"POST", "/api/public/oauth/token"}, {"POST", "/api/public/oauth/revoke"},
	} {
		if !open(rt[0], rt[1]) {
			t.Errorf("%s %s asks for a login", rt[0], rt[1])
		}
		for _, method := range []string{"GET", "POST", "PUT", "DELETE", "PATCH"} {
			if method != rt[0] && open(method, rt[1]) {
				t.Errorf("%s %s passes without a login", method, rt[1])
			}
		}
	}
	for _, path := range []string{
		"/oauth/authorize", "/api/oauth/request", "/api/oauth/consent", "/api/public/oauth/", "/api/public/oauth/consent",
		"/api/public/oauth/token/x", "/api/public/oauth/tokens", "/.well-known/oauth-authorization-server/x", "/.well-known/oauth-protected-resource/x",
		"/.well-known/openid-configuration", "/x/.well-known/oauth-authorization-server", "/api/tokens",
	} {
		for _, method := range []string{"GET", "POST"} {
			if open(method, path) {
				t.Errorf("%s %s passes without a login", method, path)
			}
		}
	}
	// And each of them is a route of the app that reads no identity: the same answer with a
	// forged one as with none.
	e := setup(t)
	for _, path := range []string{"/.well-known/oauth-protected-resource", "/.well-known/oauth-authorization-server"} {
		a, b := e.do("GET", path, "", nil), e.do("GET", path, "forjado@evil.test", nil)
		if a.status != 200 || string(a.body) != string(b.body) {
			t.Errorf("%s: %d %s / %d %s", path, a.status, a.body, b.status, b.body)
		}
		if a.header.Get("Cache-Control") != "no-store" || a.header.Get("Content-Security-Policy") == "" {
			t.Errorf("%s headers: %v", path, a.header)
		}
	}
	// Nobody became a person by asking.
	if n := countRows(t, testConn(t), "users", "WHERE email = 'forjado@evil.test'"); n != 0 {
		t.Error("a route without a login made an account")
	}
}
