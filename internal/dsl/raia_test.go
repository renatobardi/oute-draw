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

// A process of three areas and eight steps (#439), with a decision, an icon, a way back and steps in one lane.
const swimlaneExample = `raia
estilo direcao: direita
titulo: Do pedido à entrega

grupo "Cliente" {
  pedir "Faz o pedido" [forma: terminal]
  receber "Recebe o produto" [forma: terminal]
}
grupo "Vendas" papel: servico {
  conferir "Confere o pedido"
  estoque "Tem estoque?" [forma: decisao]
  separar "Separa e envia" [icone: pacote]
}
grupo "Financeiro" papel: dados {
  cobrar "Emite a cobrança" [icone: custo]
  pago "Pagamento ok?" [forma: decisao]
  baixa "Dá baixa" [legenda: "no sistema"]
}

pedir > conferir > estoque
estoque > cobrar : sim
estoque --> pedir : não, avisa o cliente
cobrar > pago
pago > separar : sim
pago > baixa
separar > receber
`

// The server draws the lanes in the order of the code and the steps in the order of the connections, the
// code comes back as written, and the SVG and the PNG it exports carry every name.
func TestSwimlaneDrawsOnTheServer(t *testing.T) {
	e, ctx := engine(t), context.Background()
	for _, direction := range []string{"direita", "esquerda", "baixo", "cima"} {
		t.Run(direction, func(t *testing.T) {
			source := strings.Replace(swimlaneExample, "direcao: direita", "direcao: "+direction, 1)
			res, err := e.Apply(ctx, source, nil)
			if err != nil {
				t.Fatal(err)
			}
			if len(res.Warnings) != 0 {
				t.Fatalf("warnings: %+v", res.Warnings)
			}
			across := direction == "direita" || direction == "esquerda"
			sign := 1.0
			if direction == "esquerda" || direction == "cima" {
				sign = -1
			}
			at := map[string]drawn{}
			arrows := 0
			for _, el := range drawnOf(t, res.Elements) {
				at[el.ID] = el
				if el.Type == "arrow" {
					arrows++
				}
			}
			if arrows != 8 {
				t.Errorf("%d arrows, want 8", arrows)
			}
			along := func(id string) float64 {
				el := at["dsl-n-"+id]
				if across {
					return sign * (el.X + el.Width/2)
				}
				return sign * (el.Y + el.Height/2)
			}
			for _, pair := range [][2]string{{"pedir", "conferir"}, {"conferir", "estoque"}, {"estoque", "cobrar"}, {"cobrar", "pago"}, {"pago", "separar"}, {"separar", "receber"}} {
				if along(pair[0]) >= along(pair[1]) {
					t.Errorf("%s is not before %s", pair[0], pair[1])
				}
			}
			for _, pair := range [][2]string{{"dsl-g-g1", "dsl-g-g2"}, {"dsl-g-g2", "dsl-g-g3"}} {
				a, b := at[pair[0]], at[pair[1]]
				if across && a.Y+a.Height > b.Y || !across && a.X+a.Width > b.X {
					t.Errorf("lane %s is not before %s", pair[0], pair[1])
				}
			}

			code, err := e.Code(ctx, res.Elements)
			if err != nil {
				t.Fatal(err)
			}
			if code != source {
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
			for _, name := range []string{"CLIENTE", "VENDAS", "FINANCEIRO", "Faz o pedido", "Tem estoque?", "Separa e envia", "no sistema", "não, avisa o cliente", "Do pedido à entrega"} {
				if !strings.Contains(svg, ">"+name+"</tspan>") {
					t.Errorf("%s missing from the SVG", name)
				}
			}
			if got := strings.Count(svg, `Z" fill="#1c19178c" stroke="none"`); got != 8 {
				t.Errorf("%d arrowheads in the SVG, want 8", got)
			}
			// The PNG is painted from the same shapes: it holds the lanes, and is not a blank page.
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
			if area := img.Bounds().Dx() * img.Bounds().Dy(); painted < area/2 {
				t.Errorf("%d of %d points painted: the lanes should cover most of the picture", painted, area)
			}
		})
	}
}

// A mistake in a swimlane says the line and the column, like any other of the language.
func TestSwimlaneErrorsSayWhere(t *testing.T) {
	e, ctx := engine(t), context.Background()
	for source, want := range map[string]Problem{
		"raia\ngrupo \"A\" {\n  a\n  grupo \"B\" {\n    b\n  }\n}\n": {Line: 4, Column: 3, Message: "Na raia, a faixa não tem faixa dentro: tire o grupo de dentro."},
		"raia\ngrupo \"A\" {\n  a\n}\nb\na > b\n":                    {Line: 5, Column: 1, Message: `Na raia, todo passo fica numa faixa: ponha "b" dentro de um grupo.`},
	} {
		_, err := e.Apply(ctx, source, nil)
		var invalid *InvalidError
		if !errors.As(err, &invalid) || len(invalid.Problems) != 1 || invalid.Problems[0] != want {
			t.Errorf("%q: %v, want %+v", source, err, want)
		}
	}
}

// The mode is told to the server, with its own budget, and the edit by operations does not take it, with
// the budget of the AI or without.
func TestSwimlaneIsAKindThatTheEditRefuses(t *testing.T) {
	e, ctx := engine(t), context.Background()
	checked, err := e.Check(ctx, swimlaneExample)
	if err != nil {
		t.Fatal(err)
	}
	if checked.Kind != KindSwimlane || len(checked.OverBudget) != 0 || len(checked.Frames) != 1 || checked.Frames[0].Nodes != 8 {
		t.Errorf("check = %+v", checked)
	}
	out, err := e.OutlineOf(ctx, swimlaneExample)
	if err != nil {
		t.Fatal(err)
	}
	if out.Kind != KindSwimlane || len(out.Groups) != 3 || len(out.Nodes) != 8 {
		t.Errorf("outline = %+v", out)
	}
	const rename = `{"ops":[{"op":"update_node","id":"pedir","label":"x"}]}`
	for name, edit := range map[string]func(context.Context, string, string) (string, Preview, error){"Edit": e.Edit, "EditFree": e.EditFree} {
		var refused *EditError
		if _, _, err := edit(ctx, swimlaneExample, rename); !errors.As(err, &refused) || len(refused.Problems) != 1 || !strings.Contains(refused.Problems[0], "ainda não vale para a raia") {
			t.Errorf("%s: %v, want a refusal that names the raia", name, err)
		}
	}
}
