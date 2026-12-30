package server

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/renatobardi/oute-draw/internal/dsl"
	"github.com/renatobardi/oute-draw/internal/store"
)

// writeDoc sends a Markdown by the route; a version under 0 is left out.
func (e *env) writeDoc(secret, id, markdown string, version int64) resp {
	e.t.Helper()
	body := map[string]any{"markdown": markdown}
	if version >= 0 {
		body["version"] = version
	}
	return e.agent("PUT", "/api/v1/scenes/"+id+"/document", secret, body)
}

func (e *env) readDoc(secret, id string) sceneDocument {
	e.t.Helper()
	var out sceneDocument
	e.want(e.agent("GET", "/api/v1/scenes/"+id+"/document", secret, nil), 200).json(e.t, &out)
	return out
}

// records is the stored document, byte by byte, with the ids.
func (e *env) records(id string) string {
	e.t.Helper()
	var out string
	e.sqlRow(`SELECT coalesce(string_agg(id || ':' || encode(data, 'hex'), ' ' ORDER BY id), '') FROM scene_doc_updates WHERE scene_id = $1`, []any{id}, &out)
	return out
}

// writer is an engine of a script that answers a write after `ms` with the same change, and
// reads any document as "texto". The first of the updates it is given comes back as the state.
func writer(ms, slots int) *dsl.Engine {
	return dsl.New(fmt.Appendf(nil, `
		globalThis.drawDocument = () => "texto\n";
		globalThis.drawDocumentForAgent = () => JSON.stringify({ markdown: "texto\n", warnings: [] });
		globalThis.drawApplyMarkdown = () => {
			const end = Date.now() + %d; while (Date.now() < end) {}
			return JSON.stringify({ update: "AAA=", state: "AAA=", damaged: false, warnings: [] });
		};`, ms), slots, documentTimeout)
}

const agentText = "## Plano\n\nTexto com **negrito**, `código` e [guia](https://example.com/guia).\n\n" +
	"| Nome | Dono |\n| --- | --- |\n| api | ana |\n\n```go\nfmt.Println(1)\n```\n\n" +
	"![Visão geral](draw:figura/slide?ids=s1)\n"

// The gate of #518: what is written by either door is read back the same by both.
func TestAgentWritesTheDocument(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	s, _ := e.tools(tok.Secret)
	made := e.create(tok, diagram)
	e.sql(`UPDATE scenes SET updated_at = now() - interval '1 hour' WHERE id = $1`, made.ID)

	var first documentWritten
	e.want(e.writeDoc(tok.Secret, made.ID, agentText, -1), 200).json(t, &first)
	if first.ID != made.ID || first.URL != made.URL || first.Version == 0 || first.Warnings == nil || len(first.Warnings) != 0 {
		t.Errorf("first write = %+v", first)
	}
	byRoute := e.readDoc(tok.Secret, made.ID)
	var byTool sceneDocument
	if text, failed := e.call(s, "get_document", map[string]any{"id": made.ID}, &byTool); failed {
		t.Fatal(text)
	}
	if !reflect.DeepEqual(byRoute, byTool) || byRoute.Version != first.Version {
		t.Errorf("after version %d the route says %+v and the tool %+v", first.Version, byRoute, byTool)
	}
	for _, part := range []string{"## Plano\n", "**negrito**", "`código`", "[guia](https://example.com/guia)", "| api", "```go\nfmt.Println(1)\n```", "![Visão geral](draw:figura/slide?ids=s1)"} {
		if !strings.Contains(byRoute.Markdown, part) {
			t.Errorf("no %q in\n%s", part, byRoute.Markdown)
		}
	}

	// The same text again: no record, the same version, and nobody is told.
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	open := e.live(ctx, "/api/scenes/"+made.ID+"/ws", "X-Forwarded-Email", editor)
	before := e.records(made.ID)
	var same documentWritten
	if text, failed := e.call(s, "update_document", map[string]any{"id": made.ID, "markdown": byRoute.Markdown, "version": byRoute.Version}, &same); failed {
		t.Fatal(text)
	}
	if same.Version != first.Version || e.records(made.ID) != before {
		t.Errorf("the same text gave version %d (was %d), records changed: %v", same.Version, first.Version, e.records(made.ID) != before)
	}

	// By the tool, with what the Markdown has and the document does not: it is told.
	var second documentWritten
	changed := strings.Replace(byRoute.Markdown, "negrito", "outro", 1) + "\n![de fora](https://example.com/a.png)\n"
	if text, failed := e.call(s, "update_document", map[string]any{"id": made.ID, "markdown": changed, "version": same.Version}, &second); failed {
		t.Fatal(text)
	}
	if second.Version <= first.Version || len(second.Warnings) == 0 {
		t.Errorf("second write = %+v", second)
	}
	if m := open.next(ctx); m["t"] != "document" {
		t.Errorf("the first thing told to who has it open = %v", m)
	}
	if got := e.readDoc(tok.Secret, made.ID); !strings.Contains(got.Markdown, "**outro**") || got.Version != second.Version {
		t.Errorf("after the tool wrote: %+v", got)
	}

	// The drawing and its version are not the document's; when it changed is.
	var after sceneDetail
	e.want(e.agent("GET", "/api/v1/scenes/"+made.ID, tok.Secret, nil), 200).json(t, &after)
	if after.Version != made.Version || *after.Code != made.Code || time.Since(after.UpdatedAt) > time.Minute {
		t.Errorf("the drawing after the writes = %+v", after)
	}
	// The trail has a line of each call, as of any change of an agent.
	var lines int
	e.sqlRow(`SELECT count(*) FROM api_calls WHERE scene_id = $1 AND (tool = 'update_document' OR (method = 'PUT' AND route = '/api/v1/scenes/{id}/document')) AND status = 200`, []any{made.ID}, &lines)
	if lines != 3 {
		t.Errorf("%d lines in the trail, want 3", lines)
	}

	// Without a text the document is emptied, which only a version allows.
	e.want(e.writeDoc(tok.Secret, made.ID, "", second.Version), 200)
	if got := e.readDoc(tok.Secret, made.ID); got.Markdown != "" {
		t.Errorf("emptied = %q", got.Markdown)
	}
}

