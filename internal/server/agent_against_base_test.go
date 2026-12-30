//go:build againstbase

// What the PR of edit_document (#519) compares with main: testdata/contra-a-base.sh runs this
// file in both trees and compares what they wrote down. It only uses what main has too.
//
// What the PR changes in what main already did, and the operation that goes through it:
//   - the write of a document, with the read scope and without it (update_document): over what an
//     agent wrote, over what a person typed and types meanwhile, with a record that cannot be
//     read, over a document of hundreds of KB written at once, with and without such a record,
//     and over large documents of many paragraphs by several authors, typed a letter each or
//     written a paragraph each, with a text of a few blocks and with one of thousands;
//   - how the reading and the write of a document wait for their turn (get_document and
//     update_document), and how an edit of the code counts what it quotes (apply_diff);
//   - the rest of a drawing's life around them: its code, the trash.
//
// What the issue has the PR answer differently stays out, each with its reason where it is
// left out (large) or not drawn at all: edit_document, which main does not have; an old that
// only repeats overlapping itself, which apply_diff now refuses; and, without the read scope, a
// Markdown that makes a document over 768 KiB by itself, one that does not fit together with
// what is stored (main refuses, the PR puts it in place of everything), and a stored document
// that keeps over 255 KiB with everything erased, or, with a record that cannot be read, in its
// records and the change that erases, or that has over 100,000 pieces.

package server

import (
	"encoding/json"
	"fmt"
	"math/rand/v2"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"
	"unicode/utf16"
)

const againstOps = 1200

type against struct {
	e               *env
	full, writeOnly tokenResp
	r               *rand.Rand
	id              string
	texts           []string // what was written to this drawing, to write again
	words           int
	larges, manys   int // how many large documents were written over, of each kind
}

func (a *against) pick(s ...string) string { return s[a.r.IntN(len(s))] }

func (a *against) word() string {
	a.words++
	return a.pick("um", "dois", "três", "casa", "ação", "x_y", "a*b") + strconv.Itoa(a.r.IntN(40))
}

func (a *against) block() string {
	switch a.r.IntN(12) {
	case 0:
		return "## " + a.word()
	case 1:
		return "- " + a.word() + "\n- **" + a.word() + "**"
	case 2:
		return "1. " + a.word() + "\n2. " + a.word()
	case 3:
		return "> " + a.word() + " _" + a.word() + "_"
	case 4:
		return "```\n" + a.word() + "\n```"
	case 5:
		return "| " + a.word() + " | " + a.word() + " |\n|---|---|\n| " + a.word() + " | b |"
	case 6:
		return "---"
	case 7:
		return "![legenda](draw:figura/slide?ids=a,b)"
	case 8:
		return "<b>" + a.word() + "</b>"
	case 9:
		return "[" + a.word() + "](https://example.com/" + strconv.Itoa(a.r.IntN(9)) + ") `" + a.word() + "`"
	}
	return a.word() + " ~~" + a.word() + "~~ " + a.word()
}

// markdown is the next text of who writes: the one there is with a block in, out, moved or
// changed, the same again, an earlier one, or a new one.
func (a *against) markdown(now string) string {
	blocks := strings.Split(strings.TrimSpace(now), "\n\n")
	at := a.r.IntN(len(blocks))
	switch a.r.IntN(10) {
	case 0:
		return now
	case 1:
		if len(a.texts) > 0 {
			return a.texts[a.r.IntN(len(a.texts))]
		}
	case 2:
		return ""
	case 3:
		blocks = append(blocks[:at], blocks[at+1:]...)
	case 4:
		to := a.r.IntN(len(blocks))
		blocks[at], blocks[to] = blocks[to], blocks[at]
	case 5:
		blocks[at] += " " + a.word()
	case 6:
		blocks = []string{a.block(), a.block(), a.block()}
	default:
		blocks = append(blocks[:at], append([]string{a.block()}, blocks[at:]...)...)
	}
	if len(blocks) > 14 {
		blocks = blocks[:14]
	}
	return strings.Join(blocks, "\n\n") + "\n"
}

func (a *against) code() string {
	lines := []string{}
	for i := range 2 + a.r.IntN(5) {
		lines = append(lines, fmt.Sprintf("n%d %q", i, a.word()))
	}
	return strings.Join(lines, "\n") + "\nn0 > n1\n"
}

