package inventario

import (
	"errors"
	"path/filepath"
	"strings"
	"testing"
)

func TestCarregarCatalogo(t *testing.T) {
	cat, err := CarregarCatalogo(catalogoFicticio(t))
	if err != nil {
		t.Fatal(err)
	}
	if got := cat.LXCs["app-prd"]; got.IP != "192.0.2.10" || got.Porta != 3000 || got.URL != "app.exemplo.example" {
		t.Fatalf("LXC app-prd: %+v", got)
	}
	if len(cat.LXCs) != 2 {
		t.Fatalf("esperava 2 LXCs, veio %d", len(cat.LXCs))
	}
	if len(cat.Vhosts) != 1 || cat.Vhosts[0].Upstream != "app-prd" {
		t.Fatalf("upstream deve vir sem o prefixo resource:, veio %+v", cat.Vhosts)
	}
}

func TestCarregarCatalogoTipoDiferenteDaPasta(t *testing.T) {
	raiz := catalogoFicticio(t)
	// Uma entidade de vhost guardada na pasta de LXC: o erro tem que aparecer.
	escreve(t, filepath.Join(raiz, "lxc", "fora.yaml"), vhostApp)
	_, err := CarregarCatalogo(raiz)
	if err == nil || !strings.Contains(err.Error(), "esperado \"lxc\"") {
		t.Fatalf("esperava erro de tipo, veio %v", err)
	}
}

func TestCarregarCatalogoPastaFaltando(t *testing.T) {
	raiz := t.TempDir()
	escreve(t, filepath.Join(raiz, "lxc", "app-prd.yaml"), lxcApp)
	if _, err := CarregarCatalogo(raiz); err == nil {
		t.Fatal("pasta vhost faltando devia dar erro, não catálogo vazio")
	}
}

func TestCarregarCatalogoLXCDuplicado(t *testing.T) {
	raiz := catalogoFicticio(t)
	escreve(t, filepath.Join(raiz, "lxc", "copia.yaml"), lxcApp)
	if _, err := CarregarCatalogo(raiz); err == nil || !strings.Contains(err.Error(), "duas vezes") {
		t.Fatalf("esperava erro de LXC duplicado, veio %v", err)
	}
}

func TestCarregarCatalogoSemNome(t *testing.T) {
	raiz := catalogoFicticio(t)
	escreve(t, filepath.Join(raiz, "lxc", "sem-nome.yaml"), "spec:\n  type: lxc\n")
	if _, err := CarregarCatalogo(raiz); err == nil || !strings.Contains(err.Error(), "metadata.name") {
		t.Fatalf("esperava erro de nome, veio %v", err)
	}
}

func TestParsePctList(t *testing.T) {
	// Com e sem a coluna Lock: o nome é sempre a última coluna.
	lxcs, err := ParsePctList("VMID       Status     Lock         Name\n" +
		"902        stopped    backup       db-prd\n" +
		"901        running                 app-prd\n\n")
	if err != nil {
		t.Fatal(err)
	}
	if len(lxcs) != 2 || lxcs[0].Nome != "app-prd" || lxcs[0].VMID != 901 || lxcs[0].Status != "running" {
		t.Fatalf("ordem ou campos errados: %+v", lxcs)
	}
	if lxcs[1].Nome != "db-prd" || lxcs[1].Status != "stopped" {
		t.Fatalf("linha com Lock: %+v", lxcs[1])
	}
}

func TestParsePctListLinhaCurta(t *testing.T) {
	if _, err := ParsePctList("901 running\n"); err == nil {
		t.Fatal("linha com 2 campos devia ser erro")
	}
}

func TestParsePctListVMIDInvalido(t *testing.T) {
	if _, err := ParsePctList("abc running app\n"); err == nil {
		t.Fatal("VMID não numérico devia ser erro")
	}
}

func TestParseDockerPs(t *testing.T) {
	conts, err := ParseDockerPs(dockerDB + "\n\n" + dockerApp + "\n")
	if err != nil {
		t.Fatal(err)
	}
	if len(conts) != 2 || conts[0].Nome != "app" {
		t.Fatalf("ordem: %+v", conts)
	}
	if got := conts[0].Portas; len(got) != 1 || got[0] != "3000/tcp" {
		t.Fatalf("portas com mapeamento: %v", got)
	}
	if got := conts[1].Portas; len(got) != 1 || got[0] != "5432/tcp" {
		t.Fatalf("porta só exposta: %v", got)
	}
}

