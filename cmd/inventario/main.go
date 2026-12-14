// Command inventario é o coletor do mapa vivo de um host (issue #26). Roda no host:
// lê o catálogo (oute-catalog) e o host por comandos de leitura, e empurra o mapa para o
// desenho do Draw pela API.
//
//	inventario sincronizar -catalogo entities -nginx /etc/nginx/sites-enabled \
//	    -estado /var/lib/inventario -desenho <id> [-url https://draw.oute.pro]
//	inventario sincronizar -dry-run ...   (mostra o código e as mudanças; não escreve)
//
// O token da API do Draw vem da variável DRAW_TOKEN. Não há flag para ele, e ele não é
// gravado em arquivo.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"
	"time"

	"github.com/renatobardi/oute-draw/internal/inventario"
)

func main() {
	if len(os.Args) < 2 || os.Args[1] != "sincronizar" {
		fmt.Fprintln(os.Stderr, "uso: inventario sincronizar [opções]")
		os.Exit(2)
	}
	if err := sincronizar(os.Args[2:], os.Stdout, os.Stderr); err != nil {
		fmt.Fprintln(os.Stderr, "inventario:", err)
		os.Exit(1)
	}
}

// execLeitor roda comandos de leitura no host. Só `pct` e `docker` (pelo `pct exec`)
// passam por aqui; o coletor não executa nada que escreva.
type execLeitor struct{}

func (execLeitor) Saida(nome string, args ...string) ([]byte, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, nome, args...)
	var erro strings.Builder
	cmd.Stderr = &erro
	out, err := cmd.Output()
	if err != nil {
		return nil, fmt.Errorf("%s: %w: %s", nome, err, strings.TrimSpace(erro.String()))
	}
	return out, nil
}

func sincronizar(args []string, saida, erroSaida io.Writer) error {
	fs := flag.NewFlagSet("sincronizar", flag.ContinueOnError)
	fs.SetOutput(erroSaida)
	catalogo := fs.String("catalogo", "", "pasta entities/ do oute-catalog (obrigatória)")
	nginx := fs.String("nginx", "/etc/nginx/sites-enabled", "pasta com as configs do nginx")
	host := fs.String("host", "host", "nome do host no mapa")
	estado := fs.String("estado", "", "pasta do estado e do histórico (obrigatória)")
	desenho := fs.String("desenho", "", "id do desenho do Draw que recebe o mapa")
	url := fs.String("url", "https://draw.oute.pro", "origem do Draw")
	dryRun := fs.Bool("dry-run", false, "mostra o código (saída padrão) e as mudanças (saída de erro); não publica nem grava estado")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if *catalogo == "" || *estado == "" {
		return errors.New("faltam -catalogo e -estado")
	}
	if !*dryRun && *desenho == "" {
		return errors.New("falta -desenho (o id do desenho no Draw)")
	}
	token := os.Getenv("DRAW_TOKEN")
	if !*dryRun && token == "" {
		return errors.New("falta a variável DRAW_TOKEN (token de API do Draw, escopos read, write e comment)")
	}

	// A trava cobre a coleta inteira, da leitura do estado anterior à gravação do novo. O
	// -dry-run não grava nada e não a pega.
	if !*dryRun {
		liberar, err := inventario.Travar(*estado)
		if err != nil {
			return err
		}
		defer liberar()
	}

	plano, err := inventario.Planejar(execLeitor{}, *catalogo, *nginx, *host, *estado)
	if err != nil {
		return err
	}
	for _, a := range plano.Avisos {
		fmt.Fprintln(erroSaida, "aviso:", a)
	}
	agora := time.Now().UTC()

	if *dryRun {
		// O código vai para a saída padrão, para ser redirecionado; o resumo vai para a de erro.
		fmt.Fprint(saida, plano.Codigo)
		escreverMudancas(erroSaida, plano)
		return nil
	}

	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	d, err := inventario.NovoDraw(*url, token)
	if err != nil {
		return err
	}
	publicou, err := plano.Aplicar(ctx, d, *desenho, *estado, agora)
	if err != nil {
		return err
	}
	escreverMudancas(erroSaida, plano)
	if publicou {
		fmt.Fprintln(saida, "mapa publicado")
	} else {
		fmt.Fprintln(saida, "mapa já estava igual no desenho; nada publicado")
	}
	return nil
}

func escreverMudancas(w io.Writer, p inventario.Plano) {
	switch {
	case p.Primeira:
		fmt.Fprintln(w, "primeira coleta: nada para comparar")
	case len(p.Mudancas) == 0:
		fmt.Fprintln(w, "sem mudanças desde a coleta anterior")
	default:
		fmt.Fprint(w, inventario.TextoMudancas(time.Now().UTC(), p.Mudancas), "\n")
	}
}
