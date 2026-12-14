package main

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

// drawParado é um Draw falso que segura o primeiro comentário até `solta` ser fechado: a
// coleta que o mandou fica no meio, com o desenho trocado e o histórico e o estado por gravar.
type drawParado struct {
	mu          sync.Mutex
	codigo      string
	versao      int
	chamadas    int
	comentarios int
	chegou      chan struct{}
	solta       chan struct{}
}

func (d *drawParado) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	d.mu.Lock()
	d.chamadas++
	switch r.Method {
	case http.MethodGet:
		json.NewEncoder(w).Encode(map[string]any{"version": d.versao, "code": d.codigo})
	case http.MethodPut:
		var corpo struct{ Code string }
		json.NewDecoder(r.Body).Decode(&corpo)
		d.codigo, d.versao = corpo.Code, d.versao+1
	case http.MethodPost:
		d.comentarios++
		if d.comentarios == 1 {
			d.mu.Unlock()
			close(d.chegou)
			<-d.solta
			w.WriteHeader(http.StatusCreated)
			return
		}
		w.WriteHeader(http.StatusCreated)
	}
	d.mu.Unlock()
}

func (d *drawParado) contagem() (chamadas, comentarios int) {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.chamadas, d.comentarios
}

func grava(t *testing.T, caminho, conteudo string, modo os.FileMode) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(caminho), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(caminho, []byte(conteudo), modo); err != nil {
		t.Fatal(err)
	}
}

func le(t *testing.T, caminho string) string {
	t.Helper()
	raw, err := os.ReadFile(caminho)
	if err != nil && !os.IsNotExist(err) {
		t.Fatal(err)
	}
	return string(raw)
}

