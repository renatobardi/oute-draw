//go:build race

package dsl

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// CI runs the tests only with -race, where the time limit tests (limit_test.go)
// are not compiled. This runs them in a process of their own, without it, with the
// ceilings for a shared runner.
func TestTimeLimitsWithoutRace(t *testing.T) {
	// Compiled first: -test.timeout only starts counting when the binary runs, so it
	// is worked out after the build has taken its share of the outer deadline.
	bin := filepath.Join(t.TempDir(), "dsl.test")
	if out, err := exec.Command("go", "test", "-race=false", "-c", "-o", bin, ".").CombinedOutput(); err != nil {
		t.Fatalf("building the time limit tests without -race: %v\n%s", err, out)
	}
	deadline, has := t.Deadline()
	timeout, ok := innerTimeout(deadline, has, time.Now())
	if !ok {
		t.Fatalf("no time left for the time limit tests before the deadline at %s", deadline)
	}
	cmd := exec.Command(bin, "-test.v", "-test.count=1", "-test.timeout="+timeout.String(),
		"-test.run=^Test(BackEdges|Hub|Scattered|ScatteredWithLabels|Annotations|Shaped)WithinTheTimeLimit$")
	cmd.Env = append(os.Environ(), sharedRunnerEnv+"=1")
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("time limit tests without -race (-test.timeout=%s): %v\n%s", timeout, err, out)
	}
	// -test.run succeeds when nothing matches: a renamed case must not pass unseen.
	for _, name := range []string{
		"TestBackEdgesWithinTheTimeLimit/30_self-loops_direita",
		"TestHubWithinTheTimeLimit/100_back_direita",
		"TestHubWithinTheTimeLimit/150_back_direita",
		"TestAnnotationsWithinTheTimeLimit/hub_direita",
		"TestAnnotationsWithinTheTimeLimit/300_nodes_direita",
		"TestScatteredWithinTheTimeLimit/direita",
		"TestScatteredWithinTheTimeLimit/esquerda",
		"TestScatteredWithinTheTimeLimit/baixo",
		"TestScatteredWithinTheTimeLimit/cima",
		"TestShapedWithinTheTimeLimit/300_diamonds_direita",
		"TestShapedWithinTheTimeLimit/300_diamonds_esquerda",
		"TestShapedWithinTheTimeLimit/300_diamonds_baixo",
		"TestShapedWithinTheTimeLimit/300_diamonds_cima",
		"TestShapedWithinTheTimeLimit/100_back_to_a_diamond_direita",
		"TestShapedWithinTheTimeLimit/300_ellipses_baixo",
		"TestScatteredWithLabelsWithinTheTimeLimit/direita",
		"TestScatteredWithLabelsWithinTheTimeLimit/esquerda",
		"TestScatteredWithLabelsWithinTheTimeLimit/baixo",
		"TestScatteredWithLabelsWithinTheTimeLimit/cima",
	} {
		if !strings.Contains(string(out), "--- PASS: "+name+" (") {
			t.Errorf("%s did not run\n%s", name, out)
		}
	}
}
