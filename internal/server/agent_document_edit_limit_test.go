//go:build !race

package server

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/renatobardi/oute-draw/internal/dsl"
)

// With -race the interpreter does not keep the time limit of the server, so this is not compiled
// with it: there TestTheTimeLimitOfAnEditWithoutRace runs it in a process without.

// The three tries of a call, each on the largest document accepted, within the time the server
// gives a call that converts a document (documentCall), which is under what the proxy waits for
// the app. Each try is one conversion, and has to fit the time of one (documentTimeout): past
// it the answer would be 422, not 200. The text is at the ceiling of the size and of the parts,
// and somebody writes at every try but the last.
func TestThreeTriesOfAnEditOfTheLargestDocumentFitInARequest(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	made := e.create(tok, "")
	var text strings.Builder
	for i := 0; i < 5_900 && text.Len() < dsl.MaxMarkdown-200; i++ {
		fmt.Fprintf(&text, "**abcdefgh%d**\n\n", i%1000)
	}
	e.want(e.writeDoc(tok.Secret, made.ID, text.String()+"fim", -1), 200)

	done := e.meanwhile(made.ID, saveAttempts-1, func(i int) []byte {
		d := &ydoc{client: browser + i}
		d.text(d.element(yref{yroot, -1}, "paragraph"), fmt.Sprint("pessoa ", i))
		return d.update()
	})
	start := time.Now()
	r := e.editDoc(tok.Secret, made.ID, -1, "fim", "o fim")
	took := time.Since(start)
	n := done()
	t.Logf("%d bytes of Markdown, %d tries: %v, %d", text.Len(), n+1, took.Round(time.Millisecond), r.status)
	var got editedDoc
	e.want(r, 200).json(t, &got)
	if n != saveAttempts-1 || !strings.Contains(got.Markdown, "o fim") || !strings.Contains(got.Markdown, "pessoa 1") {
		t.Errorf("%d writes meanwhile, answered %d bytes: %.200q … %q", n, len(got.Markdown), got.Markdown, got.Markdown[max(len(got.Markdown)-100, 0):])
	}
	// Half of the time of a call: the machine of CI is slower, and the line may not be free.
	if took > documentCall/2 {
		t.Errorf("%v, over half of the %v a call has", took, documentCall)
	}
}
