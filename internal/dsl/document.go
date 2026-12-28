package dsl

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
)

// MaxDocument is the largest document Markdown reads. The interpreter spends far more memory
// and time than the bytes it is given; a document over this goes out as it is stored.
const MaxDocument = 1 << 20

// ErrDocumentTooLarge: the document is over MaxDocument.
var ErrDocumentTooLarge = errors.New("document too large to convert")

// ErrDocumentUnreadable: not one of the stored updates could be read.
var ErrDocumentUnreadable = errors.New("document cannot be read")

// ErrMarkdownTooLarge: AgentDocument stopped because the Markdown passed its ceiling.
var ErrMarkdownTooLarge = errors.New("markdown of the document too large")

// Markdown turns the stored updates of a drawing's document into Markdown, with the code the
// browser uses for the same export. It needs an engine of its own bundle (web.DocumentScript).
// "" is a document with nothing in it. Whoever edits the drawing wrote these bytes, a guest
// with an edit link included: they run under the deadline of every call.
func (e *Engine) Markdown(ctx context.Context, updates [][]byte) (string, error) {
	return e.document(ctx, "drawDocument", updates)
}

// Document is a drawing's document as an agent reads it.
type Document struct {
	// Markdown has each figure as an image with a `draw:figura/…` address.
	Markdown string `json:"markdown"`
	// Warnings is what the document has and the Markdown does not tell.
	Warnings []string `json:"warnings"`
}

// AgentDocument is Markdown for an agent: figures keep where they point to, and what was lost
// is said. The same limits apply.
func (e *Engine) AgentDocument(ctx context.Context, updates [][]byte) (Document, error) {
	out, err := e.document(ctx, "drawDocumentForAgent", updates)
	if err != nil {
		return Document{}, err
	}
	var res struct {
		Document
		Unreadable bool `json:"unreadable"`
		TooLarge   bool `json:"tooLarge"`
	}
	if err := json.Unmarshal([]byte(out), &res); err != nil {
		return Document{}, fmt.Errorf("document answer: %w", err)
	}
	if res.Unreadable {
		return Document{}, ErrDocumentUnreadable
	}
	if res.TooLarge {
		return Document{}, ErrMarkdownTooLarge
	}
	return res.Document, nil
}

func (e *Engine) document(ctx context.Context, fn string, updates [][]byte) (string, error) {
	size := 0
	args := make([]any, len(updates))
	for i, u := range updates {
		size += len(u)
		args[i] = u
	}
	if size > MaxDocument {
		return "", ErrDocumentTooLarge
	}
	return e.call(ctx, fn, args...)
}
