package server

import (
	"context"
	"fmt"
	"reflect"
	"regexp"
	"strings"
	"sync/atomic"
	"testing"
	"time"
	"unicode/utf16"

	"github.com/jackc/pgx/v5"

	"github.com/renatobardi/oute-draw/internal/dsl"
)

// Changing passages of a drawing's document as an agent (#519).

// editedDoc is what a change of passages answers: what a write answers, and the new Markdown.
type editedDoc struct {
	documentWritten
	Markdown string `json:"markdown"`
}

// editDoc sends edits by the route, as pairs of old and new; a version under 0 is left out.
func (e *env) editDoc(secret, id string, version int64, pairs ...string) resp {
	e.t.Helper()
	edits := []codeEdit{}
	for i := 0; i+1 < len(pairs); i += 2 {
		edits = append(edits, codeEdit{pairs[i], pairs[i+1]})
	}
	body := map[string]any{"edits": edits}
	if version >= 0 {
		body["version"] = version
	}
	return e.agent("POST", "/api/v1/scenes/"+id+"/document/edits", secret, body)
}

const editable = agentText + "\n## Passos\n\n- um\n- dois\n- três\n\n> citação\n\n![Seleção](draw:figura/selection?ids=a,b)\n\nFim do texto.\n"

var figureLine = regexp.MustCompile(`(?m)^!\[.*\]\(draw:.*\)$`)

// Changing a passage changes that passage: the rest of the document and the figures are read as
// they were, by the route and by the tool, and who has the drawing open is told.
func TestAnEditChangesOnlyThePassage(t *testing.T) {
	e := setup(t)
	e.srv.agentLimit = newLimiter(6000, 1000)
	tok := e.token(editor, "read", "write")
	s, offered := e.tools(tok.Secret)
	if offered["edit_document"] == nil {
		t.Fatal("edit_document is not offered")
	}
	made := e.create(tok, diagram)
	e.want(e.writeDoc(tok.Secret, made.ID, editable, -1), 200)
	before := e.readDoc(tok.Secret, made.ID)
	figures := figureLine.FindAllString(before.Markdown, -1)
	if len(figures) != 2 {
		t.Fatalf("the figures of\n%s", before.Markdown)
	}

	ctx, cancel := context.WithTimeout(t.Context(), 60*time.Second)
	defer cancel()
	open := e.live(ctx, "/api/scenes/"+made.ID+"/ws", "X-Forwarded-Email", editor)

	// One passage of each kind of block.
	for name, c := range map[string]struct{ old, new string }{
		"a paragraph":    {"Texto com", "Prosa com"},
		"a heading":      {"## Plano", "## Rumo"},
		"a table cell":   {"ana", "bia"},
		"a code block":   {"Println(1)", "Println(2)"},
		"a list item":    {"- dois", "- quatro"},
		"a removed item": {"- três\n", ""},
		"a quote":        {"> citação", "> outra citação"},
		"the last words": {"Fim do texto.", "Fim."},
	} {
		var got editedDoc
		e.want(e.editDoc(tok.Secret, made.ID, -1, c.old, c.new), 200).json(t, &got)
		want := strings.Replace(before.Markdown, c.old, c.new, 1)
		after := e.readDoc(tok.Secret, made.ID)
		if got.Markdown != want || after.Markdown != want {
			t.Errorf("%s: answered\n%q\nread\n%q\nwant\n%q", name, got.Markdown, after.Markdown, want)
		}
		if got.ID != made.ID || got.URL != made.URL || got.Version != after.Version || got.Version <= before.Version || got.Warnings == nil || len(got.Warnings) != 0 {
			t.Errorf("%s = %+v, version before %d", name, got.documentWritten, before.Version)
		}
		if now := figureLine.FindAllString(after.Markdown, -1); !reflect.DeepEqual(now, figures) {
			t.Errorf("%s: the figures are %q, were %q", name, now, figures)
		}
		if m := open.next(ctx); m["t"] != "document" || len(m) != 1 {
			t.Errorf("%s: who has it open got %v", name, m)
		}
		before = after
	}

	// Several in order, each on what the one before left, by the tool.
	var byTool editedDoc
	if text, failed := e.call(s, "edit_document", map[string]any{"id": made.ID,
		"edits": []codeEdit{{"Prosa com", "Lista de"}, {"Lista de **negrito**", "Só **negrito**"}}}, &byTool); failed {
		t.Fatal(text)
	}
	if want := strings.Replace(before.Markdown, "Prosa com", "Só", 1); byTool.Markdown != want {
		t.Errorf("by the tool:\n%q\nwant\n%q", byTool.Markdown, want)
	}

	// What the Markdown does not show stays in the blocks that were not changed.
	rich := e.create(tok, "")
	e.storeUpdates(rich.ID, richDocument(t))
	old := e.readDoc(tok.Secret, rich.ID)
	if len(old.Warnings) == 0 {
		t.Fatal("the rich document has nothing Markdown does not show")
	}
	var got editedDoc
	e.want(e.editDoc(tok.Secret, rich.ID, -1, "> citado", "> citado de novo"), 200).json(t, &got)
	after := e.readDoc(tok.Secret, rich.ID)
	if after.Markdown != strings.Replace(old.Markdown, "> citado", "> citado de novo", 1) || !reflect.DeepEqual(after.Warnings, old.Warnings) || len(got.Warnings) != 0 {
		t.Errorf("rich document: %q, warnings %q (were %q), said %q", after.Markdown, after.Warnings, old.Warnings, got.Warnings)
	}

	// Each call has its line in the trail.
	var lines int
	e.sqlRow(`SELECT count(*) FROM api_calls WHERE scene_id = $1 AND (tool = 'edit_document' OR route = '/api/v1/scenes/{id}/document/edits') AND status = 200`, []any{made.ID}, &lines)
	if lines != 9 {
		t.Errorf("%d lines in the trail, want 9", lines)
	}
}