func TestParseDockerPsErros(t *testing.T) {
	if _, err := ParseDockerPs("não é json\n"); err == nil {
		t.Fatal("linha que não é JSON devia ser erro")
	}
	if _, err := ParseDockerPs(`{"Image":"x"}` + "\n"); err == nil {
		t.Fatal("container sem nome devia ser erro")
	}
}

func TestParseServerNames(t *testing.T) {
	texto := "# server_name comentado.example;\nserver_name app.exemplo.example  www.exemplo.example;\nserver_name _;\n"
	got := ParseServerNames(texto)
	want := []string{"app.exemplo.example", "www.exemplo.example"}
	if strings.Join(got, ",") != strings.Join(want, ",") {
		t.Fatalf("nomes: %v", got)
	}
}

func TestLerObservado(t *testing.T) {
	f := hostFicticio()
	obs, avisos, err := LerObservado(f, nginxFicticio(t, "app.exemplo.example"))
	if err != nil {
		t.Fatal(err)
	}
	if len(avisos) != 0 {
		t.Fatalf("sem falha não há aviso: %v", avisos)
	}
	if len(obs.LXCs) != 2 || !obs.LXCs[0].ContainersLidos || len(obs.LXCs[0].Containers) != 1 {
		t.Fatalf("LXCs lidos: %+v", obs.LXCs)
	}
	if strings.Join(obs.NomesServidor, ",") != "app.exemplo.example" {
		t.Fatalf("server_name: %v", obs.NomesServidor)
	}
}

func TestLerObservadoPctFalhaAborta(t *testing.T) {
	f := hostFicticio()
	f.erros["pct list"] = errors.New("saída de erro")
	if _, _, err := LerObservado(f, nginxFicticio(t, "x.example")); err == nil {
		t.Fatal("pct list falhando devia abortar a coleta")
	}
}

func TestLerObservadoNginxFaltandoAborta(t *testing.T) {
	f := hostFicticio()
	if _, _, err := LerObservado(f, filepath.Join(t.TempDir(), "nao-existe")); err == nil {
		t.Fatal("pasta do nginx faltando devia abortar, senão todo vhost sumiria")
	}
}

func TestLerObservadoDockerFalhaViraAviso(t *testing.T) {
	f := hostFicticio()
	f.erros[chaveDocker902] = errors.New("docker indisponível")
	obs, avisos, err := LerObservado(f, nginxFicticio(t))
	if err != nil {
		t.Fatalf("falha de um LXC não derruba a coleta: %v", err)
	}
	if len(avisos) != 1 || !strings.Contains(avisos[0], "db-prd") {
		t.Fatalf("aviso esperado para db-prd: %v", avisos)
	}
	for _, l := range obs.LXCs {
		if l.Nome == "db-prd" && l.ContainersLidos {
			t.Fatal("containers de db-prd não foram lidos: não pode marcar como lidos")
		}
	}
}

func TestLerObservadoLXCParadoNaoEConsultado(t *testing.T) {
	f := hostFicticio()
	f.saidas["pct list"] = "VMID Status Lock Name\n901 running - app-prd\n902 stopped - db-prd\n"
	obs, avisos, err := LerObservado(f, nginxFicticio(t))
	if err != nil || len(avisos) != 0 {
		t.Fatalf("parado não é erro nem aviso: %v %v", err, avisos)
	}
	for _, c := range f.chamadas {
		if strings.Contains(c, "902") {
			t.Fatalf("LXC parado não pode ser consultado por pct exec: %s", c)
		}
	}
	for _, l := range obs.LXCs {
		if l.Nome == "db-prd" && l.ContainersLidos {
			t.Fatal("LXC parado não tem containers lidos")
		}
	}
}

func TestCarregarCatalogoYAMLInvalido(t *testing.T) {
	raiz := catalogoFicticio(t)
	escreve(t, filepath.Join(raiz, "lxc", "quebrado.yaml"), "spec: [não fecha\n")
	if _, err := CarregarCatalogo(raiz); err == nil {
		t.Fatal("YAML inválido devia dar erro")
	}
}
