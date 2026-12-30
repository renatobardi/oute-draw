package server

import (
	"math/rand/v2"
	"strings"
	"testing"
	"time"

	"github.com/renatobardi/oute-draw/internal/dsl"
)

// Every old of up to five letters in every text of up to twelve, of an alphabet small enough to
// overlap all the time, against looking at each place one by one.
func TestOccurrencesAreAllThePlaces(t *testing.T) {
	r := rand.New(rand.NewPCG(519, 1))
	word := func(n int) string {
		b := make([]byte, n)
		for i := range b {
			b[i] = "ab"[r.IntN(2)]
		}
		return string(b)
	}
	for range 20_000 {
		text, old := word(r.IntN(13)), word(1+r.IntN(5))
		want := 0
		for i := range text {
			if strings.HasPrefix(text[i:], old) {
				want++
			}
		}
		if got := dsl.Occurrences(text, old); got != want {
			t.Fatalf("%q in %q: %d, want %d", old, text, got, want)
		}
	}
}

// The largest text an edit searches, as repetitive as it can be: the most places, a long old,
// one that is almost there everywhere, and the hundred edits that hold.
func TestOccurrencesOfTheLargestTextWithinTime(t *testing.T) {
	text := strings.Repeat("a", maxAgentMarkdown)
	edits := make([]codeEdit, maxEdits)
	marked := []byte(text)
	for i := range edits {
		old := "b" + strings.Repeat("c", 1+i) + "d"
		copy(marked[len(marked)-(i+1)*(maxEdits+2):], old)
		edits[i] = codeEdit{old, old}
	}
	start := time.Now()
	for _, old := range []string{"a", strings.Repeat("a", maxAgentMarkdown/2), strings.Repeat("a", 100_000) + "b", strings.Repeat("aaaaaaab", 10_000)} {
		dsl.Occurrences(text, old)
	}
	if _, err := replaceOnce(string(marked), "document", edits, maxAgentMarkdown); err != nil {
		t.Fatal(err)
	}
	took := time.Since(start)
	t.Logf("%v", took)
	// A conversion has 20 s: the search is to be a small part of that, with the race detector too.
	if took > 15*time.Second {
		t.Errorf("took %v", took)
	}
}