// What an edit brings in goes through the conversion and the limits of a whole write (#517).
func TestAHostileNewGoesThroughTheSameConversion(t *testing.T) {
	e := setup(t)
	e.srv.agentLimit = newLimiter(6000, 1000)
	tok := e.token(editor, "read", "write")
	s, _ := e.tools(tok.Secret)
	doors := map[string]func(id, new string) (int, string){
		"route": func(id, new string) (int, string) {
			r := e.editDoc(tok.Secret, id, -1, "aqui", new)
			return r.status, string(r.body)
		},
		"tool": func(id, new string) (int, string) {
			text, failed := e.call(s, "edit_document", map[string]any{"id": id, "edits": []codeEdit{{"aqui", new}}}, nil)
			if failed {
				return 0, text
			}
			return 200, text
		},
	}
	start := func() string {
		made := e.create(tok, "")
		e.want(e.writeDoc(tok.Secret, made.ID, "Antes.\n\naqui\n\nDepois.\n", -1), 200)
		return made.ID
	}
	link := regexp.MustCompile(`[^\\]\]\((?i:javascript|data|vbscript)`)
	for door, edit := range doors {
		for _, hostile := range []string{
			"<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>",
			"[a](javascript:alert(1)) [b](JaVaScRiPt&colon;alert(1)) [c](data:text/html,x) <javascript:alert(1)>",
			"![x](javascript:alert(1))\n\n| a |\n| --- |\n| <iframe src=//example.com> [d](vbscript:x) |",
		} {
			id := start()
			if status, said := edit(id, hostile); status != 200 || strings.Contains(said, `"warnings":[]`) {
				t.Errorf("%s, %q = %d %s", door, hostile, status, said)
			}
			var raw []byte
			e.sqlRow(`SELECT string_agg(data, ''::bytea) FROM scene_doc_updates WHERE scene_id = $1`, []any{id}, &raw)
			if strings.Contains(string(raw), "href") {
				t.Errorf("%s, %q left a link in the record: %q", door, hostile, raw)
			}
			got := e.readDoc(tok.Secret, id).Markdown
			if link.MatchString(got) || !strings.HasPrefix(got, "Antes.\n") || !strings.HasSuffix(got, "Depois.\n") {
				t.Errorf("%s, %q is read back as %q", door, hostile, got)
			}
		}
		for name, c := range map[string]struct {
			new    string
			status int
			says   string
		}{
			"nested too deep":      {strings.Repeat(">", 5_000) + " a", 422, "20 níveis"},
			"too many parts":       {strings.Repeat("a\n\n", 30_000), 422, "partes demais"},
			"over the size":        {strings.Repeat("a", dsl.MaxMarkdown+1), 413, "too large"},
			"a figure out of form": {"![x](draw:figura/slide?ids=a&x=<b>)", 422, "Figura"},
			"a result too large":   {"\n\n" + linked(120), 413, "read back"},
		} {
			id := start()
			before := e.records(id)
			status, said := edit(id, c.new)
			if status == 200 || (door == "route" && status != c.status) || !strings.Contains(said, c.says) || !strings.Contains(said, "nothing was") {
				t.Errorf("%s, %s = %d %.300s", door, name, status, said)
			}
			if e.records(id) != before {
				t.Errorf("%s, %s was refused and changed the document", door, name)
			}
		}
	}
}

