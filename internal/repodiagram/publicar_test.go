package repodiagram

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"go.yaml.in/yaml/v4"
)

// meGravado é a resposta de GET /api/v1/me como o servidor a devolve (v1Me em
// internal/server/agent_rest.go); o nome vem de user.name.
const meGravado = `{"user":{"name":"Ana Editora","email":"ana@example.com","role":"editor"},` +
	`"token":{"name":"ci-diagrama","scopes":["read","write"],"expiresAt":"2027-03-01T00:00:00Z"}}`

// cena é uma linha da resposta de GET /api/v1/scenes (sceneSummary).
type cena struct {
	ID        string `json:"id"`
	Title     string `json:"title"`
	OwnerName string `json:"ownerName"`
}

type chamada struct{ Metodo, Caminho string }

// draw é um Draw de mentira: guarda os desenhos e registra cada chamada.
type draw struct {
	mu       sync.Mutex
	cenas    []cena
	chamadas []chamada
	// falhas diz quantas respostas seguidas devolver antes de atender, por método e caminho.
	falhas map[string][]int
	atraso time.Duration
	proxId int
}

func (d *draw) contar(metodo, caminho string) int {
	d.mu.Lock()
	defer d.mu.Unlock()
	n := 0
	for _, c := range d.chamadas {
		if c.Metodo == metodo && strings.HasPrefix(c.Caminho, caminho) {
			n++
		}
	}
	return n
}

func (d *draw) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	d.mu.Lock()
	d.chamadas = append(d.chamadas, chamada{r.Method, r.URL.Path})
	atraso := d.atraso
	chave := r.Method + " " + r.URL.Path
	var falha int
	if f := d.falhas[chave]; len(f) > 0 {
		falha = f[0]
		d.falhas[chave] = f[1:]
	}
	d.mu.Unlock()

	if atraso > 0 {
		select {
		case <-time.After(atraso):
		case <-r.Context().Done():
			return
		}
	}
	if r.Header.Get("Authorization") != "Bearer tok-teste" {
		http.Error(w, `{"error":"unauthorized"}`, http.StatusUnauthorized)
		return
	}
	if falha != 0 {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Retry-After", "1")
		w.WriteHeader(falha)
		_, _ = w.Write([]byte(`{"error":"tente de novo"}`))
		return
	}
	w.Header().Set("Content-Type", "application/json")
	switch {
	case r.Method == "GET" && r.URL.Path == "/api/v1/me":
		_, _ = w.Write([]byte(meGravado))
	case r.Method == "GET" && r.URL.Path == "/api/v1/scenes":
		q := r.URL.Query().Get("q")
		d.mu.Lock()
		out := []cena{}
		for _, c := range d.cenas {
			if strings.Contains(c.Title, q) {
				out = append(out, c)
			}
		}
		d.mu.Unlock()
		_ = json.NewEncoder(w).Encode(out)
	case r.Method == "POST" && r.URL.Path == "/api/v1/scenes":
		var in struct{ Title, Code string }
		_ = json.NewDecoder(r.Body).Decode(&in)
		d.mu.Lock()
		d.proxId++
		id := "novo-" + string(rune('0'+d.proxId))
		d.cenas = append(d.cenas, cena{id, in.Title, "Ana Editora"})
		d.mu.Unlock()
		w.WriteHeader(http.StatusCreated)
		_, _ = w.Write([]byte(`{"id":"` + id + `","path":"/scene/` + id + `"}`))
	case r.Method == "PUT" && strings.HasPrefix(r.URL.Path, "/api/v1/scenes/") && strings.HasSuffix(r.URL.Path, "/code"):
		id := strings.TrimSuffix(strings.TrimPrefix(r.URL.Path, "/api/v1/scenes/"), "/code")
		_, _ = w.Write([]byte(`{"id":"` + id + `","path":"/scene/` + id + `"}`))
	default:
		http.NotFound(w, r)
	}
}

func novoDraw(cenas ...cena) (*draw, *httptest.Server) {
	d := &draw{cenas: cenas, falhas: map[string][]int{}}
	return d, httptest.NewServer(d)
}

