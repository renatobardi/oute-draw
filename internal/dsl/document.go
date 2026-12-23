package dsl

import (
	"context"
	"errors"
)

// MaxDocument is the largest document Markdown reads. The interpreter spends far more memory
// and time than the bytes it is given; a document over this goes out as it is stored.
const MaxDocument = 1 << 20

// ErrDocumentTooLarge: the document is over MaxDocument.
var ErrDocumentTooLarge = errors.New("document too large to convert")

// Markdown turns the stored updates of a drawing's document into Markdown, with the code the
// browser uses for the same export. It needs an engine of its own bundle (web.DocumentScript).
// "" is a document with nothing in it. Whoever edits the drawing wrote these bytes, a guest
// with an edit link included: they run under the deadline of every call.
func (e *Engine) Markdown(ctx context.Context, updates [][]byte) (string, error) {
	size := 0
	args := make([]any, len(updates))
	for i, u := range updates {
		size += len(u)
		args[i] = u
	}
	if size > MaxDocument {
		return "", ErrDocumentTooLarge
	}
	return e.call(ctx, "drawDocument", args...)
}
