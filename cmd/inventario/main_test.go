package main

import (
	"bytes"
	"strings"
	"testing"
)

// Só as validações de entrada: nada aqui chega a rodar `pct` ou `docker` no ambiente de teste.
func TestSincronizarExigeCatalogoEEstado(t *testing.T) {
	var err, saida bytes.Buffer
	e := sincronizar([]string{"-estado", "x", "-dry-run"}, &saida, &err)
	if e == nil || !strings.Contains(e.Error(), "-catalogo") {
		t.Fatalf("esperava erro de -catalogo, veio %v", e)
	}
	e = sincronizar([]string{"-catalogo", "x", "-dry-run"}, &saida, &err)
	if e == nil || !strings.Contains(e.Error(), "-estado") {
		t.Fatalf("esperava erro de -estado, veio %v", e)
	}
}

func TestSincronizarPublicarExigeDesenhoETokenNoAmbiente(t *testing.T) {
	t.Setenv("DRAW_TOKEN", "")
	var err, saida bytes.Buffer
	e := sincronizar([]string{"-catalogo", "x", "-estado", "y"}, &saida, &err)
	if e == nil || !strings.Contains(e.Error(), "-desenho") {
		t.Fatalf("publicar sem -desenho: %v", e)
	}
	e = sincronizar([]string{"-catalogo", "x", "-estado", "y", "-desenho", "d"}, &saida, &err)
	if e == nil || !strings.Contains(e.Error(), "DRAW_TOKEN") {
		t.Fatalf("publicar sem token: %v", e)
	}
}
