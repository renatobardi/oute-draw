package server

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/renatobardi/oute-draw/internal/config"
)

// privateRoutes lists every workspace and member API route. Without a session
// (no identity header from the proxy) each one must answer 401 before touching
// the database. Keep this list in step with Handler(); a new route that is not
// here is a new route nobody checked.
var privateRoutes = []struct{ method, path string }{
	{"GET", "/api/me"},
	{"POST", "/api/legal/accept"},
	{"GET", "/api/users"},
	{"PATCH", "/api/users/u1"},
	{"GET", "/api/audit"},
	{"GET", "/api/team-style"},
	{"PUT", "/api/team-style"},
	{"GET", "/api/team-styles"},
	{"POST", "/api/team-styles"},
	{"PUT", "/api/team-styles/t1"},
	{"PUT", "/api/team-styles/t1/default"},
	{"DELETE", "/api/team-styles/t1"},
	{"GET", "/api/team-templates"},
	{"POST", "/api/team-templates"},
	{"GET", "/api/team-templates/t1"},
	{"DELETE", "/api/team-templates/t1"},
	{"POST", "/api/team-templates/t1/use"},
	{"PUT", "/api/ai/presets"},
	{"GET", "/api/library"},
	{"PUT", "/api/library"},
	{"GET", "/api/collections"},
	{"POST", "/api/collections"},
	{"PATCH", "/api/collections/c1"},
	{"DELETE", "/api/collections/c1"},
	{"GET", "/api/scenes"},
	{"POST", "/api/scenes"},
	{"PATCH", "/api/scenes/s1"},
	{"DELETE", "/api/scenes/s1"},
	{"POST", "/api/scenes/s1/restore"},
	{"POST", "/api/scenes/s1/duplicate"},
	{"GET", "/api/scenes/s1/thumbnail"},
	{"GET", "/api/scenes/s1/versions"},
	{"POST", "/api/scenes/s1/versions"},
	{"GET", "/api/scenes/s1/versions/v1"},
	{"DELETE", "/api/scenes/s1/versions/v1"},
	{"POST", "/api/scenes/s1/versions/v1/restore"},
	{"GET", "/api/scenes/s1/shares"},
	{"POST", "/api/scenes/s1/shares"},
	{"DELETE", "/api/scenes/s1/shares/sh1"},
	{"POST", "/api/ai/text-to-diagram"},
	{"POST", "/api/ai/image-to-diagram"},
	{"GET", "/api/ai/status"},
	{"PUT", "/api/ai/key"},
	{"DELETE", "/api/ai/key"},
	{"GET", "/api/scenes/s1"},
	{"PUT", "/api/scenes/s1/content"},
	{"GET", "/api/scenes/s1/files/f1"},
	{"PUT", "/api/scenes/s1/files/f1"},
	{"GET", "/api/scenes/s1/comments"},
	{"POST", "/api/scenes/s1/comments"},
	{"PATCH", "/api/scenes/s1/comments/c1"},
	{"DELETE", "/api/scenes/s1/comments/c1"},
	{"GET", "/api/scenes/s1/ws"},
}

func anonymousServer(t *testing.T) *httptest.Server {
	t.Helper()
	cfg := config.Config{
		AuthMode: "proxy", EmailHeader: "X-Forwarded-Email", NameHeader: "X-Forwarded-Preferred-Username",
		DefaultRole: "editor", Secret: []byte("test-secret-test-secret-test-secret"),
	}
	web := fstest.MapFS{"index.html": {Data: []byte("<html>app</html>")}}
	// No store: the anonymous path must never reach it. A nil store would panic
	// on the first query, so a passing test also proves nothing was queried.
	srv := httptest.NewServer(New(cfg, nil, web, slog.New(slog.NewTextHandler(io.Discard, nil))).Handler())
	t.Cleanup(srv.Close)
	return srv
}

func do(t *testing.T, base, method, path string) (int, string) {
	t.Helper()
	req, err := http.NewRequest(method, base+path, strings.NewReader(`{}`))
	if err != nil {
		t.Fatal(err)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, string(b)
}

// Workspace and member API: no session, no entry.
func TestPrivateRoutesNeedSignIn(t *testing.T) {
	srv := anonymousServer(t)
	for _, r := range privateRoutes {
		status, body := do(t, srv.URL, r.method, r.path)
		if status != http.StatusUnauthorized {
			t.Errorf("%s %s sem sessão = %d, want 401; body: %s", r.method, r.path, status, body)
		}
	}
}

// The shell is public: / and /login are client routes that get index.html, and the
// SPA decides between home and workspace by asking /api/me.
func TestPublicShellServedWithoutSession(t *testing.T) {
	srv := anonymousServer(t)
	for _, path := range []string{"/", "/login"} {
		status, body := do(t, srv.URL, "GET", path)
		if status != http.StatusOK || !strings.Contains(body, "<html>app</html>") {
			t.Errorf("GET %s sem sessão = %d %q, want 200 com o shell", path, status, body)
		}
	}
}
