package inventario

import (
	"os"
	"testing"
	"time"
)

// A tela de histórico do mapa vivo lê este texto dos comentários (web/src/editor/livemap.ts),
// e o teste dela usa o mesmo arquivo: mudar o formato aqui pede mudar o leitor lá.
func TestTextoMudancasEhOQueATelaLe(t *testing.T) {
	quero, err := os.ReadFile("testdata/mudancas.txt")
	if err != nil {
		t.Fatal(err)
	}
	tem := TextoMudancas(time.Date(2026, 12, 15, 9, 30, 0, 0, time.UTC), []Mudanca{
		{Tipo: "lxc criado", Alvo: "kuma", Depois: "running"},
		{Tipo: "lxc removido", Alvo: "velho", Antes: "stopped"},
		{Tipo: "lxc recriado", Alvo: "draw-prd", Antes: "101", Depois: "109"},
		{Tipo: "container portas", Alvo: "draw-prd/oute-draw", Antes: "8080/tcp", Depois: "0.0.0.0:8080->8080/tcp,9090/tcp"},
		{Tipo: "vhost criado", Alvo: "novo.exemplo"},
	})
	if tem != string(quero) {
		t.Fatalf("texto das mudanças:\n%s\nquero:\n%s", tem, quero)
	}
}
