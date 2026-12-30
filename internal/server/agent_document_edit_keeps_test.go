package server

import (
	"strings"
	"testing"
	"unicode/utf16"
)

// bullets is a list stored as an editor writes it: an item for each list of paragraphs, and an
// empty text is a paragraph with nothing. at is where the text of each paragraph with text is,
// for typed.
func bullets(items ...[]string) (update []byte, at [][2]int) {
	d := &ydoc{}
	list := d.element(yref{yroot, -1}, "bulletList")
	item := -1
	for _, texts := range items {
		item = d.element(yref{list, item}, "listItem")
		paragraph := -1
		for _, s := range texts {
			paragraph = d.element(yref{item, paragraph}, "paragraph")
			if s == "" {
				continue
			}
			text := d.item(yref{paragraph, -1}, "", 7, 1, yuint(nil, 6))
			n := len(utf16.Encode([]rune(s)))
			at = append(at, [2]int{d.item(yref{text, -1}, "", 4, n, ystring(nil, s)), n})
		}
	}
	return d.update(), at
}

// An edit leaves what it does not touch as it is stored, down to the item beside the passage:
// the Markdown does not give a space at the end of an item back, and the item is not written
// again for that, so what a person types in it at the same time stays where it was typed. Where
// the item cannot be left as it is, the edit is refused and nothing is written. The shapes are
// all in web/src/agent/editKeeps.test.ts, which compares the stored blocks; here it is the
// route and the tool, with the person's record arriving after the write and in the middle of it.
func TestAnEditLeavesTheItemBesideThePassageAsItIsStored(t *testing.T) {
	e := setup(t)
	e.srv.agentLimit = newLimiter(6000, 1000)
	tok := e.token(editor, "read", "write")
	s, _ := e.tools(tok.Secret)
	read := func(id string) string { return e.readDoc(tok.Secret, id).Markdown }
	start := func(items ...[]string) (string, [][2]int) {
		made := e.create(tok, "")
		update, at := bullets(items...)
		e.storeUpdates(made.ID, update)
		return made.ID, at
	}
	edits := []codeEdit{{"ALVO", "NOVO"}}
	const want = "- guardado mais\n- antes NOVO depois\n"

	// A space at the end of the item beside: the person typed after it, on the document of before.
	id, at := start([]string{"guardado "}, []string{"antes ALVO depois"})
	e.want(e.editDoc(tok.Secret, id, -1, "ALVO", "NOVO"), 200)
	e.storeUpdates(id, typed(browser, at[0], "mais"))
	if got := read(id); got != want {
		t.Errorf("by the route, typed on the document of before = %q, want %q", got, want)
	}
	id, at = start([]string{"guardado "}, []string{"antes ALVO depois"})
	if text, failed := e.call(s, "edit_document", map[string]any{"id": id, "edits": edits}, nil); failed {
		t.Errorf("by the tool: %s", text)
	}
	e.storeUpdates(id, typed(browser, at[0], "mais"))
	if got := read(id); got != want {
		t.Errorf("by the tool, typed on the document of before = %q, want %q", got, want)
	}
	// And typed while the edit was being made: it is made again, on what the person wrote.
	id, at = start([]string{"guardado "}, []string{"antes ALVO depois"})
	done := e.meanwhile(id, 1, func(int) []byte { return typed(browser, at[0], "mais") })
	r := e.editDoc(tok.Secret, id, -1, "ALVO", "NOVO")
	if n := done(); n != 1 || r.status != 200 || read(id) != want {
		t.Errorf("typed in the middle = %d %s, %d writes, read %q, want %q", r.status, r.body, n, read(id), want)
	}

	// An item that starts with an empty paragraph is read out of its list: the edit of the item
	// beside it would write it again, and is refused, with why and what to do.
	id, _ = start([]string{"", "guardado"}, []string{"antes ALVO depois"})
	before := e.records(id)
	r = e.editDoc(tok.Secret, id, -1, "ALVO", "NOVO")
	for _, phrase := range []string{"nothing was written", "no edit touches", "update_document"} {
		if r.status != 422 || !strings.Contains(string(r.body), phrase) {
			t.Errorf("an item the reading takes apart, by the route = %d %s, without %q", r.status, r.body, phrase)
		}
	}
	text, failed := e.call(s, "edit_document", map[string]any{"id": id, "edits": edits}, nil)
	if !failed || !strings.Contains(text, "no edit touches") {
		t.Errorf("an item the reading takes apart, by the tool: %v %s", failed, text)
	}
	if e.records(id) != before {
		t.Error("a refused edit changed the document")
	}
}
