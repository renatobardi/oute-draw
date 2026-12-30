package dsl

import (
	"context"
	"errors"
	"reflect"
	"strings"
	"testing"
)

// An edit of passages in one call gives the text and the warnings the three steps give, one
// after the other: the reading, the edits on the text (ReplaceOnce) and the write of the text
// that results, read back. The same text and the same refusals, over documents written at once,
// typed by two, of many paragraphs and with a record that cannot be read. The change is not
// the same: the edit leaves as stored what the write writes again, or refuses (NotKeptError;
// the shapes are in web/src/agent/editKeeps.test.ts).
func TestEditDocumentIsTheThreeStepsInOneCall(t *testing.T) {
	e := documentEngine(t, DefaultTimeout)
	t.Cleanup(e.Close)
	ctx := context.Background()
	const limit = 4 << 20
	rich, err := e.ApplyMarkdown(ctx, nil, "# Título\n\num **dois** três\n\n- item a\n- item b\n\n| a | b |\n|---|---|\n| c | d |\n\n```\ncódigo\n```\n\n[um link](https://example.com/a)\n")
	if err != nil {
		t.Fatal(err)
	}
	// Every row is read with the width of the widest: 300,000 letters, over what a write compares and under what is read.
	wide, err := e.ApplyMarkdown(ctx, nil, "um dois três um\n\n| "+strings.Repeat("x", 2_000)+" |\n|---|\n"+strings.Repeat("| y |\n", 150))
	if err != nil {
		t.Fatal(err)
	}
	fixture, _ := documentFixture(t)
	damaged := []byte("isto não é um registro")
	steps := func(stored [][]byte, edits []Edit) (Edited, error) {
		doc, err := e.AgentDocument(ctx, stored)
		if err != nil {
			return Edited{}, err
		}
		if strings.TrimSpace(doc.Markdown) == "" {
			return Edited{}, ErrNoDocument
		}
		text, err := ReplaceOnce(doc.Markdown, edits, limit)
		if err != nil {
			return Edited{}, err
		}
		applied, err := e.ApplyMarkdown(ctx, stored, text)
		if err != nil {
			return Edited{}, err
		}
		after, err := e.AgentDocument(ctx, [][]byte{applied.State})
		return Edited{Applied: applied, Markdown: after.Markdown}, err
	}
	docs := map[string][][]byte{
		"nothing":                          nil,
		"an empty paragraph":               {byManyCopies(1)},
		"a paragraph":                      {byOne("um dois três um")},
		"rich":                             {rich.State},
		"a table read as 300,000 letters":  {wide.State},
		"written by two people":            fixture,
		"typed by two":                     {typedByTwo(300)},
		"paragraphs typed by two":          {paragraphsByTwo(40, 6, false)},
		"a paragraph and a damaged record": {byOne("um dois três um"), damaged},
		"only a damaged record":            {damaged},
	}
	edits := map[string][]Edit{
		"one":                          {{"dois", "DOIS"}},
		"two, the second on the first": {{"dois", "2 e meio"}, {"2 e", "dois e"}},
		"taken out":                    {{"dois", ""}},
		"not there":                    {{"dois", "x"}, {"não está", "x"}},
		"twice":                        {{"um", "x"}},
		"an empty old":                 {{"", "x"}},
		"the letters":                  {{"aaaaaa", "aaa\n\nbbb"}},
		"over the text of a write":     {{"dois", strings.Repeat("x", MaxMarkdown)}},
		"a new the conversion refuses": {{"um", "\n\n" + strings.Repeat(">", 30) + " fundo\n\n"}, {"dois", strings.Repeat(">", 30) + " fundo"}},
		"a table in the place":         {{"dois", "\n\n| x |\n|---|\n| y |\n\n"}},
		// Every row is read back with the width of the widest: 200 rows of 30,000 letters pass what an agent reads.
		"a table too wide to read back": {{"dois", "\n\n| " + strings.Repeat("x", 30_000) + " |\n|---|\n" + strings.Repeat("| y |\n", 200) + "\n"}},
	}
	for d, stored := range docs {
		for name, list := range edits {
			// A table in place of a word parts the paragraph, and what no old quotes is not written
			// again: the edit quotes the whole line.
			if strings.HasPrefix(name, "a table") {
				if read, err := e.AgentDocument(ctx, stored); err == nil {
					for _, line := range strings.Split(read.Markdown, "\n") {
						if strings.Contains(line, "dois") {
							list = []Edit{{line, list[0].New}}
							break
						}
					}
				}
			}
			want, wantErr := steps(stored, list)
			got, err := e.EditDocument(ctx, stored, list, limit)
			var refused, wantRefused *EditRefusal
			var problem, wantProblem *MarkdownError
			switch {
			case errors.As(wantErr, &wantRefused):
				if !errors.As(err, &refused) || *refused != *wantRefused {
					t.Errorf("%s, %s: %v (%+v), want %+v", d, name, err, refused, *wantRefused)
				}
			case errors.As(wantErr, &wantProblem):
				if !errors.As(err, &problem) || *problem != *wantProblem {
					t.Errorf("%s, %s: %v, want %v", d, name, err, wantErr)
				}
			case wantErr != nil:
				if !errors.Is(err, wantErr) {
					t.Errorf("%s, %s: %v, want %v", d, name, err, wantErr)
				}
			case err != nil:
				t.Errorf("%s, %s: %v, and the three steps make it", d, name, err)
			default:
				if got.Markdown != want.Markdown || got.Damaged != want.Damaged || !reflect.DeepEqual(got.Warnings, want.Warnings) {
					t.Errorf("%s, %s: %q %v %v, want %q %v %v", d, name, got.Markdown, got.Damaged, got.Warnings, want.Markdown, want.Damaged, want.Warnings)
				}
				// What is stored: the records and the change, or the state. Both read as the answer.
				for what, records := range map[string][][]byte{"the change": append(append([][]byte{}, stored...), got.Update), "the state": {got.State}} {
					if read, err := e.AgentDocument(ctx, records); err != nil || read.Markdown != got.Markdown {
						t.Errorf("%s, %s: %s reads %q (%v), and the answer is %q", d, name, what, read.Markdown, err, got.Markdown)
					}
				}
			}
		}
	}
	// Every kind of answer was seen: the test would say nothing if all of them were refusals.
	if _, err := e.EditDocument(ctx, docs["rich"], edits["one"], limit); err != nil {
		t.Errorf("an edit of the rich document: %v", err)
	}
	// The one answer that is not that of the three steps. The table reads as 300,000 letters,
	// over what a write takes, so the edits above are refused by the size in both. The edit that
	// takes the table out leaves a text that fits: the three steps write it, and the edit has no
	// reading to compare the new text with, and is refused.
	read, err := e.AgentDocument(ctx, docs["a table read as 300,000 letters"])
	if err != nil {
		t.Fatal(err)
	}
	table := []Edit{{read.Markdown[strings.Index(read.Markdown, "|"):], ""}}
	if _, err := steps(docs["a table read as 300,000 letters"], table); err != nil {
		t.Errorf("the three steps, taking the table out: %v", err)
	}
	var unkept *NotKeptError
	if _, err := e.EditDocument(ctx, docs["a table read as 300,000 letters"], table, limit); !errors.As(err, &unkept) || unkept.Where != "reading" {
		t.Errorf("an edit that takes out a table read as 300,000 letters: %v, want the refusal of what cannot be compared", err)
	}
	for name, c := range map[string]struct {
		stored [][]byte
		edits  []Edit
		limit  int
		is     error
	}{
		"nothing to edit":          {nil, edits["one"], limit, ErrNoDocument},
		"only an empty paragraph":  {docs["an empty paragraph"], edits["one"], limit, ErrNoDocument},
		"nothing that is read":     {docs["only a damaged record"], edits["one"], limit, ErrDocumentUnreadable},
		"over the text of a write": {docs["rich"], edits["over the text of a write"], limit, ErrMarkdownOverLimit},
	} {
		if _, err := e.EditDocument(ctx, c.stored, c.edits, c.limit); !errors.Is(err, c.is) {
			t.Errorf("%s: %v, want %v", name, err, c.is)
		}
	}
	var refused *EditRefusal
	if _, err := e.EditDocument(ctx, docs["rich"], []Edit{{"dois", strings.Repeat("x", 200)}}, 100); !errors.As(err, &refused) || !refused.TooLarge || refused.Edit != 1 {
		t.Errorf("over the limit on the way: %v", err)
	}
	var problem *MarkdownError
	if _, err := e.EditDocument(ctx, docs["rich"], []Edit{{"# Título", strings.Repeat(">", 30) + " fundo"}}, limit); !errors.As(err, &problem) || !strings.Contains(problem.Problem, tooDeep) {
		t.Errorf("a new the conversion refuses: %v", err)
	}
}

