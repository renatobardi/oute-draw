package inventario

import (
	"bufio"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
)

// Leitor executa um comando de leitura no host e devolve a saída. O coletor de produção
// usa `exec`; os testes usam uma saída fixa. Só comandos de leitura passam por aqui
// (`pct list`, `pct exec <vmid> -- docker ps -a`).
type Leitor interface {
	Saida(nome string, args ...string) ([]byte, error)
}

// Container é um container Docker dentro de um LXC.
type Container struct {
	Nome   string
	Imagem string
	Estado string
	// Portas são as portas publicadas (ou expostas), no formato `3830/tcp`.
	Portas []string
}

// LXCObservado é um LXC que o `pct list` mostra. ContainersLidos é falso quando a leitura
// dos containers dele falhou: aí o mapa não tira containers por falta de leitura.
type LXCObservado struct {
	VMID            int
	Nome            string
	Status          string
	Containers      []Container
	ContainersLidos bool
}

// Observado é o que o host mostra na coleta.
type Observado struct {
	LXCs []LXCObservado
	// NomesServidor são os `server_name` lidos das configs do nginx (sem o `_`).
	NomesServidor []string
}

// LerObservado lê o host por comandos de leitura e pela pasta de configs do nginx
// (`sites-enabled`). Devolve também avisos: leituras que falharam sem derrubar a coleta.
//
// Falha de `pct list` ou da pasta do nginx é erro: sem elas o mapa sairia vazio e a
// próxima coleta mostraria todo o ambiente como removido. Falha de `docker ps` dentro de
// um LXC vira aviso e o LXC fica com ContainersLidos = false.
func LerObservado(l Leitor, nginxDir string) (Observado, []string, error) {
	var obs Observado
	var avisos []string

	saida, err := l.Saida("pct", "list")
	if err != nil {
		return obs, nil, fmt.Errorf("pct list: %w", err)
	}
	lxcs, err := ParsePctList(string(saida))
	if err != nil {
		return obs, nil, fmt.Errorf("pct list: %w", err)
	}

	for _, lxc := range lxcs {
		if lxc.Status == "running" {
			out, err := l.Saida("pct", "exec", strconv.Itoa(lxc.VMID), "--", "docker", "ps", "-a", "--format", "{{json .}}")
			if err != nil {
				avisos = append(avisos, fmt.Sprintf("LXC %s: containers não lidos (%v)", lxc.Nome, err))
				lxc.ContainersLidos = false
			} else {
				conts, err := ParseDockerPs(string(out))
				if err != nil {
					avisos = append(avisos, fmt.Sprintf("LXC %s: containers não lidos (%v)", lxc.Nome, err))
					lxc.ContainersLidos = false
				} else {
					lxc.Containers = conts
					lxc.ContainersLidos = true
				}
			}
		}
		obs.LXCs = append(obs.LXCs, lxc)
	}

	nomes, err := LerNomesServidor(nginxDir)
	if err != nil {
		return obs, nil, err
	}
	obs.NomesServidor = nomes
	return obs, avisos, nil
}

// ParsePctList lê a saída de `pct list`: VMID, Status, Lock (opcional) e Name. O nome é
// sempre a última coluna. Cabeçalho e linhas vazias são ignorados.
func ParsePctList(texto string) ([]LXCObservado, error) {
	var lxcs []LXCObservado
	sc := bufio.NewScanner(strings.NewReader(texto))
	for sc.Scan() {
		campos := strings.Fields(sc.Text())
		if len(campos) == 0 || campos[0] == "VMID" {
			continue
		}
		if len(campos) < 3 {
			return nil, fmt.Errorf("linha de pct list com %d campos: %q", len(campos), sc.Text())
		}
		vmid, err := strconv.Atoi(campos[0])
		if err != nil {
			return nil, fmt.Errorf("VMID inválido em %q", sc.Text())
		}
		lxcs = append(lxcs, LXCObservado{
			VMID:   vmid,
			Status: campos[1],
			Nome:   campos[len(campos)-1],
		})
	}
	if err := sc.Err(); err != nil {
		return nil, err
	}
	sort.Slice(lxcs, func(i, j int) bool { return lxcs[i].Nome < lxcs[j].Nome })
	return lxcs, nil
}

