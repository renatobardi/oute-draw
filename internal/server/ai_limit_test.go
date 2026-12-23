package server

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/renatobardi/oute-draw/internal/ai"
	"github.com/renatobardi/oute-draw/internal/dsl"
	"github.com/renatobardi/oute-draw/internal/store"
)

// withDailyLimit is withAI with a limit, in micro-dollars, for what the house pays in a day.
func withDailyLimit(t *testing.T, limit int64) *aiEnv {
	t.Helper()
	e := withAI(t, true, true)
	k, _ := ai.ParseSecretKey(secretHx)
	box, _ := ai.NewBox(k)
	e.srv.ai = ai.New(ai.Config{Model: "openai/gpt-6-luna", VisionModel: "openai/gpt-6-luna", PlatformKey: houseKey, Box: box,
		DailyLimitMicro: limit, BaseURL: e.fake.srv.URL, HTTP: http.DefaultClient}, e.srv.store, e.srv.log)
	return e
}

func (e *aiEnv) generateIn(slug, email string) resp {
	return e.do("POST", "/api/w/"+slug+"/ai/text-to-diagram", email, map[string]string{"prompt": "fluxo de login"})
}

// What every workspace spent today adds up. Over the limit the call is refused before the
// provider and before the balance, for everybody but who has a key of their own.
func TestTheDailyLimitOfTheHouseKey(t *testing.T) {
	const neighbour = "vizinha@oute.pro"
	e := withDailyLimit(t, 50_000)
	b := e.workspaceOf("vizinho", neighbour)
	e.status(person)
	e.wsStatus("vizinho", neighbour)
	// Yesterday does not count, nor a grant, nor a hold that expired.
	e.exec(`INSERT INTO workspace_ai_entries (id, workspace_id, kind, amount_micro, created_at)
		VALUES (gen_random_uuid(), $1, 'debit', -900000, date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' - interval '1 second')`, b)
	e.exec(`INSERT INTO workspace_ai_holds (id, workspace_id, amount_micro, expires_at) VALUES (gen_random_uuid(), $1, 900000, now() - interval '1 second')`, b)
	e.want(e.generate(person), 200)
	e.want(e.generateIn("vizinho", neighbour), 200)

	// Now the neighbour's day is what stops the first workspace, which has spent almost nothing.
	e.exec(`INSERT INTO workspace_ai_entries (id, workspace_id, kind, amount_micro) VALUES (gen_random_uuid(), $1, 'debit', -45000)`, b)
	before, calls := e.balance(), len(e.fake.messageKeys())
	for range 3 {
		r := e.want(e.generate(person), 503)
		var body map[string]string
		r.json(t, &body)
		if body["code"] != "ai_daily_limit" || r.header.Get("Retry-After") == "" {
			t.Fatalf("refusal = %v, Retry-After %q", body, r.header.Get("Retry-After"))
		}
	}
	if e.balance() != before || len(e.fake.messageKeys()) != calls {
		t.Fatalf("a refused call reached the balance (%d, was %d) or the provider", e.balance(), before)
	}
	if h := e.intq(`SELECT count(*) FROM workspace_ai_holds WHERE expires_at > now()`); h != 0 {
		t.Fatalf("%d holds left by refused calls", h)
	}
	if n := strings.Count(e.logText(), "teto de gasto diário"); n != 1 {
		t.Fatalf("the limit was logged %d times, want once", n)
	}
	// A person's own key is their own money.
	e.want(e.saveKey(person, ownKey), 200)
	e.want(e.generate(person), 200)
	if keys := e.fake.messageKeys(); keys[len(keys)-1] != ownKey {
		t.Fatal("the call did not go out on the person's key")
	}
}

// Calls at the same time, in different workspaces, count each other: with room for two, two pass.
func TestTheDailyLimitHoldsForCallsAtOnce(t *testing.T) {
	const neighbour = "vizinha@oute.pro"
	e := withDailyLimit(t, 20_000) // each of these calls holds about 9 000
	e.workspaceOf("vizinho", neighbour)
	e.status(person)
	e.wsStatus("vizinho", neighbour)
	e.fake.entered = make(chan struct{}, 16)
	e.fake.hold = make(chan struct{})
	const each = 6
	codes := make(chan int, 2*each)
	for range each {
		go func() { codes <- e.generate(person).status }()
		go func() { codes <- e.generateIn("vizinho", neighbour).status }()
	}
	for range 2*each - 2 {
		select {
		case c := <-codes:
			if c != 503 {
				t.Errorf("a call over the limit answered %d, want 503", c)
			}
		case <-time.After(10 * time.Second):
			close(e.fake.hold)
			t.Fatal("more than two calls passed, or the refused ones did not answer")
		}
	}
	close(e.fake.hold)
	for range 2 {
		if c := <-codes; c != 200 {
			t.Errorf("a call within the limit answered %d", c)
		}
	}
	if n := len(e.fake.messageKeys()); n != 2 {
		t.Fatalf("the provider got %d calls, want 2", n)
	}
}

// A call that costs the house more than its hold is charged the hold, and the day counts all
// of it: the next one is refused, so the house pays at most the limit and the excess of the
// calls that were running.
func TestACostAboveTheHoldCountsWholeInTheDay(t *testing.T) {
	e := withDailyLimit(t, 1_000_000)
	e.fake.set(usage{model: "openai/gpt-6-luna", prompt: 100, output: 100, cost: dollars(1.5)})
	e.want(e.generate(person), 200)
	_, amount, _, _ := lastDebit(t, e)
	if amount < -20_000 {
		t.Fatalf("the workspace was charged %d, above the hold", amount)
	}
	if n := e.intq(`SELECT house_cost_micro FROM workspace_ai_entries WHERE kind = 'debit'`); n != 1_500_000 {
		t.Fatalf("the ledger says the house paid %d, want 1 500 000", n)
	}
	e.want(e.generate(person), 503)
	if n := len(e.fake.messageKeys()); n != 1 {
		t.Fatalf("the provider got %d calls, want 1", n)
	}
}

