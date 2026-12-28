package server

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/renatobardi/oute-draw/internal/dsl"
	"github.com/renatobardi/oute-draw/web"
)

// The drawing the editor sends: its code, as the Code panel shows it.
const openDrawing = `estilo direcao: direita

navegador "Navegador" [icone: globo, papel: externo]
grupo "Servidor" papel: servico {
  api "API" [icone: cubo, legenda: "Go"]
  auth "Auth" [icone: escudo, papel: seguranca]
}
db "Postgres" [icone: banco, papel: dados]

navegador > api : HTTPS
api > auth : valida
api > db : SQL
`

type editAnswer struct {
	Code    string            `json:"dsl"`
	Ops     []json.RawMessage `json:"ops"`
	Preview dsl.Preview       `json:"preview"`
	Reason  string            `json:"code"`
	Error   string            `json:"error"`
	Problem []string          `json:"problems"`
}

func (e *aiEnv) edit(code, prompt string) resp {
	return e.do("POST", "/api/ai/edit-diagram", person, map[string]string{"dsl": code, "prompt": prompt})
}

func (e *aiEnv) editAnswer(r resp, status int) editAnswer {
	e.t.Helper()
	var a editAnswer
	e.want(r, status).json(e.t, &a)
	return a
}

// Simulated answers of the model for the two requests of #148.
const (
	groupOps = `{"ops":[
	  {"op":"add_group","id":"servicos","name":"Serviços","role":"servico"},
	  {"op":"update_node","id":"api","group":"servicos"},
	  {"op":"update_node","id":"auth","group":"servicos"}]}`
	cacheOps = `{"ops":[
	  {"op":"add_node","id":"cache","label":"Cache","icon":"banco","role":"dados"},
	  {"op":"add_edge","from":"api","to":"cache","label":"GET"}]}`
)

func TestTheEditPromptCarriesTheCodeTheIdsAndTheRequest(t *testing.T) {
	e := withAI(t, true, true)
	e.fake.reply(cacheOps)
	e.editAnswer(e.edit(openDrawing, "adicione cache"), 200)
	calls := e.fake.calls()
	if len(calls) != 1 || calls[0].system != editSystem {
		t.Fatalf("calls = %+v", calls)
	}
	for _, want := range []string{
		openDrawing, "- api: \"API\" [in group g1]", "- g1: \"Servidor\"", "- navegador > api : \"HTTPS\"", "Request:\nadicione cache",
	} {
		if !strings.Contains(calls[0].prompt, want) {
			t.Errorf("the prompt does not carry %q:\n%s", want, calls[0].prompt)
		}
	}
	for _, want := range []string{"add_node", "update_node", "remove_node", "add_edge", "update_edge", "remove_edge", "add_group", "update_group", "remove_group", "Everything you do not cite stays exactly as it is", "At most 9 nodes and 12 connections"} {
		if !strings.Contains(editSystem, want) {
			t.Errorf("the system prompt does not say %q", want)
		}
	}
	// The user's text never reaches the system prompt.
	if strings.Contains(calls[0].system, "adicione cache") {
		t.Error("the request went into the system prompt")
	}
}

