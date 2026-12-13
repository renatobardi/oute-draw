package inventario

import (
	"fmt"
	"sort"
	"strings"
)

// Estado é a junção do catálogo com o host, no ponto de uma coleta. É o que o mapa
// desenha e o que a próxima coleta compara. Serializável em JSON (estado.json).
type Estado struct {
	Host   string        `json:"host"`
	LXCs   []LXCEstado   `json:"lxcs"`
	Vhosts []VhostEstado `json:"vhosts"`
}

// LXCEstado é um LXC do catálogo (Presente) ou do host (fora do catálogo, Catalogado false).
type LXCEstado struct {
	Nome            string `json:"nome"`
	VMID            int    `json:"vmid,omitempty"`
	Status          string `json:"status"`
	Presente        bool   `json:"presente"`
	Catalogado      bool   `json:"catalogado"`
	ContainersLidos bool   `json:"containersLidos"`
	// Conhecidos é verdadeiro quando já houve uma leitura boa de containers deste LXC, nesta
	// coleta ou numa anterior. Sem ela, a primeira leitura boa é só a linha de base.
	Conhecidos bool        `json:"conhecidos"`
	Containers []Container `json:"containers,omitempty"`
}

// VhostEstado é um server_name visto no nginx, ligado ao LXC que o catálogo diz que atende.
type VhostEstado struct {
	ServerName string `json:"serverName"`
	LXC        string `json:"lxc,omitempty"`
	Catalogado bool   `json:"catalogado"`
	Presente   bool   `json:"presente"`
}

// Montar junta o catálogo com o que o host mostra. LXC do catálogo que não aparece no
// host fica com Status "ausente" e Presente false. Vhost do catálogo ligado a um LXC
// ausente continua no mapa, marcado como ausente.
func Montar(host string, cat Catalogo, obs Observado) Estado {
	e := Estado{Host: host}

	vistos := map[string]bool{}
	for _, l := range obs.LXCs {
		vistos[l.Nome] = true
		_, declarado := cat.LXCs[l.Nome]
		e.LXCs = append(e.LXCs, LXCEstado{
			Nome:            l.Nome,
			VMID:            l.VMID,
			Status:          l.Status,
			Presente:        true,
			Catalogado:      declarado,
			ContainersLidos: l.ContainersLidos,
			Conhecidos:      l.ContainersLidos,
			Containers:      l.Containers,
		})
	}
	for nome := range cat.LXCs {
		if !vistos[nome] {
			e.LXCs = append(e.LXCs, LXCEstado{Nome: nome, Status: "ausente", Catalogado: true})
		}
	}
	sort.Slice(e.LXCs, func(i, j int) bool { return e.LXCs[i].Nome < e.LXCs[j].Nome })

	porNome := map[string]VhostDeclarado{}
	for _, v := range cat.Vhosts {
		porNome[v.ServerName] = v
	}
	vistoNome := map[string]bool{}
	for _, n := range obs.NomesServidor {
		vistoNome[n] = true
		v, ok := porNome[n]
		e.Vhosts = append(e.Vhosts, VhostEstado{
			ServerName: n,
			LXC:        v.Upstream,
			Catalogado: ok,
			Presente:   true,
		})
	}
	for _, v := range cat.Vhosts {
		if !vistoNome[v.ServerName] {
			e.Vhosts = append(e.Vhosts, VhostEstado{ServerName: v.ServerName, LXC: v.Upstream, Catalogado: true})
		}
	}
	sort.Slice(e.Vhosts, func(i, j int) bool { return e.Vhosts[i].ServerName < e.Vhosts[j].ServerName })
	return e
}

// Mudanca é uma diferença entre duas coletas. Tipo é um de: "lxc criado", "lxc removido",
// "lxc estado", "lxc recriado", "container criado", "container removido",
// "container estado", "container portas", "vhost criado", "vhost removido",
// "vhost presença", "vhost LXC".
type Mudanca struct {
	Tipo   string `json:"tipo"`
	Alvo   string `json:"alvo"`
	Antes  string `json:"antes,omitempty"`
	Depois string `json:"depois,omitempty"`
}

