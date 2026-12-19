package server

import (
	"bytes"
	"context"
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
	houseKey = "sk-ant-house-HOUSEHOUSEHOUSEHOUSE0000"
	ownKey   = "sk-ant-api03-OWNKEYOWNKEYOWNKEYOWN7a9z"
	secretHx = "0f0e0d0c0b0a09080706050403020100ffeeddccbbaa99887766554433221100"
	person   = "ana@oute.pro"
)

// usage is what the simulated provider reports for one answer.
type usage struct {
	model                                 string
	input, output, cacheRead, cacheCreate int64
	iterations                            string // raw JSON array, optional
}

// fakeClaude stands in for the provider: it records which key each call carried and
// answers with the usage it is told to.
type fakeClaude struct {
	srv *httptest.Server

	mu       sync.Mutex
	keys     []string // credential of every message call, in order
	listKeys []string // credential of every model listing (the check at save time)
	use      usage
	status   int             // non-zero: fail every message call with it
	rejects  map[string]bool // keys that answer 401
	entered  chan struct{}   // when set, a message call announces itself here...
	hold     chan struct{}   // ...and waits for this to close
	n        int
}

func newFakeClaude(t *testing.T) *fakeClaude {
	f := &fakeClaude{use: usage{model: "claude-opus-5-5", input: 1000, output: 500, cacheRead: 2000, cacheCreate: 100}, rejects: map[string]bool{}}
	f.srv = httptest.NewServer(http.HandlerFunc(f.serve))
	t.Cleanup(f.srv.Close)
	return f
}

func (f *fakeClaude) serve(w http.ResponseWriter, r *http.Request) {
	key := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	f.mu.Lock()
	rejected := f.rejects[key]
	use, status, entered, hold := f.use, f.status, f.entered, f.hold
	f.n++
	n := f.n
	if strings.HasSuffix(r.URL.Path, "/models") {
		f.listKeys = append(f.listKeys, key)
	} else {
		f.keys = append(f.keys, key)
	}
	f.mu.Unlock()
	w.Header().Set("Content-Type", "application/json")
	if rejected {
		w.WriteHeader(http.StatusUnauthorized)
		fmt.Fprint(w, `{"type":"error","error":{"type":"authentication_error","message":"invalid credential"}}`)
		return
	}
	if strings.HasSuffix(r.URL.Path, "/models") {
		fmt.Fprint(w, `{"data":[{"id":"claude-opus-5-5","type":"model","display_name":"x","created_at":"2026-01-01T00:00:00Z"}],"has_more":false,"first_id":"a","last_id":"a"}`)
		return
	}
	if entered != nil {
		entered <- struct{}{}
		<-hold
	}
	if status != 0 {
		w.WriteHeader(status)
		fmt.Fprint(w, `{"type":"error","error":{"type":"api_error","message":"boom"}}`)
		return
	}
	iter := ""
	if use.iterations != "" {
		iter = `,"iterations":` + use.iterations
	}
	fmt.Fprintf(w, `{"id":"msg_%d","type":"message","role":"assistant","model":%q,"stop_reason":"end_turn",
		"content":[{"type":"text","text":"flowchart LR\n  a --> b"}],
		"usage":{"input_tokens":%d,"output_tokens":%d,"cache_read_input_tokens":%d,"cache_creation_input_tokens":%d%s}}`,
		n, use.model, use.input, use.output, use.cacheRead, use.cacheCreate, iter)
}

func (f *fakeClaude) set(u usage) {
	f.mu.Lock()
	f.use = u
	f.mu.Unlock()
}

func (f *fakeClaude) messageKeys() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.keys...)
}

// aiEnv is a server wired to the simulated provider.
type aiEnv struct {
	*env
	fake *fakeClaude
	logs *bytes.Buffer
	pg   *pgx.Conn
}

