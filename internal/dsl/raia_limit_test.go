//go:build !race

package dsl

import (
	"fmt"
	"strings"
	"testing"
)

// swimlanes is a swimlane with 300 steps shared among the lanes and one connection per line of edge.
func swimlanes(lanes, edges int, edge func(i int) string) string {
	var b strings.Builder
	b.WriteString("raia\n")
	for g := range lanes {
		fmt.Fprintf(&b, "grupo \"F%d\" {\n", g)
		for n := g; n < 300; n += lanes {
			fmt.Fprintf(&b, "n%d\n", n)
		}
		b.WriteString("}\n")
	}
	for i := range edges {
		b.WriteString(edge(i) + "\n")
	}
	return b.String()
}

// The swimlane has its own layout, with no layout engine behind it. The biggest ones the server takes (300
// steps, 600 connections, with names, in 20,000 characters): any two steps joined; one lane for each step;
// every connection between the same two steps, both ways, which is where the names look for a place; and
// self-loops. They fit in DefaultTimeout with a wide margin.
func TestSwimlaneWithinTheTimeLimit(t *testing.T) {
	state := 7
	next := func() int {
		state = state * 48271 % 2147483647
		return state % 300
	}
	scatter := func(int) string { return fmt.Sprintf("n%d > n%d:x", next(), next()) }
	both := func(i int) string {
		if i%2 == 1 {
			return "n0 > n1:rótulo"
		}
		return "n1 > n0:rótulo"
	}
	loops := func(i int) string {
		if i%2 == 1 {
			return "n0 > n0:x"
		}
		return "n0 > n1:x"
	}
	for _, c := range []struct {
		name, source string
		directions   []string
		names        int
	}{
		{"10 lanes scattered", swimlanes(10, 600, scatter), directions, 600},
		{"300 lanes scattered", swimlanes(300, 600, scatter), []string{"direita", "baixo"}, 600},
		{"600 between two steps", swimlanes(2, 600, both), []string{"direita", "baixo"}, 600},
		{"300 self-loops and 300 equal", swimlanes(1, 600, loops), []string{"direita", "baixo"}, 600},
	} {
		if len(c.source) > MaxSource-40 || strings.Count(c.source, " > ") != 600 {
			t.Fatalf("%s has %d bytes and %d connections", c.name, len(c.source), strings.Count(c.source, " > "))
		}
		// The mode comes first: layOut puts the style before it, which the language takes.
		layOut(t, c.name, c.source, ceiling{1, 1}, c.directions, 2*300+600+2*c.names)
	}
}
