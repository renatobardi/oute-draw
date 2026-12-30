package server

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/renatobardi/oute-draw/internal/dsl"
)

// Changing passages of a drawing's document (#519): what apply_diff does with the code, over the
// Markdown that get_document answers.

type documentEdited struct {
	documentWritten
	Markdown string `json:"markdown" jsonschema:"o documento como get_document o devolve agora"`
}

// agentEditDocument changes passages of a drawing's document and leaves the rest as it is. All
// of the edits hold, or nothing changes. version, when given, must be the document's current
// one; without it, an edit somebody wrote in the middle of is redone on what they wrote, each
// try standing in the line again. answer is the longest Markdown the caller takes back, in
// bytes: a text over it is not stored.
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
	convert := func(ctx context.Context, updates [][]byte) (dsl.Applied, error) {
		doc, err := s.docs.AgentDocument(ctx, updates)
		if err != nil {
			return dsl.Applied{}, err
		}
		if strings.TrimSpace(doc.Markdown) == "" {
			return dsl.Applied{}, noDocument
		}
		// The reading may be longer than what a write takes, and edits may shrink it: on the
		// way it is bounded by the reading's ceiling, and at the end by the write's.
		markdown, err := replaceOnce(doc.Markdown, "document", edits, maxAgentMarkdown)
		if err != nil {
			return dsl.Applied{}, err
		}
		applied, err := s.docs.ApplyMarkdown(ctx, updates, markdown)
		if err != nil {
			return applied, err
		}
		// What is read back, which is what the next edit quotes.
		after, err := s.docs.AgentDocument(ctx, [][]byte{applied.State})
		if err == nil && len(after.Markdown) > answer {
			err = refuse(http.StatusRequestEntityTooLarge, "the text that results is too large for the answer (over %d bytes); nothing was written. A tool answers less than the route POST /api/v1/scenes/%s/document/edits", answer, id)
		}
		out.Markdown = after.Markdown
		return applied, err
	}
	// Three conversions, one after the other, in one turn. Together they have the time the wait
	// of the one behind counts on, which is that of one conversion (documentWait).
	change := func(ctx context.Context, updates [][]byte) (dsl.Applied, error) {
		turn, cancel := context.WithTimeout(ctx, s.documentTurns.wait-s.documentTurns.yield)
		defer cancel()
		applied, err := convert(turn, updates)
		// The turn ran out, and not the request nor the conversion, which an export interrupts.
		if errors.Is(err, context.DeadlineExceeded) && ctx.Err() == nil {
			err = dsl.ErrTimeout
		}
		return applied, err
	}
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
		err = s.changeDocument(ctx, c, &out.documentWritten, last, change)
		if errors.Is(err, errDocumentChanged) && version == nil && attempt < saveAttempts {
			continue
		}
		return out, err
	}
}