// Without a version, or with an old one, the document stays as it was to the byte.
func TestADocumentIsNotWrittenBlindly(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	s, _ := e.tools(tok.Secret)
	made := e.create(tok, diagram)
	path := "/api/v1/scenes/" + made.ID + "/document"
	e.want(e.writeDoc(tok.Secret, made.ID, "um\n", 7), 409) // there is no version 7 of nothing
	e.storeUpdates(made.ID, richDocument(t))
	old := e.readDoc(tok.Secret, made.ID).Version
	e.storeUpdates(made.ID, []byte{0, 0})
	before := e.records(made.ID)

	for name, c := range map[string]struct {
		body   map[string]any
		status int
		says   string
	}{
		"no version":     {map[string]any{"markdown": "novo\n"}, 400, "version"},
		"null version":   {map[string]any{"markdown": "novo\n", "version": nil}, 400, "version"},
		"old version":    {map[string]any{"markdown": "novo\n", "version": old}, 409, "read it again"},
		"version 0":      {map[string]any{"markdown": "novo\n", "version": 0}, 409, "read it again"},
		"future version": {map[string]any{"markdown": "novo\n", "version": old + 1000}, 409, "read it again"},
		"a text version": {map[string]any{"markdown": "novo\n", "version": "x"}, 400, ""},
		"no markdown":    {map[string]any{"version": old + 1}, 400, "markdown"},
	} {
		if r := e.agent("PUT", path, tok.Secret, c.body); r.status != c.status || !strings.Contains(string(r.body), c.says) {
			t.Errorf("%s = %d %s, want %d", name, r.status, r.body, c.status)
		}
		if c.says == "" || c.says == "markdown" {
			continue // the schema of the tool refuses these
		}
		c.body["id"] = made.ID
		if c.body["version"] == nil {
			delete(c.body, "version")
		}
		if text, failed := e.call(s, "update_document", c.body, nil); !failed || !strings.Contains(text, c.says) {
			t.Errorf("%s by the tool: %v %s", name, failed, text)
		}
	}
	if e.records(made.ID) != before {
		t.Error("a refused write changed the document")
	}
}

// What is written between the read and the write of an agent is not lost: by the editor, by
// the compaction of an editor, and by another agent.
func TestAWriteInTheMiddleOfAnotherIsNotLost(t *testing.T) {
	e := setup(t)
	e.srv.docs = writer(1_500, exportSlots)
	tok := e.token(editor, "read", "write")

	for name, meanwhile := range map[string]func(id string, last int64){
		"an editor writes": func(id string, _ int64) {
			e.want(e.do("POST", "/api/scenes/"+id+"/document", editor, []byte("da pessoa")), 204)
		},
		"an editor compacts": func(id string, last int64) {
			e.want(e.do("PUT", fmt.Sprintf("/api/scenes/%s/document?last=%d", id, last), editor, []byte("junto")), 204)
		},
	} {
		made := e.create(tok, "")
		e.storeUpdates(made.ID, []byte("antes"))
		last := e.readDoc(tok.Secret, made.ID).Version
		answer := make(chan resp)
		go func() { answer <- e.writeDoc(tok.Secret, made.ID, "novo\n", last) }()
		time.Sleep(700 * time.Millisecond) // into the conversion
		meanwhile(made.ID, last)
		theirs := e.records(made.ID)
		if r := <-answer; r.status != 409 {
			t.Errorf("%s: %d %s, want 409", name, r.status, r.body)
		}
		if e.records(made.ID) != theirs {
			t.Errorf("%s: the refused write changed the document", name)
		}
	}

	// Several agents with the same version, at the store itself: one writes, the others are told.
	made := e.create(tok, "")
	e.storeUpdates(made.ID, []byte("antes"))
	last := e.readDoc(tok.Secret, made.ID).Version
	var wrote, conflicts atomic.Int32
	var all sync.WaitGroup
	for i := range 12 {
		all.Go(func() {
			_, err := e.first().WriteDocument(t.Context(), made.ID, store.DocumentWrite{Last: last, Update: []byte{byte(i)}, State: []byte{byte(i)}, MaxBytes: dsl.MaxDocument})
			switch {
			case err == nil:
				wrote.Add(1)
			case errors.Is(err, store.ErrConflict):
				conflicts.Add(1)
			default:
				t.Error(err)
			}
		})
	}
	all.Wait()
	if wrote.Load() != 1 || conflicts.Load() != 11 {
		t.Errorf("%d wrote and %d were refused, want 1 and 11", wrote.Load(), conflicts.Load())
	}
	// And by the route: the line lets one convert at a time, and the second finds the first's.
	last = e.readDoc(tok.Secret, made.ID).Version
	statuses := make(chan int, 2)
	for range 2 {
		go func() { statuses <- e.writeDoc(tok.Secret, made.ID, "novo\n", last).status }()
	}
	if a, b := <-statuses, <-statuses; a+b != 200+409 {
		t.Errorf("two writes of the same version = %d and %d, want 200 and 409", a, b)
	}
}

