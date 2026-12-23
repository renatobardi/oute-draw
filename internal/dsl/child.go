package dsl

import (
	"bufio"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"os/exec"
	"runtime/debug"
	"strconv"
	"time"

	"github.com/dop251/goja"

	"github.com/renatobardi/oute-draw/internal/child"
)

// The interpreter runs in a process of its own, the binary running itself. Loading the
// script takes about half a second and the shortest calls take a few milliseconds, so a
// process serves many calls, each in a fresh interpreter. It is thrown away when a call goes
// past the deadline or the memory, after maxUses calls, and after idleTime without one.

const (
	// ChildArg is the first argument with which the binary runs itself as the interpreter.
	ChildArg = "-run-dsl"

	// memoryCeiling fits the largest diagram of the language: 300 nodes and 600 connections
	// took between 288 and 320 MB.
	memoryCeiling = 384 << 20
	// dataSlack is what the kernel counts and the runtime does not hold: the heap grows by
	// blocks of 64 MB, and what it gave back stays mapped. That diagram left 62 MB of it.
	dataSlack = 96 << 20
	maxUses   = 200
	idleTime  = 2 * time.Minute
	// restTime is how long a process waits for the next call before it gives memory back.
	restTime = time.Second

	// maxAnswer bounds what is read back: a diagram at the ceiling of the language answers
	// with a few MB.
	maxAnswer = 64 << 20
)

// worker is one process with the script loaded.
type worker struct {
	cmd  *exec.Cmd
	in   io.WriteCloser
	out  *bufio.Reader
	said *child.Head
	uses int
	// gone closes when the process has ended; err is how, and only then may said be read.
	gone chan struct{}
	err  error
	idle *time.Timer
}

func (e *Engine) start() (*worker, error) {
	self, err := os.Executable()
	if err != nil {
		return nil, err
	}
	cmd := exec.Command(self, ChildArg, strconv.FormatUint(e.memory, 10))
	// Nothing from the server's environment: it has the database password in it.
	cmd.Env = []string{}
	w := &worker{cmd: cmd, said: &child.Head{Left: 512}, gone: make(chan struct{})}
	cmd.Stderr = w.said
	if w.in, err = cmd.StdinPipe(); err != nil {
		return nil, err
	}
	out, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	w.out = bufio.NewReader(out)
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	go func() {
		w.err = cmd.Wait()
		close(w.gone)
	}()
	return w, nil
}

// stop ends the process, whatever it is doing.
func (w *worker) stop() {
	_ = w.cmd.Process.Kill()
	<-w.gone
}

