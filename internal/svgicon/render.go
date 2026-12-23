package svgicon

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"image"
	"image/png"
	"io"
	"math"
	"os"
	"os/exec"
	"runtime"
	"strconv"
	"syscall"
	"time"

	"github.com/srwiley/oksvg"
	"github.com/srwiley/rasterx"
)

const (
	// Side is the width and height of the stored icon, in pixels.
	Side = 128
	// ChildArg is the first argument with which the binary runs itself as the painter.
	ChildArg = "-paint-icon"
	// maxPNG is more than Side×Side RGBA pixels can encode to.
	maxPNG = 128 << 10
	// exitMemory is how the painter says it passed its memory ceiling.
	exitMemory = 3
)

var (
	// ErrTooHeavy is an SVG that did not get painted within the time or memory allowed.
	ErrTooHeavy = errors.New("the SVG takes too much to draw")
	// ErrBusy: other uploads held every painter for too long.
	ErrBusy = errors.New("too many icons being converted")
)

// Painter converts uploads, a few at a time.
type Painter struct {
	timeout time.Duration
	wait    time.Duration
	memory  uint64
	slots   chan struct{}
}

func NewPainter() *Painter {
	return &Painter{timeout: 5 * time.Second, wait: 5 * time.Second, memory: 192 << 20, slots: make(chan struct{}, 2)}
}

