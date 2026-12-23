package child

import (
	"os"
	"os/exec"
	"testing"
)

func TestOutOfMemory(t *testing.T) {
	if _, err := exec.LookPath("sh"); err != nil {
		t.Skip("needs a shell")
	}
	for name, c := range map[string]struct {
		script, said string
		want         bool
	}{
		"the sampler":            {"exit 3", "", true},
		"runtime, out of memory": {"exit 2", "fatal error: runtime: out of memory\n", true},
		"runtime, cannot":        {"exit 2", "fatal error: runtime: cannot allocate memory\n", true},
		"runtime, signal":        {"exit 2", "SIGSEGV: segmentation violation\n", true},
		"killed by the kernel":   {"kill -9 $$", "", true},
		"a crash of the code":    {"exit 2", "panic: runtime error: index out of range\n", false},
		"wrong arguments":        {"exit 2", "", false},
		"refused by itself":      {"exit 1", "", false},
	} {
		if got := OutOfMemory(exec.Command("sh", "-c", c.script).Run(), []byte(c.said)); got != c.want {
			t.Errorf("%s: %v, want %v", name, got, c.want)
		}
	}
	if OutOfMemory(nil, nil) || OutOfMemory(os.ErrNotExist, []byte("out of memory")) {
		t.Error("a process that did not die of it")
	}
}
