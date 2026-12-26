//go:build race || cgo

package raster

import (
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"
)

// CI runs the tests only with -race, where the ceiling of time (ceiling_test.go) is not
// compiled. This runs it in a process of its own, without it, and without cgo: the painter
// is the binary running itself, and the one that goes to production is built that way.
func TestTimeLimitWithoutRace(t *testing.T) {
	bin := filepath.Join(t.TempDir(), "raster.test")
	build := exec.Command("go", "test", "-race=false", "-c", "-o", bin, ".")
	build.Env = append(build.Environ(), "CGO_ENABLED=0")
	if out, err := build.CombinedOutput(); err != nil {
		t.Fatalf("building the ceiling test without -race and cgo: %v\n%s", err, out)
	}
	// Each of the nine drawings has 25 s; the deadline of the outer test is what bounds it all.
	timeout := 8 * time.Minute
	if deadline, has := t.Deadline(); has {
		timeout = min(timeout, time.Until(deadline)-30*time.Second)
	}
	if timeout < 4*time.Minute {
		t.Fatalf("no time left for the ceiling test: %s", timeout)
	}
	largestStacks(t)
	out, err := exec.Command(bin, "-test.v", "-test.count=1", "-test.timeout="+timeout.String(),
		"-test.run=^TestHostileDrawingsWithinTheTimeLimit$").CombinedOutput()
	if err != nil {
		t.Fatalf("the ceiling test without -race (-test.timeout=%s): %v\n%s", timeout, err, out)
	}
	// -test.run succeeds when nothing matches: a renamed case must not pass unseen.
	for _, name := range []string{
		"the_most_elements", "the_most_ellipses,_dashed", "a_diagram_at_the_limits", "every_element_the_whole_picture", "every_element_a_large_photo",
		"every_element_a_heavy_icon", "the_most_text", "text_turned,_the_whole_picture", "photos_that_do_not_fit_in_memory",
	} {
		if !strings.Contains(string(out), "--- PASS: TestHostileDrawingsWithinTheTimeLimit/"+name+" (") {
			t.Errorf("%s did not run\n%s", name, out)
		}
	}
}

// largestStacks raises the stack limit, which the processes started from here inherit, as
// far as this process may (64 MB is plenty). A cgo binary maps a stack of that size for each
// thread, and the kernel counts them all against the painter's ceiling of memory: with the
// 16 MB of the CI runners the largest text was refused now and then, for memory the server's
// binary, which has no cgo, never asks for. With this, that mistake fails every time.
func largestStacks(t *testing.T) {
	t.Helper()
	var was syscall.Rlimit
	if err := syscall.Getrlimit(syscall.RLIMIT_STACK, &was); err != nil {
		t.Fatal(err)
	}
	more := was
	more.Cur = max(was.Cur, min(was.Max, 64<<20))
	if err := syscall.Setrlimit(syscall.RLIMIT_STACK, &more); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = syscall.Setrlimit(syscall.RLIMIT_STACK, &was) })
}
