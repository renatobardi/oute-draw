package dsl

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/renatobardi/oute-draw/web"
)

func documentEngine(t *testing.T, timeout time.Duration) *Engine {
	t.Helper()
	script := web.DocumentScript()
	if script == nil {
		t.Fatal("web/dist-agent/document.js is missing: run `make web`")
	}
	return New(script, 1, timeout)
}

// testdata/document.json is what two people wrote at the same time, as the server stores it,
// and the Markdown the browser makes of it (web/test/document-fixture.mjs).
func documentFixture(t *testing.T) (updates [][]byte, markdown string) {
	t.Helper()
	raw, err := os.ReadFile("testdata/document.json")
	if err != nil {
		t.Fatal(err)
	}
	var f struct {
		Updates  [][]byte
		Markdown string
	}
	if err := json.Unmarshal(raw, &f); err != nil {
		t.Fatal(err)
	}
	return f.Updates, f.Markdown
}

func TestDocumentIsTheMarkdownOfTheBrowser(t *testing.T) {
	e := documentEngine(t, DefaultTimeout)
	updates, want := documentFixture(t)
	got, err := e.Markdown(context.Background(), updates)
	if err != nil || got != want {
		t.Fatalf("err %v\n--- got\n%s\n--- want\n%s", err, got, want)
	}
	// A record that is damaged does not take the others along.
	got, err = e.Markdown(context.Background(), append([][]byte{[]byte("isto não é um registro")}, updates...))
	if err != nil || got != want {
		t.Errorf("with a damaged record: err %v, %d bytes, want the same %d", err, len(got), len(want))
	}
	if got, err := e.Markdown(context.Background(), nil); err != nil || got != "" {
		t.Errorf("no document = %q, %v", got, err)
	}
}

