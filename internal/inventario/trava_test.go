package inventario

import (
	"bufio"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func TestTravarRecusaSegundaEAceitaDepoisDeLiberar(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "ainda-nao-existe")
	liberar, err := Travar(dir)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := Travar(dir); !errors.Is(err, ErrColetaEmAndamento) {
		t.Fatalf("segunda trava: %v", err)
	}
	liberar()
	deNovo, err := Travar(dir)
	if err != nil {
		t.Fatalf("depois de liberar: %v", err)
	}
	deNovo()
}

func TestTravarDevolveErroDaPastaEDoArquivo(t *testing.T) {
	arquivo := filepath.Join(t.TempDir(), "arquivo")
	escreve(t, arquivo, "x")
	if _, err := Travar(arquivo); err == nil || errors.Is(err, ErrColetaEmAndamento) {
		t.Fatalf("pasta que é arquivo: %v", err)
	}
	dir := t.TempDir()
	if err := os.Mkdir(filepath.Join(dir, arquivoTrava), 0o700); err != nil {
		t.Fatal(err)
	}
	if _, err := Travar(dir); err == nil || errors.Is(err, ErrColetaEmAndamento) {
		t.Fatalf("trava que é pasta: %v", err)
	}
}

// TestProcessoComATrava não é um teste: é o outro processo do teste abaixo. Pega a trava,
// avisa e espera até ser morto.
func TestProcessoComATrava(t *testing.T) {
	dir := os.Getenv("INVENTARIO_TRAVA_DE_TESTE")
	if dir == "" {
		t.Skip("só roda como processo filho")
	}
	liberar, err := Travar(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer liberar()
	fmt.Println("travado")
	io.Copy(io.Discard, os.Stdin)
}

// A trava vale entre processos, e um processo morto não a deixa presa.
func TestTravaValeEntreProcessosECaiComOProcesso(t *testing.T) {
	dir := t.TempDir()
	cmd := exec.Command(os.Args[0], "-test.run=^TestProcessoComATrava$")
	cmd.Env = append(os.Environ(), "INVENTARIO_TRAVA_DE_TESTE="+dir)
	// O filho espera a entrada fechar: se este teste morrer, o filho sai junto.
	if _, err := cmd.StdinPipe(); err != nil {
		t.Fatal(err)
	}
	saida, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		cmd.Process.Kill()
		cmd.Wait()
	})
	if linha, err := bufio.NewReader(saida).ReadString('\n'); err != nil || linha != "travado\n" {
		t.Fatalf("o filho não pegou a trava: %q %v", linha, err)
	}
	if _, err := Travar(dir); !errors.Is(err, ErrColetaEmAndamento) {
		t.Fatalf("com o outro processo travando: %v", err)
	}
	if err := cmd.Process.Kill(); err != nil {
		t.Fatal(err)
	}
	cmd.Wait()
	liberar, err := Travar(dir)
	if err != nil {
		t.Fatalf("depois de matar o processo: %v", err)
	}
	liberar()
}