// 300 writes in a row to a document nobody opens: the records stay few and the text readable.
func TestManyWritesKeepTheRecordsFew(t *testing.T) {
	e := setup(t)
	e.srv.agentLimit, e.srv.agentSpaceLimit = newLimiter(60_000, 10_000), newLimiter(60_000, 10_000)
	tok := e.token(editor, "read", "write")
	made := e.create(tok, "")
	version, most := int64(0), 0
	// Far from a compaction, most conversions are of a script that answers with an empty change,
	// stored like any other: 300 of the real one take a minute and show the same.
	real, quick := e.srv.docs, writer(0, exportSlots)
	for i := range 300 {
		if e.srv.docs = real; i%99 > 8 && i%99 < 90 {
			e.srv.docs = quick
		}
		var out documentWritten
		e.want(e.writeDoc(tok.Secret, made.ID, fmt.Sprintf("# Diário\n\nfixo\n\nescrita %d\n", i), version), 200).json(t, &out)
		version = out.Version
		stored, err := e.first().GetDocument(t.Context(), made.ID)
		if err != nil {
			t.Fatal(err)
		}
		most = max(most, len(stored.Updates))
	}
	if most != 99 {
		t.Errorf("up to %d records, want 99", most)
	}
	e.srv.docs = real
	if got := e.readDoc(tok.Secret, made.ID); strings.TrimSpace(got.Markdown) != "# Diário\n\nfixo\n\nescrita 299" || got.Version != version {
		t.Errorf("after them: %+v", got)
	}
}

// Compaction leaves out nothing: the records of people come back in the one that stays, and
// with a damaged one in the middle none is touched, however many there are.
func TestCompactionLosesNothing(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	add := func(id string, n int) {
		for range n {
			e.storeUpdates(id, []byte{0, 0}) // a change that says nothing
		}
	}
	const more = "\nMais uma linha.\n"

	whole := e.create(tok, "")
	e.storeUpdates(whole.ID, richDocument(t))
	add(whole.ID, 98)
	read := e.readDoc(tok.Secret, whole.ID)
	var out documentWritten
	e.want(e.writeDoc(tok.Secret, whole.ID, read.Markdown+more, read.Version), 200).json(t, &out)
	if n := strings.Count(e.records(whole.ID), ":"); n != 1 {
		t.Errorf("the hundredth record left %d, want 1", n)
	}
	got := e.readDoc(tok.Secret, whole.ID)
	if strings.TrimSpace(got.Markdown) != strings.TrimSpace(read.Markdown+more) || got.Version != out.Version {
		t.Errorf("compacted:\n%s\nwant\n%s", got.Markdown, read.Markdown+more)
	}
	// What the Markdown does not show (a cell over two columns) is in the record too.
	if len(got.Warnings) != 1 || !strings.Contains(got.Warnings[0], "junta colunas ou linhas") {
		t.Errorf("warnings after the compaction = %q", got.Warnings)
	}

	// By size: few records, and the new one takes the sum over the ceiling.
	heavy := e.create(tok, "")
	e.storeUpdates(heavy.ID, richDocument(t))
	// The same 40 KB again and again: large to keep, and nothing to join.
	large := &ydoc{}
	large.text(large.element(yref{yroot, -1}, "paragraph"), strings.Repeat("a", 40_000))
	for range 20 {
		e.storeUpdates(heavy.ID, large.update())
	}
	read = e.readDoc(tok.Secret, heavy.ID)
	e.want(e.writeDoc(tok.Secret, heavy.ID, read.Markdown+more, read.Version), 200)
	if n := strings.Count(e.records(heavy.ID), ":"); n != 1 {
		t.Errorf("over the size it left %d records, want 1", n)
	}

	damaged := e.create(tok, "")
	e.storeUpdates(damaged.ID, richDocument(t), []byte("isto não é um registro"))
	add(damaged.ID, 120)
	before := e.records(damaged.ID)
	read = e.readDoc(tok.Secret, damaged.ID)
	e.want(e.writeDoc(tok.Secret, damaged.ID, read.Markdown+more, read.Version), 200).json(t, &out)
	if after := e.records(damaged.ID); !strings.HasPrefix(after, before+" ") || strings.Count(after, ":") != 123 {
		t.Errorf("with a damaged record the others changed: %d records", strings.Count(after, ":"))
	}
	if !strings.Contains(strings.Join(out.Warnings, " "), "não pôde ser lido") {
		t.Errorf("the damaged record is not told: %q", out.Warnings)
	}
	if got := e.readDoc(tok.Secret, damaged.ID); !strings.Contains(got.Markdown, "Mais uma linha.") {
		t.Errorf("with a damaged record the text was not written:\n%s", got.Markdown)
	}
	// Where it cannot be compacted it does not grow past what can be read back either.
	full := e.create(tok, "")
	e.storeUpdates(full.ID, richDocument(t), bytes.Repeat([]byte{0xff}, dsl.MaxDocument-len(richDocument(t))-10))
	before = e.records(full.ID)
	read = e.readDoc(tok.Secret, full.ID)
	if r := e.writeDoc(tok.Secret, full.ID, read.Markdown+more, read.Version); r.status != 413 {
		t.Errorf("a write that would pass the size, with a damaged record = %d %s", r.status, r.body)
	}
	if e.records(full.ID) != before {
		t.Error("a write that would pass the size changed the document")
	}
}

