// Package child is what the processes the server starts of itself have in common: a memory
// ceiling the process puts on itself, and how the server reads why one died. The icon painter
// (internal/svgicon) and the diagram language (internal/dsl) run this way, so an input that
// allocates without end takes only its own process with it.
package child

import (
	"bytes"
	"errors"
	"os"
	"os/exec"
	"runtime/metrics"
	"syscall"
	"time"
)

const (
	// exitMemory is how a process says it passed its memory ceiling.
	exitMemory = 3
	// exitRuntime is the exit code of a Go program that crashed.
	exitRuntime = 2
	// Below minData the runtime cannot even start; the sampler alone answers.
	minData = 64 << 20
)

// Limit puts the ceiling on this process, in two ways: the kernel refuses memory past
// ceiling+slack, and a sampler looks at what the runtime holds. slack is what the kernel's
// count has that the sampler's does not.
//
// The process also offers itself to the kernel as the first to go when the machine runs out,
// before the server, and leaves when the server that started it is gone.
func Limit(ceiling, slack uint64) {
	limitData(ceiling, slack)
	_ = os.WriteFile("/proc/self/oom_score_adj", []byte("1000"), 0)
	parent := os.Getppid()
	// Once before any work, so a ceiling already passed does not depend on scheduling.
	checkMemory(ceiling)
	go func() {
		for {
			time.Sleep(10 * time.Millisecond)
			checkMemory(ceiling)
			if os.Getppid() != parent {
				os.Exit(0)
			}
		}
	}()
}

// limitData asks the kernel to refuse memory past the ceiling. The sampler looks every
// 10 ms, and one hostile input allocates hundreds of MB in that time; the kernel does not
// wait. Best effort: where the limit cannot be set (or does not count the heap), the sampler
// is still there.
func limitData(ceiling, slack uint64) {
	// Under the race detector (tests only) the runtime cannot start with it either.
	if Race || ceiling < minData {
		return
	}
	limit := ceiling + slack
	_ = syscall.Setrlimit(syscall.RLIMIT_DATA, &syscall.Rlimit{Cur: limit, Max: limit})
}

// checkMemory reads what the runtime holds. runtime.ReadMemStats says the same, but it stops
// the program every time, which made the longest diagrams 10% slower.
func checkMemory(ceiling uint64) {
	m := []metrics.Sample{{Name: "/memory/classes/total:bytes"}, {Name: "/memory/classes/heap/released:bytes"}}
	metrics.Read(m)
	if m[0].Value.Uint64()-m[1].Value.Uint64() > ceiling {
		os.Exit(exitMemory)
	}
}

// OutOfMemory reports, from the error of the process and the start of what it wrote on
// stderr, that memory is what stopped it. The kernel limit kills it through the Go runtime,
// which says so in several ways ("fatal error: out of memory", "runtime: cannot allocate
// memory", or its own fatal signal when it trips on the memory it did not get). What they
// have in common is that the runtime dies by itself: a crash of the code it runs is a panic,
// which starts another way. A kill the server did not send is the kernel's, when the machine
// (or the container) ran out: the caller looks first at whether the kill was its own.
func OutOfMemory(err error, said []byte) bool {
	var exit *exec.ExitError
	if !errors.As(err, &exit) {
		return false
	}
	if status, ok := exit.Sys().(syscall.WaitStatus); ok && status.Signaled() {
		return status.Signal() == syscall.SIGKILL
	}
	return exit.ExitCode() == exitMemory ||
		exit.ExitCode() == exitRuntime && len(said) > 0 && !bytes.HasPrefix(said, []byte("panic: "))
}

// Head keeps the first Left bytes written and drops the rest without failing the writer.
type Head struct {
	bytes.Buffer
	Left int
}

func (h *Head) Write(p []byte) (int, error) {
	n := len(p)
	if h.Left > 0 {
		h.Buffer.Write(p[:min(len(p), h.Left)])
		h.Left -= min(len(p), h.Left)
	}
	return n, nil
}
