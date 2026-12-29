package server

import (
	"context"
	"strings"

	"github.com/renatobardi/oute-draw/internal/dsl"
)

// Changing passages of a drawing's document (#519): what apply_diff does with the code, over the
// Markdown that get_document answers.

type documentEdited struct {
	documentWritten
	Markdown string `json:"markdown" jsonschema:"o documento como get_document o devolve agora"`
}

// agentEditDocument changes passages of a drawing's document and leaves the rest as it is.
func (s *Server) agentEditDocument(ctx context.Context, c *agentCall, id string, edits []codeEdit) (documentEdited, error) {
	sc, err := s.liveScene(ctx, id)
	if err != nil {
		return documentEdited{}, err
	}
	out := documentEdited{documentWritten: documentWritten{ID: sc.ID, URL: c.summary(sc.SceneMeta).URL}}
	_, last, err := s.store.DocumentSize(ctx, id)
	if err != nil {
		return out, err
	}
	err = s.changeDocument(ctx, c, &out.documentWritten, last, func(ctx context.Context, updates [][]byte) (dsl.Applied, error) {
		// Three conversions, one after the other: the turn is of one at a time.
		doc, err := s.docs.AgentDocument(ctx, updates)
		if err != nil {
			return dsl.Applied{}, err
		}
		markdown := doc.Markdown
		for _, e := range edits {
			markdown = strings.Replace(markdown, e.Old, e.New, 1)
		}
		applied, err := s.docs.ApplyMarkdown(ctx, updates, markdown)
		if err != nil {
			return applied, err
		}
		// What is read back, which is what the next edit quotes.
		after, err := s.docs.AgentDocument(ctx, [][]byte{applied.State})
		out.Markdown = after.Markdown
		return applied, err
	})
	return out, err
}
