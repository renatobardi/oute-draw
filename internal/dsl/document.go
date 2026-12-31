package dsl

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"unicode/utf8"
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

// MaxMarkdown is the largest Markdown ApplyMarkdown converts, in bytes.
const MaxMarkdown = 100_000

// ErrMarkdownOverLimit: the Markdown given to ApplyMarkdown is over MaxMarkdown.
var ErrMarkdownOverLimit = errors.New("markdown too large to convert")

// ErrResultTooLarge: the document the Markdown makes would be too large to be read back. It is
// an ErrDocumentTooLarge too.
var ErrResultTooLarge = fmt.Errorf("the result: %w", ErrDocumentTooLarge)

// NotKeptError is an edit that is not made because it would change what no edit touches. An
// edit compares the new text with the reading at every level, and leaves as it is stored the
// block, item, row and cell that came back as they were read. Where the reading does not give
// one block for each stored one it cannot tell what changed, and stops. Where says what is in
// the way (NotKept, in web/src/agent/mergeDocument.ts): "block", a block the reading joins to
// another one or splits; "inside", a list, quote or table with an item, row or cell that is not
// read back one for one; "reading", a reading too long to compare, or one that is not converted
// back; "many", too many equal blocks or items between the edits; "break", a line break put in the
// middle of a text or taken out from between two; "text", a paragraph or code block too large to
// tell what changed in it; "uncited", text that no old quotes, which would be taken out or written
// again.
type NotKeptError struct{ Where string }

func (e *NotKeptError) Error() string {
	return "the edit would change what it does not touch: " + e.Where
}

// ErrHistoryTooLarge: the stored document, by itself, is too much for ApplyMarkdownUnread,
// whatever the Markdown: it leaves no room for the largest Markdown accepted, or it has more
// pieces than are joined with the heaviest Markdown in the time and the memory of a
// conversion. For the room, what counts is what it keeps with everything erased or, with a
// record that cannot be read, the records and the change that erases. All of it is counted on
// the document as it is opened, the one time it is. It is an ErrDocumentTooLarge too.
var ErrHistoryTooLarge = fmt.Errorf("the history: %w", ErrDocumentTooLarge)

// MarkdownError is Markdown that is not converted: nested too deep, too many parts, a figure
// out of the format. Problem says why, in the words for whoever wrote it.
type MarkdownError struct{ Problem string }

func (e *MarkdownError) Error() string { return "markdown refused: " + e.Problem }

// Applied is what takes a document to a Markdown.
type Applied struct {
	// Update is one more record for the document. Empty when it already says the same.
	Update []byte `json:"update"`
	// State is the whole document after Update, in one record. Damaged records are not in it.
	State []byte `json:"state"`
	// Damaged: some record could not be read, so State is not all that is stored.
	Damaged bool `json:"damaged"`
	// Warnings is what became something else in the conversion.
	Warnings []string `json:"warnings"`
	// OwnWarnings is what of Warnings speaks only of the Markdown given, for a caller who may
	// not know what the document had.
	OwnWarnings []string `json:"ownWarnings"`
}

// ApplyMarkdown returns the change that takes the document in updates to the whole Markdown an
// agent wrote (docs/documento.md says what becomes what). What the Markdown does not change
// stays the same content, so what a person writes there meanwhile is kept. It is all or
// nothing: ErrMarkdownOverLimit, ErrDocumentTooLarge, ErrResultTooLarge, ErrDocumentUnreadable,
// a *MarkdownError, or the errors of any call.
func (e *Engine) ApplyMarkdown(ctx context.Context, updates [][]byte, markdown string) (Applied, error) {
	return e.applyMarkdown(ctx, "drawApplyMarkdown", updates, markdown)
}

// ApplyMarkdownUnread is ApplyMarkdown for who may not read the document. A refusal for the
// size says nothing of the text there: it comes either from the Markdown alone
// (ErrResultTooLarge) or from the stored document alone, for any Markdown
// (ErrHistoryTooLarge). When what is kept and what comes in do not fit together, everything
// goes out and the Markdown comes in whole, in the same document: the stored document is
// opened once, as in ApplyMarkdown. The time and the memory are those of ApplyMarkdown, and of
// making the Markdown into a document by itself before, to measure it.
func (e *Engine) ApplyMarkdownUnread(ctx context.Context, updates [][]byte, markdown string) (Applied, error) {
	return e.applyMarkdown(ctx, "drawApplyMarkdownUnread", updates, markdown)
}

