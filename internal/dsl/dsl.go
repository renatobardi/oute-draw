// Package dsl runs the diagram language on the server. The language only exists in
// TypeScript (web/src/dsl); this package executes that same code, bundled by
// web/vite.agent.config.ts, in an embedded JavaScript interpreter.
//
// Each call gets a fresh interpreter with no access to files, network or
// environment, a deadline, and one of a few slots. The interpreter runs in a process of its
// own, with a memory ceiling (child.go): code that allocates without end takes only that
// process with it.
package dsl

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/dop251/goja"
)

const (
	// MaxSource is the language's own ceiling (DSL_LIMITS.source), in UTF-16 units there
	// and in bytes here: a rough first gate, the parser has the last word.
	MaxSource = 80_000
	// DefaultTimeout covers ordinary diagrams. Some well inside the language's limits
	// (about 300 nodes) take longer in the interpreter, mostly in the layout engine,
	// and are refused with ErrTimeout.
	DefaultTimeout = 20 * time.Second
	// DefaultSlots is how many diagrams are laid out at the same time.
	DefaultSlots = 2
	// maxWait is how long a call waits for a slot before being told to come back.
	maxWait = 5 * time.Second

	maxCallStack = 4_000

	// keepPart of keepOf is the part of the deadline by which Apply has to be done keeping what
	// was put by hand; the rest is for writing the answer.
	keepPart, keepOf = 19, 20

	// FrameMaxNodes and FrameMaxEdges are the AI's budget for one frame (web/src/dsl/frames.ts).
	FrameMaxNodes = 9
	FrameMaxEdges = 12

	// SequenceMaxNodes and SequenceMaxEdges are the AI's budget for a sequence diagram: participants
	// and messages (web/src/dsl/frames.ts).
	SequenceMaxNodes = 7
	SequenceMaxEdges = 20

	// KindSequence is Checked.Kind and Outline.Kind of a sequence diagram: the code starts with `sequencia`.
	KindSequence = "sequence"
	// KindSwimlane is the Kind of a swimlane (#439): the code starts with `raia`. The AI of the app and the edit
	// by operations do not take it yet.
	KindSwimlane = "swimlane"
	// KindTable is the Kind of a table (#440), entities with relations or a plain one: the code starts with
	// `tabela`. The AI of the app and the edit by operations do not take it yet.
	KindTable = "table"
	// KindGrid is the Kind of a grid (#441), cards in columns and rows: the code starts with `grade`. The AI of the
	// app and the edit by operations do not take it yet.
	KindGrid = "grid"
)

var (
	// ErrUnavailable: the binary was built without the bundle.
	ErrUnavailable = errors.New("diagram language not built")
	// ErrBusy: every slot stayed taken.
	ErrBusy = errors.New("too many diagrams being laid out")
	// ErrTimeout: the diagram took longer than allowed.
	ErrTimeout = errors.New("diagram took too long to lay out")
	// ErrTooHeavy: the diagram asked for more memory than allowed. It is an ErrTimeout too:
	// for the caller both mean "make it smaller".
	ErrTooHeavy = fmt.Errorf("over the memory allowed: %w", ErrTimeout)
)

// Problem is one thing wrong with the code, at a position in it.
type Problem struct {
	Line    int    `json:"line"`
	Column  int    `json:"column"`
	Message string `json:"message"`
}

// InvalidError is code that does not parse.
type InvalidError struct{ Problems []Problem }

func (e *InvalidError) Error() string {
	var b strings.Builder
	b.WriteString("invalid diagram code")
	for _, p := range e.Problems {
		fmt.Fprintf(&b, "\n%d:%d: %s", p.Line, p.Column, p.Message)
	}
	return b.String()
}

// TeamIcon is an icon of the team's library, which the code may name. The language
// only needs to know that it exists: the picture is filled in by the caller, into the
// File named for Slug and Hash, which comes back without data.
type TeamIcon struct {
	Slug string `json:"slug"`
	Name string `json:"name"`
	Hash string `json:"hash"`
}

// File is an image the diagram uses.
type File struct {
	ID       string `json:"id"`
	MimeType string `json:"mimeType"`
	DataURL  string `json:"dataURL"`
}

// Data decodes the file's content.
func (f File) Data() ([]byte, error) {
	b64, ok := strings.CutPrefix(f.DataURL, "data:"+f.MimeType+";base64,")
	if !ok {
		return nil, errors.New("not a base64 data URL")
	}
	return base64.StdEncoding.DecodeString(b64)
}