// The scope, the role of now, the workspace and the trash: refused, nothing stored, and a
// drawing that is there answers like one that is not.
func TestWhoWritesTheDocument(t *testing.T) {
	e, a, _ := twoTenants(t)
	write := e.token(alice, "read", "write")
	made := e.create(write, diagram)
	e.storeUpdates(made.ID, richDocument(t))
	version := e.readDoc(write.Secret, made.ID).Version
	before := e.records(made.ID)
	refused := func(what, secret, id string, status int) {
		t.Helper()
		if r := e.writeDoc(secret, id, "intruso\n", version); r.status != status || strings.Contains(string(r.body), made.ID) {
			t.Errorf("%s = %d %s, want %d", what, r.status, r.body, status)
		}
		if e.records(made.ID) != before {
			t.Fatalf("%s: the document changed", what)
		}
	}

	read := e.token(alice, "read", "comment")
	refused("a token without write", read.Secret, made.ID, 403)
	if _, offered := e.tools(read.Secret); offered["update_document"] != nil {
		t.Error("a token without write is offered update_document")
	}
	var theirs tokenResp
	e.want(e.do("POST", "/api/w/vizinho/tokens", bob, map[string]any{"name": "agente", "scopes": []string{"read", "write"}}), 201).json(t, &theirs)
	refused("the neighbour", theirs.Secret, made.ID, 404)
	refused("nobody's drawing", write.Secret, seedID(77, 3), 404)
	if r := e.writeDoc(theirs.Secret, made.ID, strings.Repeat("a", dsl.MaxMarkdown+1), -1); r.status != 404 {
		t.Errorf("the size of the text tells the neighbour the drawing exists: %d %s", r.status, r.body)
	}

	role := func(role string) {
		e.sql(`UPDATE memberships SET role = $2 WHERE user_id = (SELECT id FROM users WHERE email = $1)`, alice, role)
		e.srv.forgetUsers()
	}
	status := func(status string) {
		e.sql(`UPDATE workspaces SET status = $2 WHERE id = $1`, a, status)
		e.srv.forgetUsers()
	}
	trash := func(when string) { e.sql(`UPDATE scenes SET deleted_at = `+when+` WHERE id = $1`, made.ID) }

	role("viewer")
	refused("who became a viewer", write.Secret, made.ID, 403)
	role("owner")
	status("suspended")
	refused("a suspended workspace", write.Secret, made.ID, 403)
	status("active")
	trash("now()")
	refused("the trash", write.Secret, made.ID, 404)
	trash("NULL")

	// The same while the write waits for the conversion: it is looked at again before it stores.
	e.srv.docs = writer(1_200, exportSlots)
	for name, c := range map[string]struct {
		do, undo func()
		status   int
	}{
		"became a viewer meanwhile": {func() { role("viewer") }, func() { role("owner") }, 403},
		"left meanwhile": {func() {
			e.sql(`DELETE FROM memberships WHERE workspace_id = $1 AND user_id = (SELECT id FROM users WHERE email = $2)`, a, alice)
			e.srv.forgetUsers()
		}, func() {
			e.sql(`INSERT INTO memberships (workspace_id, user_id, role) SELECT $1, id, 'owner' FROM users WHERE email = $2`, a, alice)
			e.srv.forgetUsers()
		}, 401},
		"suspended meanwhile": {func() { status("suspended") }, func() { status("active") }, 403},
		"trashed meanwhile":   {func() { trash("now()") }, func() { trash("NULL") }, 404},
		"revoked meanwhile": {func() { e.sql(`UPDATE api_tokens SET revoked_at = now() WHERE id = $1`, write.Token.ID) },
			func() { e.sql(`UPDATE api_tokens SET revoked_at = NULL WHERE id = $1`, write.Token.ID) }, 401},
	} {
		answer := make(chan resp)
		go func() { answer <- e.writeDoc(write.Secret, made.ID, "novo\n", version) }()
		time.Sleep(600 * time.Millisecond)
		c.do()
		r := <-answer
		c.undo()
		if r.status != c.status || e.records(made.ID) != before {
			t.Errorf("%s = %d %s, want %d; changed: %v", name, r.status, r.body, c.status, e.records(made.ID) != before)
		}
	}
	// And with none of that, the same write goes in.
	e.want(e.writeDoc(write.Secret, made.ID, "novo\n", version), 200)
}

// A token that writes and does not read learns nothing of the text that is there, by either
// door: not from a refusal, not from a warning, and not by guessing the version and the text.
func TestWriteWithoutReadDoesNotSeeTheDocument(t *testing.T) {
	e := setup(t)
	e.srv.agentLimit = newLimiter(6000, 1000)
	reads, writes := e.token(editor, "read", "write"), e.token(editor, "write")
	s, offered := e.tools(writes.Secret)
	if offered["update_document"] == nil || offered["get_document"] != nil {
		t.Fatalf("a write token is offered %v", keys(offered))
	}
	doors := map[string]func(id string, body map[string]any) string{
		"route": func(id string, body map[string]any) string {
			r := e.agent("PUT", "/api/v1/scenes/"+id+"/document", writes.Secret, body)
			return fmt.Sprint(r.status, " ", string(r.body))
		},
		"tool": func(id string, body map[string]any) string {
			args := map[string]any{"id": id}
			for k, v := range body {
				args[k] = v
			}
			text, failed := e.call(s, "update_document", args, nil)
			return fmt.Sprint(failed, " ", text)
		},
	}
	// The document, and one of the same shape with other words.
	fill := func(word string) (sceneRead, sceneDocument) {
		made := e.create(reads, "")
		e.storeUpdates(made.ID, richDocument(t))
		doc := e.readDoc(reads.Secret, made.ID)
		if word != "" {
			e.want(e.writeDoc(reads.Secret, made.ID, strings.ReplaceAll(doc.Markdown, "citado", word), doc.Version), 200)
			doc = e.readDoc(reads.Secret, made.ID)
		}
		return made, doc
	}
	numbers := regexp.MustCompile(`"(id|version)":("[^"]*"|\d+)`)
	for door, write := range doors {
		// Every answer is the same over the two documents, but for the id and the version.
		for name, body := range map[string]func(guess string, version int64) map[string]any{
			"no version":  func(g string, _ int64) map[string]any { return map[string]any{"markdown": g} },
			"old version": func(g string, v int64) map[string]any { return map[string]any{"markdown": g, "version": v - 1} },
			"not converted": func(_ string, v int64) map[string]any {
				return map[string]any{"markdown": strings.Repeat(">", 50), "version": v}
			},
			"too large": func(_ string, v int64) map[string]any {
				return map[string]any{"markdown": strings.Repeat("a", dsl.MaxMarkdown+1), "version": v}
			},
			"a guess of all": func(g string, v int64) map[string]any { return map[string]any{"markdown": g, "version": v} },
			// The merged cell goes, and passages change places: a reader is warned of both.
			"over it all": func(g string, v int64) map[string]any {
				return map[string]any{"markdown": "> citado\n\n## Plano de pagamento\n\n| Nome |\n| --- |\n| api e db |\n", "version": v}
			},
		} {
			right, doc := fill("")
			wrong, other := fill("diferente")
			hit, miss := write(right.ID, body(doc.Markdown, doc.Version)), write(wrong.ID, body(doc.Markdown, other.Version))
			if a, b := numbers.ReplaceAllString(hit, ""), numbers.ReplaceAllString(miss, ""); a != b {
				t.Errorf("%s, %s tells what is there:\n%s\n%s", door, name, hit, miss)
			}
			for _, part := range []string{"pagamento", "citado", "diferente", "junta colunas", "não pôde ser lido", "mesmo texto de antes"} {
				if strings.Contains(hit+miss, part) {
					t.Errorf("%s, %s answers with %q: %s %s", door, name, part, hit, miss)
				}
			}
			// The version moves even when the guess was the very text, which stays the same.
			if name == "a guess of all" {
				for id, was := range map[string]int64{right.ID: doc.Version, wrong.ID: other.Version} {
					if now := e.readDoc(reads.Secret, id); now.Version == was || now.Markdown != doc.Markdown {
						t.Errorf("%s: after the guess the version was %d and is %d", door, was, now.Version)
					}
				}
			}
		}
	}
}

