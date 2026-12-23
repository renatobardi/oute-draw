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

func bytesOf(n int) [][]byte {
	out := make([][]byte, n)
	for i := range out {
		out[i] = []byte(strings.Repeat("x", 20))
	}
	return out
}
