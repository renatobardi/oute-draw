package inventario

import (
	"regexp"
	"strings"
	"testing"
)

// estadoBase monta o estado de referência: app-prd com um container, db-prd com um,
// e o vhost do app.
func estadoBase(t *testing.T) Estado {
	t.Helper()
	cat, err := CarregarCatalogo(catalogoFicticio(t))
	if err != nil {
		t.Fatal(err)
	}
	obs, _, err := LerObservado(hostFicticio(), nginxFicticio(t, "app.exemplo.example"))
	if err != nil {
		t.Fatal(err)
	}
	return Montar("servidor-exemplo", cat, obs)
}

func TestMontarMarcaAusenteEForaDoCatalogo(t *testing.T) {
	cat, err := CarregarCatalogo(catalogoFicticio(t))
	if err != nil {
		t.Fatal(err)
	}
	// Host sem db-prd e com um server_name que o catálogo não conhece.
	obs := Observado{
		LXCs: []LXCObservado{
			{VMID: 901, Nome: "app-prd", Status: "running", ContainersLidos: true},
			{VMID: 950, Nome: "estranho", Status: "running"},
		},
		NomesServidor: []string{"app.exemplo.example", "novo.exemplo.example"},
	}
	e := Montar("h", cat, obs)

	porNome := map[string]LXCEstado{}
	for _, l := range e.LXCs {
		porNome[l.Nome] = l
	}
	if l := porNome["db-prd"]; l.Presente || l.Status != "ausente" || !l.Catalogado {
		t.Fatalf("db-prd devia estar ausente e catalogado: %+v", l)
	}
	if l := porNome["estranho"]; l.Catalogado || !l.Presente {
		t.Fatalf("estranho devia estar presente e fora do catálogo: %+v", l)
	}
	vh := map[string]VhostEstado{}
	for _, v := range e.Vhosts {
		vh[v.ServerName] = v
	}
	if v := vh["app.exemplo.example"]; v.LXC != "app-prd" || !v.Catalogado || !v.Presente {
		t.Fatalf("vhost do app: %+v", v)
	}
	if v := vh["novo.exemplo.example"]; v.Catalogado || v.LXC != "" {
		t.Fatalf("vhost novo não está no catálogo: %+v", v)
	}
}

func TestMontarVhostDeclaradoAusente(t *testing.T) {
	cat, _ := CarregarCatalogo(catalogoFicticio(t))
	e := Montar("h", cat, Observado{})
	if len(e.Vhosts) != 1 || e.Vhosts[0].Presente {
		t.Fatalf("vhost do catálogo sem nginx devia aparecer ausente: %+v", e.Vhosts)
	}
}

func TestCompararPrimeiraDiferencaDeLXC(t *testing.T) {
	antes := estadoBase(t)
	depois := estadoBase(t)

	// LXC criado: aparece só no depois.
	depois.LXCs = append(depois.LXCs, LXCEstado{Nome: "novo-prd", VMID: 903, Status: "running", Presente: true})
	// LXC removido: some do depois.
	depois.LXCs = removerLXC(depois.LXCs, "db-prd")
	// LXC com estado trocado e VMID recriado.
	for i := range depois.LXCs {
		if depois.LXCs[i].Nome == "app-prd" {
			depois.LXCs[i].Status = "stopped"
			depois.LXCs[i].VMID = 911
		}
	}

	got := resumo(Comparar(antes, depois))
	// Quando o LXC some, a comparação para nele: não lista os containers um a um.
	for _, esp := range []string{
		"lxc criado novo-prd",
		"lxc removido db-prd",
		"lxc recriado app-prd",
		"lxc estado app-prd",
	} {
		if !contemTexto(got, esp) {
			t.Fatalf("falta %q em %v", esp, got)
		}
	}
	for _, g := range got {
		if strings.HasPrefix(g, "container") && strings.Contains(g, "db-prd") {
			t.Fatalf("LXC removido não lista containers: %v", got)
		}
	}
}

