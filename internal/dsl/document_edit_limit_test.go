//go:build !race

package dsl

import (
	"context"
	"errors"
	"fmt"
	"slices"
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
	// The worst a passage can be for the comparison inside its block: what grows with the block
	// (line breaks, formatted parts, the address of a link), what is compared step by step, and
	// what there is no comparing, which is refused.
	words := func(seed, count int) []string {
		out := make([]string, count)
		for i := range out {
			seed = seed * 48271 % 2147483647
			out[i] = []string{"aa", "bb", "cc"}[seed%3]
		}
		return out
	}
	joined := func(w []string) string { return strings.Join(w, " ") }
	// every changes one word in every, between the two ends.
	every := func(w []string, step int) []string {
		out := slices.Clone(w)
		for i := 0; i < len(out); i += step {
			out[i] = fmt.Sprintf("n%d", i)
		}
		return out
	}
	long := words(1, 20_000)
	broken := many("começo", "  \nabcdefghijklmnop%d", "  \nfim\n", 3)
	linked := "[começo " + joined(words(3, 2_000)) + " fim](https://example.com/" + strings.Repeat("a", 40_000) + ")\n"
	var formatted strings.Builder
	formatted.WriteString("começo")
	for i := 0; i < 5_000; i++ {
		fmt.Fprintf(&formatted, " **w%d** x", i)
	}
	formatted.WriteString(" fim\n")
	// The worst for finding where each letter is in the Markdown (web/src/agent/quoted.ts):
	// escapes and entities all over, many edits in one block, and blocks inside blocks.
	escaped := many("começo", ` \* &amp;`, " fim\n", 1)
	var numbered strings.Builder
	numbered.WriteString("começo")
	for i := 0; i < 8_000; i++ {
		fmt.Fprintf(&numbered, " w%d;", i)
		if i%4 == 3 {
			numbered.WriteString("  \n")
		}
	}
	numbered.WriteString(" fim\n")
	var hundred []Edit
	for i := range 100 {
		hundred = append(hundred, Edit{fmt.Sprintf("w%d;", i*80), fmt.Sprintf("n%d;", i)})
	}
	nested := many("", strings.Repeat("> ", 12)+"abcdefgh%d\n"+strings.Repeat("> ", 12)+"\n", strings.Repeat("> ", 12)+"fim\n", 2)
	for _, c := range []struct {
		name, text string
		edits      []Edit
		unkept     string
	}{
		{"a paragraph of line breaks", broken, []Edit{{"começo", "o começo"}, {"fim", "o fim"}}, ""},
		{"a paragraph of line breaks, all of it changed", broken, []Edit{{strings.TrimSpace(broken), strings.ReplaceAll(strings.TrimSpace(broken), "h", "y")}}, ""},
		{"a link with a long address over many words", linked, []Edit{{"começo", "o começo"}, {"fim]", "o fim]"}}, ""},
		{"a paragraph of formatted words, changed everywhere", formatted.String(), []Edit{{strings.TrimSpace(formatted.String()), strings.ReplaceAll(strings.TrimSpace(formatted.String()), "x", "y")}}, ""},
		{"a paragraph changed in many places, compared step by step", "começo " + joined(long) + " fim\n", []Edit{{"começo " + joined(long) + " fim", "o começo " + joined(every(long, 40)) + " o fim"}}, ""},
		{"a paragraph written again with other words", "começo " + joined(long) + " fim\n", []Edit{{joined(long), joined(words(2, 20_000))}}, "text"},
		{"one list", many("", "- abcdefgh%d\n", "- fim\n", 3), []Edit{{"fim", "o fim"}}, ""},
		{"one list of equal items, changed at both ends", many("- começo\n", "- igual\n", "- fim\n", 3), []Edit{{"começo", "o começo"}, {"fim", "o fim"}}, ""},
		{"one list of equal items, with one more at each end", many("- começo\n", "- igual\n", "- fim\n", 3), []Edit{{"começo", "começo\n- mais um"}, {"fim", "fim\n- e outro"}}, ""},
		{"one table", many("| a | b |\n|---|---|\n", "| abcdefgh%d | x |\n", "| fim | x |\n", 7), []Edit{{"fim", "o fim"}}, ""},
		{"one quote", many("", "> abcdefgh%d\n>\n", "> fim\n", 2), []Edit{{"fim", "o fim"}}, ""},
		{"one list of lists", many("", "- abcdefgh%d\n  - x\n  - y\n", "- fim\n", 10), []Edit{{"fim", "o fim"}}, ""},
		{"a paragraph of escapes and entities", escaped, []Edit{{"começo", "o começo"}, {"fim", "o fim"}}, ""},
		{"a paragraph changed by a hundred edits", numbered.String(), hundred, ""},
		{"quotes inside quotes", nested, []Edit{{"fim", "o fim"}}, ""},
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
			if c.unkept != "" {
				var unkept *NotKeptError
				if !errors.As(err, &unkept) || unkept.Where != c.unkept {
					t.Fatalf("err = %v, want a refusal of %q", err, c.unkept)
				}
				return
			}
			if err != nil || !strings.Contains(edited.Markdown, "fim") {
				t.Fatalf("err = %v, %d bytes read back", err, len(edited.Markdown))
			}
		})
	}
}
