package server

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"sync"
	"sync/atomic"
	"time"

	"github.com/renatobardi/oute-draw/internal/dsl"
	"github.com/renatobardi/oute-draw/internal/store"
)

// Reading (#516) and writing (#518) a drawing's document as an agent.

const (
	// documentReads is how many documents agents have converted at the same time. It is one
	// less than the slots of the engine, which the export of a workspace also uses.
	documentReads = exportSlots - 1
	// documentWait is how long a call waits for its turn, the pause for the exports included:
	// longer than the longest conversion, so the one ahead, of another workspace, does not turn
	// it away.
	documentWait = documentTimeout + documentYield
	// documentYield is how long a call lets the exports of people go first, before its turn and
	// once more when an export starts in the middle of its conversion.
	documentYield = 10 * time.Second
	// documentCall is how long a call that converts a document takes at most, from the line to
	// the last conversion: its waits, its pauses, its conversions and its tries all come out of
	// it. It is less than what the proxy in front of the app waits for an answer
	// (OAUTH2_PROXY_UPSTREAM_TIMEOUT in deploy/compose.yaml), and more than one whole try:
	// the wait, a conversion, and the pause and the conversion again after an export.
	documentCall = 100 * time.Second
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
	// call is the time of a whole call, and convert the part of it a conversion may take: no
	// step starts that could end after the call.
	call    time.Duration
	convert time.Duration
	// exporting counts the exports converting a document now; exported is when the last ended.
	exporting atomic.Int32
	exported  atomic.Int64
	// mu guards cancel, which stops the conversion of a read for an export that starts.
	mu     sync.Mutex
	cancel context.CancelFunc
}