// ReplaceOnce, by itself: the edits in order, each on what the one before left, and the first
// that does not hold.
func TestReplaceOnce(t *testing.T) {
	for name, c := range map[string]struct {
		text  string
		edits []Edit
		limit int
		want  string
		fails *EditRefusal
	}{
		"in order":                  {"um dois", []Edit{{"um", "dois"}, {"dois dois", "três"}}, 100, "três", nil},
		"taken out":                 {"um dois", []Edit{{" dois", ""}}, 100, "um", nil},
		"not there":                 {"um dois", []Edit{{"um", "1"}, {"três", "3"}}, 100, "", &EditRefusal{Edit: 2}},
		"twice":                     {"um um", []Edit{{"um", "1"}}, 100, "", &EditRefusal{Edit: 1, Count: 2}},
		"twice, one over the other": {"banana", []Edit{{"ana", "x"}}, 100, "", &EditRefusal{Edit: 1, Count: 2}},
		"empty":                     {"um", []Edit{{"", "1"}}, 100, "", &EditRefusal{Edit: 1, Empty: true}},
		"over the limit":            {"um", []Edit{{"um", "muito mais"}}, 5, "", &EditRefusal{Edit: 1, Count: 1, TooLarge: true}},
		"at the limit":              {"um", []Edit{{"um", "cinco"}}, 5, "cinco", nil},
	} {
		got, err := ReplaceOnce(c.text, c.edits, c.limit)
		var refused *EditRefusal
		if c.fails == nil && (err != nil || got != c.want) {
			t.Errorf("%s: %q, %v, want %q", name, got, err, c.want)
		}
		if c.fails != nil && (!errors.As(err, &refused) || *refused != *c.fails) {
			t.Errorf("%s: %v (%+v), want %+v", name, err, refused, *c.fails)
		}
	}
}
