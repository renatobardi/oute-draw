//go:build !race

package dsl

import (
	"context"
	"encoding/binary"
	"errors"
	"os"
	"strings"
	"testing"
	"time"
)

// Each hostile Markdown, as large as is accepted, is converted within the time limit of the
// server or refused with its reason: never cut by the deadline or by the memory. What is
// converted is then all changed, in the document it made, and read back. On the runner of CI,
// two at a time: its ceiling has room for it.
func TestMarkdownWithinTheTimeLimit(t *testing.T) {
	e := documentEngine(t, ceiling{1, 3}.timeout())
	t.Cleanup(e.Close)
	ctx := context.Background()
	// Like another case here and lighter than it, or a second or so: only in TestMeasureMarkdown.
	measured := map[string]bool{}
	for _, name := range []string{
		"mixed emphasis", "only asterisks", "bold at the ceiling", "balanced brackets", "nested parentheses", "links at the ceiling",
		"half definitions", "figure of many ids", "fences at the ceiling", "half tags", "entities", "half entities", "deep HTML", "combining characters", "one line", "joined emoji", "zeros",
		"spaces", "empty lines", "lazy quote", "escapes", "paragraphs at the ceiling", "deep items at the ceiling",
	} {
		measured[name] = true
	}
	turns := make(chan struct{}, 2)
	if os.Getenv(sharedRunnerEnv) != "" {
		e.slots = make(chan struct{}, cap(turns))
	}
	for _, c := range hostileMarkdown() {
		if measured[c.name] {
			continue
		}
		t.Run(c.name, func(t *testing.T) {
			if os.Getenv(sharedRunnerEnv) != "" {
				t.Parallel()
				turns <- struct{}{}
				defer func() { <-turns }()
			}
			if len(c.text) > MaxMarkdown || len(c.change) > MaxMarkdown {
				t.Fatalf("%d and %d bytes: not a case, it is over the size", len(c.text), len(c.change))
			}
			start := time.Now()
			made, err := e.ApplyMarkdown(ctx, nil, c.text)
			t.Logf("%d bytes: %v, %d bytes of document, %v", len(c.text), time.Since(start).Round(time.Millisecond), len(made.State), err)
			if c.refused != "" {
				var refused *MarkdownError
				if !errors.As(err, &refused) && !errors.Is(err, ErrResultTooLarge) || !strings.Contains(err.Error(), c.refused) {
					t.Fatalf("err = %v, want a refusal with %q", err, c.refused)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if c.change != "" {
				start = time.Now()
				made, err = e.ApplyMarkdown(ctx, [][]byte{made.State}, c.change)
				t.Logf("all changed: %v, %d bytes of document, %v", time.Since(start).Round(time.Millisecond), len(made.State), err)
				if err != nil {
					t.Fatal(err)
				}
			}
			if _, err := e.AgentDocument(ctx, [][]byte{made.State}); err != nil {
				t.Errorf("what was converted is not read back: %v", err)
			}
		})
	}
}

// ApplyMarkdownUnread, which a token that may not read takes (#519), builds the text alone
// before it opens the document, and may replace everything after merging: the heaviest of the
// cases above, over the document each made, within the same limit.
func TestApplyMarkdownUnreadWithinTheTimeLimit(t *testing.T) {
	e := documentEngine(t, ceiling{1, 3}.timeout())
	t.Cleanup(e.Close)
	ctx := context.Background()
	heavy := map[string]bool{"table at the ceiling": true, "paragraphs from bold to italic": true, "figures": true}
	ran := 0
	for _, c := range hostileMarkdown() {
		if !heavy[c.name] {
			continue
		}
		ran++
		t.Run(c.name, func(t *testing.T) {
			made, err := e.ApplyMarkdown(ctx, nil, c.text)
			if err != nil {
				t.Fatal(err)
			}
			start := time.Now()
			got, err := e.ApplyMarkdownUnread(ctx, [][]byte{made.State}, c.change)
			t.Logf("unread: %v, %d bytes of document, %v", time.Since(start).Round(time.Millisecond), len(got.State), err)
			if err != nil {
				t.Fatal(err)
			}
		})
	}
	if ran != len(heavy) {
		t.Errorf("%d of %d cases are there", ran, len(heavy))
	}
	// A large document is opened once: a second copy of it does not fit in the memory.
	t.Run("over a large stored document", func(t *testing.T) {
		stored := [][]byte{typedByTwo(120_000)}
		start := time.Now()
		got, err := e.ApplyMarkdownUnread(ctx, stored, "um texto\n")
		t.Logf("unread, large: %v, %d bytes stored, %d of document, %v", time.Since(start).Round(time.Millisecond), len(stored[0]), len(got.State), err)
		if err != nil {
			t.Fatal(err)
		}
	})
	// When what is kept and what comes in do not fit together, it merges, gives up and writes the
	// text alone, within the same limit.
	t.Run("what does not fit with what was there", func(t *testing.T) {
		stored := [][]byte{typedByTwo(80_000)}
		markdown := strings.Repeat("a", 80_000) + "\n\n[a]: https://example.com/" + strings.Repeat("x", 10_000) + "\n\n" + strings.Repeat("[a] b ", 60)
		// Whoever reads is refused: the two do not fit together.
		if _, err := e.ApplyMarkdown(ctx, stored, markdown); !errors.Is(err, ErrResultTooLarge) {
			t.Fatalf("with the read scope: %v", err)
		}
		start := time.Now()
		got, err := e.ApplyMarkdownUnread(ctx, stored, markdown)
		t.Logf("unread, replaced: %v, %d bytes stored, %d of document, %v", time.Since(start).Round(time.Millisecond), len(stored[0]), len(got.State), err)
		if err != nil {
			t.Fatal(err)
		}
	})
	// What is built to count the text alone is let go before the stored document is opened: with
	// the widest table stored, the memory is nearly all taken, and what stays in it is paid in time.
	// The same write with the read scope, which builds nothing before, is the measure.
	t.Run("the heaviest text over the widest table", func(t *testing.T) {
		stored, markdown := [][]byte{wideTable()}, ""
		for _, c := range hostileMarkdown() {
			if c.name == "paragraphs from bold to italic" {
				markdown = c.text
			}
		}
		apart := documentEngine(t, ceiling{3, 3}.timeout())
		t.Cleanup(apart.Close)
		fastest := func(name string, f func(context.Context, [][]byte, string) (Applied, error)) time.Duration {
			best := time.Duration(0)
			for range 2 {
				start := time.Now()
				got, err := f(ctx, stored, markdown)
				took := time.Since(start)
				t.Logf("%s: %v, %d bytes stored, %d of Markdown, %d of document, %v", name, took.Round(time.Millisecond), len(stored[0]), len(markdown), len(got.State), err)
				if err != nil {
					t.Fatal(err)
				}
				if best == 0 || took < best {
					best = took
				}
			}
			return best
		}
		read, unread := fastest("read", apart.ApplyMarkdown), fastest("unread", apart.ApplyMarkdownUnread)
		if unread > read+read/5 {
			t.Errorf("without the read scope %v, with it %v: over a fifth more", unread.Round(time.Millisecond), read.Round(time.Millisecond))
		}
		// With the read scope, which is the code of before, it takes half of the time of a conversion
		// on a quiet machine: the ceiling has room for a busy one.
		if limit := (ceiling{2, 3}).timeout(); unread > limit {
			t.Errorf("without the read scope %v, over %v", unread.Round(time.Millisecond), limit)
		}
	})
}

// wideTable is a table of one column, as large as the server stores: the first cell has half of
// it, and every row is read padded to that width. One client wrote it all.
func wideTable() []byte {
	num := func(b []byte, n int) []byte { return binary.AppendUvarint(b, uint64(n)) }
	str := func(b []byte, s string) []byte { return append(num(b, len(s)), s...) }
	// child is an element inside the one of clock parent; after says which one it comes after.
	child := func(b []byte, parent, after int, name string) []byte {
		if after >= 0 {
			b = num(num(append(b, 7|0x80), 1), after)
		} else {
			b = num(num(append(b, 7, 0), 1), parent)
		}
		if name == "" {
			return num(b, 6) // the text of a paragraph
		}
		return str(num(b, 3), name)
	}
	structs := str(num(str(num([]byte{7}, 1), "document"), 3), "table") // clock 0
	clock, count, last := 1, 1, -1
	row := func(text string) {
		structs = child(structs, 0, last, "tableRow")
		structs = child(structs, clock, -1, "tableCell")
		structs = child(structs, clock+1, -1, "paragraph")
		structs = child(structs, clock+2, -1, "")
		structs = str(num(num(append(structs, 4, 0), 1), clock+3), text)
		last, clock, count = clock, clock+4+len(text), count+5
	}
	row(strings.Repeat("x", 500_000))
	for len(structs) < MaxDocument-300 {
		row("a")
	}
	out := num(num(num(num(nil, 1), count), 1), 0)
	return num(append(out, structs...), 0)
}

// typedByTwo is a paragraph typed by two people taking turns, one letter each: in the stored
// document every letter is apart, and weighs several times what it weighs written at once.
func typedByTwo(letters int) []byte {
	num := func(b []byte, n int) []byte { return binary.AppendUvarint(b, uint64(n)) }
	str := func(b []byte, s string) []byte { return append(num(b, len(s)), s...) }
	var by [2][]byte
	// Client 1: the paragraph (clock 0), its text (clock 1) and the first letter (clock 2).
	by[0] = str(num(str(num(append(by[0], 7), 1), "document"), 3), "paragraph")
	by[0] = num(num(num(append(by[0], 7, 0), 1), 0), 6)
	by[0] = str(num(num(append(by[0], 4, 0), 1), 1), "a")
	for i := 1; i < letters; i++ {
		// The letter before is of the other: client 1 has the even ones, from clock 2, and client 2
		// the odd ones, from clock 0.
		who, left := i%2, [2]int{2, i/2 - 1}
		if who == 1 {
			left = [2]int{1, 2 + i/2}
		}
		by[who] = str(num(num(append(by[who], 4|0x80), left[0]), left[1]), "a")
	}
	out := num(nil, 2)
	out = append(num(num(num(out, (letters+1)/2+2), 1), 0), by[0]...)
	out = append(num(num(num(out, letters/2), 2), 0), by[1]...)
	return num(out, 0)
}
