package scene

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"
)

// Merging a save, with the versions of every element checked, and finding the images it
// uses: with the largest body the server reads (40 MiB) and the most elements it accepts, in
// the shapes that cost most. A save holds the lock of the drawing meanwhile. No deadline of
// the server covers it, so the ceiling is a time a person still waits for a save, with room
// for a loaded machine: the worst case took 1.8 s here, against 1.1 s without the check
// (#290). Under the race detector it runs a tenth of the size, as in safe_time_test.go.
func TestMergeCheckedWithinTheTimeLimit(t *testing.T) {
	n, points := MaxElements, 3_800_000
	if raceEnabled {
		n, points = n/10, points/10
	}
	list := func(n, version int, tail string) []json.RawMessage {
		out := make([]json.RawMessage, n)
		for i := range out {
			out[i] = json.RawMessage(fmt.Sprintf(`{"id":"el-%06d","type":"image","version":%d,"versionNonce":99,"index":"a%06d","isDeleted":false%s}`, i, version, i, tail))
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
		{"every element changed, each with an image", n, `,"fileId":"f","customData":{"t":"` + strings.Repeat("x", 600) + `"}`},
		{"every element a long stroke", n, path(60) + `,"fileId":"f"`},
		{"one element with millions of points", 1, path(points) + `,"fileId":"f"`},
		{"the version repeated in every element", n, strings.Repeat(`,"version":8`, 55) + `,"fileId":"f"`},
		{"nested as deep as the reader goes", 40, `,"fileId":"f","customData":{"a":` + strings.Repeat("[", 9000) + strings.Repeat("]", 9000) + `}`},
	} {
		stored, incoming := list(c.n, 7, ""), list(c.n, 8, c.tail)
		start := time.Now()
		_, changed, rejected := MergeChecked(stored, incoming)
		merged := time.Since(start)
		used := LiveFiles(incoming)
		took := time.Since(start)
		if !changed || rejected != 0 || len(used) != 1 {
			t.Fatalf("%s: changed = %v, %d rejected, images %v", c.name, changed, rejected, used)
		}
		if took > 10*time.Second {
			t.Errorf("%s: took %v", c.name, took)
		}
		t.Logf("%s (%d MiB): MergeChecked %v, LiveFiles %v", c.name, c.n*len(incoming[0])>>20, merged, took-merged)
	}
}