// What a guest with an edit link can store: any bytes. Each answers, with an error or with
// text, within the deadline.
func TestDocumentHostileBytes(t *testing.T) {
	const limit = 5 * time.Second
	e := documentEngine(t, limit)
	updates, _ := documentFixture(t)
	big, _ := base64.StdEncoding.DecodeString("AQEBAAQBCGRvY3VtZW50")
	for name, in := range map[string][][]byte{
		"garbage":       {[]byte("lixo")},
		"one zero":      {{0}},
		"cut in half":   {updates[0][:len(updates[0])/2]},
		"all ones":      {bytes.Repeat([]byte{0xff}, MaxDocument)},
		"all zeros":     {bytes.Repeat([]byte{0}, MaxDocument)},
		"big counts":    {{0xff, 0xff, 0xff, 0xff, 0x07, 0xff, 0xff, 0xff, 0xff, 0x07}},
		"padded":        {append(big, bytes.Repeat([]byte{0x7f}, 1<<18)...)},
		"many records":  bytesOf(20_000),
		"script inside": {[]byte("<script>throw 1</script>")},
	} {
		start := time.Now()
		out, err := e.Markdown(context.Background(), in)
		took := time.Since(start)
		if took > limit+3*time.Second {
			t.Errorf("%s: %v, over the limit of %v", name, took, limit)
		}
		t.Logf("%s: %v, %d bytes, err %v", name, took.Round(time.Millisecond), len(out), err)
	}
	if _, err := e.Markdown(context.Background(), [][]byte{make([]byte, MaxDocument), {0}}); !errors.Is(err, ErrDocumentTooLarge) {
		t.Errorf("over the size = %v, want ErrDocumentTooLarge", err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := e.Markdown(ctx, updates); err == nil {
		t.Error("a cancelled call answered")
	}
}

func apply(t *testing.T, e *Engine, updates [][]byte, markdown string) Applied {
	t.Helper()
	out, err := e.ApplyMarkdown(context.Background(), updates, markdown)
	if err != nil {
		t.Fatalf("%.80q: %v", markdown, err)
	}
	return out
}

func read(t *testing.T, e *Engine, updates ...[]byte) string {
	t.Helper()
	doc, err := e.AgentDocument(context.Background(), updates)
	if err != nil {
		t.Fatal(err)
	}
	return doc.Markdown
}

// The conversion itself is tested in web/src/agent/applyMarkdown.test.ts; this is the way to
// it and back, in the interpreter of the server.
func TestApplyMarkdown(t *testing.T) {
	e := documentEngine(t, DefaultTimeout)
	updates, _ := documentFixture(t)
	was := read(t, e, updates...)

	// The same text is no change, and the state is the whole document.
	same := apply(t, e, updates, was)
	if len(same.Update) != 0 || read(t, e, same.State) != was {
		t.Errorf("the same text: %d bytes of change, state %q", len(same.Update), read(t, e, same.State))
	}

	want := strings.Replace(was, "Parágrafo da Bia.", "Parágrafo da Bia, revisto. 🎉", 1) + "\n![Nova](draw:figura/selection?ids=a_1,b-2)\n"
	changed := apply(t, e, updates, want)
	if got := read(t, e, append(updates[:len(updates):len(updates)], changed.Update)...); got != want {
		t.Errorf("records and the change:\n%s\nwant\n%s", got, want)
	}
	if got := read(t, e, changed.State); got != want {
		t.Errorf("the state:\n%s\nwant\n%s", got, want)
	}
	if len(changed.Update) == 0 || len(changed.Update) > 400 {
		t.Errorf("a change of a few words and a figure has %d bytes", len(changed.Update))
	}

	// Two changes from the same base, each in an interpreter of its own, join.
	one := apply(t, e, nil, "um\n\ndois\n")
	a, b := apply(t, e, [][]byte{one.State}, "um A\n\ndois\n"), apply(t, e, [][]byte{one.State}, "um\n\ndois B\n")
	if got := read(t, e, one.State, b.Update, a.Update); got != "um A\n\ndois B\n" {
		t.Errorf("two changes joined = %q", got)
	}

	if out := apply(t, e, nil, "# T\n\n[x](javascript:alert(1)) ![y](https://example.com/y.png)"); len(out.Warnings) != 2 {
		t.Errorf("warnings = %q", out.Warnings)
	}
	if out := apply(t, e, nil, ""); len(out.Update) != 0 || out.Warnings == nil {
		t.Errorf("nothing on nothing = %+v", out)
	}
}

func TestApplyMarkdownRefuses(t *testing.T) {
	e := documentEngine(t, DefaultTimeout)
	ctx := context.Background()
	var refused *MarkdownError
	for name, markdown := range map[string]string{
		"id out of the format": "Texto.\n\n![x](draw:figura/slide?ids=a%20b)",
		"too deep":             strings.Repeat("> ", 21) + "a",
		"not UTF-8":            "a\xffb",
	} {
		if out, err := e.ApplyMarkdown(ctx, nil, markdown); !errors.As(err, &refused) || refused.Problem == "" || out.State != nil {
			t.Errorf("%s = %+v, %v", name, out, err)
		}
	}
	if _, err := e.ApplyMarkdown(ctx, nil, strings.Repeat("a", MaxMarkdown+1)); !errors.Is(err, ErrMarkdownOverLimit) {
		t.Errorf("over the size = %v", err)
	}
	if _, err := e.ApplyMarkdown(ctx, [][]byte{make([]byte, MaxDocument), {0}}, "a"); !errors.Is(err, ErrDocumentTooLarge) || errors.Is(err, ErrResultTooLarge) {
		t.Errorf("a document over the size = %v", err)
	}
	if _, err := e.ApplyMarkdown(ctx, [][]byte{[]byte("lixo")}, "a"); !errors.Is(err, ErrDocumentUnreadable) {
		t.Errorf("a damaged document = %v", err)
	}
	if out := apply(t, e, nil, "ainda responde"); len(out.State) == 0 {
		t.Error("no answer after the refusals")
	}
}

// Who gives up stops the conversion: the process that made it is gone, not left behind.
func TestApplyMarkdownStopsWhenCancelled(t *testing.T) {
	e := documentEngine(t, time.Minute)
	defer e.Close()
	apply(t, e, nil, "a") // the script is loaded
	e.mu.Lock()
	w := e.idle[0]
	e.mu.Unlock()
	ctx, cancel := context.WithCancel(context.Background())
	const wait = 200 * time.Millisecond
	time.AfterFunc(wait, cancel)
	start := time.Now()
	_, err := e.ApplyMarkdown(ctx, nil, strings.Repeat("*_", MaxMarkdown/2))
	if took := time.Since(start); !errors.Is(err, context.Canceled) || took > wait+2*time.Second {
		t.Errorf("cancelled = %v after %v", err, took)
	}
	select {
	case <-w.gone:
	default:
		t.Error("the process of a cancelled conversion is still there")
	}
	apply(t, e, nil, "a") // and its slot is free
}

func bytesOf(n int) [][]byte {
	out := make([][]byte, n)
	for i := range out {
		out[i] = []byte(strings.Repeat("x", 20))
	}
	return out
}
