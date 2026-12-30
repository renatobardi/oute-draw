//go:build race

package server

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// CI runs the server tests only with -race, where the ceiling of edit_document
// (agent_document_edit_limit_test.go) is not compiled. This runs it in a process of its own,
// without it, as internal/dsl/limit_race_test.go does with the ceilings of the language.
func TestTheTimeLimitOfAnEditWithoutRace(t *testing.T) {
	bin := filepath.Join(t.TempDir(), "server.test")
	if out, err := exec.Command("go", "test", "-race=false", "-c", "-o", bin, ".").CombinedOutput(); err != nil {
		t.Fatalf("building the time limit test without -race: %v\n%s", err, out)
	}
	const name = "TestThreeTriesOfAnEditOfTheLargestDocumentFitInARequest"
	// -test.run succeeds when nothing matches: a renamed test must not pass unseen.
	cmd := exec.Command(bin, "-test.v", "-test.count=1", "-test.timeout=8m", "-test.run=^"+name+"$")
	cmd.Env = append(os.Environ(), sharedRunnerEnv+"=1")
	out, err := cmd.CombinedOutput()
	if err != nil || !strings.Contains(string(out), "--- PASS: "+name+" (") {
		t.Fatalf("%s did not pass without -race: %v\n%s", name, err, out)
	}
	for _, line := range strings.Split(string(out), "\n") {
		if strings.Contains(line, "3 tries") {
			t.Log(strings.TrimSpace(line)) // the time, in the log of CI
		}
	}
}
