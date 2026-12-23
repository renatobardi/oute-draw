package server

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/renatobardi/oute-draw/internal/ai"
)

const (
	openaiKey    = "sk-proj-OPENAIOPENAIOPENAIOPENAIq1w2"
	anthropicKey = "sk-ant-api03-ANTHROPICANTHROPICANTHe3r4"
)

// otherSite stands in for a provider that is not OpenRouter. It records everything it is
// sent, so a test can tell which key went where.
type otherSite struct {
	srv *httptest.Server
	mu  sync.Mutex
	// seen is every request: "METHOD path", the credential and the body.
	seen    []siteCall
	rejects map[string]bool
	// rejectWith is the status a refused key gets; 0 means 401.
	rejectWith int
	models     string // the JSON of the model list
	failBody   func(body string) int
	refuse     bool
}

type siteCall struct {
	what, key, body string
}

func (o *otherSite) calls(prefix string) []siteCall {
	o.mu.Lock()
	defer o.mu.Unlock()
	var out []siteCall
	for _, c := range o.seen {
		if strings.HasPrefix(c.what, prefix) {
			out = append(out, c)
		}
	}
	return out
}

func (o *otherSite) record(r *http.Request) (key, body string) {
	b, _ := io.ReadAll(r.Body)
	key = strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if k := r.Header.Get("X-Api-Key"); k != "" {
		key = k
	}
	o.mu.Lock()
	o.seen = append(o.seen, siteCall{what: r.Method + " " + r.URL.Path, key: key, body: string(b)})
	o.mu.Unlock()
	return key, string(b)
}