func (e *Engine) applyMarkdown(ctx context.Context, fn string, updates [][]byte, markdown string) (Applied, error) {
	if len(markdown) > MaxMarkdown {
		return Applied{}, ErrMarkdownOverLimit
	}
	if !utf8.ValidString(markdown) {
		return Applied{}, &MarkdownError{"O Markdown não é UTF-8 válido."}
	}
	out, err := e.document(ctx, fn, updates, markdown)
	if err != nil {
		return Applied{}, err
	}
	var res struct {
		Applied
		Problem    string `json:"problem"`
		Unreadable bool   `json:"unreadable"`
		TooLarge   bool   `json:"tooLarge"`
		// StoredTooLarge: only ApplyMarkdownUnread says it, of the stored document alone.
		StoredTooLarge bool `json:"storedTooLarge"`
	}
	if err := json.Unmarshal([]byte(out), &res); err != nil {
		return Applied{}, fmt.Errorf("document answer: %w", err)
	}
	switch {
	case res.Problem != "":
		return Applied{}, &MarkdownError{res.Problem}
	case res.Unreadable:
		return Applied{}, ErrDocumentUnreadable
	case res.StoredTooLarge:
		return Applied{}, ErrHistoryTooLarge
	case res.TooLarge:
		return Applied{}, ErrResultTooLarge
	}
	return res.Applied, nil
}

// Edited is what the edits of passages make of a document: the change, and the Markdown it
// reads as after it.
type Edited struct {
	Applied
	// Markdown is the document as AgentDocument reads it once the change is stored.
	Markdown string `json:"markdown"`
}

// ErrNoDocument: there is no text in the document for an edit to quote.
var ErrNoDocument = errors.New("the document has no text")

// EditDocument changes passages of the Markdown the document in updates reads as, and leaves
// the rest as it is stored, or refuses (a *NotKeptError). The document is opened once, in one
// call: it is read, the edits are made on the text (ReplaceOnce), the text that results is
// joined to it and what it reads as then comes back. limit bounds the text on the way, in
// bytes; at the end it is the text of a write, within MaxMarkdown. It is all or nothing:
// ErrNoDocument, an *EditRefusal, ErrMarkdownTooLarge (the reading), a *NotKeptError, or what
// ApplyMarkdown refuses.
func (e *Engine) EditDocument(ctx context.Context, updates [][]byte, edits []Edit, limit int) (Edited, error) {
	list, err := json.Marshal(edits)
	if err != nil {
		return Edited{}, err
	}
	out, err := e.document(ctx, "drawEditDocument", updates, string(list), strconv.Itoa(limit))
	if err != nil {
		return Edited{}, err
	}
	var res struct {
		Edited
		Problem      string       `json:"problem"`
		Unreadable   bool         `json:"unreadable"`
		TooLarge     bool         `json:"tooLarge"`
		Unkept       string       `json:"unkept"`
		ReadTooLarge bool         `json:"readTooLarge"`
		Empty        bool         `json:"empty"`
		Over         bool         `json:"over"`
		Refused      *EditRefusal `json:"refused"`
	}
	if err := json.Unmarshal([]byte(out), &res); err != nil {
		return Edited{}, fmt.Errorf("document answer: %w", err)
	}
	switch {
	case res.Unreadable:
		return Edited{}, ErrDocumentUnreadable
	case res.ReadTooLarge:
		return Edited{}, ErrMarkdownTooLarge
	case res.Empty:
		return Edited{}, ErrNoDocument
	case res.Refused != nil:
		return Edited{}, res.Refused
	case res.Over:
		return Edited{}, ErrMarkdownOverLimit
	case res.Problem != "":
		return Edited{}, &MarkdownError{res.Problem}
	case res.TooLarge:
		return Edited{}, ErrResultTooLarge
	case res.Unkept != "":
		return Edited{}, &NotKeptError{res.Unkept}
	}
	return res.Edited, nil
}

// document calls fn with the text arguments and then each of the updates.
func (e *Engine) document(ctx context.Context, fn string, updates [][]byte, text ...string) (string, error) {
	size := 0
	// No capacity worked out from the two lengths: the sum is what a scanner sees overflowing.
	var args []any
	for _, t := range text {
		args = append(args, t)
	}
	for _, u := range updates {
		size += len(u)
		args = append(args, u)
	}
	if size > MaxDocument {
		return "", ErrDocumentTooLarge
	}
	return e.call(ctx, fn, args...)
}
