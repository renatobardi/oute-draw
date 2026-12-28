package server

import (
	"net/http"
	"testing"
	"time"
)

// Who administers a workspace turns the AI off in it: from then on no call of its people
// reaches the model, by the screens or by an agent, and nothing is charged.
func TestTheWorkspaceTurnsTheAIOff(t *testing.T) {
	e := withAI(t, true, true)
	e.want(e.generate(editor), 200)
	before := len(e.fake.calls())
	id := e.newScene("Desenho")
	tok := e.token(editor, "read", "write")

	// Only who administers the workspace, and only with a clear yes or no.
	e.want(e.do("PUT", "/api/ai/enabled", editor, map[string]bool{"enabled": false}), 403)
	e.want(e.do("PUT", "/api/ai/enabled", "", map[string]bool{"enabled": false}), 401)
	for _, body := range []any{map[string]any{}, map[string]any{"enabled": "no"}, map[string]any{"enabled": nil}, []byte(`[]`), []byte(`{`)} {
		if r := e.do("PUT", "/api/ai/enabled", admin, body); r.status != http.StatusBadRequest {
			t.Errorf("PUT ai/enabled with %v = %d, want 400", body, r.status)
		}
	}
	if st := e.status(editor); !st.Enabled {
		t.Fatal("the AI is off before anybody turned it off")
	}

	e.want(e.do("PUT", "/api/ai/enabled", admin, map[string]bool{"enabled": false}), 204)
	balance := e.balance()
	for what, r := range map[string]resp{
		"text":           e.generate(editor),
		"edit":           e.do("POST", "/api/ai/edit-diagram", editor, map[string]string{"dsl": "a\n", "prompt": "mais um"}),
		"image":          e.do("POST", "/api/ai/image-to-diagram", editor, []byte("x"), "Content-Type", "image/png"),
		"review":         e.do("POST", "/api/scenes/"+id+"/review", editor, nil),
		"chat":           e.do("POST", "/api/scenes/"+id+"/chat", editor, map[string]string{"dsl": "a\n", "message": "mais um"}),
		"admin":          e.generate(admin),
		"by its address": e.do("POST", "/api/w/oute/ai/text-to-diagram", editor, map[string]string{"prompt": "fluxo"}),
	} {
		if r.status != http.StatusForbidden {
			t.Errorf("%s with the AI off = %d, want 403; %.120s", what, r.status, r.body)
		}
	}
	if r := e.agent("POST", "/api/v1/scenes/"+id+"/review", tok.Secret, nil); r.status != http.StatusForbidden {
		t.Errorf("an agent's review with the AI off = %d, want 403; %.120s", r.status, r.body)
	}
	if n := len(e.fake.calls()); n != before {
		t.Errorf("%d calls reached the model with the AI off", n-before)
	}
	if got := e.balance(); got != balance {
		t.Errorf("the balance went from %d to %d with the AI off", balance, got)
	}
	// The screen is told, so it can hide the buttons.
	var st struct {
		Enabled          bool `json:"enabled"`
		WorkspaceEnabled bool `json:"workspaceEnabled"`
	}
	e.want(e.do("GET", "/api/ai/status", editor, nil), 200).json(t, &st)
	if !st.Enabled || st.WorkspaceEnabled {
		t.Errorf("status with the AI off in the workspace: %+v", st)
	}
	// On again, it works again.
	e.want(e.do("PUT", "/api/ai/enabled", admin, map[string]bool{"enabled": true}), 204)
	e.want(e.generate(editor), 200)
	e.want(e.do("GET", "/api/ai/status", editor, nil), 200).json(t, &st)
	if !st.WorkspaceEnabled {
		t.Error("status says off after it was turned on")
	}
}

// One workspace's switch is its own.
func TestTheAISwitchIsOfEachWorkspace(t *testing.T) {
	e, _, _ := twoTenants(t)
	e.want(e.do("PUT", "/api/w/vizinho/ai/enabled", alice, map[string]bool{"enabled": false}), 404)
	e.want(e.do("PUT", "/api/w/vizinho/ai/enabled", bob, map[string]bool{"enabled": false}), 204)
	conn := testConn(t)
	if n := countRows(t, conn, "workspaces", "WHERE slug = 'vizinho' AND NOT ai_enabled"); n != 1 {
		t.Error("the neighbour's AI is not off")
	}
	if n := countRows(t, conn, "workspaces", "WHERE slug = 'oute' AND ai_enabled"); n != 1 {
		t.Error("turning the neighbour's AI off turned the first workspace's off")
	}
	var me struct {
		Workspaces []struct {
			Slug      string
			AIEnabled bool `json:"aiEnabled"`
		}
	}
	e.want(e.do("GET", "/api/me", bob, nil), 200).json(t, &me)
	if len(me.Workspaces) != 1 || me.Workspaces[0].AIEnabled {
		t.Errorf("/api/me of bob: %+v", me.Workspaces)
	}
}

// A person's calls to the model have a pace, whichever of the doors they use.
func TestAICallsHaveAPace(t *testing.T) {
	e := withAI(t, true, true)
	now := time.Now()
	e.srv.aiLimit = newLimiter(aiPerMinute, 3)
	e.srv.aiLimit.now = func() time.Time { return now }
	e.want(e.generate(editor), 200)
	e.want(e.do("POST", "/api/ai/edit-diagram", editor, map[string]string{"dsl": "", "prompt": ""}), 400) // a refused call spends too
	e.want(e.generate(editor), 200)
	calls := len(e.fake.calls())
	r := e.generate(editor)
	if r.status != http.StatusTooManyRequests || r.header.Get("Retry-After") == "" {
		t.Fatalf("past the pace = %d, want 429 with Retry-After", r.status)
	}
	if r := e.do("POST", "/api/ai/image-to-diagram", editor, []byte("x"), "Content-Type", "image/png"); r.status != http.StatusTooManyRequests {
		t.Errorf("another door past the pace = %d, want 429", r.status)
	}
	if n := len(e.fake.calls()); n != calls {
		t.Errorf("%d calls reached the model past the pace", n-calls)
	}
	e.want(e.generate(admin), 200) // another person is not held back
	now = now.Add(4 * time.Second) // 20 a minute: one more in three seconds
	e.want(e.generate(editor), 200)
}
