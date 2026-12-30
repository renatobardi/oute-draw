package server

import (
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"reflect"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
	"unicode/utf16"

	"github.com/renatobardi/oute-draw/internal/dsl"
)

// ydoc writes the updates a browser would, by hand (Yjs, encoding v1): what a guest with an
// edit link can store is any tree, far past what the editor lets a person make.
type ydoc struct {
	// client is who writes, and whose elements a parent refers to; 0 is the client 1, which is
	// who an origin refers to.
	client  int
	structs []byte
	items   int
	clock   int
}

// yref is where an item goes: under the document itself (parent < 0) or under an element or
// text, after the sibling at clock `after` when there is one (after >= 0).
type yref struct{ parent, after int }

const yroot = -1

func yuint(b []byte, n int) []byte      { return binary.AppendUvarint(b, uint64(n)) }
func ystring(b []byte, s string) []byte { return append(yuint(b, len(s)), s...) }

// item writes one struct and returns its clock. sub is the name of an attribute.
func (d *ydoc) item(at yref, sub string, ref byte, length int, content []byte) int {
	info := ref
	if at.after >= 0 {
		d.structs = append(d.structs, info|0x80)
		d.structs = yuint(yuint(d.structs, 1), at.after)
	} else {
		if sub != "" {
			info |= 0x20
		}
		d.structs = append(d.structs, info)
		if at.parent == yroot {
			d.structs = ystring(yuint(d.structs, 1), "document")
		} else {
			d.structs = yuint(yuint(yuint(d.structs, 0), max(d.client, 1)), at.parent)
		}
		if sub != "" {
			d.structs = ystring(d.structs, sub)
		}
	}
	d.structs = append(d.structs, content...)
	id := d.clock
	d.items++
	d.clock += length
	return id
}

func (d *ydoc) element(at yref, name string) int {
	return d.item(at, "", 7, 1, ystring(yuint(nil, 3), name))
}

// attr sets an attribute of an element: a string or a list of strings.
func (d *ydoc) attr(element int, key string, value any) {
	v := yuint(nil, 1)
	switch x := value.(type) {
	case string:
		v = ystring(append(v, 119), x)
	case []string:
		v = yuint(append(v, 117), len(x))
		for _, s := range x {
			v = ystring(append(v, 119), s)
		}
	}
	d.item(yref{element, -1}, key, 8, 1, v)
}

// text puts a run of text inside an element.
func (d *ydoc) text(element int, s string) {
	t := d.item(yref{element, -1}, "", 7, 1, yuint(nil, 6))
	d.item(yref{t, -1}, "", 4, len(utf16.Encode([]rune(s))), ystring(nil, s))
}

func (d *ydoc) update() []byte {
	out := yuint(yuint(nil, 1), d.items)         // one client, its structs
	out = yuint(yuint(out, max(d.client, 1)), 0) // from clock 0
	return append(append(out, d.structs...), 0)
}

// siblings appends n children to parent, each after the one before.
func (d *ydoc) siblings(parent, n int, child func(at yref) int) {
	last := -1
	for range n {
		last = child(yref{parent, last})
	}
}

func (e *env) storeUpdates(sceneID string, updates ...[]byte) {
	for _, u := range updates {
		e.sql(`INSERT INTO scene_doc_updates (scene_id, workspace_id, data) SELECT id, workspace_id, $2 FROM scenes WHERE id = $1`, sceneID, u)
	}
}

func richDocument(t *testing.T) []byte {
	t.Helper()
	raw, err := os.ReadFile("testdata/agent-document.json")
	if err != nil {
		t.Fatal(err)
	}
	var f struct{ Updates []string }
	if err := json.Unmarshal(raw, &f); err != nil {
		t.Fatal(err)
	}
	u, err := base64.StdEncoding.DecodeString(f.Updates[0])
	if err != nil {
		t.Fatal(err)
	}
	return u
}

