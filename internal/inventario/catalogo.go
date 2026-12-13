// Package inventario é o coletor do mapa vivo de um host (issue #26). Junta o que o
// catálogo declara (oute-catalog) com o que o host mostra (LXCs, containers, vhosts), e
// deriva dessa junção o código de um diagrama (docs/dsl.md) e a lista de mudanças desde
// a coleta anterior.
//
// O pacote não guarda credencial nenhuma: o token da API do Draw entra por variável de
// ambiente, no comando, e nunca vai para arquivo nem para o desenho.
package inventario

import (
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"go.yaml.in/yaml/v4"
)

// LXCDeclarado é uma entidade `lxc` do catálogo.
type LXCDeclarado struct {
	Nome  string
	IP    string
	Porta int
	URL   string
}

// VhostDeclarado é uma entidade `vhost` do catálogo. Upstream é o nome do LXC que
// atende (o `resource:<nome>` sem o prefixo).
type VhostDeclarado struct {
	Nome       string
	ServerName string
	Upstream   string
}

// Catalogo é o que o oute-catalog declara para o host.
type Catalogo struct {
	LXCs   map[string]LXCDeclarado
	Vhosts []VhostDeclarado
}

// entidade é o envelope Backstage que o catálogo usa, com só os campos que o mapa lê.
type entidade struct {
	Metadata struct {
		Name string `yaml:"name"`
	} `yaml:"metadata"`
	Spec struct {
		Type string `yaml:"type"`
		Oute struct {
			IP         string `yaml:"ip"`
			Port       int    `yaml:"port"`
			URL        string `yaml:"url"`
			ServerName string `yaml:"server_name"`
			Upstream   string `yaml:"upstream"`
		} `yaml:"oute"`
	} `yaml:"spec"`
}

// CarregarCatalogo lê as pastas `lxc/` e `vhost/` de `entidades` (a pasta `entities/` do
// oute-catalog). Uma das duas faltando é erro: sem ela o mapa sairia incompleto e
// pareceria certo.
func CarregarCatalogo(entidades string) (Catalogo, error) {
	cat := Catalogo{LXCs: map[string]LXCDeclarado{}}
	for _, tipo := range []string{"lxc", "vhost"} {
		pasta := filepath.Join(entidades, tipo)
		info, err := os.Stat(pasta)
		if err != nil {
			return cat, fmt.Errorf("catálogo: pasta %s: %w", tipo, err)
		}
		if !info.IsDir() {
			return cat, fmt.Errorf("catálogo: %s não é pasta", pasta)
		}
		arquivos, err := filepath.Glob(filepath.Join(pasta, "*.yaml"))
		if err != nil {
			return cat, err
		}
		sort.Strings(arquivos)
		for _, arq := range arquivos {
			if err := cat.ler(arq, tipo); err != nil {
				return cat, err
			}
		}
	}
	sort.Slice(cat.Vhosts, func(i, j int) bool { return cat.Vhosts[i].Nome < cat.Vhosts[j].Nome })
	return cat, nil
}

// ler lê um arquivo de entidade e acumula no catálogo. O tipo do arquivo tem que casar
// com a pasta: uma entidade fora do lugar é erro, não é ignorada em silêncio.
func (c *Catalogo) ler(arq, tipo string) error {
	raw, err := os.ReadFile(arq)
	if err != nil {
		return err
	}
	var e entidade
	if err := yaml.Unmarshal(raw, &e); err != nil {
		return fmt.Errorf("%s: %w", arq, err)
	}
	if e.Spec.Type != tipo {
		return fmt.Errorf("%s: spec.type %q, esperado %q pela pasta", arq, e.Spec.Type, tipo)
	}
	nome := strings.TrimSpace(e.Metadata.Name)
	if nome == "" {
		return fmt.Errorf("%s: falta metadata.name", arq)
	}
	switch tipo {
	case "lxc":
		if _, ok := c.LXCs[nome]; ok {
			return fmt.Errorf("%s: LXC %q declarado duas vezes", arq, nome)
		}
		c.LXCs[nome] = LXCDeclarado{
			Nome:  nome,
			IP:    e.Spec.Oute.IP,
			Porta: e.Spec.Oute.Port,
			URL:   e.Spec.Oute.URL,
		}
	case "vhost":
		up := strings.TrimPrefix(e.Spec.Oute.Upstream, "resource:")
		c.Vhosts = append(c.Vhosts, VhostDeclarado{
			Nome:       nome,
			ServerName: strings.TrimSpace(e.Spec.Oute.ServerName),
			Upstream:   up,
		})
	}
	return nil
}