func TestColetasSimultaneasNaoCorrompemEstadoNemHistorico(t *testing.T) {
	raiz := t.TempDir()
	// `pct` falso no PATH: nada do host real é lido.
	lista := filepath.Join(raiz, "lista")
	grava(t, filepath.Join(raiz, "bin", "pct"), "#!/bin/sh\necho \"$1\" >>\"$CHAMADAS_PCT\"\nif [ \"$1\" = list ]; then cat \"$LISTA_PCT\"; fi\n", 0o755)
	t.Setenv("PATH", filepath.Join(raiz, "bin")+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Setenv("LISTA_PCT", lista)
	chamadasPct := filepath.Join(raiz, "chamadas-pct")
	t.Setenv("CHAMADAS_PCT", chamadasPct)
	t.Setenv("DRAW_TOKEN", "token-de-teste")
	for _, pasta := range []string{"catalogo/lxc", "catalogo/vhost", "nginx"} {
		if err := os.MkdirAll(filepath.Join(raiz, pasta), 0o755); err != nil {
			t.Fatal(err)
		}
	}

	draw := &drawParado{chegou: make(chan struct{}), solta: make(chan struct{})}
	srv := httptest.NewServer(draw)
	defer srv.Close()
	var soltar sync.Once
	defer soltar.Do(func() { close(draw.solta) })

	estado := filepath.Join(raiz, "estado")
	args := []string{"-catalogo", filepath.Join(raiz, "catalogo"), "-nginx", filepath.Join(raiz, "nginx"),
		"-estado", estado, "-desenho", "d", "-url", srv.URL}
	coleta := func(extra ...string) error {
		return sincronizar(append(append([]string{}, args...), extra...), io.Discard, &bytes.Buffer{})
	}

	grava(t, lista, "VMID Status Lock Name\n901 stopped - app-prd\n", 0o644)
	if err := coleta(); err != nil {
		t.Fatalf("linha de base: %v", err)
	}
	grava(t, lista, "VMID Status Lock Name\n901 stopped - app-prd\n902 stopped - db-prd\n", 0o644)

	primeira := make(chan error, 1)
	go func() { primeira <- coleta() }()
	select {
	case <-draw.chegou:
	case err := <-primeira:
		t.Fatalf("a primeira coleta acabou antes de comentar: %v", err)
	case <-time.After(30 * time.Second):
		t.Fatal("a primeira coleta não chegou ao comentário")
	}

	estadoAntes := le(t, filepath.Join(estado, "estado.json"))
	chamadasAntes, _ := draw.contagem()
	pctAntes := le(t, chamadasPct)
	err := coleta()
	if got := le(t, chamadasPct); got != pctAntes {
		t.Errorf("a segunda coleta leu o host: pct %q", strings.TrimPrefix(got, pctAntes))
	}
	if err == nil || !strings.Contains(err.Error(), "outra coleta em andamento") {
		t.Errorf("a segunda coleta tinha que ser recusada, veio %v", err)
	}
	if chamadas, _ := draw.contagem(); chamadas != chamadasAntes {
		t.Errorf("a segunda coleta chamou o Draw %d vez(es)", chamadas-chamadasAntes)
	}
	if got := le(t, filepath.Join(estado, "estado.json")); got != estadoAntes {
		t.Errorf("a segunda coleta mudou o estado:\n%s", got)
	}
	if got := le(t, filepath.Join(estado, "historico.jsonl")); got != "" {
		t.Errorf("a segunda coleta escreveu no histórico:\n%s", got)
	}
	if err := coleta("-dry-run"); err != nil {
		t.Errorf("o -dry-run não depende da trava: %v", err)
	}

	soltar.Do(func() { close(draw.solta) })
	if err := <-primeira; err != nil {
		t.Fatalf("primeira coleta: %v", err)
	}
	// A trava saiu: a próxima coleta roda, e não há mais nada a registrar.
	if err := coleta(); err != nil {
		t.Fatalf("coleta seguinte: %v", err)
	}

	historico := strings.Split(strings.TrimSpace(le(t, filepath.Join(estado, "historico.jsonl"))), "\n")
	if len(historico) != 1 {
		t.Fatalf("esperava 1 linha no histórico, veio %d: %q", len(historico), historico)
	}
	var registro struct{ Tipo, Alvo string }
	if err := json.Unmarshal([]byte(historico[0]), &registro); err != nil || registro.Tipo != "lxc criado" || registro.Alvo != "db-prd" {
		t.Fatalf("linha do histórico errada: %q %v", historico[0], err)
	}
	var gravado struct{ LXCs []struct{ Nome string } }
	if err := json.Unmarshal([]byte(le(t, filepath.Join(estado, "estado.json"))), &gravado); err != nil || len(gravado.LXCs) != 2 {
		t.Fatalf("estado final errado: %+v %v", gravado, err)
	}
	if _, comentarios := draw.contagem(); comentarios != 1 {
		t.Fatalf("esperava 1 comentário, vieram %d", comentarios)
	}
}

// Coleta que falha também solta a trava.
func TestColetaComErroSoltaATrava(t *testing.T) {
	t.Setenv("DRAW_TOKEN", "token-de-teste")
	raiz := t.TempDir()
	args := []string{"-catalogo", filepath.Join(raiz, "falta"), "-estado", filepath.Join(raiz, "estado"), "-desenho", "d"}
	for i := 0; i < 2; i++ {
		err := sincronizar(args, io.Discard, io.Discard)
		if err == nil || strings.Contains(err.Error(), "outra coleta") {
			t.Fatalf("execução %d: esperava o erro do catálogo, veio %v", i+1, err)
		}
	}
}

// Sem poder travar (pasta de estado que é um arquivo), a coleta nem começa.
func TestColetaSemTravaNaoComeca(t *testing.T) {
	t.Setenv("DRAW_TOKEN", "token-de-teste")
	estado := filepath.Join(t.TempDir(), "estado")
	grava(t, estado, "x", 0o644)
	err := sincronizar([]string{"-catalogo", "x", "-estado", estado, "-desenho", "d"}, io.Discard, io.Discard)
	if err == nil || !strings.Contains(err.Error(), "estado") {
		t.Fatalf("esperava o erro da pasta de estado, veio %v", err)
	}
}
