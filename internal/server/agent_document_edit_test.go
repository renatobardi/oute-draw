package server

import (
	"context"
	"reflect"
	"regexp"
	"strings"
	"testing"
	"time"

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
		if r.status != c.status || !strings.Contains(string(r.body), c.says) || !strings.Contains(string(r.body), "nothing") {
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
