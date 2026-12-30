//go:build !race

package dsl

import (
	"context"
	"fmt"
	"strings"
	"testing"
	"time"
)

// An edit compares what was read with the new text at every level of the block it is in. The
// largest blocks a write accepts, with the passage at their end or at both ends, are edited
// within the time limit of the server: one list, one list of equal items, one table, one quote
// and one list of lists, each of them as large as the Markdown and its parts allow.
func TestEditDocumentWithinTheTimeLimit(t *testing.T) {
	e := documentEngine(t, ceiling{1, 3}.timeout())
	t.Cleanup(e.Close)
	ctx := context.Background()
	// many is the line as often as fits the size of a write and its parts, between first and last.
	many := func(first, line, last string, parts int) string {
		var text strings.Builder
		text.WriteString(first)
		for i := 0; text.Len() < MaxMarkdown-len(last)-len(line)-20 && i*parts < 11_000; i++ {
			text.WriteString(strings.ReplaceAll(line, "%d", fmt.Sprint(i%1000)))
		}
		return text.String() + last
	}
	for _, c := range []struct {
		name, text string
		edits      []Edit
	}{
		{"one list", many("", "- abcdefgh%d\n", "- fim\n", 3), []Edit{{"fim", "o fim"}}},
		{"one list of equal items, changed at both ends", many("- começo\n", "- igual\n", "- fim\n", 3), []Edit{{"começo", "o começo"}, {"fim", "o fim"}}},
		{"one list of equal items, with one more at each end", many("- começo\n", "- igual\n", "- fim\n", 3), []Edit{{"começo", "começo\n- mais um"}, {"fim", "fim\n- e outro"}}},
		{"one table", many("| a | b |\n|---|---|\n", "| abcdefgh%d | x |\n", "| fim | x |\n", 7), []Edit{{"fim", "o fim"}}},
		{"one quote", many("", "> abcdefgh%d\n>\n", "> fim\n", 2), []Edit{{"fim", "o fim"}}},
		{"one list of lists", many("", "- abcdefgh%d\n  - x\n  - y\n", "- fim\n", 10), []Edit{{"fim", "o fim"}}},
	} {
		t.Run(c.name, func(t *testing.T) {
			if len(c.text) > MaxMarkdown {
				t.Fatalf("%d bytes: not a case, it is over the size", len(c.text))
			}
			made, err := e.ApplyMarkdown(ctx, nil, c.text)
			if err != nil {
				t.Fatalf("%d bytes: %v", len(c.text), err)
			}
			start := time.Now()
			edited, err := e.EditDocument(ctx, [][]byte{made.State}, c.edits, 4<<20)
			t.Logf("%d bytes of Markdown, %d bytes of document: %v, %v", len(c.text), len(made.State), time.Since(start).Round(time.Millisecond), err)
			if err != nil || !strings.Contains(edited.Markdown, "fim") {
				t.Fatalf("err = %v, %d bytes read back", err, len(edited.Markdown))
			}
		})
	}
}
