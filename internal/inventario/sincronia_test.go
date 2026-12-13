package inventario

import (
	"bufio"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

const tokenFicticio = "draw_token_de_teste_nao_real"

// servidorDraw imita as rotas usadas pelo coletor. `codigoPUT` e `comentarioPOST` são
// status de resposta; `chamadas` guarda o que chegou.
type servidorDraw struct {
	mu             sync.Mutex
	codigoPUT      int
	comentarioPOST int
	versao         int64
	codigo         string
	chamadas       []string
	ultimoCodigo   string
	ultimoComent   string
	auths          []string
}

func (s *servidorDraw) handler(t *testing.T) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		defer s.mu.Unlock()
		s.chamadas = append(s.chamadas, r.Method+" "+r.URL.Path)
		s.auths = append(s.auths, r.Header.Get("Authorization"))
		resto := strings.TrimPrefix(r.URL.Path, "/api/v1/scenes/")
		id := strings.SplitN(resto, "/", 2)[0]
		switch {
		case r.Method == http.MethodGet && strings.HasPrefix(r.URL.Path, "/api/v1/scenes/") && resto == id:
			// Leitura do desenho: versão e código, como a API devolve com o escopo read. Só o
			// desenho-1 tem código; os outros começam vazios.
			codigo := ""
			if id == "desenho-1" {
				codigo = s.codigo
			}
			w.Header().Set("Content-Type", "application/json")
			json.NewEncoder(w).Encode(map[string]any{"id": id, "version": s.versao, "code": codigo})
		case r.Method == http.MethodPut && strings.HasSuffix(r.URL.Path, "/code"):
			var corpo struct {
				Code    string `json:"code"`
				Version int64  `json:"version"`
			}
			if err := json.NewDecoder(r.Body).Decode(&corpo); err != nil {
				t.Errorf("corpo do PUT: %v", err)
			}
			if corpo.Version != s.versao {
				t.Errorf("versão enviada %d, lida %d", corpo.Version, s.versao)
			}
			s.ultimoCodigo = corpo.Code
			if statusOu(s.codigoPUT, http.StatusOK) < 300 && id == "desenho-1" {
				s.codigo = corpo.Code
			}
			w.WriteHeader(statusOu(s.codigoPUT, http.StatusOK))
		case r.Method == http.MethodPost && strings.HasSuffix(r.URL.Path, "/comments"):
			var corpo struct {
				Body string `json:"body"`
			}
			json.NewDecoder(r.Body).Decode(&corpo)
			s.ultimoComent = corpo.Body
			w.WriteHeader(statusOu(s.comentarioPOST, http.StatusCreated))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	})
}

func statusOu(status, padrao int) int {
	if status == 0 {
		return padrao
	}
	return status
}

func novoServidorDraw(t *testing.T, s *servidorDraw) (*httptest.Server, Draw) {
	t.Helper()
	srv := httptest.NewServer(s.handler(t))
	t.Cleanup(srv.Close)
	d, err := NovoDraw(srv.URL, tokenFicticio)
	if err != nil {
		t.Fatal(err)
	}
	return srv, d
}

func TestPublicarCodigoEnviaVersaoELeYouTokenNoCabecalho(t *testing.T) {
	s := &servidorDraw{versao: 7}
	_, d := novoServidorDraw(t, s)
	if _, err := d.PublicarCodigo(context.Background(), "desenho-1", "app \"App\"\n"); err != nil {
		t.Fatal(err)
	}
	if s.ultimoCodigo != "app \"App\"\n" {
		t.Fatalf("código recebido: %q", s.ultimoCodigo)
	}
	for _, a := range s.auths {
		if a != "Bearer "+tokenFicticio {
			t.Fatalf("cabeçalho Authorization: %q", a)
		}
	}
}

func TestPublicarCodigoDesenhoMudouDaErroSemGravar(t *testing.T) {
	s := &servidorDraw{versao: 3, codigoPUT: http.StatusConflict}
	_, d := novoServidorDraw(t, s)
	_, err := d.PublicarCodigo(context.Background(), "desenho-1", "x")
	if err != ErrDesenhoMudou {
		t.Fatalf("esperava ErrDesenhoMudou, veio %v", err)
	}
}

func TestErroDoDrawNaoTrazToken(t *testing.T) {
	s := &servidorDraw{versao: 1, codigoPUT: http.StatusUnprocessableEntity}
	_, d := novoServidorDraw(t, s)
	_, err := d.PublicarCodigo(context.Background(), "desenho-1", "x")
	if err == nil || !strings.Contains(err.Error(), "422") {
		t.Fatalf("erro esperado com o status: %v", err)
	}
	if strings.Contains(err.Error(), tokenFicticio) {
		t.Fatal("o erro não pode carregar o token")
	}
}