// Hostile text by both doors: what is stored has no address the editor would not take, and
// what is refused leaves no record.
func TestHostileMarkdownByBothDoors(t *testing.T) {
	e := setup(t)
	e.srv.agentLimit = newLimiter(6000, 1000)
	tok := e.token(editor, "read", "write")
	s, _ := e.tools(tok.Secret)
	doors := map[string]func(id, markdown string) (int, string){
		"route": func(id, markdown string) (int, string) {
			r := e.writeDoc(tok.Secret, id, markdown, -1)
			return r.status, string(r.body)
		},
		"tool": func(id, markdown string) (int, string) {
			text, failed := e.call(s, "update_document", map[string]any{"id": id, "markdown": markdown}, nil)
			if failed {
				return 0, text
			}
			return 200, text
		},
	}
	link := regexp.MustCompile(`[^\\]\]\((?i:javascript|data|vbscript)`) // not the escaped brackets of a text
	for door, write := range doors {
		for _, markdown := range []string{
			"<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n",
			"[a](javascript:alert(1)) [b](JaVaScRiPt&colon;alert(1)) [c](data:text/html,x) <javascript:alert(1)>\n",
			"![x](javascript:alert(1))\n\n| a |\n| --- |\n| <iframe src=//example.com> [d](vbscript:x) |\n",
		} {
			made := e.create(tok, "")
			if status, said := write(made.ID, markdown); status != 200 || !strings.Contains(said, "warnings") {
				t.Errorf("%s, %q = %d %s", door, markdown, status, said)
			}
			// An address is an attribute of the link in the record: there is none here.
			var raw []byte
			e.sqlRow(`SELECT string_agg(data, ''::bytea) FROM scene_doc_updates WHERE scene_id = $1`, []any{made.ID}, &raw)
			if len(raw) == 0 || strings.Contains(string(raw), "href") {
				t.Errorf("%s, %q left a link in the record: %q", door, markdown, raw)
			}
			if got := e.readDoc(tok.Secret, made.ID).Markdown; link.MatchString(got) {
				t.Errorf("%s, %q is read back as a link: %s", door, markdown, got)
			}
		}
		for name, c := range map[string]struct {
			markdown string
			status   int
			says     string
		}{
			"nested too deep":      {strings.Repeat(">", 5_000) + " a\n", 422, "20 níveis"},
			"too many parts":       {strings.Repeat("a\n\n", 30_000), 422, ""},
			"over the size":        {strings.Repeat("a", dsl.MaxMarkdown+1), 413, "too large"},
			"a figure out of form": {"![x](draw:figura/slide?ids=a&x=<b>)\n", 422, ""},
		} {
			made := e.create(tok, "")
			status, said := write(made.ID, c.markdown)
			if status == 200 || (door == "route" && status != c.status) || !strings.Contains(said, c.says) || !strings.Contains(said, "nothing was written") {
				t.Errorf("%s, %s = %d %.300s", door, name, status, said)
			}
			if e.records(made.ID) != "" {
				t.Errorf("%s, %s was refused and left a record", door, name)
			}
		}
		// Over the body: refused before any of it is read as Markdown.
		made := e.create(tok, "")
		if door == "route" {
			if r := e.writeDoc(tok.Secret, made.ID, strings.Repeat("a", maxAgentBody), -1); r.status != 413 || e.records(made.ID) != "" {
				t.Errorf("over the body = %d %s", r.status, r.body)
			}
		}
	}
}

