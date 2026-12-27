// Package raster paints a drawing as a PNG, without a browser: what an agent that sees
// pictures needs to look at what it made (#367).
//
// It draws what internal/render writes as SVG, and the same way: the shapes are that
// package's own SVG, painted here; text and images, which that painter does not draw, are
// laid over in the order of the drawing. The text is set in the Go fonts, which travel
// inside the binary; a line too wide for its box is made smaller until it fits.
//
// A drawing comes from files anybody may have made, and its images from anybody who may
// edit it. So the painting happens in a child process with a ceiling of time and of
// memory, like the icon painter (internal/svgicon): an input that loops or allocates
// without end takes only that process with it.
package raster

import (
	"bytes"
	"context"
	"encoding/gob"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/png"
	"io"
	"log/slog"
	"math"
	"os"
	"os/exec"
	"runtime/debug"
	"slices"
	"strconv"
	"time"

	"github.com/renatobardi/oute-draw/internal/child"
	"github.com/renatobardi/oute-draw/internal/render"
)

const (
	// ChildArg is the first argument with which the binary runs itself as the painter.
	ChildArg = "-paint-scene"

	// DefaultWidth is how wide a picture is, at most, when nobody says; MaxWidth and
	// MinWidth are what may be asked for.
	DefaultWidth = 1600
	MaxWidth     = 2400
	MinWidth     = 64
	// MaxPixels bounds the picture whatever its shape. The painter holds some 14 bytes a
	// pixel (the picture and what the scanner keeps of it): 4 million are about 60 MB.
	MaxPixels = 4_000_000
	// MaxPNG is the largest file the painter may hand back.
	MaxPNG = 16 << 20

	// dataSlack is what the kernel counts and the runtime does not hold: the heap grows by
	// 64 MB at a time, and memory given back still counts (see dsl). The most text holds
	// up to some 205 MB and has the kernel count 331, measured on a busy machine.
	dataSlack = 96 << 20
	// exitEmpty is how the painter says there was nothing to draw.
	exitEmpty = 4
)

var (
	// ErrTooHeavy is a drawing that did not get painted within the time or memory allowed.
	ErrTooHeavy = errors.New("the drawing takes too much to paint")
	// ErrBusy: other pictures held every painter for too long.
	ErrBusy = errors.New("too many pictures being painted")
	// ErrEmpty: the drawing has nothing to show.
	ErrEmpty = errors.New("the drawing is empty")
)

// Request is one drawing to paint.
type Request struct {
	// Elements as they are stored; the deleted ones are left out.
	Elements []json.RawMessage
	// Files are the images of the drawing, by id.
	Files map[string]render.File
	// Background is the colour of the page.
	Background string
	// Width is the most pixels across; 0 is DefaultWidth.
	Width int
}

// Painter paints drawings, a few at a time.
type Painter struct {
	timeout time.Duration
	wait    time.Duration
	memory  uint64
	slots   chan struct{}
}

func NewPainter() *Painter {
	// One at a time: a picture of an ordinary diagram takes a fraction of a second, and the
	// memory of the painter is what the machine has least of. The ceiling of memory is what
	// the largest drawing the server takes was measured to need (the most elements, or the
	// most text, at the largest picture), with room.
	return &Painter{timeout: 15 * time.Second, wait: 5 * time.Second, memory: 320 << 20, slots: make(chan struct{}, 1)}
}

// NewPainterFor is NewPainter with other limits, for a test: how long one picture may
// take, how long a call waits for a painter, and how many paint at once.
func NewPainterFor(timeout, wait time.Duration, slots int) *Painter {
	p := NewPainter()
	p.timeout, p.wait, p.slots = timeout, wait, make(chan struct{}, slots)
	return p
}

