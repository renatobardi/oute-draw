package server

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/renatobardi/oute-draw/internal/dsl"
	"github.com/renatobardi/oute-draw/web"
)

// The Markdown of an agent on top of what a guest with an edit link can store (#517): each
// answers within the deadline, with a document that is read back or with an error, and the
// engine goes on.
func TestApplyMarkdownOnHostileDocuments(t *testing.T) {
	engine := dsl.New(web.DocumentScript(), 1, documentTimeout)
	defer engine.Close()
	ctx := context.Background()
	const markdown = "# Novo\n\nTexto **do agente**.\n"
	for name, build := range hostileDocuments() {
		in := [][]byte{build()}
		start := time.Now()
		out, err := engine.ApplyMarkdown(ctx, in, markdown)
		took := time.Since(start)
		t.Logf("%s: %d bytes stored, %v, %d bytes of document, %.120v", name, len(in[0]), took.Round(time.Millisecond), len(out.State), err)
		// The loading of a new process is apart from the deadline.
		if took > documentTimeout+30*time.Second {
			t.Errorf("%s: %v", name, took)
		}
		if errors.Is(err, dsl.ErrBusy) || errors.Is(err, dsl.ErrUnavailable) {
			t.Errorf("%s = %v", name, err)
		}
		if err != nil {
			continue
		}
		if doc, err := engine.AgentDocument(ctx, [][]byte{out.State}); err != nil || doc.Markdown == "" {
			t.Errorf("%s is not read back: %q, %v", name, doc.Markdown, err)
		}
	}
	if _, err := engine.ApplyMarkdown(ctx, nil, markdown); err != nil {
		t.Errorf("after them: %v", err)
	}
}