// Result is a diagram ready to be merged into a drawing.
type Result struct {
	Code     string            `json:"code"`
	Warnings []Problem         `json:"warnings"`
	Elements []json.RawMessage `json:"elements"`
	Files    []File            `json:"files"`
}

// Engine runs the language. It is safe for concurrent use.
type Engine struct {
	script  []byte
	timeout time.Duration
	wait    time.Duration
	slots   chan struct{}
	memory  uint64

	// idle are the processes with the script loaded that no call is using (child.go).
	mu   sync.Mutex
	idle []*worker
}

// New returns an engine for the bundled script; nil makes every call ErrUnavailable.
func New(script []byte, slots int, timeout time.Duration) *Engine {
	return &Engine{script: script, timeout: timeout, wait: maxWait, memory: memoryCeiling, slots: make(chan struct{}, slots)}
}

// Apply lays the code out and returns what changes in a drawing that has these
// elements (`.excalidraw` shape). Elements that did not come from code are kept.
func (e *Engine) Apply(ctx context.Context, source string, elements []json.RawMessage) (Result, error) {
	return e.ApplyWith(ctx, source, elements, nil, nil)
}

// ApplyWith is Apply for code that may also name the team's icons. style is the team's style (JSON)
// the drawing follows, nil for none: it does not paint what comes out, it only tells the colours of
// the style from the ones someone put by hand, which stay.
func (e *Engine) ApplyWith(ctx context.Context, source string, elements []json.RawMessage, team []TeamIcon, style json.RawMessage) (Result, error) {
	if team == nil {
		team = []TeamIcon{}
	}
	icons, _ := json.Marshal(team)
	// Keeping what is by hand comes after the layout and must not cost the answer: when it would
	// not end by this part of the deadline, the diagram goes out without it, with a warning.
	keep, err := json.Marshal(struct {
		Team   json.RawMessage `json:"team,omitempty"`
		Within int64           `json:"within"`
	}{style, (e.timeout * keepPart / keepOf).Milliseconds()})
	if err != nil {
		return Result{}, err
	}
	var res struct {
		Result
		OK     bool      `json:"ok"`
		Errors []Problem `json:"errors"`
	}
	if len(source) > MaxSource {
		return Result{}, &InvalidError{[]Problem{{Line: 1, Column: 1, Message: "Código grande demais."}}}
	}
	out, err := e.call(ctx, "drawApply", source, list(elements), string(icons), string(keep))
	if err != nil {
		return Result{}, err
	}
	if err := json.Unmarshal([]byte(out), &res); err != nil {
		return Result{}, fmt.Errorf("diagram language answer: %w", err)
	}
	if !res.OK {
		return Result{}, &InvalidError{res.Errors}
	}
	return res.Result, nil
}

// Frame is how much one frame of a diagram holds: a top-level group with all that is
// inside it, or the nodes outside any group.
type Frame struct {
	Name  string `json:"name"`
	Nodes int    `json:"nodes"`
	Edges int    `json:"edges"`
}

// Checked is code that parses: its frames, and what is over the AI's budget of them.
type Checked struct {
	Frames     []Frame  `json:"frames"`
	OverBudget []string `json:"overBudget"`
	// Kind is KindSequence for a sequence diagram, KindSwimlane for a swimlane, KindTable for a table, KindGrid for a grid, "" for any other.
	Kind string `json:"kind,omitempty"`
}

// Check reads the code without laying it out, which makes it cheap: the language's own
// parser has the last word on what is valid. Code that does not parse is an *InvalidError.
func (e *Engine) Check(ctx context.Context, source string) (Checked, error) {
	if len(source) > MaxSource {
		return Checked{}, &InvalidError{[]Problem{{Line: 1, Column: 1, Message: "Código grande demais."}}}
	}
	out, err := e.call(ctx, "drawCheck", source)
	if err != nil {
		return Checked{}, err
	}
	var res struct {
		Checked
		OK     bool      `json:"ok"`
		Errors []Problem `json:"errors"`
	}
	if err := json.Unmarshal([]byte(out), &res); err != nil {
		return Checked{}, fmt.Errorf("diagram language answer: %w", err)
	}
	if !res.OK {
		return Checked{}, &InvalidError{res.Errors}
	}
	return res.Checked, nil
}

