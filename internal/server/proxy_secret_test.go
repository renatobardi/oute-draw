package server

import (
	"bytes"
	"encoding/base64"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/coder/websocket"
)

const proxySecret = "segredo-do-proxy-segredo-do-proxy-0001"

func basic(user, password string) string {
	return "Basic " + base64.StdEncoding.EncodeToString([]byte(user+":"+password))
}

// With DRAW_PROXY_SECRET, the identity header is worth something only with the proxy's
// credential, and only as the proxy writes it. What each route receives was read from the
// real oauth2-proxy (docs/deploy.md, seção 24).
func TestTheIdentityNeedsTheProofOfTheProxy(t *testing.T) {
	e := setup(t)
	e.srv.cfg.ProxySecret = []byte(proxySecret)
	logs := &bytes.Buffer{}
	e.srv.log = slog.New(slog.NewTextHandler(&syncWriter{w: logs}, nil))
	proof := basic("1234567890", proxySecret)
	for name, c := range map[string]struct {
		email, authorization string
		want                 int
	}{
		"through the proxy":                  {admin, proof, 200},
		"with the client's credential first": {admin, basic("x", "y") + "," + proof, 200},
		"with a token before it":             {admin, "Bearer draw_x," + proof, 200},
		"straight to the app":                {admin, "", 401},
		"another password":                   {admin, basic("1234567890", proxySecret+"x"), 401},
		"part of the password":               {admin, basic("1234567890", proxySecret[:20]), 401},
		"no password":                        {admin, basic("1234567890", ""), 401},
		"the secret in the user":             {admin, basic(proxySecret, ""), 401},
		"the secret as a token":              {admin, "Bearer " + proxySecret, 401},
		"not base64":                         {admin, "Basic %%%", 401},
		"the client's e-mail before":         {"forjado@oute.pro," + admin, proof, 401},
		"the client's e-mail after":          {admin + ",forjado@oute.pro", proof, 401},
		"nobody signed in":                   {"", proof, 401},
	} {
		h := []string{}
		if c.authorization != "" {
			h = append(h, "Authorization", c.authorization)
		}
		if r := e.do("GET", "/api/me", c.email, nil, h...); r.status != c.want {
			t.Errorf("%s: %d, want %d: %s", name, r.status, c.want, r.body)
		}
	}
	// Two lines of the header are as wrong as two values in one.
	req := httptest.NewRequest("GET", "/api/me", nil)
	req.Header = http.Header{"Authorization": {proof}, "X-Forwarded-Email": {"forjado@oute.pro", admin}}
	if email, _ := e.srv.identity(req); email != "" {
		t.Errorf("two e-mail headers made %q", email)
	}
	if n := strings.Count(logs.String(), "without the proof"); n != 1 {
		t.Errorf("the refusal was logged %d times, want once a minute", n)
	}
	if text := logs.String(); strings.Contains(text, proxySecret) || strings.Contains(text, admin) {
		t.Errorf("the log has the secret or an address: %s", text)
	}
	var n int
	e.sqlRow(`SELECT count(*) FROM users WHERE email LIKE '%forjado%' OR email LIKE '%,%'`, nil, &n)
	if n != 0 {
		t.Errorf("%d accounts made of a forged header", n)
	}
}

// What has no login goes on as it was: the pages, the links, the API tokens and the live
// connection.
func TestTheProofChangesNothingWithoutALogin(t *testing.T) {
	e := setup(t)
	token := e.token(admin, "read").Secret
	id := e.newScene("Vivo")
	e.srv.cfg.ProxySecret = []byte(proxySecret)
	proof := basic("1234567890", proxySecret)
	e.want(e.do("GET", "/", "", nil), 200)
	e.want(e.do("GET", "/healthz", "", nil), 200)
	e.want(e.do("GET", "/api/public/s/nada/info", "", nil), 404)
	e.want(e.agent("GET", "/api/v1/me", token, nil), 200)
	// Somebody with a session: the proxy appends its credential to the token.
	e.want(e.do("GET", "/api/v1/me", admin, nil, "Authorization", "Bearer "+token+","+proof), 200)
	// The proxy's credential is not a token.
	e.want(e.do("GET", "/api/v1/me", admin, nil, "Authorization", proof), 401)

	for name, c := range map[string]struct {
		h    http.Header
		want int
	}{
		"with the proof": {http.Header{"X-Forwarded-Email": {admin}, "Authorization": {proof}}, 101},
		"without it":     {http.Header{"X-Forwarded-Email": {admin}}, 401},
	} {
		conn, res, err := websocket.Dial(t.Context(), "ws"+strings.TrimPrefix(e.url, "http")+"/api/scenes/"+id+"/ws", &websocket.DialOptions{HTTPHeader: c.h})
		if res == nil || res.StatusCode != c.want {
			t.Errorf("live connection %s: %v, %v; want %d", name, res, err, c.want)
		}
		if err == nil {
			_ = conn.CloseNow()
		}
	}
}
