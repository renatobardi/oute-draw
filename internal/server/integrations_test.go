package server

import (
	"testing"

	"github.com/renatobardi/oute-draw/internal/store"
)

// The connection test of the Integrations page (#372) reads the list of tokens and the
// trail of calls: what the page needs to say is there, and it is only the person's own.
func TestTheConnectionTestReadsTheTrail(t *testing.T) {
	e, _, _ := twoTenants(t)
	const other = "colega@exemplo.test"
	e.want(e.do("GET", "/api/me", other, nil), 200) // a member of alice's workspace
	mine, theirs := e.token(alice, "read"), e.token(other, "read")
	var bobs tokenResp
	e.want(e.do("POST", "/api/w/vizinho/tokens", bob, map[string]any{"name": "do bob", "scopes": []string{"read"}}), 201).json(t, &bobs)
	list := func(who, slug string) map[string]store.APIToken {
		t.Helper()
		var tokens []store.APIToken
		e.want(e.do("GET", "/api/w/"+slug+"/tokens", who, nil), 200).json(t, &tokens)
		out := map[string]store.APIToken{}
		for _, tk := range tokens {
			out[tk.ID] = tk
		}
		return out
	}
	calls := func(who, slug string) []store.APICall {
		t.Helper()
		var c []store.APICall
		e.want(e.do("GET", "/api/w/"+slug+"/tokens/calls", who, nil), 200).json(t, &c)
		return c
	}
	if tk := list(alice, "oute")[mine.Token.ID]; tk.LastStatus != nil || tk.LastUsedAt != nil {
		t.Fatalf("before any call: %+v", tk)
	}
	before := len(calls(alice, "oute"))

	// What others do is not alice's: not a colleague's call, nor the neighbour's.
	e.want(e.agent("GET", "/api/v1/me", theirs.Secret, nil), 200)
	e.want(e.agent("GET", "/api/v1/me", bobs.Secret, nil), 200)
	// Nor a call with a token nobody has: the page says it cannot tell.
	e.want(e.agent("GET", "/api/v1/me", store.TokenPrefix+"0123456789012345678901234567890123456789012", nil), 401)
	if n := len(calls(alice, "oute")); n != before {
		t.Fatalf("alice's trail has %d calls that are not hers", n-before)
	}

	// Refused for the scope: it is in the trail with the reason, and in the list.
	e.want(e.agent("POST", "/api/v1/scenes", mine.Secret, map[string]any{"code": "a\n"}), 403)
	if c := calls(alice, "oute"); len(c) != before+1 || c[0].TokenID != mine.Token.ID || c[0].Status != 403 {
		t.Fatalf("after a refusal: %+v", c)
	}
	if tk := list(alice, "oute")[mine.Token.ID]; tk.LastStatus == nil || *tk.LastStatus != 403 {
		t.Errorf("the token's last call: %+v", tk.LastStatus)
	}
	// The first contact of an MCP client counts, before it uses any tool; then a tool.
	s, err := e.mcp(mine.Secret)
	if err != nil {
		t.Fatal(err)
	}
	if c := calls(alice, "oute"); len(c) < before+2 || c[0].Route != "/mcp" || c[0].Status >= 400 {
		t.Fatalf("after connecting: %+v", c[0])
	}
	e.call(s, "list_scenes", nil, nil)
	if c := calls(alice, "oute"); c[0].Tool != "list_scenes" || c[0].Status != 200 {
		t.Errorf("after a tool: %+v", c[0])
	}
	if tk := list(alice, "oute")[mine.Token.ID]; tk.LastStatus == nil || *tk.LastStatus != 200 || tk.LastUsedAt == nil {
		t.Errorf("the token's last call: %+v", tk)
	}
	// Revoked: the attempt shows as refused.
	e.want(e.do("DELETE", "/api/tokens/"+mine.Token.ID, alice, nil), 204)
	e.want(e.agent("GET", "/api/v1/me", mine.Secret, nil), 401)
	if tk := list(alice, "oute")[mine.Token.ID]; tk.LastStatus == nil || *tk.LastStatus != 401 {
		t.Errorf("after revoking: %+v", tk.LastStatus)
	}
	// The colleague sees their own token and calls, and never alice's.
	for id := range list(other, "oute") {
		if id != theirs.Token.ID {
			t.Errorf("a colleague is shown the token %s", id)
		}
	}
	for _, c := range calls(other, "oute") {
		if c.TokenID != theirs.Token.ID {
			t.Errorf("a colleague is shown the call %+v", c)
		}
	}
	e.want(e.do("GET", "/api/w/vizinho/tokens/calls", alice, nil), 404)
}