func TestErroDeConexaoNaoTrazURL(t *testing.T) {
	srv := httptest.NewServer(http.NotFoundHandler())
	url := srv.URL
	srv.Close() // porta fechada: a conexão falha
	d, err := NovoDraw(url, tokenFicticio)
	if err != nil {
		t.Fatal(err)
	}
	err = d.Comentar(context.Background(), "desenho-1", "x")
	if err == nil || strings.Contains(err.Error(), tokenFicticio) || strings.Contains(err.Error(), url) {
		t.Fatalf("erro de conexão não pode trazer URL nem token: %v", err)
	}
}

func TestComentarEnviaTexto(t *testing.T) {
	s := &servidorDraw{versao: 1}
	_, d := novoServidorDraw(t, s)
	if err := d.Comentar(context.Background(), "desenho-1", "mudou"); err != nil {
		t.Fatal(err)
	}
	if s.ultimoComent != "mudou" {
		t.Fatalf("comentário: %q", s.ultimoComent)
	}
}

func TestTextoMudancasCabeNoLimite(t *testing.T) {
	var ms []Mudanca
	for i := 0; i < 2000; i++ {
		ms = append(ms, Mudanca{Tipo: "container estado", Alvo: "app-prd/contêiner-com-nome-longo-" + strings.Repeat("x", 20), Antes: "running", Depois: "exited"})
	}
	texto := TextoMudancas(time.Date(2026, 12, 13, 10, 0, 0, 0, time.UTC), ms)
	if len(texto) > 9000 {
		t.Fatalf("texto de %d bytes passou do teto", len(texto))
	}
	if !strings.Contains(texto, "… e mais") {
		t.Fatal("o que ficou de fora precisa aparecer na contagem")
	}
	if !strings.HasPrefix(texto, "Mudanças desde a coleta anterior (2026-12-13 10:00 UTC):") {
		t.Fatalf("cabeçalho: %q", texto[:80])
	}
}

func TestTextoMudancasVazioNaoAparece(t *testing.T) {
	texto := TextoMudancas(time.Date(2026, 1, 2, 3, 4, 0, 0, time.UTC), []Mudanca{{Tipo: "vhost criado", Alvo: "a.example", Depois: "app-prd"}})
	if !strings.Contains(texto, "- vhost criado: a.example (— → app-prd)") {
		t.Fatalf("linha: %q", texto)
	}
}

func TestPlanejarEAplicarPrimeiraEDepois(t *testing.T) {
	cat := catalogoFicticio(t)
	nginx := nginxFicticio(t, "app.exemplo.example")
	estado := t.TempDir()
	agora := time.Date(2026, 12, 13, 12, 0, 0, 0, time.UTC)

	s := &servidorDraw{versao: 5}
	_, d := novoServidorDraw(t, s)

	// Primeira coleta: publica o código, não comenta, grava o estado.
	p1, err := Planejar(hostFicticio(), cat, nginx, "servidor-exemplo", estado)
	if err != nil {
		t.Fatal(err)
	}
	if !p1.Primeira || len(p1.Mudancas) != 0 {
		t.Fatalf("primeira coleta: %+v", p1)
	}
	if _, err := p1.Aplicar(context.Background(), d, "desenho-1", estado, agora); err != nil {
		t.Fatal(err)
	}
	if s.ultimoComent != "" {
		t.Fatal("primeira coleta não comenta")
	}
	if _, err := os.Stat(filepath.Join(estado, arquivoEstado)); err != nil {
		t.Fatalf("estado não gravado: %v", err)
	}

	// Segunda coleta: o db-prd saiu do host. Vira mudança e comentário.
	f := hostFicticio()
	f.saidas["pct list"] = "VMID Status Lock Name\n901 running - app-prd\n"
	s.versao = 6
	p2, err := Planejar(f, cat, nginx, "servidor-exemplo", estado)
	if err != nil {
		t.Fatal(err)
	}
	if p2.Primeira || len(p2.Mudancas) == 0 {
		t.Fatalf("segunda coleta devia ter mudança: %+v", p2.Mudancas)
	}
	if _, err := p2.Aplicar(context.Background(), d, "desenho-1", estado, agora); err != nil {
		t.Fatal(err)
	}
	// db-prd continua no catálogo e some do host: o status vira "ausente".
	if !strings.Contains(s.ultimoComent, "- lxc estado: db-prd") {
		t.Fatalf("comentário sem a mudança: %q", s.ultimoComent)
	}
	hist, err := os.ReadFile(filepath.Join(estado, arquivoHistorico))
	if err != nil {
		t.Fatal(err)
	}
	if n := linhas(string(hist)); n != len(p2.Mudancas) {
		t.Fatalf("histórico com %d linhas, mudanças %d", n, len(p2.Mudancas))
	}
}

func TestAplicarNaoGravaSeDrawRecusa(t *testing.T) {
	cat := catalogoFicticio(t)
	nginx := nginxFicticio(t, "app.exemplo.example")
	estado := t.TempDir()
	s := &servidorDraw{versao: 1, codigoPUT: http.StatusInternalServerError}
	_, d := novoServidorDraw(t, s)
	p, err := Planejar(hostFicticio(), cat, nginx, "h", estado)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := p.Aplicar(context.Background(), d, "desenho-1", estado, time.Now()); err == nil {
		t.Fatal("PUT recusado devia dar erro")
	}
	if _, err := os.Stat(filepath.Join(estado, arquivoEstado)); err == nil {
		t.Fatal("estado não pode ser gravado quando o desenho não foi publicado")
	}
}

