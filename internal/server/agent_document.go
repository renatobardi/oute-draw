package server

import (
	"context"
	"errors"
	"net/http"
	"sync"
	"sync/atomic"
	"time"

	"github.com/renatobardi/oute-draw/internal/dsl"
)

// Reading a drawing's document as an agent (#516).

const (
	// documentReads is how many documents agents have converted at the same time. It is one
	// less than the slots of the engine, which the export of a workspace also uses.
	documentReads = exportSlots - 1
	// documentWait is how long a read waits for its turn: longer than the longest conversion,
	// so the one ahead, of another workspace, does not turn it away.
	documentWait = documentTimeout + documentYield
	// documentYield is how long a read lets the exports of people go first, before its turn and
	// once more when an export starts in the middle of its conversion.
	documentYield = 10 * time.Second
	// exportPause is how long after its last conversion an export still counts as converting:
	// it writes one drawing and asks for the next.
	exportPause = 500 * time.Millisecond
	// maxAgentMarkdown is the largest Markdown answered, in bytes: a document within
	// dsl.MaxDocument can write far more than it holds. The converter stops at the same number
	// of characters (MAX_AGENT_MARKDOWN in web/src/document/markdown.ts).
	maxAgentMarkdown = 4 << 20
)

// documentTurns shares the conversion of documents between agents and the exports of people.
// Each workspace has at most one read in line for the engine, so what one asks, however much,
// is one place in the line of the others.
type documentTurns struct {
	// reading is the line for the engine, first come first served.
	reading chan struct{}
	spaces  sync.Map // workspace id → chan struct{} of one
	wait    time.Duration
	yield   time.Duration
	// exporting counts the exports converting a document now; exported is when the last ended.
	exporting atomic.Int32
	exported  atomic.Int64
	// mu guards cancel, which stops the conversion of a read for an export that starts.
	mu     sync.Mutex
	cancel context.CancelFunc
}

func newDocumentTurns() *documentTurns {
	return &documentTurns{reading: make(chan struct{}, documentReads), wait: documentWait, yield: documentYield}
}

// export marks a conversion of an export; the caller calls what it returns when it ends. The
// first of an export stops the read being converted, which is made again after it: the two
// would share the processors. The next ones do not, so a long export stops a read only once.
func (t *documentTurns) export() (done func()) {
	if t.exporting.Add(1) == 1 && time.Since(time.Unix(0, t.exported.Load())) >= exportPause {
		t.mu.Lock()
		if t.cancel != nil {
			t.cancel()
		}
		t.mu.Unlock()
	}
	return func() {
		t.exported.Store(time.Now().UnixNano())
		t.exporting.Add(-1)
	}
}

// yieldToExports waits while exports are converting, up to the yield: a read is made later by
// an export, never refused.
func (t *documentTurns) yieldToExports(ctx context.Context) error {
	end := time.Now().Add(t.yield)
	for time.Now().Before(end) && (t.exporting.Load() > 0 || time.Since(time.Unix(0, t.exported.Load())) < exportPause) {
		select {
		case <-time.After(50 * time.Millisecond):
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	return nil
}

// convert makes the conversion of a read, whose turn it is. An export that starts meanwhile
// stops it, once: it is made again after the yield, to the end.
func (t *documentTurns) convert(ctx context.Context, f func(context.Context) (dsl.Document, error)) (dsl.Document, error) {
	first, cancel := context.WithCancel(ctx)
	defer cancel()
	t.mu.Lock()
	t.cancel = cancel
	t.mu.Unlock()
	doc, err := f(first)
	t.mu.Lock()
	t.cancel = nil
	t.mu.Unlock()
	if err == nil || first.Err() == nil || ctx.Err() != nil {
		return doc, err
	}
	if err := t.yieldToExports(ctx); err != nil {
		return dsl.Document{}, err
	}
	return f(ctx)
}

// read waits for the turn of a workspace to convert a document. ok is false when the wait ran
// out; otherwise the caller calls done when it ends.
func (t *documentTurns) read(ctx context.Context, workspaceID string) (done func(), ok bool, err error) {
	v, _ := t.spaces.LoadOrStore(workspaceID, make(chan struct{}, 1))
	space := v.(chan struct{})
	wait := time.NewTimer(t.wait)
	defer wait.Stop()
	select {
	case space <- struct{}{}:
	case <-wait.C:
		return nil, false, nil
	case <-ctx.Done():
		return nil, false, ctx.Err()
	}
	if err := t.yieldToExports(ctx); err != nil {
		<-space
		return nil, false, err
	}
	select {
	case t.reading <- struct{}{}:
		return func() {
			<-t.reading // the engine first, to the workspace already in line
			<-space
		}, true, nil
	case <-wait.C:
		<-space
		return nil, false, nil
	case <-ctx.Done():
		<-space
		return nil, false, ctx.Err()
	}
}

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
	markdownTooLarge := refuse(http.StatusRequestEntityTooLarge, "the Markdown of this document is too large to be sent (over %d bytes)", maxAgentMarkdown)
	size, last, err := s.store.DocumentSize(ctx, id)
	if err != nil || last == 0 {
		return out, err
	}
	if size > dsl.MaxDocument {
		return out, tooLarge
	}
	// The turn comes before the document is in memory.
	busy := refuse(http.StatusServiceUnavailable, "busy reading other documents: try again in a few seconds")
	done, ok, err := s.documentTurns.read(ctx, c.token.WorkspaceID)
	if !ok {
		if err == nil {
			err = busy
		}
		return out, err
	}
	defer done()

	stored, err := s.store.GetDocument(ctx, id)
	if err != nil {
		return out, err
	}
	doc, err := s.documentTurns.convert(ctx, func(ctx context.Context) (dsl.Document, error) {
		return s.docs.AgentDocument(ctx, stored.Updates)
	})
	switch {
	case err == nil:
	case errors.Is(err, dsl.ErrBusy):
		return out, busy
	case errors.Is(err, dsl.ErrDocumentTooLarge):
		return out, tooLarge
	case errors.Is(err, dsl.ErrMarkdownTooLarge):
		return out, markdownTooLarge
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
		return out, markdownTooLarge
	}
	out.Markdown, out.Version = doc.Markdown, stored.Last
	out.Warnings = append(out.Warnings, doc.Warnings...)
	return out, nil
}