// An edit that does not hold refuses all of them, says which, and the stored document stays as
// it was to the byte: an old that is not there, that is there more than once, or empty.
func TestAnEditThatDoesNotHoldChangesNothing(t *testing.T) {
	e := setup(t)
	e.srv.agentLimit = newLimiter(6000, 1000)
	tok := e.token(editor, "read", "write")
	s, _ := e.tools(tok.Secret)
	made := e.create(tok, "")
	e.want(e.writeDoc(tok.Secret, made.ID, "um dois\n\ndois três\n\nquatro\n", -1), 200)
	before := e.records(made.ID)
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	open := e.live(ctx, "/api/scenes/"+made.ID+"/ws", "X-Forwarded-Email", editor)

	many := make([]string, 0, 2*(maxEdits+1))
	for range maxEdits + 1 {
		many = append(many, "quatro", "quatro")
	}
	for name, c := range map[string]struct {
		pairs  []string
		status int
		says   string
	}{
		"not there":                  {[]string{"cinco", "x"}, 422, "edit 1: old is not in the document"},
		"there twice":                {[]string{"dois", "x"}, 422, "edit 1: old occurs 2 times"},
		"empty":                      {[]string{"", "x"}, 400, "edit 1: old is empty"},
		"the second is not there":    {[]string{"quatro", "4", "cinco", "x"}, 422, "edit 2: old is not in the document"},
		"the third is empty":         {[]string{"quatro", "4", "três", "3", "", "x"}, 400, "edit 3: old is empty"},
		"gone by the one before":     {[]string{"quatro", "4", "quatro", "5"}, 422, "edit 2: old is not in the document"},
		"twice after the one before": {[]string{"quatro", "três", "três", "x"}, 422, "edit 2: old occurs 2 times"},
		"no edit":                    {nil, 400, "from 1 to 100 edits"},
		"too many":                   {many, 400, "from 1 to 100 edits"},
		"over the size together":     {[]string{"um", strings.Repeat("a", dsl.MaxMarkdown)}, 413, "too large"},
	} {
		r := e.editDoc(tok.Secret, made.ID, -1, c.pairs...)
		if r.status != c.status || !strings.Contains(string(r.body), c.says) {
			t.Errorf("%s = %d %.300s, want %d %q", name, r.status, r.body, c.status, c.says)
		}
		edits := []codeEdit{}
		for i := 0; i+1 < len(c.pairs); i += 2 {
			edits = append(edits, codeEdit{c.pairs[i], c.pairs[i+1]})
		}
		if text, failed := e.call(s, "edit_document", map[string]any{"id": made.ID, "edits": edits}, nil); !failed || !strings.Contains(text, c.says) {
			t.Errorf("%s by the tool: %v %.300s", name, failed, text)
		}
		if e.records(made.ID) != before {
			t.Fatalf("%s: the document changed", name)
		}
	}

	// A drawing with no text, one whose text was taken out, and one that never had a document.
	emptied := e.create(tok, "")
	var out documentWritten
	e.want(e.writeDoc(tok.Secret, emptied.ID, "texto\n", -1), 200).json(t, &out)
	e.want(e.writeDoc(tok.Secret, emptied.ID, "", out.Version), 200)
	for name, id := range map[string]string{"never written": e.create(tok, "").ID, "emptied": emptied.ID} {
		before := e.records(id)
		r := e.editDoc(tok.Secret, id, -1, "texto", "x")
		if r.status != 422 || !strings.Contains(string(r.body), "update_document") {
			t.Errorf("%s = %d %s", name, r.status, r.body)
		}
		if e.records(id) != before {
			t.Errorf("%s: the document changed", name)
		}
	}

	// Nothing of all that was told to who has the drawing open: the next thing is a real write.
	var got editedDoc
	e.want(e.editDoc(tok.Secret, made.ID, -1, "quatro", ""), 200).json(t, &got)
	if got.Markdown != "um dois\n\ndois três\n" {
		t.Errorf("an empty new = %q", got.Markdown)
	}
	if m := open.next(ctx); m["t"] != "document" {
		t.Errorf("who has it open got %v", m)
	}
}

