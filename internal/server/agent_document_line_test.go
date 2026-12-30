package server

import (
	"context"
	"fmt"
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