// edits are what an agent sends to apply_diff, good and bad, in any order.
func (a *against) edits(code string) []codeEdit {
	lines := strings.Split(strings.TrimSpace(code), "\n")
	one := func() codeEdit {
		line := lines[a.r.IntN(len(lines))]
		switch a.r.IntN(9) {
		case 0:
			return codeEdit{"nothing here " + a.word(), "x"}
		case 1:
			return codeEdit{"", "x"}
		case 2:
			return codeEdit{"n", "m"}
		case 3:
			return codeEdit{line, ""}
		case 4:
			return codeEdit{line, line + "\n" + fmt.Sprintf("k%d %q", a.words, a.word())}
		}
		name, _, _ := strings.Cut(line, " ")
		return codeEdit{line, fmt.Sprintf("%s %q", name, a.word())}
	}
	n := 1 + a.r.IntN(3)
	switch a.r.IntN(30) {
	case 0:
		n = 0
	case 1:
		n = 101
	}
	edits := []codeEdit{}
	for range n {
		edits = append(edits, one())
	}
	return edits
}

type againstState struct {
	Markdown string
	Warnings []string
	Code     string
	Version  int64 // of the code
	version  int64 // of the document, which is not compared by itself
}

func (a *against) state() (s againstState, failed string) {
	a.e.t.Helper()
	r := a.e.agent("GET", "/api/v1/scenes/"+a.id+"/document", a.full.Secret, nil)
	if r.status != 200 {
		return s, string(r.body)
	}
	var doc sceneDocument
	r.json(a.e.t, &doc)
	s.Markdown, s.Warnings, s.version = doc.Markdown, doc.Warnings, doc.Version
	var sc sceneRead
	a.e.want(a.e.agent("GET", "/api/v1/scenes/"+a.id, a.full.Secret, nil), 200).json(a.e.t, &sc)
	s.Code, s.Version = sc.Code, sc.Version
	return s, ""
}

func (a *against) newScene() {
	a.id, a.texts = a.e.create(a.full, a.code()).ID, nil
}

// person is somebody typing a paragraph of their own, at the start of the drawing's document.
// keys is what they type next, at its end, without having seen what was written since: it may
// arrive after a write that started from the paragraph.
func (a *against) person(i int) (keys []byte) {
	// A browser draws the number of its copy among billions; the server's, among few.
	client, text := 1<<20+i, "pessoa "+a.word()
	d := &ydoc{client: client}
	d.text(d.element(yref{yroot, -1}, "paragraph"), text)
	a.e.storeUpdates(a.id, d.update())
	end := 2 + len(utf16.Encode([]rune(text))) // after the paragraph, its text and the letters

	keys = yuint(yuint(nil, 1), 1) // one client, one struct
	keys = yuint(yuint(keys, client), end)
	keys = yuint(yuint(append(keys, 4|0x80), client), end-1) // letters after the last one
	return append(ystring(keys, " e mais"), 0)
}

// damagedRecord is a record that cannot be read: the others still are, in the editor and here.
var damagedRecord = []byte("isto não é um registro")

// largeSizes are the letters of the large documents: under and over each count the PR makes of
// what is stored (docs/limites.md).
var largeSizes = []int{130_000, 200_000, 300_000, 600_000}

// manyHands are the large documents of many paragraphs and several authors. typed: the letters
// of a paragraph are typed one each, in turn, by two of the authors, and every letter is a piece
// of its own; otherwise each paragraph is written at once, by the authors in turn. The first two
// are over 850 KB, where the PR once passed the memory of a conversion and main did not.
var manyHands = []struct {
	paragraphs, letters, authors int
	typed, damaged, long         bool // long: the text written over it has thousands of paragraphs
}{
	{paragraphs: 2_800, letters: 33, authors: 2, typed: true},
	{paragraphs: 5_000, letters: 17, authors: 2, typed: true, long: true},
	{paragraphs: 1_500, letters: 60, authors: 5},
	{paragraphs: 1_500, letters: 60, authors: 5, long: true},
	{paragraphs: 300, letters: 40, authors: 3, typed: true, damaged: true},
	{paragraphs: 12_000, authors: 4},
	{paragraphs: 3_000, letters: 8, authors: 7, typed: true, long: true},
}

