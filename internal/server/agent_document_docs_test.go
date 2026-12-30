package server

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/renatobardi/oute-draw/internal/dsl"
)

// What the texts say of the write without the read scope and of the time of a call that
// converts a document is what the code does: each number there is worked out here from the
// code, and the refusal is quoted as the server writes it. A text that stays behind fails here.
// The texts are the pages of docs/, the description of the tool and the comments of the
// functions: each place where a review found a text that said something else has to go on
// saying what it says now, and no longer what the code stopped doing.
func TestTheDocumentTextsSayTheNumbersOfTheCode(t *testing.T) {
	source, err := os.ReadFile("../../web/src/agent/applyMarkdown.ts")
	if err != nil {
		t.Fatal(err)
	}
	constant := func(name string) string {
		m := regexp.MustCompile(`(?m)^(?:export )?const ` + name + ` = (.+);$`).FindSubmatch(source)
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
	mark := constant("MARK")
	pieces, err := strconv.Atoi(strings.ReplaceAll(constant("MAX_PIECES"), "_", ""))
	if err != nil {
		t.Fatal(err)
	}
	// The longest reading an edit compares with the new text: over it, an edit whose result fits a write is refused.
	reading, err := strconv.Atoi(strings.ReplaceAll(constant("MAX_READING"), "_", ""))
	if err != nil {
		t.Fatal(err)
	}
	// The stored document is opened once: what stood for the second time is gone from the code.
	for _, gone := range []string{"emptiedSizes(", "emptied(updates)", "mayKeepTooMuch("} {
		if strings.Contains(string(source), gone) {
			t.Errorf("applyMarkdown.ts still has %q", gone)
		}
	}
	if n := strings.Count(string(source), "open(updates)"); n != 1 {
		t.Errorf("applyMarkdown.ts opens the stored document in %d places, want 1", n)
	}
	kib := func(bytes int) string { return fmt.Sprintf("%d KiB", (bytes+512)>>10) }
	thousands := func(n int) string { return fmt.Sprintf("%d.%03d", n/1000, n%1000) }
	seconds := func(d time.Duration) string { return fmt.Sprintf("%d s", int(d.Seconds())) }
	const refusal = "the stored document is too large to be changed without the read scope; nothing was written"

	// What the proxy in front of the app waits for it, in production.
	waits := regexp.MustCompile(`OAUTH2_PROXY_UPSTREAM_TIMEOUT: "(\d+s)"`).FindSubmatch(mustRead(t, "../../deploy/compose.yaml"))
	if waits == nil {
		t.Fatal("deploy/compose.yaml no longer says how long the proxy waits for the app")
	}
	proxy, err := time.ParseDuration(string(waits[1]))
	if err != nil {
		t.Fatal(err)
	}

	api, limits, document := readDoc(t, "api.md"), readDoc(t, "limites.md"), readDoc(t, "documento.md")
	// comment is the comment right over a declaration of a Go file.
	comment := func(file, declaration string) string {
		before, _, ok := strings.Cut(string(mustRead(t, file)), "\n"+declaration)
		if !ok {
			t.Fatalf("%s has no %q", file, declaration)
		}
		lines := strings.Split(before, "\n")
		at := len(lines)
		for at > 0 && strings.HasPrefix(strings.TrimSpace(lines[at-1]), "//") {
			at--
		}
		return strings.Join(strings.Fields(strings.ReplaceAll(strings.Join(lines[at:], " "), "//", " ")), " ")
	}
	const language, turns = "../dsl/document.go", "agent_document.go"
	passage := func(doc, from, to string) string {
		_, rest, ok := strings.Cut(doc, from)
		if !ok {
			t.Fatalf("the documentation has no %q", from)
		}
		out, _, _ := strings.Cut(rest, to)
		return strings.Join(strings.Fields(out), " ")
	}
	row := func(start string) string { return passage(limits, "\n| "+start, "\n") }
	// What no text may go on saying: the mechanisms that are gone.
	stale := []string{"dois casos", "aberto duas vezes", "aberto de novo", "opened twice", "second time", "três conversões", "3 conversões", "three conversions", "volta para a fila", "soma até"}
	for name, c := range map[string]struct {
		text string
		says []string
	}{
		"api.md, token without read": {passage(api, "- **Token sem `read`**", "\n- **"), []string{
			"**Só do Markdown enviado:**", "**Só do documento gravado:**", "**Tempo e memória**", "tudo o que havia sai e o texto entra inteiro, no mesmo documento",
			"aberto uma vez só", "mais de " + kib(alone), mark + " bytes por bloco do texto e por item de lista", "passa de " + kib(marks), "passam de " + kib(marks),
			"são três casos", "mais de " + thousands(pieces) + " pedaços", "não cabe com folga no tempo e na memória de uma conversão", "sem apagar nada", "`" + refusal + "`", "responde 422, como para os outros tokens",
		}},
		"api.md, the turn of update_document": {passage(api, "- **A vez** é a mesma da leitura", "\n- "), []string{"A chamada inteira tem " + seconds(documentCall)}},
		"api.md, the time of edit_document": {passage(api, "- **Tempo.** Cada tentativa", "\n- **"), []string{
			"uma conversão só", "aberto uma vez", "os " + seconds(documentTimeout) + " de uma conversão", "espera até " + seconds(documentWait),
			"com a pausa para a exportação dentro desses " + seconds(documentWait), "A chamada inteira tem " + seconds(documentCall),
			"os " + seconds(proxy) + " que o proxy espera", "409 se alguém gravou", "503 se a fila ou o conversor",
		}},
		"limites.md, what an edit leaves": {row("O que nenhuma troca de `edit_document` toca"), []string{
			"Fica como está gravado", "leitura acima de " + thousands(reading) + " caracteres", "no bloco do trecho, só o que cada troca mudou", "grande demais para comparar", "a troca é recusada e nada é gravado", "vale o 413 da linha acima | 422 |", "o que nenhum `old` cita não sai nem é escrito de novo", "parte, junta ou muda o tipo de um bloco",
		}},
		"api.md, what an edit does not quote": {passage(api, "- **O que nenhuma troca toca não é escrito de novo.**", "\n- **"), []string{
			"o que nenhum `old` cita não sai nem é escrito de novo", "parte, junta ou muda o tipo de um bloco", "o bloco inteiro",
		}},
		"documento.md, a reading too long":  {passage(document, "- **Documento cuja leitura passa de", "\n\n"), []string{thousands(reading) + " caracteres", "Na troca de trechos (`edit_document`), a chamada é recusada: com 413 enquanto o texto que resulta passa de " + thousands(dsl.MaxMarkdown) + " bytes"}},
		"the refusal of a reading too long": {notKept["reading"], []string{fmt.Sprintf("more than %d,%03d characters", reading/1000, reading%1000)}},
		"limites.md, a call of edit_document": {row("Uma chamada de `edit_document`"), []string{
			"1 conversão por tentativa", "aberto uma vez", "com " + seconds(documentTimeout), "até " + seconds(documentWait) + " por tentativa", "com a pausa para a exportação dentro",
			strconv.Itoa(saveAttempts) + " tentativas",
		}},
		"limites.md, a call that converts": {row("Uma chamada que converte um documento"), []string{
			seconds(documentCall) + " ao todo", "o proxy espera " + seconds(proxy), "Sem tempo para mais uma conversão", "503, ou 409",
		}},
		"limites.md, the wait":           {row("Espera pela vez"), []string{seconds(documentWait) + ", com a pausa para a exportação dentro"}},
		"limites.md, the exports":        {row("Exportação de workspace convertendo"), []string{"até " + seconds(documentYield), "dentro dos " + seconds(documentWait) + " da vez", "os " + seconds(documentTimeout) + " de uma conversão"}},
		"limites.md, the Markdown alone": {row("Markdown que sozinho faz um documento grande, num token sem `read`"), []string{kib(alone), mark + " bytes por bloco do texto e por item de lista"}},
		"limites.md, the stored document alone": {row("Documento gravado que não deixa lugar para esse Markdown, ou pesado demais para juntar, num token sem `read`"), []string{
			kib(marks) + " com tudo apagado", kib(marks) + " de registros", thousands(pieces) + " pedaços",
		}},
		"documento.md, token without read": {passage(document, "Um token sem o escopo `read`", "\n\n"), []string{
			"só do Markdown ou só do gravado", "tudo o que havia sai e o texto entra inteiro, no mesmo documento", "aberto uma vez só",
		}},
		"documento.md, the edit": {passage(document, "Para mudar só trechos,", "\n\n"), []string{"numa conversão só", "aberto uma vez"}},
		"documento.md, what an edit leaves": {passage(document, "A junção da troca de trechos", "\n\n"), []string{
			"em todos os níveis", "não são escritos de novo", "(`NotKept`, 422) sem gravar", "o que nenhum `old` cita não sai nem é escrito de novo", "parte, junta ou muda o tipo de um bloco", "A gravação do texto inteiro, abaixo, não recusa: escreve de novo, e nem sempre avisa",
			"Dentro do bloco do trecho, só muda o que cada troca mudou", "uma quebra de linha no meio de um texto", "grande demais para comparar",
		}},
		"documento.md, what a write of the whole text loses": {passage(document, "O que mudou se acha comparando", "\n\n"), []string{"some, sem aviso", "É o que `edit_document` não faz"}},
		"api.md, what an edit leaves": {passage(api, "- **O que nenhuma troca toca não é escrito de novo.**", "\n- **"), []string{
			"em todos os níveis", "ficam como estão gravados", "recusada com 422 e nada é gravado", "uma tabela sem linha de cabeçalho", "passa de " + thousands(reading) + " caracteres", "grave o bloco inteiro com `update_document`",
			"Dentro do bloco do trecho, só muda o que cada troca mudou", "o espaço nas pontas", "uma quebra de linha no meio de um texto", "grande demais para comparar",
		}},
		// It is read by the token without the read scope too: what a person types is not always kept.
		"the description of update_document": {updateDocumentGuide, []string{"num token sem read", fmt.Sprintf("em %d MiB", dsl.MaxDocument>>20), "o texto substitui tudo"}},
		"the description of edit_document":   {editDocumentGuide, []string{fmt.Sprintf("Até %d trocas", maxEdits), "(" + thousands(dsl.MaxMarkdown) + " bytes)", "não é escrito de novo", "a troca é recusada e nada muda", "o que nenhum old cita não sai nem é escrito de novo", "parte, junta ou muda o tipo de um bloco"}},
		"the comment of ErrHistoryTooLarge": {comment(language, "var ErrHistoryTooLarge"), []string{
			"whatever the Markdown", "with everything erased", "a record that cannot be read", "the one time it is", "more pieces than are joined with the heaviest Markdown",
		}},
		"the comment of ApplyMarkdownUnread": {comment(language, "func (e *Engine) ApplyMarkdownUnread("), []string{
			"ErrResultTooLarge", "ErrHistoryTooLarge", "everything goes out and the Markdown comes in whole, in the same document", "opened once",
		}},
		"the comment of EditDocument":   {comment(language, "func (e *Engine) EditDocument("), []string{"opened once, in one call"}},
		"the comment of documentWait":   {comment(turns, "\tdocumentWait = "), []string{"the pause for the exports included"}},
		"the comment of documentCall":   {comment(turns, "\tdocumentCall = "), []string{"its waits, its pauses, its conversions and its tries", "OAUTH2_PROXY_UPSTREAM_TIMEOUT"}},
		"the comment of read":           {comment(turns, "func (t *documentTurns) read("), []string{"no longer than the wait", "leaves the call the time of a conversion"}},
		"the comment of documentChange": {comment(turns, "type documentChange "), []string{"in one conversion"}},
	} {
		for _, want := range c.says {
			if !strings.Contains(c.text, want) {
				t.Errorf("%s does not say %q: %.300s", name, want, c.text)
			}
		}
		for _, gone := range stale {
			if strings.Contains(c.text, gone) {
				t.Errorf("%s still says %q: %.300s", name, gone, c.text)
			}
		}
	}

	// What the code stopped doing is said nowhere in the files of the document, tests and
	// comments included: the places above are the ones that say numbers, and a text that went
	// stale has been in a file nobody listed.
	everywhere := []string{
		"aberto duas vezes", "opened twice", "três conversões", "3 conversões", "three conversions", "volta para a fila",
		"Trecho do código atual", "sempre com um aviso", "bloco de texto em que o trecho está fica como", "O resto do documento fica como está.", "e o resto fica como está.",
	}
	var files []string
	for _, pattern := range []string{
		"../../docs/api.md", "../../docs/limites.md", "../../docs/documento.md", "llms.txt", "openapi.json", "agent_mcp.go",
		"agent_document*.go", "agent_against_base_test.go", "agent_occurrences_test.go", "testdata/contra-a-base.sh",
		"../dsl/document*.go", "../dsl/edits*.go", "../dsl/*unread*.go", "../dsl/markdown*.go", "../dsl/stored_shared_test.go",
		"../../web/src/agent/applyMarkdown*.ts", "../../web/src/agent/mergeDocument*.ts", "../../web/src/agent/mergeText*.ts", "../../web/src/agent/editDocument*.ts", "../../web/src/agent/editKeeps*.ts",
		"../../web/src/agent/editInside*.ts", "../../web/src/agent/editQuoted*.ts", "../../web/src/agent/quoted*.ts", "../../web/src/agent/parseMarkdown*.ts",
		"../../web/src/agent/emptied*.ts", "../../web/src/agent/records.ts", "../../web/src/agent/document*.ts",
	} {
		found, err := filepath.Glob(pattern)
		if err != nil || len(found) == 0 {
			t.Fatalf("no file for %s (%v)", pattern, err)
		}
		files = append(files, found...)
	}
	for _, file := range files {
		if filepath.Base(file) == "agent_document_docs_test.go" {
			continue // it quotes them
		}
		text, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		for _, gone := range everywhere {
			if at := strings.Index(string(text), gone); at >= 0 {
				t.Errorf("%s still says %q: %.200s", file, gone, text[max(at-80, 0):])
			}
		}
	}
	// The description of old in the API is that of the two routes that use it.
	if spec, err := os.ReadFile("openapi.json"); err != nil || !strings.Contains(string(spec), "Trecho do texto atual (o código do desenho, ou o Markdown do documento)") {
		t.Errorf("openapi.json: the description of old does not say it is of the code or of the document (%v)", err)
	}

	// The time of a call, against what the proxy waits. A call never starts a step that could end
	// after its time, so the longest call is its time and what comes after the last conversion,
	// which converts nothing: the check of the token and the write in the store.
	const afterTheLastConversion = 15 * time.Second
	if documentCall+afterTheLastConversion > proxy {
		t.Errorf("a call has %v, and the proxy waits %v for the app", documentCall, proxy)
	}
	// One try, whole, fits a call: the wait with the pause in it, the conversion, and the pause
	// and the conversion again when an export starts in the middle.
	if try := documentWait + documentTimeout + documentYield + documentTimeout; try > documentCall {
		t.Errorf("one try takes up to %v, and a call has %v", try, documentCall)
	}
	// And the wait is what the comment says: a conversion of who is ahead, and the pause.
	if documentWait != documentTimeout+documentYield {
		t.Errorf("the wait is %v, not a conversion (%v) and the pause (%v)", documentWait, documentTimeout, documentYield)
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
