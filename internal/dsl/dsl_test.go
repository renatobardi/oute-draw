package dsl

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/renatobardi/oute-draw/internal/scene"
	"github.com/renatobardi/oute-draw/web"
)

func engine(t *testing.T) *Engine {
	t.Helper()
	script := web.AgentScript()
	if script == nil {
		t.Fatal("web/dist-agent/dsl.js is missing: run `make web`")
	}
	e := New(script, DefaultSlots, DefaultTimeout)
	t.Cleanup(e.Close)
	return e
}

const code = `// comentário
navegador "Navegador" [icone: globo]
grupo "Serviços" papel: servico {
  serviço "Aplicação" [icone: cubo]
}
navegador > serviço : HTTPS
`

type element struct {
	ID        string  `json:"id"`
	Type      string  `json:"type"`
	X         float64 `json:"x"`
	Version   int64   `json:"version"`
	Nonce     *int64  `json:"versionNonce"`
	Index     string  `json:"index"`
	IsDeleted bool    `json:"isDeleted"`
	Text      string  `json:"text"`
}

func byID(t *testing.T, list []json.RawMessage) map[string]element {
	t.Helper()
	out := map[string]element{}
	for _, raw := range list {
		var el element
		if err := json.Unmarshal(raw, &el); err != nil {
			t.Fatal(err)
		}
		out[el.ID] = el
	}
	return out
}

func TestApplyAndReadBack(t *testing.T) {
	e, ctx := engine(t), context.Background()
	res, err := e.Apply(ctx, code, nil)
	if err != nil {
		t.Fatal(err)
	}
	got := byID(t, res.Elements)
	node := got["dsl-n-serviço"]
	if node.Type != "rectangle" || node.Version != 1 || node.Nonce == nil || node.Index == "" {
		t.Fatalf("node is incomplete: %+v", node)
	}
	if got["dsl-n-serviço-label"].Text != "Aplicação" {
		t.Fatalf("label = %q", got["dsl-n-serviço-label"].Text)
	}
	if len(res.Files) != 2 {
		t.Fatalf("files = %d, want the two icons", len(res.Files))
	}
	svg, err := res.Files[0].Data()
	if err != nil || !strings.HasPrefix(string(svg), "<svg") {
		t.Fatalf("icon = %q, %v", svg, err)
	}
	back, err := e.Code(ctx, res.Elements)
	if err != nil || back != code {
		t.Fatalf("code read back = %q, %v", back, err)
	}
}

func TestApplyKeepsWhatIsNotCode(t *testing.T) {
	e, ctx := engine(t), context.Background()
	first, err := e.Apply(ctx, code, nil)
	if err != nil {
		t.Fatal(err)
	}
	hand := json.RawMessage(`{"id":"hand","type":"ellipse","x":-500,"y":0,"width":10,"height":10,"version":4,"versionNonce":1,"isDeleted":false,"index":"b00"}`)
	stored := append(first.Elements, hand)
	second, err := e.Apply(ctx, "navegador \"Cliente\"\n", stored)
	if err != nil {
		t.Fatal(err)
	}
	changed := byID(t, second.Elements)
	if _, ok := changed["hand"]; ok {
		t.Fatal("a shape drawn by hand was touched")
	}
	if !changed["dsl-n-serviço"].IsDeleted {
		t.Fatal("a node that left the code is still there")
	}
	merged, _ := scene.Merge(stored, second.Elements)
	now := byID(t, merged)
	if el := now["dsl-n-navegador-label"]; el.Text != "Cliente" || el.Version != 2 {
		t.Fatalf("label after merge = %+v", el)
	}
	if now["dsl-n-navegador"].Index <= "b00" {
		t.Fatalf("new node sorts below what was there: %q", now["dsl-n-navegador"].Index)
	}
	if now["hand"].Version != 4 {
		t.Fatalf("hand = %+v", now["hand"])
	}
}

// A first diagram goes beside what was drawn by hand, not on top; a strange order
// index in the stored drawing does not stop it.
func TestApplyBesideExistingShapes(t *testing.T) {
	stored := []json.RawMessage{json.RawMessage(`{"id":"h","type":"rectangle","x":100,"y":50,"width":200,"height":80,"version":1,"index":"!!"}`)}
	res, err := engine(t).Apply(context.Background(), "a\nb\na > b\n", stored)
	if err != nil {
		t.Fatal(err)
	}
	for _, el := range byID(t, res.Elements) {
		if el.X < 300 {
			t.Fatalf("%s overlaps the existing shape: x = %v", el.ID, el.X)
		}
	}
}

func TestApplyMermaidIsConverted(t *testing.T) {
	res, err := engine(t).Apply(context.Background(), "flowchart LR\n  a[Um] --> b[Dois]\n", nil)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(res.Code, "flowchart") || !strings.Contains(res.Code, `a "Um"`) {
		t.Fatalf("code = %q", res.Code)
	}
}