// byHands is one of those documents, as the browsers of the authors would store it (Yjs,
// encoding v1): the paragraph i is of the author i, after the paragraph before, and its
// letters are of that author or, typed, of that one and the next in turn.
func byHands(paragraphs, letters, authors int, typed bool) []byte {
	const first = 1 << 21 // the clients of the authors
	by, clock, items := make([][]byte, authors), make([]int, authors), make([]int, authors)
	put := func(who int, info byte, length int, body func(b []byte) []byte) (id [2]int) {
		by[who] = body(append(by[who], info))
		id = [2]int{first + who, clock[who]}
		clock[who] += length
		items[who]++
		return id
	}
	at := func(id [2]int) func(b []byte) []byte {
		return func(b []byte) []byte { return yuint(yuint(b, id[0]), id[1]) }
	}
	var before [2]int
	for p := range paragraphs {
		who := p % authors
		paragraph := put(who, 7|0x80, 1, func(b []byte) []byte { return ystring(yuint(at(before)(b), 3), "paragraph") })
		if p == 0 {
			by[who], clock[who], items[who] = nil, 0, 0
			paragraph = put(who, 7, 1, func(b []byte) []byte { return ystring(yuint(ystring(yuint(b, 1), "document"), 3), "paragraph") })
		}
		before = paragraph
		if letters == 0 {
			continue
		}
		text := put(who, 7, 1, func(b []byte) []byte { return yuint(at(paragraph)(yuint(b, 0)), 6) })
		if !typed {
			put(who, 4, letters, func(b []byte) []byte { return ystring(at(text)(yuint(b, 0)), strings.Repeat("a", letters)) })
			continue
		}
		last := put(who, 4, 1, func(b []byte) []byte { return ystring(at(text)(yuint(b, 0)), "a") })
		for i := 1; i < letters; i++ {
			last = put((who+i%2)%authors, 4|0x80, 1, func(b []byte) []byte { return ystring(at(last)(b), "a") })
		}
	}
	out := yuint(nil, authors)
	for who := range authors {
		out = append(yuint(yuint(yuint(out, items[who]), first+who), 0), by[who]...)
	}
	return yuint(out, 0)
}

// manyName is the name of the operation of one of those documents.
func manyName(i int, read bool) string {
	m := manyHands[i]
	name := fmt.Sprintf("update_document over %d paragraphs of %d letters by %d", m.paragraphs, m.letters, m.authors)
	if m.typed {
		name += ", typed"
	}
	if m.damaged {
		name += " and a damaged record"
	}
	if m.long {
		name += ", a long text"
	}
	if !read {
		name += ", without read"
	}
	return name
}

// longText is a Markdown of thousands of paragraphs, with a list and a table in the middle.
func (a *against) longText() string {
	var b strings.Builder
	for i := range 1_800 {
		fmt.Fprintf(&b, "%s **%d**\n\n", a.word(), i)
		if i%600 == 300 {
			b.WriteString(a.block() + "\n\n- " + a.word() + "\n- " + a.word() + "\n\n")
		}
	}
	return b.String()
}

// largeName is the name of the operation of one large document.
func largeName(size int, damaged, read bool) string {
	name := fmt.Sprintf("update_document over %d KB", size/1000)
	if damaged {
		name += " and a damaged record"
	}
	if !read {
		name += ", without read"
	}
	return name
}

// large is update_document over a document of hundreds of KB that one person wrote at once, in a
// drawing of its own, or over one of many paragraphs by several authors (manyHands): with or
// without a record that cannot be read, by one of the two tokens. None is left to the draw.
func (a *against) large(out map[string]any) {
	e := a.e
	e.t.Helper()
	// Three written at once, then one of many paragraphs, and so on: each of the first, with and
	// without the record, with each token, in turn; and each of the others, with each token.
	n, many := a.larges, (a.larges+a.manys)%4 == 3
	if many {
		n = a.manys
		a.manys++
	} else {
		a.larges++
	}
	size, damaged, read := largeSizes[n%4], n/4%2 == 0, n/8%2 == 0
	markdown := a.markdown(a.block() + "\n\n" + a.block() + "\n")
	var stored []byte
	if many {
		m := manyHands[n%len(manyHands)]
		damaged, read = m.damaged, n/len(manyHands)%2 == 0
		out["name"] = manyName(n%len(manyHands), read)
		if m.long {
			markdown = a.longText()
		}
		stored = byHands(m.paragraphs, m.letters, m.authors, m.typed)
	} else {
		out["name"] = largeName(size, damaged, read)
		if !read && damaged && size > 250_000 {
			// The records stay, and beside them there is no room for the largest Markdown: without
			// the read scope the PR refuses by the stored document alone, whatever the Markdown,
			// where main answers by the two together (inherited from #518).
			out["left out"] = "the stored document alone is refused"
			return
		}
		d := &ydoc{client: 1<<20 + a.words}
		d.text(d.element(yref{yroot, -1}, "paragraph"), strings.Repeat("a", size))
		stored = d.update()
	}
	tok := a.full
	if !read {
		tok = a.writeOnly
	}
	id := e.create(a.full, "").ID
	e.storeUpdates(id, stored)
	if damaged {
		e.storeUpdates(id, damagedRecord)
	}
	var doc sceneDocument
	e.want(e.agent("GET", "/api/v1/scenes/"+id+"/document", a.full.Secret, nil), 200).json(e.t, &doc)
	r := e.writeDoc(tok.Secret, id, markdown, doc.Version)
	out["status"] = r.status
	if r.status != 200 {
		out["body"] = strings.ReplaceAll(string(r.body), id, "ID")
		return
	}
	var w documentWritten
	r.json(e.t, &w)
	out["warnings"] = w.Warnings
	var after sceneDocument
	e.want(e.agent("GET", "/api/v1/scenes/"+id+"/document", a.full.Secret, nil), 200).json(e.t, &after)
	out["large after"], out["large warnings"] = after.Markdown, after.Warnings
}

