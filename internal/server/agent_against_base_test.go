//go:build againstbase

// What the PR of edit_document (#519) compares with main: testdata/contra-a-base.sh runs this
// file in both trees and compares what they wrote down. It only uses what main has too.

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
)

const againstOps = 1200

type against struct {
	e                *env
	full, writeOnly  tokenResp
	r                *rand.Rand
	id               string
	blind            bool     // whether the write-only token writes to this drawing; a person only types in the others
	texts            []string // what was written to this drawing, to write again
	words, sceneSeen int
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
	a.sceneSeen++
	a.blind = a.sceneSeen%2 == 0
	a.id, a.texts = a.e.create(a.full, a.code()).ID, nil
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
	switch kind := a.r.IntN(20); {
	case kind < 8: // update_document
		markdown := a.markdown(before.Markdown)
		a.texts = append(a.texts, markdown)
		tok, name, version := a.full, "update_document", before.version
		if a.blind && a.r.IntN(2) == 0 {
			tok, name = a.writeOnly, "update_document without read"
		}
		switch a.r.IntN(10) {
		case 0:
			version += 1000
		case 1:
			version = -1 // left out
		}
		r := e.writeDoc(tok.Secret, a.id, markdown, version)
		answer(name, r)
		if r.status == 200 {
			var w documentWritten
			r.json(e.t, &w)
			out["warnings"] = w.Warnings
			// Not compared without read: that token's text now replaces everything, so the version
			// moves even when the text is the same. The issue asks that its answer not depend on
			// what was there.
			if name == "update_document" {
				out["changed"] = w.Version != before.version
			}
		}
	case kind < 14: // apply_diff
		answer("apply_diff", e.agent("POST", "/api/v1/scenes/"+a.id+"/code/edits", a.full.Secret, map[string]any{"edits": a.edits(before.Code)}))
	case kind < 15:
		answer("update_scene", e.agent("PUT", "/api/v1/scenes/"+a.id+"/code", a.full.Secret, map[string]any{"code": a.code()}))
	case kind < 18 && !a.blind: // a person types: a paragraph of their own, at the start
		// A browser draws the number of its copy among billions; the server's, among few.
		d := &ydoc{client: 1<<20 + i}
		d.text(d.element(yref{yroot, -1}, "paragraph"), "pessoa "+a.word())
		e.storeUpdates(a.id, d.update())
		out["name"] = "a person types"
	case kind < 19: // trash, a write there, and back
		answer("trash_scene", e.agent("DELETE", "/api/v1/scenes/"+a.id, a.full.Secret, nil))
		out["in the trash"] = e.writeDoc(a.full.Secret, a.id, "no lixo\n", before.version).status
		e.want(e.agent("POST", "/api/v1/scenes/"+a.id+"/restore", a.full.Secret, nil), 200)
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
	seen := map[string]int{}
	for i := range againstOps {
		out := a.op(i)
		seen[fmt.Sprint(out["name"], " ", out["status"])]++
		if err := lines.Encode(out); err != nil {
			t.Fatal(err)
		}
	}
	t.Logf("seed %d: %v", seed, seen)
}

// The time of the same calls with inputs far over the usual: a Markdown at the ceiling, over
// one as large, with and without read, and 100 edits of a large code.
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
	e.want(e.agent("POST", "/api/v1/scenes/"+made.ID+"/code/edits", full.Secret, map[string]any{"edits": edits}), 200)
	took := time.Since(start).Seconds()
	if err := os.WriteFile(os.Getenv("OUTE_SAIDA"), fmt.Appendf(nil, "%.1f", took), 0o600); err != nil {
		t.Fatal(err)
	}
}
