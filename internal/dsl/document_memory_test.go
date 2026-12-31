package dsl

import (
	"fmt"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/dop251/goja"

	"github.com/renatobardi/oute-draw/web"
)

// ApplyMarkdownUnread builds the text in a document of its own, to count it, before it opens the
// stored one (#519). What it built is out of the memory of the interpreter by then: beside a
// large stored document there is no room for it, and the write took a third longer.
//
// Each document the script makes draws its number from Math.random: the first is that of the
// text alone, drawn before anything is built, and the second that of the stored document. The
// memory in use is read at both, in the interpreter itself, so it does not depend on the machine.
func TestTheTextBuiltAloneIsLetGoBeforeTheStoredDocumentIsOpened(t *testing.T) {
	script := web.DocumentScript()
	if script == nil {
		t.Fatal("web/dist-agent/document.js is missing: run `make web`")
	}
	prog, err := goja.Compile("dsl.js", string(script), false)
	if err != nil {
		t.Fatal(err)
	}
	var markdown strings.Builder
	for i := range 1_500 {
		fmt.Fprintf(&markdown, "**a%d** e mais\n\n- item %d\n\n", i, i)
	}

	vm := goja.New()
	vm.SetMaxCallStackSize(maxCallStack)
	tasks := host(vm)
	// The memory in use at the first draw of each document: the draws of one come together. A
	// machine that stops between two draws of one document gives one reading more, of the same
	// moment: the first reading and the last are the two that count.
	var documents []uint64
	watching, last := false, time.Time{}
	vm.SetRandSource(func() float64 {
		if watching && time.Since(last) > 50*time.Millisecond {
			runtime.GC()
			var m runtime.MemStats
			runtime.ReadMemStats(&m)
			documents = append(documents, m.HeapAlloc)
		}
		last = time.Now()
		return 0.5
	})
	if _, err := vm.RunProgram(prog); err != nil {
		t.Fatal(err)
	}
	fn, ok := goja.AssertFunction(vm.Get("drawApplyMarkdownUnread"))
	if !ok {
		t.Fatal("no drawApplyMarkdownUnread")
	}
	watching = true
	v, err := fn(goja.Undefined(), vm.ToValue(markdown.String()))
	if err != nil {
		t.Fatal(err)
	}
	if err := tasks.drain(); err != nil {
		t.Fatal(err)
	}
	p, ok := v.Export().(*goja.Promise)
	if !ok || p.State() != goja.PromiseStateFulfilled || !strings.Contains(p.Result().String(), `"state"`) {
		t.Fatalf("the write did not answer with a document: %.200v", p.Result())
	}
	if len(documents) < 2 {
		t.Fatalf("%d documents were made, want that of the text alone and the stored one", len(documents))
	}
	const mb = 1 << 20
	alone, stored := int64(documents[0]), int64(documents[len(documents)-1])
	t.Logf("in use: %d MB when the text alone starts, %d MB when the stored document is opened", alone/mb, stored/mb)
	// The bytes of the text alone stay, under 1 MB; left behind, the document of this text is over 50 MB.
	if stored-alone > 8*mb {
		t.Errorf("%d MB more in use when the stored document is opened: what was built for the text alone is still there", (stored-alone)/mb)
	}
}