// Every way the engine gives up is an answer with its reason, and stores nothing.
func TestAWriteTheEngineDoesNotMakeStoresNothing(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	made := e.create(tok, "")
	e.storeUpdates(made.ID, richDocument(t))
	version := e.readDoc(tok.Secret, made.ID).Version
	before := e.records(made.ID)
	real := e.srv.docs
	defer func() { e.srv.docs = real }()
	script := func(body string, timeout time.Duration) *dsl.Engine {
		return dsl.New([]byte("globalThis.drawApplyMarkdown = () => { "+body+" };"), 1, timeout)
	}
	full := script("for (;;) {}", 20*time.Second)
	go func() { _, _ = full.ApplyMarkdown(context.Background(), nil, "a") }()
	time.Sleep(time.Second)
	for name, c := range map[string]struct {
		docs   *dsl.Engine
		status int
		says   string
	}{
		"time":        {script("for (;;) {}", time.Second), 422, "too long"},
		"memory":      {script(`const all = []; for (;;) all.push(new Uint8Array(1 << 20).fill(1));`, documentTimeout), 422, "too much memory"},
		"busy":        {full, 503, "try again"},
		"an error":    {script(`throw new Error("segredo do servidor")`, time.Second), 422, "could not be converted"},
		"too large":   {script(`return JSON.stringify({ tooLarge: true })`, time.Second), 413, "read back"},
		"unreadable":  {script(`return JSON.stringify({ unreadable: true })`, time.Second), 422, "damaged"},
		"its problem": {script(`return JSON.stringify({ problem: "fundo demais" })`, time.Second), 422, "fundo demais"},
	} {
		e.srv.docs = c.docs
		r := e.writeDoc(tok.Secret, made.ID, "novo\n", version)
		if r.status != c.status || !strings.Contains(string(r.body), c.says) || strings.Contains(string(r.body), "segredo") {
			t.Errorf("%s = %d %s, want %d with %q", name, r.status, r.body, c.status, c.says)
		}
		if r.status == 503 && r.header.Get("Retry-After") == "" {
			t.Errorf("%s: no Retry-After", name)
		}
		if e.records(made.ID) != before {
			t.Errorf("%s: the document changed", name)
		}
	}
	// A stored document over what is converted is refused before it is read.
	e.srv.docs = real
	e.storeUpdates(made.ID, make([]byte, dsl.MaxDocument))
	var last int64
	e.sqlRow(`SELECT max(id) FROM scene_doc_updates WHERE scene_id = $1`, []any{made.ID}, &last)
	if r := e.writeDoc(tok.Secret, made.ID, "novo\n", last); r.status != http.StatusRequestEntityTooLarge {
		t.Errorf("over the size stored = %d %s", r.status, r.body)
	}
}

// What the others receive when an agent writes (AGENTS.md, live messages): that the document
// changed, and not a byte of it. And nobody in the room can make one up.
func TestTheLiveMessageOfAWriteHasNoContent(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	made := e.create(tok, "")
	other := e.create(tok, "")
	var view store.ShareLink
	e.want(e.do("POST", "/api/scenes/"+made.ID+"/shares", admin, map[string]string{"mode": "view"}), 201).json(t, &view)
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	member := e.live(ctx, "/api/scenes/"+made.ID+"/ws", "X-Forwarded-Email", editor)
	elsewhere := e.live(ctx, "/api/scenes/"+other.ID+"/ws", "X-Forwarded-Email", editor)
	guest := e.live(ctx, "/api/public/s/"+view.Token+"/ws?name=Ana")
	member.next(ctx) // the guest came in
	frame := func(c *websocket.Conn) string {
		_, data, err := c.Read(ctx)
		if err != nil {
			t.Fatal(err)
		}
		return string(data)
	}

	hostile := `<script>alert(1)</script> "},{"t":"reload"} {"t":"doc","u":"AAA="} segredo` + "\n"
	version := int64(-1)
	for i := range 2 {
		var out documentWritten
		e.want(e.writeDoc(tok.Secret, made.ID, strings.Repeat(hostile, i+1), version), 200).json(t, &out)
		version = out.Version
		for who, c := range map[string]*liveConn{"member": member, "guest": guest} {
			if got := frame(c.c); got != `{"t":"document"}` {
				t.Errorf("the %s received %s", who, got)
			}
		}
	}
	// A refused write tells nobody.
	e.want(e.writeDoc(tok.Secret, made.ID, "x\n", version-1), 409)
	e.want(e.writeDoc(tok.Secret, made.ID, strings.Repeat(">", 5_000), version), 422)

	// A guest who only reads sends the same message, with a text in it: it goes as a relay of
	// theirs, which the editor does not take for the server's.
	if err := guest.c.Write(ctx, websocket.MessageText, []byte(`{"t":"document","markdown":"intruso"}`)); err != nil {
		t.Fatal(err)
	}
	var relayed struct {
		T, From string
	}
	if got := frame(member.c); json.Unmarshal([]byte(got), &relayed) != nil || relayed.T != "relay" || relayed.From != guest.id {
		t.Errorf("a made up message arrived as %s", got)
	}
	// The other drawing's room heard nothing: the next thing there is its own.
	e.want(e.writeDoc(tok.Secret, other.ID, "outro\n", -1), 200)
	if got := frame(elsewhere.c); got != `{"t":"document"}` {
		t.Errorf("the other room received %s", got)
	}
}

// Agents that write without pause do not turn away the reads, the writes nor the export of
// another workspace: writing stands in the same line as reading.
func TestTheWritesOfAWorkspaceDoNotDenyAnother(t *testing.T) {
	e, _, _ := twoTenants(t)
	e.srv.docs = writer(6_000, exportSlots)
	// The export does not stand in the line: it has the slot agents leave free, and stops theirs.
	if d := writesOfAnother(t, e, "um\n", "outro\n"); d > 6*time.Second {
		t.Errorf("the export waited %v for the agents", d)
	}
}

// The same with the real converter and the slowest text it takes (docs/limites.md): how long
// depends on the machine, so it is only measured. DRAW_MEASURE=1 go test -run MeasureWrites
func TestMeasureWritesOfAnotherWorkspace(t *testing.T) {
	if os.Getenv("DRAW_MEASURE") == "" {
		t.Skip("DRAW_MEASURE=1 measures")
	}
	e, _, _ := twoTenants(t)
	text := func(mark string) string {
		var b strings.Builder
		for i := range 5_900 {
			fmt.Fprintf(&b, "%sa%d%s\n\n", mark, i, mark)
		}
		return b.String()
	}
	t.Logf("the export took %v", writesOfAnother(t, e, text("**"), text("*")))
}

