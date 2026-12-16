// The diagrams of the time limit tests (limit_test.go). No build tag, unlike those:
// TestScatteredMatchesTheWebGenerator has to run under -race too, which is how CI
// runs the tests.

package dsl

import (
	"fmt"
	"os"
	"strings"
	"testing"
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

// The file is what the TypeScript generator produces (web/src/dsl/generators.test.ts
// checks that side). If either generator changes alone, one of the two tests fails.
func TestScatteredMatchesTheWebGenerator(t *testing.T) {
	want, err := os.ReadFile("../../web/test/fixtures/geradores/sorteio-300-600.txt")
	if err != nil {
		t.Fatal(err)
	}
	if got := scattered(300, 600); got != string(want) {
		t.Fatalf("the Go generator and web/test/diagrams.ts no longer produce the same code (%d bytes here, %d there)", len(got), len(want))
	}
}
