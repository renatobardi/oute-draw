package render

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"
)

// labelled is a drawing of curved arrows, each with a label over its middle: n of them with
// the given points each.
func labelled(n, points int) []json.RawMessage {
	var p []string
	for i := range points {
		p = append(p, fmt.Sprintf("[%d,%d]", i%400, (i*37)%300))
	}
	path := strings.Join(p, ",")
	out := make([]json.RawMessage, 0, 2*n)
	for i := range n {
		out = append(out,
			json.RawMessage(fmt.Sprintf(`{"id":"a%d","type":"arrow","x":0,"y":0,"width":400,"height":300,"roundness":{"type":2},"points":[%s]}`, i, path)),
			json.RawMessage(fmt.Sprintf(`{"id":"t%d","type":"text","x":190,"y":100,"width":20,"height":100,"text":"ok","fontSize":16,"containerId":"a%d"}`, i, i)))
	}
	return out
}

// A gap in every arrow does not make the picture take longer than a request has, nor grow out
// of proportion to the drawing (#390): half of the elements a drawing may hold, and a few very
// long strokes.
func TestLabelsOnArrowsWithinTheTimeLimit(t *testing.T) {
	const ceiling = 20 * time.Second
	for name, raw := range map[string][]json.RawMessage{"many": labelled(25_000, 12), "long": labelled(4, 250_000)} {
		size := 0
		for _, r := range raw {
			size += len(r)
		}
		start := time.Now()
		out := SVG(Elements(raw), nil, "")
		took := time.Since(start)
		t.Logf("%s: %s, %d MiB in, %d MiB out", name, took.Round(time.Millisecond), size>>20, len(out)>>20)
		if took > ceiling {
			t.Errorf("%s took %s, over %s", name, took, ceiling)
		}
		if len(out) > 20*size {
			t.Errorf("%s: %d bytes of picture for %d of drawing", name, len(out), size)
		}
	}
}

// The same for the page of a link (#390): the line of every arrow opens around its label there
// too, and the picture does not take longer than a request has, nor grow out of proportion to
// the drawing (#533). The ceiling is the request's 20 s, as above; the times measured are in the
// pull request. The "few" drawing is there for the size: for the other two, 20 times the drawing
// is more than a public picture may be (maxPublicBytes), which would refuse it first.
func TestPublicLabelsOnArrowsWithinTheTimeLimit(t *testing.T) {
	const ceiling = 20 * time.Second
	for name, raw := range map[string][]json.RawMessage{"many": labelled(16_000, 12), "long": labelled(1, 190_000), "few": labelled(500, 12)} {
		size := 0
		for _, r := range raw {
			size += len(r)
		}
		start := time.Now()
		out, err := Public(context.Background(), Shows(Elements(raw), nil), nil, "")
		took := time.Since(start)
		t.Logf("%s: %s, %d MiB in, %d MiB out, err %v", name, took.Round(time.Millisecond), size>>20, len(out)>>20, err)
		if err != nil { // within the limits of the picture: it has to be drawn
			t.Errorf("%s: %v", name, err)
		}
		if took > ceiling {
			t.Errorf("%s took %s, over %s", name, took, ceiling)
		}
		if len(out) > 20*size {
			t.Errorf("%s: %d bytes of picture for %d of drawing", name, len(out), size)
		}
	}
}