// writesOfAnother has two agents of a workspace writing the texts in turns without pause,
// while the neighbour reads, writes and exports. It returns how long the export took.
func writesOfAnother(t *testing.T, e *env, texts ...string) time.Duration {
	freeExports(e)
	e.srv.agentLimit = newLimiter(6000, 1000)
	hostile := e.token(alice, "read", "write")
	var theirs tokenResp
	e.want(e.do("POST", "/api/w/vizinho/tokens", bob, map[string]any{"name": "agente", "scopes": []string{"read", "write"}}), 201).json(t, &theirs)
	mine := e.create(theirs, "")
	e.storeUpdates(mine.ID, []byte{0, 0})

	var stop atomic.Bool
	var writers sync.WaitGroup
	for range 2 { // one in the line, one behind it
		heavy := e.create(hostile, "")
		writers.Go(func() {
			for i, version := 0, int64(0); !stop.Load(); i++ {
				var out documentWritten
				if r := e.writeDoc(hostile.Secret, heavy.ID, texts[i%len(texts)], version); r.status == 200 {
					_ = json.Unmarshal(r.body, &out)
					version = out.Version
				}
			}
		})
	}
	defer writers.Wait()
	defer stop.Store(true)
	time.Sleep(time.Second) // into a conversion of theirs
	took := func(what string, f func() resp) {
		t.Helper()
		start := time.Now()
		r := f()
		t.Logf("%s of the other workspace: %d in %v", what, r.status, time.Since(start).Round(time.Millisecond))
		if r.status != 200 {
			t.Errorf("%s of the other workspace = %d %.200s", what, r.status, r.body)
		}
	}
	var read sceneDocument
	took("a read", func() resp {
		r := e.agent("GET", "/api/v1/scenes/"+mine.ID+"/document", theirs.Secret, nil)
		_ = json.Unmarshal(r.body, &read)
		return r
	})
	took("a write", func() resp { return e.writeDoc(theirs.Secret, mine.ID, "meu\n", read.Version) })
	start := time.Now()
	took("the export", func() resp { return e.do("GET", exportPath, bob, nil) })
	return time.Since(start)
}

// byOne is a paragraph of that many letters, written at once by one person.
func byOne(letters int) []byte {
	d := &ydoc{client: browser}
	d.text(d.element(yref{yroot, -1}, "paragraph"), strings.Repeat("a", letters))
	return d.update()
}

// typedByTwo is a paragraph that two people typed a letter each in turn: every letter is a piece
// of its own, and none joins the one beside it.
func typedByTwo(letters int) []byte {
	var by [2][]byte
	// Client 1: the paragraph (clock 0), its text (clock 1) and the first letter (clock 2).
	by[0] = ystring(yuint(ystring(yuint(append(by[0], 7), 1), "document"), 3), "paragraph")
	by[0] = yuint(yuint(yuint(append(by[0], 7, 0), 1), 0), 6)
	by[0] = ystring(yuint(yuint(append(by[0], 4, 0), 1), 1), "a")
	for i := 1; i < letters; i++ {
		// The letter before is of the other: client 1 has the even ones, from clock 2, and client 2
		// the odd ones, from clock 0.
		who, left := i%2, [2]int{2, i/2 - 1}
		if who == 1 {
			left = [2]int{1, 2 + i/2}
		}
		by[who] = ystring(yuint(yuint(append(by[who], 4|0x80), left[0]), left[1]), "a")
	}
	out := yuint(nil, 2)
	out = append(yuint(yuint(yuint(out, (letters+1)/2+2), 1), 0), by[0]...)
	out = append(yuint(yuint(yuint(out, letters/2), 2), 0), by[1]...)
	return yuint(out, 0)
}

// byManyHands is a document of empty paragraphs, each by a copy of its own, in Yjs encoding v1:
// deleted, every one leaves a mark of its own, and what results of a write over it grows.
func byManyHands(count int) []byte {
	out := yuint(nil, count)
	for i := range count {
		out = yuint(yuint(yuint(out, 1), 1000+i), 0) // one struct of this client, from clock 0
		if i == 0 {
			out = ystring(yuint(append(out, 7), 1), "document")
		} else {
			out = yuint(yuint(append(out, 7|0x80), 1000+i-1), 0)
		}
		out = ystring(yuint(out, 3), "paragraph")
	}
	return append(out, 0)
}

// linked is a short Markdown that makes a document as large as wanted: each "[a]" repeats the
// address. 101 of them are a little under dsl.MaxDocument.
func linked(links int) string {
	return "[a]: https://example.com/" + strings.Repeat("x", 10_000) + "\n\n" + strings.Repeat("[a] b ", links)
}