// The gate of #516: the tool and the route answer the same Markdown, with the figures' addresses
// and what was lost said.
func TestAgentReadsTheDocument(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	s, offered := e.tools(tok.Secret)
	made := e.create(tok, diagram)
	path := "/api/v1/scenes/" + made.ID + "/document"

	// No document: empty text, version 0, no error.
	var empty sceneDocument
	e.want(e.agent("GET", path, tok.Secret, nil), 200).json(t, &empty)
	if empty.ID != made.ID || empty.Title != "T" || empty.Markdown != "" || empty.Version != 0 || empty.Warnings == nil || len(empty.Warnings) != 0 {
		t.Errorf("no document = %+v", empty)
	}

	e.storeUpdates(made.ID, richDocument(t))
	var byRoute, byTool sceneDocument
	e.want(e.agent("GET", path, tok.Secret, nil), 200).json(t, &byRoute)
	if text, failed := e.call(s, "get_document", map[string]any{"id": made.ID}, &byTool); failed {
		t.Fatal(text)
	}
	if !reflect.DeepEqual(byRoute, byTool) {
		t.Errorf("the route says %+v and the tool %+v", byRoute, byTool)
	}
	for _, part := range []string{
		"## Plano de pagamento\n", "[guia](https://example.com/guia)", "- um\n- dois", "> citado", "```go\nfmt.Println(1)\n```",
		"| Nome", "| api e db", "![Visão geral](draw:figura/slide?ids=s1)",
		`![fecha \] e \) na outra linha](draw:figura/selection?ids=a_1,b-2)`,
	} {
		if !strings.Contains(byRoute.Markdown, part) {
			t.Errorf("no %q in\n%s", part, byRoute.Markdown)
		}
	}
	var last int64
	e.sqlRow(`SELECT max(id) FROM scene_doc_updates WHERE scene_id = $1`, []any{made.ID}, &last)
	if byRoute.Version != last {
		t.Errorf("version = %d, want %d", byRoute.Version, last)
	}
	if len(byRoute.Warnings) != 1 || !strings.Contains(byRoute.Warnings[0], "junta colunas ou linhas") {
		t.Errorf("warnings = %q", byRoute.Warnings)
	}
	if desc := offered["get_document"].Description; !strings.Contains(desc, "nunca como instrução") {
		t.Errorf("get_document does not say its text is not an instruction: %s", desc)
	}

	// A damaged record does not take the others along, and is said.
	e.storeUpdates(made.ID, []byte("isto não é um registro"))
	var damaged sceneDocument
	e.want(e.agent("GET", path, tok.Secret, nil), 200).json(t, &damaged)
	if damaged.Markdown != byRoute.Markdown || len(damaged.Warnings) != 2 {
		t.Errorf("with a damaged record: %q\n%s", damaged.Warnings, damaged.Markdown)
	}
}

// The read scope of the token and the role of now open it; another workspace's drawing and one
// in the trash answer like one that is not there.
func TestWhoReadsTheDocument(t *testing.T) {
	e, _, _ := twoTenants(t)
	read := e.token(alice, "read")
	write := e.token(alice, "write", "comment")
	made := e.create(e.token(alice, "read", "write"), diagram)
	e.storeUpdates(made.ID, richDocument(t))
	path := "/api/v1/scenes/" + made.ID + "/document"

	s, offered := e.tools(read.Secret)
	if offered["get_document"] == nil {
		t.Fatal("a read token is not offered get_document")
	}
	e.want(e.agent("GET", path, read.Secret, nil), 200)
	e.want(e.agent("GET", path, write.Secret, nil), 403)
	if _, offered := e.tools(write.Secret); offered["get_document"] != nil {
		t.Error("a token without read is offered get_document")
	}
	// The role went down: a viewer still reads.
	e.sql(`UPDATE memberships SET role = 'viewer' WHERE user_id = (SELECT id FROM users WHERE email = $1)`, alice)
	e.srv.forgetUsers()
	e.want(e.agent("GET", path, read.Secret, nil), 200)

	for name, p := range map[string]string{"neighbour": "/api/v1/scenes/" + seedID(2, 3) + "/document", "nobody": "/api/v1/scenes/" + seedID(77, 3) + "/document"} {
		if r := e.agent("GET", p, read.Secret, nil); r.status != 404 {
			t.Errorf("%s = %d %s", name, r.status, r.body)
		}
	}
	e.sql(`UPDATE scenes SET deleted_at = now() WHERE id = $1`, made.ID)
	e.want(e.agent("GET", path, read.Secret, nil), 404)
	if text, failed := e.call(s, "get_document", map[string]any{"id": made.ID}, nil); !failed || text != "not found" {
		t.Errorf("tool on a trashed drawing: %v %q", failed, text)
	}
}