// write is update_document by one of the two tokens, over the version given.
func (a *against) write(out map[string]any, meanwhile string, markdown string, version int64) {
	a.e.t.Helper()
	tok, name := a.full, "update_document"
	if a.r.IntN(2) == 0 {
		tok, name = a.writeOnly, "update_document without read"
	}
	now, _ := a.state()
	r := a.e.writeDoc(tok.Secret, a.id, markdown, version)
	out["name"], out["status"] = name+meanwhile, r.status
	if r.status != 200 {
		out["body"] = strings.ReplaceAll(string(r.body), a.id, "ID")
		return
	}
	var w documentWritten
	r.json(a.e.t, &w)
	out["warnings"], out["changed"] = w.Warnings, w.Version != now.version
}

// op makes one operation of real use and writes down what came of it.
func (a *against) op(i int) map[string]any {
	e := a.e
	e.t.Helper()
	if i%90 == 0 {
		a.newScene()
	}
	before, failed := a.state()
	if failed != "" {
		e.t.Fatalf("op %d: %s", i, failed)
	}
	out := map[string]any{"op": i}
	answer := func(name string, r resp) {
		out["name"], out["status"] = name, r.status
		if r.status != 200 {
			out["body"] = strings.ReplaceAll(string(r.body), a.id, "ID")
		}
	}
	switch kind := a.r.IntN(26); {
	case kind < 8: // update_document
		markdown := a.markdown(before.Markdown)
		a.texts = append(a.texts, markdown)
		version := before.version
		switch a.r.IntN(10) {
		case 0:
			version += 1000
		case 1:
			version = -1 // left out
		}
		a.write(out, "", markdown, version)
	case kind < 14: // apply_diff
		answer("apply_diff", e.agent("POST", "/api/v1/scenes/"+a.id+"/code/edits", a.full.Secret, map[string]any{"edits": a.edits(before.Code)}))
	case kind < 15:
		answer("update_scene", e.agent("PUT", "/api/v1/scenes/"+a.id+"/code", a.full.Secret, map[string]any{"code": a.code()}))
	case kind < 16: // a person types
		a.person(i)
		out["name"] = "a person types"
	case kind < 20: // a person goes on typing while an agent writes over what was there
		keys := a.person(i)
		now, _ := a.state()
		markdown := a.markdown(now.Markdown)
		a.texts = append(a.texts, markdown)
		a.write(out, ", a person typing", markdown, now.version)
		e.storeUpdates(a.id, keys)
	case kind < 21: // trash, a write there, and back
		answer("trash_scene", e.agent("DELETE", "/api/v1/scenes/"+a.id, a.full.Secret, nil))
		out["in the trash"] = e.writeDoc(a.full.Secret, a.id, "no lixo\n", before.version).status
		e.want(e.agent("POST", "/api/v1/scenes/"+a.id+"/restore", a.full.Secret, nil), 200)
	case kind < 22: // a record that cannot be read arrives, beside one that can
		a.person(i)
		e.storeUpdates(a.id, damagedRecord)
		out["name"] = "a damaged record arrives"
	case kind < 25:
		a.large(out)
	default: // the same write, twice
		markdown := a.markdown(before.Markdown)
		e.writeDoc(a.full.Secret, a.id, markdown, before.version)
		now, _ := a.state()
		r := e.writeDoc(a.full.Secret, a.id, markdown, now.version)
		answer("update_document again", r)
		if r.status == 200 {
			var w documentWritten
			r.json(e.t, &w)
			out["changed"] = w.Version != now.version
		}
	}
	after, failed := a.state()
	out["after"], out["failed"] = after, failed
	return out
}

