package dsl

import (
	"context"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"strconv"
	"strings"
	"testing"

	"github.com/renatobardi/oute-draw/internal/render"
)

// A diagram written in the language, with a node of each form, is drawn by the server as the
// language says (#383): the decision is a diamond, the terminal an ellipse and the rest a rectangle,
// each on the box the layout reserved, and the text stays inside.
func TestSVGDrawsTheFormOfTheNode(t *testing.T) {
	e := engine(t)
	res, err := e.Apply(context.Background(), `inicio "Início" [forma: terminal]
ok "Aprovado?" [forma: decisao]
seguir "Seguir"
inicio > ok
ok > seguir : sim
`, nil)
	if err != nil {
		t.Fatal(err)
	}
	box := func(id string) (x, y, w, h float64) {
		t.Helper()
		for _, raw := range res.Elements {
			var el struct {
				ID                  string
				Type                string
				X, Y, Width, Height float64
			}
			if err := json.Unmarshal(raw, &el); err != nil {
				t.Fatal(err)
			}
			if el.ID == id {
				return el.X, el.Y, el.Width, el.Height
			}
		}
		t.Fatalf("no element %s", id)
		return
	}
	n := func(v float64) string { return strconv.FormatFloat(v, 'f', -1, 64) }

	out := string(render.SVG(render.Elements(res.Elements), nil, ""))
	for dec := xml.NewDecoder(strings.NewReader(out)); ; {
		if _, err := dec.Token(); err == io.EOF {
			break
		} else if err != nil {
			t.Fatalf("not well-formed XML: %v\n%s", err, out)
		}
	}

	x, y, w, h := box("dsl-n-ok")
	cx, cy := x+w/2, y+h/2
	diamond := fmt.Sprintf(`<path d="M%s %sL%s %sL%s %sL%s %sZ"`, n(cx), n(y), n(x+w), n(cy), n(cx), n(y+h), n(x), n(cy))
	if got := strings.Count(out, diamond); got != 1 {
		t.Errorf("the decision is drawn %d times as a diamond on its box, want 1:\n%s", got, out)
	}
	x, y, w, h = box("dsl-n-inicio")
	ellipse := fmt.Sprintf(`<ellipse cx="%s" cy="%s" rx="%s" ry="%s"`, n(x+w/2), n(y+h/2), n(w/2), n(h/2))
	if got := strings.Count(out, ellipse); got != 1 {
		t.Errorf("the terminal is drawn %d times as an ellipse on its box, want 1:\n%s", got, out)
	}
	x, y, w, h = box("dsl-n-seguir")
	if rect := fmt.Sprintf(`<rect x="%s" y="%s" width="%s" height="%s"`, n(x), n(y), n(w), n(h)); !strings.Contains(out, rect) {
		t.Errorf("the plain node is no longer a rectangle on its box:\n%s", out)
	}
	// The three names are in the picture, and the diamond has the biggest box of the nodes in a row.
	for _, name := range []string{">Aprovado?</tspan>", ">Início</tspan>", ">Seguir</tspan>"} {
		if !strings.Contains(out, name) {
			t.Errorf("%s missing from the picture", name)
		}
	}
	if _, _, _, dh := box("dsl-n-ok"); dh <= 44 {
		t.Errorf("the diamond is %v high: no more room than a box", dh)
	}
}

// The form goes through the server's side of the language the same way: code to drawing and back,
// the refusal of a form with an icon with its line and column, Mermaid, and the AI's edit.
func TestFormOnTheServer(t *testing.T) {
	e, ctx := engine(t), context.Background()
	const source = "inicio [forma: terminal]\nok \"Aprovado?\" [forma: decisao]\nseguir\n\ninicio > ok\nok > seguir : sim\n"

	res, err := e.Apply(ctx, source, nil)
	if err != nil {
		t.Fatal(err)
	}
	got := byID(t, res.Elements)
	for id, kind := range map[string]string{"dsl-n-inicio": "ellipse", "dsl-n-ok": "diamond", "dsl-n-seguir": "rectangle"} {
		if got[id].Type != kind {
			t.Errorf("%s is a %s, want a %s", id, got[id].Type, kind)
		}
	}
	if back, err := e.Code(ctx, res.Elements); err != nil || back != source {
		t.Fatalf("code read back = %q, %v", back, err)
	}

	// A form and an icon in one node: refused, with where and what to do.
	_, err = e.Apply(ctx, "a\nb [icone: globo, forma: decisao]\n", nil)
	var invalid *InvalidError
	if !errors.As(err, &invalid) || len(invalid.Problems) != 1 || invalid.Problems[0].Line != 2 ||
		!strings.Contains(invalid.Problems[0].Message, "forma ou ícone, não os dois") {
		t.Fatalf("form and icon: %v", err)
	}

	// Mermaid: {} is a decision and (()) a terminal.
	res, err = e.Apply(ctx, "flowchart TD\n  A((Início)) --> B{Aprovado?}\n  B --> C[Seguir]\n", nil)
	if err != nil {
		t.Fatal(err)
	}
	got = byID(t, res.Elements)
	if got["dsl-n-A"].Type != "ellipse" || got["dsl-n-B"].Type != "diamond" || got["dsl-n-C"].Type != "rectangle" {
		t.Errorf("Mermaid forms: %s %s %s", got["dsl-n-A"].Type, got["dsl-n-B"].Type, got["dsl-n-C"].Type)
	}

	// The AI's operations carry the form, and one that would leave an icon with a form is refused whole.
	code, preview, err := e.Edit(ctx, "a\nb\na > b\n", `{"ops":[{"op":"add_node","id":"ok","label":"Pode?","shape":"decisao"},{"op":"update_node","id":"b","shape":"terminal"},{"op":"add_edge","from":"a","to":"ok"}]}`)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(code, `ok "Pode?" [forma: decisao]`) || !strings.Contains(code, "b [forma: terminal]") {
		t.Errorf("edited code:\n%s", code)
	}
	if len(preview.Added) != 2 || len(preview.Changed) != 1 || preview.Changed[0].What[0] != "forma: terminal (elipse)" {
		t.Errorf("preview: %+v", preview)
	}
	_, _, err = e.Edit(ctx, "a [icone: globo]\n", `{"ops":[{"op":"update_node","id":"a","shape":"decisao"}]}`)
	var refused *EditError
	if !errors.As(err, &refused) || !strings.Contains(refused.Error(), "forma ou ícone") {
		t.Fatalf("shape on a node with an icon: %v", err)
	}
	_, _, err = e.Edit(ctx, "a\n", `{"ops":[{"op":"add_node","id":"x","shape":"hexagono"}]}`)
	if !errors.As(err, &refused) {
		t.Fatalf("unknown shape: %v", err)
	}
}