// Outline is what the model needs to name things in a diagram: the nodes, the groups (with
// the key the operations use) and the connections.
type Outline struct {
	// Kind is KindSequence for a sequence diagram, KindSwimlane for a swimlane, KindTable for a table, KindGrid for a grid, "" for any other. In a
	// sequence the connections are the messages, in order: the position of one in Edges (from 1) is the order of the message.
	Kind   string         `json:"kind,omitempty"`
	Nodes  []OutlineNode  `json:"nodes"`
	Groups []OutlineGroup `json:"groups"`
	Edges  []OutlineEdge  `json:"edges"`
	// Notes are the texts of the notes; the one of a node or a group goes out with it.
	Notes []string `json:"notes"`
}

// OutlineNode is one node. Caption, Role, Icon and Shape are "" when the code does not write them.
type OutlineNode struct {
	ID      string  `json:"id"`
	Label   string  `json:"label"`
	Group   *string `json:"group"`
	Caption string  `json:"caption"`
	Role    string  `json:"role"`
	Icon    string  `json:"icon"`
	Shape   string  `json:"shape"`
}

// OutlineGroup is one group, with the key the operations use.
type OutlineGroup struct {
	Key    string  `json:"key"`
	Name   string  `json:"name"`
	Parent *string `json:"parent"`
	Role   string  `json:"role"`
}

// OutlineEdge is one connection.
type OutlineEdge struct {
	From  string `json:"from"`
	To    string `json:"to"`
	Async bool   `json:"async"`
	Label string `json:"label"`
}

// OutlineOf reads the code without laying it out. Code that does not parse is an *InvalidError.
func (e *Engine) OutlineOf(ctx context.Context, source string) (Outline, error) {
	if len(source) > MaxSource {
		return Outline{}, &InvalidError{[]Problem{{Line: 1, Column: 1, Message: "Código grande demais."}}}
	}
	out, err := e.call(ctx, "drawOutline", source)
	if err != nil {
		return Outline{}, err
	}
	var res struct {
		Outline
		OK     bool      `json:"ok"`
		Errors []Problem `json:"errors"`
	}
	if err := json.Unmarshal([]byte(out), &res); err != nil {
		return Outline{}, fmt.Errorf("diagram language answer: %w", err)
	}
	if !res.OK {
		return Outline{}, &InvalidError{res.Errors}
	}
	return res.Outline, nil
}

// PreviewItem is one thing an edit adds, changes or removes, as the screen shows it.
type PreviewItem struct {
	Kind string   `json:"kind"`
	ID   string   `json:"id"`
	Text string   `json:"text"`
	What []string `json:"what,omitempty"`
}

// Preview is what an edit does: what comes in, what changes and what goes out.
type Preview struct {
	Added   []PreviewItem `json:"added"`
	Changed []PreviewItem `json:"changed"`
	Removed []PreviewItem `json:"removed"`
}

// EditError is an edit the language refuses: unknown id, malformed operation, a frame over
// the budget. Each line says what is wrong; the model is told them in the second try.
type EditError struct{ Problems []string }

func (e *EditError) Error() string { return "invalid edit: " + strings.Join(e.Problems, "; ") }

// Edit applies the operations the model returned (JSON text) to the code, and returns the new
// code and the preview. Nothing is applied halfway: the first operation that does not hold
// refuses all of them, with an *EditError. A frame over the AI's budget is refused too.
func (e *Engine) Edit(ctx context.Context, source, opsJSON string) (string, Preview, error) {
	return e.edit(ctx, "drawEdit", source, opsJSON)
}

// EditFree is Edit for an agent outside the app: the budget of a frame (9 nodes, 12
// connections) is the AI's own rule and does not apply; the ceilings of the language do.
func (e *Engine) EditFree(ctx context.Context, source, opsJSON string) (string, Preview, error) {
	return e.edit(ctx, "drawEditFree", source, opsJSON)
}

func (e *Engine) edit(ctx context.Context, fn, source, opsJSON string) (string, Preview, error) {
	if len(source) > MaxSource || len(opsJSON) > MaxSource {
		return "", Preview{}, &EditError{[]string{"Código grande demais."}}
	}
	out, err := e.call(ctx, fn, source, opsJSON)
	if err != nil {
		return "", Preview{}, err
	}
	var res struct {
		OK      bool     `json:"ok"`
		Errors  []string `json:"errors"`
		Code    string   `json:"code"`
		Preview Preview  `json:"preview"`
	}
	if err := json.Unmarshal([]byte(out), &res); err != nil {
		return "", Preview{}, fmt.Errorf("diagram language answer: %w", err)
	}
	if !res.OK {
		return "", Preview{}, &EditError{res.Errors}
	}
	return res.Code, res.Preview, nil
}