// passo devolve o script (`run`) do passo do job cujo nome começa por prefixo.
func passo(t *testing.T, job, prefixo string) string {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("..", "..", "docs", "ci", "diagrama.yml"))
	if err != nil {
		t.Fatal(err)
	}
	var wf struct {
		Jobs map[string]struct {
			Steps []struct {
				Name string `yaml:"name"`
				Run  string `yaml:"run"`
			} `yaml:"steps"`
		} `yaml:"jobs"`
	}
	if err := yaml.Unmarshal(raw, &wf); err != nil {
		t.Fatal(err)
	}
	for _, s := range wf.Jobs[job].Steps {
		if strings.HasPrefix(s.Name, prefixo) {
			return s.Run
		}
	}
	t.Fatalf("job %s sem passo %q", job, prefixo)
	return ""
}

type resultado struct {
	err      error
	saida    string
	duracao  time.Duration
	trabalho string
}

// rodar executa o script num diretório novo, com saida/ já preenchida, e as variáveis do job.
func rodar(t *testing.T, script, url string, env map[string]string, lados ...string) resultado {
	t.Helper()
	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, "saida"), 0o755); err != nil {
		t.Fatal(err)
	}
	escrever := func(nome, texto string) {
		if err := os.WriteFile(filepath.Join(dir, "saida", nome), []byte(texto), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	escrever("titulo.txt", "oute-draw")
	for _, l := range lados {
		escrever(l+".dsl", "node \""+l+"\"\n")
	}
	escrever("depois.dsl", "node \"depois\"\n")
	temp := t.TempDir()
	cmd := exec.Command("bash", "-c", script)
	cmd.Dir = dir
	cmd.Env = []string{
		"PATH=" + os.Getenv("PATH"), "HOME=" + t.TempDir(), "LANG=C.UTF-8",
		"RUNNER_TEMP=" + temp, "DRAW_TOKEN=tok-teste", "DRAW_URL=" + url, "PR=7",
	}
	for k, v := range env {
		cmd.Env = append(cmd.Env, k+"="+v)
	}
	var out bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &out
	ini := time.Now()
	err := cmd.Run()
	return resultado{err: err, saida: out.String(), duracao: time.Since(ini), trabalho: dir}
}

func precisa(t *testing.T) {
	t.Helper()
	for _, b := range []string{"bash", "curl", "jq"} {
		if _, err := exec.LookPath(b); err != nil {
			t.Skipf("falta %s", b)
		}
	}
}

func TestPublicarPRReaproveitaOParDeDesenhos(t *testing.T) {
	precisa(t)
	script := passo(t, "publicar-pr", "Publica antes e depois")
	d, srv := novoDraw()
	defer srv.Close()

	r := rodar(t, script, srv.URL, nil, "antes")
	if r.err != nil {
		t.Fatalf("1ª execução: %v\n%s", r.err, r.saida)
	}
	if got := d.contar("POST", "/api/v1/scenes"); got != 2 {
		t.Fatalf("1ª execução: POSTs = %d, quer 2 (antes e depois)", got)
	}
	// Mais um push no mesmo PR: atualiza o par, não cria outro.
	r = rodar(t, script, srv.URL, nil, "antes")
	if r.err != nil {
		t.Fatalf("2ª execução: %v\n%s", r.err, r.saida)
	}
	if got := d.contar("POST", "/api/v1/scenes"); got != 2 {
		t.Errorf("2ª execução criou desenho: POSTs = %d, quer continuar em 2", got)
	}
	if got := d.contar("PUT", "/api/v1/scenes/"); got != 2 {
		t.Errorf("2ª execução: PUTs = %d, quer 2", got)
	}
	if got := d.contar("DELETE", "/"); got != 0 {
		t.Errorf("a API não apaga: DELETEs = %d", got)
	}
	if len(d.cenas) != 2 {
		t.Errorf("desenhos no Draw = %d, quer 2", len(d.cenas))
	}
	if b, err := os.ReadFile(filepath.Join(r.trabalho, "saida", "url-depois.txt")); err != nil || !strings.HasSuffix(strings.TrimSpace(string(b)), "/scene/novo-2") {
		t.Errorf("url-depois.txt = %q, %v", b, err)
	}
}

// ownerName tem que ser o user.name de /api/v1/me: o desenho de outra pessoa com o mesmo
// título nunca é trocado.
func TestPublicarPRConfereODonoComOMe(t *testing.T) {
	precisa(t)
	script := passo(t, "publicar-pr", "Publica antes e depois")
	d, srv := novoDraw(
		cena{"alheio-1", "oute-draw · PR #7 depois", "Bia Outra"},
		cena{"meu-1", "oute-draw · PR #7 antes", "Ana Editora"},
	)
	defer srv.Close()

	r := rodar(t, script, srv.URL, nil, "antes")
	if r.err != nil {
		t.Fatalf("%v\n%s", r.err, r.saida)
	}
	for _, c := range d.chamadas {
		if c.Caminho == "/api/v1/scenes/alheio-1/code" {
			t.Fatal("trocou o desenho de outra pessoa")
		}
	}
	if got := d.contar("PUT", "/api/v1/scenes/meu-1/code"); got != 1 {
		t.Errorf("o desenho da pessoa do token não foi reaproveitado: PUTs = %d", got)
	}
	if got := d.contar("POST", "/api/v1/scenes"); got != 1 {
		t.Errorf("o 'depois' era de outra pessoa: quer 1 POST, teve %d", got)
	}
	if !strings.Contains(r.saida, "de outra pessoa") {
		t.Errorf("sem aviso do desenho de outra pessoa:\n%s", r.saida)
	}
}

func TestPublicarPRSemNomeNoMeFalha(t *testing.T) {
	precisa(t)
	script := passo(t, "publicar-pr", "Publica antes e depois")
	d, srv := novoDraw()
	defer srv.Close()
	srv.Config.Handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/v1/me" {
			_, _ = w.Write([]byte(`{"user":{"email":"a@example.com"}}`))
			return
		}
		d.ServeHTTP(w, r)
	})
	r := rodar(t, script, srv.URL, nil)
	if r.err == nil || !strings.Contains(r.saida, "sem user.name") {
		t.Fatalf("quer falha com 'sem user.name': err=%v\n%s", r.err, r.saida)
	}
	if d.contar("POST", "/") != 0 || d.contar("PUT", "/") != 0 {
		t.Error("gravou sem saber de quem são os desenhos")
	}
}

