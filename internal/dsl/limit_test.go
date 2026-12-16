//go:build !race

// The race detector slows the interpreter several times over, so the time limit
// means nothing under it: these run with `make test`, without -race, and in CI
// through TestTimeLimitsWithoutRace (limit_race_test.go), except the scattered one.

package dsl

import (
	"context"
	"fmt"
	"strings"
	"testing"
	"time"
)

// hub is the generator of the same name in web/test/diagrams.ts: one node in the
// middle of n others, with a way there and a way back to each.
func hub(n int) string {
	var b strings.Builder
	b.WriteString("p\n")
	for i := range n {
		fmt.Fprintf(&b, "n%d\np > n%d\nn%d > p : x\n", i, i, i)
	}
	return b.String()
}

// Many ways back to one node: the layout has to route each one around the others
// and still answer within DefaultTimeout, in every direction.
func TestBackEdgesWithinTheTimeLimit(t *testing.T) {
	cases := map[string]string{
		"30 self-loops": "a\n" + strings.Repeat("a > a : x\n", 30),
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

// The hubs take most of DefaultTimeout or more on a shared CI runner (about 20s with
// 100 ways back, 47s with 150), so they have limits of their own, with room for the
// runner: enough to catch the layout getting a few times slower, not a promise that
// they fit in DefaultTimeout.
func TestHubWithinTheTimeLimit(t *testing.T) {
	script := engine(t).script
	for _, c := range []struct {
		back       int
		limit      int // times DefaultTimeout
		directions []string
	}{
		{100, 3, []string{"direita", "esquerda", "baixo", "cima"}},
		// One direction per axis: each takes long.
		{150, 6, []string{"direita", "baixo"}},
	} {
		e := New(script, DefaultSlots, DefaultTimeout*time.Duration(c.limit))
		for _, direction := range c.directions {
			t.Run(fmt.Sprintf("%d back %s", c.back, direction), func(t *testing.T) {
				if _, err := e.Apply(context.Background(), "estilo {\n direcao: "+direction+"\n}\n"+hub(c.back), nil); err != nil {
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