// Code returns the code of the diagram in a drawing, "" when it has none.
func (e *Engine) Code(ctx context.Context, elements []json.RawMessage) (string, error) {
	return e.CodeWith(ctx, elements, nil)
}

// CodeWith is Code for a drawing that may use the team's icons: the code kept in it only
// reads back as written if the language knows them, and otherwise comes out rewritten.
func (e *Engine) CodeWith(ctx context.Context, elements []json.RawMessage, team []TeamIcon) (string, error) {
	if team == nil {
		team = []TeamIcon{}
	}
	icons, _ := json.Marshal(team)
	return e.call(ctx, "drawCode", list(elements), string(icons))
}

func list(elements []json.RawMessage) string {
	if elements == nil {
		return "[]"
	}
	b, _ := json.Marshal(elements)
	return string(b)
}

// call runs one global function of the bundle with text (or bytes) arguments and returns its
// text answer, awaiting it when it is a promise.
func (e *Engine) call(ctx context.Context, name string, args ...any) (string, error) {
	if len(e.script) == 0 {
		return "", ErrUnavailable
	}
	wait := time.NewTimer(e.wait)
	defer wait.Stop()
	select {
	case e.slots <- struct{}{}:
	case <-wait.C:
		return "", ErrBusy
	case <-ctx.Done():
		return "", ctx.Err()
	}
	defer func() { <-e.slots }()

	out, err := e.run(ctx, name, args)
	switch {
	case ctx.Err() != nil:
		return "", ctx.Err()
	case err != nil && !errors.Is(err, ErrTimeout):
		return "", fmt.Errorf("diagram language: %w", err)
	}
	return out, err
}

// run is one call, inside the process of the interpreter.
func run(prog *goja.Program, name string, args []any) (string, error) {
	vm := goja.New()
	vm.SetMaxCallStackSize(maxCallStack)
	tasks := host(vm)
	if _, err := vm.RunProgram(prog); err != nil {
		return "", err
	}
	fn, ok := goja.AssertFunction(vm.Get(name))
	if !ok {
		return "", fmt.Errorf("no %s", name)
	}
	values := make([]goja.Value, len(args))
	for i, a := range args {
		if b, ok := a.([]byte); ok {
			a = vm.NewArrayBuffer(b)
		}
		values[i] = vm.ToValue(a)
	}
	v, err := fn(goja.Undefined(), values...)
	if err != nil {
		return "", err
	}
	if err := tasks.drain(); err != nil {
		return "", err
	}
	if p, ok := v.Export().(*goja.Promise); ok {
		switch p.State() {
		case goja.PromiseStateFulfilled:
			v = p.Result()
		case goja.PromiseStateRejected:
			return "", errors.New(p.Result().String())
		default:
			return "", errors.New("never answered")
		}
	}
	return v.String(), nil
}

// timers is the queue behind setTimeout: delays are ignored, order is kept.
type timers struct{ queue []goja.Callable }

func (t *timers) drain() error {
	for len(t.queue) > 0 {
		next := t.queue[0]
		t.queue = t.queue[1:]
		if _, err := next(goja.Undefined()); err != nil {
			return err
		}
	}
	return nil
}

// host defines the few globals of a browser that the bundle touches.
func host(vm *goja.Runtime) *timers {
	t := &timers{}
	nothing := func(goja.FunctionCall) goja.Value { return goja.Undefined() }
	_ = vm.Set("global", vm.GlobalObject())
	_ = vm.Set("setTimeout", func(c goja.FunctionCall) goja.Value {
		if fn, ok := goja.AssertFunction(c.Argument(0)); ok {
			t.queue = append(t.queue, fn)
		}
		return vm.ToValue(0)
	})
	_ = vm.Set("clearTimeout", nothing)
	_ = vm.Set("btoa", func(s string) string {
		b := make([]byte, 0, len(s))
		for _, r := range s {
			if r > 0xff {
				panic(vm.NewTypeError("btoa: character out of range"))
			}
			b = append(b, byte(r))
		}
		return base64.StdEncoding.EncodeToString(b)
	})
	// The edits of a document's Markdown are made here, by the code that makes those of a
	// drawing's code: the script reads the document, gives the text and stores what comes back.
	_ = vm.Set("drawReplaceOnce", func(text, edits string, limit int) goja.Value {
		return vm.ToValue(replaceForScript(text, edits, limit))
	})
	console := vm.NewObject()
	for _, level := range []string{"log", "info", "warn", "error", "debug"} {
		_ = console.Set(level, nothing)
	}
	_ = vm.Set("console", console)
	return t
}