func TestChamadaTentaDeNovoEmTransitorio(t *testing.T) {
	precisa(t)
	script := passo(t, "publicar-pr", "Publica antes e depois")
	for _, codigo := range []int{http.StatusTooManyRequests, http.StatusServiceUnavailable} {
		t.Run(http.StatusText(codigo), func(t *testing.T) {
			d, srv := novoDraw()
			defer srv.Close()
			d.falhas["GET /api/v1/me"] = []int{codigo}
			r := rodar(t, script, srv.URL, nil)
			if r.err != nil {
				t.Fatalf("uma nova tentativa tinha que bastar: %v\n%s", r.err, r.saida)
			}
			if got := d.contar("GET", "/api/v1/me"); got != 2 {
				t.Errorf("chamadas a /me = %d, quer 2", got)
			}
			if r.duracao < time.Second {
				t.Errorf("não esperou o Retry-After de 1 s: %v", r.duracao)
			}
		})
	}
}

func TestChamadaSoTentaUmaVezMais(t *testing.T) {
	precisa(t)
	script := passo(t, "publicar-pr", "Publica antes e depois")
	d, srv := novoDraw()
	defer srv.Close()
	d.falhas["GET /api/v1/me"] = []int{429, 429, 429}
	r := rodar(t, script, srv.URL, nil)
	if r.err == nil || !strings.Contains(r.saida, "HTTP 429") {
		t.Fatalf("quer falha com HTTP 429: err=%v\n%s", r.err, r.saida)
	}
	if got := d.contar("GET", "/api/v1/me"); got != 2 {
		t.Errorf("chamadas a /me = %d, quer 2 (a primeira e uma nova)", got)
	}
}

func TestChamadaNaoTentaDeNovoEmOutroErro(t *testing.T) {
	precisa(t)
	script := passo(t, "publicar-pr", "Publica antes e depois")
	d, srv := novoDraw()
	defer srv.Close()
	d.falhas["GET /api/v1/me"] = []int{http.StatusInternalServerError}
	r := rodar(t, script, srv.URL, nil)
	if r.err == nil || d.contar("GET", "/api/v1/me") != 1 {
		t.Fatalf("500 não tem nova tentativa: err=%v chamadas=%d\n%s", r.err, d.contar("GET", "/api/v1/me"), r.saida)
	}
}

