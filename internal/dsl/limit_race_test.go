//go:build race

package dsl

import (
	"os/exec"
	"strings"
	"testing"
)

// CI runs the tests only with -race, where the time limit tests (limit_test.go)
// are not compiled. This runs them in a process of their own, without it. The
// scattered diagram stays out: it does not fit in DefaultTimeout on the CI runner
// (#121), and runs with `make test`.
func TestTimeLimitsWithoutRace(t *testing.T) {
	out, err := exec.Command("go", "test", "-race=false", "-count=1", "-v", "-run", "^Test(BackEdges|Hub)WithinTheTimeLimit$", ".").CombinedOutput()
	if err != nil {
		t.Fatalf("time limit tests without -race: %v\n%s", err, out)
	}
	// `go test -run` succeeds when nothing matches: a renamed case must not pass unseen.
	for _, name := range []string{
		"TestBackEdgesWithinTheTimeLimit/30_self-loops_direita",
		"TestHubWithinTheTimeLimit/100_back_direita",
		"TestHubWithinTheTimeLimit/150_back_direita",
	} {
		if !strings.Contains(string(out), "--- PASS: "+name+" (") {
			t.Errorf("%s did not run\n%s", name, out)
		}
	}
}
