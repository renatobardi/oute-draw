//go:build !race

package dsl

import (
	"context"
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
}
