package server

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/renatobardi/oute-draw/internal/dsl"
)

// The line of the engine, seen from a change of a document: what the other workspaces do there
// does not turn it away (auditoria 4 do PR #618, achado 3).

// instantEdits is an engine whose conversions of an edit take no time: what the edit waits for
// is only its turn.
func instantEdits() *dsl.Engine {
	return dsl.New([]byte(`
		const made = { update: "AAA=", state: "AAA=", damaged: false, warnings: [], ownWarnings: [] };
		globalThis.drawDocumentForAgent = () => JSON.stringify({ markdown: "um\n", warnings: [] });
		globalThis.drawApplyMarkdown = () => JSON.stringify(made);
		globalThis.drawEditDocument = () => JSON.stringify({ ...made, markdown: "um\n" });`), 2, 10*time.Second)
}

// neighbours keeps that many other workspaces converting without pause, one conversion of that
// length after the other. The caller calls what it returns to stop them.
func neighbours(turns *documentTurns, count int, conversion time.Duration) (stop func()) {
	var over atomic.Bool
	var all sync.WaitGroup
	for n := range count {
		all.Go(func() {
			for !over.Load() {
				done, ok, _ := turns.read(context.Background(), fmt.Sprint("vizinho ", n))
				if !ok {
					continue
				}
				time.Sleep(conversion)
				done()
			}
		})
	}
	return func() {
		over.Store(true)
		all.Wait()
	}
}

// The table of the audit at 1:20, the wait of 30 s as 1.5 s: with one to five neighbours
// reading without pause, in conversions of 2 to 19 s, every edit is made. Each of them is ahead
// of the edit once, however many conversions the edit makes.
func TestBusyNeighboursDoNotTurnAnEditAway(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	made := e.create(tok, "")
	e.storeUpdates(made.ID, []byte("um"))
	real := e.srv.docs
	defer func() { e.srv.docs = real }()
	e.srv.docs = instantEdits()
	turns := e.srv.documentTurns
	turns.wait, turns.yield = 1500*time.Millisecond, 500*time.Millisecond
	ms := time.Millisecond
	for _, c := range []struct {
		neighbours int
		conversion time.Duration
	}{{1, 200 * ms}, {1, 400 * ms}, {1, 550 * ms}, {1, 750 * ms}, {1, 950 * ms}, {2, 150 * ms}, {2, 300 * ms}, {3, 200 * ms}, {5, 100 * ms}, {5, 125 * ms}} {
		t.Run(fmt.Sprintf("%d neighbours, conversions of %v", c.neighbours, c.conversion), func(t *testing.T) {
			stop := neighbours(turns, c.neighbours, c.conversion)
			defer stop()
			time.Sleep(c.conversion / 2) // into their conversions
			for i := range 4 {
				start := time.Now()
				r := e.editDoc(tok.Secret, made.ID, -1, "um", "dois")
				t.Logf("edit %d: %d in %v", i+1, r.status, time.Since(start).Round(ms))
				if r.status != 200 {
					t.Errorf("edit %d = %d %s", i+1, r.status, r.body)
				}
			}
		})
	}
}

// slowEdits is an engine whose conversion of an edit takes that long.
func slowEdits(conversion time.Duration) *dsl.Engine {
	return dsl.New(fmt.Appendf(nil, `
		globalThis.drawEditDocument = () => {
			for (const end = Date.now() + %d; Date.now() < end; ) {}
			return JSON.stringify({ update: "AAA=", state: "AAA=", damaged: false, warnings: [], ownWarnings: [], markdown: "um\n" });
		};`, conversion.Milliseconds()), 2, 10*time.Second)
}

// tenth sets the times of the line at 1:10: the wait of 30 s, the pause of 10 s, the conversion of
// 20 s, and the call with what is given.
func tenth(turns *documentTurns, call time.Duration) {
	turns.wait, turns.yield, turns.convert, turns.call = 3*time.Second, time.Second, 2*time.Second, call
}

