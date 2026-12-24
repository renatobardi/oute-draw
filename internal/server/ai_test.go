package server

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/renatobardi/oute-draw/internal/ai"
)

const (
	houseKey = "sk-or-v1-house-HOUSEHOUSEHOUSEHOUSE0000"
	ownKey   = "sk-or-v1-OWNKEYOWNKEYOWNKEYOWN7a9z"
	secretHx = "0f0e0d0c0b0a09080706050403020100ffeeddccbbaa99887766554433221100"
	person   = "ana@oute.pro"
)

// usage is what the simulated provider reports for one answer. prompt counts the
// cached and cache-written tokens too, as OpenRouter does.
type usage struct {
	model                         string
	prompt, output, cached, wrote int64
	cost                          *float64 // nil: the answer carries no cost
}

func dollars(v float64) *float64 { return &v }

// fakeProvider stands in for the provider (OpenRouter): it records which key each call
// carried and answers with the usage it is told to.
type fakeProvider struct {
	srv *httptest.Server

	mu       sync.Mutex
	keys     []string // credential of every completion call, in order
	listKeys []string // credential of every GET /key (the check at save time)
	use      usage
	status   int             // non-zero: fail every completion call with it
	rejects  map[string]bool // keys that answer 401
	entered  chan struct{}   // when set, a completion call announces itself here...
	hold     chan struct{}   // ...and waits for this to close
	n        int
	replies  []string       // what the next completion calls answer, in order; then okDSL
	asked    []askedOfModel // what every completion call carried
}

// askedOfModel is one completion call as the provider saw it: the model it named and, when
// the user message carried files (#149), what each block was.
type askedOfModel struct {
	system, prompt, model string
	files                 []seenFile
}

// seenFile is an image or document block of the user message, decoded from its data URL.
type seenFile struct {
	block, mime, name string
	data              []byte
}

// okDSL is the reply when no other was queued: a small, valid diagram of the "fluxo" type.
const okDSL = "// tipo: fluxo\nestilo direcao: baixo\na \"A\"\nb \"B\"\na > b"

func newFakeProvider(t *testing.T) *fakeProvider {
	f := &fakeProvider{use: usage{model: "openai/gpt-6-luna", prompt: 3100, output: 500, cached: 2000, wrote: 100, cost: dollars(0.00123)}, rejects: map[string]bool{}}
	f.srv = httptest.NewServer(http.HandlerFunc(f.serve))
	t.Cleanup(f.srv.Close)
	return f
}

func (f *fakeProvider) serve(w http.ResponseWriter, r *http.Request) {
	key := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	f.mu.Lock()
	rejected := f.rejects[key]
	use, status, entered, hold := f.use, f.status, f.entered, f.hold
	f.n++
	n := f.n
	isKey := r.Method == http.MethodGet && r.URL.Path == "/key"
	if isKey {
		f.listKeys = append(f.listKeys, key)
	} else {
		f.keys = append(f.keys, key)
	}
	f.mu.Unlock()
	w.Header().Set("Content-Type", "application/json")
	if rejected {
		w.WriteHeader(http.StatusUnauthorized)
		fmt.Fprint(w, `{"error":{"code":401,"message":"invalid credential"}}`)
		return
	}
	if isKey {
		fmt.Fprint(w, `{"data":{"label":"sk-or-v1-abc...xyz","usage":0,"limit":null}}`)
		return
	}
	if r.Method != http.MethodPost || r.URL.Path != "/chat/completions" {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	var in struct {
		Model string `json:"model"`
		Usage struct {
			Include bool `json:"include"`
		} `json:"usage"`
		Messages []struct {
			Role    string
			Content json.RawMessage
		} `json:"messages"`
	}
	_ = json.NewDecoder(r.Body).Decode(&in)
	if (in.Model != "openai/gpt-6-luna" && in.Model != visionTestModel) || !in.Usage.Include || len(in.Messages) != 2 {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	system, _ := decodeContent(in.Messages[0].Content)
	userText, files := decodeContent(in.Messages[1].Content)
	reply := okDSL
	f.mu.Lock()
	f.asked = append(f.asked, askedOfModel{system: system, prompt: userText, model: in.Model, files: files})
	if len(f.replies) > 0 {
		reply, f.replies = f.replies[0], f.replies[1:]
	}
	f.mu.Unlock()
	if entered != nil {
		entered <- struct{}{}
		<-hold
	}
	if status != 0 {
		w.WriteHeader(status)
		fmt.Fprint(w, `{"error":{"code":0,"message":"boom"}}`)
		return
	}
	cost := ""
	if use.cost != nil {
		cost = fmt.Sprintf(`,"cost":%v`, *use.cost)
	}
	fmt.Fprintf(w, `{"id":"gen-%d","model":%q,
		"choices":[{"finish_reason":"stop","message":{"role":"assistant","content":%s}}],
		"usage":{"prompt_tokens":%d,"completion_tokens":%d%s,
		"prompt_tokens_details":{"cached_tokens":%d,"cache_write_tokens":%d}}}`,
		n, use.model, jsonString(reply), use.prompt, use.output, cost, use.cached, use.wrote)
}

// visionTestModel is the vision model of the tests that read files: it is not the text model.
const visionTestModel = "vision/test-model"

// decodeContent reads the content of a message: a string, or the list of parts with the text
// and one block per file.
func decodeContent(raw json.RawMessage) (text string, files []seenFile) {
	if json.Unmarshal(raw, &text) == nil {
		return text, nil
	}
	var parts []struct {
		Type     string
		Text     string
		ImageURL struct{ URL string } `json:"image_url"`
		File     struct {
			Filename string
			FileData string `json:"file_data"`
		}
	}
	if json.Unmarshal(raw, &parts) != nil {
		return "", nil
	}
	for _, p := range parts {
		url := p.ImageURL.URL
		if p.Type == "file" {
			url = p.File.FileData
		}
		if p.Type == "text" {
			text = p.Text
			continue
		}
		head, body, _ := strings.Cut(url, ",")
		data, _ := base64.StdEncoding.DecodeString(body)
		mime := strings.TrimSuffix(strings.TrimPrefix(head, "data:"), ";base64")
		files = append(files, seenFile{block: p.Type, mime: mime, name: p.File.Filename, data: data})
	}
	return text, files
}

func jsonString(v string) string {
	b, _ := json.Marshal(v)
	return string(b)
}

// reply queues what the next completion calls answer.
func (f *fakeProvider) reply(texts ...string) {
	f.mu.Lock()
	f.replies = append(f.replies, texts...)
	f.mu.Unlock()
}

func (f *fakeProvider) calls() []askedOfModel {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]askedOfModel(nil), f.asked...)
}

