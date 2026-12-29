package dsl

import (
	"context"
	"encoding/xml"
	"errors"
	"io"
	"strings"
	"testing"

	"github.com/renatobardi/oute-draw/internal/raster"
	"github.com/renatobardi/oute-draw/internal/render"
)

// A two-axis matrix (#441) with a wide card, an icon, a shape and a caption.
const gridExample = `grade
titulo: Priorização
colunas: "Pouco esforço", "Muito esforço"
linhas: "Alto impacto", "Baixo impacto"
eixos: "Esforço", "Impacto"
p1 "Atalhos de teclado" [coluna: "Pouco esforço", linha: "Alto impacto", papel: destaque]
p2 "Modo escuro" [coluna: "Pouco esforço", linha: "Alto impacto", icone: ideia, legenda: "só o editor"]
p3 "Edição ao vivo" [coluna: "Muito esforço", linha: "Alto impacto", forma: decisao]
p4 "Novo ícone" [coluna: "Pouco esforço", linha: "Baixo impacto", largura: 2]
`

// The server draws the grid, the code comes back as written, and the SVG and the PNG carry every text.
func TestGridDrawsOnTheServer(t *testing.T) {
	e, ctx := engine(t), context.Background()
	res, err := e.Apply(ctx, gridExample, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Warnings) != 0 {
		t.Fatalf("warnings: %+v", res.Warnings)
	}
	code, err := e.Code(ctx, res.Elements)
	if err != nil {
		t.Fatal(err)
	}
	if code != gridExample {
		t.Errorf("code back = %q, want what was written", code)
	}
	svg := string(render.SVG(render.Elements(res.Elements), nil, ""))
	for dec := xml.NewDecoder(strings.NewReader(svg)); ; {
		if _, err := dec.Token(); err == io.EOF {
			break
		} else if err != nil {
			t.Fatalf("not well-formed XML: %v", err)
		}
	}
	for _, text := range []string{"Priorização", "Pouco esforço", "Baixo impacto", "Esforço", "Impacto", "Atalhos de teclado", "só o editor", "Novo ícone"} {
		if !strings.Contains(svg, ">"+text+"</tspan>") {
			t.Errorf("%s missing from the SVG", text)
		}
	}
	// The vertical axis reads from bottom to top.
	if !strings.Contains(svg, "rotate(270") {
		t.Errorf("no turned text in the SVG")
	}
	img, err := raster.Paint(raster.Request{Elements: res.Elements, Width: 1200})
	if err != nil {
		t.Fatal(err)
	}
	painted, page := 0, img.At(0, 0)
	for x := range img.Bounds().Dx() {
		for y := range img.Bounds().Dy() {
			if img.At(x, y) != page {
				painted++
			}
		}
	}
	if area := img.Bounds().Dx() * img.Bounds().Dy(); painted < area/10 {
		t.Errorf("%d of %d points painted: the cards should cover more of the picture", painted, area)
	}
}

// A mistake in a grid says the line and the column, and thousands of cards without a cell are read quickly.
func TestGridErrorsSayWhere(t *testing.T) {
	e, ctx := engine(t), context.Background()
	for source, want := range map[string]Problem{
		"grade\ncolunas: \"A\"\nc [coluna: \"B\"]\n": {Line: 3, Column: 12, Message: `Coluna "B" não foi declarada.`},
		"grade\na\nb\n": {Line: 2, Column: 1, Message: `Falta "colunas:" antes do primeiro cartão.`},
		"grade\ncolunas: 2\na [coluna: 1]\nb [coluna: 2]\na > b\n": {Line: 5, Column: 1, Message: "Na grade, os cartões não se ligam: a célula já diz a relação. Para ligar passos, use a raia."},
		"grade\ncolunas: 999\n": {Line: 2, Column: 10, Message: "Colunas demais (máximo de 60). Um nome só de números vai entre aspas."},
		"grade\ncolunas:\n":     {Line: 2, Column: 9, Message: "Falta o nome da coluna."},
	} {
		_, err := e.Apply(ctx, source, nil)
		var invalid *InvalidError
		if !errors.As(err, &invalid) || len(invalid.Problems) != 1 || invalid.Problems[0] != want {
			t.Errorf("%q: %v, want %+v", source, err, want)
		}
	}
	var invalid *InvalidError
	if _, err := e.Apply(ctx, "grade\ncolunas: 2\n"+strings.Repeat("c\n", 9_900), nil); !errors.As(err, &invalid) {
		t.Errorf("9,900 cards without a column: %v", err)
	}
}

// The mode is told to the server, with its own budget, and the edit by operations does not take it.
func TestGridIsAKindThatTheEditRefuses(t *testing.T) {
	e, ctx := engine(t), context.Background()
	checked, err := e.Check(ctx, gridExample)
	if err != nil {
		t.Fatal(err)
	}
	if checked.Kind != KindGrid || len(checked.OverBudget) != 0 || len(checked.Frames) != 1 {
		t.Errorf("check = %+v", checked)
	}
	out, err := e.OutlineOf(ctx, gridExample)
	if err != nil {
		t.Fatal(err)
	}
	if out.Kind != KindGrid || len(out.Nodes) != 4 {
		t.Errorf("outline = %+v", out)
	}
	const rename = `{"ops":[{"op":"update_node","id":"p1","label":"x"}]}`
	for name, edit := range map[string]func(context.Context, string, string) (string, Preview, error){"Edit": e.Edit, "EditFree": e.EditFree} {
		var refused *EditError
		if _, _, err := edit(ctx, gridExample, rename); !errors.As(err, &refused) || len(refused.Problems) != 1 || !strings.Contains(refused.Problems[0], "ainda não vale para a grade") {
			t.Errorf("%s: %v, want a refusal that names the grade", name, err)
		}
	}
}