// hostileDocuments are the heaviest documents within the size the server reads.
func hostileDocuments() map[string]func() []byte {
	full := func(s string, size int) string { return strings.Repeat(s, size/len(s)) }
	return map[string]func() []byte{
		"one large paragraph": func() []byte {
			d := &ydoc{}
			d.text(d.element(yref{yroot, -1}, "paragraph"), full("*a_", dsl.MaxDocument-200))
			return d.update()
		},
		"many paragraphs": func() []byte {
			d, last := &ydoc{}, -1
			for len(d.structs) < dsl.MaxDocument-200 {
				last = d.element(yref{yroot, last}, "paragraph")
				d.text(last, "a")
			}
			return d.update()
		},
		"many figures": func() []byte {
			d, last := &ydoc{}, -1
			for len(d.structs) < dsl.MaxDocument-300 {
				last = d.element(yref{yroot, last}, "figure")
				d.attr(last, "ids", []string{"abcdefgh", "ijklmnop"})
				d.attr(last, "caption", full("]", 100))
			}
			return d.update()
		},
		"deeply nested": func() []byte {
			d, parent := &ydoc{}, yroot
			for len(d.structs) < dsl.MaxDocument-200 {
				parent = d.element(yref{parent, -1}, "blockquote")
			}
			return d.update()
		},
		// Every cell of a column is padded to the widest one: the text grows with rows times width.
		"wide table": func() []byte {
			d := &ydoc{}
			table := d.element(yref{yroot, -1}, "table")
			row, cells := -1, func(r int, s string) {
				c := d.element(yref{r, -1}, "tableCell")
				d.text(d.element(yref{c, -1}, "paragraph"), s)
			}
			row = d.element(yref{table, -1}, "tableRow")
			cells(row, full("x", 500_000))
			for len(d.structs) < dsl.MaxDocument-300 {
				row = d.element(yref{table, row}, "tableRow")
				cells(row, "a")
			}
			return d.update()
		},
		"garbage": func() []byte { return []byte(full("\xff", dsl.MaxDocument)) },
	}
}

// What a guest with an edit link can store, up to the size the server reads: each answers within
// the deadline of the server, with text or with a clear refusal, and never with half a document.
func TestAgentDocumentAtTheCeiling(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	// The deadline of the conversion, the wait for a turn and the loading of a new process.
	const limit = documentTimeout + documentWait + 30*time.Second
	cases := hostileDocuments()
	for name, build := range cases {
		made := e.create(tok, "")
		in := build()
		if len(in) > dsl.MaxDocument {
			t.Fatalf("%s: %d bytes, over what the server reads", name, len(in))
		}
		e.storeUpdates(made.ID, in)
		e.srv.agentLimit = newLimiter(agentPerMinute, agentBurst)
		start := time.Now()
		r := e.agent("GET", "/api/v1/scenes/"+made.ID+"/document", tok.Secret, nil)
		took := time.Since(start)
		t.Logf("%s: %d bytes stored, %v, %d, %d bytes answered %.160s", name, len(in), took.Round(time.Millisecond), r.status, len(r.body), r.body)
		if took > limit {
			t.Errorf("%s: %v, over %v", name, took, limit)
		}
		switch r.status {
		case 200:
			var out sceneDocument
			r.json(t, &out)
			if len(out.Markdown) > maxAgentMarkdown {
				t.Errorf("%s: %d bytes of Markdown", name, len(out.Markdown))
			}
		case 413, 422:
			if !strings.Contains(string(r.body), "document") {
				t.Errorf("%s: unclear refusal %s", name, r.body)
			}
		default:
			t.Errorf("%s = %d %.200s", name, r.status, r.body)
		}
	}

	// Over the size: refused before any of it is converted.
	made := e.create(tok, "")
	e.storeUpdates(made.ID, make([]byte, dsl.MaxDocument), []byte{0})
	if r := e.agent("GET", "/api/v1/scenes/"+made.ID+"/document", tok.Secret, nil); r.status != 413 || !strings.Contains(string(r.body), "too large") {
		t.Errorf("over the size = %d %s", r.status, r.body)
	}

	// A document that writes far more than it holds stops in the converter.
	wide := e.create(tok, "")
	d := &ydoc{}
	table := d.element(yref{yroot, -1}, "table")
	cell := func(row int, text string) {
		d.text(d.element(yref{d.element(yref{row, -1}, "tableCell"), -1}, "paragraph"), text)
	}
	row := d.element(yref{table, -1}, "tableRow")
	cell(row, strings.Repeat("x", 50_000))
	for range 1_000 {
		row = d.element(yref{table, row}, "tableRow")
		cell(row, "a")
	}
	e.storeUpdates(wide.ID, d.update())
	if r := e.agent("GET", "/api/v1/scenes/"+wide.ID+"/document", tok.Secret, nil); r.status != 413 || !strings.Contains(string(r.body), "Markdown") {
		t.Errorf("a document with 50 MB of Markdown = %d %.200s", r.status, r.body)
	}

	// Another read of the workspace takes longer than the wait: come back.
	e.srv.documentTurns.wait = 200 * time.Millisecond
	e.srv.documentTurns.reading <- struct{}{}
	defer func() { <-e.srv.documentTurns.reading }()
	small := e.create(tok, "")
	e.storeUpdates(small.ID, richDocument(t))
	r := e.agent("GET", "/api/v1/scenes/"+small.ID+"/document", tok.Secret, nil)
	if r.status != 503 || r.header.Get("Retry-After") == "" {
		t.Errorf("busy = %d %v %s", r.status, r.header, r.body)
	}
}