// ParseDockerPs lê a saída de `docker ps -a --format '{{json .}}'`: uma linha JSON por
// container.
func ParseDockerPs(texto string) ([]Container, error) {
	var conts []Container
	sc := bufio.NewScanner(strings.NewReader(texto))
	sc.Buffer(make([]byte, 0, 64*1024), 1024*1024)
	for sc.Scan() {
		linha := strings.TrimSpace(sc.Text())
		if linha == "" {
			continue
		}
		var d struct {
			Names string `json:"Names"`
			Image string `json:"Image"`
			State string `json:"State"`
			Ports string `json:"Ports"`
		}
		if err := json.Unmarshal([]byte(linha), &d); err != nil {
			return nil, fmt.Errorf("linha de docker ps não é JSON: %w", err)
		}
		if d.Names == "" {
			return nil, fmt.Errorf("container sem nome na saída de docker ps")
		}
		conts = append(conts, Container{
			Nome:   d.Names,
			Imagem: d.Image,
			Estado: d.State,
			Portas: portas(d.Ports),
		})
	}
	if err := sc.Err(); err != nil {
		return nil, err
	}
	sort.Slice(conts, func(i, j int) bool { return conts[i].Nome < conts[j].Nome })
	return conts, nil
}

// portas tira de `0.0.0.0:3830->3830/tcp, 80/tcp` as partes depois do `->` (a porta do
// container) ou a porta exposta sem mapeamento.
func portas(texto string) []string {
	var out []string
	vistas := map[string]bool{}
	for _, p := range strings.Split(texto, ",") {
		p = strings.TrimSpace(p)
		if i := strings.Index(p, "->"); i >= 0 {
			p = p[i+2:]
		}
		// IPv4 e IPv6 publicam a mesma porta: a lista guarda cada uma uma vez.
		if p == "" || vistas[p] {
			continue
		}
		vistas[p] = true
		out = append(out, p)
	}
	return out
}

// LerNomesServidor lê os `server_name` de todos os arquivos da pasta (sites-enabled).
// Pasta que não abre é erro.
func LerNomesServidor(dir string) ([]string, error) {
	entradas, err := os.ReadDir(dir)
	if err != nil {
		return nil, fmt.Errorf("nginx: %w", err)
	}
	vistos := map[string]bool{}
	var nomes []string
	for _, e := range entradas {
		if e.IsDir() {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(dir, e.Name()))
		if err != nil {
			return nil, fmt.Errorf("nginx: %w", err)
		}
		for _, n := range ParseServerNames(string(raw)) {
			if !vistos[n] {
				vistos[n] = true
				nomes = append(nomes, n)
			}
		}
	}
	sort.Strings(nomes)
	return nomes, nil
}

// ParseServerNames tira os nomes de cada diretiva `server_name` de uma config do nginx.
// Comentário (`#` até o fim da linha) sai antes; a diretiva vai até o `;`, que pode estar
// em outra linha ou dividir a linha com outras diretivas. `_` (o default) não entra.
// `server_names_hash_bucket_size` não casa: a palavra inteira tem que ser `server_name`.
func ParseServerNames(texto string) []string {
	var sem strings.Builder
	sc := bufio.NewScanner(strings.NewReader(texto))
	for sc.Scan() {
		linha := sc.Text()
		if i := strings.Index(linha, "#"); i >= 0 {
			linha = linha[:i]
		}
		sem.WriteString(linha)
		sem.WriteString(" ")
	}
	var out []string
	// `{` e `}` também fecham uma diretiva: `server { server_name x; }` tem que casar.
	texto2 := strings.NewReplacer("{", ";", "}", ";").Replace(sem.String())
	for _, diretiva := range strings.Split(texto2, ";") {
		campos := strings.Fields(diretiva)
		if len(campos) == 0 || campos[0] != "server_name" {
			continue
		}
		for _, n := range campos[1:] {
			if n != "_" {
				out = append(out, n)
			}
		}
	}
	return out
}
