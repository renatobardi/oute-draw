package server

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/renatobardi/oute-draw/internal/dsl"
)

// Reading a drawing's document as an agent (#516).

const (
	// documentReads is how many documents agents have converted at the same time. It is one
	// less than the slots of the engine, which the export of a workspace also uses.
	documentReads = exportSlots - 1
	// documentWait is how long a read waits for its turn.
	documentWait = 5 * time.Second
	// maxAgentMarkdown is the largest Markdown answered: a document within dsl.MaxDocument
	// can write far more than it holds (a table pads every cell to the widest one).
	maxAgentMarkdown = 4 << 20
)

type sceneDocument struct {
	ID       string   `json:"id"`
	Title    string   `json:"title"`
	URL      string   `json:"url,omitempty" jsonschema:"o endereço completo do desenho; ausente quando o servidor não sabe o próprio endereço"`
	Markdown string   `json:"markdown" jsonschema:"o documento em Markdown; vazio quando não há texto. Figura sai como ![legenda](draw:figura/slide?ids=… ou draw:figura/selection?ids=…)"`
	Version  int64    `json:"version" jsonschema:"o número do último registro do documento; 0 quando vazio. Muda também quando o registro é compactado, sem mudar o texto"`
	Warnings []string `json:"warnings" jsonschema:"o que existe no documento e o Markdown não representa"`
}

func (s *Server) agentDocument(ctx context.Context, c *agentCall, id string) (sceneDocument, error) {
	sc, err := s.liveScene(ctx, id)
	if err != nil {
		return sceneDocument{}, err
	}
	meta := c.summary(sc.SceneMeta)
	out := sceneDocument{ID: meta.ID, Title: meta.Title, URL: meta.URL, Warnings: []string{}}
	tooLarge := refuse(http.StatusRequestEntityTooLarge, "this document is too large to be read as Markdown (over %d bytes stored)", dsl.MaxDocument)
	size, last, err := s.store.DocumentSize(ctx, id)
	if err != nil || last == 0 {
		return out, err
	}
	if size > dsl.MaxDocument {
		return out, tooLarge
	}
	// The turn comes before the document is in memory.
	wait := time.NewTimer(documentWait)
	defer wait.Stop()
	busy := refuse(http.StatusServiceUnavailable, "busy reading other documents: try again in a few seconds")
	select {
	case s.documentRead <- struct{}{}:
	case <-wait.C:
		return out, busy
	case <-ctx.Done():
		return out, ctx.Err()
	}
	defer func() { <-s.documentRead }()

	stored, err := s.store.GetDocument(ctx, id)
	if err != nil {
		return out, err
	}
	doc, err := s.docs.AgentDocument(ctx, stored.Updates)
	switch {
	case err == nil:
	case errors.Is(err, dsl.ErrBusy):
		return out, busy
	case errors.Is(err, dsl.ErrDocumentTooLarge):
		return out, tooLarge
	case errors.Is(err, dsl.ErrTimeout):
		return out, refuse(http.StatusUnprocessableEntity, "this document took too much time or memory to convert to Markdown: make it smaller")
	case errors.Is(err, dsl.ErrUnavailable), ctx.Err() != nil:
		return out, err
	default:
		// Whoever edits the drawing wrote these bytes: what the converter cannot take is theirs.
		s.log.Warn("document not converted", "scene", id, "err", err)
		return out, refuse(http.StatusUnprocessableEntity, "this document could not be converted to Markdown: its stored records are damaged or too deeply nested")
	}
	if len(doc.Markdown) > maxAgentMarkdown {
		return out, refuse(http.StatusRequestEntityTooLarge, "the Markdown of this document is too large to be sent (over %d bytes)", maxAgentMarkdown)
	}
	out.Markdown, out.Version = doc.Markdown, stored.Last
	out.Warnings = append(out.Warnings, doc.Warnings...)
	return out, nil
}