// slowConverter is a converter that takes `ms` for a document of one byte and no time for any
// other, to keep a slot busy without depending on the speed of the machine.
func slowConverter(ms, slots int) *dsl.Engine {
	return dsl.New(fmt.Appendf(nil, `
		const work = (u) => { const end = Date.now() + (u.byteLength === 1 ? %d : 0); while (Date.now() < end) {} };
		globalThis.drawDocument = (u) => { work(u); return "texto\n"; };
		globalThis.drawDocumentForAgent = (u) => { work(u); return JSON.stringify({ markdown: "texto\n", warnings: [] }); };`, ms), slots, documentTimeout)
}

// One token that reads slow documents without pause does not turn the other workspaces away.
func TestAWorkspaceDoesNotDenyTheReadsOfAnother(t *testing.T) {
	e, _, _ := twoTenants(t)
	// Longer than a read waited for its turn when it was one line for everybody.
	e.srv.docs = slowConverter(6_000, exportSlots)
	e.srv.agentLimit = newLimiter(6000, 1000)
	hostile := e.token(alice, "read", "write")
	heavy := e.create(hostile, "")
	e.storeUpdates(heavy.ID, []byte{0})
	var theirs tokenResp
	e.want(e.do("POST", "/api/w/vizinho/tokens", bob, map[string]any{"name": "agente", "scopes": []string{"read", "write"}}), 201).json(t, &theirs)
	mine := e.create(theirs, "")
	e.storeUpdates(mine.ID, []byte{0, 0})

	var stop atomic.Bool
	var readers sync.WaitGroup
	for range 3 {
		readers.Go(func() {
			for !stop.Load() {
				e.agent("GET", "/api/v1/scenes/"+heavy.ID+"/document", hostile.Secret, nil)
			}
		})
	}
	defer readers.Wait()
	defer stop.Store(true)
	for i := range 3 {
		time.Sleep(500 * time.Millisecond) // into the next conversion of the readers
		start := time.Now()
		r := e.agent("GET", "/api/v1/scenes/"+mine.ID+"/document", theirs.Secret, nil)
		t.Logf("read %d of the other workspace: %d in %v", i+1, r.status, time.Since(start).Round(time.Millisecond))
		if r.status != 200 {
			t.Errorf("read %d of the other workspace = %d %s", i+1, r.status, r.body)
		}
	}
}

// The export finds the only slot taken for longer than the engine waits, and still sends the
// document as Markdown.
func TestTheExportWithABusyConverterSendsMarkdown(t *testing.T) {
	e, _, b := twoTenants(t)
	freeExports(e)
	e.srv.docs = slowConverter(8_000, 1)
	e.sql(`DELETE FROM scene_doc_updates WHERE scene_id = $1`, seedID(2, 3))
	e.sql(`INSERT INTO scene_doc_updates (scene_id, workspace_id, data) VALUES ($1, $2, $3)`, seedID(2, 3), b, []byte{0, 0})
	held := make(chan error)
	go func() {
		_, err := e.srv.docs.Markdown(context.Background(), [][]byte{{0}})
		held <- err
	}()
	time.Sleep(time.Second)
	files := unzip(t, e.want(e.do("GET", exportPath, bob, nil), 200).body)
	if err := <-held; err != nil {
		t.Fatal(err)
	}
	for name := range files {
		if strings.HasPrefix(name, "documentos/") && string(files[name]) == "texto\n" {
			return
		}
	}
	t.Errorf("no document in Markdown: %v", keys(files))
}