func TestAgainstBaseOperations(t *testing.T) {
	seed, _ := strconv.ParseUint(os.Getenv("OUTE_SEMENTE"), 10, 64)
	f, err := os.Create(os.Getenv("OUTE_SAIDA"))
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	e := setup(t)
	e.srv.agentLimit, e.srv.agentSpaceLimit = newLimiter(1e9, 1e9), newLimiter(1e9, 1e9)
	a := &against{e: e, r: rand.New(rand.NewPCG(seed, 519)), full: e.token(editor, "read", "write"), writeOnly: e.token(editor, "write")}
	lines := json.NewEncoder(f)
	seen, reached := map[string]int{}, map[string]bool{}
	for i := range againstOps {
		out := a.op(i)
		seen[fmt.Sprint(out["name"], " ", out["status"])]++
		reached[fmt.Sprint(out["name"])] = true
		if err := lines.Encode(out); err != nil {
			t.Fatal(err)
		}
	}
	t.Logf("seed %d: %v", seed, seen)

	// Whatever the seed, every state of what is stored was written over with each token.
	must := []string{"a person types", "a damaged record arrives", "apply_diff", "update_scene", "trash_scene", "update_document again"}
	for _, token := range []string{"", " without read"} {
		must = append(must, "update_document"+token, "update_document"+token+", a person typing")
	}
	for _, size := range largeSizes {
		for _, damaged := range []bool{false, true} {
			for _, read := range []bool{false, true} {
				must = append(must, largeName(size, damaged, read))
			}
		}
	}
	for i := range manyHands {
		must = append(must, manyName(i, false), manyName(i, true))
	}
	for _, name := range must {
		if !reached[name] {
			t.Errorf("seed %d did not reach %q", seed, name)
		}
	}
}

// The time of the same calls with inputs far over the usual: a Markdown at the ceiling, over
// one as large and over 2,800 paragraphs typed by two (852 KB), with and without read, and 100
// edits of a large code.
func TestAgainstBaseLoad(t *testing.T) {
	e := setup(t)
	e.srv.agentLimit, e.srv.agentSpaceLimit = newLimiter(1e9, 1e9), newLimiter(1e9, 1e9)
	full, writeOnly := e.token(editor, "read", "write"), e.token(editor, "write")
	var code strings.Builder
	edits := []codeEdit{}
	for i := range 200 {
		fmt.Fprintf(&code, "n%d \"nó %d\"\n", i, i)
		if i < 100 {
			edits = append(edits, codeEdit{fmt.Sprintf("\"nó %d\"", i), fmt.Sprintf("\"novo %d\"", i)})
		}
	}
	made := e.create(full, code.String())
	text := func(word string) string {
		var b strings.Builder
		for i := 0; b.Len() < 99_000; i++ {
			fmt.Fprintf(&b, "**%s%d** e mais uma frase do mesmo parágrafo\n\n", word, i)
		}
		return b.String()
	}
	e.want(e.writeDoc(full.Secret, made.ID, text("antes"), -1), 200)
	start := time.Now()
	version := e.readDoc(full.Secret, made.ID).Version
	var w documentWritten
	e.want(e.writeDoc(full.Secret, made.ID, text("depois"), version), 200).json(t, &w)
	e.want(e.writeDoc(writeOnly.Secret, made.ID, text("sem ler"), w.Version), 200)
	// The same two texts over a large document of many paragraphs, typed by two.
	for _, tok := range []tokenResp{full, writeOnly} {
		typed := e.create(full, "")
		e.storeUpdates(typed.ID, byHands(2_800, 33, 2, true))
		e.want(e.writeDoc(tok.Secret, typed.ID, text("sobre muitos"), e.readDoc(full.Secret, typed.ID).Version), 200)
	}
	e.want(e.agent("POST", "/api/v1/scenes/"+made.ID+"/code/edits", full.Secret, map[string]any{"edits": edits}), 200)
	took := time.Since(start).Seconds()
	if err := os.WriteFile(os.Getenv("OUTE_SAIDA"), fmt.Appendf(nil, "%.1f", took), 0o600); err != nil {
		t.Fatal(err)
	}
}