func (f *fakeProvider) set(u usage) {
	f.mu.Lock()
	f.use = u
	f.mu.Unlock()
}

func (f *fakeProvider) messageKeys() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.keys...)
}

// aiEnv is a server wired to the simulated provider.
type aiEnv struct {
	*env
	fake *fakeProvider
	logs *bytes.Buffer
	pg   *pgx.Conn
}

// withAI puts the AI door in front of the simulated provider. house says whether the
// server has the house key; secret, whether it has DRAW_SECRET_KEY.
func withAI(t *testing.T, house, secret bool) *aiEnv {
	t.Helper()
	e := setup(t)
	// The pace of AI calls has its own test; the others make many calls in a row on purpose.
	e.srv.aiLimit = newLimiter(60000, 10000)
	f := newFakeProvider(t)
	logs := &bytes.Buffer{}
	e.srv.log = slog.New(slog.NewTextHandler(&syncWriter{w: logs}, nil))
	cfg := ai.Config{Model: "openai/gpt-6-luna", BaseURL: f.srv.URL, HTTP: http.DefaultClient}
	if house {
		cfg.PlatformKey = houseKey
	}
	if secret {
		k, _ := ai.ParseSecretKey(secretHx)
		cfg.Box, _ = ai.NewBox(k)
	}
	e.srv.ai = ai.New(cfg, e.srv.store, e.srv.log)

	conn := testConn(t)
	return &aiEnv{env: e, fake: f, logs: logs, pg: conn}
}