func newDocumentTurns() *documentTurns {
	return &documentTurns{reading: make(chan struct{}, documentReads), wait: documentWait, yield: documentYield, call: documentCall, convert: documentTimeout}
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

// errCallOver is why the context of a call ends when its time does (callTime).
var errCallOver = errors.New("the time of the call is over")

// callTime gives a call its time, whole. The line and the conversions go by the context it
// returns; what the call reads and writes in the store goes by its own.
func (t *documentTurns) callTime(ctx context.Context) (context.Context, context.CancelFunc) {
	return context.WithTimeoutCause(ctx, t.call, errCallOver)
}

// left is how long the call of ctx may still wait before a conversion: its time, less the
// conversion. has is false when the call has no time of its own.
func (t *documentTurns) left(ctx context.Context) (d time.Duration, has bool) {
	end, has := ctx.Deadline()
	return time.Until(end) - t.convert, has
}

// timeFor says whether the call still has the time of a conversion.
func (t *documentTurns) timeFor(ctx context.Context) bool {
	left, has := t.left(ctx)
	return !has || left >= 0
}

// yieldToExports waits while exports are converting, up to the yield and never past until: a
// read is made later by an export, never refused.
func (t *documentTurns) yieldToExports(ctx context.Context, until time.Time) error {
	if end := time.Now().Add(t.yield); end.Before(until) {
		until = end
	}
	for time.Now().Before(until) && (t.exporting.Load() > 0 || time.Since(time.Unix(0, t.exported.Load())) < exportPause) {
		select {
		case <-time.After(min(50*time.Millisecond, time.Until(until))):
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	return nil
}

// convertInTurn makes a conversion whose turn it is. An export that starts meanwhile
// stops it, once: it is made again after the yield, to the end, when the call still has the
// time of one. Without it the answer is dsl.ErrBusy.
func convertInTurn[T any](ctx context.Context, t *documentTurns, f func(context.Context) (T, error)) (T, error) {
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
	until := time.Now().Add(t.yield)
	if left, has := t.left(ctx); has {
		until = time.Now().Add(min(t.yield, left))
	}
	if err := t.yieldToExports(ctx, until); err != nil {
		return doc, err
	}
	if !t.timeFor(ctx) {
		return doc, dsl.ErrBusy
	}
	return f(ctx)
}

// read waits for the turn of a workspace to make one conversion of a document: its place among
// those of its workspace, the pause for the exports, and the engine, first come first served.
// All of it takes no longer than the wait, and leaves the call the time of a conversion. ok is
// false when that ran out; otherwise the caller calls done when the conversion ends.
func (t *documentTurns) read(ctx context.Context, workspaceID string) (done func(), ok bool, err error) {
	wait := t.wait
	if left, has := t.left(ctx); has {
		if left <= 0 {
			return nil, false, nil
		}
		wait = min(wait, left)
	}
	until := time.Now().Add(wait)
	timer := time.NewTimer(wait)
	defer timer.Stop()
	v, _ := t.spaces.LoadOrStore(workspaceID, make(chan struct{}, 1))
	space := v.(chan struct{})
	select {
	case space <- struct{}{}: // nobody ahead: no wait to run out
	default:
		select {
		case space <- struct{}{}:
		case <-timer.C:
			return nil, false, nil
		case <-ctx.Done():
			return nil, false, ctx.Err()
		}
	}
	if err := t.yieldToExports(ctx, until); err != nil {
		<-space
		return nil, false, err
	}
	select {
	case t.reading <- struct{}{}: // nobody ahead: no wait to run out
	default:
		select {
		case t.reading <- struct{}{}:
		case <-timer.C:
			<-space
			return nil, false, nil
		case <-ctx.Done():
			<-space
			return nil, false, ctx.Err()
		}
	}
	return func() {
		<-t.reading // the engine first, to the workspace already in line
		<-space
	}, true, nil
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
	call, cancel := s.documentTurns.callTime(ctx)
	defer cancel()
	done, ok, err := s.documentTurns.read(call, c.token.WorkspaceID)
	if !ok {
		if err == nil || ctx.Err() == nil {
			err = busy
		}
		return out, err
	}
	defer done()

	stored, err := s.store.GetDocument(ctx, id)
	if err != nil {
		return out, err
	}
	doc, err := convertInTurn(call, s.documentTurns, func(ctx context.Context) (dsl.Document, error) {
		return s.docs.AgentDocument(ctx, stored.Updates)
	})
	switch {
	case err == nil:
	case errors.Is(err, dsl.ErrBusy), errors.Is(err, context.DeadlineExceeded) && ctx.Err() == nil: // the time of the call ended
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

// writeOnlyWarning goes with every write over a document by a token that may not read it,
// whatever was there.
const writeOnlyWarning = "Este token não tem o escopo read: a resposta não diz se o texto já era esse nem o que pode ter se perdido do que havia."

type documentWritten struct {
	ID       string   `json:"id"`
	URL      string   `json:"url,omitempty" jsonschema:"o endereço completo do desenho; ausente quando o servidor não sabe o próprio endereço"`
	Version  int64    `json:"version" jsonschema:"a versão nova do documento, para a próxima gravação; a mesma de antes quando o texto já era esse"`
	Warnings []string `json:"warnings" jsonschema:"o que foi convertido em outra coisa, e o que pode ter se perdido"`
}

// documentChange is what takes the stored records of a document to what a call asks, in one
// conversion: it has the turn while it runs, and the time of one.
type documentChange func(ctx context.Context, updates [][]byte) (dsl.Applied, error)

// errDocumentChanged: the document is no longer the one the change was to be made from.
var errDocumentChanged = refuse(http.StatusConflict, "the document changed since the version you read: read it again and redo your change; nothing was written")

// documentTooLarge refuses to change a document that stores more than the server converts.
func documentTooLarge() error {
	return refuse(http.StatusRequestEntityTooLarge, "the stored document is too large to be changed here (over %d bytes stored)", dsl.MaxDocument)
}

// agentWriteDocument puts the whole Markdown of an agent in place of a drawing's document.
// version is the one the agent read; only a document nobody has written to goes without it.
// Every refusal leaves the document as it was.
func (s *Server) agentWriteDocument(ctx context.Context, c *agentCall, id, markdown string, version *int64) (documentWritten, error) {
	sc, err := s.liveScene(ctx, id)
	if err != nil {
		return documentWritten{}, err
	}
	out := documentWritten{ID: sc.ID, URL: c.summary(sc.SceneMeta).URL}
	if len(markdown) > dsl.MaxMarkdown {
		return out, refuse(http.StatusRequestEntityTooLarge, "this Markdown is too large (over %d bytes); nothing was written", dsl.MaxMarkdown)
	}
	size, last, err := s.store.DocumentSize(ctx, id)
	if err != nil {
		return out, err
	}
	if version == nil {
		if last != 0 {
			return out, refuse(http.StatusBadRequest, "this drawing already has a document: read it and send its version; nothing was written")
		}
		version = &last
	}
	if *version != last {
		return out, errDocumentChanged
	}
	if size > dsl.MaxDocument {
		return out, documentTooLarge()
	}
	convert := s.docs.ApplyMarkdown
	if !c.can(scopeRead) {
		convert = s.docs.ApplyMarkdownUnread
	}
	call, cancel := s.documentTurns.callTime(ctx)
	defer cancel()
	err = s.changeDocument(ctx, call, c, &out, last, func(ctx context.Context, updates [][]byte) (dsl.Applied, error) {
		return convert(ctx, updates, markdown)
	})
	return out, err
}

// changeDocument makes a change over the document whose last record is `last`, and puts the new
// version and the warnings in out. The conversion takes seconds and holds no lock: what it
// makes is stored only if the document is still the one it was made from. call is the context
// with the time of the whole call (callTime): the line and the conversion go by it.
func (s *Server) changeDocument(ctx, call context.Context, c *agentCall, out *documentWritten, last int64, change documentChange) error {
	id := out.ID
	busy := refuse(http.StatusServiceUnavailable, "busy converting other documents: nothing was written, try again in a few seconds")
	applied, err := func() (dsl.Applied, error) {
		// The turn comes before the document is in memory, and ends before the write.
		done, ok, err := s.documentTurns.read(call, c.token.WorkspaceID)
		if !ok {
			if err == nil {
				err = busy
			}
			return dsl.Applied{}, err
		}
		defer done()
		stored, err := s.store.GetDocument(ctx, id)
		if err != nil {
			return dsl.Applied{}, err
		}
		if stored.Last != last {
			return dsl.Applied{}, errDocumentChanged
		}
		return convertInTurn(call, s.documentTurns, func(ctx context.Context) (dsl.Applied, error) {
			return change(ctx, stored.Updates)
		})
	}()
	var known *agentError
	var refused *dsl.MarkdownError
	switch {
	case err == nil:
	case errors.As(err, &known), errors.Is(err, store.ErrNotFound), errors.Is(err, dsl.ErrUnavailable), ctx.Err() != nil:
		return err
	case errors.Is(err, dsl.ErrBusy), errors.Is(err, context.DeadlineExceeded): // the time of the call ended
		return busy
	case errors.As(err, &refused):
		return refuse(http.StatusUnprocessableEntity, "this Markdown was not converted, and nothing was written: %s", refused.Problem)
	case errors.Is(err, dsl.ErrMarkdownOverLimit):
		return refuse(http.StatusRequestEntityTooLarge, "this Markdown is too large (over %d bytes); nothing was written", dsl.MaxMarkdown)
	case errors.Is(err, dsl.ErrResultTooLarge): // before ErrDocumentTooLarge, which it also is
		return refuse(http.StatusRequestEntityTooLarge, "the document this Markdown makes is too large to be read back: make it smaller; nothing was written")
	case errors.Is(err, dsl.ErrHistoryTooLarge): // before ErrDocumentTooLarge, which it also is
		return refuse(http.StatusRequestEntityTooLarge, "the stored document is too large to be changed without the read scope; nothing was written")
	case errors.Is(err, dsl.ErrDocumentTooLarge):
		return documentTooLarge()
	case errors.Is(err, dsl.ErrMarkdownTooLarge): // only a change that reads the document first
		return refuse(http.StatusRequestEntityTooLarge, "the Markdown of this document is too large to be read (over %d bytes); nothing was written", maxAgentMarkdown)
	case errors.Is(err, dsl.ErrDocumentUnreadable):
		return refuse(http.StatusUnprocessableEntity, "the stored records of this document are damaged: it cannot be changed here; nothing was written")
	case errors.Is(err, dsl.ErrTooHeavy): // before ErrTimeout, which it also is
		return refuse(http.StatusUnprocessableEntity, "this document took too much memory to convert: make it smaller; nothing was written")
	case errors.Is(err, dsl.ErrTimeout):
		return refuse(http.StatusUnprocessableEntity, "this document took too long to convert: make it smaller; nothing was written")
	default:
		s.log.Warn("markdown not applied", "scene", id, "err", err)
		return refuse(http.StatusUnprocessableEntity, "this document could not be converted: its stored records are damaged or too deeply nested; nothing was written")
	}

	if err := s.stillMay(ctx, c, scopeWrite); err != nil {
		return err
	}
	write := store.DocumentWrite{Last: last, Update: applied.Update, State: applied.State, MaxBytes: dsl.MaxDocument}
	if applied.Damaged {
		write.State = nil
	}
	warnings := applied.Warnings
	if !c.can(scopeRead) {
		// A token that only writes may not learn what was there: neither by a warning about it
		// nor by "that is already the text", which would confirm a guess (a version is a small
		// number, and can be guessed too). The same text is stored like any other, as a change
		// that says nothing.
		warnings = applied.OwnWarnings
		if last != 0 {
			warnings = append(slices.Clone(warnings), writeOnlyWarning)
		}
		if len(write.Update) == 0 {
			write.Update = []byte{0, 0}
		}
	}
	out.Version, err = s.store.WriteDocument(ctx, id, write)
	switch {
	case errors.Is(err, store.ErrConflict):
		return errDocumentChanged
	case errors.Is(err, store.ErrTooLarge):
		return documentTooLarge()
	case err != nil:
		return err
	}
	if len(write.Update) > 0 {
		// Only that it changed: whoever has it open reads it by the door they came in.
		s.hub.Notify(id, "document", nil)
	}
	out.Warnings = append([]string{}, warnings...)
	return nil
}
