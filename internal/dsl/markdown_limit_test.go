//go:build !race

package dsl

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"
)

// Each hostile Markdown, as large as is accepted, is converted within the time limit of the
// server or refused with its reason: never cut by the deadline or by the memory. What is
// converted is then all changed, in the document it made, and read back.
func TestMarkdownWithinTheTimeLimit(t *testing.T) {
	limit := ceiling{1, 3}.timeout()
	e := documentEngine(t, limit)
	t.Cleanup(e.Close)
	ctx := context.Background()
	for _, c := range hostileMarkdown() {
		t.Run(c.name, func(t *testing.T) {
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
