//go:build !race

package dsl

import (
	"fmt"
	"strings"
	"testing"
)

// tables is a table with n entities of three fields and one relation per line of edge.
func tables(n, edges int, edge func(i int) string) string {
	var b strings.Builder
	b.WriteString("tabela\n")
	for i := range n {
		fmt.Fprintf(&b, "n%d{a;b;c}\n", i)
	}
	for i := range edges {
		b.WriteString(edge(i) + "\n")
	}
	return b.String()
}

// The table has its own layout, with no layout engine behind it (#440). The biggest ones the server takes (300
// entities, 900 fields, 600 relations with names, in 20,000 characters): any two entities joined; one chain that
// closes on itself; every relation between the same two; and an entity related to itself 600 times. And the two
// other ways to fill a table: 1,000 fields in one entity, and 1,000 cells. They fit in DefaultTimeout with a wide margin.
func TestTableWithinTheTimeLimit(t *testing.T) {
	state := 7
	next := func() int {
		state = state * 48271 % 2147483647
		return state % 300
	}
	fields := make([]string, 1000)
	for i := range fields {
		fields[i] = fmt.Sprintf("c%d:t chave", i)
	}
	cells := strings.TrimSuffix(strings.Repeat("celula,", 20), ",") + "\n"
	for _, c := range []struct {
		name, source string
		directions   []string
		elements     int
	}{
		{"300 entities scattered", tables(300, 600, func(int) string { return fmt.Sprintf("n%d 1>* n%d:x", next(), next()) }), directions, 3600},
		{"300 in a cycle", tables(300, 600, func(i int) string { return fmt.Sprintf("n%d>n%d:x", i%300, (i+1)%300) }), []string{"direita", "baixo"}, 3600},
		{"600 between two", tables(300, 600, func(i int) string {
			if i%2 == 1 {
				return "n0>n1:rótulo"
			}
			return "n1>n0:rótulo"
		}), []string{"direita", "baixo"}, 3600},
		{"600 self-relations", tables(300, 600, func(int) string { return "n0 1>* n0:x" }), []string{"direita"}, 3600},
		{"1000 fields", "tabela\na {" + strings.Join(fields, ";") + "}\n", []string{"direita"}, 2003},
		{"1000 cells", "tabela\ncolunas: " + cells + strings.Repeat("linha: "+cells, 49), []string{"direita"}, 1001},
	} {
		if len(c.source) > MaxSource-40 {
			t.Fatalf("%s has %d bytes", c.name, len(c.source))
		}
		layOut(t, c.name, c.source, ceiling{1, 1}, c.directions, c.elements)
	}
}