func TestApplyInvalidCode(t *testing.T) {
	e := engine(t)
	for name, src := range map[string]string{
		"unknown node": "a > b\n",
		"too large":    strings.Repeat("x", MaxSource+1),
	} {
		_, err := e.Apply(context.Background(), src, nil)
		var bad *InvalidError
		if !errors.As(err, &bad) || len(bad.Problems) == 0 || bad.Problems[0].Line != 1 {
			t.Errorf("%s: err = %v", name, err)
		}
	}
}

func TestCodeOfDrawingWithoutDiagram(t *testing.T) {
	got, err := engine(t).Code(context.Background(), nil)
	if err != nil || got != "" {
		t.Fatalf("code = %q, %v", got, err)
	}
}

// A third of the language's ceiling (300 nodes, 600 connections): the whole of it takes
// seconds, and minutes under the race detector.
func TestApplyLargeDiagram(t *testing.T) {
	const nodes, edges = 100, 200
	var b strings.Builder
	for i := range nodes {
		fmt.Fprintf(&b, "n%d\n", i)
	}
	for i := range edges {
		from := i % (nodes - 1)
		fmt.Fprintf(&b, "n%d > n%d\n", from, from+1+(i*7)%min(9, nodes-1-from))
	}
	// Generous on purpose: the race detector makes the interpreter many times slower.
	res, err := New(web.AgentScript(), 1, 5*time.Minute).Apply(context.Background(), b.String(), nil)
	if err != nil {
		t.Fatal(err)
	}
	if n := len(res.Elements); n < nodes+edges {
		t.Fatalf("%d elements", n)
	}
}

func TestTimeout(t *testing.T) {
	e := New([]byte(`globalThis.drawCode = () => { for (;;); }`), 1, 50*time.Millisecond)
	if _, err := e.Code(context.Background(), nil); !errors.Is(err, ErrTimeout) {
		t.Fatalf("err = %v, want ErrTimeout", err)
	}
	// The slot is free again.
	if len(e.slots) != 0 {
		t.Fatal("a timed out call kept its slot")
	}
}

func TestBusyAndCancelled(t *testing.T) {
	e := New([]byte(`globalThis.drawCode = () => "ok"`), 1, time.Second)
	e.wait = 20 * time.Millisecond
	e.slots <- struct{}{}
	if _, err := e.Code(context.Background(), nil); !errors.Is(err, ErrBusy) {
		t.Fatalf("err = %v, want ErrBusy", err)
	}
	gone, cancel := context.WithCancel(context.Background())
	cancel()
	e.wait = time.Minute
	if _, err := e.Code(gone, nil); !errors.Is(err, context.Canceled) {
		t.Fatalf("err = %v, want context.Canceled", err)
	}
	<-e.slots
	if got, err := e.Code(context.Background(), nil); err != nil || got != "ok" {
		t.Fatalf("after release: %q, %v", got, err)
	}
}

func TestBrokenScripts(t *testing.T) {
	for name, script := range map[string]string{
		"syntax":   `(`,
		"throws":   `throw new Error("x")`,
		"missing":  ``,
		"no entry": `1`,
		"rejects":  `globalThis.drawCode = async () => { throw new Error("x") }`,
		"hangs":    `globalThis.drawCode = () => new Promise(() => {})`,
		"timer":    `globalThis.drawCode = () => { setTimeout(() => { throw new Error("x") }, 0); return "a" }`,
		"btoa":     `globalThis.drawCode = () => btoa("€")`,
	} {
		_, err := New([]byte(script), 1, time.Second).Code(context.Background(), nil)
		if err == nil {
			t.Errorf("%s: no error", name)
		}
		if name == "missing" && !errors.Is(err, ErrUnavailable) {
			t.Errorf("missing bundle: %v", err)
		}
	}
}

func TestCheckReadsWithoutLayingOutAndCountsFrames(t *testing.T) {
	e := engine(t)
	got, err := e.Check(context.Background(), code)
	if err != nil {
		t.Fatal(err)
	}
	// A group of one node, and the node outside any group; the connection counts in both.
	want := []Frame{{Name: "Serviços", Nodes: 1, Edges: 1}, {Name: "(fora de grupo)", Nodes: 1, Edges: 1}}
	if fmt.Sprint(got.Frames) != fmt.Sprint(want) || len(got.OverBudget) != 0 {
		t.Fatalf("check = %+v, want frames %+v", got, want)
	}

	var invalid *InvalidError
	if _, err := e.Check(context.Background(), "a > b"); !errors.As(err, &invalid) || invalid.Problems[0].Line != 1 {
		t.Fatalf("err = %v, want the problem with its line", err)
	}
	if _, err := e.Check(context.Background(), strings.Repeat("a", MaxSource+1)); !errors.As(err, &invalid) {
		t.Fatalf("a huge source: %v", err)
	}
	if _, err := New(nil, 1, time.Second).Check(context.Background(), code); err == nil {
		t.Fatal("an engine without the bundle answered")
	}
}
