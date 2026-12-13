// Package repodiagram gera, a partir de um repositório, o código de um diagrama na
// linguagem de diagrama do Draw (docs/dsl.md): os serviços do docker compose, os
// recursos e módulos do Terraform e os pacotes de cada módulo Go.
//
// Quais arquivos entram é o que diagrama.yml diz em `monitorados`. A ordem de
// tudo é determinística: o mesmo repositório gera o mesmo código.
package repodiagram

import (
	"fmt"
	"go/parser"
	"go/token"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"go.yaml.in/yaml/v4"
)

// Config é o diagrama.yml da raiz do repositório.
type Config struct {
	// Titulo é o nome dos desenhos de PR (antes e depois) no Draw.
	Titulo string `yaml:"titulo"`
	// Desenho é o id do desenho do repo no Draw, o que a main atualiza a cada merge.
	// Quem configura copia o id da URL do desenho (/scene/<id>). Sem ele a main não publica.
	Desenho string `yaml:"desenho"`
	// Monitorados são os caminhos (glob, com `**/` para qualquer pasta) que entram no
	// diagrama. O workflow dispara só quando um deles muda.
	Monitorados []string `yaml:"monitorados"`
}

// LoadConfig lê e confere o diagrama.yml.
func LoadConfig(file string) (Config, error) {
	var c Config
	raw, err := os.ReadFile(file)
	if err != nil {
		return c, err
	}
	if err := yaml.Unmarshal(raw, &c); err != nil {
		return c, fmt.Errorf("%s: %w", file, err)
	}
	// Título vai para o comentário e para o nome do desenho: sem quebra de linha.
	c.Titulo = strings.Join(strings.Fields(c.Titulo), " ")
	c.Desenho = strings.TrimSpace(c.Desenho)
	if c.Titulo == "" {
		return c, fmt.Errorf("%s: falta `titulo`", file)
	}
	if len(c.Monitorados) == 0 {
		return c, fmt.Errorf("%s: falta `monitorados`", file)
	}
	for _, p := range c.Monitorados {
		if !validGlob(p) {
			return c, fmt.Errorf("%s: padrão inválido %q", file, p)
		}
	}
	return c, nil
}

// Gerar devolve o código do diagrama do repositório em `raiz`. Falha se nenhum
// arquivo monitorado existir: um diagrama vazio publicado por engano apagaria o
// desenho anterior.
func Gerar(raiz string, cfg Config) (string, error) {
	arquivos, err := monitorados(raiz, cfg.Monitorados)
	if err != nil {
		return "", err
	}
	if len(arquivos) == 0 {
		return "", fmt.Errorf("nenhum arquivo monitorado existe em %s", raiz)
	}
	d := &diagrama{ids: map[string]bool{}}
	var tf []arquivoTF
	var modulos []string
	for _, rel := range arquivos {
		raw, err := os.ReadFile(filepath.Join(raiz, filepath.FromSlash(rel)))
		if err != nil {
			return "", err
		}
		switch {
		case strings.HasSuffix(rel, ".tf"):
			tf = append(tf, arquivoTF{rel: rel, texto: string(raw)})
		case strings.HasSuffix(rel, ".yml"), strings.HasSuffix(rel, ".yaml"):
			if err := d.compose(rel, raw); err != nil {
				return "", err
			}
		case path.Base(rel) == "go.mod":
			modulos = append(modulos, path.Dir(rel))
		}
	}
	d.terraform(tf)
	for _, dir := range modulos {
		if err := d.pacotesGo(raiz, dir); err != nil {
			return "", err
		}
	}
	if len(d.grupos) == 0 {
		return "", fmt.Errorf("os arquivos monitorados não têm serviços, recursos nem módulos Go")
	}
	return d.render(cfg.Titulo, cfg.Monitorados), nil
}

// monitorados lista, em ordem, os arquivos do repo que casam com algum padrão.
func monitorados(raiz string, padroes []string) ([]string, error) {
	var achados []string
	err := filepath.WalkDir(raiz, func(p string, e fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if e.IsDir() {
			if p != raiz && pastaIgnorada(e.Name()) {
				return filepath.SkipDir
			}
			return nil
		}
		rel, err := filepath.Rel(raiz, p)
		if err != nil {
			return err
		}
		rel = filepath.ToSlash(rel)
		for _, padrao := range padroes {
			if casa(padrao, rel) {
				achados = append(achados, rel)
				break
			}
		}
		return nil
	})
	sort.Strings(achados)
	return achados, err
}

func pastaIgnorada(nome string) bool {
	switch nome {
	case ".git", "node_modules", "vendor", "dist", "testdata":
		return true
	}
	return strings.HasPrefix(nome, ".") && nome != "."
}