func TestAgrupeOsServicosGeneratesTheExpectedOperationsAndTheGroupedCode(t *testing.T) {
	e := withAI(t, true, true)
	e.fake.reply(groupOps)
	a := e.editAnswer(e.edit(openDrawing, "agrupe os serviços"), 200)
	if len(a.Ops) != 3 {
		t.Fatalf("ops = %s", a.Ops)
	}
	var first map[string]any
	_ = json.Unmarshal(a.Ops[0], &first)
	if first["op"] != "add_group" || first["name"] != "Serviços" {
		t.Fatalf("first op = %v", first)
	}
	// The code that comes back has the new group around both services, and keeps the rest.
	if !strings.Contains(a.Code, `grupo "Serviços" papel: servico {`) {
		t.Fatalf("code:\n%s", a.Code)
	}
	for _, keep := range []string{`navegador "Navegador" [icone: globo, papel: externo]`, `db "Postgres" [icone: banco, papel: dados]`, "navegador > api : HTTPS", "api > db : SQL", "estilo direcao: direita"} {
		if !strings.Contains(a.Code, keep) {
			t.Errorf("the edit lost %q:\n%s", keep, a.Code)
		}
	}
	if len(a.Preview.Added) != 1 || a.Preview.Added[0].Text != "Serviços" || len(a.Preview.Changed) != 2 || len(a.Preview.Removed) != 0 {
		t.Fatalf("preview = %+v", a.Preview)
	}
	// The new code is valid for the language, and the nodes are inside the new group.
	out, err := e.srv.dsl.OutlineOf(t.Context(), a.Code)
	if err != nil {
		t.Fatal(err)
	}
	inside := map[string]bool{}
	for _, n := range out.Nodes {
		inside[n.ID] = n.Group != nil
	}
	if !inside["api"] || !inside["auth"] || inside["db"] || inside["navegador"] {
		t.Fatalf("groups of the nodes: %v", inside)
	}
}

func TestAdicioneCacheGeneratesTheNodeAndItsConnection(t *testing.T) {
	e := withAI(t, true, true)
	e.fake.reply(cacheOps)
	a := e.editAnswer(e.edit(openDrawing, "adicione cache"), 200)
	if !strings.Contains(a.Code, `cache "Cache" [icone: banco, papel: dados]`) || !strings.Contains(a.Code, "api > cache : GET") {
		t.Fatalf("code:\n%s", a.Code)
	}
	if len(a.Preview.Added) != 2 || a.Preview.Added[0].ID != "cache" || a.Preview.Added[1].ID != "api → cache" || len(a.Preview.Changed) != 0 || len(a.Preview.Removed) != 0 {
		t.Fatalf("preview = %+v", a.Preview)
	}
	// Only the new lines differ from what was sent.
	for _, line := range strings.Split(strings.TrimSpace(openDrawing), "\n") {
		if strings.TrimSpace(line) != "" && !strings.Contains(a.Code, strings.TrimSpace(line)) {
			t.Errorf("the line %q of the drawing is not in the new code", line)
		}
	}
}

func TestAnOperationWithAnIdThatDoesNotExistIsRefusedAndAskedAgainOnce(t *testing.T) {
	e := withAI(t, true, true)
	e.fake.reply(`{"ops":[{"op":"update_node","id":"cache","label":"Cache"}]}`, cacheOps)
	a := e.editAnswer(e.edit(openDrawing, "adicione cache"), 200)
	if !strings.Contains(a.Code, "api > cache") {
		t.Fatalf("answer = %+v", a)
	}
	calls := e.fake.calls()
	if len(calls) != 2 {
		t.Fatalf("%d calls, want 2", len(calls))
	}
	for _, want := range []string{`o nó "cache" não existe`, "Operação 1", "the whole corrected JSON object", "update_node"} {
		if !strings.Contains(calls[1].prompt, want) {
			t.Errorf("the second request does not carry %q:\n%s", want, calls[1].prompt)
		}
	}
	if got := e.balance(); got != 1_000_000-2*1_230 {
		t.Fatalf("balance = %d: both calls are charged", got)
	}
}

func TestAnUnknownIdTwiceIsAClearErrorAndNothingComesBack(t *testing.T) {
	e := withAI(t, true, true)
	bad := `{"ops":[{"op":"remove_node","id":"fantasma"}]}`
	e.fake.reply(bad, bad)
	r := e.edit(openDrawing, "remova o fantasma")
	a := e.editAnswer(r, 422)
	if a.Reason != invalidEditCode || a.Code != "" || len(a.Ops) != 0 || len(a.Problem) != 1 || !strings.Contains(a.Problem[0], `o nó "fantasma" não existe`) {
		t.Fatalf("answer = %s", r.body)
	}
	if n := len(e.fake.calls()); n != 2 {
		t.Fatalf("%d calls to the model, want 2", n)
	}
}