func TestCompararContainers(t *testing.T) {
	antes := estadoBase(t)
	depois := estadoBase(t)
	for i := range depois.LXCs {
		if depois.LXCs[i].Nome == "app-prd" {
			depois.LXCs[i].Containers = []Container{
				{Nome: "app", Estado: "exited", Portas: []string{"3001/tcp"}},
				{Nome: "worker", Estado: "running"},
			}
		}
	}
	got := resumo(Comparar(antes, depois))
	for _, esp := range []string{
		"container estado app-prd/app",
		"container portas app-prd/app",
		"container criado app-prd/worker",
	} {
		if !contemTexto(got, esp) {
			t.Fatalf("falta %q em %v", esp, got)
		}
	}
}

func TestCompararContainerIlegivelNaoViraRemovido(t *testing.T) {
	antes := estadoBase(t)
	depois := estadoBase(t)
	for i := range depois.LXCs {
		if depois.LXCs[i].Nome == "app-prd" {
			depois.LXCs[i].ContainersLidos = false
			depois.LXCs[i].Containers = nil
		}
	}
	for _, m := range Comparar(antes, depois) {
		if strings.HasPrefix(m.Tipo, "container") {
			t.Fatalf("leitura que falhou não pode virar mudança de container: %v", m)
		}
	}
}

func TestCompararVhosts(t *testing.T) {
	antes := estadoBase(t)
	depois := estadoBase(t)
	depois.Vhosts = append(depois.Vhosts, VhostEstado{ServerName: "novo.exemplo.example", Presente: true})
	depois.Vhosts[0].Presente = false
	got := resumo(Comparar(antes, depois))
	for _, esp := range []string{"vhost criado novo.exemplo.example", "vhost presença app.exemplo.example"} {
		if !contemTexto(got, esp) {
			t.Fatalf("falta %q em %v", esp, got)
		}
	}
}

func TestCompararSemMudanca(t *testing.T) {
	if got := Comparar(estadoBase(t), estadoBase(t)); len(got) != 0 {
		t.Fatalf("estados iguais não têm mudança: %v", resumo(got))
	}
}

func TestCodigoHierarquiaEFormato(t *testing.T) {
	e := estadoBase(t)
	// Um vhost sem LXC conhecido fica direto no host; um LXC ausente e um fora do catálogo.
	e.Vhosts = append(e.Vhosts, VhostEstado{ServerName: "solto.exemplo.example", Presente: true, Catalogado: false})
	e.LXCs = append(e.LXCs, LXCEstado{Nome: "estranho", VMID: 950, Status: "running", Presente: true, ContainersLidos: true})
	e.LXCs = append(e.LXCs, LXCEstado{Nome: "parado", VMID: 960, Status: "stopped", Presente: true, Catalogado: true})

	c := Codigo(e)
	for _, esp := range []string{
		`grupo "servidor-exemplo" papel: externo {`,
		`grupo "LXC app-prd (901)" papel: servico {`,
		`vh_app_exemplo_example "app.exemplo.example" [icone: globo]`,
		`ct_app "app" [icone: cubo]`,
		`grupo "LXC db-prd (902)" papel: servico {`,
		`ct_postgres "postgres" [icone: cubo]`,
		`grupo "LXC estranho (950) · fora do catálogo" papel: destaque {`,
		`grupo "LXC parado (960) · stopped" papel: externo {`,
		`vh_solto_exemplo_example "solto.exemplo.example · fora do catálogo" [icone: globo, papel: destaque]`,
	} {
		if !strings.Contains(c, esp) {
			t.Fatalf("código sem %q:\n%s", esp, c)
		}
	}
	if n := strings.Count(c, "{"); n != strings.Count(c, "}") {
		t.Fatalf("chaves desbalanceadas: %d abrem, %d fecham", n, strings.Count(c, "}"))
	}
}

