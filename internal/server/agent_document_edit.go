package server

import (
	"context"
	"errors"
	"net/http"

	"github.com/renatobardi/oute-draw/internal/dsl"
)

// Changing passages of a drawing's document (#519): what apply_diff does with the code, over the
// Markdown that get_document answers.

type documentEdited struct {
	documentWritten
	Markdown string `json:"markdown" jsonschema:"o documento como get_document o devolve agora"`
}

// notKept says, for each thing that keeps an edit from leaving the rest as it is stored
// (dsl.NotKeptError), what the agent reads.
var notKept = map[string]string{
	"block":   "the passage is in a block that the reading joins to the one beside it or splits in more than one",
	"inside":  "the passage is in a list, quote or table with an item, row or cell that is not read back as it is stored (a table without a header row, an item that starts with an empty paragraph, two line breaks in a row)",
	"reading": "the document reads as more than 200,000 characters, or its reading is not converted back",
	"many":    "there are too many equal blocks or items between the edits to tell which ones changed (make one edit in each call)",
	"break":   "the edit puts a line break in the middle of a text, or takes out the one between two",
	"text":    "the passage is in a paragraph or code block too large to tell what changed in it",
	"uncited": "it would take out, or write again, text that no old quotes (quoting the whole block in old may do it)",
}

// agentEditDocument changes passages of a drawing's document and leaves the rest as it is stored,
// or refuses (notKept). All
// of the edits hold, or nothing changes. version, when given, must be the document's current
// one; without it, an edit somebody wrote in the middle of is redone on what they wrote, each
// try standing in the line again, while the call has the time of one more. answer is the longest
// Markdown the caller takes back, in bytes: a text over it is not stored.
func (s *Server) agentEditDocument(ctx context.Context, c *agentCall, id string, edits []codeEdit, version *int64, answer int) (documentEdited, error) {
	if err := checkEditCount(edits); err != nil {
		return documentEdited{}, err
	}
	sc, err := s.liveScene(ctx, id)
	if err != nil {
		return documentEdited{}, err
	}
	out := documentEdited{documentWritten: documentWritten{ID: sc.ID, URL: c.summary(sc.SceneMeta).URL}}
	noDocument := refuse(http.StatusUnprocessableEntity, "this drawing has no document yet: write it with update_document; nothing was changed")
	// One conversion, with the document opened once: the reading, the edits, the writing, and
	// the reading of what was written, which is what the next edit quotes. To the line it is
	// one turn, like a reading or a write of the whole text.
	change := func(ctx context.Context, updates [][]byte) (dsl.Applied, error) {
		// The reading may be longer than what a write takes, and edits may shrink it: on the
		// way it is bounded by the reading's ceiling, and at the end by the write's.
		edited, err := s.docs.EditDocument(ctx, updates, passages(edits), maxAgentMarkdown)
		var refused *dsl.EditRefusal
		var unkept *dsl.NotKeptError
		switch {
		case errors.Is(err, dsl.ErrNoDocument):
			return dsl.Applied{}, noDocument
		case errors.As(err, &refused):
			return dsl.Applied{}, editRefusal(refused, "document")
		case errors.As(err, &unkept):
			return dsl.Applied{}, refuse(http.StatusUnprocessableEntity, "the edit was not made, and nothing was written: %s, and making it would write again a part of the document that no edit touches. To change this block, read the document and write it whole with update_document", notKept[unkept.Where])
		case err != nil:
			return dsl.Applied{}, err
		case len(edited.Markdown) > answer:
			return dsl.Applied{}, refuse(http.StatusRequestEntityTooLarge, "the text that results is too large for the answer (over %d bytes); nothing was written. A tool answers less than the route POST /api/v1/scenes/%s/document/edits", answer, id)
		}
		out.Markdown = edited.Markdown
		return edited.Applied, nil
	}
	call, cancel := s.documentTurns.callTime(ctx)
	defer cancel()
	for attempt := 1; ; attempt++ {
		size, last, err := s.store.DocumentSize(ctx, id)
		switch {
		case err != nil:
			return out, err
		case version != nil && *version != last:
			return out, errDocumentChanged
		case last == 0:
			return out, noDocument
		case size > dsl.MaxDocument:
			return out, documentTooLarge()
		}
		err = s.changeDocument(ctx, call, c, &out.documentWritten, last, change)
		// Without the time of one more conversion, the answer is that somebody wrote.
		if errors.Is(err, errDocumentChanged) && version == nil && attempt < saveAttempts && s.documentTurns.timeFor(call) {
			continue
		}
		return out, err
	}
}
