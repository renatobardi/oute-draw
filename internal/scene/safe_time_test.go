package scene

import (
	"encoding/json"
	"fmt"
	"testing"
	"time"
)

// Reading a drawing now passes every element through the rules. A read has no deadline
// of its own in the server, so the ceiling is not derived from one: it is what keeps the
// largest drawing the server accepts (MaxElements) opening in a time a person waits,
// with room for a loaded machine. Measured: about 1 s here, against 0.4 s to 1.3 s for
// the conversion a read already did. The race detector, which CI runs with, slows this
// several times over (17 s seen on a busy machine): under it the test runs a tenth of
// the elements, and the ceiling only catches a change in the order of growth.
func TestServedWithinTheTimeLimit(t *testing.T) {
	const engine = `{"id":"el-%d","type":"rectangle","x":10.5,"y":20.25,"width":120,"height":60,"angle":0,"strokeColor":"#1e1e1e","backgroundColor":"transparent","fillStyle":"solid","strokeWidth":2,"strokeStyle":"solid","roughness":0,"opacity":100,"groupIds":[],"frameId":null,"index":"a%d","roundness":{"type":3},"seed":123,"version":7,"versionNonce":99,"isDeleted":false,"boundElements":null,"updated":1700000000000,"link":"https://example.com/%d","locked":false,"customData":{"role":"dados","dsl":{"kind":"node","id":"n"},"generationData":{"html":"x"}}}`
	const model = `{"id":"el-%d","kind":"rectangle","x":10.5,"y":20.25,"width":120,"height":60,"angle":0,"version":7,"nonce":99,"order":"a%d","deleted":false,"updated":1700000000000,"link":"/x%d","role":"dados","style":{"stroke":"#1e1e1e","fill":"transparent","fillStyle":"solid","strokeWidth":2,"roughness":0,"opacity":100,"seed":123},"custom":{"dsl":{"kind":"node","id":"n"},"other":1}}`
	// Every element needs cleaning, the worst case: each one is parsed and written again.
	for name, shape := range map[string]string{"stored as .excalidraw": engine, "stored in the model": model} {
		n := MaxElements
		if raceEnabled {
			n /= 10
		}
		list := make([]json.RawMessage, n)
		for i := range list {
			list[i] = json.RawMessage(fmt.Sprintf(shape, i, i, i))
		}
		start := time.Now()
		served := Served(list)
		took := time.Since(start)
		if len(served) != len(list) {
			t.Fatalf("served %d of %d", len(served), len(list))
		}
		if took > 10*time.Second {
			t.Fatalf("%s: serving %d elements took %v", name, len(list), took)
		}
		start = time.Now()
		Excalidraw(list)
		t.Logf("%s, %d elements: Served %v; Excalidraw (what a read did before) %v", name, len(list), took, time.Since(start))
	}
}