// Whoever hangs up in the middle does not get the call for free, nor takes it out of the day.
func TestACallAbandonedByThePersonIsStillCharged(t *testing.T) {
	e := withDailyLimit(t, 1_000_000)
	e.status(person)
	e.fake.entered = make(chan struct{}, 1)
	e.fake.hold = make(chan struct{})
	ctx, leave := context.WithCancel(store.WithWorkspace(t.Context(), e.srv.first))
	defer leave()
	id, done := e.userID(person), make(chan struct{})
	go func() {
		_, _ = e.srv.ai.Complete(ctx, id, ai.Request{System: "s", Prompt: "p", MaxTokens: 100})
		close(done)
	}()
	<-e.fake.entered
	leave()
	time.Sleep(50 * time.Millisecond)
	close(e.fake.hold)
	<-done
	if n := e.intq(`SELECT count(*) FROM workspace_ai_entries WHERE kind = 'debit'`); n != 1 {
		t.Fatalf("%d debits for a call that was abandoned, want 1", n)
	}
}

// A text over the limit is refused before anything is reserved or sent.
func TestAnInputOverTheLimitIsRefusedBeforeTheCall(t *testing.T) {
	e := withAI(t, true, true)
	e.status(person)
	ctx := store.WithWorkspace(t.Context(), e.srv.first)
	req := ai.Request{System: "s", Prompt: strings.Repeat("p", ai.MaxInputTokens), MaxTokens: 100}
	for _, own := range []bool{false, true} {
		if own {
			e.want(e.saveKey(person, ownKey), 200)
		}
		if _, err := e.srv.ai.Complete(ctx, e.userID(person), req); err != ai.ErrInputTooLarge {
			t.Fatalf("own key %v: err = %v, want ErrInputTooLarge", own, err)
		}
	}
	if len(e.fake.messageKeys()) != 0 || e.balance() != 1_000_000 {
		t.Fatal("a refused input reached the provider or the balance")
	}
}

// The largest requests that the app itself builds are under the limit of the input.
func TestTheLargestLegitimateRequestsFit(t *testing.T) {
	e := setup(t)
	presets := store.AIPresets{Rules: strings.Repeat("é", store.MaxPresetRules)}
	for range store.MaxPresetExamples {
		presets.Examples = append(presets.Examples, store.PresetExample{Title: strings.Repeat("é", store.MaxPresetTitle), Code: strings.Repeat("é", store.MaxPresetExampleLen)})
	}
	for range store.MaxPresetRefs {
		presets.References = append(presets.References, store.PresetRef{Title: strings.Repeat("é", store.MaxPresetTitle), Text: strings.Repeat("é", store.MaxPresetRefLen)})
	}
	extra := len(ai.PresetBlock(presets))

	// The code of the open diagram at the ceiling of the language (20 000 characters), by what
	// fills it, in letters of three bytes. The names go twice: in the code and in the list of ids.
	var nodes, edges strings.Builder
	for i := range 100 {
		fmt.Fprintf(&nodes, "n%d \"%s\"\n", i, strings.Repeat("服", 190))
	}
	for i := range 101 {
		fmt.Fprintf(&edges, "n%d\n", i)
	}
	for i := range 600 {
		fmt.Fprintf(&edges, "n%d > n%d : %s\n", i%100, i%100+1, strings.Repeat("服", 18))
	}
	answer := strings.Repeat("x", dsl.MaxSource) // the refused answer that goes back, cut at this
	problems := []string{strings.Repeat("problema ", 100)}
	for name, code := range map[string]string{"nodes": nodes.String(), "edges": edges.String()} {
		outline, err := e.srv.dsl.OutlineOf(t.Context(), code)
		if err != nil {
			t.Fatalf("%s: %.300s", name, err)
		}
		ask := editRetryPrompt(editPrompt(code, outline, strings.Repeat("é", 2000)), answer, problems)
		n := len(editSystem) + extra + len(ask)
		t.Logf("%s: %d bytes of code, %d of the second try of an edit", name, len(code), n)
		if n > ai.MaxInputTokens {
			t.Errorf("%s: %d bytes, over the limit of %d", name, n, ai.MaxInputTokens)
		}
	}
	n := len(ttdSystem+visionSystem) + extra + len(retryPrompt(strings.Repeat("é", maxPromptChars), answer, problems))
	t.Logf("second try of a description: %d bytes", n)
	if n > ai.MaxInputTokens {
		t.Errorf("a description: %d bytes, over the limit of %d", n, ai.MaxInputTokens)
	}
}

// The largest PDF that is accepted, full of text that has to be unpacked to look for pages.
func TestCountingPagesOfTheLargestPDFIsFast(t *testing.T) {
	const ceiling = 5 * time.Second // the whole request has minutes; the race detector is slow
	for name, pdf := range map[string][]byte{
		"text at the budget": streamsThenObjStm(7, 4<<20, 'a', 10),
		"text over it":       streamsThenObjStm(200, 4<<20, 'a', 10),
		"images":             bigImagesPDF(10),
	} {
		if len(pdf) > maxPDFBytes {
			t.Fatalf("%s: %d bytes", name, len(pdf))
		}
		start := time.Now()
		_, err := pdfPages(pdf)
		took := time.Since(start)
		t.Logf("%s: %d bytes, %v, err %v", name, len(pdf), took.Round(time.Millisecond), err)
		if took > ceiling {
			t.Errorf("%s: %v, over %v", name, took, ceiling)
		}
	}
}