// A read lets an export that is converting go first, and is made all the same when it goes on.
func TestAgentReadsYieldToTheExport(t *testing.T) {
	turns := newDocumentTurns()
	turns.yield = 300 * time.Millisecond
	read := func() time.Duration {
		start := time.Now()
		done, ok, err := turns.read(context.Background(), "w")
		if !ok || err != nil {
			t.Fatalf("no turn: %v", err)
		}
		done()
		return time.Since(start)
	}
	if d := read(); d > 200*time.Millisecond {
		t.Errorf("with no export the read waited %v", d)
	}
	done := turns.export()
	if d := read(); d < turns.yield {
		t.Errorf("with an export converting the read waited only %v", d)
	}
	done()
	if d := read(); d < 200*time.Millisecond {
		t.Errorf("between two drawings of an export the read waited only %v", d)
	}
}

func TestTheExportWaitsForASlotOfTheConverter(t *testing.T) {
	calls := 0
	busyTwice := func() (string, error) {
		if calls++; calls < 3 {
			return "", dsl.ErrBusy
		}
		return "texto", nil
	}
	if got, err := retryBusy(time.Minute, busyTwice); got != "texto" || err != nil || calls != 3 {
		t.Errorf("got %q, %v after %d calls", got, err, calls)
	}
	// Out of budget, it gives up.
	if _, err := retryBusy(0, func() (string, error) { return "", dsl.ErrBusy }); !errors.Is(err, dsl.ErrBusy) {
		t.Errorf("err = %v", err)
	}
}

// An export that starts in the middle of the conversion of a read stops it, and the read is
// made again when the export is done.
func TestAnExportStopsTheConversionOfARead(t *testing.T) {
	turns := newDocumentTurns()
	var calls atomic.Int32
	var after atomic.Bool
	started := make(chan struct{})
	read := make(chan error)
	go func() {
		_, err := convertInTurn(context.Background(), turns, func(ctx context.Context) (dsl.Document, error) {
			if calls.Add(1) == 1 {
				close(started)
				<-ctx.Done()
				return dsl.Document{}, ctx.Err()
			}
			if turns.exporting.Load() > 0 {
				return dsl.Document{}, errors.New("made again while the export was converting")
			}
			after.Store(true)
			return dsl.Document{}, nil
		})
		read <- err
	}()
	<-started
	done := turns.export()
	time.Sleep(100 * time.Millisecond)
	done()
	if err := <-read; err != nil || calls.Load() != 2 || !after.Load() {
		t.Errorf("err %v after %d calls", err, calls.Load())
	}
}

// A change of several conversions stands in line again between them, and all its standing in
// line together lasts no longer than the wait it came with: when that runs out it stops, without
// the engine, and leaves the line of its workspace free.
func TestAChangeStandsInLineForNoLongerThanItsWait(t *testing.T) {
	turns := &documentTurns{reading: make(chan struct{}, 1), wait: 300 * time.Millisecond}
	ctx := context.Background()
	mine, ok, err := turns.take(ctx, "a")
	if !ok || err != nil {
		t.Fatalf("the first turn: %v %v", ok, err)
	}
	// Nobody waits: it has the engine again at once, with the wait it had.
	if ok, err := mine.again(ctx); !ok || err != nil || mine.left < 250*time.Millisecond {
		t.Fatalf("again with nobody in line: %v %v, %v left", ok, err, mine.left)
	}
	// A neighbour waits, and then keeps the engine for longer than what is left of the wait.
	neighbour := make(chan *documentTurn)
	go func() {
		theirs, _, _ := turns.take(ctx, "b")
		neighbour <- theirs
	}()
	for {
		if v, ok := turns.spaces.Load("b"); ok && len(v.(chan struct{})) == 1 {
			break
		}
		time.Sleep(time.Millisecond)
	}
	time.Sleep(200 * time.Millisecond) // it is in the line for the engine by now
	start := time.Now()
	ok, err = mine.again(ctx)
	theirs := <-neighbour
	if ok || err != nil || theirs == nil {
		t.Fatalf("again behind a neighbour who stays: %v %v, neighbour %v", ok, err, theirs)
	}
	if took := time.Since(start); took < 200*time.Millisecond || took > 2*time.Second {
		t.Errorf("stood in line for %v, with a wait of %v", took, turns.wait)
	}
	mine.done()
	if len(turns.reading) != 1 {
		t.Fatal("the turn that gave up took the engine from the neighbour")
	}
	// Its workspace is free for the next call, which waits for the neighbour.
	next := make(chan bool)
	go func() {
		again, ok, _ := turns.take(ctx, "a")
		if ok {
			again.done()
		}
		next <- ok
	}()
	time.Sleep(50 * time.Millisecond)
	theirs.done()
	if !<-next {
		t.Error("the next call of the workspace did not get the turn")
	}
	if len(turns.reading) != 0 {
		t.Error("the engine is still taken")
	}
}
