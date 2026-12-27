//go:build !race

package dsl

import (
	"fmt"
	"strings"
	"testing"
)

// widestSequence is the biggest sequence the server takes (300 participants, 600 messages) with the
// worst case of the layout: every message joins the two ends, so each label has to find room across
// all 300 columns, and the code stays under the language's 20,000 characters.
func widestSequence() string {
	var b strings.Builder
	b.WriteString("sequencia\n")
	for i := range 300 {
		fmt.Fprintf(&b, "p%d\n", i)
	}
	for i := range 600 {
		from, to := "p0", "p299"
		if i%2 == 1 {
			from, to = to, from
		}
		fmt.Fprintf(&b, "%s > %s : m%d\n", from, to, i%40)
	}
	return b.String()
}

// longestLabels is the other worst case: the longest labels the code can hold, on messages across
// many columns and on messages to itself, which the layout has to fit between two columns.
func longestLabels() string {
	var b strings.Builder
	b.WriteString("sequencia\n")
	for i := range 60 {
		fmt.Fprintf(&b, "p%d\n", i)
	}
	for i := range 150 {
		from := fmt.Sprintf("p%d", i%60)
		to := fmt.Sprintf("p%d", (i*7+3)%60)
		fmt.Fprintf(&b, "%s > %s : %s\n", from, to, strings.Repeat("W", 90))
	}
	return b.String()
}

// The sequence has its own layout, with no layout engine behind it: the biggest one fits in
// DefaultTimeout with a wide margin (the ceiling is DefaultTimeout itself, like its siblings).
func TestSequenceWithinTheTimeLimit(t *testing.T) {
	source := widestSequence()
	if len(source) > MaxSource || strings.Count(source, " > ") != 600 {
		t.Fatalf("the diagram has %d bytes and %d messages", len(source), strings.Count(source, " > "))
	}
	layOut(t, "300 participants 600 messages", source, ceiling{1, 1}, []string{"direita"}, 300*2+600*2)
	layOut(t, "longest labels", longestLabels(), ceiling{1, 1}, []string{"direita"}, 60*2+150*3)
}
