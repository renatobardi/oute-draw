package inventario

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Dados fictícios: nomes de exemplo, IPs da faixa de documentação (192.0.2.0/24) e
// domínio `.example`. Nada aqui é do host real.

const dockerApp = `{"Names":"app","Image":"exemplo/app:1","State":"running","Ports":"0.0.0.0:3000->3000/tcp"}`
const dockerDB = `{"Names":"postgres","Image":"postgres:16","State":"running","Ports":"5432/tcp"}`

// escreve cria um arquivo com o conteúdo e as pastas necessárias.
func escreve(t *testing.T, caminho, conteudo string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(caminho), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(caminho, []byte(conteudo), 0o644); err != nil {
		t.Fatal(err)
	}
}

const lxcApp = `apiVersion: backstage.io/v1alpha1
kind: Resource
metadata:
  name: app-prd
spec:
  type: lxc
  oute:
    ip: 192.0.2.10
    port: 3000
    url: app.exemplo.example
`

const lxcDB = `apiVersion: backstage.io/v1alpha1
kind: Resource
metadata:
  name: db-prd
spec:
  type: lxc
  oute:
    ip: 192.0.2.11
    port: 5432
`

const vhostApp = `apiVersion: backstage.io/v1alpha1
kind: Resource
metadata:
  name: app.exemplo.example
spec:
  type: vhost
  oute:
    server_name: app.exemplo.example
    upstream: resource:app-prd
`

// catalogoFicticio monta a pasta entities/ com dois LXCs e um vhost.
func catalogoFicticio(t *testing.T) string {
	t.Helper()
	raiz := t.TempDir()
	escreve(t, filepath.Join(raiz, "lxc", "app-prd.yaml"), lxcApp)
	escreve(t, filepath.Join(raiz, "lxc", "db-prd.yaml"), lxcDB)
	escreve(t, filepath.Join(raiz, "vhost", "app.exemplo.example.yaml"), vhostApp)
	return raiz
}

// nginxFicticio monta a pasta sites-enabled com um server_name.
func nginxFicticio(t *testing.T, nomes ...string) string {
	t.Helper()
	dir := t.TempDir()
	escreve(t, filepath.Join(dir, "app"), "server {\n  server_name "+strings.Join(nomes, " ")+";\n}\n")
	return dir
}

// leitorFake responde comandos de leitura por chave ("pct list", "pct exec 901 -- ...").
type leitorFake struct {
	saidas   map[string]string
	erros    map[string]error
	chamadas []string
}

func (f *leitorFake) Saida(nome string, args ...string) ([]byte, error) {
	chave := strings.Join(append([]string{nome}, args...), " ")
	f.chamadas = append(f.chamadas, chave)
	if err, ok := f.erros[chave]; ok {
		return nil, err
	}
	if s, ok := f.saidas[chave]; ok {
		return []byte(s), nil
	}
	return nil, fmt.Errorf("comando não previsto no teste: %s", chave)
}

const chaveDocker901 = "pct exec 901 -- docker ps -a --format {{json .}}"
const chaveDocker902 = "pct exec 902 -- docker ps -a --format {{json .}}"

// hostFicticio: app-prd (901) rodando com um container; db-prd (902) rodando com outro.
func hostFicticio() *leitorFake {
	return &leitorFake{
		saidas: map[string]string{
			"pct list": "VMID       Status     Lock         Name\n" +
				"901        running                 app-prd\n" +
				"902        running                 db-prd\n",
			chaveDocker901: dockerApp + "\n",
			chaveDocker902: dockerDB + "\n",
		},
		erros: map[string]error{},
	}
}