// take returns a process that is waiting for a call, or a new one.
func (e *Engine) take(ctx context.Context) (*worker, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	for len(e.idle) > 0 {
		w := e.idle[len(e.idle)-1]
		e.idle = e.idle[:len(e.idle)-1]
		w.idle.Stop()
		select {
		case <-w.gone: // it died while it waited
		default:
			return w, nil
		}
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	return e.start()
}

// put keeps the process for the next call.
func (e *Engine) put(w *worker) {
	if w.uses >= maxUses {
		w.stop()
		return
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	e.idle = append(e.idle, w)
	w.idle = time.AfterFunc(idleTime, func() {
		e.mu.Lock()
		defer e.mu.Unlock()
		for i, x := range e.idle {
			if x == w {
				e.idle = append(e.idle[:i], e.idle[i+1:]...)
				_ = w.cmd.Process.Kill()
				return
			}
		}
	})
}

// Close ends the processes that wait for a call. The server does not need it, as they leave
// with it; a test that makes many engines does.
func (e *Engine) Close() {
	e.mu.Lock()
	defer e.mu.Unlock()
	for _, w := range e.idle {
		w.idle.Stop()
		w.stop()
	}
	e.idle = nil
}

// ask makes one call in a process and reads why it died when it did.
func (e *Engine) ask(ctx context.Context, name string, args []any) (string, error) {
	w, err := e.take(ctx)
	if err != nil {
		return "", fmt.Errorf("diagram language: %w", err)
	}
	// The end of the process ends the reads and writes below.
	stop := context.AfterFunc(ctx, func() { _ = w.cmd.Process.Kill() })
	answer, err := w.exchange(e.script, name, args)
	if !stop() || err != nil {
		w.stop()
		if ctx.Err() != nil {
			return "", ctx.Err()
		}
		if child.OutOfMemory(w.err, w.said.Bytes()) {
			return "", ErrTooHeavy
		}
		return "", fmt.Errorf("diagram language: %w (%v)", err, w.err)
	}
	e.put(w)
	if string(answer[0]) != "ok" {
		return "", fmt.Errorf("diagram language: %s", answer[1])
	}
	return string(answer[1]), nil
}

// exchange sends one call, after the script when it is the first, and reads the answer.
func (w *worker) exchange(script []byte, name string, args []any) ([][]byte, error) {
	if w.uses == 0 {
		if err := send(w.in, script); err != nil {
			return nil, err
		}
	}
	w.uses++
	parts := [][]byte{[]byte(name)}
	for _, a := range args {
		kind, data := "s", []byte(nil)
		switch v := a.(type) {
		case string:
			data = []byte(v)
		case []byte:
			kind, data = "b", v
		default:
			return nil, fmt.Errorf("argument of type %T", a)
		}
		parts = append(parts, []byte(kind), data)
	}
	if err := send(w.in, parts...); err != nil {
		return nil, err
	}
	answer, err := receive(w.out, maxAnswer)
	if err == nil && len(answer) != 2 {
		err = errors.New("malformed answer")
	}
	return answer, err
}

// A message is a count of parts and then each part after its size, all as 32-bit numbers.
func send(to io.Writer, parts ...[]byte) error {
	w := bufio.NewWriter(to)
	_ = binary.Write(w, binary.BigEndian, uint32(len(parts)))
	for _, p := range parts {
		_ = binary.Write(w, binary.BigEndian, uint32(len(p)))
		_, _ = w.Write(p)
	}
	return w.Flush() // the first error of all the writes
}

// receive reads one message of up to limit bytes.
func receive(from io.Reader, limit int) ([][]byte, error) {
	var n uint32
	if err := binary.Read(from, binary.BigEndian, &n); err != nil {
		return nil, err
	}
	var parts [][]byte
	for range n {
		var size uint32
		if err := binary.Read(from, binary.BigEndian, &size); err != nil {
			return nil, err
		}
		if limit -= 4 + int(size); limit < 0 {
			return nil, errors.New("message too large")
		}
		part := make([]byte, size)
		if _, err := io.ReadFull(from, part); err != nil {
			return nil, err
		}
		parts = append(parts, part)
	}
	return parts, nil
}

// RunChild is the process of the interpreter: the script on stdin and then the calls, one
// answer to each on stdout. args are what follows ChildArg. It returns the exit code.
func RunChild(args []string, in io.Reader, out io.Writer) int {
	if len(args) != 1 {
		return 2
	}
	ceiling, err := strconv.ParseUint(args[0], 10, 64)
	if err != nil {
		return 2
	}
	child.Limit(ceiling, dataSlack)
	// The collector works harder before the ceiling is reached, instead of after.
	debug.SetMemoryLimit(int64(ceiling - ceiling/8))
	r := bufio.NewReader(in)
	prog, err := load(r)
	rest := time.AfterFunc(restTime, debug.FreeOSMemory)
	for {
		call, rerr := receive(r, math.MaxInt)
		if rerr != nil {
			return 0 // the server closed the pipe, or is gone
		}
		rest.Stop()
		text, cerr := "", err
		if cerr == nil {
			text, cerr = run(prog, string(call[0]), arguments(call[1:]))
		}
		status := "ok"
		if cerr != nil {
			status, text = "error", cerr.Error()
		}
		if send(out, []byte(status), []byte(text)) != nil {
			return 1
		}
		rest.Reset(restTime)
	}
}

func load(r io.Reader) (*goja.Program, error) {
	script, err := receive(r, math.MaxInt)
	if err != nil {
		return nil, err
	}
	return goja.Compile("dsl.js", string(script[0]), false)
}

func arguments(parts [][]byte) []any {
	var args []any
	for i := 0; i+1 < len(parts); i += 2 {
		if parts[i][0] == 'b' {
			args = append(args, parts[i+1])
		} else {
			args = append(args, string(parts[i+1]))
		}
	}
	return args
}
