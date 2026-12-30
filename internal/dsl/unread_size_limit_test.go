//go:build !race

package dsl

import (
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"os"
	"strings"
	"testing"
	"time"
)

// The rule of a write without the read scope, whole (inherited from #518): for each Markdown the
// answer is the one it gets over an empty document, or the one the stored document gives to
// every Markdown. Nothing comes from the two together: not the refusal for the size, and not the
// memory or the time of the interpreter either, which is why this runs in it, under its ceilings.
//
// What varies here:
//   - who wrote what is stored: two people, a letter each; thousands of copies, a paragraph
//     each; one person, at once, with or without a record beside that cannot be read;
//   - how much is stored, from nothing to the ceiling of a document, in bytes and in pieces;
//   - in how many paragraphs it is, from one to thousands, plain or in bold: each paragraph is
//     what stays of the document when everything in it goes out;
//   - the Markdown: short, or an address repeated in few or many links, with text before or not,
//     under and over what fits by itself, and the heaviest to join, thousands of paragraphs;
//   - whether the two fit together, which only tells if what is stored stays or goes out.
//
// And when they do fit, what a person types meanwhile stays, as with the read scope.
func TestUnreadSizeAnswersWithinTheTimeLimit(t *testing.T) {
	e := documentEngine(t, ceiling{1, 3}.timeout())
	t.Cleanup(e.Close)
	ctx := context.Background()
	turns := make(chan struct{}, 2)
	if os.Getenv(sharedRunnerEnv) != "" {
		e.slots = make(chan struct{}, cap(turns))
	}

	linked := func(links int) string {
		return "[a]: https://example.com/" + strings.Repeat("x", 10_000) + "\n\n" + strings.Repeat("[a] b ", links)
	}
	var paragraphs strings.Builder
	for i := 0; i < 5_900 && paragraphs.Len() < MaxMarkdown-200; i++ {
		fmt.Fprintf(&paragraphs, "**abcdefgh%d**\n\n", i%1000)
	}
	texts := []struct{ name, markdown string }{
		{"short", "um texto\n"},
		{"60 links", linked(60)},
		{"75 links", linked(75)},
		{"80 KB and 60 links", strings.Repeat("a", 80_000) + "\n\n" + linked(60)},
		{"80 links", linked(80)},
		{"5900 paragraphs", paragraphs.String()},
	}
	const written, textTooLarge, storedTooLarge = "written", "the text is too large", "the stored document is too large"
	answer := func(err error) string {
		switch {
		case err == nil:
			return written
		case errors.Is(err, ErrHistoryTooLarge):
			return storedTooLarge
		case errors.Is(err, ErrResultTooLarge):
			return textTooLarge
		}
		return err.Error()
	}
	// Over nothing: the answer of the Markdown alone, and what it reads as.
	type alone struct{ answer, reads string }
	empty := map[string]alone{}
	for _, text := range texts {
		got, err := e.ApplyMarkdownUnread(ctx, nil, text.markdown)
		a := alone{answer: answer(err)}
		if err == nil {
			if a.reads, err = e.Markdown(ctx, [][]byte{got.State}); err != nil {
				t.Fatalf("%s over nothing is not read back: %v", text.name, err)
			}
		}
		empty[text.name] = a
		t.Logf("%s over nothing: %s, %d bytes of document", text.name, a.answer, len(got.State))
	}
	for name, want := range map[string]string{"short": written, "60 links": written, "75 links": written, "80 KB and 60 links": written, "80 links": textTooLarge, "5900 paragraphs": written} {
		if empty[name].answer != want {
			t.Fatalf("%s over nothing = %s, want %s", name, empty[name].answer, want)
		}
	}

	damaged := []byte("isto não é um registro")
	for _, c := range []struct {
		name   string
		stored func() [][]byte
		// refused: the stored document is refused by itself, for every Markdown.
		refused bool
	}{
		{"241 KB typed by two", func() [][]byte { return [][]byte{typedByTwo(35_900)} }, false},
		{"514 KB typed by two", func() [][]byte { return [][]byte{typedByTwo(76_500)} }, false},
		{"651 KB typed by two", func() [][]byte { return [][]byte{typedByTwo(96_900)} }, false},
		// Each letter is a piece: one under the most pieces a document may have here, and over it.
		{"672 KB typed by two", func() [][]byte { return [][]byte{typedByTwo(99_900)} }, false},
		{"719 KB typed by two", func() [][]byte { return [][]byte{typedByTwo(107_000)} }, true},
		{"788 KB typed by two", func() [][]byte { return [][]byte{typedByTwo(117_200)} }, true},
		{"1 MiB typed by two", func() [][]byte { return [][]byte{typedByTwo(154_000)} }, true},
		{"1 MiB by one", func() [][]byte { return [][]byte{byOne(strings.Repeat("a", MaxDocument-100))} }, false},
		{"12000 copies", func() [][]byte { return [][]byte{byManyCopies(12_000)} }, false},
		{"20000 copies", func() [][]byte { return [][]byte{byManyCopies(20_000)} }, true},
		{"30000 copies", func() [][]byte { return [][]byte{byManyCopies(30_000)} }, true},
		{"50 KB and a damaged record", func() [][]byte { return [][]byte{byOne(strings.Repeat("a", 50_000)), damaged} }, false},
		{"120 KB and a damaged record", func() [][]byte { return [][]byte{byOne(strings.Repeat("a", 120_000)), damaged} }, false},
		{"135 KB and a damaged record", func() [][]byte { return [][]byte{byOne(strings.Repeat("a", 135_000)), damaged} }, false},
		{"200 KB and a damaged record", func() [][]byte { return [][]byte{byOne(strings.Repeat("a", 200_000)), damaged} }, false},
		{"600 KB and a damaged record", func() [][]byte { return [][]byte{byOne(strings.Repeat("a", 600_000)), damaged} }, true},
		// The same letters in many paragraphs, under the most pieces a document may have here
		// (auditoria 4 do PR #618): the main branch writes over every one of them.
		{"2700 paragraphs by two", func() [][]byte { return [][]byte{paragraphsByTwo(2_700, 34, false)} }, false},
		{"2800 paragraphs by two", func() [][]byte { return [][]byte{paragraphsByTwo(2_800, 33, false)} }, false},
		{"4000 paragraphs by two", func() [][]byte { return [][]byte{paragraphsByTwo(4_000, 22, false)} }, false},
		{"5000 paragraphs by two", func() [][]byte { return [][]byte{paragraphsByTwo(5_000, 17, false)} }, false},
		{"5500 paragraphs by two", func() [][]byte { return [][]byte{paragraphsByTwo(5_500, 16, false)} }, false},
		{"3000 paragraphs in bold by two", func() [][]byte { return [][]byte{paragraphsByTwo(3_000, 28, true)} }, false},
		{"1000 paragraphs by two and a damaged record", func() [][]byte { return [][]byte{paragraphsByTwo(1_000, 20, false), damaged} }, false},
		// Beside a record that cannot be read the records stay, and these leave no room.
		{"5000 paragraphs by two and a damaged record", func() [][]byte { return [][]byte{paragraphsByTwo(5_000, 17, false), damaged} }, true},
	} {
		t.Run(c.name, func(t *testing.T) {
			if os.Getenv(sharedRunnerEnv) != "" {
				t.Parallel()
				turns <- struct{}{}
				defer func() { <-turns }()
			}
			stored := c.stored()
			size := 0
			for _, u := range stored {
				size += len(u)
			}
			if size > MaxDocument {
				t.Fatalf("%d bytes stored: not a case, it is over the size", size)
			}
			for _, text := range texts {
				want := empty[text.name]
				if c.refused && want.answer == written {
					want = alone{answer: storedTooLarge}
				}
				// A refusal of the stored document is asked of three of them: each opens it again.
				if c.refused && text.name != "short" && text.name != "80 KB and 60 links" && text.name != "80 links" {
					continue
				}
				start := time.Now()
				got, err := e.ApplyMarkdownUnread(ctx, stored, text.markdown)
				t.Logf("%s: %v, %d bytes stored, %d of update, %d of document, %v", text.name, time.Since(start).Round(time.Millisecond), size, len(got.Update), len(got.State), err)
				if answer(err) != want.answer {
					t.Errorf("%s = %s, want %s", text.name, answer(err), want.answer)
					continue
				}
				if err != nil {
					continue
				}
				// What the server stores: the state, or the update beside the records when one of
				// them cannot be read.
				if !got.Damaged && len(got.State) > MaxDocument || got.Damaged && size+len(got.Update) > MaxDocument {
					t.Errorf("%s: %d bytes of document, %d of records and update: over the size", text.name, len(got.State), size+len(got.Update))
				}
				if got.Damaged != (len(stored) > 1) {
					t.Errorf("%s: damaged = %v", text.name, got.Damaged)
				}
				reads, err := e.Markdown(ctx, [][]byte{got.State})
				if err != nil || reads != want.reads {
					t.Errorf("%s: reads %.60q (%v), want %.60q", text.name, reads, err, want.reads)
				}
			}
		})
	}

	// The two do not fit by their counts, and fit together, as the text is nearly what is
	// there: nothing goes out, and what a person types meanwhile stays.
	t.Run("a large text again over itself", func(t *testing.T) {
		if os.Getenv(sharedRunnerEnv) != "" {
			t.Parallel()
			turns <- struct{}{}
			defer func() { <-turns }()
		}
		first, err := e.ApplyMarkdown(ctx, [][]byte{byOne("um")}, "um\n\n"+linked(60))
		if err != nil {
			t.Fatal(err)
		}
		got, err := e.ApplyMarkdownUnread(ctx, [][]byte{first.State}, "um\n\n"+linked(60)+"\n\nfim\n")
		if err != nil {
			t.Fatal(err)
		}
		// Typed after the "m" of byOne, by a copy with the number of a browser.
		num := func(b []byte, n int) []byte { return binary.AppendUvarint(b, uint64(n)) }
		typed := num(num(num(num(nil, 1), 1), 1<<20), 0)
		typed = num(num(append(typed, 4|0x80), 1), 3)
		typed = append(num(typed, len(" e a pessoa")), " e a pessoa"...)
		typed = num(typed, 0)
		reads, err := e.Markdown(ctx, [][]byte{got.State, typed})
		if err != nil || !strings.HasPrefix(reads, "um e a pessoa\n") || !strings.HasSuffix(reads, "\nfim\n") {
			t.Errorf("%d bytes over %d: reads %.40q … %.20q (%v)", len(got.State), len(first.State), reads, reads[max(len(reads)-20, 0):], err)
		}
	})
}

