package inventario

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// Testes dos achados da auditoria do PR #75.

func TestFalhaDeLeituraNaoApagaContainers(t *testing.T) {
	cat := catalogoFicticio(t)
	nginx := nginxFicticio(t, "app.exemplo.example")
	estado := t.TempDir()
	agora := time.Date(2026, 12, 13, 12, 0, 0, 0, time.UTC)
	s := &servidorDraw{versao: 1}
	_, d := novoServidorDraw(t, s)

	p1, err := Planejar(hostFicticio(), cat, nginx, "h", estado)
	if err != nil {
		t.Fatal(err)
	}
	if err := p1.Aplicar(context.Background(), d, "desenho-1", estado, agora); err != nil {
		t.Fatal(err)
	}

	// Coleta 2: o docker do LXC do banco falha. O banco continua no mapa e nada muda.
	f2 := hostFicticio()
	f2.erros[chaveDocker902] = errors.New("docker indisponível")
	s.versao = 2
	p2, err := Planejar(f2, cat, nginx, "h", estado)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(p2.Codigo, `ct_postgres "postgres"`) {
		t.Fatalf("container sumiu do mapa numa leitura que falhou:\n%s", p2.Codigo)
	}
	if !strings.Contains(p2.Codigo, "mostrados os da última leitura") {
		t.Fatalf("o mapa precisa avisar que a leitura falhou:\n%s", p2.Codigo)
	}
	if len(p2.Mudancas) != 0 {
		t.Fatalf("leitura que falhou não é mudança: %v", resumo(p2.Mudancas))
	}
	if err := p2.Aplicar(context.Background(), d, "desenho-1", estado, agora); err != nil {
		t.Fatal(err)
	}

	// Coleta 3: o docker volta e o container do banco foi trocado. A mudança tem que aparecer.
	f3 := hostFicticio()
	f3.saidas[chaveDocker902] = `{"Names":"outro","Image":"x","State":"running","Ports":""}` + "\n"
	s.versao = 3
	p3, err := Planejar(f3, cat, nginx, "h", estado)
	if err != nil {
		t.Fatal(err)
	}
	got := resumo(p3.Mudancas)
	for _, esp := range []string{"container criado db-prd/outro", "container removido db-prd/postgres"} {
		if !contemTexto(got, esp) {
			t.Fatalf("falta %q em %v: a mudança sumiu com a falha", esp, got)
		}
	}
}

func TestLXCParadoMantemUltimosContainers(t *testing.T) {
	cat := catalogoFicticio(t)
	nginx := nginxFicticio(t)
	estado := t.TempDir()
	p1, err := Planejar(hostFicticio(), cat, nginx, "h", estado)
	if err != nil {
		t.Fatal(err)
	}
	if err := SalvarEstado(estado, p1.Estado); err != nil {
		t.Fatal(err)
	}
	f := hostFicticio()
	f.saidas["pct list"] = "VMID Status Lock Name\n901 running - app-prd\n902 stopped - db-prd\n"
	p2, err := Planejar(f, cat, nginx, "h", estado)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(p2.Codigo, `ct_postgres "postgres"`) {
		t.Fatalf("LXC parado perdeu os últimos containers:\n%s", p2.Codigo)
	}
	for _, m := range p2.Mudancas {
		if strings.HasPrefix(m.Tipo, "container") {
			t.Fatalf("parar o LXC não é mudança de container: %v", resumo(p2.Mudancas))
		}
	}
}

func TestMesmoCodigoNaoRepublica(t *testing.T) {
	cat := catalogoFicticio(t)
	nginx := nginxFicticio(t, "app.exemplo.example")
	estado := t.TempDir()
	s := &servidorDraw{versao: 1}
	_, d := novoServidorDraw(t, s)
	agora := time.Now()

	p1, _ := Planejar(hostFicticio(), cat, nginx, "h", estado)
	if err := p1.Aplicar(context.Background(), d, "desenho-1", estado, agora); err != nil {
		t.Fatal(err)
	}
	n := len(s.chamadas)

	p2, err := Planejar(hostFicticio(), cat, nginx, "h", estado)
	if err != nil {
		t.Fatal(err)
	}
	if p2.Publicar {
		t.Fatal("código igual ao publicado não pode marcar republicação")
	}
	if err := p2.Aplicar(context.Background(), d, "desenho-1", estado, agora); err != nil {
		t.Fatal(err)
	}
	if len(s.chamadas) != n {
		t.Fatalf("sem mudança não deve haver chamada ao Draw: %v", s.chamadas[n:])
	}
}

func TestNovoDrawExigeHTTPSOuLoopback(t *testing.T) {
	casos := map[string]bool{
		"https://draw.exemplo.example":  true,
		"https://draw.exemplo.example/": true,
		"http://127.0.0.1:8080":         true,
		"http://localhost:8080":         true,
		"http://draw.exemplo.example":   false,
		"ftp://draw.exemplo.example":    false,
		"":                              false,
		"draw.exemplo.example":          false,
	}
	for base, ok := range casos {
		_, err := NovoDraw(base, "t")
		if (err == nil) != ok {
			t.Errorf("NovoDraw(%q): erro=%v, esperado ok=%v", base, err, ok)
		}
	}
}

func TestRedirecionamentoNaoEhSeguido(t *testing.T) {
	var destino atomic.Int32
	dst := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		destino.Add(1)
		w.WriteHeader(http.StatusOK)
	}))
	defer dst.Close()
	src := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, dst.URL+r.URL.Path, http.StatusFound)
	}))
	defer src.Close()

	d, err := NovoDraw(src.URL, tokenFicticio)
	if err != nil {
		t.Fatal(err)
	}
	if err := d.PublicarCodigo(context.Background(), "desenho-1", "x"); err == nil {
		t.Fatal("um 302 não pode contar como publicado")
	}
	if err := d.Comentar(context.Background(), "desenho-1", "x"); err == nil {
		t.Fatal("um 302 não pode contar como comentado")
	}
	if destino.Load() != 0 {
		t.Fatal("o token e o corpo não podem ir para o destino do redirecionamento")
	}
}

func TestParseServerNamesCasosDaAuditoria(t *testing.T) {
	casos := map[string][]string{
		"server_name a.example; # managed by Certbot":                         {"a.example"},
		"server_names_hash_bucket_size 64;\nserver_name b.example c.example;": {"b.example", "c.example"},
		"server {\n  server_name d.example;\n}":                               {"d.example"},
		"server_name e.example\n    f.example;":                               {"e.example", "f.example"},
		"server_name g.example; server_name h.example;":                       {"g.example", "h.example"},
		"server_name _;":                   nil,
		"# server_name comentado.example;": nil,
	}
	for texto, want := range casos {
		got := ParseServerNames(texto)
		if !reflect.DeepEqual(got, want) {
			t.Errorf("ParseServerNames(%q) = %v, esperado %v", texto, got, want)
		}
	}
}

func TestPortasSemDuplicarIPv4EIPv6(t *testing.T) {
	got := portas("0.0.0.0:80->80/tcp, [::]:80->80/tcp, 443/tcp")
	if !reflect.DeepEqual(got, []string{"80/tcp", "443/tcp"}) {
		t.Fatalf("portas: %v", got)
	}
}

func TestRotuloEscapaBarraFinal(t *testing.T) {
	if got := rotulo(`app\`); got != `"app\\"` {
		t.Fatalf("rótulo com barra final: %s", got)
	}
}
