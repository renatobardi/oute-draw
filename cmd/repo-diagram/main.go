// Command repo-diagram gera o código do diagrama de um repositório (issue #25). O
// workflow docs/ci/diagrama.yml chama este programa e depois publica o código no Draw
// pela API (docs/api.md); o publicador fica no próprio workflow, fora deste programa.
//
//	repo-diagram gerar -raiz . [-config diagrama.yml] [-saida arquivo]
//	repo-diagram campo -config diagrama.yml titulo|desenho
package main

import (
	"errors"
	"flag"
	"fmt"
	"os"
	"path/filepath"

	"github.com/renatobardi/oute-draw/internal/repodiagram"
)

func main() {
	if len(os.Args) < 2 {
		fmt.Fprintln(os.Stderr, "uso: repo-diagram gerar|campo [opções]")
		os.Exit(2)
	}
	var err error
	switch os.Args[1] {
	case "gerar":
		err = gerar(os.Args[2:])
	case "campo":
		err = campo(os.Args[2:])
	default:
		err = fmt.Errorf("comando desconhecido %q", os.Args[1])
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "repo-diagram:", err)
		os.Exit(1)
	}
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

// campo imprime um campo de diagrama.yml (titulo ou desenho), sem quebra de linha.
func campo(args []string) error {
	fs := flag.NewFlagSet("campo", flag.ContinueOnError)
	config := fs.String("config", "diagrama.yml", "diagrama.yml")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if fs.NArg() != 1 {
		return errors.New("uso: campo -config arquivo titulo|desenho")
	}
	cfg, err := repodiagram.LoadConfig(*config)
	if err != nil {
		return err
	}
	switch fs.Arg(0) {
	case "titulo":
		fmt.Print(cfg.Titulo)
	case "desenho":
		fmt.Print(cfg.Desenho)
	default:
		return fmt.Errorf("campo desconhecido %q", fs.Arg(0))
	}
	return nil
}
