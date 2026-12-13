package inventario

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

// ErrDesenhoMudou é o 409 da API: alguém mudou o desenho entre a leitura da versão e a
// troca do código. Nada é gravado; a próxima coleta tenta de novo.
var ErrDesenhoMudou = errors.New("o desenho mudou durante a coleta; a próxima coleta tenta de novo")

// Draw fala com a API REST do Draw (docs/api.md). O token entra por quem constrói o
// cliente, vem da variável de ambiente do comando, e só vai no cabeçalho Authorization.
// Nenhum erro carrega o token nem o corpo da resposta.
type Draw struct {
	URL   string
	Token string
	HTTP  *http.Client
}

// NovoDraw monta o cliente com timeout de 30 segundos por chamada. A origem tem que ser
// https; só um endereço de loopback aceita http (testes e Draw local). Redirecionamento
// não é seguido: um 3xx vira erro, e o token nunca vai para outro destino.
func NovoDraw(base, token string) (Draw, error) {
	u, err := url.Parse(strings.TrimRight(base, "/"))
	if err != nil || u.Host == "" {
		return Draw{}, fmt.Errorf("origem do Draw inválida: %q", base)
	}
	loopback := u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1" || u.Hostname() == "::1"
	if u.Scheme != "https" && !(u.Scheme == "http" && loopback) {
		return Draw{}, fmt.Errorf("origem do Draw precisa ser https (http só em loopback): %q", base)
	}
	cli := &http.Client{
		Timeout: 30 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	return Draw{URL: u.String(), Token: token, HTTP: cli}, nil
}

// PublicarCodigo lê o desenho (versão e código) e, se o código dele já é `codigo`, não
// faz nada: devolve false. Senão troca o código (PUT com a versão lida, para pegar mudança
// no meio) e devolve true. Como a comparação é com o que está no desenho, um desenho
// trocado, apagado ou um PUT anterior que não chegou ao comentário são refeitos na coleta
// seguinte. Status diferente de 2xx é erro.
func (d Draw) PublicarCodigo(ctx context.Context, desenho, codigo string) (bool, error) {
	var cena struct {
		Version int64  `json:"version"`
		Code    string `json:"code"`
	}
	if err := d.chamar(ctx, http.MethodGet, d.caminho(desenho, ""), nil, &cena); err != nil {
		return false, err
	}
	if cena.Code == codigo {
		return false, nil
	}
	corpo := map[string]any{"code": codigo, "version": cena.Version}
	err := d.chamar(ctx, http.MethodPut, d.caminho(desenho, "/code"), corpo, nil)
	if err != nil && errors.Is(err, errStatus409) {
		return false, ErrDesenhoMudou
	}
	if err != nil {
		return false, err
	}
	return true, nil
}

// Comentar põe um comentário no desenho (escopo `comment`). Usado para registrar as
// mudanças desde a coleta anterior, visíveis no painel de comentários do Draw.
func (d Draw) Comentar(ctx context.Context, desenho, texto string) error {
	corpo := map[string]any{"body": texto}
	return d.chamar(ctx, http.MethodPost, d.caminho(desenho, "/comments"), corpo, nil)
}

var errStatus409 = errors.New("HTTP 409")

func (d Draw) caminho(desenho, sufixo string) string {
	return "/api/v1/scenes/" + url.PathEscape(desenho) + sufixo
}

func (d Draw) chamar(ctx context.Context, metodo, caminho string, corpo any, saida any) error {
	var rd io.Reader
	if corpo != nil {
		raw, err := json.Marshal(corpo)
		if err != nil {
			return err
		}
		rd = bytes.NewReader(raw)
	}
	req, err := http.NewRequestWithContext(ctx, metodo, d.URL+caminho, rd)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+d.Token)
	if corpo != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := d.HTTP.Do(req)
	if err != nil {
		// Sem o texto do erro de transporte: ele repete a URL, e a falha não precisa dela.
		return fmt.Errorf("draw: %s %s: falha de conexão", metodo, caminho)
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusConflict {
		return fmt.Errorf("draw: %s %s: %w", metodo, caminho, errStatus409)
	}
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		return fmt.Errorf("draw: %s %s: HTTP %d", metodo, caminho, resp.StatusCode)
	}
	if saida != nil {
		if err := json.NewDecoder(io.LimitReader(resp.Body, 8<<20)).Decode(saida); err != nil {
			return fmt.Errorf("draw: %s %s: resposta ilegível: %w", metodo, caminho, err)
		}
	}
	return nil
}

// TextoMudancas monta o comentário da coleta, em pt-BR, com no máximo 9000 caracteres.
// O que não cabe vira uma linha com a contagem do que ficou de fora.
func TextoMudancas(quando time.Time, mudancas []Mudanca) string {
	// Uma folga para a linha "… e mais N", que entra no fim quando algo fica de fora.
	const teto, folga = 9000, 40
	var sb strings.Builder
	fmt.Fprintf(&sb, "Mudanças desde a coleta anterior (%s UTC):\n", quando.UTC().Format("2006-01-02 15:04"))
	for i, m := range mudancas {
		linha := fmt.Sprintf("- %s: %s", m.Tipo, m.Alvo)
		if m.Antes != "" || m.Depois != "" {
			linha += fmt.Sprintf(" (%s → %s)", vazioComo(m.Antes), vazioComo(m.Depois))
		}
		if sb.Len()+len(linha)+1 > teto-folga {
			fmt.Fprintf(&sb, "- … e mais %d", len(mudancas)-i)
			break
		}
		sb.WriteString(linha + "\n")
	}
	return strings.TrimRight(sb.String(), "\n")
}

func vazioComo(s string) string {
	if s == "" {
		return "—"
	}
	return s
}
