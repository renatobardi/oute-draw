//go:build !race

// The race detector slows the interpreter several times over, so the time limit
// means nothing under it: these run with `make test`, without -race.

package dsl

import (
	"context"
	"fmt"
	"strings"
	"testing"
)

// Many ways back to one node: the layout has to route each one around the others
// and still answer within DefaultTimeout, in every direction.
func TestBackEdgesWithinTheTimeLimit(t *testing.T) {
	var hub strings.Builder
	hub.WriteString("p\n")
	for i := range 100 {
		fmt.Fprintf(&hub, "n%d\np > n%d\nn%d > p : x\n", i, i, i)
	}
	cases := map[string]string{
		"30 self-loops":     "a\n" + strings.Repeat("a > a : x\n", 30),
		"hub with 100 back": hub.String(),
	}
	e := engine(t)
	for name, source := range cases {
		for _, direction := range []string{"direita", "esquerda", "baixo", "cima"} {
			t.Run(name+" "+direction, func(t *testing.T) {
				if _, err := e.Apply(context.Background(), "estilo {\n direcao: "+direction+"\n}\n"+source, nil); err != nil {
					t.Fatal(err)
				}
			})
		}
	}
}

// scattered is the generator of the same name in web/test/diagrams.ts, where the
// layout tests check that this same diagram has no crossings.
func scattered(nodes, edges int) string {
	state := int64(7)
	next := func() int64 {
		state = state * 48271 % 2147483647
		return state % int64(nodes)
	}
	lines := make([]string, 0, nodes+edges)
	for i := range nodes {
		lines = append(lines, fmt.Sprintf("n%d", i))
	}
	for range edges {
		from := next()
		lines = append(lines, fmt.Sprintf("n%d > n%d", from, next()))
	}
	return strings.Join(lines, "\n")
}

// Connections between any two of many nodes cross dozens of layers, which is where
// the layout engine is slowest (issue #114).
func TestScatteredWithinTheTimeLimit(t *testing.T) {
	e := engine(t)
	source := scattered(300, 600)
	for _, direction := range []string{"direita", "esquerda", "baixo", "cima"} {
		t.Run(direction, func(t *testing.T) {
			res, err := e.Apply(context.Background(), "estilo {\n direcao: "+direction+"\n}\n"+source, nil)
			if err != nil {
				t.Fatal(err)
			}
			// Every node is a box and a name; every connection, at least a line.
			if len(res.Elements) < 2*300+600 {
				t.Fatalf("%d elements: the diagram came back incomplete", len(res.Elements))
			}
		})
	}
}