// PNG paints the drawing. Width out of range is the caller's to refuse; here it is clamped.
func (p *Painter) PNG(ctx context.Context, req Request) ([]byte, error) {
	req.Width = min(max(req.Width, 0), MaxWidth)
	var in bytes.Buffer
	if err := send(&in, req); err != nil {
		return nil, fmt.Errorf("scene painter: %w", err)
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
		return nil, fmt.Errorf("scene painter: %w", err)
	}
	run, cancel := context.WithTimeout(ctx, p.timeout)
	defer cancel()
	cmd := exec.CommandContext(run, self, ChildArg, strconv.FormatUint(p.memory, 10))
	// Nothing from the server's environment: it has the database password in it.
	cmd.Env = []string{}
	cmd.Stdin = &in
	out := &limited{left: MaxPNG}
	cmd.Stdout = out
	said := &child.Head{Left: 512}
	cmd.Stderr = said
	cmd.WaitDelay = time.Second
	err = cmd.Run()
	var exit *exec.ExitError
	switch {
	case ctx.Err() != nil:
		return nil, ctx.Err()
	case run.Err() != nil:
		return nil, ErrTooHeavy
	case errors.As(err, &exit) && exit.ExitCode() == exitEmpty:
		return nil, ErrEmpty
	case child.OutOfMemory(err, said.Bytes()):
		return nil, ErrTooHeavy
	case errors.As(err, &exit):
		// A crash of the painter on this drawing: nothing the caller can mend but the drawing.
		return nil, fmt.Errorf("%w: the painter stopped (%s)", ErrTooHeavy, bytes.TrimSpace(said.Bytes()))
	case err != nil:
		return nil, fmt.Errorf("scene painter: %w", err)
	}
	// What the painter said about files it left out or painted in part: logged, not hidden.
	if said.Len() > 0 {
		slog.Warn("scene painter", "said", string(bytes.TrimSpace(said.Bytes())))
	}
	// The answer is checked like any other input before it goes out.
	cfg, err := png.DecodeConfig(bytes.NewReader(out.Bytes()))
	if err != nil || cfg.Width < 1 || cfg.Height < 1 || cfg.Width*cfg.Height > MaxPixels {
		return nil, fmt.Errorf("scene painter: answered something that is not the picture")
	}
	return out.Bytes(), nil
}

// send writes the request in parts: the elements a lot at a time and each file by itself.
// Sent whole, the painter would hold the message, what was read of it and the leftovers of
// growing the buffer, all at once: several times the drawing, out of the memory it paints with.
func send(w io.Writer, req Request) error {
	enc := gob.NewEncoder(w)
	head := Request{Background: req.Background, Width: req.Width}
	if err := enc.Encode(part{Head: head, Elements: len(req.Elements), Files: len(req.Files)}); err != nil {
		return err
	}
	for lot := range slices.Chunk(req.Elements, maxRun) {
		if err := enc.Encode(lot); err != nil {
			return err
		}
	}
	for id, f := range req.Files {
		if err := enc.Encode(id); err != nil {
			return err
		}
		if err := enc.Encode(f); err != nil {
			return err
		}
	}
	return nil
}

// part opens a request: what is small in it, and how much of the rest follows.
type part struct {
	Head            Request
	Elements, Files int
}

func receive(r io.Reader) (Request, error) {
	dec := gob.NewDecoder(r)
	var p part
	if err := dec.Decode(&p); err != nil {
		return Request{}, err
	}
	req := p.Head
	req.Files = map[string]render.File{}
	for len(req.Elements) < p.Elements {
		var lot []json.RawMessage
		if err := dec.Decode(&lot); err != nil {
			return req, err
		}
		if len(lot) == 0 {
			return req, io.ErrUnexpectedEOF
		}
		req.Elements = append(req.Elements, lot...)
	}
	for range p.Files {
		var id string
		var f render.File
		if err := errors.Join(dec.Decode(&id), dec.Decode(&f)); err != nil {
			return req, err
		}
		req.Files[id] = f
	}
	return req, nil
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

// RunChild is the painter process: a Request on stdin, the PNG on stdout. args are what
// follows ChildArg. It returns the exit code.
func RunChild(args []string, in io.Reader, out io.Writer) int {
	if len(args) != 1 {
		return 2
	}
	ceiling, err := strconv.ParseUint(args[0], 10, 64)
	if err != nil || ceiling > math.MaxInt64 {
		return 2
	}
	child.Limit(ceiling, dataSlack)
	// What the painter holds is small next to what it throws away while reading elements, so
	// the collector runs before the garbage doubles the heap, and harder from half the ceiling on.
	debug.SetGCPercent(30)
	debug.SetMemoryLimit(int64(ceiling / 2))
	req, err := receive(in)
	if err != nil {
		return 1
	}
	img, err := Paint(req)
	if errors.Is(err, ErrEmpty) {
		return exitEmpty
	}
	if err != nil {
		return 1
	}
	// Fast, not small: the picture is read once.
	enc := png.Encoder{CompressionLevel: png.BestSpeed}
	if err := enc.Encode(out, img); err != nil {
		return 1
	}
	return 0
}

var _ image.Image = (*image.RGBA)(nil)
