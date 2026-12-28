package dsl

import (
	"fmt"
	"strings"
)

// markdownCase is a hostile Markdown, and one that changes all of it in the same document. No
// text over MaxMarkdown gets to the interpreter, so each is as large as is accepted.
type markdownCase struct {
	name, text, change string
	// refused is what the language says of it; "" converts.
	refused string
}

const (
	tooDeep  = "encaixadas demais"
	tooMany  = "partes demais"
	notSmall = "too large"
)

func hostileMarkdown() []markdownCase {
	r := strings.Repeat
	fit := func(s string) string { return r(s, MaxMarkdown/len(s)) }
	// numbered has n pieces, each with a number of its own.
	numbered := func(n int, format string) string {
		var b strings.Builder
		for i := range n {
			fmt.Fprintf(&b, format, i%1000)
		}
		return b.String()
	}
	table := func(rows, columns int, cell string) string {
		return "|" + r("t|", columns) + "\n|" + r("-|", columns) + "\n" + r("|"+r(cell+"|", columns)+"\n", rows)
	}
	runs := func() string { // `, ``, ```, … none closes
		var b strings.Builder
		for i := 1; b.Len()+i < MaxMarkdown; i++ {
			b.WriteString(r("`", i) + " ")
		}
		return b.String()
	}
	deeper := func() string { // a list inside a list, 200 levels
		var b strings.Builder
		for i := range 200 {
			b.WriteString(r("  ", i) + "- a\n")
		}
		return b.String()
	}
	return []markdownCase{
		// The ones of the issue #517.
		{"asterisks", fit("*a "), fit("_a "), ""},
		{"brackets", fit("["), fit("]["), ""},
		{"nested lists", deeper(), "", tooDeep},
		{"nested lists in a line", r("- ", MaxMarkdown/2-1) + "a", "", tooDeep},
		{"nested quotes", fit(">"), "", tooDeep},
		{"table 1000x10", table(1_000, 10, "a"), "", tooMany},
		{"table at the ceiling", table(380, 10, "a"), table(380, 10, "b"), ""},
		{"table of empty cells at the ceiling", table(0, 100, "") + r("|\n", 57), table(0, 100, "") + r("|x\n", 57), ""},
		{"wide table", table(0, 1_000, "") + r("|\n", 40_000), "", tooMany},
		// Emphasis.
		{"closing asterisks", fit("a**b"), "", tooMany},
		{"mixed emphasis", fit("*a_ "), fit("~~a "), ""},
		{"only asterisks", "x" + r("*", MaxMarkdown-1), "", ""},
		{"alternating marks", fit("*_"), "", ""},
		{"bold at the ceiling", numbered(5_900, "**a%d** "), numbered(5_900, "*a%d* "), ""},
		// Links and images.
		{"half links", fit("[a]("), fit("[a]["), ""},
		{"nested links", r("[a", 16_000) + r("](b)", 16_000), "", ""},
		{"nested images", r("![", 16_000) + r("](b)", 16_000), "", ""},
		{"balanced brackets", r("[", MaxMarkdown/2) + r("]", MaxMarkdown/2), "", ""},
		{"nested parentheses", "[a](" + r("(", 49_000) + r(")", 49_000) + ")", "", ""},
		{"links at the ceiling", numbered(3_990, "[a](/%d) "), numbered(3_990, "[b](/%d) "), ""},
		{"one address, many times", "[a]: https://example.com/" + r("x", 50_000) + "\n\n" + r("[a] b ", 100), "", notSmall},
		{"definitions", numbered(8_000, "[a%d]: b\n"), "", ""},
		{"half definitions", fit("[a\n"), "", ""},
		{"figures", r("![](draw:figura/slide?ids=a)\n\n", 3_300), r("![](draw:figura/slide?ids=b)\n\n", 3_300), ""},
		{"figure of many ids", "![](draw:figura/slide?ids=a" + r(",a", 49_000) + ")", "", ""},
		// Code, HTML and entities.
		{"backticks", runs(), r("`a` ", 5_900), ""},
		{"fences", fit("```\n"), "", tooMany},
		{"fences at the ceiling", r("```\n", 23_900), "", ""},
		{"deep HTML", r("<div>", 9_000) + r("</div>", 9_000), fit("<!--"), ""},
		{"half tags", fit("<"), fit("<a b=\"c\" "), ""},
		{"tags of the read", fit("<em>"), fit("</strong>"), ""},
		{"entities", fit("&amp;"), fit("&"), ""},
		{"half entities", fit("&#1"), fit("&a"), ""},
		{"breaks in a cell", "|a|\n|-|\n|" + r("<br>", 24_000) + "|", "", tooMany},
		{"cell that widens every row", "|a|\n|-|\n|" + r("x", 50_000) + "|\n" + r("|a|\n", 1_500), "", notSmall},
		// Lines and characters.
		{"one line", r("x", MaxMarkdown), r("y", MaxMarkdown), ""},
		{"combining characters", "a" + r("\u0301", (MaxMarkdown-1)/2), "b" + r("\u0301", (MaxMarkdown-1)/2), ""},
		{"joined emoji", fit("👩\u200d👧"), fit("👩\u200d👦"), ""},
		{"zeros", fit("\x00"), "", ""},
		{"spaces", "a" + r(" ", MaxMarkdown-2) + "b", "", ""},
		{"empty lines", fit("\n"), "", ""},
		{"short lines", fit("a\n"), fit("b\n"), ""},
		{"lazy quote", "> a\n" + r("b\n", 49_000), "", ""},
		{"escapes", fit("\\*"), fit("\\"), ""},
		{"paragraphs", fit("a\n\n"), "", tooMany},
		{"paragraphs at the ceiling", numbered(5_990, "a%d\n\n"), numbered(5_990, "%db\n\n"), ""},
		{"paragraphs half replaced", numbered(5_990, "a%d\n\n"), numbered(2_990, "z%d\n\n") + numbered(2_990, "a%d\n\n"), ""},
		// The same letters with another mark: nothing is the same block, and all of it is alike.
		{"paragraphs from bold to italic", numbered(5_900, "**a%d**\n\n"), numbered(5_900, "*a%d*\n\n"), ""},
		{"items at the ceiling", numbered(3_990, "- a%d\n"), numbered(3_990, "- %db\n"), ""},
		{"deep items at the ceiling", numbered(520, r("> ", 19)+"a%d\n\n"), numbered(520, r("> ", 19)+"%db\n\n"), ""},
	}
}