// withAI puts the AI door in front of the simulated provider. house says whether the
// server has the house key; secret, whether it has DRAW_SECRET_KEY.
func withAI(t *testing.T, house, secret bool) *aiEnv {
	t.Helper()
	e := setup(t)
	f := newFakeClaude(t)
	logs := &bytes.Buffer{}
	e.srv.log = slog.New(slog.NewTextHandler(&syncWriter{w: logs}, nil))
	cfg := ai.Config{Model: "claude-opus-5-5", BaseURL: f.srv.URL, HTTP: http.DefaultClient}
	if house {
		cfg.PlatformKey = houseKey
	}
	if secret {
		k, _ := ai.ParseSecretKey(secretHx)
		cfg.Box, _ = ai.NewBox(k)
	}
	e.srv.ai = ai.New(cfg, e.srv.store, e.srv.log)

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
	t.Cleanup(func() { conn.Close(context.Background()) })
	return &aiEnv{env: e, fake: f, logs: logs, pg: conn}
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
	OwnKeyAvailable bool   `json:"ownKeyAvailable"`
	HasOwnKey       bool   `json:"hasOwnKey"`
	OwnKeyHint      string `json:"ownKeyHint"`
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

func (e *aiEnv) balance(email string) int64 {
	return e.intq(`SELECT balance_micro FROM ai_credit_balances WHERE user_id = $1`, e.userID(email))
}

func (e *aiEnv) saveKey(email, key string) resp {
	return e.do("PUT", "/api/ai/key", email, map[string]string{"key": key})
}

func TestNewPersonSeesThreeDollarsAndAGenerationDebitsItsCost(t *testing.T) {
	e := withAI(t, true, true)
	// The account exists before anyone looks at the credit: the grant is for everyone.
	id := e.userID(person)
	if got := e.status(person); got.BalanceMicro != 3_000_000 || !got.Enabled || !got.CreditEnabled {
		t.Fatalf("status = %+v, want 3,00 dólares", got)
	}
	// Looking again does not credit again.
	if got := e.status(person).BalanceMicro; got != 3_000_000 {
		t.Fatalf("second look: %d", got)
	}

	var out map[string]string
	e.want(e.generate(person), 200).json(t, &out)
	if !strings.HasPrefix(out["mermaid"], "flowchart") {
		t.Fatalf("answer = %v", out)
	}
	// 1000 in + 500 out + 2000 cache read + 100 cache write on claude-opus-5-5 = 19 125 µUSD
	// (internal/ai TestCostUsesTheTablePerModelAndRoundsUp).
	if got := e.status(person).BalanceMicro; got != 3_000_000-19_125 {
		t.Fatalf("balance after one generation = %d, want %d", got, 3_000_000-19_125)
	}
	if keys := e.fake.messageKeys(); len(keys) != 1 || keys[0] != houseKey {
		t.Fatalf("keys used = %v, want the house key", keys)
	}
	var kind, resp, model string
	var amount, in, out2, cr, cw int64
	err := e.pg.QueryRow(context.Background(), `SELECT kind, amount_micro, response_id, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens
		FROM ai_credit_entries WHERE user_id = $1 AND kind = 'debit'`, id).Scan(&kind, &amount, &resp, &model, &in, &out2, &cr, &cw)
	if err != nil {
		t.Fatal(err)
	}
	if amount != -19_125 || resp != "msg_1" || model != "claude-opus-5-5" || in != 1000 || out2 != 500 || cr != 2000 || cw != 100 {
		t.Fatalf("debit = %d %s %s %d %d %d %d", amount, resp, model, in, out2, cr, cw)
	}
	if n := e.intq(`SELECT count(*) FROM ai_credit_entries WHERE user_id = $1`, id); n != 2 {
		t.Fatalf("%d entries, want the grant and one debit", n)
	}
}

func TestPersonWhoAlreadyHadAnAccountGetsTheCreditToo(t *testing.T) {
	e := withAI(t, true, true)
	// An account from before the credit existed: the user row is there, the AI tables
	// have nothing of it. The first look gives the credit, once.
	e.userID(person)
	if n := e.intq(`SELECT count(*) FROM ai_credit_entries`) + e.intq(`SELECT count(*) FROM ai_credit_balances`); n != 0 {
		t.Fatalf("%d AI rows before the first look", n)
	}
	if got := e.status(person).BalanceMicro; got != 3_000_000 {
		t.Fatalf("balance = %d, want 3 000 000", got)
	}
	if n := e.intq(`SELECT count(*) FROM ai_credit_entries WHERE kind = 'grant'`); n != 1 {
		t.Fatalf("%d grants", n)
	}
}

func TestOutOfCreditAnswers402AndOwnKeyGeneratesWithoutDebit(t *testing.T) {
	e := withAI(t, true, true)
	e.status(person)
	e.exec(`UPDATE ai_credit_balances SET balance_micro = 0`)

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
	entries := e.intq(`SELECT count(*) FROM ai_credit_entries`)
	e.want(e.generate(person), 200)
	if keys := e.fake.messageKeys(); len(keys) != 1 || keys[0] != ownKey {
		t.Fatalf("keys used = %v, want the person's own", keys)
	}
	if got := e.balance(person); got != 0 {
		t.Fatalf("balance = %d after an own-key call, want 0", got)
	}
	if n := e.intq(`SELECT count(*) FROM ai_credit_entries`); n != entries {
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
	if got := e.status(person).BalanceMicro; got != 3_000_000 {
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
	e.exec(`UPDATE ai_credit_balances SET balance_micro = 20000`)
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
	if got := e.balance(person); got != 20_000-19_125 {
		t.Fatalf("balance = %d, want %d", got, 20_000-19_125)
	}
	if h := e.intq(`SELECT count(*) FROM ai_credit_holds`); h != 0 {
		t.Fatalf("%d holds left behind", h)
	}
}

func TestLastCallMayLeaveBalanceNegativeAndNoneStartsAfterIt(t *testing.T) {
	e := withAI(t, true, true)
	e.status(person)
	e.exec(`UPDATE ai_credit_balances SET balance_micro = 10000`) // less than the 19 125 the call costs
	e.want(e.generate(person), 200)
	if got := e.balance(person); got != 10_000-19_125 {
		t.Fatalf("balance = %d, want %d", got, 10_000-19_125)
	}
	e.want(e.generate(person), 402)
	if got := len(e.fake.messageKeys()); got != 1 {
		t.Fatalf("the provider got %d calls, want 1", got)
	}
}

func TestModelOutsideThePriceTableIsRefusedAndChargedTheReservedCeiling(t *testing.T) {
	e := withAI(t, true, true)
	e.fake.set(usage{model: "claude-mystery-9", input: 100, output: 100})
	// The house key pays the provider for every one of these calls, so each one costs the
	// person the ceiling reserved for it: the credit runs out, and then the 402 comes.
	calls := 0
	e.status(person)
	for ; calls < 10; calls++ {
		before := e.balance(person)
		r := e.generate(person)
		if r.status == 402 {
			break
		}
		if r.status != 502 {
			t.Fatalf("call %d answered %d, want 502", calls, r.status)
		}
		step := before - e.balance(person)
		if step <= 0 {
			t.Fatalf("call %d with an unpriced model charged %d: the house paid for it", calls, step)
		}
	}
	if calls < 2 || calls > 4 {
		t.Fatalf("%d unpriced calls before the 402, want 2 to 4 (the ceiling is about a third of the credit)", calls)
	}
	if got := len(e.fake.messageKeys()); got != calls {
		t.Fatalf("the provider got %d calls, want %d", got, calls)
	}
	if n := e.intq(`SELECT count(*) FROM ai_credit_entries WHERE kind = 'debit' AND model = 'claude-mystery-9' AND amount_micro < 0`); n != int64(calls) {
		t.Fatalf("%d debits, want %d", n, calls)
	}
	if h := e.intq(`SELECT count(*) FROM ai_credit_holds`); h != 0 {
		t.Fatalf("%d holds left", h)
	}
	if !strings.Contains(e.logText(), "claude-mystery-9") || !strings.Contains(e.logText(), "not priced") {
		t.Fatalf("the refusal was not logged: %s", e.logText())
	}
}

func TestOwnKeyCallNeverTouchesTheLedgerNotEvenWithAnUnpricedModel(t *testing.T) {
	e := withAI(t, true, true)
	e.want(e.saveKey(person, ownKey), 200)
	e.status(person)
	entries := e.intq(`SELECT count(*) FROM ai_credit_entries`)
	for _, model := range []string{"claude-opus-5-5", "claude-mystery-9"} {
		e.fake.set(usage{model: model, input: 1000, output: 500})
		e.want(e.generate(person), 200)
	}
	if n := e.intq(`SELECT count(*) FROM ai_credit_entries WHERE kind = 'debit'`); n != 0 {
		t.Fatalf("%d debits for calls on the person's own key", n)
	}
	if n := e.intq(`SELECT count(*) FROM ai_credit_entries`); n != entries {
		t.Fatal("an own-key call wrote to the ledger")
	}
	if got := e.balance(person); got != 3_000_000 {
		t.Fatalf("balance = %d", got)
	}
	if h := e.intq(`SELECT count(*) FROM ai_credit_holds`); h != 0 {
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
		if err := e.pg.QueryRow(context.Background(), `SELECT ciphertext FROM ai_user_keys WHERE user_id = $1`, id).Scan(&b); err != nil {
			t.Fatal(err)
		}
		return b
	}
	a, b := seal(), seal()
	if bytes.Equal(a, b) {
		t.Fatal("the same key sealed twice gives the same bytes: the nonce repeats")
	}
}

func TestFallbackIsPricedByTheModelThatAnswered(t *testing.T) {
	e := withAI(t, true, true)
	e.fake.set(usage{model: "claude-opus-5-5", input: 100, output: 200, iterations: `[
		{"type":"message","model":"claude-opus-5-5","input_tokens":100,"output_tokens":0,"cache_read_input_tokens":0,"cache_creation_input_tokens":0},
		{"type":"fallback_message","model":"claude-sonnet-5-5","input_tokens":100,"output_tokens":200,"cache_read_input_tokens":0,"cache_creation_input_tokens":0}]`})
	e.want(e.generate(person), 200)
	// 100*5000 (opus, declined) + 100*3000 + 200*15000 (sonnet) = 3 800 000 nano = 3 800 µUSD.
	if got := e.balance(person); got != 3_000_000-3_800 {
		t.Fatalf("balance = %d, want %d", got, 3_000_000-3_800)
	}
	var model string
	var in int64
	if err := e.pg.QueryRow(context.Background(), `SELECT model, input_tokens FROM ai_credit_entries WHERE kind = 'debit'`).Scan(&model, &in); err != nil {
		t.Fatal(err)
	}
	if model != "claude-sonnet-5-5" || in != 200 {
		t.Fatalf("ledger says model %s, %d input tokens", model, in)
	}
}

func TestProviderFailureReleasesTheHoldAndChargesNothing(t *testing.T) {
	e := withAI(t, true, true)
	e.fake.mu.Lock()
	e.fake.status = 500
	e.fake.mu.Unlock()
	e.want(e.generate(person), 502)
	if h := e.intq(`SELECT count(*) FROM ai_credit_holds`); h != 0 {
		t.Fatalf("%d holds left after a failed call", h)
	}
	if got := e.balance(person); got != 3_000_000 {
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
	id := e.userID(person)
	e.status(person)
	e.exec(`INSERT INTO ai_credit_holds (id, user_id, amount_micro, expires_at) VALUES ($1, $2, 3000000, now() - interval '1 minute')`, "00000000-0000-4000-8000-000000000001", id)
	e.want(e.generate(person), 200)
}

func TestOwnKeyNeverComesBackAndIsSealedInTheDatabase(t *testing.T) {
	e := withAI(t, true, true)
	id := e.userID(person)

	// Hostile input: refused before anything keeps it, and never echoed.
	for _, bad := range []string{`"><script>alert(1)</script>sk-ant-api03-XXXXXXXXXXXXXXXX`, "sk-ant-api03-\r\nX-Evil: 1\r\n\r\n<b>html</b>", "sk-ant-short", strings.Repeat("A", 5000)} {
		r := e.saveKey(person, bad)
		if r.status != 400 && r.status != 413 {
			t.Fatalf("hostile key answered %d: %s", r.status, r.body)
		}
		if strings.Contains(string(r.body), "script") || strings.Contains(string(r.body), "XXXX") || strings.Contains(string(r.body), "Evil") {
			t.Fatalf("the refusal echoes the input: %s", r.body)
		}
	}
	if n := e.intq(`SELECT count(*) FROM ai_user_keys`); n != 0 {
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
	if err := e.pg.QueryRow(context.Background(), `SELECT ciphertext, hint FROM ai_user_keys WHERE user_id = $1`, id).Scan(&sealed, &hint); err != nil {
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
	if n := e.intq(`SELECT count(*) FROM ai_user_keys`); n != 0 {
		t.Fatalf("a rejected key was stored")
	}
}

func TestKeyThatDoesNotOpenIsNotReplacedByTheCredit(t *testing.T) {
	e := withAI(t, true, true)
	id := e.userID(person)
	var wrong [32]byte
	other, _ := ai.NewBox(wrong[:])
	sealed, _ := other.Seal(id, ownKey)
	e.exec(`INSERT INTO ai_user_keys (user_id, ciphertext, hint) VALUES ($1, $2, '7a9z')`, id, sealed)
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
	if st := e.status(person); st.OwnKeyAvailable || !st.CreditEnabled || st.BalanceMicro != 3_000_000 {
		t.Fatalf("status = %+v", st)
	}
	e.want(e.saveKey(person, ownKey), 501)
	if n := e.intq(`SELECT count(*) FROM ai_user_keys`); n != 0 {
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
	if n := e.intq(`SELECT count(*) FROM ai_credit_entries`); n != 0 {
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

func TestCreditIsPerPerson(t *testing.T) {
	e := withAI(t, true, true)
	e.want(e.generate(person), 200)
	if got := e.status("outra@oute.pro").BalanceMicro; got != 3_000_000 {
		t.Fatalf("another person's balance = %d", got)
	}
}

func TestLedgerEntriesDoNotChange(t *testing.T) {
	e := withAI(t, true, true)
	e.want(e.generate(person), 200)
	if _, err := e.pg.Exec(context.Background(), `UPDATE ai_credit_entries SET amount_micro = amount_micro + 1`); err == nil {
		t.Fatal("an entry was updated")
	}
	if _, err := e.pg.Exec(context.Background(), `DELETE FROM ai_credit_entries`); err == nil {
		t.Fatal("an entry was deleted")
	}
	// A person who leaves takes their entries with them, and that still works.
	e.exec(`DELETE FROM users WHERE email = $1`, person)
	if n := e.intq(`SELECT count(*) FROM ai_credit_entries`); n != 0 {
		t.Fatalf("%d entries left of a deleted person", n)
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