// Comparar lista as mudanças de `antes` para `depois`, em ordem determinística. Um
// container só é comparado quando as duas leituras existem: uma leitura que falhou não
// vira "container removido".
func Comparar(antes, depois Estado) []Mudanca {
	var out []Mudanca

	ant := map[string]LXCEstado{}
	for _, l := range antes.LXCs {
		ant[l.Nome] = l
	}
	atu := map[string]LXCEstado{}
	for _, l := range depois.LXCs {
		atu[l.Nome] = l
	}
	for _, nome := range nomesLXC(antes, depois) {
		a, estavaAntes := ant[nome]
		d, estaAgora := atu[nome]
		switch {
		case !estavaAntes && estaAgora:
			out = append(out, Mudanca{Tipo: "lxc criado", Alvo: nome, Depois: d.Status})
			continue
		case estavaAntes && !estaAgora:
			out = append(out, Mudanca{Tipo: "lxc removido", Alvo: nome, Antes: a.Status})
			continue
		}
		if a.VMID != 0 && d.VMID != 0 && a.VMID != d.VMID {
			out = append(out, Mudanca{Tipo: "lxc recriado", Alvo: nome, Antes: fmt.Sprint(a.VMID), Depois: fmt.Sprint(d.VMID)})
		}
		if a.Status != d.Status {
			out = append(out, Mudanca{Tipo: "lxc estado", Alvo: nome, Antes: a.Status, Depois: d.Status})
		}
		// Só a leitura desta coleta conta: sem ela, os containers da coleta anterior são repetidos.
		if d.ContainersLidos && a.Conhecidos {
			out = append(out, compararContainers(nome, a.Containers, d.Containers)...)
		}
	}

	out = append(out, compararVhosts(antes.Vhosts, depois.Vhosts)...)
	return out
}

func nomesLXC(antes, depois Estado) []string {
	set := map[string]bool{}
	for _, l := range antes.LXCs {
		set[l.Nome] = true
	}
	for _, l := range depois.LXCs {
		set[l.Nome] = true
	}
	nomes := make([]string, 0, len(set))
	for n := range set {
		nomes = append(nomes, n)
	}
	sort.Strings(nomes)
	return nomes
}

func compararContainers(lxc string, antes, depois []Container) []Mudanca {
	var out []Mudanca
	ant := map[string]Container{}
	for _, c := range antes {
		ant[c.Nome] = c
	}
	atu := map[string]Container{}
	for _, c := range depois {
		atu[c.Nome] = c
	}
	nomes := map[string]bool{}
	for n := range ant {
		nomes[n] = true
	}
	for n := range atu {
		nomes[n] = true
	}
	ordem := make([]string, 0, len(nomes))
	for n := range nomes {
		ordem = append(ordem, n)
	}
	sort.Strings(ordem)
	for _, n := range ordem {
		alvo := lxc + "/" + n
		a, estavaAntes := ant[n]
		d, estaAgora := atu[n]
		switch {
		case !estavaAntes:
			out = append(out, Mudanca{Tipo: "container criado", Alvo: alvo, Depois: d.Estado})
		case !estaAgora:
			out = append(out, Mudanca{Tipo: "container removido", Alvo: alvo, Antes: a.Estado})
		default:
			if a.Estado != d.Estado {
				out = append(out, Mudanca{Tipo: "container estado", Alvo: alvo, Antes: a.Estado, Depois: d.Estado})
			}
			if juntar(a.Portas) != juntar(d.Portas) {
				out = append(out, Mudanca{Tipo: "container portas", Alvo: alvo, Antes: juntar(a.Portas), Depois: juntar(d.Portas)})
			}
		}
	}
	return out
}

func compararVhosts(antes, depois []VhostEstado) []Mudanca {
	var out []Mudanca
	ant := map[string]VhostEstado{}
	for _, v := range antes {
		ant[v.ServerName] = v
	}
	atu := map[string]VhostEstado{}
	for _, v := range depois {
		atu[v.ServerName] = v
	}
	set := map[string]bool{}
	for n := range ant {
		set[n] = true
	}
	for n := range atu {
		set[n] = true
	}
	ordem := make([]string, 0, len(set))
	for n := range set {
		ordem = append(ordem, n)
	}
	sort.Strings(ordem)
	for _, n := range ordem {
		a, estavaAntes := ant[n]
		d, estaAgora := atu[n]
		switch {
		case !estavaAntes:
			out = append(out, Mudanca{Tipo: "vhost criado", Alvo: n, Depois: d.LXC})
		case !estaAgora:
			out = append(out, Mudanca{Tipo: "vhost removido", Alvo: n, Antes: a.LXC})
		default:
			if a.Presente != d.Presente {
				out = append(out, Mudanca{Tipo: "vhost presença", Alvo: n, Antes: marca(a.Presente), Depois: marca(d.Presente)})
			}
			if a.LXC != d.LXC {
				out = append(out, Mudanca{Tipo: "vhost LXC", Alvo: n, Antes: a.LXC, Depois: d.LXC})
			}
		}
	}
	return out
}

func marca(presente bool) string {
	if presente {
		return "presente"
	}
	return "ausente"
}

func juntar(ps []string) string {
	return strings.Join(ps, ",")
}
