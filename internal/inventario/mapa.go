package inventario

import (
	"fmt"
	"sort"
	"strings"
)

// Codigo gera o código do mapa na linguagem de diagrama (docs/dsl.md). A hierarquia é a
// de drill-down: host → LXC → (containers, vhosts). Vhost que não cai em nenhum LXC
// conhecido fica direto no host. Quem lê o código não edita à mão: a próxima coleta o
// substitui inteiro (o Draw troca só o diagrama que veio de código).
func Codigo(e Estado) string {
	g := &gerador{ids: map[string]bool{}}
	g.linha(0, "// Mapa vivo gerado pelo coletor de inventário (issue #26). A próxima coleta substitui este código.")
	g.linha(0, fmt.Sprintf("grupo %s papel: externo {", rotulo(hostOuPadrao(e.Host))))

	porLXC := map[string][]VhostEstado{}
	var soHost []VhostEstado
	nomesLXC := map[string]bool{}
	for _, l := range e.LXCs {
		nomesLXC[l.Nome] = true
	}
	for _, v := range e.Vhosts {
		if v.LXC != "" && nomesLXC[v.LXC] {
			porLXC[v.LXC] = append(porLXC[v.LXC], v)
		} else {
			soHost = append(soHost, v)
		}
	}
	for _, v := range soHost {
		g.vhost(1, v)
	}

	lxcs := append([]LXCEstado(nil), e.LXCs...)
	sort.Slice(lxcs, func(i, j int) bool { return lxcs[i].Nome < lxcs[j].Nome })
	for _, l := range lxcs {
		g.lxc(1, l, porLXC[l.Nome])
	}
	g.linha(0, "}")
	return g.b.String()
}

func hostOuPadrao(host string) string {
	if strings.TrimSpace(host) == "" {
		return "host"
	}
	return host
}

type gerador struct {
	b   strings.Builder
	ids map[string]bool
}

func (g *gerador) linha(nivel int, texto string) {
	g.b.WriteString(strings.Repeat("  ", nivel))
	g.b.WriteString(texto)
	g.b.WriteString("\n")
}

// novoID dá um id de nó único, derivado do nome: só letras minúsculas, dígitos e `_`.
func (g *gerador) novoID(prefixo, nome string) string {
	var sb strings.Builder
	for _, r := range strings.ToLower(nome) {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9':
			sb.WriteRune(r)
		default:
			sb.WriteRune('_')
		}
	}
	base := prefixo + "_" + sb.String()
	id := base
	for n := 2; g.ids[id]; n++ {
		id = fmt.Sprintf("%s_%d", base, n)
	}
	g.ids[id] = true
	return id
}

func (g *gerador) lxc(nivel int, l LXCEstado, vhosts []VhostEstado) {
	papel := "servico"
	sufixo := ""
	switch {
	case !l.Presente:
		papel = "destaque"
		sufixo = " · ausente no host"
	case !l.Catalogado:
		papel = "destaque"
		sufixo = " · fora do catálogo"
	case l.Status != "running":
		papel = "externo"
		sufixo = " · " + l.Status
	}
	titulo := fmt.Sprintf("LXC %s", l.Nome)
	if l.VMID != 0 {
		titulo = fmt.Sprintf("LXC %s (%d)", l.Nome, l.VMID)
	}
	g.linha(nivel, fmt.Sprintf("grupo %s papel: %s {", rotulo(titulo+sufixo), papel))
	for _, v := range vhosts {
		g.vhost(nivel+1, v)
	}
	// Containers de uma leitura anterior (LXC parado ou leitura que falhou) saem marcados
	// no próprio rótulo: um comentário do código não aparece no desenho.
	ultima := l.Presente && !l.ContainersLidos
	for _, c := range l.Containers {
		g.container(nivel+1, c, ultima)
	}
	g.linha(nivel, "}")
}

func (g *gerador) vhost(nivel int, v VhostEstado) {
	rot := v.ServerName
	papel := ""
	switch {
	case !v.Presente:
		rot += " · ausente"
		papel = ", papel: destaque"
	case !v.Catalogado:
		rot += " · fora do catálogo"
		papel = ", papel: destaque"
	}
	g.linha(nivel, fmt.Sprintf("%s %s [icone: globo%s]", g.novoID("vh", v.ServerName), rotulo(rot), papel))
}

func (g *gerador) container(nivel int, c Container, ultimaLeitura bool) {
	rot := c.Nome
	if c.Estado != "" && c.Estado != "running" {
		rot += " · " + c.Estado
	}
	if ultimaLeitura {
		rot += " · última leitura"
	}
	g.linha(nivel, fmt.Sprintf("%s %s [icone: cubo]", g.novoID("ct", c.Nome), rotulo(rot)))
}

// rotulo põe um texto entre aspas no código. Aspas viram apóstrofo e quebras de linha
// viram espaço, para o texto não quebrar a linha da instrução.
func rotulo(texto string) string {
	// A barra vira `\\`: o parser lê `\` como uma barra só, e uma barra no fim
	// fecharia a aspa.
	t := strings.NewReplacer("\\", "\\\\", "\"", "'", "\r", " ", "\n", " ").Replace(texto)
	return "\"" + strings.TrimSpace(t) + "\""
}
