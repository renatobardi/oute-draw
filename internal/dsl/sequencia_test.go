package dsl

import (
	"context"
	"encoding/json"
	"encoding/xml"
	"errors"
	"io"
	"strings"
	"testing"

	"github.com/renatobardi/oute-draw/internal/render"
)

// The example of the sequence mode (#382): participants, lifelines, a dashed reply and a message to itself.
const sequenceExample = `sequencia
pessoa "Pessoa" [icone: usuario]
api "API" [icone: servidor]
pessoa > api : POST /pedido
api > api : valida
api --> pessoa : 201
`

type drawn struct {
	ID          string  `json:"id"`
	Type        string  `json:"type"`
	X           float64 `json:"x"`
	Y           float64 `json:"y"`
	Width       float64 `json:"width"`
	Height      float64 `json:"height"`
	StrokeStyle string  `json:"strokeStyle"`
	Text        string  `json:"text"`
	IsDeleted   bool    `json:"isDeleted"`
}

func drawnOf(t *testing.T, list []json.RawMessage) []drawn {
	t.Helper()
	out := make([]drawn, 0, len(list))
	for _, raw := range list {
		var el drawn
		if err := json.Unmarshal(raw, &el); err != nil {
			t.Fatal(err)
		}
		out = append(out, el)
	}
	return out
}

// The server draws the sequence: lifelines dashed, the reply dashed, every name in the picture, and the
// SVG the server exports is well formed.
func TestSequenceDrawsOnTheServer(t *testing.T) {
	e, ctx := engine(t), context.Background()
	res, err := e.Apply(ctx, sequenceExample, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Warnings) != 0 {
		t.Fatalf("warnings: %+v", res.Warnings)
	}
	var lifelines, replies, solid int
	for _, el := range drawnOf(t, res.Elements) {
		switch {
		case strings.HasPrefix(el.ID, "dsl-l-"):
			lifelines++
			if el.Type != "line" || el.StrokeStyle != "dashed" || el.Width != 0 || el.Height < 100 {
				t.Errorf("lifeline %+v", el)
			}
		case el.Type == "arrow" && el.StrokeStyle == "dashed":
			replies++
		case el.Type == "arrow":
			solid++
		}
	}
	if lifelines != 2 || replies != 1 || solid != 2 {
		t.Errorf("%d lifelines, %d dashed and %d solid messages, want 2, 1 and 2", lifelines, replies, solid)
	}

	svg := string(render.SVG(render.Elements(res.Elements), nil, ""))
	for dec := xml.NewDecoder(strings.NewReader(svg)); ; {
		if _, err := dec.Token(); err == io.EOF {
			break
		} else if err != nil {
			t.Fatalf("not well-formed XML: %v\n%s", err, svg)
		}
	}
	for _, name := range []string{">Pessoa</tspan>", ">API</tspan>", ">POST /pedido</tspan>", ">valida</tspan>", ">201</tspan>"} {
		if !strings.Contains(svg, name) {
			t.Errorf("%s missing from the SVG", name)
		}
	}
	// Two lifelines and one reply are dashed; the picture says so for each.
	if got := strings.Count(svg, "stroke-dasharray"); got != 3 {
		t.Errorf("%d dashed lines in the SVG, want 3 (two lifelines, one reply):\n%s", got, svg)
	}
	// One arrowhead (a closed triangle) per message, at the end of its line.
	if got := strings.Count(svg, `Z" fill="#1c19178c" stroke="none"`); got != 3 {
		t.Errorf("%d arrowheads in the SVG, want one per message (3):\n%s", got, svg)
	}
}

// The code comes back from the drawing as it was written, and a participant renamed in the drawing
// changes the code with the order of the messages kept.
func TestSequenceCodeRoundTrip(t *testing.T) {
	e, ctx := engine(t), context.Background()
	res, err := e.Apply(ctx, sequenceExample, nil)
	if err != nil {
		t.Fatal(err)
	}
	code, err := e.Code(ctx, res.Elements)
	if err != nil {
		t.Fatal(err)
	}
	if code != sequenceExample {
		t.Fatalf("code back = %q, want what was written", code)
	}
	// Rename the participant and the first message in the drawing.
	renamed := make([]json.RawMessage, len(res.Elements))
	for i, raw := range res.Elements {
		var generic map[string]any
		if err := json.Unmarshal(raw, &generic); err != nil {
			t.Fatal(err)
		}
		switch generic["id"] {
		case "dsl-n-api-label":
			generic["text"], generic["originalText"] = "Servidor", "Servidor"
		case "dsl-e-0-label":
			generic["text"], generic["originalText"] = "POST /pedidos", "POST /pedidos"
		}
		if renamed[i], err = json.Marshal(generic); err != nil {
			t.Fatal(err)
		}
	}
	code, err = e.Code(ctx, renamed)
	if err != nil {
		t.Fatal(err)
	}
	const want = "sequencia\n\npessoa \"Pessoa\" [icone: usuario]\napi \"Servidor\" [icone: servidor]\n\npessoa > api : POST /pedidos\napi > api : valida\napi --> pessoa : 201\n"
	if code != want {
		t.Fatalf("code after the renames = %q, want %q", code, want)
	}
}