// A token that does not read gets, for each Markdown, either the answer it would get over an
// empty document, or the one the stored document gives to every Markdown that is not too large by
// itself: the two reasons of a 413 do not mix, however much was written there and by how many
// (inherited from the audit of #518).
func TestTheSizeRefusalOfAWriteOnlyTokenDoesNotDependOnTheDocument(t *testing.T) {
	e := setup(t)
	e.srv.agentLimit = newLimiter(6000, 1000)
	reads, writes := e.token(editor, "read", "write"), e.token(editor, "write")
	const storedTooLarge = "413 the stored document is too large to be changed without the read scope; nothing was written []"
	answer := func(over string, stored [][]byte, markdown string) string {
		made := e.create(reads, "")
		var version int64
		switch {
		case over == "the same text" && strings.HasPrefix(markdown, "[a]: ") && len(markdown) > 10_500:
			// What the reader may not write either: there is no such document.
			return ""
		case over == "the same text":
			var out documentWritten
			e.want(e.writeDoc(reads.Secret, made.ID, markdown, -1), 200).json(t, &out)
			version = out.Version
		case len(stored) > 0:
			for _, record := range stored {
				e.storeUpdates(made.ID, record)
			}
			e.sqlRow(`SELECT max(id) FROM scene_doc_updates WHERE scene_id = $1`, []any{made.ID}, &version)
		}
		before := e.records(made.ID)
		r := e.writeDoc(writes.Secret, made.ID, markdown, version)
		if r.status != 200 && e.records(made.ID) != before {
			t.Errorf("%s: a refused write changed the document", over)
		}
		var out struct {
			Error    string
			Warnings []string
		}
		r.json(t, &out)
		warnings := slices.DeleteFunc(out.Warnings, func(w string) bool { return w == writeOnlyWarning }) // there is one only over a document
		return fmt.Sprint(r.status, " ", out.Error, " ", warnings)
	}
	for links, want := range map[int]string{0: "200", 1: "200", 75: "200", 80: "413", 101: "413"} {
		markdown := linked(links)
		empty := answer("nothing", nil, markdown)
		if !strings.HasPrefix(empty, want) || empty == storedTooLarge {
			t.Errorf("%d links over nothing = %.200s, want %s", links, empty, want)
		}
		for _, c := range []struct {
			over   string
			stored [][]byte
			want   string
		}{
			{"the same text", nil, empty},
			{"4000 copies", [][]byte{byManyHands(4_000)}, empty},
			{"12000 copies", [][]byte{byManyHands(12_000)}, empty},
			// With everything erased it still keeps too much.
			{"20000 copies", [][]byte{byManyHands(20_000)}, storedTooLarge},
			// More pieces than are joined with the heaviest Markdown in the time and memory of a conversion.
			{"107,000 letters typed by two", [][]byte{typedByTwo(107_000)}, storedTooLarge},
			// A record that cannot be read: the records stay, and what counts is them.
			{"200 KB and a damaged record", [][]byte{byOne(200_000), []byte("isto não é um registro")}, empty},
			{"600 KB and a damaged record", [][]byte{byOne(600_000), []byte("isto não é um registro")}, storedTooLarge},
		} {
			// A Markdown too large by itself is refused before the stored document is opened.
			if !strings.HasPrefix(empty, "200") {
				c.want = empty
			}
			if got := answer(c.over, c.stored, markdown); got != c.want && got != "" {
				t.Errorf("%d links over %s = %.200s, want %.200s", links, c.over, got, c.want)
			}
		}
	}
}

// The number that names each copy of the document is drawn among few in the server's
// interpreter, so whoever wrote before may have had any of them. The text of a write without the
// read scope stays all the same.
func TestTheTextWrittenWithoutReadStaysWhoeverWroteBefore(t *testing.T) {
	e := setup(t)
	full := e.token(editor, "read", "write")
	writeOnly := e.token(editor, "write")
	made := e.create(full, "")
	for client := 1; client < 256; client++ {
		d := &ydoc{client: client}
		d.text(d.element(yref{yroot, -1}, "paragraph"), strings.Repeat("a", 100))
		e.storeUpdates(made.ID, d.update())
	}
	version := e.readDoc(full.Secret, made.ID).Version
	e.want(e.writeDoc(writeOnly.Secret, made.ID, "o texto novo\n", version), 200)
	if got := e.readDoc(full.Secret, made.ID).Markdown; got != "o texto novo\n" {
		t.Errorf("after the write: %.100q", got)
	}
}

// What a person types at the same time, in a passage the agent did not change, stays (#518):
// with and without the read scope, whether the text written is the same or another passage of it
// changed. The person starts from the document as it was before the write.
func TestWhatAPersonTypesMeanwhileStaysWithAndWithoutRead(t *testing.T) {
	e := setup(t)
	e.srv.agentLimit = newLimiter(6000, 1000)
	full := e.token(editor, "read", "write")
	writeOnly := e.token(editor, "write")
	for name, tok := range map[string]tokenResp{"with read": full, "without read": writeOnly} {
		for markdown, want := range map[string]string{
			"um\n\ndois\n":          "um\n\ndois e a pessoa\n",
			"um mudado\n\ndois\n":   "um mudado\n\ndois e a pessoa\n",
			"novo\n\num\n\ndois\n":  "novo\n\num\n\ndois e a pessoa\n",
			"dois\n":                "dois e a pessoa\n",
			"um\n\ndois\n\nfinal\n": "um\n\ndois e a pessoa\n\nfinal\n",
		} {
			made := e.create(full, "")
			update, at := paragraphs("um", "dois")
			e.storeUpdates(made.ID, update)
			version := e.readDoc(full.Secret, made.ID).Version
			e.want(e.writeDoc(tok.Secret, made.ID, markdown, version), 200)
			// It arrives after the write, and was made before it.
			e.storeUpdates(made.ID, typed(browser, at[1], " e a pessoa"))
			if got := e.readDoc(full.Secret, made.ID).Markdown; got != want {
				t.Errorf("%s, %q: read %q, want %q", name, markdown, got, want)
			}
		}
	}
	// The same of a passage changed by edit_document, in the paragraph beside or in the one typed in.
	for old, want := range map[string]string{"um": "UM\n\ndois e a pessoa\n", "do": "um\n\nDOis e a pessoa\n"} {
		made := e.create(full, "")
		update, at := paragraphs("um", "dois")
		e.storeUpdates(made.ID, update)
		e.want(e.editDoc(full.Secret, made.ID, -1, old, strings.ToUpper(old)), 200)
		e.storeUpdates(made.ID, typed(browser, at[1], " e a pessoa"))
		if got := e.readDoc(full.Secret, made.ID).Markdown; got != want {
			t.Errorf("edit of %q: read %q, want %q", old, got, want)
		}
	}
}
