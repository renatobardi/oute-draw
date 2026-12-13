package repodiagram

import (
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
		Jobs map[string]struct {
			If string `yaml:"if"`
		} `yaml:"jobs"`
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
	job, ok := wf.Jobs["diagrama"]
	if !ok {
		t.Fatal("falta o job `diagrama`")
	}
	if !strings.Contains(job.If, "github.event.pull_request.head.repo.full_name == github.repository") {
		t.Errorf("o job precisa recusar PR de fork: if = %q", job.If)
	}
}
