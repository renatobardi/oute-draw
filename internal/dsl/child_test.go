package dsl

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"runtime"
	"strconv"
	"syscall"
	"testing"
	"time"

	"github.com/renatobardi/oute-draw/internal/child"
)

// The interpreter is the binary running itself: under `go test` that is the test binary.
func TestMain(m *testing.M) {
	if len(os.Args) > 1 && os.Args[1] == ChildArg {
		os.Exit(RunChild(os.Args[2:], os.Stdin, os.Stdout))
	}
	if len(os.Args) > 1 && os.Args[1] == serverArg {
		// A server that starts a call that never ends, says which process runs it, and dies.
		w, err := New(eating(`for (;;);`), 1, time.Second).load(context.Background())
		if err != nil {
			os.Exit(1)
		}
		_ = send(w.in, []byte("drawCode"))
		time.Sleep(300 * time.Millisecond)
		fmt.Print(w.cmd.Process.Pid)
		os.Exit(0)
	}
	os.Exit(m.Run())
}

const serverArg = "-test-server"

// hungry are ways to ask for memory without end: little by little, in one allocation, and
// inside one function of the interpreter, where an interrupt does not reach.
var hungry = map[string]string{
	"objects":     `const a = []; for (;;) a.push({ x: [1, 2, 3], y: {} })`,
	"text":        `let s = "é".repeat(1 << 20); for (;;) s += s`,
	"one repeat":  `return "x".repeat(2 ** 31 - 2).length`,
	"one buffer":  `return new Uint8Array(2 ** 31 - 1).fill(1).length`,
	"sparse join": `return new Array(2 ** 30).join("xx").length`,
}

func eating(body string) []byte { return []byte(`globalThis.drawCode = () => { ` + body + ` }`) }

// Code that asks for too much memory is refused within the deadline, and takes nobody along:
// the next call answers.
func TestMemoryCeiling(t *testing.T) {
	const deadline = 15 * time.Second
	for name, body := range hungry {
		t.Run(name, func(t *testing.T) {
			e := New(eating(body), 1, deadline)
			start := time.Now()
			_, err := e.Code(context.Background(), nil)
			took := time.Since(start)
			t.Logf("%v after %v", err, took.Round(time.Millisecond))
			if err == nil {
				t.Fatal("it answered")
			}
			if took > deadline+3*time.Second {
				t.Errorf("%v, over the deadline of %v", took, deadline)
			}
			if name == "objects" && !child.Race && !errors.Is(err, ErrTooHeavy) {
				t.Errorf("err = %v, want ErrTooHeavy", err)
			}
			if n := len(e.idle); errors.Is(err, ErrTimeout) && n != 0 {
				t.Errorf("%d processes kept after it", n)
			}
			e.script = []byte(`globalThis.drawCode = () => "ok"`)
			e.idle = nil
			if got, err := e.Code(context.Background(), nil); err != nil || got != "ok" {
				t.Errorf("the next call = %q, %v", got, err)
			}
		})
	}
	if !errors.Is(ErrTooHeavy, ErrTimeout) {
		t.Error("ErrTooHeavy must read as ErrTimeout where only that is known")
	}
}

// What the kernel saw the process hold, with the ceiling the server uses.
func TestMemoryCeilingHolds(t *testing.T) {
	if runtime.GOOS != "linux" {
		t.Skip("the peak is read in KB, as Linux reports it")
	}
	if child.Race {
		t.Skip("the kernel limit is off under the race detector; the production binary is not built with it")
	}
	for name, body := range hungry {
		e := New(eating(body), 1, 15*time.Second)
		w, err := e.load(context.Background())
		if err != nil {
			t.Fatal(err)
		}
		_, _ = w.call("drawCode", nil)
		w.stop()
		peak := uint64(w.cmd.ProcessState.SysUsage().(*syscall.Rusage).Maxrss) << 10
		t.Logf("%s: peak %d MB", name, peak>>20)
		if peak > memoryCeiling+dataSlack/2 {
			t.Errorf("%s: peak %d MB, ceiling %d MB", name, peak>>20, memoryCeiling>>20)
		}
	}
}

// One process serves the calls that come one after the other, each with a clean interpreter,
// and is replaced after maxUses.
func TestProcessIsReusedAndReplaced(t *testing.T) {
	e := New([]byte(`globalThis.n = 0; globalThis.drawCode = () => String(++n)`), 1, 5*time.Second)
	pid := 0
	for i := range 5 {
		got, err := e.Code(context.Background(), nil)
		if err != nil || got != "1" {
			t.Fatalf("call %d = %q, %v: something was left from the call before", i, got, err)
		}
		if now := e.idle[0].cmd.Process.Pid; i > 0 && now != pid {
			t.Fatalf("call %d ran in another process", i)
		} else {
			pid = now
		}
	}
	e.idle[0].uses = maxUses - 1
	if _, err := e.Code(context.Background(), nil); err != nil || len(e.idle) != 0 {
		t.Fatalf("err %v, %d processes kept after the last use", err, len(e.idle))
	}
	// A long call is the last of its process.
	if _, err := e.Code(context.Background(), nil); err != nil {
		t.Fatal(err)
	}
	w := e.take()
	if e.put(w, heavyCall); len(e.idle) != 0 {
		t.Fatal("the process of a long call was kept")
	}
	// One that dies while it waits is not noticed by who calls next.
	if _, err := e.Code(context.Background(), nil); err != nil {
		t.Fatal(err)
	}
	e.idle[0].stop()
	if got, err := e.Code(context.Background(), nil); err != nil || got != "1" {
		t.Fatalf("after the death of the idle one: %q, %v", got, err)
	}
}

// The process has nothing of the server's environment.
func TestProcessHasNoEnvironment(t *testing.T) {
	if runtime.GOOS != "linux" {
		t.Skip("reads /proc")
	}
	t.Setenv("DRAW_DATABASE_URL", "postgres://segredo")
	e := New([]byte(`globalThis.drawCode = () => "ok"`), 1, 5*time.Second)
	if _, err := e.Code(context.Background(), nil); err != nil {
		t.Fatal(err)
	}
	env, err := os.ReadFile("/proc/" + strconv.Itoa(e.idle[0].cmd.Process.Pid) + "/environ")
	if err != nil || len(env) != 0 {
		t.Fatalf("environment of the process = %q, %v", env, err)
	}
}

// A process whose server is gone leaves, even in the middle of a call.
func TestProcessLeavesWithItsServer(t *testing.T) {
	if runtime.GOOS != "linux" {
		t.Skip("reads /proc")
	}
	self, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	out, err := exec.Command(self, serverArg).Output()
	if err != nil {
		t.Fatal(err)
	}
	pid := string(out)
	for range 100 {
		// Gone, or a zombie that nobody is there to collect.
		stat, err := os.ReadFile("/proc/" + pid + "/status")
		if err != nil || bytes.Contains(stat, []byte("State:\tZ")) {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("process %s is still there", pid)
}