func TestMalformedOperationsAreRefused(t *testing.T) {
	for name, text := range map[string]string{
		"not json":        "troque o banco",
		"unknown op":      `{"ops":[{"op":"explode","id":"api"}]}`,
		"missing id":      `{"ops":[{"op":"remove_node"}]}`,
		"wrong type":      `{"ops":[{"op":"update_node","id":"api","label":7}]}`,
		"unknown field":   `{"ops":[{"op":"update_node","id":"api","cor":"red"}]}`,
		"no ops":          `{"ops":[]}`,
		"edge not found":  `{"ops":[{"op":"remove_edge","from":"db","to":"api"}]}`,
		"group in group":  `{"ops":[{"op":"update_group","id":"g1","parent":"g1"}]}`,
		"too big a frame": bigFrame(),
	} {
		t.Run(name, func(t *testing.T) {
			e := withAI(t, true, true)
			e.fake.reply(text, text)
			a := e.editAnswer(e.edit(openDrawing, "faça algo"), 422)
			if a.Reason != invalidEditCode || len(a.Problem) == 0 || a.Code != "" {
				t.Fatalf("answer = %+v", a)
			}
		})
	}
}

// What the model answers is hostile data: it only leaves the server as operations the language
// accepted, and a refusal never echoes it.
func TestHostileEditAnswersAreNeverPassedOn(t *testing.T) {
	hostile := map[string]string{
		"markup":      `<script>alert(1)</script><img src=x onerror=alert(2)>`,
		"proto":       `{"ops":[{"op":"__proto__","id":"api"}]}`,
		"constructor": `{"ops":[{"op":"constructor"}]}`,
		"injected":    `{"ops":[{"op":"update_node","id":"api","label":"x\"\n} grupo \"y {</script><script>alert(3)</script>"}]}`,
		"huge":        `{"ops":[` + strings.Repeat(`{"op":"remove_node","id":"api"},`, dsl.MaxSource/20) + `{"op":"remove_node","id":"api"}]}`,
		"control":     "\x00\x1b[31m{\"ops\":[]}",
	}
	for name, text := range hostile {
		t.Run(name, func(t *testing.T) {
			e := withAI(t, true, true)
			e.fake.reply(text, text)
			r := e.edit(openDrawing, "faça algo")
			a := e.editAnswer(r, 422)
			if a.Code != "" || len(a.Ops) != 0 || len(a.Problem) == 0 || len(a.Problem) > 5 {
				t.Fatalf("answer = %s", r.body)
			}
			for _, bit := range []string{"<script", "onerror", "alert(", "\x1b", "grupo \\\"y"} {
				if strings.Contains(string(r.body), bit) {
					t.Errorf("the response echoes %q: %s", bit, r.body)
				}
			}
		})
	}
}

func TestACodeFenceAroundTheOperationsIsTolerated(t *testing.T) {
	e := withAI(t, true, true)
	e.fake.reply("```json\n" + cacheOps + "\n```")
	a := e.editAnswer(e.edit(openDrawing, "adicione cache"), 200)
	if !strings.Contains(a.Code, "api > cache") || len(a.Ops) != 2 {
		t.Fatalf("answer = %+v", a)
	}
}

func TestTheEditChecksItsInputBeforeCallingTheModel(t *testing.T) {
	e := withAI(t, true, true)
	// The drawing's code does not parse: the model is not asked, and nothing is charged.
	r := e.edit("a >", "adicione cache")
	var a editAnswer
	e.want(r, 400).json(t, &a)
	if len(a.Problem) == 0 {
		t.Fatalf("answer = %s", r.body)
	}
	e.want(e.edit("", "adicione cache"), 400)
	e.want(e.edit(strings.Repeat("a\n", dsl.MaxSource), "adicione cache"), 400)
	e.want(e.edit(openDrawing, "ab"), 400)
	e.want(e.edit(openDrawing, strings.Repeat("x", 4001)), 400)
	e.want(e.do("POST", "/api/ai/edit-diagram", person, []byte("{")), 400)
	if n := len(e.fake.calls()); n != 0 {
		t.Fatalf("%d calls to the model, want 0", n)
	}
	if n := e.intq(`SELECT count(*) FROM workspace_ai_entries`); n != 0 {
		t.Fatalf("%d credit entries, want 0: nothing was charged", n)
	}
}

