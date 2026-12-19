package ai

import (
	"bytes"
	"errors"
	"strings"
	"testing"
)

func TestCostUsesTheTablePerModelAndRoundsUp(t *testing.T) {
	// 1000 in, 500 out, 2000 cache read, 100 cache write on the opus line:
	// 1000*5000 + 500*25000 + 2000*500 + 100*6250 = 19 125 000 nano-dollars = 19 125 µUSD.
	got, err := Cost([]Usage{{Model: "claude-opus-5-5", Input: 1000, Output: 500, CacheRead: 2000, CacheWrite: 100}})
	if err != nil || got != 19_125 {
		t.Fatalf("cost = %d, %v; want 19125", got, err)
	}
	// One token of haiku input is 1000 nano-dollars, exactly one micro-dollar; a cache
	// read of one token is 100 nano-dollars, which rounds up to one micro-dollar, never zero.
	if got, err := Cost([]Usage{{Model: "claude-haiku-5-5", CacheRead: 1}}); err != nil || got != 1 {
		t.Fatalf("one cached token = %d, %v; want 1", got, err)
	}
	// Each step is priced by the model that ran it.
	got, err = Cost([]Usage{
		{Model: "claude-opus-5-5", Input: 100},
		{Model: "claude-sonnet-5-5", Input: 100, Output: 200},
	})
	if want := int64((100*5000 + 100*3000 + 200*15000 + 999) / 1000); err != nil || got != want {
		t.Fatalf("two steps = %d, %v; want %d", got, err, want)
	}
}

func TestCostNeverReturnsZero(t *testing.T) {
	if _, err := Cost([]Usage{{Model: "claude-mystery-9", Input: 10}}); !errors.Is(err, ErrUnpricedModel) {
		t.Fatalf("unknown model: err = %v, want ErrUnpricedModel", err)
	}
	// One unknown step spoils the whole bill.
	if _, err := Cost([]Usage{{Model: "claude-opus-5-5", Input: 10}, {Model: "other", Input: 1}}); !errors.Is(err, ErrUnpricedModel) {
		t.Fatalf("one unknown step: err = %v, want ErrUnpricedModel", err)
	}
	if got, err := Cost([]Usage{{Model: "claude-opus-5-5"}}); err == nil {
		t.Fatalf("no tokens charged %d, want an error", got)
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
	key := "sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWXYZ"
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
	good := "sk-ant-api03-" + strings.Repeat("a", 20)
	if !ValidKeyShape(good) || Hint(good) != "aaaa" {
		t.Fatal("a plausible key was refused")
	}
	for _, bad := range []string{"", "short", good + " ", good + "\n", "\"><script>alert(1)</script>" + good, good + "%00", strings.Repeat("a", 201), "chave com espaço " + good} {
		if ValidKeyShape(bad) {
			t.Errorf("%q was accepted", bad)
		}
	}
}
