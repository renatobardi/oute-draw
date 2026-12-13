package repodiagram

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

const tokenDeTeste = "draw_teste_0123"

// servidorFalso responde como a API do Draw nas rotas que o cliente usa.
type servidorFalso struct {
	t       *testing.T
	gravado map[string]string // id do desenho -> código recebido
	criados []string
}

func (s *servidorFalso) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	s.t.Helper()
	if r.Header.Get("Authorization") != "Bearer "+tokenDeTeste {
		http.Error(w, `{"error":"sem token"}`, http.StatusUnauthorized)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	switch {
	case r.Method == http.MethodGet && r.URL.Path == "/api/v1/scenes" && r.URL.Query().Get("q") == "novo":
		_, _ = io.WriteString(w, `[]`)
	case r.Method == http.MethodGet && r.URL.Path == "/api/v1/scenes":
		// O título que não é igual vem antes: só o exato pode ser escolhido.
		_, _ = io.WriteString(w, `[
			{"id":"outro","title":"oute-draw · PR #1","path":"/d/outro"},
			{"id":"antigo","title":"oute-draw","path":"/d/antigo"}
		]`)
	case r.Method == http.MethodPut && r.URL.Path == "/api/v1/scenes/antigo/code":
		var b struct {
			Code string `json:"code"`
		}
		_ = json.NewDecoder(r.Body).Decode(&b)
		s.gravado["antigo"] = b.Code
		_, _ = io.WriteString(w, `{"id":"antigo","title":"oute-draw","path":"/d/antigo"}`)
	case r.Method == http.MethodPost && r.URL.Path == "/api/v1/scenes":
		var b struct {
			Title string `json:"title"`
			Code  string `json:"code"`
		}
		_ = json.NewDecoder(r.Body).Decode(&b)
		s.criados = append(s.criados, b.Title)
		s.gravado["novo"] = b.Code
		w.WriteHeader(http.StatusCreated)
		_, _ = io.WriteString(w, `{"id":"novo","title":"`+b.Title+`","path":"/d/novo"}`)
	default:
		http.Error(w, `{"error":"rota inesperada"}`, http.StatusNotFound)
	}
}

func TestPublicarTrocaOCodigoDoDesenhoDeMesmoTitulo(t *testing.T) {
	srv := &servidorFalso{t: t, gravado: map[string]string{}}
	ts := httptest.NewServer(srv)
	defer ts.Close()
	c := NovoCliente(ts.URL+"/", tokenDeTeste)

	pub, err := c.Publicar(context.Background(), "oute-draw", "web \"Site\"")
	if err != nil {
		t.Fatal(err)
	}
	if pub.Criado || pub.ID != "antigo" || pub.URL != ts.URL+"/d/antigo" {
		t.Fatalf("publicado = %+v", pub)
	}
	if srv.gravado["antigo"] != "web \"Site\"" {
		t.Fatalf("código gravado = %q", srv.gravado["antigo"])
	}
}

func TestPublicarCriaQuandoNaoExiste(t *testing.T) {
	srv := &servidorFalso{t: t, gravado: map[string]string{}}
	ts := httptest.NewServer(srv)
	defer ts.Close()
	c := NovoCliente(ts.URL, tokenDeTeste)

	pub, err := c.Publicar(context.Background(), "novo", "a > b")
	if err != nil {
		t.Fatal(err)
	}
	if !pub.Criado || pub.ID != "novo" || len(srv.criados) != 1 || srv.criados[0] != "novo" {
		t.Fatalf("publicado = %+v, criados = %v", pub, srv.criados)
	}
}

func TestPublicarSemTokenNaoChamaAAPI(t *testing.T) {
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		t.Error("a API não deveria ser chamada sem token")
	}))
	defer ts.Close()
	if _, err := NovoCliente(ts.URL, "").Publicar(context.Background(), "x", "a"); err == nil {
		t.Fatal("sem token deveria falhar")
	}
}

func TestPublicarErroDoServidorSemOToken(t *testing.T) {
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusUnprocessableEntity)
		_, _ = io.WriteString(w, `{"error":"invalid diagram code"}`)
	}))
	defer ts.Close()
	_, err := NovoCliente(ts.URL, tokenDeTeste).Publicar(context.Background(), "x", "??")
	if err == nil {
		t.Fatal("erro do servidor deveria virar erro")
	}
	if !strings.Contains(err.Error(), "422") || !strings.Contains(err.Error(), "invalid diagram code") {
		t.Errorf("erro = %v", err)
	}
	if strings.Contains(err.Error(), tokenDeTeste) {
		t.Errorf("o token apareceu na mensagem de erro: %v", err)
	}
}