func TestCodigoVhostDeLXCAusenteFicaNoLXC(t *testing.T) {
	e := estadoBase(t)
	// Remove app-prd do host: o vhost dele continua no catálogo e aparece no grupo ausente.
	e.LXCs = []LXCEstado{{Nome: "app-prd", Status: "ausente", Catalogado: true}}
	c := Codigo(e)
	if !strings.Contains(c, `grupo "LXC app-prd · ausente no host" papel: destaque {`) {
		t.Fatalf("grupo do LXC ausente:\n%s", c)
	}
	if !strings.Contains(c, `"app.exemplo.example"`) {
		t.Fatalf("vhost deve continuar no mapa:\n%s", c)
	}
}

func TestCodigoContainersNaoLidos(t *testing.T) {
	e := estadoBase(t)
	for i := range e.LXCs {
		if e.LXCs[i].Nome == "db-prd" {
			// Leitura falhou: os containers são os da última leitura boa, com a marca.
			e.LXCs[i].ContainersLidos = false
		}
	}
	c := Codigo(e)
	if !strings.Contains(c, `ct_postgres "postgres · última leitura" [icone: cubo]`) {
		t.Fatalf("containers da última leitura sem a marca no rótulo:\n%s", c)
	}
}

func TestCodigoIDsUnicos(t *testing.T) {
	e := Estado{Host: "h", LXCs: []LXCEstado{{Nome: "a", Status: "running", Presente: true, Catalogado: true, ContainersLidos: true,
		Containers: []Container{{Nome: "web-1", Estado: "running"}, {Nome: "web_1", Estado: "running"}}}}}
	c := Codigo(e)
	ids := regexp.MustCompile(`(?m)^\s*(ct_[a-z0-9_]+) `).FindAllStringSubmatch(c, -1)
	if len(ids) != 2 || ids[0][1] == ids[1][1] {
		t.Fatalf("ids repetidos: %v\n%s", ids, c)
	}
}

func TestRotuloEscapaAspasEQuebras(t *testing.T) {
	if got := rotulo("a \"b\"\nc"); got != `"a 'b' c"` {
		t.Fatalf("rótulo: %s", got)
	}
}

func removerLXC(lxcs []LXCEstado, nome string) []LXCEstado {
	var out []LXCEstado
	for _, l := range lxcs {
		if l.Nome != nome {
			out = append(out, l)
		}
	}
	return out
}

func resumo(ms []Mudanca) []string {
	var out []string
	for _, m := range ms {
		out = append(out, m.Tipo+" "+m.Alvo)
	}
	return out
}

func contemTexto(got []string, texto string) bool {
	for _, g := range got {
		if g == texto {
			return true
		}
	}
	return false
}

func TestCompararContainerRemovidoEVhosts(t *testing.T) {
	antes := estadoBase(t)
	depois := estadoBase(t)
	for i := range depois.LXCs {
		if depois.LXCs[i].Nome == "app-prd" {
			depois.LXCs[i].Containers = nil // o container app sumiu
		}
	}
	// vhost removido e vhost que trocou de LXC.
	antes.Vhosts = append(antes.Vhosts, VhostEstado{ServerName: "velho.exemplo.example", LXC: "db-prd", Presente: true, Catalogado: true})
	depois.Vhosts[0].LXC = "db-prd"
	got := resumo(Comparar(antes, depois))
	for _, esp := range []string{
		"container removido app-prd/app",
		"vhost removido velho.exemplo.example",
		"vhost LXC app.exemplo.example",
	} {
		if !contemTexto(got, esp) {
			t.Fatalf("falta %q em %v", esp, got)
		}
	}
}

func TestCodigoContainerParadoMostraEstado(t *testing.T) {
	e := Estado{Host: "h", LXCs: []LXCEstado{{Nome: "a", Status: "running", Presente: true, Catalogado: true, ContainersLidos: true,
		Containers: []Container{{Nome: "job", Estado: "exited"}}}}}
	if c := Codigo(e); !strings.Contains(c, `"job · exited" [icone: cubo]`) {
		t.Fatalf("container parado:\n%s", c)
	}
}
