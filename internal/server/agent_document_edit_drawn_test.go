package server

import (
	"fmt"
	"math/rand/v2"
	"regexp"
	"slices"
	"strings"
	"testing"
)

// plain is a Markdown without the padding of the columns of its tables, which the reading makes
// again when a cell grows.
func plain(markdown string) string {
	lines := strings.Split(markdown, "\n")
	for i, l := range lines {
		if strings.HasPrefix(l, "|") {
			lines[i] = padding.ReplaceAllString(l, "$1")
		}
	}
	return strings.Join(lines, "\n")
}

var padding = regexp.MustCompile(`([ -])[ -]*`)

// The passages an edit changes are drawn, not chosen: in documents of every kind of block, a
// word, or two or three in a row, is replaced, gains company or goes, up to five in a call. The
// document read after is the one read before with exactly those passages changed, and its figure
// shows what it showed.
func TestAnEditOfAnyPassageChangesOnlyIt(t *testing.T) {
	e := setup(t)
	e.srv.agentLimit, e.srv.agentSpaceLimit = newLimiter(1e9, 1e9), newLimiter(1e9, 1e9)
	tok := e.token(editor, "read", "write")
	r := rand.New(rand.NewPCG(519, 1))
	token, address := regexp.MustCompile(`w\d{4}`), regexp.MustCompile(`\(draw:[^)]*\)`)
	runs := regexp.MustCompile(`w\d{4}(?: w\d{4})*`)

	words := 0
	word := func() string { words++; return fmt.Sprintf("w%04d", words) }
	some := func() string {
		s := word()
		for range r.IntN(4) {
			s += " " + word()
		}
		return s
	}
	blocks := []func() string{
		some,
		func() string { return "## " + some() },
		func() string { return "- " + some() + "\n- **" + some() + "**\n- " + some() },
		func() string { return "1. " + some() + "\n2. _" + some() + "_" },
		func() string { return "> " + some() + " ~~" + some() + "~~" },
		func() string { return "```\n" + some() + "\n" + some() + "\n```" },
		func() string {
			return "| " + some() + " | " + some() + " |\n|---|---|\n| " + some() + " | " + some() + " |"
		},
		func() string { return "[" + some() + "](https://example.com/a) `" + some() + "`" },
		func() string { return "![" + some() + "](draw:figura/slide?ids=a,b)" },
	}

	made := e.create(tok, diagram)
	calls := 0
	for document := range 4 {
		var text []string
		for _, i := range r.Perm(len(blocks)) {
			text = append(text, blocks[i](), some())
		}
		var version int64 = -1
		if document > 0 {
			version = e.readDoc(tok.Secret, made.ID).Version
		}
		e.want(e.writeDoc(tok.Secret, made.ID, strings.Join(text, "\n\n")+"\n", version), 200)

		for range 20 {
			before := e.readDoc(tok.Secret, made.ID).Markdown
			// A run is words side by side with nothing between them but one space.
			found := runs.FindAllString(before, -1)
			want, pairs := before, []string{}
			for _, i := range r.Perm(len(found))[:min(1+r.IntN(5), len(found))] {
				in := token.FindAllString(found[i], -1)
				n := 1 + r.IntN(min(3, len(in)))
				at := r.IntN(len(in) - n + 1)
				old := strings.Join(in[at:at+n], " ")
				next := some()
				switch r.IntN(3) {
				case 0: // more beside what was there
					next = old + " " + next
				case 1: // gone, and a space with it, which a run of one does not have to give
					if len(in) > n {
						next = ""
						if at+n < len(in) {
							old += " "
						} else {
							old = " " + old
						}
					}
				}
				pairs = append(pairs, old, next)
				want = strings.Replace(want, old, next, 1)
			}
			calls++
			var out editedDoc
			e.want(e.editDoc(tok.Secret, made.ID, -1, pairs...), 200).json(t, &out)
			read := e.readDoc(tok.Secret, made.ID).Markdown
			if plain(out.Markdown) != plain(want) || out.Markdown != read {
				t.Fatalf("call %d, %q over\n%s\nanswered\n%s\nread\n%s\nwant\n%s", calls, pairs, before, out.Markdown, read, want)
			}
			if got, old := address.FindAllString(read, -1), address.FindAllString(before, -1); len(old) != 1 || !slices.Equal(got, old) {
				t.Fatalf("call %d: the figure was %q and is %q", calls, old, got)
			}
		}
	}
	t.Logf("%d calls", calls)
}