func TestChamadaTemLimiteDeTempo(t *testing.T) {
	precisa(t)
	for _, s := range []struct{ job, passo string }{
		{"publicar-pr", "Publica antes e depois"}, {"publicar-main", "Publica o código"},
	} {
		script := passo(t, s.job, s.passo)
		if !strings.Contains(script, "${DRAW_MAX_TIME:-30}") {
			t.Errorf("%s: o limite padrão tem que ser 30 s", s.job)
		}
		if strings.Count(script, "curl ") != strings.Count(script, "--max-time") {
			t.Errorf("%s: todo curl precisa de --max-time", s.job)
		}
	}
	script := passo(t, "publicar-pr", "Publica antes e depois")
	d, srv := novoDraw()
	defer srv.Close()
	d.atraso = 5 * time.Second
	r := rodar(t, script, srv.URL, map[string]string{"DRAW_MAX_TIME": "1"})
	if r.err == nil || !strings.Contains(r.saida, "não respondeu em 1 s") {
		t.Fatalf("quer falha por tempo: err=%v\n%s", r.err, r.saida)
	}
	if r.duracao > 4*time.Second {
		t.Errorf("o limite não cortou a chamada: %v", r.duracao)
	}
	if got := d.contar("GET", "/api/v1/me"); got != 1 {
		t.Errorf("tempo esgotado não tem nova tentativa: chamadas = %d", got)
	}
}

func TestPublicarMainComVariavelVaziaAvisaESai(t *testing.T) {
	precisa(t)
	script := passo(t, "publicar-main", "Publica o código")
	d, srv := novoDraw()
	defer srv.Close()
	r := rodar(t, script, srv.URL, map[string]string{"DRAW_SCENE_ID": ""})
	if r.err != nil {
		t.Fatalf("variável vazia não pode falhar: %v\n%s", r.err, r.saida)
	}
	if !strings.Contains(r.saida, "::warning::variável DRAW_SCENE_ID vazia") {
		t.Errorf("sem o aviso:\n%s", r.saida)
	}
	if len(d.chamadas) != 0 {
		t.Errorf("chamou o Draw com a variável vazia: %v", d.chamadas)
	}
}

func TestPublicarMainAtualizaODesenhoDaVariavel(t *testing.T) {
	precisa(t)
	script := passo(t, "publicar-main", "Publica o código")
	d, srv := novoDraw()
	defer srv.Close()
	d.falhas["PUT /api/v1/scenes/abc-123/code"] = []int{http.StatusServiceUnavailable}
	r := rodar(t, script, srv.URL, map[string]string{"DRAW_SCENE_ID": "abc-123"})
	if r.err != nil {
		t.Fatalf("%v\n%s", r.err, r.saida)
	}
	if got := d.contar("PUT", "/api/v1/scenes/abc-123/code"); got != 2 {
		t.Errorf("PUTs = %d, quer 2 (503 e a nova tentativa)", got)
	}
	if d.contar("POST", "/") != 0 {
		t.Error("a main nunca cria desenho")
	}
	if !strings.Contains(r.saida, "atualizado: "+srv.URL+"/scene/abc-123") {
		t.Errorf("sem a linha de atualizado:\n%s", r.saida)
	}
}

func TestPublicarMainRecusaIdComCaminho(t *testing.T) {
	precisa(t)
	script := passo(t, "publicar-main", "Publica o código")
	d, srv := novoDraw()
	defer srv.Close()
	r := rodar(t, script, srv.URL, map[string]string{"DRAW_SCENE_ID": "../me"})
	if r.err == nil || len(d.chamadas) != 0 {
		t.Fatalf("id com '/' tem que falhar sem chamar o Draw: err=%v chamadas=%v", r.err, d.chamadas)
	}
}

// Os dois jobs com o segredo rodam no environment com aprovação; o que gera o código, não.
func TestWorkflowUsaOEnvironmentDiagrama(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("..", "..", "docs", "ci", "diagrama.yml"))
	if err != nil {
		t.Fatal(err)
	}
	var wf struct {
		Jobs map[string]map[string]any `yaml:"jobs"`
	}
	if err := yaml.Unmarshal(raw, &wf); err != nil {
		t.Fatal(err)
	}
	for nome, j := range wf.Jobs {
		env, _ := j["environment"].(string)
		quer := ""
		if nome == "publicar-pr" || nome == "publicar-main" {
			quer = "diagrama"
		}
		if env != quer {
			t.Errorf("job %s: environment = %q, quer %q", nome, env, quer)
		}
	}
	if strings.Contains(string(raw), "campo -config diagrama.yml desenho") {
		t.Error("o id do desenho vem de DRAW_SCENE_ID, não do campo desenho")
	}
}
