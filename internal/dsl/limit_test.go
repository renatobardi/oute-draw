//go:build !race

// The race detector slows the interpreter several times over, so the time limit
// means nothing under it: these run with `make test`, without -race, and in CI
// through TestTimeLimitsWithoutRace (limit_race_test.go).
//
// A ceiling of 1 is DefaultTimeout itself: the test says the diagram fits in the
// server's limit. CI runs on a shared runner that is slower and less even, so
// there the slow cases get a higher ceiling, which only catches the layout getting
// a few times slower.

package dsl

import (
	"context"
	"os"
	"regexp"
	"strings"
	"testing"
	"time"
)

var directions = []string{"direita", "esquerda", "baixo", "cima"}

// ceiling is a limit in multiples of DefaultTimeout: local with `make test`, shared
// on the CI runner.
type ceiling struct{ local, shared int }

func (c ceiling) timeout() time.Duration {
	if os.Getenv(sharedRunnerEnv) != "" {
		return DefaultTimeout * time.Duration(c.shared)
	}
	return DefaultTimeout * time.Duration(c.local)
}

// layOut runs the diagram in each direction, as a subtest, under the ceiling.
func layOut(t *testing.T, name, source string, c ceiling, directions []string, minElements int) {
	t.Helper()
	slow := `
;{const f = globalThis.drawApply; globalThis.drawApply = (...a) => { for (let i = 0; i < 9; i++) f(...a); return f(...a) }}`
	e := New(append(append([]byte{}, engine(t).script...), slow...), DefaultSlots, c.timeout())
	t.Cleanup(e.Close)
	for _, direction := range directions {
		t.Run(strings.TrimSpace(name+" "+direction), func(t *testing.T) {
			start := time.Now()
			res, err := e.Apply(context.Background(), "estilo {\n direcao: "+direction+"\n}\n"+source, nil)
			t.Logf("%v of %v", time.Since(start).Round(time.Millisecond), c.timeout())
			if err != nil {
				t.Fatalf("limit %s: %v", c.timeout(), err)
			}
			if len(res.Elements) < minElements {
				t.Fatalf("%d elements: the diagram came back incomplete", len(res.Elements))
			}
		})
	}
}

// Many ways back to one node: the layout has to route each one around the others
// and still answer within DefaultTimeout, in every direction.
func TestBackEdgesWithinTheTimeLimit(t *testing.T) {
	layOut(t, "30 self-loops", "a\n"+strings.Repeat("a > a : x\n", 30), ceiling{1, 1}, directions, 0)
}

func TestHubWithinTheTimeLimit(t *testing.T) {
	// About 20s on the CI runner, right at DefaultTimeout.
	layOut(t, "100 back", hub(100), ceiling{1, 3}, directions, 0)
	// Does not fit in DefaultTimeout on the runner (47s), so it is only an alarm,
	// in one direction per axis: each takes long.
	layOut(t, "150 back", hub(150), ceiling{6, 6}, []string{"direita", "baixo"}, 0)
}

// Connections between any two of many nodes cross dozens of layers, which is where
// the layout engine is slowest (issue #114). Every node is a box and a name; every
// connection, at least a line.
func TestScatteredWithinTheTimeLimit(t *testing.T) {
	layOut(t, "", scattered(300, 600), ceiling{1, 3}, directions, 2*300+600)
}

// The same diagram with a name on every connection took 19s to 33s with the layout
// engine's default effort (issues #121 and #139) and did not fit in DefaultTimeout.
// Above the threshold it now runs at the lowest effort: 13s to 15s on a quiet
// machine, in every direction.
//
// On the CI runner a direction takes 22s to 34s, and 36s to 41s on a loaded machine of
// 4 CPUs (issue #552): the ceiling of CI is three times that, the other one twice the
// quiet time, and both still catch a layout ten times slower.
func TestScatteredWithLabelsWithinTheTimeLimit(t *testing.T) {
	source := regexp.MustCompile(`(?m)^(n\d+ > n\d+)$`).ReplaceAllString(scattered(300, 600), "$1 : chamada")
	if n := strings.Count(source, " : chamada"); n != 600 {
		t.Fatalf("%d connections with a name, want 600", n)
	}
	layOut(t, "", source, ceiling{2, 6}, directions, 2*300+600)
}

// Titles, notes and highlights go around what the layout did (#369), after it: at their
// ceilings, all on the busiest node of a dense diagram, and each highlight around every
// node, they still have to fit with it in DefaultTimeout.
func annotated(source string) string {
	ids := regexp.MustCompile(`(?m)^\w+`).FindAllString(source, -1)
	var b strings.Builder
	seen := map[string]bool{}
	for _, id := range ids {
		if !seen[id] && len(seen) < 300 {
			seen[id] = true
			b.WriteString(", " + id)
		}
	}
	all := strings.TrimPrefix(b.String(), ", ")
	if len(all) > 400 {
		all = all[:strings.LastIndex(all[:400], ",")]
	}
	return "titulo: " + strings.Repeat("W", 120) + "\n" + source + "\n" +
		strings.Repeat("nota "+ids[0]+": "+strings.Repeat("palavra ", 30)+"\n", 30) +
		strings.Repeat("destaque "+all+": "+strings.Repeat("r", 80)+"\n", 10)
}

func TestAnnotationsWithinTheTimeLimit(t *testing.T) {
	layOut(t, "hub", annotated(hub(50)), ceiling{1, 3}, directions, 30*3+10*3+1)
	layOut(t, "300 nodes", annotated(scattered(300, 0)), ceiling{1, 3}, []string{"direita"}, 2*300+30*3+10*3+1)
}

// shaped gives every node of a generated diagram the form: the diagram is the same, with the
// space the form reserves (a diamond is the biggest) and the lines that meet its border (#383).
func shaped(source, form string) string {
	return regexp.MustCompile(`(?m)^(\w+)$`).ReplaceAllString(source, "$1 [forma: "+form+"]")
}

// A diagram of the limits (300 nodes, 600 connections) where every node is a diamond, and a hub of
// them with a way back for each: the layout reserves more room for the forms, and the ways back are
// routed around bigger boxes. The ceiling is DefaultTimeout itself, like the sibling tests: the diagram
// fits in the server's limit. On a loaded machine even the same diagram of boxes can pass it (#383),
// so CI keeps 3 times.
func TestShapedWithinTheTimeLimit(t *testing.T) {
	source := shaped(scattered(300, 600), "decisao")
	if n := strings.Count(source, "[forma: decisao]"); n != 300 {
		t.Fatalf("%d diamonds, want 300", n)
	}
	layOut(t, "300 diamonds", source, ceiling{1, 3}, directions, 2*300+600)
	layOut(t, "100 back to a diamond", shaped(hub(100), "decisao"), ceiling{1, 3}, directions, 0)
	layOut(t, "300 ellipses", shaped(scattered(300, 600), "terminal"), ceiling{1, 3}, []string{"direita", "baixo"}, 2*300+600)
}