func TestTheEditNeedsAIAndAnEditorAndOnlyChargesTheCall(t *testing.T) {
	off := withAI(t, false, false)
	off.want(off.edit(openDrawing, "adicione cache"), 501)

	e := withAI(t, true, true)
	e.want(e.do("POST", "/api/ai/edit-diagram", "", map[string]string{"dsl": openDrawing, "prompt": "adicione cache"}), 401)
	e.fake.reply(cacheOps)
	e.editAnswer(e.edit(openDrawing, "adicione cache"), 200)
	if got := e.balance(); got != 1_000_000-1_230 {
		t.Fatalf("balance = %d: one call, one charge", got)
	}
}

// bigFrame adds enough nodes to the group of the drawing (2 inside) to pass the budget of 9.
func bigFrame() string {
	var ops []string
	for i := 0; i < 8; i++ {
		ops = append(ops, fmt.Sprintf(`{"op":"add_node","id":"x%d","group":"g1"}`, i))
	}
	return `{"ops":[` + strings.Join(ops, ",") + `]}`
}

func TestAnEmptyEditAnswerIsABadGatewayAndIsNotAskedAgain(t *testing.T) {
	e := withAI(t, true, true)
	e.fake.reply("   ")
	e.want(e.edit(openDrawing, "adicione cache"), 502)
	if n := len(e.fake.calls()); n != 1 {
		t.Fatalf("%d calls, want 1", n)
	}
}

// Edits that take too long to apply are a bad answer for the model to shorten, not a server failure.
func TestApplyEditTurnsATimeoutIntoABadAnswer(t *testing.T) {
	e := withAI(t, true, true)
	e.srv.dsl = dsl.New(web.AgentScript(), 1, time.Nanosecond)
	_, _, bad, err := e.srv.applyEdit(t.Context(), openDrawing, cacheOps)
	if err != nil || len(bad) != 1 || !strings.Contains(bad[0], "took too long") {
		t.Fatalf("bad = %v, err = %v", bad, err)
	}
}

// A sequence diagram sent to the edit (#382): the prompt numbers the messages by their order, the model cites
// one by "index", and the message goes in its place with the order of the others kept.
const openSequence = `sequencia

navegador "Navegador"
app "App"
db "Postgres"

navegador > app : pede
app > db : consulta
db --> app : dados
app > db : consulta
app --> navegador : responde
`

func TestTheEditOfASequenceNumbersTheMessagesAndPutsOneInItsPlace(t *testing.T) {
	e := withAI(t, true, true)
	e.fake.reply(`{"ops":[{"op":"add_edge","from":"app","to":"app","label":"valida","index":2}]}`)
	a := e.editAnswer(e.edit(openSequence, "valide o pedido antes de consultar"), 200)
	const want = "navegador > app : pede\napp > app : valida\napp > db : consulta\ndb --> app : dados\napp > db : consulta\napp --> navegador : responde\n"
	if !strings.HasPrefix(a.Code, "sequencia\n") || !strings.Contains(a.Code, want) {
		t.Fatalf("code:\n%s", a.Code)
	}
	prompt := e.fake.calls()[0].prompt
	for _, line := range []string{"- 1. navegador > app : \"pede\"", "- 3. db --> app : \"dados\"", "- 4. app > db : \"consulta\"", "- 5. app --> navegador : \"responde\""} {
		if !strings.Contains(prompt, line) {
			t.Errorf("the prompt does not number the messages (%q):\n%s", line, prompt)
		}
	}
	for _, want := range []string{`"index":3`, "Two equal messages", "at most 7 participants and 20 messages"} {
		if !strings.Contains(editSystem, want) {
			t.Errorf("the system prompt does not say %q", want)
		}
	}
	// A diagram that is not a sequence is listed as before, without numbers.
	e.fake.reply(cacheOps)
	e.editAnswer(e.edit(openDrawing, "adicione cache"), 200)
	if p := e.fake.calls()[1].prompt; strings.Contains(p, "- 1. ") || !strings.Contains(p, "- navegador > api : \"HTTPS\"") {
		t.Errorf("a plain diagram was numbered:\n%s", p)
	}
}

