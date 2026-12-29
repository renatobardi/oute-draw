package scene

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"
)

// Restoring a version holds the lock of the drawing, like a save, and runs over elements that
// whoever edits wrote. Same inputs as TestMergeCheckedWithinTheTimeLimit (the most elements the
// server accepts, the longest stroke, the deepest nesting), plus current elements that all carry
// `turns`, the shape that costs the most in the check of RestoreTo. The ceiling is a time a
// person still waits for a restore, with room for a loaded machine. Under the race detector it
// runs a tenth of the size, as in version_time_test.go.
func TestRestoreToWithinTheTimeLimit(t *testing.T) {
	n, points, turns := MaxElements, 3_800_000, 200_000
	if raceEnabled {
		n, points, turns = n/10, points/10, turns/10
	}
	list := func(n, version int, tail string) []json.RawMessage {
		out := make([]json.RawMessage, n)
		for i := range out {
			out[i] = json.RawMessage(fmt.Sprintf(`{"id":"el-%06d","type":"arrow","version":%d,"versionNonce":99,"index":"a%06d","isDeleted":false%s}`, i, version, i, tail))
		}
		return out
	}
	path := func(n int) string {
		return `,"points":[` + strings.TrimSuffix(strings.Repeat("[1.25,2.5],", n), ",") + `]`
	}
	for _, c := range []struct {
		name string
		n    int
		tail string
	}{
		{"every element with customData", n, `,"customData":{"t":"` + strings.Repeat("x", 600) + `"}`},
		{"every element a long stroke", n, path(60)},
		{"one element with millions of points", 1, path(points)},
		{"every element a long stroke that quotes turns", n, path(60) + `,"customData":{"note":"turns"}`},
		{"one element with millions of points that quotes turns", 1, path(points) + `,"customData":{"note":"turns"}`},
		{"every element a message with turns", n, `,"customData":{"dsl":{"k":"msg","turns":[7,9]}}`},
		{"turns with a huge array", 40, `,"customData":{"dsl":{"k":"msg","turns":[` + strings.Repeat("1,", turns) + `1]}}`},
		{"nested as deep as the reader goes", 40, `,"customData":{"turns":` + strings.Repeat("[", 9000) + strings.Repeat("]", 9000) + `}`},
	} {
		current, snapshot := list(c.n, 8, c.tail), list(c.n, 7, "")
		start := time.Now()
		out := RestoreTo(current, snapshot)
		took := time.Since(start)
		if len(out) != c.n {
			t.Fatalf("%s: %d elements out, want %d", c.name, len(out), c.n)
		}
		if took > 10*time.Second {
			t.Errorf("%s: took %v", c.name, took)
		}
		t.Logf("%s: RestoreTo %v", c.name, took)
	}
}
