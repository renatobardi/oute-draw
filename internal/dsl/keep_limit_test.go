//go:build !race

// Keeping what someone put by hand (#582) adds to the layout of the new code: see limit_test.go
// for the build tag and the ceilings.

package dsl

import (
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/renatobardi/oute-draw/internal/store"
)

// byHand marks every element of a drawing, each with a value of its own.
func byHand(t *testing.T, elements []json.RawMessage) []json.RawMessage {
	t.Helper()
	out := make([]json.RawMessage, len(elements))
	for i, raw := range elements {
		var el map[string]any
		if err := json.Unmarshal(raw, &el); err != nil {
			t.Fatal(err)
		}
		el["link"] = fmt.Sprintf("https://exemplo.test/%d", i)
		el["strokeColor"] = fmt.Sprintf("#%06x", 0x100000+i*7919)
		el["strokeWidth"] = 10 + i
		out[i], _ = json.Marshal(el)
	}
	return out
}

// The heaviest diagrams of the language, all of it marked by hand, in a team with colours of its
// own, with everything kept. The ceiling is the one of the same diagram without anything by hand
// (TestScatteredWithLabelsWithinTheTimeLimit): what this adds is a small part of it, and when that
// part does not fit in the deadline the change goes in without it.
func TestKeepHandWithinTheTimeLimit(t *testing.T) {
	style := store.DefaultTeamStyle()
	style.Palette["externo"] = store.PaletteColor{Name: "Externo", Stroke: "#123456", Soft: "#abcdef"}
	team, _ := json.Marshal(style)
	labels := regexp.MustCompile(`(?m)^(n\d+ > n\d+)$`).ReplaceAllString(scattered(300, 599), "$1 : chamada")
	for _, c := range []struct{ name, source, more string }{
		{"300 nodes", "estilo direcao: baixo\n" + labels, "\nn0 > n1\n"},
		{"1000 fields", "tabela\n" + entities(300, 1000), "\ne0 > e1\n"},
	} {
		t.Run(c.name, func(t *testing.T) {
			limit := ceiling{2, 6}
			e := New(engine(t).script, DefaultSlots, limit.timeout())
			t.Cleanup(e.Close)
			// Only the change is under the limit.
			before := New(e.script, 1, 10*DefaultTimeout)
			t.Cleanup(before.Close)
			first, err := before.Apply(context.Background(), c.source, nil)
			if err != nil {
				t.Fatal(err)
			}
			start := time.Now()
			res, err := e.ApplyWith(context.Background(), c.source+c.more, byHand(t, first.Elements), nil, team)
			t.Logf("%v of %v", time.Since(start).Round(time.Millisecond), limit.timeout())
			if err != nil {
				t.Fatalf("limit %s: %v", limit.timeout(), err)
			}
			if len(res.Warnings) > 0 {
				t.Fatalf("not kept: %+v", res.Warnings)
			}
			kept := 0
			for _, el := range res.Elements {
				if strings.Contains(string(el), "https://exemplo.test/") {
					kept++
				}
			}
			if kept < len(first.Elements)*9/10 {
				t.Fatalf("%d of %d kept", kept, len(first.Elements))
			}
		})
	}
}

// entities is a table of n entities with that many fields in all.
func entities(n, fields int) string {
	var b strings.Builder
	for i := range n {
		fmt.Fprintf(&b, "e%d {\n", i)
		for f := i; f < fields; f += n {
			fmt.Fprintf(&b, " campo%d: texto\n", f)
		}
		b.WriteString("}\n")
	}
	return b.String()
}