// paragraphs is a document of one paragraph for each text, written by client 1, and where each
// text is in it: its clock and its length.
func paragraphs(texts ...string) (update []byte, at [][2]int) {
	d := &ydoc{}
	before := -1
	for _, s := range texts {
		before = d.element(yref{yroot, before}, "paragraph")
		t := d.item(yref{before, -1}, "", 7, 1, yuint(nil, 6))
		n := len(utf16.Encode([]rune(s)))
		at = append(at, [2]int{d.item(yref{t, -1}, "", 4, n, ystring(nil, s)), n})
	}
	return d.update(), at
}

// browser is the number of the copy of somebody typing: a browser draws it among billions. The
// server's interpreter draws its own among 256 (#619), and letters of a copy with the number of
// a write of the agent are taken for the agent's: with a small number here, a test fails once
// in 256 writes.
const browser = 1 << 20

// typed is what another client adds at the end of a paragraph of paragraphs.
func typed(client int, at [2]int, s string) []byte {
	d := &ydoc{client: client}
	d.item(yref{0, at[0] + at[1] - 1}, "", 4, len(utf16.Encode([]rune(s))), ystring(nil, s))
	return d.update()
}

// erased takes the text of a paragraph of paragraphs out: no structs, and one range deleted.
func erased(at [2]int) []byte {
	out := yuint(nil, 0)                   // no client with structs
	out = yuint(yuint(out, 1), 1)          // the ranges of one client, the client 1
	out = yuint(out, 1)                    // one range
	return yuint(yuint(out, at[0]), at[1]) // from this clock, this long
}

