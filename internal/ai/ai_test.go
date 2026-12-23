package ai

import (
	"bytes"
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

func TestCostUsesTheTablePerModelAndRoundsUp(t *testing.T) {
	// 1000 in, 500 out, 2000 cache read, 100 cache write on the luna line:
	// 1000*100 + 500*500 + 2000*10 + 100*125 = 382 500 nano-dollars, rounded up to 383 µUSD.
	got, err := Cost([]Usage{{Model: "openai/gpt-6-luna", Input: 1000, Output: 500, CacheRead: 2000, CacheWrite: 100}})
	if err != nil || got != 383 {
		t.Fatalf("cost = %d, %v; want 383", got, err)
	}
	// A cache read of one token is 10 nano-dollars, which rounds up to one micro-dollar, never zero.
	if got, err := Cost([]Usage{{Model: "openai/gpt-6-luna", CacheRead: 1}}); err != nil || got != 1 {
		t.Fatalf("one cached token = %d, %v; want 1", got, err)
	}
	// Steps add up before the rounding.
	got, err = Cost([]Usage{
		{Model: "openai/gpt-6-luna", Input: 100},
		{Model: "openai/gpt-6-luna", Input: 100, Output: 200},
	})
	if want := int64((100*100 + 100*100 + 200*500 + 999) / 1000); err != nil || got != want {
		t.Fatalf("two steps = %d, %v; want %d", got, err, want)
	}
}

func TestCostNeverReturnsZero(t *testing.T) {
	if _, err := Cost([]Usage{{Model: "vendor/mystery-9", Input: 10}}); !errors.Is(err, ErrUnpricedModel) {
		t.Fatalf("unknown model: err = %v, want ErrUnpricedModel", err)
	}
	// One unknown step spoils the whole bill.
	if _, err := Cost([]Usage{{Model: "openai/gpt-6-luna", Input: 10}, {Model: "other", Input: 1}}); !errors.Is(err, ErrUnpricedModel) {
		t.Fatalf("one unknown step: err = %v, want ErrUnpricedModel", err)
	}
	if got, err := Cost([]Usage{{Model: "openai/gpt-6-luna"}}); err == nil {
		t.Fatalf("no tokens charged %d, want an error", got)
	}
}

func TestChatResponseCostAndUsage(t *testing.T) {
	var r chatResponse
	body := `{"id":"gen-1","model":"openai/gpt-6-luna","choices":[{"finish_reason":"stop","message":{"content":"x"}}],
		"usage":{"prompt_tokens":3100,"completion_tokens":500,"cost":0.0123451,
		"prompt_tokens_details":{"cached_tokens":2000,"cache_write_tokens":100}}}`
	if err := json.Unmarshal([]byte(body), &r); err != nil {
		t.Fatal(err)
	}
	if got := r.costMicro(); got != 12_346 { // rounded up, never down
		t.Fatalf("cost = %d, want 12346", got)
	}
	if u := r.usage("m"); u.Input != 1000 || u.Output != 500 || u.CacheRead != 2000 || u.CacheWrite != 100 {
		t.Fatalf("usage = %+v", u)
	}
	for _, bad := range []string{`null`, `0`, `-1`, `1e9`} {
		var x chatResponse
		_ = json.Unmarshal([]byte(`{"usage":{"cost":`+bad+`}}`), &x)
		if got := x.costMicro(); got != 0 {
			t.Errorf("cost %s read as %d, want 0 (use the table)", bad, got)
		}
	}
}

func TestTheWholeCallCostsMoreFromTheLongInputOn(t *testing.T) {
	const from = 272_000
	below, _ := Cost([]Usage{{Model: "openai/gpt-6-luna", Input: from - 1, Output: 1000}})
	at, _ := Cost([]Usage{{Model: "openai/gpt-6-luna", Input: from - 1000, CacheRead: 1000, Output: 1000}})
	if below != 27_700 || at != 54_970 { // (271 999*100 + 1000*500) and (271 000*200 + 1000*20 + 1000*750)
		t.Fatalf("below = %d, at = %d", below, at)
	}
}

// The hold covers the dearest way the provider may count the call, in every model.
func TestTheHoldCoversTheWorstCall(t *testing.T) {
	image, pdf := Attachment{Kind: KindImage}, Attachment{Kind: KindPDF}
	for name, c := range map[string]struct {
		req   Request
		input int64 // the most tokens the provider may count
	}{
		"text":         {Request{System: strings.Repeat("s", 400), Prompt: strings.Repeat("p", 600), MaxTokens: 16000}, 1000},
		"largest text": {Request{Prompt: strings.Repeat("p", MaxInputTokens), MaxTokens: 16000}, MaxInputTokens},
		"a photo":      {Request{Prompt: "p", MaxTokens: 16000, Attachments: []Attachment{image}}, 40_000},
		"photos past the long input": {Request{Prompt: strings.Repeat("p", 200_000), MaxTokens: 16000,
			Attachments: []Attachment{image, image}}, 280_000},
		"a PDF full of text": {Request{Prompt: "p", MaxTokens: 16000, Attachments: []Attachment{pdf}}, 1_050_000},
	} {
		in, err := ceilingOf(c.req)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		hold := maxCost(in, c.req.MaxTokens)
		for model, p := range prices {
			for how, u := range map[string]Usage{
				"plain":       {Model: model, Input: c.input, Output: c.req.MaxTokens},
				"cache write": {Model: model, CacheWrite: c.input, Output: c.req.MaxTokens},
			} {
				if cost, err := Cost([]Usage{u}); err != nil || cost > hold {
					t.Errorf("%s, %s on %s costs %d, above the hold %d (%v)", name, how, model, cost, hold, err)
				}
			}
			if p.Window < MaxInputTokens || p.LongFrom > 0 && MaxInputTokens+messageAllowance >= p.LongFrom {
				t.Errorf("%s: the text limit does not fit its window, or reaches the long price", model)
			}
		}
		t.Logf("%s: hold of US$ %.4f", name, float64(hold)/MicroPerDollar)
	}
	if _, err := ceilingOf(Request{System: "s", Prompt: strings.Repeat("p", MaxInputTokens)}); !errors.Is(err, ErrInputTooLarge) {
		t.Fatalf("over the limit: %v", err)
	}
}

func TestBoxSealsAndBindsTheKeyToThePerson(t *testing.T) {
	secret, err := ParseSecretKey(strings.Repeat("ab", 32))
	if err != nil {
		t.Fatal(err)
	}
	box, err := NewBox(secret)
	if err != nil {
		t.Fatal(err)
	}
	key := "sk-or-v1-ABCDEFGHIJKLMNOPQRSTUVWXYZ"
	sealed, err := box.Seal("user-1", key)
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(sealed, []byte(key)) || bytes.Contains(sealed, []byte("ABCDEFGH")) {
		t.Fatal("the sealed key holds the plain text")
	}
	if got, err := box.Open("user-1", sealed); err != nil || got != key {
		t.Fatalf("open = %q, %v", got, err)
	}
	if _, err := box.Open("user-2", sealed); err == nil {
		t.Fatal("a key sealed for one person opened for another")
	}
	sealed[len(sealed)-1] ^= 1
	if _, err := box.Open("user-1", sealed); err == nil {
		t.Fatal("a tampered key opened")
	}
	if _, err := box.Open("user-1", []byte("short")); err == nil {
		t.Fatal("a short blob opened")
	}
	again, _ := box.Seal("user-1", key)
	first, _ := box.Seal("user-1", key)
	if bytes.Equal(again, first) {
		t.Fatal("two seals of the same key are equal: the nonce repeats")
	}
}

func TestParseSecretKey(t *testing.T) {
	for _, bad := range []string{"", "abc", strings.Repeat("zz", 32), strings.Repeat("ab", 31), strings.Repeat("ab", 33)} {
		if _, err := ParseSecretKey(bad); err == nil {
			t.Errorf("%q was accepted", bad)
		}
	}
	if _, err := ParseSecretKey(strings.Repeat("0f", 32)); err != nil {
		t.Fatal(err)
	}
}

func TestKeyShapeIsAClosedList(t *testing.T) {
	good := "sk-or-v1-" + strings.Repeat("a", 20)
	if !ValidKeyShape(good) || Hint(good) != "aaaa" {
		t.Fatal("a plausible key was refused")
	}
	for _, bad := range []string{"", "short", good + " ", good + "\n", "\"><script>alert(1)</script>" + good, good + "%00", strings.Repeat("a", 201), "chave com espaço " + good} {
		if ValidKeyShape(bad) {
			t.Errorf("%q was accepted", bad)
		}
	}
}

// The hold counts a fixed 40 000 input tokens for each image; changing it is a
// decision about credit, so the value is pinned here (#214).
func TestImageAllowanceIsPinned(t *testing.T) {
	if imageAllowance != 40_000 {
		t.Fatalf("imageAllowance = %d, want 40000", imageAllowance)
	}
}