// Applying the code again over its own drawing replaces the diagram: what was there goes, nothing is left over.
func TestSequenceReapplyReplacesTheDiagram(t *testing.T) {
	e, ctx := engine(t), context.Background()
	first, err := e.Apply(ctx, sequenceExample, nil)
	if err != nil {
		t.Fatal(err)
	}
	second, err := e.Apply(ctx, "sequencia\nx\n", first.Elements)
	if err != nil {
		t.Fatal(err)
	}
	gone, live := 0, 0
	for _, el := range drawnOf(t, second.Elements) {
		if el.IsDeleted {
			gone++
		} else {
			live++
		}
	}
	// The three messages with their labels, the lifelines and one participant's parts go; one participant comes in.
	if live == 0 || gone < len(first.Elements)-3 {
		t.Errorf("%d elements out and %d in, of %d before", gone, live, len(first.Elements))
	}
}

// Mermaid and PlantUML come in as the sequence mode, and what is not read is told.
func TestSequenceImports(t *testing.T) {
	e, ctx := engine(t), context.Background()
	mermaid := "sequenceDiagram\n  participant U as Usuário\n  U->>API: POST /pedido\n  API->>API: valida\n  Note over API: x\n  API-->>U: 201\n"
	res, err := e.Apply(ctx, mermaid, nil)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(res.Code, "sequencia\n") || strings.Count(res.Code, " > ")+strings.Count(res.Code, " --> ") != 3 {
		t.Errorf("Mermaid came in as %q", res.Code)
	}
	if len(res.Warnings) != 1 || !strings.Contains(res.Warnings[0].Message, "note") {
		t.Errorf("warnings %+v, want the note", res.Warnings)
	}
	puml := "@startuml\nactor Pessoa\nparticipant API\nPessoa -> API : POST /pedido\nAPI -> API : valida\nAPI --> Pessoa : 201\n@enduml\n"
	res, err = e.Apply(ctx, puml, nil)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(res.Code, "sequencia\n") || !strings.Contains(res.Code, "Pessoa > API : POST /pedido") || !strings.Contains(res.Code, "API --> Pessoa : 201") {
		t.Errorf("PlantUML came in as %q", res.Code)
	}
	// What is not a sequence is refused with the line, as before.
	_, err = e.Apply(ctx, "sequenceDiagram\n  A ?? B\n", nil)
	var invalid *InvalidError
	if !errors.As(err, &invalid) || invalid.Problems[0].Line != 2 {
		t.Errorf("err = %v, want an invalid diagram on line 2", err)
	}
}

// The AI's edit and the agent's: a message goes in a position, and two equal messages are told apart by it.
func TestSequenceEditByPosition(t *testing.T) {
	e, ctx := engine(t), context.Background()
	const source = "sequencia\na\nb\na > b : um\nb --> a : dois\na > b : um\n"

	out, err := e.OutlineOf(ctx, source)
	if err != nil {
		t.Fatal(err)
	}
	if out.Kind != KindSequence || len(out.Edges) != 3 {
		t.Fatalf("outline kind %q with %d edges", out.Kind, len(out.Edges))
	}
	checked, err := e.Check(ctx, source)
	if err != nil {
		t.Fatal(err)
	}
	if checked.Kind != KindSequence || len(checked.OverBudget) != 0 {
		t.Errorf("check: kind %q, over budget %v", checked.Kind, checked.OverBudget)
	}

	code, _, err := e.Edit(ctx, source, `{"ops":[{"op":"add_edge","from":"b","to":"b","label":"grava","index":2}]}`)
	if err != nil {
		t.Fatal(err)
	}
	const inserted = "sequencia\n\na\nb\n\na > b : um\nb > b : grava\nb --> a : dois\na > b : um\n"
	if code != inserted {
		t.Errorf("inserted at 2: %q, want %q", code, inserted)
	}

	// Two equal messages: without the position the operation is refused, with it the third is the one that changes.
	var refused *EditError
	if _, _, err = e.Edit(ctx, source, `{"ops":[{"op":"update_edge","from":"a","to":"b","label":"x"}]}`); !errors.As(err, &refused) || !strings.Contains(refused.Problems[0], "index") {
		t.Errorf("err = %v, want a refusal that asks for index", err)
	}
	code, _, err = e.Edit(ctx, source, `{"ops":[{"op":"update_edge","from":"a","to":"b","label":"terceira","index":3}]}`)
	if err != nil {
		t.Fatal(err)
	}
	if want := "sequencia\n\na\nb\n\na > b : um\nb --> a : dois\na > b : terceira\n"; code != want {
		t.Errorf("updated the third: %q, want %q", code, want)
	}

	// The AI's budget for a sequence is 7 participants and 20 messages; the agent outside has the language's limits.
	many := `{"ops":[` + strings.TrimSuffix(strings.Repeat(`{"op":"add_edge","from":"a","to":"b","label":"x"},`, 20), ",") + `]}`
	if _, _, err = e.Edit(ctx, source, many); !errors.As(err, &refused) || !strings.Contains(refused.Problems[0], "A sequência tem 23 mensagens (máximo 20)") {
		t.Errorf("err = %v, want the sequence budget", err)
	}
	if _, _, err = e.EditFree(ctx, source, many); err != nil {
		t.Errorf("the agent outside is bound only by the language: %v", err)
	}
}

// A diagram that is not a sequence says nothing new: no kind, and the outline and the check as before.
func TestOtherDiagramsAreNotSequences(t *testing.T) {
	e, ctx := engine(t), context.Background()
	out, err := e.OutlineOf(ctx, "a\nb\na > b\n")
	if err != nil {
		t.Fatal(err)
	}
	if out.Kind != "" {
		t.Errorf("kind %q for a plain diagram", out.Kind)
	}
	checked, err := e.Check(ctx, "a\nb\na > b\n")
	if err != nil {
		t.Fatal(err)
	}
	if checked.Kind != "" || len(checked.Frames) != 1 || checked.Frames[0].Name != "(fora de grupo)" {
		t.Errorf("check %+v", checked)
	}
}