// byOne is a paragraph written at once by one person, the client 1: the paragraph (clock 0), its
// text (clock 1) and the letters (from clock 2).
func byOne(text string) []byte {
	num := func(b []byte, n int) []byte { return binary.AppendUvarint(b, uint64(n)) }
	str := func(b []byte, s string) []byte { return append(num(b, len(s)), s...) }
	out := num(num(num(num(nil, 1), 3), 1), 0)
	out = str(num(str(num(append(out, 7), 1), "document"), 3), "paragraph")
	out = num(num(num(append(out, 7, 0), 1), 0), 6)
	out = str(num(num(append(out, 4, 0), 1), 1), text)
	return num(out, 0)
}

// paragraphsByTwo is a document of that many paragraphs, each typed by two people taking turns,
// one letter each, the client 1 and the client 2. In bold, the mark opens before the letters and
// closes after them, both by the client 1.
func paragraphsByTwo(paragraphs, letters int, bold bool) []byte {
	num := func(b []byte, n int) []byte { return binary.AppendUvarint(b, uint64(n)) }
	str := func(b []byte, s string) []byte { return append(num(b, len(s)), s...) }
	var by [2][]byte
	var clock [2]int
	before := 0
	for p := range paragraphs {
		// The paragraph, after the one before, and its text.
		paragraph := clock[0]
		if p == 0 {
			by[0] = str(num(append(by[0], 7), 1), "document")
		} else {
			by[0] = num(num(append(by[0], 7|0x80), 1), before)
		}
		by[0] = str(num(by[0], 3), "paragraph")
		by[0] = num(num(num(append(by[0], 7, 0), 1), paragraph), 6)
		clock[0] += 2
		before = paragraph
		// What is in the text, each after the one before: the first hangs from the text itself.
		last := [2]int{0, 0}
		put := func(who int, kind byte, content func(b []byte) []byte) {
			if last[0] == 0 {
				by[who] = num(num(append(by[who], kind, 0), 1), paragraph+1)
			} else {
				by[who] = num(num(append(by[who], kind|0x80), last[0]), last[1])
			}
			by[who] = content(by[who])
			last = [2]int{who + 1, clock[who]}
			clock[who]++
		}
		mark := func(value string) func(b []byte) []byte {
			return func(b []byte) []byte { return str(str(b, "bold"), value) }
		}
		if bold {
			put(0, 6, mark("{}"))
		}
		for i := range letters {
			put(i%2, 4, func(b []byte) []byte { return str(b, "a") })
		}
		if bold {
			put(0, 6, mark("null"))
		}
	}
	out := num(nil, 2)
	out = append(num(num(num(out, clock[0]), 1), 0), by[0]...)
	out = append(num(num(num(out, clock[1]), 2), 0), by[1]...)
	return num(out, 0)
}

// byManyCopies is a document of empty paragraphs, each written by another copy, one after the
// other: with everything erased, each still leaves its mark.
func byManyCopies(count int) []byte {
	num := func(b []byte, n int) []byte { return binary.AppendUvarint(b, uint64(n)) }
	str := func(b []byte, s string) []byte { return append(num(b, len(s)), s...) }
	out := num(nil, count)
	for i := range count {
		out = num(num(num(out, 1), 1000+i), 0)
		if i == 0 {
			out = str(num(append(out, 7), 1), "document")
		} else {
			out = num(num(append(out, 7|0x80), 1000+i-1), 0)
		}
		out = str(num(out, 3), "paragraph")
	}
	return num(out, 0)
}
