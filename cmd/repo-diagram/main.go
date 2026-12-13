// Command repo-diagram gera o código do diagrama de um repositório e o publica no Draw
// pela API (docs/api.md). É usado pelo workflow docs/ci/diagrama.yml (issue #25).
//
//	repo-diagram gerar   [-raiz .] [-config diagrama.yml] [-saida arquivo]
//	repo-diagram publicar [-config diagrama.yml] -codigo arquivo [-sufixo texto] [-url URL]
//
// `publicar` lê o token da variável DRAW_TOKEN (escopos read e write) e a origem do
// Draw de DRAW_URL, se -url não for dado. Imprime o resultado em JSON.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/renatobardi/oute-draw/internal/repodiagram"
)

const urlPadrao = "https://draw.oute.pro"

func main() {
	if len(os.Args) < 2 {
		usar()
		os.Exit(2)
	}
	var err error
	switch os.Args[1] {
	case "gerar":
		err = gerar(os.Args[2:])
	case "publicar":
		err = publicar(os.Args[2:])
	default:
		usar()
		os.Exit(2)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "repo-diagram:", err)
		os.Exit(1)
	}
}

func usar() {
	fmt.Fprintln(os.Stderr, "uso: repo-diagram gerar|publicar [opções] (ver o comentário do pacote)")
}

func gerar(args []string) error {
	fs := flag.NewFlagSet("gerar", flag.ContinueOnError)
	raiz := fs.String("raiz", ".", "pasta do repositório")
	config := fs.String("config", "", "diagrama.yml (padrão: diagrama.yml dentro da raiz)")
	saida := fs.String("saida", "", "arquivo de saída (padrão: stdout)")
	if err := fs.Parse(args); err != nil {
		return err
	}
	cfgPath := *config
	if cfgPath == "" {
		cfgPath = filepath.Join(*raiz, "diagrama.yml")
	}
	cfg, err := repodiagram.LoadConfig(cfgPath)
	if err != nil {
		return err
	}
	codigo, err := repodiagram.Gerar(*raiz, cfg)
	if err != nil {
		return err
	}
	if *saida == "" {
		_, err = os.Stdout.WriteString(codigo)
		return err
	}
	return os.WriteFile(*saida, []byte(codigo), 0o644)
}

func publicar(args []string) error {
	fs := flag.NewFlagSet("publicar", flag.ContinueOnError)
	config := fs.String("config", "diagrama.yml", "diagrama.yml, de onde vem o título")
	codigoArq := fs.String("codigo", "", "arquivo com o código do diagrama (saída de gerar)")
	sufixo := fs.String("sufixo", "", "texto depois do título, ex.: \"· PR #12 depois\"")
	url := fs.String("url", "", "origem do Draw (padrão: DRAW_URL ou "+urlPadrao+")")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if *codigoArq == "" {
		return errors.New("falta -codigo")
	}
	cfg, err := repodiagram.LoadConfig(*config)
	if err != nil {
		return err
	}
	raw, err := os.ReadFile(*codigoArq)
	if err != nil {
		return err
	}
	origem := *url
	if origem == "" {
		origem = os.Getenv("DRAW_URL")
	}
	if origem == "" {
		origem = urlPadrao
	}
	titulo := strings.TrimSpace(cfg.Titulo + " " + strings.TrimSpace(*sufixo))
	c := repodiagram.NovoCliente(origem, os.Getenv("DRAW_TOKEN"))
	pub, err := c.Publicar(context.Background(), titulo, string(raw))
	if err != nil {
		return err
	}
	return json.NewEncoder(os.Stdout).Encode(pub)
}
