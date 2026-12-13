package repodiagram

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// repoDeExemplo monta um repositório pequeno com compose, Terraform, um módulo Go e
// um compose fora dos monitorados.
func repoDeExemplo(t *testing.T) string {
	t.Helper()
	raiz := t.TempDir()
	arquivos := map[string]string{
		"diagrama.yml": "titulo: exemplo\nmonitorados:\n  - deploy/compose.yaml\n  - \"**/*.tf\"\n  - go.mod\n",
		"deploy/compose.yaml": `services:
  draw:
    image: ghcr.io/x/oute-draw:latest
    depends_on:
      - db
  oauth2-proxy:
    image: quay.io/oauth2-proxy/oauth2-proxy:v7
    depends_on:
      draw:
        condition: service_healthy
  db:
    image: postgres:16
`,
		"outro/compose.yaml": "services:\n  intruso:\n    image: nginx\n",
		"infra/main.tf": `resource "aws_s3_bucket" "logs" {
  bucket = "logs"
}

resource "aws_instance" "web" {
  subnet_id = aws_subnet.main.id
  bucket    = aws_s3_bucket.logs.id
  tags = {
    net = module.net.vpc_id
  }
}

resource "aws_subnet" "main" {
  vpc_id = module.net.vpc_id
}

module "net" {
  source = "./net"
}
`,
		"go.mod":                   "module example.com/app\n\ngo 1.26\n",
		"cmd/app/main.go":          "package main\n\nimport \"example.com/app/internal/lib\"\n\nfunc main() { lib.Run() }\n",
		"internal/lib/lib.go":      "package lib\n\nimport \"fmt\"\n\nfunc Run() { fmt.Println(\"oi\") }\n",
		"internal/lib/lib_test.go": "package lib\n\nimport \"example.com/app/cmd/app\"\n",
	}
	for rel, texto := range arquivos {
		p := filepath.Join(raiz, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(texto), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return raiz
}

func gerarDoExemplo(t *testing.T) string {
	t.Helper()
	raiz := repoDeExemplo(t)
	cfg, err := LoadConfig(filepath.Join(raiz, "diagrama.yml"))
	if err != nil {
		t.Fatal(err)
	}
	codigo, err := Gerar(raiz, cfg)
	if err != nil {
		t.Fatal(err)
	}
	return codigo
}

func TestGerarTrazOsTresTiposEAsConexoes(t *testing.T) {
	codigo := gerarDoExemplo(t)
	esperados := []string{
		`grupo "Compose · deploy/compose.yaml" papel: servico {`,
		`  svc_draw "draw" [icone: conteiner, papel: servico]`,
		`  svc_db "db" [icone: banco, papel: dados]`,
		`  svc_oauth2_proxy "oauth2-proxy" [icone: escudo, papel: seguranca]`,
		`svc_draw > svc_db`,
		`svc_oauth2_proxy > svc_draw`,
		`grupo "Terraform" papel: servico {`,
		`  tf_aws_instance_web "web" [icone: servidor, papel: servico]`,
		`  tf_aws_s3_bucket_logs "logs" [icone: pasta, papel: dados]`,
		`  mod_net "net" [icone: pasta, papel: servico]`,
		`tf_aws_instance_web > tf_aws_subnet_main`,
		`tf_aws_instance_web > tf_aws_s3_bucket_logs`,
		`tf_aws_subnet_main > mod_net`,
		`grupo "Go · go.mod (example.com/app)" papel: servico {`,
		`  go_cmd_app "cmd/app" [icone: codigo, papel: servico]`,
		`  go_internal_lib "internal/lib" [icone: codigo, papel: servico]`,
		`go_cmd_app > go_internal_lib`,
	}
	for _, e := range esperados {
		if !strings.Contains(codigo, e) {
			t.Errorf("falta %q no código:\n%s", e, codigo)
		}
	}
}

func TestGerarIgnoraOQueNaoEMonitorado(t *testing.T) {
	codigo := gerarDoExemplo(t)
	if strings.Contains(codigo, "intruso") {
		t.Errorf("compose fora de `monitorados` entrou:\n%s", codigo)
	}
	// lib_test.go importa cmd/app: se os testes entrassem no grafo, haveria esta aresta.
	if strings.Contains(codigo, "go_internal_lib > go_cmd_app") {
		t.Errorf("arquivo _test.go entrou no grafo:\n%s", codigo)
	}
}

// Toda aresta usa dois nós declarados, e nenhum id se repete: o código tem que ser
// aceito pela linguagem (docs/dsl.md).
func TestGerarArestasSoEntreNosDeclarados(t *testing.T) {
	codigo := gerarDoExemplo(t)
	declarados := map[string]bool{}
	decl := regexp.MustCompile(`^  ([a-z0-9_]+) "`)
	for _, linha := range strings.Split(codigo, "\n") {
		if m := decl.FindStringSubmatch(linha); m != nil {
			if declarados[m[1]] {
				t.Errorf("id repetido %q", m[1])
			}
			declarados[m[1]] = true
		}
	}
	aresta := regexp.MustCompile(`^([a-z0-9_]+) > ([a-z0-9_]+)$`)
	n := 0
	for _, linha := range strings.Split(codigo, "\n") {
		m := aresta.FindStringSubmatch(linha)
		if m == nil {
			continue
		}
		n++
		for _, id := range m[1:] {
			if !declarados[id] {
				t.Errorf("aresta %q usa %q, que não foi declarado", linha, id)
			}
		}
	}
	if n == 0 {
		t.Fatal("nenhuma aresta gerada")
	}
}

func TestGerarEDeterministico(t *testing.T) {
	raiz := repoDeExemplo(t)
	cfg, err := LoadConfig(filepath.Join(raiz, "diagrama.yml"))
	if err != nil {
		t.Fatal(err)
	}
	a, err := Gerar(raiz, cfg)
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 5; i++ {
		b, err := Gerar(raiz, cfg)
		if err != nil {
			t.Fatal(err)
		}
		if a != b {
			t.Fatalf("saídas diferentes na execução %d", i)
		}
	}
}

func TestGerarSemArquivosMonitoradosFalha(t *testing.T) {
	raiz := t.TempDir()
	cfg := Config{Titulo: "vazio", Monitorados: []string{"deploy/compose.yaml"}}
	if _, err := Gerar(raiz, cfg); err == nil {
		t.Fatal("repo sem nenhum arquivo monitorado deveria falhar, para não publicar um diagrama vazio")
	}
}

func TestLoadConfigExigeTituloEMonitorados(t *testing.T) {
	dir := t.TempDir()
	casos := map[string]string{
		"sem titulo":     "monitorados:\n  - go.mod\n",
		"sem monitorado": "titulo: x\n",
		"padrao ruim":    "titulo: x\nmonitorados:\n  - \"[\"\n",
	}
	for nome, texto := range casos {
		arq := filepath.Join(dir, strings.ReplaceAll(nome, " ", "_")+".yml")
		if err := os.WriteFile(arq, []byte(texto), 0o644); err != nil {
			t.Fatal(err)
		}
		if _, err := LoadConfig(arq); err == nil {
			t.Errorf("%s: deveria falhar", nome)
		}
	}
}

func TestCasa(t *testing.T) {
	casos := []struct {
		padrao, rel string
		quer        bool
	}{
		{"deploy/compose.yaml", "deploy/compose.yaml", true},
		{"deploy/compose.yaml", "outro/deploy/compose.yaml", false},
		{"**/*.tf", "main.tf", true},
		{"**/*.tf", "infra/prod/main.tf", true},
		{"**/*.tf", "infra/prod/main.tf.bak", false},
		{"go.mod", "go.mod", true},
		{"go.mod", "sub/go.mod", false},
	}
	for _, c := range casos {
		if got := casa(c.padrao, c.rel); got != c.quer {
			t.Errorf("casa(%q, %q) = %v, quer %v", c.padrao, c.rel, got, c.quer)
		}
	}
}

func TestQuoteEscapaEUnicaLinhas(t *testing.T) {
	if got, quer := quote("a \"b\"\\c\n  d"), `"a \"b\"\\c d"`; got != quer {
		t.Fatalf("quote = %s, quer %s", got, quer)
	}
}

func TestIdsDaLinguagemNaoColidemComPalavras(t *testing.T) {
	d := &diagrama{ids: map[string]bool{}}
	if id := d.novoId("svc", "grupo"); id != "svc_grupo" {
		t.Fatalf("id = %q", id)
	}
	if a, b := d.novoId("svc", "x-y"), d.novoId("svc", "x_y"); a == b {
		t.Fatalf("ids iguais para nomes diferentes: %q", a)
	}
}

func TestGerarSemFonteReconhecidaFalha(t *testing.T) {
	raiz := t.TempDir()
	if err := os.WriteFile(filepath.Join(raiz, "notas.md"), []byte("texto\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	cfg := Config{Titulo: "x", Monitorados: []string{"*.md"}}
	if _, err := Gerar(raiz, cfg); err == nil {
		t.Fatal("arquivo monitorado sem serviço, recurso nem módulo Go deveria falhar")
	}
}

func TestGerarComposeInvalidoFalha(t *testing.T) {
	raiz := t.TempDir()
	if err := os.MkdirAll(filepath.Join(raiz, "deploy"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(raiz, "deploy", "compose.yaml"), []byte("services: [\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	cfg := Config{Titulo: "x", Monitorados: []string{"deploy/compose.yaml"}}
	if _, err := Gerar(raiz, cfg); err == nil {
		t.Fatal("compose que não é YAML deveria falhar")
	}
}

func TestGerarGoModSemModuleFalha(t *testing.T) {
	raiz := t.TempDir()
	if err := os.WriteFile(filepath.Join(raiz, "go.mod"), []byte("go 1.26\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	cfg := Config{Titulo: "x", Monitorados: []string{"go.mod"}}
	if _, err := Gerar(raiz, cfg); err == nil {
		t.Fatal("go.mod sem a linha module deveria falhar")
	}
}

func TestLoadConfigYAMLQuebradoFalha(t *testing.T) {
	arq := filepath.Join(t.TempDir(), "diagrama.yml")
	if err := os.WriteFile(arq, []byte("titulo: [\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadConfig(arq); err == nil {
		t.Fatal("YAML quebrado deveria falhar")
	}
}

// Referência sem atributo, com índice e em lista vira conexão.
func TestTerraformReferenciasSemAtributoEComIndice(t *testing.T) {
	raiz := t.TempDir()
	tf := `resource "aws_db_instance" "main" {
  engine = "postgres"
}

resource "aws_instance" "web" {
  count      = 2
  depends_on = [aws_db_instance.main, module.net]
  subnet_id  = aws_instance.web[0].id
}

module "net" {
  source = "./net"
}
`
	if err := os.WriteFile(filepath.Join(raiz, "main.tf"), []byte(tf), 0o644); err != nil {
		t.Fatal(err)
	}
	codigo, err := Gerar(raiz, Config{Titulo: "x", Monitorados: []string{"**/*.tf"}})
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range []string{
		"tf_aws_instance_web > tf_aws_db_instance_main",
		"tf_aws_instance_web > mod_net",
	} {
		if !strings.Contains(codigo, e) {
			t.Errorf("falta a conexão %q:\n%s", e, codigo)
		}
	}
	// Autorreferência (web[0].id) não vira aresta de um nó para ele mesmo.
	if strings.Contains(codigo, "tf_aws_instance_web > tf_aws_instance_web") {
		t.Errorf("autorreferência virou aresta:\n%s", codigo)
	}
}

func TestLoadConfigTituloSemQuebraEDesenho(t *testing.T) {
	arq := filepath.Join(t.TempDir(), "diagrama.yml")
	texto := "titulo: |\n  oute\n  draw\ndesenho: \" abc123 \"\nmonitorados:\n  - go.mod\n"
	if err := os.WriteFile(arq, []byte(texto), 0o644); err != nil {
		t.Fatal(err)
	}
	cfg, err := LoadConfig(arq)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Titulo != "oute draw" {
		t.Errorf("título = %q", cfg.Titulo)
	}
	if cfg.Desenho != "abc123" {
		t.Errorf("desenho = %q", cfg.Desenho)
	}
}
