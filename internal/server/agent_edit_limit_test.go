//go:build !race

// The race detector slows the interpreter several times over: a drawing of 300 nodes does not
// even get created in the time the server gives a diagram. As the time limits of internal/dsl,
// CI runs it in its own step of go-servidor without -race (.github/workflows/ci.yml).

package server

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/renatobardi/oute-draw/internal/dsl"
)

// The ceilings of the language, end to end: 300 nodes and 600 connections, the edit and the
// layout of the new code within the 20 s the server gives a diagram, and one more refused.
func TestEditSceneAtTheCeilingsOfTheLanguage(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	edit := func(id string, o ops) (edited, int, string, time.Duration) {
		start := time.Now()
		out, status, text := e.doors(tok)[0].run(id, o, nil)
		return out, status, text, time.Since(start)
	}
	// 300 nodes is the ceiling: the 300th goes in, within the time limit; the 301st does not.
	var b strings.Builder
	for i := range 299 {
		fmt.Fprintf(&b, "n%d \"N%d\"\n", i, i)
	}
	big := e.create(tok, b.String()).ID
	out, status, text, took := edit(big, ops{{"op": "add_node", "id": "ultimo"}})
	if status != 200 || len(out.Ids.Nodes) != 300 {
		t.Fatalf("the 300th node: %d %.300s", status, text)
	}
	t.Logf("300 nodes: %s", took)
	if took > dsl.DefaultTimeout {
		t.Errorf("an edit of 300 nodes took %s, over the %s the server gives a diagram", took, dsl.DefaultTimeout)
	}
	before := e.read(tok, big)
	if _, status, text, _ := edit(big, ops{{"op": "add_node", "id": "a301"}}); status != 422 || !strings.Contains(text, "Nós demais") {
		t.Errorf("the 301st node: %d %.300s", status, text)
	}
	if now := e.read(tok, big); now.Code != before.Code || now.Version != before.Version {
		t.Error("the refused 301st node left a mark")
	}

	// 600 connections is the ceiling.
	b.Reset()
	b.WriteString("a \"A\"\nb \"B\"\n")
	for range 599 {
		b.WriteString("a > b\n")
	}
	wired := e.create(tok, b.String()).ID
	out, status, text, took = edit(wired, ops{{"op": "add_edge", "from": "b", "to": "a"}})
	if status != 200 || len(out.Ids.Edges) != 600 {
		t.Fatalf("the 600th connection: %d %.300s", status, text)
	}
	t.Logf("600 connections: %s", took)
	if took > dsl.DefaultTimeout {
		t.Errorf("an edit of 600 connections took %s, over %s", took, dsl.DefaultTimeout)
	}
	if _, status, text, _ := edit(wired, ops{{"op": "add_edge", "from": "a", "to": "a"}}); status != 422 || !strings.Contains(text, "Conexões demais") {
		t.Errorf("the 601st connection: %d %.300s", status, text)
	}
}