// newOpenAISite speaks the OpenAI chat format.
func newOpenAISite(t *testing.T) *otherSite {
	o := &otherSite{rejects: map[string]bool{}}
	// The list is not to be trusted: it carries names that are not names.
	o.models = `{"object":"list","data":[{"id":"gpt-x"},{"id":"gpt-x-vision"},{"id":"gpt-x"},
		{"id":"<script>alert(1)</script>"},{"id":"a b"},{"id":"` + strings.Repeat("m", 300) + `"},{"id":""},{"id":"../../v1/admin"},{"id":"ok/model:free@2"}]}`
	o.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		key, body := o.record(r)
		w.Header().Set("Content-Type", "application/json")
		if o.rejects[key] {
			st := o.rejectWith
			if st == 0 {
				st = http.StatusUnauthorized
			}
			w.WriteHeader(st)
			return
		}
		switch r.Method + " " + r.URL.Path {
		case "GET /models":
			fmt.Fprint(w, o.models)
		case "POST /chat/completions":
			if o.failBody != nil {
				if st := o.failBody(body); st != 0 {
					w.WriteHeader(st)
					return
				}
			}
			var in struct{ Model string }
			_ = json.Unmarshal([]byte(body), &in)
			fmt.Fprintf(w, `{"id":"chatcmpl-1","model":%q,"choices":[{"finish_reason":"stop","message":{"role":"assistant","content":%s}}],
				"usage":{"prompt_tokens":10,"completion_tokens":5}}`, in.Model, jsonString(okDSL))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	t.Cleanup(o.srv.Close)
	return o
}

// newAnthropicSite speaks the Messages format.
func newAnthropicSite(t *testing.T) *otherSite {
	o := &otherSite{rejects: map[string]bool{}}
	o.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		key, _ := o.record(r)
		w.Header().Set("Content-Type", "application/json")
		// The key goes in x-api-key, with the version of the API, and in no other header.
		if r.Header.Get("X-Api-Key") == "" || r.Header.Get("Authorization") != "" || r.Header.Get("Anthropic-Version") != "2023-06-01" {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		if o.rejects[key] {
			w.WriteHeader(http.StatusUnauthorized)
			fmt.Fprint(w, `{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}`)
			return
		}
		switch r.Method + " " + r.URL.Path {
		case "GET /v1/models":
			// Two pages, and a second one that keeps saying there is more: the list must end.
			if r.URL.Query().Get("after_id") == "" {
				fmt.Fprint(w, `{"data":[{"type":"model","id":"claude-opus-5-6","display_name":"Claude Opus 5.6","created_at":"2026-01-01T00:00:00Z"}],
					"has_more":true,"first_id":"claude-opus-5-6","last_id":"claude-opus-5-6"}`)
				return
			}
			fmt.Fprint(w, `{"data":[{"type":"model","id":"claude-haiku-5-5","display_name":"Claude Haiku 5.5","created_at":"2026-01-01T00:00:00Z"}],
				"has_more":true,"first_id":"claude-haiku-5-5","last_id":"claude-haiku-5-5"}`)
		case "POST /v1/messages":
			stop, text := "end_turn", okDSL
			if o.refuse {
				stop, text = "refusal", ""
			}
			fmt.Fprintf(w, `{"id":"msg_01","type":"message","role":"assistant","model":"claude-opus-5-6",
				"content":[{"type":"text","text":%s}],"stop_reason":%q,"stop_sequence":null,
				"usage":{"input_tokens":12,"output_tokens":7}}`, jsonString(text), stop)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	t.Cleanup(o.srv.Close)
	return o
}

type providersEnv struct {
	*aiEnv
	openai, anthropic *otherSite
}

// withProviders is withAI plus two more simulated providers: one in the OpenAI format and
// one in Anthropic's. vision sets the house's vision model.
func withProviders(t *testing.T, vision bool) *providersEnv {
	t.Helper()
	e := withAI(t, true, true)
	p := &providersEnv{aiEnv: e, openai: newOpenAISite(t), anthropic: newAnthropicSite(t)}
	k, _ := ai.ParseSecretKey(secretHx)
	box, _ := ai.NewBox(k)
	cfg := ai.Config{
		PlatformKey: houseKey, Model: "openai/gpt-6-luna", Box: box, HTTP: http.DefaultClient,
		BaseURL: e.fake.srv.URL, BaseURLs: map[string]string{"openai": p.openai.srv.URL, "anthropic": p.anthropic.srv.URL},
	}
	if vision {
		cfg.VisionModel = visionTestModel
	}
	e.srv.ai = ai.New(cfg, e.srv.store, e.srv.log)
	return p
}

func (p *providersEnv) save(provider, key string) resp {
	return p.do("PUT", "/api/ai/key", person, map[string]string{"provider": provider, "key": key})
}

func (p *providersEnv) choose(provider, model string) resp {
	return p.do("PUT", "/api/ai/choice", person, map[string]string{"provider": provider, "model": model})
}

type providerStatus struct {
	ActiveProvider string `json:"activeProvider"`
	ActiveName     string `json:"activeName"`
	ActiveModel    string `json:"activeModel"`
	HasOwnKey      bool   `json:"hasOwnKey"`
	OwnKeyHint     string `json:"ownKeyHint"`
	VisionEnabled  bool   `json:"visionEnabled"`
	Providers      []struct {
		ID, Name, Hint string
		HasKey         bool
	} `json:"providers"`
}

func (p *providersEnv) pstatus() providerStatus {
	p.t.Helper()
	var s providerStatus
	p.want(p.do("GET", "/api/ai/status", person, nil), 200).json(p.t, &s)
	return s
}

// noKeyAnywhere fails if a key shows in the logs or in what the browser can read.
func (p *providersEnv) noKeyAnywhere(keys ...string) {
	p.t.Helper()
	bodies := string(p.want(p.do("GET", "/api/ai/status", person, nil), 200).body) + p.logs.String()
	for _, k := range keys {
		if strings.Contains(bodies, k) || strings.Contains(bodies, k[:12]) {
			p.t.Fatalf("a key shows in the status or in the logs")
		}
	}
}

func TestKeyOfAnotherProviderIsCheckedStoredAndUsedThere(t *testing.T) {
	p := withProviders(t, false)
	st := p.pstatus()
	if len(st.Providers) != len(ai.Providers()) || st.Providers[0].ID != "openrouter" || st.HasOwnKey {
		t.Fatalf("status = %+v", st)
	}

	p.want(p.save("openai", openaiKey), 200)
	// The check is the provider's own list of models, asked with the key, at that provider only.
	if c := p.openai.calls("GET /models"); len(c) != 1 || c[0].key != openaiKey {
		t.Fatalf("check calls = %+v", c)
	}
	if n := len(p.fake.listKeys) + len(p.fake.messageKeys()) + len(p.anthropic.calls("")); n != 0 {
		t.Fatal("the key of one provider reached another")
	}
	st = p.pstatus()
	if st.ActiveProvider != "openai" || st.ActiveName != "OpenAI" || !st.HasOwnKey || st.OwnKeyHint != "q1w2" || st.ActiveModel != "" {
		t.Fatalf("status = %+v", st)
	}

	// This provider has no default model: the person picks one before the first call.
	r := p.want(p.generate(person), 409)
	if !strings.Contains(string(r.body), "no_model") || len(p.openai.calls("POST")) != 0 || len(p.fake.messageKeys()) != 0 {
		t.Fatalf("without a model: %s", r.body)
	}

	// The list is the provider's, cleaned: no repeats and nothing that is not a name.
	var list struct {
		Models  []string
		Default string
	}
	p.want(p.do("GET", "/api/ai/models?provider=openai", person, nil), 200).json(t, &list)
	if strings.Join(list.Models, ",") != "gpt-x,gpt-x-vision,ok/model:free@2" || list.Default != "" {
		t.Fatalf("models = %+v", list)
	}
	// A model outside that list is refused, whatever it looks like.
	for _, bad := range []string{"gpt-9-invented", "<script>alert(1)</script>", "../../v1/admin", "a b", strings.Repeat("m", 300), "gpt-x\r\nX-Injected: 1"} {
		r := p.want(p.choose("openai", bad), 400)
		if !strings.Contains(string(r.body), "unknown_model") {
			t.Fatalf("model %q: %s", bad, r.body)
		}
	}
	p.want(p.choose("openai", "gpt-x"), 200)
	if st := p.pstatus(); st.ActiveModel != "gpt-x" || !st.VisionEnabled {
		t.Fatalf("status = %+v", st)
	}

	p.want(p.generate(person), 200)
	calls := p.openai.calls("POST /chat/completions")
	if len(calls) != 1 || calls[0].key != openaiKey {
		t.Fatalf("calls = %+v", calls)
	}
	var sent map[string]any
	_ = json.Unmarshal([]byte(calls[0].body), &sent)
	// The model the person chose, and without the field that is OpenRouter's alone.
	if _, has := sent["usage"]; sent["model"] != "gpt-x" || has {
		t.Fatalf("sent = %s", calls[0].body)
	}
	// Their key paid: the house key was not used and the credit is whole.
	if len(p.fake.messageKeys()) != 0 || p.balance(person) != 1_000_000 {
		t.Fatalf("house calls %d, balance %d", len(p.fake.messageKeys()), p.balance(person))
	}
	p.noKeyAnywhere(openaiKey)
}

func TestHostileProviderAndKeyNeverBecomeARequest(t *testing.T) {
	p := withProviders(t, false)
	// A provider is a name of the list: an address, a path or anything else is not one.
	for _, bad := range []string{"evil", "http://169.254.169.254/latest", "https://attacker.example/v1", "../openai", "OpenAI", "openai ", "openai\x00", "file:///etc/passwd"} {
		p.want(p.save(bad, openaiKey), 400)
		p.want(p.choose(bad, ""), 400)
		p.want(p.choose(bad, "gpt-x"), 400)
		p.want(p.do("GET", "/api/ai/models?provider="+strings.ReplaceAll(strings.ReplaceAll(bad, "\x00", "%00"), " ", "%20"), person, nil), 400)
		p.want(p.do("DELETE", "/api/ai/key?provider=evil", person, nil), 400)
	}
	// A key with anything but its closed list of characters is refused before any call.
	for _, bad := range []string{"sk-short", "sk-proj-AAAAAAAAAAAAAAAAAAAA\r\nX-Injected: 1", "sk-proj-AAAAAAAAAAAAAAAAAAAA BBBB", strings.Repeat("k", 201), "Bearer sk-proj-AAAAAAAAAAAAAAAAAAAA"} {
		p.want(p.save("openai", bad), 400)
	}
	// A key the provider refuses is not stored.
	p.openai.rejects[openaiKey] = true
	p.want(p.save("openai", openaiKey), 400)
	// One provider answers a bad key with 400 instead of 401: it is told the same way.
	p.openai.rejectWith = http.StatusBadRequest
	if r := p.want(p.save("openai", openaiKey), 400); !strings.Contains(string(r.body), "rejected") {
		t.Fatalf("body = %s", r.body)
	}
	if n := p.intq(`SELECT count(*) FROM ai_provider_keys`) + p.intq(`SELECT count(*) FROM ai_user_choice`); n != 0 {
		t.Fatal("something was stored")
	}
	if n := len(p.openai.calls("")) + len(p.anthropic.calls("")) + len(p.fake.listKeys); n != 2 {
		t.Fatalf("requests made = %d, want only the two checks of the well-formed key", n)
	}
	// Asking about a provider with no key stored calls nobody.
	p.want(p.do("GET", "/api/ai/models?provider=anthropic", person, nil), 404)
	p.want(p.choose("anthropic", ""), 404)
	p.want(p.do("GET", "/api/ai/models?provider=openai", "", nil), 401)
	p.want(p.do("PUT", "/api/ai/choice", "", map[string]string{"provider": "openai"}), 401)
	p.noKeyAnywhere(openaiKey)
}

func TestSwitchingProvidersSendsEachKeyOnlyToItsOwner(t *testing.T) {
	p := withProviders(t, false)
	p.want(p.save("openrouter", ownKey), 200)
	p.want(p.save("openai", openaiKey), 200)
	// The first key stored stays in use: a second one does not take its place.
	if st := p.pstatus(); st.ActiveProvider != "openrouter" || st.OwnKeyHint != "7a9z" {
		t.Fatalf("status = %+v", st)
	}
	p.want(p.generate(person), 200)
	if k := p.fake.messageKeys(); len(k) != 1 || k[0] != ownKey {
		t.Fatalf("openrouter calls = %v", k)
	}
	p.want(p.choose("openai", "gpt-x"), 200)
	p.want(p.generate(person), 200)
	if c := p.openai.calls("POST"); len(c) != 1 || c[0].key != openaiKey {
		t.Fatalf("openai calls = %+v", c)
	}
	for _, c := range p.openai.calls("") {
		if c.key != openaiKey {
			t.Fatal("another key reached this provider")
		}
	}
	for _, k := range append(p.fake.messageKeys(), p.fake.listKeys...) {
		if k != ownKey {
			t.Fatal("another key reached OpenRouter")
		}
	}

	// A sealed key moved to another provider's row does not open there.
	id := p.userID(person)
	p.exec(`UPDATE ai_provider_keys SET ciphertext = (SELECT ciphertext FROM ai_provider_keys WHERE user_id = $1 AND provider = 'openrouter')
		WHERE user_id = $1 AND provider = 'openai'`, id)
	r := p.want(p.generate(person), 409)
	if !strings.Contains(string(r.body), "key_unreadable") || len(p.openai.calls("POST")) != 1 {
		t.Fatalf("moved ciphertext: %s", r.body)
	}

	// Deleting the key in use hands over to the other one; deleting both, to the credit.
	p.want(p.do("DELETE", "/api/ai/key?provider=openai", person, nil), 200)
	if st := p.pstatus(); st.ActiveProvider != "openrouter" || st.ActiveModel != "" {
		t.Fatalf("after delete: %+v", st)
	}
	p.want(p.do("DELETE", "/api/ai/key", person, nil), 200)
	if st := p.pstatus(); st.HasOwnKey || st.ActiveProvider != "" {
		t.Fatalf("after both: %+v", st)
	}
	p.want(p.generate(person), 200)
	if k := p.fake.messageKeys(); k[len(k)-1] != houseKey {
		t.Fatalf("last call used %q, want the house key", k[len(k)-1])
	}
	p.noKeyAnywhere(openaiKey, ownKey)
}

func TestAnthropicKeySpeaksItsOwnFormat(t *testing.T) {
	p := withProviders(t, false)
	p.want(p.save("anthropic", anthropicKey), 200)
	if c := p.anthropic.calls("GET /v1/models"); len(c) != 3 || c[0].key != anthropicKey {
		t.Fatalf("check = %+v", c)
	}
	var list struct {
		Models  []string
		Default string
	}
	p.want(p.do("GET", "/api/ai/models?provider=anthropic", person, nil), 200).json(t, &list)
	if strings.Join(list.Models, ",") != "claude-haiku-5-5,claude-opus-5-6" || list.Default != "claude-opus-5-6" {
		t.Fatalf("models = %+v", list)
	}
	// With no model picked, the provider's default runs.
	p.want(p.generate(person), 200)
	calls := p.anthropic.calls("POST /v1/messages")
	if len(calls) != 1 || calls[0].key != anthropicKey {
		t.Fatalf("calls = %+v", calls)
	}
	var sent struct {
		Model     string
		MaxTokens int `json:"max_tokens"`
		System    []struct{ Text string }
		Messages  []struct {
			Role    string
			Content []struct{ Type, Text string }
		}
	}
	if err := json.Unmarshal([]byte(calls[0].body), &sent); err != nil {
		t.Fatal(err)
	}
	if sent.Model != "claude-opus-5-6" || sent.MaxTokens != 16000 || len(sent.System) != 1 || !strings.Contains(sent.System[0].Text, "tipo") ||
		len(sent.Messages) != 1 || sent.Messages[0].Role != "user" || sent.Messages[0].Content[0].Text != "fluxo de login" {
		t.Fatalf("sent = %s", calls[0].body)
	}
	p.want(p.choose("anthropic", "claude-haiku-5-5"), 200)
	p.want(p.generate(person), 200)
	if c := p.anthropic.calls("POST /v1/messages"); !strings.Contains(c[1].body, `"claude-haiku-5-5"`) {
		t.Fatalf("second call = %s", c[1].body)
	}
	// A refusal of the model is told as one, not as a diagram.
	p.anthropic.refuse = true
	p.want(p.generate(person), 422)
	// A key Anthropic refuses is not stored, and nothing went to the other providers.
	p.anthropic.rejects["sk-ant-api03-REJECTEDREJECTEDREJECTED0000"] = true
	p.want(p.save("anthropic", "sk-ant-api03-REJECTEDREJECTEDREJECTED0000"), 400)
	if len(p.openai.calls("")) != 0 || len(p.fake.messageKeys()) != 0 || p.balance(person) != 1_000_000 {
		t.Fatal("another provider was called or the credit was touched")
	}
	p.noKeyAnywhere(anthropicKey)
}

func TestAttachmentGoesToTheChosenModelAndARefusalIsToldAsSuch(t *testing.T) {
	p := withProviders(t, false)
	photo := readTestdata(t, "quadro-branco.png")
	// OpenRouter key and no vision model on the server: as before, no attachment.
	p.want(p.save("openrouter", ownKey), 200)
	if st := p.pstatus(); st.VisionEnabled {
		t.Fatalf("status = %+v", st)
	}
	p.want(p.sendFile("quadro.png", "image/png", photo), 501)

	p.want(p.save("anthropic", anthropicKey), 200)
	p.want(p.choose("anthropic", ""), 200)
	if st := p.pstatus(); !st.VisionEnabled {
		t.Fatalf("status = %+v", st)
	}
	p.want(p.sendFile("quadro.png", "image/png", photo), 200)
	c := p.anthropic.calls("POST /v1/messages")
	var sent struct {
		Messages []struct {
			Content []struct {
				Type   string
				Source struct {
					Type      string
					MediaType string `json:"media_type"`
				}
			}
		}
	}
	_ = json.Unmarshal([]byte(c[0].body), &sent)
	blocks := sent.Messages[0].Content
	if len(blocks) != 2 || blocks[0].Type != "image" || blocks[0].Source.Type != "base64" || blocks[0].Source.MediaType != "image/png" || blocks[1].Type != "text" {
		t.Fatalf("blocks = %+v", blocks)
	}

	// A chosen model that does not read images: the provider answers 400 and the person is told why.
	p.want(p.save("openai", openaiKey), 200)
	p.want(p.choose("openai", "gpt-x"), 200)
	p.openai.failBody = func(body string) int {
		if strings.Contains(body, "image_url") {
			return 400
		}
		return 0
	}
	r := p.want(p.sendFile("quadro.png", "image/png", photo), 422)
	if !strings.Contains(string(r.body), "attachment_refused") {
		t.Fatalf("body = %s", r.body)
	}
	p.want(p.generate(person), 200)
}

// The keys stored before there was a choice were OpenRouter's, in ai_user_keys. The
// migration moves them, and they keep opening and paying.
func TestKeyFromBeforeTheChoiceStillWorks(t *testing.T) {
	p := withProviders(t, false)
	id := p.userID(person)
	k, _ := ai.ParseSecretKey(secretHx)
	box, _ := ai.NewBox(k)
	sealed, _ := box.Seal(id, ownKey) // as the old code sealed it: bound to the person only
	p.exec(`INSERT INTO ai_user_keys (user_id, ciphertext, hint) VALUES ($1, $2, '7a9z')`, id, sealed)
	// The data statements of 0011_ai_providers.sql.
	for _, q := range []string{
		`INSERT INTO ai_provider_keys (user_id, provider, ciphertext, hint, created_at, updated_at)
			SELECT user_id, 'openrouter', ciphertext, hint, created_at, updated_at FROM ai_user_keys`,
		`INSERT INTO ai_user_choice (user_id, provider) SELECT user_id, 'openrouter' FROM ai_user_keys`,
		`DELETE FROM ai_user_keys`,
	} {
		if _, err := p.pg.Exec(context.Background(), q); err != nil {
			t.Fatal(err)
		}
	}
	if st := p.pstatus(); st.ActiveProvider != "openrouter" || st.OwnKeyHint != "7a9z" || !st.HasOwnKey {
		t.Fatalf("status = %+v", st)
	}
	p.want(p.generate(person), 200)
	if k := p.fake.messageKeys(); len(k) != 1 || k[0] != ownKey || p.balance(person) != 1_000_000 {
		t.Fatalf("calls = %v, balance %d", k, p.balance(person))
	}
	// The screen from before the choice sends no provider: it still means OpenRouter.
	p.want(p.do("PUT", "/api/ai/key", person, map[string]string{"key": ownKey}), 200)
	if n := p.intq(`SELECT count(*) FROM ai_provider_keys WHERE provider = 'openrouter'`); n != 1 {
		t.Fatalf("openrouter keys = %d", n)
	}
}
