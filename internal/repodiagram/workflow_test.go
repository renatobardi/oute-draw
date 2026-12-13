package repodiagram

import (
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"strings"
	"testing"

	"go.yaml.in/yaml/v4"
)

// O workflow só pode disparar nos arquivos de diagrama.yml, e não pode usar
// pull_request_target (PR de fork receberia o segredo).
func TestWorkflowDisparaSoNosMonitorados(t *testing.T) {
	cfg, err := LoadConfig(filepath.Join("..", "..", "diagrama.yml"))
	if err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(filepath.Join("..", "..", "docs", "ci", "diagrama.yml"))
	if err != nil {
		t.Fatal(err)
	}
	var wf struct {
		On map[string]struct {
			Paths []string `yaml:"paths"`
		} `yaml:"on"`
		Jobs map[string]map[string]any `yaml:"jobs"`
	}
	if err := yaml.Unmarshal(raw, &wf); err != nil {
		t.Fatal(err)
	}
	esperado := append([]string(nil), cfg.Monitorados...)
	sort.Strings(esperado)
	for _, evento := range []string{"pull_request", "push"} {
		caminhos, ok := wf.On[evento]
		if !ok {
			t.Fatalf("workflow sem o evento %s", evento)
		}
		got := append([]string(nil), caminhos.Paths...)
		sort.Strings(got)
		if !reflect.DeepEqual(got, esperado) {
			t.Errorf("paths de %s = %v, quer os monitorados %v", evento, got, esperado)
		}
	}
	if _, ok := wf.On["pull_request_target"]; ok {
		t.Error("o workflow não pode disparar em pull_request_target")
	}
	// Só os jobs de publicação recebem o segredo, e o job que gera o código não recebe.
	// Os jobs de PR recusam fork.
	for nome, j := range wf.Jobs {
		texto, err := yaml.Marshal(j)
		if err != nil {
			t.Fatal(err)
		}
		se, _ := j["if"].(string)
		temSegredo := strings.Contains(string(texto), "secrets.DRAW_TOKEN")
		quer := nome == "publicar-pr" || nome == "publicar-main"
		if temSegredo != quer {
			t.Errorf("job %s: segredo = %v, quer %v", nome, temSegredo, quer)
		}
		if nome == "gerar" || nome == "publicar-pr" {
			if !strings.Contains(se, "github.event.pull_request.head.repo.full_name == github.repository") {
				t.Errorf("job %s precisa recusar PR de fork: if = %q", nome, se)
			}
		}
	}
	// Gravar no desenho da main só a partir da main, também em execução manual.
	if pub := wf.Jobs["publicar-main"]; !strings.Contains(fmt.Sprint(pub["if"]), "github.ref == 'refs/heads/main'") {
		t.Errorf("publicar-main precisa exigir a main: if = %v", pub["if"])
	}
	if _, ok := wf.On["workflow_dispatch"]; !ok {
		t.Error("falta workflow_dispatch (copiar o arquivo para a main não dispara sem ele)")
	}
}
