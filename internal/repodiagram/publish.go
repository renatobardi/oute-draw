package repodiagram

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// Publicado é o desenho depois de gravado: onde uma pessoa o abre.
type Publicado struct {
	ID     string `json:"id"`
	Titulo string `json:"titulo"`
	URL    string `json:"url"`
	Criado bool   `json:"criado"`
}

// Cliente fala com a API REST do Draw (docs/api.md). Usa o token por pessoa de
// quem tem escopo `read` e `write`; o token nunca entra numa mensagem de erro.
type Cliente struct {
	// Base é a origem do Draw, sem barra no fim (ex.: https://draw.oute.pro).
	Base  string
	Token string
	HTTP  *http.Client
}

// NovoCliente monta o cliente com um tempo máximo por chamada.
func NovoCliente(base, token string) *Cliente {
	return &Cliente{Base: strings.TrimRight(base, "/"), Token: token, HTTP: &http.Client{Timeout: 30 * time.Second}}
}

type cena struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	Path  string `json:"path"`
}

// Publicar grava `codigo` no desenho de título `titulo`: troca o código do desenho com
// esse título, ou cria um. Compara o título inteiro, não por parte.
func (c *Cliente) Publicar(ctx context.Context, titulo, codigo string) (Publicado, error) {
	if c.Token == "" {
		return Publicado{}, errors.New("falta o token da API (DRAW_TOKEN)")
	}
	var lista []cena
	if err := c.chamar(ctx, http.MethodGet, "/api/v1/scenes?q="+url.QueryEscape(titulo), nil, &lista); err != nil {
		return Publicado{}, err
	}
	for _, s := range lista {
		if s.Title != titulo {
			continue
		}
		var out cena
		body := map[string]string{"code": codigo}
		if err := c.chamar(ctx, http.MethodPut, "/api/v1/scenes/"+url.PathEscape(s.ID)+"/code", body, &out); err != nil {
			return Publicado{}, err
		}
		return c.resultado(out, titulo, false), nil
	}
	body := map[string]string{"title": titulo, "code": codigo}
	var out cena
	if err := c.chamar(ctx, http.MethodPost, "/api/v1/scenes", body, &out); err != nil {
		return Publicado{}, err
	}
	return c.resultado(out, titulo, true), nil
}

func (c *Cliente) resultado(s cena, titulo string, criado bool) Publicado {
	return Publicado{ID: s.ID, Titulo: titulo, URL: c.Base + s.Path, Criado: criado}
}

// chamar faz uma chamada JSON. Um erro do servidor devolve a mensagem dele, sem o token.
func (c *Cliente) chamar(ctx context.Context, metodo, caminho string, corpo any, saida any) error {
	var pedido io.Reader
	if corpo != nil {
		raw, err := json.Marshal(corpo)
		if err != nil {
			return err
		}
		pedido = bytes.NewReader(raw)
	}
	req, err := http.NewRequestWithContext(ctx, metodo, c.Base+caminho, pedido)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+c.Token)
	req.Header.Set("Accept", "application/json")
	if corpo != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := c.HTTP.Do(req)
	if err != nil {
		return fmt.Errorf("%s %s: %w", metodo, caminho, err)
	}
	defer resp.Body.Close()
	lido, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return err
	}
	if resp.StatusCode >= 300 {
		var e struct {
			Error string `json:"error"`
		}
		_ = json.Unmarshal(lido, &e)
		msg := e.Error
		if msg == "" {
			msg = http.StatusText(resp.StatusCode)
		}
		return fmt.Errorf("%s %s: %d %s", metodo, caminho, resp.StatusCode, msg)
	}
	if saida == nil {
		return nil
	}
	if err := json.Unmarshal(lido, saida); err != nil {
		return fmt.Errorf("%s %s: resposta inesperada: %w", metodo, caminho, err)
	}
	return nil
}