// meanwhile holds the drawing's row, so a write of an agent waits at its very end, after it
// converted, and then puts what write gives in the document before it, n times. done waits for
// the n writes and says how many were made.
func (e *env) meanwhile(sceneID string, n int, write func(i int) []byte) (done func() int) {
	e.t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	conn := testConn(e.t)
	seeEveryWorkspace(e.t, conn)
	hold := func() pgx.Tx {
		tx, err := conn.Begin(ctx)
		if err == nil {
			_, err = tx.Exec(ctx, `SELECT 1 FROM scenes WHERE id = $1 FOR NO KEY UPDATE`, sceneID)
		}
		if err != nil {
			e.t.Error(err)
			return nil
		}
		return tx
	}
	watch := testConn(e.t)
	var made atomic.Int32
	over := make(chan struct{})
	stop := make(chan struct{})
	// waiting is true once a write waits for this very hold; false when there will be none.
	waiting := func() bool {
		for {
			var held bool
			if err := watch.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid)))`, int32(conn.PgConn().PID())).Scan(&held); err != nil {
				return false
			}
			if held {
				return true
			}
			select {
			case <-stop:
				return false
			case <-time.After(20 * time.Millisecond):
			}
		}
	}
	tx := hold()
	go func() {
		defer close(over)
		for i := 0; i < n && tx != nil; i++ {
			if !waiting() {
				_ = tx.Rollback(ctx)
				return
			}
			e.storeUpdates(sceneID, write(i))
			made.Add(1)
			if err := tx.Commit(ctx); err != nil {
				e.t.Error(err)
			}
			if i+1 < n {
				tx = hold() // behind the write that was waiting, ahead of the next
			}
		}
	}()
	return func() int {
		close(stop)
		<-over
		cancel()
		return int(made.Load())
	}
}

// Without a version, an edit made while somebody else writes is redone on what they wrote, and
// both stay; with the version read, it is refused, and with an old one too.
func TestAnEditKeepsWhatWasWrittenMeanwhile(t *testing.T) {
	e := setup(t)
	e.srv.agentLimit = newLimiter(6000, 1000)
	tok := e.token(editor, "read", "write")
	s, _ := e.tools(tok.Secret)
	start := func() (string, [][2]int, int64) {
		made := e.create(tok, "")
		update, at := paragraphs("um", "dois")
		e.storeUpdates(made.ID, update)
		return made.ID, at, e.readDoc(tok.Secret, made.ID).Version
	}
	read := func(id string) string { return e.readDoc(tok.Secret, id).Markdown }

	// Another paragraph, without a version: by both doors.
	for _, door := range []string{"route", "tool"} {
		id, at, _ := start()
		done := e.meanwhile(id, 1, func(int) []byte { return typed(browser, at[1], " e da pessoa") })
		var got editedDoc
		if door == "route" {
			e.want(e.editDoc(tok.Secret, id, -1, "um", "um do agente"), 200).json(t, &got)
		} else if text, failed := e.call(s, "edit_document", map[string]any{"id": id, "edits": []codeEdit{{"um", "um do agente"}}}, &got); failed {
			t.Error(text)
		}
		const want = "um do agente\n\ndois e da pessoa\n"
		if n := done(); n != 1 || got.Markdown != want || read(id) != want {
			t.Errorf("%s: %d writes meanwhile, answered %q, read %q, want %q", door, n, got.Markdown, read(id), want)
		}
	}

	// With the version read, a write in the middle is a 409, and the person's stays.
	id, at, version := start()
	done := e.meanwhile(id, 1, func(int) []byte { return typed(browser, at[1], " e da pessoa") })
	r := e.editDoc(tok.Secret, id, version, "um", "um do agente")
	if n := done(); n != 1 || r.status != 409 || read(id) != "um\n\ndois e da pessoa\n" {
		t.Errorf("a write in the middle with a version = %d %s, %d writes, read %q", r.status, r.body, n, read(id))
	}

	// An old version, or one nobody has: refused before anything, and stored to the byte as it was.
	before := e.records(id)
	for name, v := range map[string]int64{"old": version, "zero": 0, "future": version + 1000} {
		if r := e.editDoc(tok.Secret, id, v, "um", "x"); r.status != 409 || !strings.Contains(string(r.body), "read it again") {
			t.Errorf("%s version = %d %s", name, r.status, r.body)
		}
	}
	if text, failed := e.call(s, "edit_document", map[string]any{"id": id, "version": version, "edits": []codeEdit{{"um", "x"}}}, nil); !failed || !strings.Contains(text, "read it again") {
		t.Errorf("an old version by the tool: %v %s", failed, text)
	}
	if e.records(id) != before {
		t.Error("a refused edit changed the document")
	}
	// The current one goes through.
	e.want(e.editDoc(tok.Secret, id, e.readDoc(tok.Secret, id).Version, "um", "um só"), 200)

	// The passage itself is taken out meanwhile: the new try says so.
	id, at, _ = start()
	done = e.meanwhile(id, 1, func(int) []byte { return erased(at[0]) })
	r = e.editDoc(tok.Secret, id, -1, "um", "x")
	if n := done(); n != 1 || r.status != 422 || !strings.Contains(string(r.body), "old is not in the document") || strings.Contains(read(id), "x") {
		t.Errorf("the passage gone meanwhile = %d %s, %d writes, read %q", r.status, r.body, n, read(id))
	}

	// Somebody writes at every try: after saveAttempts it gives up, and their writes stay.
	id, at, _ = start()
	done = e.meanwhile(id, saveAttempts, func(i int) []byte { return typed(browser+i, at[1], fmt.Sprint(" ", i)) })
	r = e.editDoc(tok.Secret, id, -1, "um", "um do agente")
	if n := done(); n != saveAttempts || r.status != 409 || strings.Contains(read(id), "agente") {
		t.Errorf("writes at every try = %d %s, %d writes, read %q", r.status, r.body, n, read(id))
	}
}

// Each new try stands in the line again: while another conversion has the turn, it waits.
func TestEachNewTryOfAnEditGoesBackToTheLine(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	made := e.create(tok, "")
	update, at := paragraphs("um", "dois")
	e.storeUpdates(made.ID, update)

	held := make(chan struct{})
	done := e.meanwhile(made.ID, 1, func(int) []byte {
		e.srv.documentTurns.reading <- struct{}{} // the first try left its turn before the write
		close(held)
		return typed(browser, at[1], " e da pessoa")
	})
	answer := make(chan resp)
	go func() { answer <- e.editDoc(tok.Secret, made.ID, -1, "um", "um do agente") }()
	select {
	case <-held:
	case r := <-answer:
		t.Fatalf("answered before the write of the person: %d %s", r.status, r.body)
	}
	select {
	case r := <-answer:
		t.Fatalf("the new try did not wait for its turn: %d %s", r.status, r.body)
	case <-time.After(2 * time.Second):
	}
	<-e.srv.documentTurns.reading
	var got editedDoc
	e.want(<-answer, 200).json(t, &got)
	if done() != 1 || got.Markdown != "um do agente\n\ndois e da pessoa\n" {
		t.Errorf("after the turn: %q", got.Markdown)
	}
}

// The scopes (write and read), the role of now, the workspace and the trash: refused as in the
// others, nothing stored, and a drawing that is there answers like one that is not.
func TestWhoEditsTheDocument(t *testing.T) {
	e, a, _ := twoTenants(t)
	e.srv.agentLimit = newLimiter(6000, 1000)
	both := e.token(alice, "read", "write")
	made := e.create(both, "")
	e.want(e.writeDoc(both.Secret, made.ID, "o segredo\n", -1), 200)
	before := e.records(made.ID)
	refused := func(what, secret, id string, status int) {
		t.Helper()
		// A passage that is there and one that is not answer the same: nothing of the text goes out.
		there := e.editDoc(secret, id, -1, "segredo", "x")
		absent := e.editDoc(secret, id, -1, "outra coisa", "x")
		for _, r := range []resp{there, absent} {
			if r.status != status || strings.Contains(string(r.body), made.ID) || strings.Contains(string(r.body), "segredo") {
				t.Errorf("%s = %d %s, want %d", what, r.status, r.body, status)
			}
		}
		if string(there.body) != string(absent.body) {
			t.Errorf("%s tells what is in the text: %s / %s", what, there.body, absent.body)
		}
		if e.records(made.ID) != before {
			t.Fatalf("%s: the document changed", what)
		}
	}

	noWrite := e.token(alice, "read", "comment")
	noRead := e.token(alice, "write", "comment")
	for name, tok := range map[string]tokenResp{"a token without write": noWrite, "a token without read": noRead} {
		refused(name, tok.Secret, made.ID, 403)
		if _, offered := e.tools(tok.Secret); offered["edit_document"] != nil {
			t.Errorf("%s is offered edit_document", name)
		}
	}
	var theirs tokenResp
	e.want(e.do("POST", "/api/w/vizinho/tokens", bob, map[string]any{"name": "agente", "scopes": []string{"read", "write"}}), 201).json(t, &theirs)
	refused("the neighbour", theirs.Secret, made.ID, 404)
	refused("nobody's drawing", both.Secret, seedID(77, 3), 404)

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
	refused("who became a viewer", both.Secret, made.ID, 403)
	role("owner")
	status("suspended")
	refused("a suspended workspace", both.Secret, made.ID, 403)
	status("active")
	trash("now()")
	refused("the trash", both.Secret, made.ID, 404)
	trash("NULL")

	// The same while the edit waits to store what it converted.
	for name, c := range map[string]struct {
		do, undo func()
		status   int
	}{
		"became a viewer meanwhile": {func() { role("viewer") }, func() { role("owner") }, 403},
		"suspended meanwhile":       {func() { status("suspended") }, func() { status("active") }, 403},
		"revoked meanwhile": {func() { e.sql(`UPDATE api_tokens SET revoked_at = now() WHERE id = $1`, both.Token.ID) },
			func() { e.sql(`UPDATE api_tokens SET revoked_at = NULL WHERE id = $1`, both.Token.ID) }, 401},
	} {
		e.srv.documentTurns.reading <- struct{}{} // the edit waits for its turn
		answer := make(chan resp)
		go func() { answer <- e.editDoc(both.Secret, made.ID, -1, "segredo", "x") }()
		time.Sleep(500 * time.Millisecond)
		c.do()
		<-e.srv.documentTurns.reading
		r := <-answer
		c.undo()
		if r.status != c.status || e.records(made.ID) != before {
			t.Errorf("%s = %d %s, want %d; changed: %v", name, r.status, r.body, c.status, e.records(made.ID) != before)
		}
	}
	// And with none of that, the same edit goes in.
	e.want(e.editDoc(both.Secret, made.ID, -1, "segredo", "texto"), 200)
}

// Every way the engine gives up on the text that is there, or on the one that results, is an
// answer with its reason, and stores nothing.
func TestAnEditTheEngineDoesNotMakeStoresNothing(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	made := e.create(tok, "")
	e.storeUpdates(made.ID, richDocument(t))
	before := e.records(made.ID)
	real := e.srv.docs
	defer func() { e.srv.docs = real }()
	// The state that results from the fake write has two bytes: that is how its reading is told
	// from the reading of what is stored.
	script := func(stored, result string) *dsl.Engine {
		return dsl.New(fmt.Appendf(nil, `
			const ok = JSON.stringify({ markdown: "um\n", warnings: [] });
			globalThis.drawDocumentForAgent = (first) => { if (new Uint8Array(first).length === 2) { %s } %s };
			globalThis.drawApplyMarkdown = () => JSON.stringify({ update: "AAA=", state: "AAA=", damaged: false, warnings: [] });`, result, stored), 1, 2*time.Second)
	}
	const fine, large = `return ok;`, `return JSON.stringify({ tooLarge: true });`
	for name, c := range map[string]struct {
		docs   *dsl.Engine
		status int
		says   string
	}{
		"the text there is too large":       {script(large, fine), 413, "Markdown of this document is too large"},
		"the resulting text is too large":   {script(fine, large), 413, "Markdown of this document is too large"},
		"the reading takes too long":        {script(`for (;;) {}`, fine), 422, "too long"},
		"the second reading takes too long": {script(fine, `for (;;) {}`), 422, "too long"},
		"unreadable":                        {script(`return JSON.stringify({ unreadable: true });`, fine), 422, "damaged"},
	} {
		e.srv.docs = c.docs
		r := e.editDoc(tok.Secret, made.ID, -1, "um", "dois")
		if r.status != c.status || !strings.Contains(string(r.body), c.says) || !strings.Contains(string(r.body), "nothing was") {
			t.Errorf("%s = %d %s, want %d with %q", name, r.status, r.body, c.status, c.says)
		}
		if e.records(made.ID) != before {
			t.Errorf("%s: the document changed", name)
		}
	}
}

// By the tool, a text too long for a tool answer is refused before it is stored: the same edit
// goes by the route.
func TestAnEditWhoseTextDoesNotFitAToolAnswer(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	s, _ := e.tools(tok.Secret)
	made := e.create(tok, "")
	e.want(e.writeDoc(tok.Secret, made.ID, "| titulo |\n|---|\n"+strings.Repeat("| a |\n", 300), -1), 200)
	before := e.records(made.ID)
	// Every row of a column is written as wide as the widest.
	wide := strings.Repeat("x", 2_000)
	text, failed := e.call(s, "edit_document", map[string]any{"id": made.ID, "edits": []codeEdit{{"titulo", wide}}}, nil)
	if !failed || !strings.Contains(text, "too large for the answer") || !strings.Contains(text, "/document/edits") || !strings.Contains(text, "nothing was") {
		t.Errorf("by the tool: %v %.300s", failed, text)
	}
	if e.records(made.ID) != before {
		t.Error("a refused edit changed the document")
	}
	var got editedDoc
	e.want(e.editDoc(tok.Secret, made.ID, -1, "titulo", wide), 200).json(t, &got)
	if len(got.Markdown) <= maxToolSVG {
		t.Errorf("%d bytes: not over the answer of a tool", len(got.Markdown))
	}
}

// Occurrences that overlap are occurrences too: an old found at two places of the text, even
// sharing characters, names none of them.
func TestAnOldThatOverlapsItselfOccursMoreThanOnce(t *testing.T) {
	e := setup(t)
	e.srv.agentLimit = newLimiter(6000, 1000)
	tok := e.token(editor, "read", "write")
	for name, c := range map[string]struct {
		markdown string
		old      func(read string) string
		times    int
	}{
		"equal cells side by side": {"| a | b | c |\n|---|---|---|\n| x | x | y |\n", func(read string) string {
			cell := read[strings.Index(read, "| x ") : strings.Index(read, "| x ")+strings.Index(read[strings.Index(read, "| x ")+1:], "|")+2]
			return cell
		}, 2},
		"equal rows": {"| a | b |\n|---|---|\n| x | y |\n| x | y |\n", func(read string) string {
			row := read[strings.Index(read, "| x"):]
			row = row[:strings.Index(row, "\n")]
			return "\n" + row + "\n"
		}, 2},
		"equal items":      {"- item\n- item\n- fim\n", func(string) string { return "- item\n- " }, 2},
		"equal paragraphs": {"sim\n\nsim\n\nsim\n", func(string) string { return "sim\n\nsim" }, 2},
		"letters":          {"banana\n", func(string) string { return "ana" }, 2},
		"three of them":    {"1010101\n", func(string) string { return "101" }, 3},
	} {
		made := e.create(tok, "")
		e.want(e.writeDoc(tok.Secret, made.ID, c.markdown, -1), 200)
		old := c.old(e.readDoc(tok.Secret, made.ID).Markdown)
		before := e.records(made.ID)
		r := e.editDoc(tok.Secret, made.ID, -1, old, "outro")
		want := fmt.Sprintf("edit 1: old occurs %d times", c.times)
		if r.status != 422 || !strings.Contains(string(r.body), want) || e.records(made.ID) != before {
			t.Errorf("%s, %q = %d %s, want 422 %q and nothing stored", name, old, r.status, r.body, want)
		}
	}

	// Made by the edit before.
	made := e.create(tok, "")
	e.want(e.writeDoc(tok.Secret, made.ID, "xyz\n", -1), 200)
	before := e.records(made.ID)
	r := e.editDoc(tok.Secret, made.ID, -1, "xyz", "banana", "ana", "x")
	if r.status != 422 || !strings.Contains(string(r.body), "edit 2: old occurs 2 times") || e.records(made.ID) != before {
		t.Errorf("made by the edit before = %d %s", r.status, r.body)
	}

	// The code of a drawing takes the same rule.
	drawing := e.create(tok, "a \"banana\"\n")
	r = e.agent("POST", "/api/v1/scenes/"+drawing.ID+"/code/edits", tok.Secret, map[string]any{"edits": []codeEdit{{"ana", "x"}}})
	if r.status != 422 || !strings.Contains(string(r.body), "edit 1: old occurs 2 times") {
		t.Errorf("apply_diff = %d %s", r.status, r.body)
	}
}

// An edit makes three conversions and has the turn for one at a time: after each, the turn goes
// to who waits for it, and the edit stands in line again. So a reading is answered between two
// of them, not turned away, be it of the neighbour or of the workspace of the edit. And each
// conversion has the time of one: the edit is made, though the three together take longer than
// anybody may wait.
func TestAnEditGivesTheEngineBetweenItsConversions(t *testing.T) {
	e, _, _ := twoTenants(t)
	mine := e.token(alice, "read", "write")
	made := e.create(mine, "")
	e.storeUpdates(made.ID, []byte("slow one"))
	var theirs tokenResp
	e.want(e.do("POST", "/api/w/vizinho/tokens", bob, map[string]any{"name": "agente", "scopes": []string{"read"}}), 201).json(t, &theirs)
	other := seedID(2, 3)
	e.sql(`DELETE FROM scene_doc_updates WHERE scene_id = $1`, other)
	e.storeUpdates(other, []byte("quick"))
	own := e.create(mine, "")
	e.storeUpdates(own.ID, []byte("quick"))

	// The conversions of the drawing whose stored record has eight bytes take a second each,
	// and so does the reading of the state they result in, which has two.
	real := e.srv.docs
	defer func() { e.srv.docs = real }()
	e.srv.docs = dsl.New([]byte(`
		const wait = (ms) => { const end = Date.now() + ms; while (Date.now() < end) {} };
		const slow = (u) => { const n = new Uint8Array(u).length; if (n === 8 || n === 2) wait(1000); };
		globalThis.drawDocumentForAgent = (first) => { slow(first); return JSON.stringify({ markdown: "um\n", warnings: [] }); };
		globalThis.drawApplyMarkdown = () => { wait(1000); return JSON.stringify({ update: "AAA=", state: "AAA=", damaged: false, warnings: [] }); };`), 2, 10*time.Second)
	// A reading waits 2.5 s at most, and the three conversions of the edit take 3 s.
	e.srv.documentTurns.wait, e.srv.documentTurns.yield = 2500*time.Millisecond, 900*time.Millisecond

	edit := make(chan resp)
	go func() { edit <- e.editDoc(mine.Secret, made.ID, -1, "um", "dois") }()
	for len(e.srv.documentTurns.reading) == 0 {
		time.Sleep(10 * time.Millisecond)
	}
	before := e.records(made.ID)
	same := make(chan resp)
	go func() { same <- e.agent("GET", "/api/v1/scenes/"+own.ID+"/document", mine.Secret, nil) }()
	if r := e.agent("GET", "/api/v1/scenes/"+other+"/document", theirs.Secret, nil); r.status != 200 {
		t.Errorf("the reading of the neighbour = %d %s", r.status, r.body)
	}
	if r := <-same; r.status != 200 {
		t.Errorf("the reading of another drawing of the workspace = %d %s", r.status, r.body)
	}
	select {
	case r := <-edit:
		t.Fatalf("the edit ended before the two readings: %d %s", r.status, r.body)
	default:
	}
	if r := <-edit; r.status != 200 || e.records(made.ID) == before {
		t.Errorf("the edit, a conversion at a time = %d %s", r.status, r.body)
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
