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
	// 1000*1000 + 500*4000 + 2000*100 + 100*1250 = 3 325 000 nano-dollars = 3 325 µUSD.
	got, err := Cost([]Usage{{Model: "openai/gpt-6-luna", Input: 1000, Output: 500, CacheRead: 2000, CacheWrite: 100}})
	if err != nil || got != 3_325 {
		t.Fatalf("cost = %d, %v; want 3325", got, err)
	}
	// A cache read of one token is 100 nano-dollars, which rounds up to one micro-dollar, never zero.
	if got, err := Cost([]Usage{{Model: "openai/gpt-6-luna", CacheRead: 1}}); err != nil || got != 1 {
		t.Fatalf("one cached token = %d, %v; want 1", got, err)
	}
	// Steps add up before the rounding.
	got, err = Cost([]Usage{
		{Model: "openai/gpt-6-luna", Input: 100},
		{Model: "openai/gpt-6-luna", Input: 100, Output: 200},
	})
	if want := int64((100*1000 + 100*1000 + 200*4000 + 999) / 1000); err != nil || got != want {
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

func TestMaxCostCoversAnyModelOfTheTable(t *testing.T) {
	hold := maxCost(1000, 16000)
	for model := range prices {
		c, err := Cost([]Usage{{Model: model, Input: 1000, Output: 16000}})
		if err != nil || c > hold {
			t.Fatalf("%s costs %d, above the hold %d (%v)", model, c, hold, err)
		}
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

// The hold counts a fixed 40 000 input tokens for each attachment; changing it is a
// decision about credit, so the value is pinned here (#214).
func TestAttachmentAllowanceIsPinned(t *testing.T) {
	if attachmentAllowance != 40_000 {
		t.Fatalf("attachmentAllowance = %d, want 40000", attachmentAllowance)
	}
	// One attachment raises the hold by exactly 40 000 input tokens at the dearest price.
	base, one, two := maxCost(100, 1000), maxCost(100+attachmentAllowance, 1000), maxCost(100+2*attachmentAllowance, 1000)
	if one <= base || two-one != one-base {
		t.Fatalf("hold base=%d one=%d two=%d: each attachment must add the same, positive amount", base, one, two)
	}
}