func TestTheEditOfASequenceRefusesAnEqualMessageWithoutItsPositionAndAsksAgainOnce(t *testing.T) {
	e := withAI(t, true, true)
	e.fake.reply(
		`{"ops":[{"op":"remove_edge","from":"app","to":"db"}]}`,
		`{"ops":[{"op":"remove_edge","from":"app","to":"db","index":4}]}`,
	)
	a := e.editAnswer(e.edit(openSequence, "tire a segunda consulta"), 200)
	if strings.Count(a.Code, "app > db : consulta") != 1 {
		t.Fatalf("code:\n%s", a.Code)
	}
	retry := e.fake.calls()[1].prompt
	if !strings.Contains(retry, `diga qual com "index"`) {
		t.Errorf("the second request does not say what to do:\n%s", retry)
	}
	if len(a.Preview.Removed) != 1 {
		t.Errorf("preview = %+v", a.Preview)
	}
}

// The edit with the AI does not take a swimlane (#439): it says so before the model is asked, so it costs nothing.
func TestTheEditOfASwimlaneIsRefusedWithoutCallingTheModel(t *testing.T) {
	e := withAI(t, true, true)
	a := e.editAnswer(e.edit(swimlane, "renomeie o passo"), 422)
	if a.Reason != invalidEditCode || len(a.Problem) != 1 || a.Problem[0] != "A edição com IA ainda não vale para a raia: mude o código no painel." || a.Code != "" {
		t.Fatalf("answer = %+v", a)
	}
	if n := len(e.fake.calls()); n != 0 {
		t.Fatalf("the model was called %d times", n)
	}
}

// Nor does it take a table (#440), of entities or a plain one.
func TestTheEditOfATableIsRefusedWithoutCallingTheModel(t *testing.T) {
	e := withAI(t, true, true)
	for _, code := range []string{entityTable, plainTable} {
		a := e.editAnswer(e.edit(code, "renomeie"), 422)
		if a.Reason != invalidEditCode || len(a.Problem) != 1 || a.Problem[0] != "A edição com IA ainda não vale para a tabela: mude o código no painel." || a.Code != "" {
			t.Fatalf("answer = %+v", a)
		}
	}
	if n := len(e.fake.calls()); n != 0 {
		t.Fatalf("the model was called %d times", n)
	}
}

// Nor does it take a grid (#441), and neither does the conversation.
func TestTheEditOfAGridIsRefusedWithoutCallingTheModel(t *testing.T) {
	e := withAI(t, true, true)
	id := e.newScene("Grade")
	for name, r := range map[string]resp{"edit": e.edit(cardGrid, "renomeie"), "chat": e.say(id, cardGrid, "renomeie o cartão")} {
		var a editAnswer
		e.want(r, 422).json(t, &a)
		if a.Reason != invalidEditCode || len(a.Problem) != 1 || a.Problem[0] != "A edição com IA ainda não vale para a grade: mude o código no painel." || a.Code != "" {
			t.Fatalf("%s: answer = %+v", name, a)
		}
	}
	if n := len(e.fake.calls()); n != 0 {
		t.Fatalf("the model was called %d times", n)
	}
}
