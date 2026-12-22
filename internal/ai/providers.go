package ai

import (
	"context"
	"net/http"
	"regexp"
	"sort"
)

// Provider is one company whose API a person may bring their own key for. The list is
// closed and lives here: nobody types an address, so the server only ever calls these.
type Provider struct {
	ID   string
	Name string
	// BaseURL is the API root. Every provider but Anthropic speaks the OpenAI chat format.
	BaseURL string
	// Native names the adapter of a provider with its own format; "" is the OpenAI format.
	Native string
	// KeyExample is what the start of a key looks like, shown in the empty field.
	KeyExample string
	// DefaultModel is used until the person picks one from the provider's list. Empty: the
	// person has to pick (OpenRouter is the exception: it follows DRAW_AI_MODEL).
	DefaultModel string
}

// OpenRouter is the provider of the house key and of the keys stored before there was a choice.
const OpenRouter = "openrouter"

const nativeAnthropic = "anthropic"

// providers, in the order the screen shows them.
var providers = []Provider{
	{ID: OpenRouter, Name: "OpenRouter", BaseURL: DefaultBaseURL, KeyExample: "sk-or-v1-…"},
	{ID: "openai", Name: "OpenAI", BaseURL: "https://api.openai.com/v1", KeyExample: "sk-…"},
	{ID: "anthropic", Name: "Anthropic", BaseURL: "https://api.anthropic.com", Native: nativeAnthropic, KeyExample: "sk-ant-…", DefaultModel: "claude-opus-5-6"},
	{ID: "google", Name: "Google Gemini", BaseURL: "https://generativelanguage.googleapis.com/v1beta/openai", KeyExample: "AIza…"},
	{ID: "groq", Name: "Groq", BaseURL: "https://api.groq.com/openai/v1", KeyExample: "gsk_…"},
	{ID: "mistral", Name: "Mistral", BaseURL: "https://api.mistral.ai/v1"},
	{ID: "deepseek", Name: "DeepSeek", BaseURL: "https://api.deepseek.com/v1", KeyExample: "sk-…"},
}

// Providers returns the list of providers a key may be stored for.
func Providers() []Provider { return append([]Provider(nil), providers...) }

// ProviderByID finds a provider of the list.
func ProviderByID(id string) (Provider, bool) {
	for _, p := range providers {
		if p.ID == id {
			return p, true
		}
	}
	return Provider{}, false
}

// modelShape is what a model name may look like. Like the key shape, it is a closed list of
// characters: the name goes into a JSON body and, for one provider, nowhere near a URL.
var modelShape = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,119}$`)

// ValidModelShape reports whether s may be the name of a model.
func ValidModelShape(s string) bool { return modelShape.MatchString(s) }

// maxModels bounds the list shown to a person: OpenRouter alone lists hundreds.
const maxModels = 1000

// base is where a provider is called: its fixed address, unless a test replaced it.
func (s *Service) base(p Provider) string {
	if u := s.cfg.BaseURLs[p.ID]; u != "" {
		return u
	}
	if p.ID == OpenRouter && s.cfg.BaseURL != "" {
		return s.cfg.BaseURL
	}
	return p.BaseURL
}

// listModels asks the provider which models the key may call. It costs nothing, so it is
// also how a key is checked before it is stored.
func (s *Service) listModels(ctx context.Context, p Provider, key string) ([]string, error) {
	var ids []string
	if p.Native == nativeAnthropic {
		var err error
		if ids, err = s.anthropicModels(ctx, p, key); err != nil {
			return nil, err
		}
	} else {
		var out struct {
			Data []struct {
				ID string `json:"id"`
			} `json:"data"`
		}
		if err := s.do(ctx, s.base(p), key, http.MethodGet, "/models", nil, &out); err != nil {
			return nil, err
		}
		for _, m := range out.Data {
			ids = append(ids, m.ID)
		}
	}
	// What a provider answers is not trusted to be a list of names: anything else is dropped.
	clean := ids[:0]
	seen := map[string]bool{}
	for _, id := range ids {
		if ValidModelShape(id) && !seen[id] && len(clean) < maxModels {
			seen[id] = true
			clean = append(clean, id)
		}
	}
	sort.Strings(clean)
	return clean, nil
}