// The case of the audit, at 1:10 (auditoria 4 do PR #618, achado 2): somebody writes in two of
// the three tries, every conversion of the edit takes 7 s, and a neighbour reads without pause
// in conversions of 8 and of 15 s. It took 135 and 207 s, over the 120 s the proxy waits for the
// app. Now the edit is made within the time of a call.
func TestAnEditWithEveryTryAndABusyNeighbourEndsWithinTheCall(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	real := e.srv.docs
	defer func() { e.srv.docs = real }()
	e.srv.docs = slowEdits(700 * time.Millisecond)
	tenth(e.srv.documentTurns, documentCall/10)
	for _, reading := range []time.Duration{800 * time.Millisecond, 1500 * time.Millisecond} {
		t.Run(fmt.Sprintf("a neighbour in conversions of %v", reading), func(t *testing.T) {
			made := e.create(tok, "")
			e.storeUpdates(made.ID, []byte("um"))
			stop := neighbours(e.srv.documentTurns, 1, reading)
			defer stop()
			done := e.meanwhile(made.ID, saveAttempts-1, func(i int) []byte { return []byte{byte(i)} })
			start := time.Now()
			r := e.editDoc(tok.Secret, made.ID, -1, "um", "dois")
			took := time.Since(start)
			n := done()
			t.Logf("%d tries: %d in %v", n+1, r.status, took.Round(time.Millisecond))
			if r.status != 200 || n != saveAttempts-1 {
				t.Errorf("= %d %s, after %d writes of somebody else", r.status, r.body, n)
			}
			if took > e.srv.documentTurns.call {
				t.Errorf("took %v, over the %v of a call", took, e.srv.documentTurns.call)
			}
		})
	}
}

// Without the time for one more step the call ends, and nothing of it is stored: 409 when
// somebody wrote and there is no time to try again, 503 when the line or the engine took it all.
func TestACallWithoutTimeForAnotherStepStoresNothing(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	real := e.srv.docs
	defer func() { e.srv.docs = real }()
	turns := e.srv.documentTurns
	for name, c := range map[string]struct {
		conversion, neighbour time.Duration
		// writes is how many tries somebody else writes in.
		writes int
		status int
	}{
		// The first try ends at 1.5 s of the 3 s of the call: a second conversion would not fit.
		"somebody wrote, and a second try does not fit": {900 * time.Millisecond, 600 * time.Millisecond, saveAttempts, 409},
		// The neighbour has the engine for longer than the call can wait before its conversion.
		"the line takes the time of the call": {900 * time.Millisecond, 2500 * time.Millisecond, 0, 503},
		// The engine is given, and the conversion is still going when the time of the call ends.
		"the conversion passes the time of the call": {5 * time.Second, 0, 0, 503},
	} {
		t.Run(name, func(t *testing.T) {
			tenth(turns, 3*time.Second)
			e.srv.docs = slowEdits(c.conversion)
			made := e.create(tok, "")
			e.storeUpdates(made.ID, []byte("um"))
			if c.neighbour > 0 {
				stop := neighbours(turns, 1, c.neighbour)
				defer stop()
				time.Sleep(100 * time.Millisecond) // into its conversion
			}
			done := func() int { return 0 }
			if c.writes > 0 {
				done = e.meanwhile(made.ID, c.writes, func(i int) []byte { return []byte{byte(i)} })
			}
			before := e.records(made.ID)
			start := time.Now()
			r := e.editDoc(tok.Secret, made.ID, -1, "um", "dois")
			took := time.Since(start)
			n := done()
			t.Logf("%d in %v, %d writes of somebody else", r.status, took.Round(time.Millisecond), n)
			if r.status != c.status || !strings.Contains(string(r.body), "nothing was written") {
				t.Errorf("= %d %s, want %d", r.status, r.body, c.status)
			}
			if took > turns.call+500*time.Millisecond {
				t.Errorf("took %v, over the %v of the call", took, turns.call)
			}
			// What is stored is what was there and what the others wrote: the "AAA=" of the edit is not.
			if after := e.records(made.ID); strings.Contains(strings.TrimPrefix(after, before), ":0000") {
				t.Errorf("the edit was stored: %s", after)
			}
		})
	}
}

// The line of a call lasts no longer than its wait, the pause for the exports included: with
// an export converting all the while, the call has its turn when the wait ends, not after the
// pause on top of it (auditoria 4 do PR #618, achado 5).
func TestThePauseForExportsIsPartOfTheWait(t *testing.T) {
	turns := &documentTurns{reading: make(chan struct{}, 1), wait: 300 * time.Millisecond, yield: 10 * time.Second}
	ended := turns.export()
	defer ended()
	start := time.Now()
	done, ok, err := turns.read(context.Background(), "w")
	took := time.Since(start)
	if !ok || err != nil {
		t.Fatalf("no turn: %v", err)
	}
	done()
	if took < 250*time.Millisecond || took > 450*time.Millisecond {
		t.Errorf("with an export converting, the line took %v of a wait of %v", took, turns.wait)
	}
	// And a call whose time does not hold a conversion any more does not stand in line at all.
	turns.convert = time.Second
	short, cancel := context.WithTimeout(context.Background(), 900*time.Millisecond)
	defer cancel()
	start = time.Now()
	if _, ok, err := turns.read(short, "w"); ok || err != nil || time.Since(start) > 100*time.Millisecond {
		t.Errorf("without the time of a conversion: turn %v, %v, after %v", ok, err, time.Since(start))
	}
}
