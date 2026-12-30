package server

import (
	"fmt"
	"os"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/renatobardi/oute-draw/internal/dsl"
)

// What the documentation says of the write without the read scope and of the time of
// edit_document is what the code does: each number there is worked out here from the code, and
// the refusal is quoted as the server writes it. A text that stays behind fails here.
func TestTheDocumentTextsSayTheNumbersOfTheCode(t *testing.T) {
	source, err := os.ReadFile("../../web/src/agent/applyMarkdown.ts")
	if err != nil {
		t.Fatal(err)
	}
	constant := func(name string) string {
		m := regexp.MustCompile(`(?m)^const ` + name + ` = (.+);$`).FindSubmatch(source)
		if m == nil {
			t.Fatalf("applyMarkdown.ts has no %s", name)
		}
		return string(m[1])
	}
	if got := constant("MAX_ALONE"); got != "(MAX_DOCUMENT >> 2) * 3" {
		t.Fatalf("MAX_ALONE = %s: work it out here as the code does", got)
	}
	if got := constant("MAX_MARKS"); got != "MAX_DOCUMENT - MAX_ALONE - 1024" {
		t.Fatalf("MAX_MARKS = %s: work it out here as the code does", got)
	}
	alone := dsl.MaxDocument >> 2 * 3
	marks := dsl.MaxDocument - alone - 1024
	pieces, err := strconv.Atoi(strings.ReplaceAll(constant("MAX_PIECES"), "_", ""))
	if err != nil {
		t.Fatal(err)
	}
	kib := func(bytes int) string { return fmt.Sprintf("%d KiB", (bytes+512)>>10) }
	thousands := func(n int) string { return fmt.Sprintf("%d.%03d", n/1000, n%1000) }
	seconds := func(d time.Duration) string { return fmt.Sprintf("%d s", int(d.Seconds())) }
	const refusal = "the stored document is too large to be changed without the read scope; nothing was written"

	api, limits := readDoc(t, "api.md"), readDoc(t, "limites.md")
	passage := func(doc, from, to string) string {
		_, rest, ok := strings.Cut(doc, from)
		if !ok {
			t.Fatalf("the documentation has no %q", from)
		}
		out, _, _ := strings.Cut(rest, to)
		return strings.Join(strings.Fields(out), " ")
	}
	row := func(start string) string { return passage(limits, "\n| "+start, "\n") }
	for name, c := range map[string]struct {
		text string
		says []string
	}{
		"api.md, token without read": {passage(api, "- **Token sem `read`**", "\n- **"), []string{
			"mais de " + kib(alone), "passa de " + kib(marks), "passam de " + kib(marks), "mais de " + thousands(pieces) + " pedaços", "`" + refusal + "`",
		}},
		"api.md, the time of edit_document": {passage(api, "- **Tempo.** Cada tentativa", "\n- **"), []string{
			"três conversões", "Cada uma tem os " + seconds(documentTimeout), "soma até " + seconds(documentWait),
		}},
		"limites.md, a call of edit_document": {row("Uma chamada de `edit_document`"), []string{
			"3 conversões", "cada uma com " + seconds(documentTimeout), "soma até " + seconds(documentWait), strconv.Itoa(saveAttempts) + " tentativas",
		}},
		"limites.md, the Markdown alone": {row("Markdown que sozinho faz um documento grande, num token sem `read`"), []string{kib(alone)}},
		"limites.md, the stored document alone": {row("Documento gravado que não deixa lugar para esse Markdown, num token sem `read`"), []string{
			kib(marks) + " com tudo apagado", kib(marks) + " de registros", thousands(pieces) + " pedaços",
		}},
	} {
		for _, want := range c.says {
			if !strings.Contains(c.text, want) {
				t.Errorf("%s does not say %q: %.300s", name, want, c.text)
			}
		}
	}
	// The longest call of edit_document: every try waits the whole wait in line and makes three
	// conversions that take all their time. It fits the time of a request.
	if longest := saveAttempts * (documentWait + 3*documentTimeout); longest >= requestTime {
		t.Errorf("the longest call of edit_document takes %v, and a request has %v", longest, requestTime)
	}
	if !strings.Contains(string(mustRead(t, "agent_document.go")), `"`+refusal+`"`) {
		t.Errorf("the server no longer writes the refusal the documentation quotes: %s", refusal)
	}
}

func mustRead(t *testing.T, name string) []byte {
	t.Helper()
	raw, err := os.ReadFile(name)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}
