package server

import (
	"os"
	"strings"
	"testing"
)

// The AI prompts, the MCP guide and the OpenAPI document name the two roles of #428: a prompt that does
// not list them never offers them to the model. The sizes are logged so a PR can compare them with its base.
func TestPromptsAndSpecNameThePessoaAndIARoles(t *testing.T) {
	t.Logf("tamanho: ttdSystem=%d editSystem=%d mcpGuide=%d", len(ttdSystem), len(editSystem), len(mcpGuide))
	for name, text := range map[string]string{"ttdSystem": ttdSystem, "editSystem": editSystem, "mcpGuide": mcpGuide} {
		if !strings.Contains(text, "destaque, pessoa") || !(strings.Contains(text, "pessoa, ia") || strings.Contains(text, "ia (")) {
			t.Errorf("%s does not list the roles pessoa and ia", name)
		}
	}
	spec, err := os.ReadFile("openapi.json")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(spec), "\"pessoa\",\n              \"ia\",\n              null") {
		t.Error("openapi.json: the role enum of an operation lacks pessoa and ia")
	}
}