// testConn is a plain connection to the schema of the test, for what the API does not show.
func testConn(t *testing.T) *pgx.Conn {
	t.Helper()
	schema := os.Getenv("DRAW_TEST_DB_SCHEMA")
	if schema == "" {
		schema = "draw_test"
	}
	pc, err := pgx.ParseConfig(os.Getenv("DRAW_TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	pc.RuntimeParams["search_path"] = pgx.Identifier{schema}.Sanitize()
	conn, err := pgx.ConnectConfig(context.Background(), pc)
	if err != nil {
		t.Fatal(err)
	}
	seeEveryWorkspace(t, conn)
	t.Cleanup(func() { conn.Close(context.Background()) })
	return conn
}

type syncWriter struct {
	mu sync.Mutex
	w  io.Writer
}

func (s *syncWriter) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.w.Write(p)
}

func (e *aiEnv) logText() string { return e.logs.String() }

func (e *aiEnv) exec(q string, args ...any) {
	e.t.Helper()
	if _, err := e.pg.Exec(context.Background(), q, args...); err != nil {
		e.t.Fatal(err)
	}
}

func (e *aiEnv) intq(q string, args ...any) int64 {
	e.t.Helper()
	var n int64
	if err := e.pg.QueryRow(context.Background(), q, args...).Scan(&n); err != nil {
		e.t.Fatal(err)
	}
	return n
}

type aiStatus struct {
	Enabled         bool   `json:"enabled"`
	CreditEnabled   bool   `json:"creditEnabled"`
	BalanceMicro    int64  `json:"balanceMicro"`
	GrantedMicro    int64  `json:"grantedMicro"`
	OwnKeyAvailable bool   `json:"ownKeyAvailable"`
	HasOwnKey       bool   `json:"hasOwnKey"`
	OwnKeyHint      string `json:"ownKeyHint"`
	VisionEnabled   bool   `json:"visionEnabled"`
}

func (e *aiEnv) status(email string) aiStatus {
	e.t.Helper()
	var s aiStatus
	e.want(e.do("GET", "/api/ai/status", email, nil), 200).json(e.t, &s)
	return s
}

func (e *aiEnv) generate(email string) resp {
	return e.do("POST", "/api/ai/text-to-diagram", email, map[string]string{"prompt": "fluxo de login"})
}

func (e *aiEnv) userID(email string) string {
	e.t.Helper()
	var me struct{ User struct{ ID string } }
	e.want(e.do("GET", "/api/me", email, nil), 200).json(e.t, &me)
	return me.User.ID
}

// balance is what the first workspace, the one of the addresses without a workspace, has left.
func (e *aiEnv) balance() int64 {
	return e.intq(`SELECT balance_micro FROM workspace_ai_balances WHERE workspace_id = $1`, e.srv.first)
}

func (e *aiEnv) saveKey(email, key string) resp {
	return e.do("PUT", "/api/ai/key", email, map[string]string{"key": key})
}

// What a person had left of the credit of their own, from before it became the workspace's,
// is neither used nor added: the workspace starts with its one dollar.
func TestTheOldPersonalBalanceIsNotCarriedOver(t *testing.T) {
	e := withAI(t, true, true)
	id := e.userID(person)
	e.exec(`INSERT INTO ai_credit_entries (id, user_id, kind, amount_micro) VALUES ($1, $2, 'grant', 3000000)`, "00000000-0000-4000-8000-000000000003", id)
	e.exec(`INSERT INTO ai_credit_balances (user_id, balance_micro) VALUES ($1, 2500000)`, id)
	if got := e.status(person); got.BalanceMicro != 1_000_000 || got.GrantedMicro != 1_000_000 {
		t.Fatalf("status = %+v, want 1,00 of 1,00", got)
	}
	e.want(e.generate(person), 200)
	if n := e.intq(`SELECT balance_micro FROM ai_credit_balances WHERE user_id = $1`, id); n != 2_500_000 {
		t.Fatalf("the old balance changed: %d", n)
	}
}

func TestTheWorkspaceStartsWithOneDollarAndAGenerationDebitsItsCost(t *testing.T) {
	e := withAI(t, true, true)
	id := e.userID(person)
	if got := e.status(person); got.BalanceMicro != 1_000_000 || got.GrantedMicro != 1_000_000 || !got.Enabled || !got.CreditEnabled {
		t.Fatalf("status = %+v, want 1,00 dólar", got)
	}
	// Looking again does not credit again.
	if got := e.status(person).BalanceMicro; got != 1_000_000 {
		t.Fatalf("second look: %d", got)
	}

	var out map[string]any
	e.want(e.generate(person), 200).json(t, &out)
	if code, _ := out["dsl"].(string); !strings.HasPrefix(code, "// tipo: fluxo") {
		t.Fatalf("answer = %v", out)
	}
	// The answer says the call cost US$ 0.00123: that is what is debited, not the table's 383.
	if got := e.status(person).BalanceMicro; got != 1_000_000-1_230 {
		t.Fatalf("balance after one generation = %d, want %d", got, 1_000_000-1_230)
	}
	if keys := e.fake.messageKeys(); len(keys) != 1 || keys[0] != houseKey {
		t.Fatalf("keys used = %v, want the house key", keys)
	}
	var kind, resp, model string
	var amount, in, out2, cr, cw int64
	err := e.pg.QueryRow(context.Background(), `SELECT kind, amount_micro, response_id, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens
		FROM workspace_ai_entries WHERE user_id = $1 AND kind = 'debit'`, id).Scan(&kind, &amount, &resp, &model, &in, &out2, &cr, &cw)
	if err != nil {
		t.Fatal(err)
	}
	if amount != -1_230 || resp != "gen-1" || model != "openai/gpt-6-luna" || in != 1000 || out2 != 500 || cr != 2000 || cw != 100 {
		t.Fatalf("debit = %d %s %s %d %d %d %d", amount, resp, model, in, out2, cr, cw)
	}
	if n := e.intq(`SELECT count(*) FROM workspace_ai_entries`); n != 2 {
		t.Fatalf("%d entries, want the grant and one debit", n)
	}
}

func TestAWorkspaceFromBeforeTheCreditGetsItOnce(t *testing.T) {
	e := withAI(t, true, true)
	// The workspace is there and the AI tables have nothing of it. The first look gives the
	// credit, once.
	e.userID(person)
	if n := e.intq(`SELECT count(*) FROM workspace_ai_entries`) + e.intq(`SELECT count(*) FROM workspace_ai_balances`); n != 0 {
		t.Fatalf("%d AI rows before the first look", n)
	}
	if got := e.status(person).BalanceMicro; got != 1_000_000 {
		t.Fatalf("balance = %d, want 1 000 000", got)
	}
	if n := e.intq(`SELECT count(*) FROM workspace_ai_entries WHERE kind = 'grant'`); n != 1 {
		t.Fatalf("%d grants", n)
	}
}

func TestOutOfCreditAnswers402AndOwnKeyGeneratesWithoutDebit(t *testing.T) {
	e := withAI(t, true, true)
	e.status(person)
	e.exec(`UPDATE workspace_ai_balances SET balance_micro = 0`)

	r := e.want(e.generate(person), 402)
	var body map[string]string
	r.json(t, &body)
	if body["code"] != "credit_exhausted" || !strings.Contains(body["error"], "Settings") {
		t.Fatalf("402 body = %s", r.body)
	}
	if n := len(e.fake.messageKeys()); n != 0 {
		t.Fatalf("the provider was called %d times with no credit", n)
	}

	// Own key: generates, and the credit is not touched, neither the balance nor the ledger.
	e.want(e.saveKey(person, ownKey), 200)
	entries := e.intq(`SELECT count(*) FROM workspace_ai_entries`)
	e.want(e.generate(person), 200)
	if keys := e.fake.messageKeys(); len(keys) != 1 || keys[0] != ownKey {
		t.Fatalf("keys used = %v, want the person's own", keys)
	}
	if got := e.balance(); got != 0 {
		t.Fatalf("balance = %d after an own-key call, want 0", got)
	}
	if n := e.intq(`SELECT count(*) FROM workspace_ai_entries`); n != entries {
		t.Fatalf("an own-key call wrote to the ledger")
	}

	// Deleting the key brings the 402 back.
	e.want(e.do("DELETE", "/api/ai/key", person, nil), 200)
	e.want(e.generate(person), 402)
}

func TestOwnKeyWinsOverCreditEvenWithBalance(t *testing.T) {
	e := withAI(t, true, true)
	e.want(e.saveKey(person, ownKey), 200)
	e.want(e.generate(person), 200)
	if got := e.status(person).BalanceMicro; got != 1_000_000 {
		t.Fatalf("balance = %d, an own-key call spent the credit", got)
	}
	if keys := e.fake.messageKeys(); keys[0] != ownKey {
		t.Fatalf("used %v", keys)
	}
}

func TestTwoCallsAtOnceWithBalanceForOneLetOnlyOnePass(t *testing.T) {
	e := withAI(t, true, true)
	e.status(person)
	// Enough for one call, not for two: the hold of a running call is counted.
	e.exec(`UPDATE workspace_ai_balances SET balance_micro = 14000`) // covers the hold of one call, not of two
	e.fake.entered = make(chan struct{}, 8)
	e.fake.hold = make(chan struct{})

	const n = 6
	codes := make(chan int, n)
	for i := 0; i < n; i++ {
		go func() { codes <- e.generate(person).status }()
	}
	<-e.fake.entered // the one that got through is now inside the provider call
	refused := 0
	for refused < n-1 {
		select {
		case c := <-codes:
			if c != 402 {
				t.Errorf("a call answered %d while another was running, want 402", c)
			}
		case <-time.After(5 * time.Second):
			t.Error("calls beyond the balance were not refused while another ran")
			close(e.fake.hold)
			return
		}
		refused++
	}
	close(e.fake.hold)
	if c := <-codes; c != 200 {
		t.Fatalf("the call that was running answered %d", c)
	}
	if got := len(e.fake.messageKeys()); got != 1 {
		t.Fatalf("the provider got %d calls, want 1", got)
	}
	if got := e.balance(); got != 14_000-1_230 {
		t.Fatalf("balance = %d, want %d", got, 14_000-1_230)
	}
	if h := e.intq(`SELECT count(*) FROM workspace_ai_holds`); h != 0 {
		t.Fatalf("%d holds left behind", h)
	}
}

// A call starts only when the balance covers the most it may cost: what is left is never
// enough to go below zero.
func TestTheBalanceNeverGoesBelowZero(t *testing.T) {
	e := withAI(t, true, true)
	e.status(person)
	e.exec(`UPDATE workspace_ai_balances SET balance_micro = 1000`) // less than the 1 230 the call costs
	e.want(e.generate(person), 402)
	if got := len(e.fake.messageKeys()); got != 0 || e.balance() != 1000 {
		t.Fatalf("the provider got %d calls and the balance is %d", got, e.balance())
	}
	e.exec(`UPDATE workspace_ai_balances SET balance_micro = 100000`)
	calls := 0
	for ; e.generate(person).status == 200; calls++ {
		if got := e.balance(); got < 0 || calls > 200 {
			t.Fatalf("balance = %d after %d calls", got, calls)
		}
	}
	if got := e.balance(); calls == 0 || got < 0 {
		t.Fatalf("%d calls, balance %d", calls, got)
	}
}

func TestModelOutsideThePriceTableIsRefusedAndChargedTheReservedCeiling(t *testing.T) {
	e := withAI(t, true, true)
	e.fake.set(usage{model: "vendor/mystery-9", prompt: 100, output: 100})
	// The house key pays the provider for every one of these calls, so each one costs the
	// person the ceiling reserved for it: the credit runs out, and then the 402 comes.
	calls := 0
	e.status(person)
	for ; calls < 200; calls++ {
		before := e.balance()
		r := e.generate(person)
		if r.status == 402 {
			break
		}
		if r.status != 502 {
			t.Fatalf("call %d answered %d, want 502", calls, r.status)
		}
		step := before - e.balance()
		// The usage alone would cost 60 µUSD by the table; the charge is the reserved ceiling.
		if step <= 60 {
			t.Fatalf("call %d with an unpriced model charged %d: the house paid for it", calls, step)
		}
	}
	if calls < 2 || calls >= 200 {
		t.Fatalf("%d unpriced calls before the 402, want the credit to run out", calls)
	}
	if got := len(e.fake.messageKeys()); got != calls {
		t.Fatalf("the provider got %d calls, want %d", got, calls)
	}
	if n := e.intq(`SELECT count(*) FROM workspace_ai_entries WHERE kind = 'debit' AND model = 'vendor/mystery-9' AND amount_micro < 0`); n != int64(calls) {
		t.Fatalf("%d debits, want %d", n, calls)
	}
	if h := e.intq(`SELECT count(*) FROM workspace_ai_holds`); h != 0 {
		t.Fatalf("%d holds left", h)
	}
	if !strings.Contains(e.logText(), "vendor/mystery-9") || !strings.Contains(e.logText(), "not priced") {
		t.Fatalf("the refusal was not logged: %s", e.logText())
	}
}

func TestOwnKeyCallNeverTouchesTheLedgerNotEvenWithAnUnpricedModel(t *testing.T) {
	e := withAI(t, true, true)
	e.want(e.saveKey(person, ownKey), 200)
	e.status(person)
	entries := e.intq(`SELECT count(*) FROM workspace_ai_entries`)
	for _, model := range []string{"openai/gpt-6-luna", "vendor/mystery-9"} {
		e.fake.set(usage{model: model, prompt: 1000, output: 500})
		e.want(e.generate(person), 200)
	}
	if n := e.intq(`SELECT count(*) FROM workspace_ai_entries WHERE kind = 'debit'`); n != 0 {
		t.Fatalf("%d debits for calls on the person's own key", n)
	}
	if n := e.intq(`SELECT count(*) FROM workspace_ai_entries`); n != entries {
		t.Fatal("an own-key call wrote to the ledger")
	}
	if got := e.balance(); got != 1_000_000 {
		t.Fatalf("balance = %d", got)
	}
	if h := e.intq(`SELECT count(*) FROM workspace_ai_holds`); h != 0 {
		t.Fatalf("%d holds", h)
	}
	if strings.Contains(e.logText(), "debit") || strings.Contains(e.logText(), "not priced") {
		t.Fatalf("an own-key call went through the charge: %s", e.logText())
	}
}

func TestSavingTheSameKeyTwiceSealsItDifferently(t *testing.T) {
	e := withAI(t, true, true)
	id := e.userID(person)
	seal := func() []byte {
		e.want(e.saveKey(person, ownKey), 200)
		var b []byte
		if err := e.pg.QueryRow(context.Background(), `SELECT ciphertext FROM ai_provider_keys WHERE user_id = $1`, id).Scan(&b); err != nil {
			t.Fatal(err)
		}
		return b
	}
	a, b := seal(), seal()
	if bytes.Equal(a, b) {
		t.Fatal("the same key sealed twice gives the same bytes: the nonce repeats")
	}
}

func lastDebit(t *testing.T, e *aiEnv) (model string, amount, in, out int64) {
	t.Helper()
	err := e.pg.QueryRow(context.Background(), `SELECT model, amount_micro, input_tokens, output_tokens FROM workspace_ai_entries
		WHERE kind = 'debit' ORDER BY created_at DESC LIMIT 1`).Scan(&model, &amount, &in, &out)
	if err != nil {
		t.Fatal(err)
	}
	return
}

func TestACostAboveTheReservedCeilingIsCappedToIt(t *testing.T) {
	e := withAI(t, true, true)
	e.fake.set(usage{model: "openai/gpt-6-luna", prompt: 100, output: 100, cost: dollars(2.5)})
	e.want(e.generate(person), 200)
	_, amount, _, _ := lastDebit(t, e)
	if amount >= 0 || amount < -500_000 { // the ceiling of this call is far under US$ 0.50
		t.Fatalf("debit = %d, want the reserved ceiling, not the 2 500 000 reported", amount)
	}
	if !strings.Contains(e.logText(), "capped") {
		t.Fatalf("the cap was not logged: %s", e.logText())
	}
}

func TestWithoutACostInTheAnswerTheTablePricesTheUsage(t *testing.T) {
	e := withAI(t, true, true)
	e.fake.set(usage{model: "openai/gpt-6-luna", prompt: 3100, output: 500, cached: 2000, wrote: 100})
	e.want(e.generate(person), 200)
	// 1000 in + 500 out + 2000 cache read + 100 cache write on the table's line = 383 µUSD
	// (internal/ai TestCostUsesTheTablePerModelAndRoundsUp).
	if got := e.balance(); got != 1_000_000-383 {
		t.Fatalf("balance = %d, want %d", got, 1_000_000-383)
	}
	if model, amount, in, out := lastDebit(t, e); model != "openai/gpt-6-luna" || amount != -383 || in != 1000 || out != 500 {
		t.Fatalf("ledger says %s %d %d in %d out", model, amount, in, out)
	}
}

func TestACostInTheAnswerWinsEvenForAModelOutsideTheTable(t *testing.T) {
	e := withAI(t, true, true)
	e.fake.set(usage{model: "vendor/routed-elsewhere", prompt: 100, output: 100, cost: dollars(0.0004)})
	e.want(e.generate(person), 200)
	if model, amount, _, _ := lastDebit(t, e); model != "vendor/routed-elsewhere" || amount != -400 {
		t.Fatalf("ledger says %s %d, want the 400 µUSD the provider reported", model, amount)
	}
	// A cost that makes no sense (zero) is not trusted: the table prices it instead.
	e.fake.set(usage{model: "openai/gpt-6-luna", prompt: 100, output: 100, cost: dollars(0)})
	e.want(e.generate(person), 200)
	if _, amount, _, _ := lastDebit(t, e); amount != -60 { // 100*100 + 100*500 = 60 000 nano
		t.Fatalf("a zero cost charged %d, want the table's 60", amount)
	}
}

func TestProviderFailureReleasesTheHoldAndChargesNothing(t *testing.T) {
	e := withAI(t, true, true)
	e.fake.mu.Lock()
	e.fake.status = 500
	e.fake.mu.Unlock()
	e.want(e.generate(person), 502)
	if h := e.intq(`SELECT count(*) FROM workspace_ai_holds`); h != 0 {
		t.Fatalf("%d holds left after a failed call", h)
	}
	if got := e.balance(); got != 1_000_000 {
		t.Fatalf("balance = %d after a failed call", got)
	}
	e.fake.mu.Lock()
	e.fake.status = 429
	e.fake.mu.Unlock()
	e.want(e.generate(person), 429)
	e.fake.mu.Lock()
	e.fake.rejects[houseKey] = true
	e.fake.status = 0
	e.fake.mu.Unlock()
	r := e.want(e.generate(person), 502)
	if strings.Contains(string(r.body), houseKey) || strings.Contains(e.logText(), houseKey) {
		t.Fatal("the house key leaked")
	}
}

func TestAnExpiredHoldDoesNotBlockForever(t *testing.T) {
	e := withAI(t, true, true)
	e.status(person)
	e.exec(`INSERT INTO workspace_ai_holds (id, workspace_id, amount_micro, expires_at) VALUES ($1, $2, 3000000, now() - interval '1 minute')`, "00000000-0000-4000-8000-000000000001", e.srv.first)
	e.want(e.generate(person), 200)
}

func TestOwnKeyNeverComesBackAndIsSealedInTheDatabase(t *testing.T) {
	e := withAI(t, true, true)
	id := e.userID(person)

	// Hostile input: refused before anything keeps it, and never echoed.
	for _, bad := range []string{`"><script>alert(1)</script>sk-or-v1-XXXXXXXXXXXXXXXX`, "sk-or-v1-\r\nX-Evil: 1\r\n\r\n<b>html</b>", "sk-or-v1-short", strings.Repeat("A", 5000)} {
		r := e.saveKey(person, bad)
		if r.status != 400 && r.status != 413 {
			t.Fatalf("hostile key answered %d: %s", r.status, r.body)
		}
		if strings.Contains(string(r.body), "script") || strings.Contains(string(r.body), "XXXX") || strings.Contains(string(r.body), "Evil") {
			t.Fatalf("the refusal echoes the input: %s", r.body)
		}
	}
	if n := e.intq(`SELECT count(*) FROM ai_provider_keys`); n != 0 {
		t.Fatalf("a hostile key was stored")
	}

	var st aiStatus
	e.want(e.saveKey(person, ownKey), 200).json(t, &st)
	if !st.HasOwnKey || st.OwnKeyHint != "7a9z" {
		t.Fatalf("status = %+v", st)
	}
	// The provider was asked about the key once, to validate it.
	if len(e.fake.listKeys) != 1 || e.fake.listKeys[0] != ownKey {
		t.Fatalf("validation calls = %v", e.fake.listKeys)
	}

	// Every response the server can give about it, and the log, without the key.
	r := e.do("PUT", "/api/ai/key", person, map[string]string{"key": ownKey})
	mine := []resp{
		e.do("GET", "/api/ai/status", person, nil),
		e.do("GET", "/api/me", person, nil),
		e.do("GET", "/api/users", person, nil),
		e.do("GET", "/", "", nil),
		r,
		e.generate(person),
	}
	e.fake.mu.Lock()
	e.fake.rejects[ownKey] = true // the provider turns it down later: the error must not echo it
	e.fake.mu.Unlock()
	mine = append(mine, e.generate(person), e.do("GET", "/api/ai/status", person, nil))
	for i, m := range mine {
		for _, secret := range []string{ownKey, "OWNKEYOWNKEY"} {
			if strings.Contains(string(m.body), secret) {
				t.Fatalf("response %d carries the key: %s", i, m.body)
			}
		}
	}
	if mine[len(mine)-2].status != 400 {
		t.Fatalf("a key the provider rejects answered %d, want 400", mine[len(mine)-2].status)
	}
	if strings.Contains(e.logText(), "OWNKEYOWNKEY") || strings.Contains(e.logText(), ownKey) {
		t.Fatalf("the log carries the key: %s", e.logText())
	}

	// In the row: sealed, and it opens only with the secret key and for this person.
	var sealed []byte
	var hint string
	if err := e.pg.QueryRow(context.Background(), `SELECT ciphertext, hint FROM ai_provider_keys WHERE user_id = $1`, id).Scan(&sealed, &hint); err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(sealed, []byte(ownKey)) || bytes.Contains(sealed, []byte("OWNKEYOWNKEY")) || hint != "7a9z" {
		t.Fatalf("the row is not sealed: hint %q", hint)
	}
	secret, _ := ai.ParseSecretKey(secretHx)
	box, _ := ai.NewBox(secret)
	if got, err := box.Open(id, sealed); err != nil || got != ownKey {
		t.Fatalf("open with the secret key = %q, %v", got, err)
	}
	if _, err := box.Open(e.userID("outra@oute.pro"), sealed); err == nil {
		t.Fatal("the key opened for another person")
	}
	var wrongSecret [32]byte
	other, _ := ai.NewBox(wrongSecret[:])
	if _, err := other.Open(id, sealed); err == nil {
		t.Fatal("the key opened with another secret")
	}
}

func TestKeyTheProviderRejectsIsNotSaved(t *testing.T) {
	e := withAI(t, true, true)
	e.fake.mu.Lock()
	e.fake.rejects[ownKey] = true
	e.fake.mu.Unlock()
	r := e.want(e.saveKey(person, ownKey), 400)
	if strings.Contains(string(r.body), ownKey) {
		t.Fatal("the refusal echoes the key")
	}
	if n := e.intq(`SELECT count(*) FROM ai_provider_keys`); n != 0 {
		t.Fatalf("a rejected key was stored")
	}
}

func TestKeyThatDoesNotOpenIsNotReplacedByTheCredit(t *testing.T) {
	e := withAI(t, true, true)
	id := e.userID(person)
	var wrong [32]byte
	other, _ := ai.NewBox(wrong[:])
	sealed, _ := other.Seal(id, ownKey)
	e.exec(`INSERT INTO ai_provider_keys (user_id, provider, ciphertext, hint) VALUES ($1, 'openrouter', $2, '7a9z')`, id, sealed)
	e.exec(`INSERT INTO ai_user_choice (user_id, provider) VALUES ($1, 'openrouter')`, id)
	r := e.want(e.generate(person), 409)
	if !strings.Contains(string(r.body), "key_unreadable") {
		t.Fatalf("body = %s", r.body)
	}
	if n := len(e.fake.messageKeys()); n != 0 {
		t.Fatal("the house key paid for a call the person meant to pay")
	}
}

func TestWithoutSecretKeyThereIsNoOwnKeyField(t *testing.T) {
	e := withAI(t, true, false)
	if st := e.status(person); st.OwnKeyAvailable || !st.CreditEnabled || st.BalanceMicro != 1_000_000 {
		t.Fatalf("status = %+v", st)
	}
	e.want(e.saveKey(person, ownKey), 501)
	if n := e.intq(`SELECT count(*) FROM ai_provider_keys`); n != 0 {
		t.Fatal("a key was stored without a secret key")
	}
	e.want(e.generate(person), 200)
}

func TestWithoutHouseKeyThereIsNoCreditButOwnKeyWorks(t *testing.T) {
	e := withAI(t, false, true)
	st := e.status(person)
	if st.CreditEnabled || st.BalanceMicro != 0 || !st.OwnKeyAvailable || !st.Enabled {
		t.Fatalf("status = %+v", st)
	}
	if n := e.intq(`SELECT count(*) FROM workspace_ai_entries`); n != 0 {
		t.Fatal("credit was granted without a house key")
	}
	e.want(e.generate(person), 501)
	e.want(e.saveKey(person, ownKey), 200)
	e.want(e.generate(person), 200)
	var me struct{ Features struct{ AI bool } }
	e.want(e.do("GET", "/api/me", person, nil), 200).json(t, &me)
	if !me.Features.AI {
		t.Fatal("/api/me says AI is off though an own key works")
	}
}

func TestWithoutAnyKeyAIIsOff(t *testing.T) {
	e := withAI(t, false, false)
	e.want(e.generate(person), 501)
	if st := e.status(person); st.Enabled {
		t.Fatalf("status = %+v", st)
	}
	var me struct{ Features struct{ AI bool } }
	e.want(e.do("GET", "/api/me", person, nil), 200).json(t, &me)
	if me.Features.AI {
		t.Fatal("AI shows as on with no way to pay")
	}
}

// The members of a workspace share one balance; another workspace has its own.
func TestTheMembersOfAWorkspaceShareItsCredit(t *testing.T) {
	e := withAI(t, true, true)
	const other = "outra@oute.pro"
	e.want(e.generate(person), 200)
	if got := e.status(other).BalanceMicro; got != 1_000_000-1_230 {
		t.Fatalf("a colleague sees %d, want what the first call left", got)
	}
	e.want(e.generate(other), 200)
	if got := e.status(person).BalanceMicro; got != 1_000_000-2*1_230 {
		t.Fatalf("after both, %d", got)
	}
	// The ledger says who asked for each.
	if n := e.intq(`SELECT count(DISTINCT user_id) FROM workspace_ai_entries WHERE kind = 'debit'`); n != 2 {
		t.Fatalf("%d people in the ledger, want 2", n)
	}

	// The same person in a workspace of their own spends that one's credit, and only it.
	b := e.workspaceOf("vizinho", person)
	st := e.wsStatus("vizinho", person)
	if st.BalanceMicro != 1_000_000 {
		t.Fatalf("the neighbour starts with %d", st.BalanceMicro)
	}
	e.want(e.do("POST", "/api/w/vizinho/ai/text-to-diagram", person, map[string]string{"prompt": "fluxo de login"}), 200)
	if n := e.intq(`SELECT balance_micro FROM workspace_ai_balances WHERE workspace_id = $1`, b); n != 1_000_000-1_230 {
		t.Fatalf("the neighbour has %d left", n)
	}
	if got := e.balance(); got != 1_000_000-2*1_230 {
		t.Fatalf("a call of the neighbour changed the first workspace: %d", got)
	}
	// Out of credit in one, the other still works.
	e.exec(`UPDATE workspace_ai_balances SET balance_micro = 0 WHERE workspace_id = $1`, b)
	e.want(e.do("POST", "/api/w/vizinho/ai/text-to-diagram", person, map[string]string{"prompt": "fluxo de login"}), 402)
	e.want(e.generate(person), 200)
}

// workspaceOf makes a second workspace, active and owned by the person, and returns its id.
func (e *aiEnv) workspaceOf(slug, email string) string {
	e.t.Helper()
	id := "00000000-0000-4000-8000-0000000000b2"
	e.exec(`INSERT INTO workspaces (id, slug, name) VALUES ($1, $2, $2)`, id, slug)
	e.exec(`INSERT INTO memberships (workspace_id, user_id, role) VALUES ($1, $2, 'owner')`, id, e.userID(email))
	e.srv.forgetUsers()
	return id
}

func (e *aiEnv) wsStatus(slug, email string) (st aiStatusView) {
	e.t.Helper()
	e.want(e.do("GET", "/api/w/"+slug+"/ai/status", email, nil), 200).json(e.t, &st)
	return st
}

// Members of one workspace asking at the same time, with balance for one call: one passes.
func TestMembersAtOnceDoNotSpendTheSameBalanceTwice(t *testing.T) {
	e := withAI(t, true, true)
	people := []string{person, "outra@oute.pro", "terceira@oute.pro", "quarta@oute.pro"}
	for _, p := range people {
		e.status(p)
	}
	if n := e.intq(`SELECT count(*) FROM workspace_ai_entries WHERE kind = 'grant'`); n != 1 {
		t.Fatalf("%d grants for one workspace", n)
	}
	e.exec(`UPDATE workspace_ai_balances SET balance_micro = 14000`) // covers the hold of one call, not of two
	e.fake.entered = make(chan struct{}, 8)
	e.fake.hold = make(chan struct{})
	codes := make(chan int, len(people))
	for _, p := range people {
		go func() { codes <- e.generate(p).status }()
	}
	<-e.fake.entered
	for i := 0; i < len(people)-1; i++ {
		select {
		case c := <-codes:
			if c != 402 {
				t.Errorf("a colleague's call answered %d while another ran, want 402", c)
			}
		case <-time.After(5 * time.Second):
			close(e.fake.hold)
			t.Fatal("calls beyond the balance were not refused while another ran")
		}
	}
	close(e.fake.hold)
	if c := <-codes; c != 200 {
		t.Fatalf("the call that was running answered %d", c)
	}
	if got := e.balance(); got != 14_000-1_230 {
		t.Fatalf("balance = %d", got)
	}
}

// Creating a workspace, spending its credit, deleting it and creating another is not a way
// to more credit, and neither is owning more than one: an account gets the credit once, ever.
func TestAnAccountDoesNotFarmCreditByRecreatingWorkspaces(t *testing.T) {
	e := withAI(t, true, true)
	e.srv.cfg.Signup, e.srv.cfg.MaxWorkspaces = "open", 2
	const farmer = "Fazenda@oute.pro"
	granted := int64(0)
	for i := 0; i < 5; i++ {
		e.srv.spaceLimit = newLimiter(workspacesPerMinute, workspacesBurst)
		slug := fmt.Sprintf("safra-%d", i)
		// Another way of writing the address is the same account.
		who := []string{farmer, strings.ToLower(farmer), " " + strings.ToUpper(farmer)}[i%3]
		e.want(e.do("POST", "/api/workspaces", who, map[string]string{"name": "Safra", "slug": slug}), 201)
		granted += e.wsStatus(slug, who).BalanceMicro
		if i == 2 {
			// Deleting the account and coming back as a new person does not start over.
			e.exec(`DELETE FROM users WHERE lower(email) = lower($1)`, farmer)
		}
		e.exec(`DELETE FROM workspaces WHERE slug = $1`, slug)
		e.srv.forgetUsers()
	}
	if granted != 1_000_000 {
		t.Fatalf("five workspaces of one account got %d, want the credit of 1", granted)
	}
	// Without credit, the call is refused and nothing reaches the provider.
	e.srv.spaceLimit = newLimiter(workspacesPerMinute, workspacesBurst)
	e.want(e.do("POST", "/api/workspaces", farmer, map[string]string{"name": "Safra", "slug": "safra-9"}), 201)
	e.want(e.do("POST", "/api/w/safra-9/ai/text-to-diagram", farmer, map[string]string{"prompt": "fluxo de login"}), 402)
	if n := len(e.fake.messageKeys()); n != 0 {
		t.Fatalf("the provider was called %d times", n)
	}
	// Somebody else is not affected, and no address is written down.
	e.want(e.do("POST", "/api/workspaces", "honesta@oute.pro", map[string]string{"name": "Roça", "slug": "roca"}), 201)
	if got := e.wsStatus("roca", "honesta@oute.pro").BalanceMicro; got != 1_000_000 {
		t.Fatalf("another account got %d", got)
	}
	if n := e.intq(`SELECT count(*) FROM ai_grant_accounts WHERE length(account_key) <> 32 OR encode(account_key, 'escape') ILIKE '%fazenda%'`); n != 0 {
		t.Fatal("the account key is not a hash")
	}
}

// The workspace the migration made has a creator whose account was never marked: the credit
// of that account is there, and a second workspace gets none, nor does a third.
func TestTheCreatorOfTheFirstWorkspaceHasNoOtherCredit(t *testing.T) {
	e := withAI(t, true, true)
	e.want(e.do("GET", "/api/me", admin, nil), 200) // signup closed: a member of the first one
	e.srv.cfg.Signup, e.srv.cfg.MaxWorkspaces = "open", 5
	e.exec(`UPDATE workspaces SET created_by = (SELECT id FROM users WHERE email = $1)`, admin)
	if n := e.intq(`SELECT count(*) FROM ai_grant_accounts`); n != 0 {
		t.Fatalf("%d accounts marked, want none before", n)
	}
	for _, slug := range []string{"segundo", "terceiro"} {
		e.want(e.do("POST", "/api/workspaces", admin, map[string]string{"name": "Outro", "slug": slug}), 201)
		if got := e.wsStatus(slug, admin).BalanceMicro; got != 0 {
			t.Errorf("%s got %d, want no credit", slug, got)
		}
	}
	if got := e.status(admin).BalanceMicro; got != 1_000_000 {
		t.Errorf("the first workspace has %d, want its credit", got)
	}
}

// A call that fails gives the hold back at once, in the workspace it was taken from.
func TestAFailedCallGivesTheHoldBack(t *testing.T) {
	e := withAI(t, true, true)
	e.fake.mu.Lock()
	e.fake.status = 500
	e.fake.mu.Unlock()
	e.want(e.generate(person), 502)
	if n := e.intq(`SELECT count(*) FROM workspace_ai_holds`); n != 0 {
		t.Fatalf("%d holds left", n)
	}
}

func TestLedgerEntriesDoNotChange(t *testing.T) {
	e := withAI(t, true, true)
	e.want(e.generate(person), 200)
	for _, sql := range []string{
		`UPDATE workspace_ai_entries SET amount_micro = amount_micro + 1`,
		`UPDATE workspace_ai_entries SET user_id = NULL`,
		`DELETE FROM workspace_ai_entries`,
	} {
		if _, err := e.pg.Exec(context.Background(), sql); err == nil {
			t.Errorf("the ledger accepted: %s", sql)
		}
	}
	// A person who leaves is no longer named; what the workspace spent stays on its account.
	e.exec(`DELETE FROM users WHERE email = $1`, person)
	if n := e.intq(`SELECT count(*) FROM workspace_ai_entries WHERE kind = 'debit' AND user_id IS NULL`); n != 1 {
		t.Fatalf("%d debits without a name, want 1", n)
	}
	if got := e.balance(); got != 1_000_000-1_230 {
		t.Fatalf("balance = %d", got)
	}
	// A workspace that goes takes its ledger along.
	b := e.workspaceOf("vizinho", "outra@oute.pro")
	e.wsStatus("vizinho", "outra@oute.pro")
	e.exec(`DELETE FROM workspaces WHERE id = $1`, b)
	if n := e.intq(`SELECT count(*) FROM workspace_ai_entries WHERE workspace_id = $1`, b); n != 0 {
		t.Fatalf("%d entries left of a deleted workspace", n)
	}
}

func TestHostilePromptsAreStillLimited(t *testing.T) {
	e := withAI(t, true, true)
	e.want(e.do("POST", "/api/ai/text-to-diagram", person, map[string]string{"prompt": "ab"}), 400)
	e.want(e.do("POST", "/api/ai/text-to-diagram", person, map[string]string{"prompt": strings.Repeat("x", 4001)}), 400)
	e.want(e.do("POST", "/api/ai/text-to-diagram", person, []byte("{")), 400)
	if n := len(e.fake.messageKeys()); n != 0 {
		t.Fatal("a refused prompt reached the provider")
	}
}
