package server

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/renatobardi/oute-draw/internal/store"
)

// Whoever left emails.txt gets nothing through the agents' door, whatever the request
// carries: the answer says only that the token is not valid.
func TestTokenOfRemovedPersonIsRefused(t *testing.T) {
	e := setup(t)
	const stays = "other@oute.pro"
	gone, kept := e.token(editor, "read", "write", "comment"), e.token(stays, "read")
	id := e.create(gone, "segredo \"Plano secreto\"\n").ID

	file := filepath.Join(t.TempDir(), "emails.txt")
	list := func(content string) {
		t.Helper()
		if err := os.WriteFile(file, []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	e.srv.cfg.EmailsFile = file
	list(editor + "\n" + stays + "\n")
	s, err := e.mcp(gone.Secret)
	if err != nil {
		t.Fatal(err)
	}
	e.want(e.agent("GET", "/api/v1/scenes/"+id, gone.Secret, nil), 200)
	lastUsed := func() time.Time {
		t.Helper()
		var tokens []store.APIToken
		e.want(e.do("GET", "/api/tokens", editor, nil), 200).json(t, &tokens)
		for _, tk := range tokens {
			if tk.ID == gone.Token.ID && tk.LastUsedAt != nil {
				return *tk.LastUsedAt
			}
		}
		t.Fatalf("no last use in %+v", tokens)
		return time.Time{}
	}
	used := lastUsed()

	// Commented out, or only part of another address: not in the list.
	for name, content := range map[string]string{
		"removed":   stays + "\n",
		"commented": "# " + editor + "\n" + stays + "\n",
		"substring": "x" + editor + "\n" + editor + ".br\n" + stays + "\n",
		"empty":     "",
	} {
		list(content)
		targets := [][2]string{{"POST", "/mcp"}, {"GET", "/mcp"}}
		for _, rt := range (&Server{}).agentRoutes() {
			targets = append(targets, [2]string{rt.method, strings.ReplaceAll(rt.path, "{id}", id)})
		}
		for _, tg := range targets {
			r := e.do(tg[0], tg[1], "", map[string]any{"title": "x", "code": "a\n"},
				"Authorization", "Bearer "+gone.Secret, "X-Forwarded-Email", stays)
			if r.status != 401 || strings.Contains(string(r.body), "Plano secreto") || strings.Contains(string(r.body), editor) {
				t.Errorf("%s: %s %s: %d %s", name, tg[0], tg[1], r.status, r.body)
			}
		}
	}
	// The MCP session that was already open too.
	if _, err := s.ListTools(t.Context(), nil); err == nil {
		t.Error("an open MCP session outlived its owner's access")
	}
	// The attempt stays in the trail, as with a revoked token.
	var calls []store.APICall
	e.want(e.do("GET", "/api/tokens/calls?all=1", admin, nil), 200).json(t, &calls)
	if len(calls) == 0 || calls[0].Status != 401 || calls[0].UserEmail != editor {
		t.Errorf("trail = %+v", calls)
	}

	// A refused call is not a use of the token.
	if now := lastUsed(); !now.Equal(used) {
		t.Errorf("last use moved from %v to %v with refused calls", used, now)
	}

	// Who stays keeps access, and the list is read as the proxy reads it.
	list("# gente\n  " + strings.ToUpper(stays) + " ,nome\n")
	e.want(e.agent("GET", "/api/v1/me", kept.Secret, nil), 200)

	// Back in the list, a token that nobody revoked works again (docs/deploy.md).
	list(editor + "\n" + stays + "\n")
	e.want(e.agent("GET", "/api/v1/me", gone.Secret, nil), 200)

	// Without a list to ask, nobody comes in.
	for name, broken := range map[string]func(){
		"missing":   func() { e.srv.cfg.EmailsFile = file + ".nope" },
		"malformed": func() { e.srv.cfg.EmailsFile = file; list(stays + "\n\"sem fim\n") },
	} {
		broken()
		if r := e.agent("GET", "/api/v1/scenes/"+id, kept.Secret, nil); r.status != 500 || strings.Contains(string(r.body), "Plano secreto") {
			t.Errorf("%s list: %d %s", name, r.status, r.body)
		}
	}
}

// With signup open the list says nothing: the membership does. The token of who is out of
// the file works, and stops with the membership.
func TestWithSignupOpenTheListIsNotAsked(t *testing.T) {
	e := setup(t)
	tk := e.token(editor, "read")
	e.srv.cfg.EmailsFile = filepath.Join(t.TempDir(), "emails.txt") // it does not even exist
	e.want(e.agent("GET", "/api/v1/me", tk.Secret, nil), 500)
	id := e.me(editor).ID
	e.want(e.do("GET", "/api/me", admin, nil), 200) // a member while the door was closed
	e.srv.cfg.Signup = "open"
	e.want(e.agent("GET", "/api/v1/me", tk.Secret, nil), 200)
	e.want(e.do("DELETE", "/api/users/"+id, admin, nil), 204)
	e.want(e.agent("GET", "/api/v1/me", tk.Secret, nil), 401)
}