// validGlob diz se o padrão é aceito: `**/` no começo e um glob do path.Match depois.
func validGlob(padrao string) bool {
	_, err := path.Match(strings.TrimPrefix(padrao, "**/"), "")
	return err == nil
}

// casa diz se o caminho relativo `rel` casa com `padrao`. `**/x` casa com x em
// qualquer pasta, inclusive na raiz.
func casa(padrao, rel string) bool {
	if resto, ok := strings.CutPrefix(padrao, "**/"); ok {
		for r := rel; ; {
			if ok, _ := path.Match(resto, r); ok {
				return true
			}
			i := strings.Index(r, "/")
			if i < 0 {
				return false
			}
			r = r[i+1:]
		}
	}
	ok, _ := path.Match(padrao, rel)
	return ok
}

// diagrama acumula os grupos (uma fonte por grupo) e as conexões entre eles.
type diagrama struct {
	ids     map[string]bool
	grupos  []grupo
	arestas [][2]string
}

type grupo struct {
	rotulo string
	papel  string
	nos    []no
}

type no struct {
	id, rotulo, icone, papel string
}

// novoId devolve um id de nó da linguagem (letras, números e `_`), único no diagrama.
// O prefixo evita colisão com as palavras da linguagem (grupo, estilo, ...).
func (d *diagrama) novoId(prefixo, nome string) string {
	base := strings.Trim(nonIdent.ReplaceAllString(strings.ToLower(prefixo+"_"+nome), "_"), "_")
	id := base
	for n := 2; d.ids[id]; n++ {
		id = fmt.Sprintf("%s_%d", base, n)
	}
	d.ids[id] = true
	return id
}

var nonIdent = regexp.MustCompile(`[^a-z0-9]+`)

// render escreve o código. Um nó sem papel herda o do grupo.
func (d *diagrama) render(titulo string, monitorados []string) string {
	var b strings.Builder
	fmt.Fprintf(&b, "// %s: gerado por repo-diagram. Não edite à mão: a próxima atualização troca o código inteiro.\n", titulo)
	fmt.Fprintf(&b, "// Monitorados (diagrama.yml): %s\n", strings.Join(monitorados, ", "))
	b.WriteString("estilo direcao: baixo\n\n")
	for _, g := range d.grupos {
		fmt.Fprintf(&b, "grupo %s papel: %s {\n", quote(g.rotulo), g.papel)
		for _, n := range g.nos {
			fmt.Fprintf(&b, "  %s %s [icone: %s, papel: %s]\n", n.id, quote(n.rotulo), n.icone, n.papel)
		}
		b.WriteString("}\n\n")
	}
	for _, a := range d.arestas {
		fmt.Fprintf(&b, "%s > %s\n", a[0], a[1])
	}
	return b.String()
}