// PNG cleans an uploaded SVG and paints it as a Side×Side PNG, centred, on a
// transparent background. The painting happens in a child process: a file that loops,
// allocates without end or makes the renderer panic takes only that process with it.
func (p *Painter) PNG(ctx context.Context, upload []byte) ([]byte, error) {
	clean, err := Clean(upload)
	if err != nil {
		return nil, err
	}
	wait := time.NewTimer(p.wait)
	defer wait.Stop()
	select {
	case p.slots <- struct{}{}:
	case <-wait.C:
		return nil, ErrBusy
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	defer func() { <-p.slots }()

	self, err := os.Executable()
	if err != nil {
		return nil, fmt.Errorf("icon painter: %w", err)
	}
	run, cancel := context.WithTimeout(ctx, p.timeout)
	defer cancel()
	cmd := exec.CommandContext(run, self, ChildArg, strconv.FormatUint(p.memory, 10))
	// Nothing from the server's environment: it has the database password in it.
	cmd.Env = []string{}
	cmd.Stdin = bytes.NewReader(clean)
	out := &limited{left: maxPNG}
	cmd.Stdout = out
	// The kernel limit (limitData) kills the painter through the Go runtime, which says so here.
	said := &head{left: 512}
	cmd.Stderr = said
	cmd.WaitDelay = time.Second
	err = cmd.Run()
	var exit *exec.ExitError
	switch {
	case ctx.Err() != nil:
		return nil, ctx.Err()
	case run.Err() != nil:
		return nil, ErrTooHeavy
	case errors.As(err, &exit) && exit.ExitCode() == exitMemory:
		return nil, ErrTooHeavy
	case errors.As(err, &exit) && refusedMemory(said.Bytes()):
		return nil, ErrTooHeavy
	case errors.As(err, &exit):
		return nil, ErrInvalid
	case err != nil:
		return nil, fmt.Errorf("icon painter: %w", err)
	}
	// The answer is checked like any other input before it is stored.
	cfg, err := png.DecodeConfig(bytes.NewReader(out.Bytes()))
	if err != nil || cfg.Width != Side || cfg.Height != Side {
		return nil, ErrInvalid
	}
	return out.Bytes(), nil
}

// refusedMemory reports a painter that the kernel limit stopped. The runtime mostly says
// "out of memory"; now and then it trips on the memory it did not get, and what comes first
// is its own fatal signal. A crash of the renderer is a panic, which starts another way.
func refusedMemory(said []byte) bool {
	return bytes.Contains(said, []byte("out of memory")) || bytes.HasPrefix(said, []byte("SIGSEGV: "))
}

type limited struct {
	bytes.Buffer
	left int
}

func (l *limited) Write(p []byte) (int, error) {
	if len(p) > l.left {
		return 0, errors.New("painter wrote too much")
	}
	l.left -= len(p)
	return l.Buffer.Write(p)
}

// head keeps the first bytes written and drops the rest without failing the writer.
type head struct {
	bytes.Buffer
	left int
}

func (h *head) Write(p []byte) (int, error) {
	n := len(p)
	if h.left > 0 {
		h.Buffer.Write(p[:min(len(p), h.left)])
		h.left -= min(len(p), h.left)
	}
	return n, nil
}

// RunChild is the painter process: a clean SVG on stdin, the PNG on stdout. args are
// what follows ChildArg. It returns the exit code.
func RunChild(args []string, in io.Reader, out io.Writer) int {
	if len(args) != 1 {
		return 2
	}
	ceiling, err := strconv.ParseUint(args[0], 10, 64)
	if err != nil {
		return 2
	}
	limitData(ceiling)
	// Once before any work, so a ceiling already passed does not depend on scheduling.
	checkMemory(ceiling)
	go func() {
		for {
			time.Sleep(10 * time.Millisecond)
			checkMemory(ceiling)
		}
	}()
	data, err := io.ReadAll(io.LimitReader(in, 2*MaxSize))
	if err != nil {
		return 1
	}
	img, err := paint(data)
	if err != nil {
		return 1
	}
	if err := png.Encode(out, img); err != nil {
		return 1
	}
	return 0
}

// dataSlack is what the kernel limit leaves above the sampled ceiling: the runtime's own
// structures, which the sampler counts too.
const (
	dataSlack = 16 << 20
	minData   = 64 << 20
)

// limitData asks the kernel to refuse memory past the ceiling. The sampler below looks
// every 10 ms, and one path with a dash that is far too fine allocates hundreds of MB in
// that time; the kernel does not wait. Best effort: where the limit cannot be set (or does
// not count the heap), the sampler is still there.
func limitData(ceiling uint64) {
	// Below minData, and under the race detector (tests only), the runtime cannot even start; the sampler alone answers.
	if raceBuild || ceiling < minData {
		return
	}
	limit := ceiling + dataSlack
	_ = syscall.Setrlimit(syscall.RLIMIT_DATA, &syscall.Rlimit{Cur: limit, Max: limit})
}

func checkMemory(ceiling uint64) {
	var m runtime.MemStats
	runtime.ReadMemStats(&m)
	if m.Sys-m.HeapReleased > ceiling {
		os.Exit(exitMemory)
	}
}

func paint(data []byte) (image.Image, error) {
	icon, err := oksvg.ReadIconStream(bytes.NewReader(data), oksvg.IgnoreErrorMode)
	if err != nil {
		return nil, err
	}
	box := icon.ViewBox
	if !(box.W > 0) || !(box.H > 0) {
		return nil, ErrInvalid
	}
	scale := Side / math.Max(box.W, box.H)
	// Not SetTarget: it gets a viewBox that does not start at the origin wrong.
	icon.Transform = rasterx.Identity.
		Translate((Side-box.W*scale)/2, (Side-box.H*scale)/2).
		// The hair of difference between the axes is on purpose: with an even scale the
		// renderer leaves stroke widths and dashes in pixels, and with an uneven one it
		// strokes in the file's own units, which is what SVG says.
		Scale(scale*(1+1e-6), scale).
		Translate(-box.X, -box.Y)
	img := image.NewRGBA(image.Rect(0, 0, Side, Side))
	icon.Draw(rasterx.NewDasher(Side, Side, rasterx.NewScannerGV(Side, Side, img, img.Bounds())), 1)
	for i := 3; i < len(img.Pix); i += 4 {
		if img.Pix[i] != 0 {
			return img, nil
		}
	}
	// Nothing was painted: an empty square is not an icon.
	return nil, ErrInvalid
}