func TestAplicarComentarFalhaNaoGravaEstado(t *testing.T) {
	cat := catalogoFicticio(t)
	nginx := nginxFicticio(t, "app.exemplo.example")
	estado := t.TempDir()
	s := &servidorDraw{versao: 1}
	_, d := novoServidorDraw(t, s)
	p1, _ := Planejar(hostFicticio(), cat, nginx, "h", estado)
	if _, err := p1.Aplicar(context.Background(), d, "desenho-1", estado, time.Now()); err != nil {
		t.Fatal(err)
	}
	// Segunda coleta com mudança, e o comentário recusado: o estado antigo fica.
	f := hostFicticio()
	f.saidas["pct list"] = "VMID Status Lock Name\n901 running - app-prd\n"
	s.comentarioPOST = http.StatusInternalServerError
	p2, _ := Planejar(f, cat, nginx, "h", estado)
	if _, err := p2.Aplicar(context.Background(), d, "desenho-1", estado, time.Now()); err == nil {
		t.Fatal("comentário recusado devia dar erro")
	}
	antes, _ := CarregarEstado(estado)
	if antes == nil || len(antes.LXCs) != 2 {
		t.Fatalf("estado tem que continuar o da primeira coleta: %+v", antes)
	}
}

func TestPlanejarCatalogoFaltandoNaoLeHost(t *testing.T) {
	f := hostFicticio()
	if _, err := Planejar(f, filepath.Join(t.TempDir(), "x"), nginxFicticio(t), "h", t.TempDir()); err == nil {
		t.Fatal("catálogo faltando devia dar erro")
	}
	if len(f.chamadas) != 0 {
		t.Fatalf("sem catálogo não devia ler o host: %v", f.chamadas)
	}
}

func TestEstadoIlegivelEErro(t *testing.T) {
	estado := t.TempDir()
	if err := os.WriteFile(filepath.Join(estado, arquivoEstado), []byte("{não é json"), 0o644); err != nil {
		t.Fatal(err)
	}
	_, err := Planejar(hostFicticio(), catalogoFicticio(t), nginxFicticio(t), "h", estado)
	if err == nil {
		t.Fatal("estado ilegível devia dar erro, não comparação falsa")
	}
}

func TestHistoricoAcumulaEntreColetas(t *testing.T) {
	estado := t.TempDir()
	agora := time.Date(2026, 12, 13, 1, 0, 0, 0, time.UTC)
	if err := AnexarHistorico(estado, agora, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(estado, arquivoHistorico)); err == nil {
		t.Fatal("lista vazia não cria arquivo de histórico")
	}
	m := []Mudanca{{Tipo: "lxc criado", Alvo: "novo-prd", Depois: "running"}}
	for i := 0; i < 2; i++ {
		if err := AnexarHistorico(estado, agora, m); err != nil {
			t.Fatal(err)
		}
	}
	raw, err := os.ReadFile(filepath.Join(estado, arquivoHistorico))
	if err != nil {
		t.Fatal(err)
	}
	if linhas(string(raw)) != 2 {
		t.Fatalf("esperava 2 linhas, veio:\n%s", raw)
	}
	var r registro
	if err := json.Unmarshal([]byte(strings.Split(string(raw), "\n")[0]), &r); err != nil {
		t.Fatal(err)
	}
	if r.Tipo != "lxc criado" || r.Alvo != "novo-prd" || !r.Quando.Equal(agora) {
		t.Fatalf("registro: %+v", r)
	}
}

func TestSalvarEstadoEhIdempotenteEAtomico(t *testing.T) {
	estado := t.TempDir()
	e := Montar("h", Catalogo{LXCs: map[string]LXCDeclarado{}}, Observado{})
	if err := SalvarEstado(estado, e); err != nil {
		t.Fatal(err)
	}
	if err := SalvarEstado(estado, e); err != nil {
		t.Fatal(err)
	}
	entradas, _ := os.ReadDir(estado)
	if len(entradas) != 1 {
		t.Fatalf("sobrou arquivo temporário: %d entradas", len(entradas))
	}
	got, err := CarregarEstado(estado)
	if err != nil || got == nil || got.Host != "h" {
		t.Fatalf("carregado: %+v %v", got, err)
	}
}

func TestCarregarEstadoPrimeiraColeta(t *testing.T) {
	got, err := CarregarEstado(t.TempDir())
	if err != nil || got != nil {
		t.Fatalf("sem estado: %+v %v", got, err)
	}
}

func linhas(texto string) int {
	n := 0
	sc := bufio.NewScanner(strings.NewReader(texto))
	for sc.Scan() {
		if sc.Text() != "" {
			n++
		}
	}
	return n
}
