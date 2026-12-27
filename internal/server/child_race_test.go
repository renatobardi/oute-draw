//go:build race

package server

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
)

// The race detector makes the diagram language several times slower, and every server of this
// suite starts a process of its own for it. What the detector is here for is the server, so the
// processes it starts run a copy of this binary built without it. The packages dsl, raster and
// svgicon still run their own processes under the detector.

// plainChild is where the copy is: beside the test binary, since the process gets no
// environment to be told of it.
func plainChild() (string, error) {
	self, err := os.Executable()
	return self + ".plain", err
}

// buildPlainChild compiles the copy and returns what removes it.
func buildPlainChild() (func(), error) {
	bin, err := plainChild()
	if err != nil {
		return nil, err
	}
	build := exec.Command("go", "test", "-race=false", "-c", "-o", bin, ".")
	// Like the image (Dockerfile), and as raster's ceiling test does: without cgo the memory limit
	// of the process does not count the stacks of the C library.
	build.Env = append(os.Environ(), "CGO_ENABLED=0")
	if out, err := build.CombinedOutput(); err != nil {
		return nil, fmt.Errorf("building the processes of the server without -race: %w\n%s", err, out)
	}
	return func() { _ = os.Remove(bin) }, nil
}

// becomePlainChild turns this process into the copy: same process id, arguments and pipes.
func becomePlainChild() {
	bin, err := plainChild()
	if err == nil {
		err = syscall.Exec(bin, append([]string{filepath.Base(bin)}, os.Args[1:]...), os.Environ())
	}
	fmt.Fprintln(os.Stderr, "starting the process without -race:", err)
	os.Exit(1)
}
