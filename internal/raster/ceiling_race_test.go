//go:build race

package raster

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// CI runs the tests only with -race, where the ceiling of time (ceiling_test.go) is not
// compiled. This runs it in a process of its own, without it.
func TestTimeLimitWithoutRace(t *testing.T) {
	bin := filepath.Join(t.TempDir(), "raster.test")
	build := exec.Command("go", "test", "-race=false", "-c", "-o", bin, ".")
	// Like the image (Dockerfile). With cgo the whole stack of every thread counts in the kernel's
	// limit, and where stacks are 16 MB the largest drawings did not fit, or did now and then.
	build.Env = append(os.Environ(), "CGO_ENABLED=0")
	if out, err := build.CombinedOutput(); err != nil {
		t.Fatalf("building the ceiling test without -race: %v\n%s", err, out)
	}
	// Each of the eleven drawings has 25 s; the deadline of the outer test is what bounds it all.
	timeout := 8 * time.Minute
	if deadline, has := t.Deadline(); has {
		timeout = min(timeout, time.Until(deadline)-30*time.Second)
	}
	if timeout < 4*time.Minute {
		t.Fatalf("no time left for the ceiling test: %s", timeout)
	}
	out, err := exec.Command(bin, "-test.v", "-test.count=1", "-test.timeout="+timeout.String(),
		"-test.run=^(TestHostileDrawingsWithinTheTimeLimit|TestMappedMemoryIsNotTheCeiling)$").CombinedOutput()
	if err != nil {
		t.Fatalf("the ceiling test without -race (-test.timeout=%s): %v\n%s", timeout, err, out)
	}
	// -test.run succeeds when nothing matches: a renamed case must not pass unseen.
	if !strings.Contains(string(out), "--- PASS: TestMappedMemoryIsNotTheCeiling (") {
		t.Errorf("TestMappedMemoryIsNotTheCeiling did not run\n%s", out)
	}
	for _, name := range []string{
		"the_most_elements", "the_most_elements,_hatched", "hatched,_the_whole_picture", "the_most_ellipses,_dashed", "a_diagram_at_the_limits", "every_element_the_whole_picture", "every_element_a_large_photo",
		"every_element_a_heavy_icon", "the_most_text", "text_turned,_the_whole_picture", "photos_that_do_not_fit_in_memory",
	} {
		if !strings.Contains(string(out), "--- PASS: TestHostileDrawingsWithinTheTimeLimit/"+name+" (") {
			t.Errorf("%s did not run\n%s", name, out)
		}
	}
}
