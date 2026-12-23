package ai

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
)

func TestParseRouting(t *testing.T) {
	ok := []struct {
		policy, only string
		want         Routing
	}{
		{"", "", Routing{}},
		{"allow", "", Routing{}},
		{" Deny ", "", Routing{DenyDataCollection: true}},
		{"zdr", "", Routing{DenyDataCollection: true, ZeroRetention: true}},
		{"deny", " Azure , openai,,", Routing{DenyDataCollection: true, Only: []string{"azure", "openai"}}},
		{"", "google-vertex/us", Routing{Only: []string{"google-vertex/us"}}},
	}
	for _, c := range ok {
		got, err := ParseRouting(c.policy, c.only)
		if err != nil || !reflect.DeepEqual(got, c.want) {
			t.Errorf("ParseRouting(%q, %q) = %+v, %v; want %+v", c.policy, c.only, got, err, c.want)
		}
	}
	// A slip must not pass for "no restriction".
	for _, policy := range []string{"denny", "none", "true", "1", "deny,zdr", "deny\n", "allow deny", "zero"} {
		// Space around the word is trimmed, as for every setting read from the environment.
		if r, err := ParseRouting(policy, ""); err == nil && strings.TrimSpace(policy) != "deny" {
			t.Errorf("policy %q was accepted as %+v", policy, r)
		}
	}
	for _, only := range []string{"open ai", "azure;openai", `"azure"`, "azure\x00", "-azure", "{}", strings.Repeat("a", 65), "../x", "<script>"} {
		if r, err := ParseRouting("deny", only); err == nil {
			t.Errorf("providers %q were accepted as %+v", only, r.Only)
		}
	}
	if _, err := ParseRouting("", strings.Repeat("azure,", 21)); err == nil {
		t.Error("21 providers were accepted")
	}
}

// What is asked reaches OpenRouter in the request, and reaches nobody else.
func TestRoutingGoesOnlyToOpenRouter(t *testing.T) {
	var bodies []map[string]json.RawMessage
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		var b map[string]json.RawMessage
		_ = json.Unmarshal(raw, &b)
		bodies = append(bodies, b)
		_, _ = io.WriteString(w, `{"id":"r","model":"m","choices":[{"message":{"content":"ok"}}]}`)
	}))
	defer srv.Close()
	ask := func(r Routing, provider string) map[string]json.RawMessage {
		t.Helper()
		bodies = nil
		s := &Service{cfg: Config{HTTP: http.DefaultClient, BaseURL: srv.URL, BaseURLs: map[string]string{"openai": srv.URL}, Routing: r}}
		p, found := ProviderByID(provider)
		if !found {
			t.Fatalf("no provider %q", provider)
		}
		if _, err := s.chatComplete(context.Background(), p, "key", "m", Request{System: "s", Prompt: "p", MaxTokens: 10}); err != nil {
			t.Fatal(err)
		}
		if len(bodies) != 1 {
			t.Fatalf("%d requests, want 1", len(bodies))
		}
		return bodies[0]
	}
	if b := ask(Routing{}, OpenRouter); b["provider"] != nil {
		t.Errorf("with nothing asked, the request carries provider = %s", b["provider"])
	}
	for want, r := range map[string]Routing{
		`{"data_collection":"deny"}`:                           {DenyDataCollection: true},
		`{"data_collection":"deny","zdr":true}`:                {DenyDataCollection: true, ZeroRetention: true},
		`{"data_collection":"deny","only":["azure","openai"]}`: {DenyDataCollection: true, Only: []string{"azure", "openai"}},
		`{"only":["azure"]}`:                                   {Only: []string{"azure"}},
	} {
		if got := string(ask(r, OpenRouter)["provider"]); got != want {
			t.Errorf("%+v: the request carries provider = %s, want %s", r, got, want)
		}
		if b := ask(r, "openai"); b["provider"] != nil || b["usage"] != nil {
			t.Errorf("%+v: a provider that is not OpenRouter got provider = %s, usage = %s", r, b["provider"], b["usage"])
		}
	}
}