// quote põe um texto entre aspas da linguagem: uma linha, `\` e `"` escapados.
func quote(s string) string {
	s = strings.Join(strings.Fields(s), " ")
	s = strings.ReplaceAll(s, `\`, `\\`)
	s = strings.ReplaceAll(s, `"`, `\"`)
	return `"` + s + `"`
}

// compose lê um arquivo de docker compose. Um YAML sem `services` é ignorado.
func (d *diagrama) compose(rel string, raw []byte) error {
	var f struct {
		Services map[string]struct {
			Image     string   `yaml:"image"`
			DependsOn any      `yaml:"depends_on"`
			Links     []string `yaml:"links"`
		} `yaml:"services"`
	}
	if err := yaml.Unmarshal(raw, &f); err != nil {
		return fmt.Errorf("%s: %w", rel, err)
	}
	if len(f.Services) == 0 {
		return nil
	}
	nomes := make([]string, 0, len(f.Services))
	for n := range f.Services {
		nomes = append(nomes, n)
	}
	sort.Strings(nomes)
	g := grupo{rotulo: "Compose · " + rel, papel: "servico"}
	ids := map[string]string{}
	for _, n := range nomes {
		s := f.Services[n]
		icone, papel := iconeDeImagem(s.Image)
		id := d.novoId("svc", n)
		ids[n] = id
		g.nos = append(g.nos, no{id: id, rotulo: n, icone: icone, papel: papel})
	}
	d.grupos = append(d.grupos, g)
	for _, n := range nomes {
		s := f.Services[n]
		alvos := append(dependenciasDe(s.DependsOn), s.Links...)
		sort.Strings(alvos)
		for _, alvo := range alvos {
			// `links` aceita `servico:apelido`; o nome do serviço vem antes dos dois pontos.
			nome, _, _ := strings.Cut(alvo, ":")
			if para, ok := ids[nome]; ok && para != ids[n] {
				d.arestas = append(d.arestas, [2]string{ids[n], para})
			}
		}
	}
	return nil
}

// dependenciasDe lê depends_on, que pode ser lista ou mapa.
func dependenciasDe(v any) []string {
	var out []string
	switch x := v.(type) {
	case []any:
		for _, e := range x {
			if s, ok := e.(string); ok {
				out = append(out, s)
			}
		}
	case map[string]any:
		for k := range x {
			out = append(out, k)
		}
	}
	return out
}

// iconeDeImagem escolhe ícone e papel pelo nome da imagem do serviço.
func iconeDeImagem(imagem string) (string, string) {
	im := strings.ToLower(imagem)
	switch {
	case containsAny(im, "postgres", "mysql", "mariadb", "redis", "mongo", "supabase"):
		return "banco", "dados"
	case containsAny(im, "rabbit", "kafka", "nats", "nsq"):
		return "fila", "mensageria"
	case containsAny(im, "nginx", "traefik", "caddy", "haproxy"):
		return "rede", "externo"
	case containsAny(im, "oauth2-proxy", "keycloak", "authelia", "vault"):
		return "escudo", "seguranca"
	}
	return "conteiner", "servico"
}

func containsAny(s string, subs ...string) bool {
	for _, sub := range subs {
		if strings.Contains(s, sub) {
			return true
		}
	}
	return false
}

// arquivoTF é um .tf monitorado, lido antes de montar as conexões.
type arquivoTF struct {
	rel   string
	texto string
}

// bloco é um resource ou um module do Terraform, com o texto do corpo.
type bloco struct {
	chave  string // `tipo.nome` ou `module.nome`
	tipo   string
	nome   string
	corpo  strings.Builder
	noDiag no
}

var (
	tfResource = regexp.MustCompile(`^\s*resource\s+"([^"]+)"\s+"([^"]+)"\s*\{`)
	tfModule   = regexp.MustCompile(`^\s*module\s+"([^"]+)"\s*\{`)
	// `tipo.nome.atributo` dentro de um bloco: a referência a outro recurso.
	// Aceita `tipo.nome`, `tipo.nome[0]`, `module.nome` seguido de `.`, espaço, vírgula,
	// `]`, `)` ou fim de linha. Não tenta entender a expressão inteira.
	tfRef    = regexp.MustCompile(`\b([a-z][a-z0-9]*(?:_[a-z0-9]+)*)\.([A-Za-z_][A-Za-z0-9_-]*)(?:\[[^\]]*\])?(?:[.\s,\])}]|$)`)
	tfModRef = regexp.MustCompile(`\bmodule\.([A-Za-z_][A-Za-z0-9_-]*)(?:[.\s,\])}]|$)`)
)

// terraform monta um nó por recurso ou módulo e uma conexão por referência entre eles.
// Limite: o corpo do bloco é achado contando chaves por linha, sem entender strings
// com chaves dentro; um bloco assim pode ser lido errado.
func (d *diagrama) terraform(arquivos []arquivoTF) {
	if len(arquivos) == 0 {
		return
	}
	var blocos []*bloco
	porChave := map[string]*bloco{}
	for _, a := range arquivos {
		var atual *bloco
		profundidade := 0
		for _, linha := range strings.Split(a.texto, "\n") {
			if atual == nil {
				if m := tfResource.FindStringSubmatch(linha); m != nil {
					atual = &bloco{chave: m[1] + "." + m[2], tipo: m[1], nome: m[2]}
				} else if m := tfModule.FindStringSubmatch(linha); m != nil {
					atual = &bloco{chave: "module." + m[1], tipo: "module", nome: m[1]}
				}
				if atual == nil {
					continue
				}
				profundidade = 0
				blocos = append(blocos, atual)
				porChave[atual.chave] = atual
			}
			atual.corpo.WriteString(linha + "\n")
			profundidade += strings.Count(linha, "{") - strings.Count(linha, "}")
			if profundidade <= 0 {
				atual = nil
			}
		}
	}
	if len(blocos) == 0 {
		return
	}
	g := grupo{rotulo: "Terraform", papel: "servico"}
	for _, b := range blocos {
		if b.tipo == "module" {
			b.noDiag = no{id: d.novoId("mod", b.nome), rotulo: b.nome, icone: "pasta", papel: "servico"}
		} else {
			icone, papel := iconeDeRecurso(b.tipo)
			b.noDiag = no{id: d.novoId("tf", b.chave), rotulo: b.nome, icone: icone, papel: papel}
		}
		g.nos = append(g.nos, b.noDiag)
	}
	d.grupos = append(d.grupos, g)
	for _, b := range blocos {
		alvos := map[string]bool{}
		for _, m := range tfRef.FindAllStringSubmatch(b.corpo.String(), -1) {
			alvos[m[1]+"."+m[2]] = true
		}
		for _, m := range tfModRef.FindAllStringSubmatch(b.corpo.String(), -1) {
			alvos["module."+m[1]] = true
		}
		chaves := make([]string, 0, len(alvos))
		for k := range alvos {
			chaves = append(chaves, k)
		}
		sort.Strings(chaves)
		for _, k := range chaves {
			alvo, ok := porChave[k]
			if ok && alvo != b {
				d.arestas = append(d.arestas, [2]string{b.noDiag.id, alvo.noDiag.id})
			}
		}
	}
}

// iconeDeRecurso escolhe ícone e papel pelo tipo do recurso (ex.: aws_db_instance).
func iconeDeRecurso(tipo string) (string, string) {
	regras := []struct {
		trechos []string
		icone   string
		papel   string
	}{
		{[]string{"db_", "rds", "sql_", "dynamodb", "redis", "elasticache", "mongo", "database"}, "banco", "dados"},
		{[]string{"sqs", "sns", "pubsub", "kinesis", "eventbridge", "mq_"}, "fila", "mensageria"},
		{[]string{"lambda", "cloud_function", "cloudfunctions", "cloud_run", "_function"}, "funcao", "servico"},
		{[]string{"iam_", "kms", "secret", "_key"}, "chave", "seguranca"},
		{[]string{"bucket", "_storage", "efs", "ebs"}, "pasta", "dados"},
		{[]string{"route53", "dns", "cloudfront", "_lb", "alb", "elb", "gateway", "vpc", "subnet", "security_group", "firewall", "network"}, "rede", "externo"},
		{[]string{"instance", "compute", "_vm", "ecs", "eks", "kubernetes", "container", "server"}, "servidor", "servico"},
	}
	for _, r := range regras {
		if containsAny(tipo, r.trechos...) {
			return r.icone, r.papel
		}
	}
	return "nuvem", "servico"
}

// pacotesGo lê o go.mod de `dir` e monta um nó por pacote interno e uma conexão por
// import entre pacotes do mesmo módulo. Só lê imports; não compila nada.
func (d *diagrama) pacotesGo(raiz, dir string) error {
	mod, err := modulePath(filepath.Join(raiz, filepath.FromSlash(dir), "go.mod"))
	if err != nil {
		return err
	}
	base := filepath.Join(raiz, filepath.FromSlash(dir))
	deps := map[string]map[string]bool{} // caminho do pacote (relativo ao módulo) -> imports internos
	err = filepath.WalkDir(base, func(p string, e fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if e.IsDir() {
			if p != base && pastaIgnorada(e.Name()) {
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(e.Name(), ".go") || strings.HasSuffix(e.Name(), "_test.go") {
			return nil
		}
		f, err := parser.ParseFile(token.NewFileSet(), p, nil, parser.ImportsOnly)
		if err != nil {
			return fmt.Errorf("%s: %w", p, err)
		}
		pkg, err := filepath.Rel(base, filepath.Dir(p))
		if err != nil {
			return err
		}
		pkg = filepath.ToSlash(pkg)
		if deps[pkg] == nil {
			deps[pkg] = map[string]bool{}
		}
		for _, imp := range f.Imports {
			caminho, err := strconv.Unquote(imp.Path.Value)
			if err != nil {
				return err
			}
			if caminho == mod || strings.HasPrefix(caminho, mod+"/") {
				deps[pkg][strings.TrimPrefix(strings.TrimPrefix(caminho, mod), "/")] = true
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	pacotes := make([]string, 0, len(deps))
	for p := range deps {
		pacotes = append(pacotes, p)
	}
	sort.Strings(pacotes)
	g := grupo{rotulo: "Go · " + path.Join(dir, "go.mod") + " (" + mod + ")", papel: "servico"}
	ids := map[string]string{}
	for _, p := range pacotes {
		rotulo := p
		if rotulo == "." {
			rotulo = path.Base(mod)
		}
		id := d.novoId("go", p)
		ids[p] = id
		g.nos = append(g.nos, no{id: id, rotulo: rotulo, icone: "codigo", papel: "servico"})
	}
	d.grupos = append(d.grupos, g)
	for _, p := range pacotes {
		alvos := make([]string, 0, len(deps[p]))
		for a := range deps[p] {
			alvos = append(alvos, a)
		}
		sort.Strings(alvos)
		for _, a := range alvos {
			if para, ok := ids[a]; ok && a != p {
				d.arestas = append(d.arestas, [2]string{ids[p], para})
			}
		}
	}
	return nil
}

// modulePath lê a linha `module` do go.mod.
func modulePath(file string) (string, error) {
	raw, err := os.ReadFile(file)
	if err != nil {
		return "", err
	}
	for _, linha := range strings.Split(string(raw), "\n") {
		if resto, ok := strings.CutPrefix(strings.TrimSpace(linha), "module "); ok {
			return strings.Trim(strings.TrimSpace(resto), `"`), nil
		}
	}
	return "", fmt.Errorf("%s: sem linha `module`", file)
}
