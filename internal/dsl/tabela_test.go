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

// Five entities (#440), with every cardinality, a dashed relation and one of an entity with itself.
const tableExample = `tabela
titulo: Modelo de dados

usuario "Usuário" { id: uuid chave; nome: texto; email: texto }
desenho "Desenho" [papel: servico] { id: uuid chave; titulo: "texto (120)"; dono: uuid ref }
versao "Versão" { id: uuid chave; desenho: uuid ref; criada: data }
comentario "Comentário" { id: uuid chave; desenho: uuid ref; autor: uuid ref }
perfil "Perfil" { usuario: uuid chave ref }

usuario 1 > * desenho : cria
desenho 1 > 1..* versao : guarda
desenho 1 > 0..* comentario : recebe
usuario 1 > 0..* comentario : escreve
usuario 1 > 0..1 perfil : tem
comentario 0..1 --> * comentario : responde
`

const plainTable = `tabela
titulo: RACI do lançamento
colunas: "Atividade", "Produto", "Engenharia"
linha: "Especificar a tela", A, R
linha: "Construir", "", A
`

// The server draws both kinds of table, the code comes back as written, and the SVG and the PNG carry every text
// and the ends of the relations.
func TestTableDrawsOnTheServer(t *testing.T) {
	e, ctx := engine(t), context.Background()
	for _, c := range []struct {
		name, source string
		texts        []string
		arrows       int
	}{
		{"entities", tableExample, []string{"Usuário", "id: uuid", "titulo: texto (120)", "PK", "FK", "PK FK", "guarda", "responde", "Modelo de dados"}, 6},
		{"entities down", strings.Replace(tableExample, "titulo:", "estilo direcao: baixo\ntitulo:", 1), []string{"Comentário", "autor: uuid"}, 6},
		{"plain", plainTable, []string{"Atividade", "Engenharia", "Especificar a tela", "Construir", "A", "R", "RACI do lançamento"}, 0},
	} {
		t.Run(c.name, func(t *testing.T) {
			res, err := e.Apply(ctx, c.source, nil)
			if err != nil {
				t.Fatal(err)
			}
			if len(res.Warnings) != 0 {
				t.Fatalf("warnings: %+v", res.Warnings)
			}
			arrows := 0
			for _, el := range drawnOf(t, res.Elements) {
				if el.Type == "arrow" {
					arrows++
				}
			}
			if arrows != c.arrows {
				t.Errorf("%d arrows, want %d", arrows, c.arrows)
			}
			code, err := e.Code(ctx, res.Elements)
			if err != nil {
				t.Fatal(err)
			}
			if code != c.source {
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
			for _, text := range c.texts {
				if !strings.Contains(svg, ">"+text+"</tspan>") {
					t.Errorf("%s missing from the SVG", text)
				}
			}
			// The two circles of the 0..1 ends, drawn as an open ring.
			if got := strings.Count(svg, "<circle "); c.arrows > 0 && got != 2 {
				t.Errorf("%d circles in the SVG, want 2", got)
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
			if area := img.Bounds().Dx() * img.Bounds().Dy(); painted < area/5 {
				t.Errorf("%d of %d points painted: the tables should cover more of the picture", painted, area)
			}
		})
	}
}

// A mistake in a table says the line and the column; a relation to what does not exist is one of them.
func TestTableErrorsSayWhere(t *testing.T) {
	e, ctx := engine(t), context.Background()
	for source, want := range map[string]Problem{
		"tabela\na { id: x }\na 1 > * nada\n":       {Line: 3, Column: 9, Message: `Nó "nada" não foi declarado.`},
		"tabela\na { id: x }\na 1 > * a.nada\n":     {Line: 3, Column: 10, Message: "A relação liga entidades, não campos: escreva só o id da entidade."},
		"tabela\ncolunas: \"A\", \"B\"\nlinha: x\n": {Line: 3, Column: 1, Message: "A linha tem 1 célula e a tabela, 2 colunas."},
		"tabela\ncolunas: \"A\"\na > b\n":           {Line: 3, Column: 1, Message: "Na tabela simples não há setas: as células são texto. Para ligar, use entidades."},
	} {
		_, err := e.Apply(ctx, source, nil)
		var invalid *InvalidError
		if !errors.As(err, &invalid) || len(invalid.Problems) != 1 || invalid.Problems[0] != want {
			t.Errorf("%q: %v, want %+v", source, err, want)
		}
	}
	// Thousands of columns are one problem, not thousands.
	_, err := e.Apply(ctx, "tabela\na {"+strings.Repeat("b;", 9_900)+"}\n", nil)
	var invalid *InvalidError
	if !errors.As(err, &invalid) || len(invalid.Problems) != 1 || !strings.Contains(invalid.Problems[0].Message, "máximo de 1000") {
		t.Errorf("9,900 fields: %v", err)
	}
}

// The mode is told to the server, with its own budget, and the edit by operations does not take it.
func TestTableIsAKindThatTheEditRefuses(t *testing.T) {
	e, ctx := engine(t), context.Background()
	for source, nodes := range map[string]int{tableExample: 5, plainTable: 0} {
		checked, err := e.Check(ctx, source)
		if err != nil {
			t.Fatal(err)
		}
		if checked.Kind != KindTable || len(checked.OverBudget) != 0 || len(checked.Frames) != 1 {
			t.Errorf("check = %+v", checked)
		}
		out, err := e.OutlineOf(ctx, source)
		if err != nil {
			t.Fatal(err)
		}
		if out.Kind != KindTable || len(out.Nodes) != nodes {
			t.Errorf("outline = %+v", out)
		}
		const rename = `{"ops":[{"op":"update_node","id":"usuario","label":"x"}]}`
		for name, edit := range map[string]func(context.Context, string, string) (string, Preview, error){"Edit": e.Edit, "EditFree": e.EditFree} {
			var refused *EditError
			if _, _, err := edit(ctx, source, rename); !errors.As(err, &refused) || len(refused.Problems) != 1 || !strings.Contains(refused.Problems[0], "ainda não vale para a tabela") {
				t.Errorf("%s: %v, want a refusal that names the tabela", name, err)
			}
		}
	}
}

// A Mermaid erDiagram comes in as a table, with what does not enter told in the warnings.
func TestMermaidERBecomesATable(t *testing.T) {
	e, ctx := engine(t), context.Background()
	res, err := e.Apply(ctx, "erDiagram\n  CLIENTE ||--o{ PEDIDO : faz\n  CLIENTE {\n    string id PK\n    string doc UK\n  }\n", nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Warnings) != 1 || res.Warnings[0].Line != 5 {
		t.Errorf("warnings = %+v", res.Warnings)
	}
	const want = "tabela\n\nCLIENTE {\n  id: string chave\n  doc: string\n}\n\nPEDIDO\n\nCLIENTE 1 > 0..* PEDIDO : faz\n"
	if code, err := e.Code(ctx, res.Elements); err != nil || code != want {
		t.Errorf("code = %q (%v), want %q", code, err, want)
	}
	// Thousands of blocks on one line are read one after the other, not one inside the other.
	res, err = e.Apply(ctx, "erDiagram\n"+strings.Repeat("a{}", 6_600), nil)
	if err != nil {
		t.Fatal(err)
	}
	if code, err := e.Code(ctx, res.Elements); err != nil || code != "tabela\n\na\n" {
		t.Errorf("code = %q (%v)", code, err)
	}
}
