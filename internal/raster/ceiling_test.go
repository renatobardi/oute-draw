//go:build !race

// The race detector slows the painter several times over, so a ceiling of time means
// nothing under it: these run with `make test`, without -race, and in CI through
// TestTimeLimitWithoutRace (ceiling_race_test.go).

package raster

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/png"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/renatobardi/oute-draw/internal/render"
)

// maxElements is scene.MaxElements: the most a drawing may have.
const maxElements = 50_000

// noise is a picture that does not compress, side by side pixels.
func noise(side int) []byte {
	img := image.NewRGBA(image.Rect(0, 0, side, side))
	x := uint32(1)
	for i := range img.Pix {
		x = x*1664525 + 1013904223
		img.Pix[i] = byte(x >> 24)
	}
	for i := 3; i < len(img.Pix); i += 4 {
		img.Pix[i] = 255
	}
	var b bytes.Buffer
	_ = (&png.Encoder{CompressionLevel: png.BestSpeed}).Encode(&b, img)
	return b.Bytes()
}

// hostile are the drawings that cost the most to paint, each with why.
func hostile() map[string]Request {
	grid := func(kind, more string) []json.RawMessage {
		out := make([]json.RawMessage, 0, maxElements)
		for i := range maxElements {
			out = append(out, el(kind, float64(i%250)*16, float64(i/250)*16, 12, 12, more))
		}
		return out
	}
	whole := func(kind, more string, n int) []json.RawMessage {
		out := []json.RawMessage{frame(2400, 1700)}
		for range n {
			out = append(out, el(kind, 24, 24, 2352, 1652, more))
		}
		return out
	}
	// A diagram at the limits of the language: 300 nodes with icon and name, 600 connections with a label.
	var diagram []json.RawMessage
	for i := range 300 {
		x, y := float64(i%20)*160, float64(i/20)*140
		diagram = append(diagram, el("rectangle", x, y, 44, 44, `"backgroundColor":"#f1eeeb","strokeColor":"#69625d40","roundness":{"type":3}`),
			el("image", x+10, y+10, 24, 24, `"fileId":"globe","status":"saved"`), text(x-20, y+50, 84, 17, fmt.Sprintf("Serviço %d", i), `"textAlign":"center","fontSize":13`))
	}
	for i := range 600 {
		a, b := i%300, (i*7+13)%300
		ax, ay, bx, by := float64(a%20)*160+22, float64(a/20)*140+22, float64(b%20)*160+22, float64(b/20)*140+22
		diagram = append(diagram, el("arrow", ax, ay, bx-ax, by-ay, fmt.Sprintf(`"points":[[0,0],[%v,%v]],"endArrowhead":"triangle","strokeColor":"#1c19178c","strokeStyle":"dashed"`, bx-ax, by-ay)),
			text((ax+bx)/2-30, (ay+by)/2-8, 60, 14, "HTTPS", `"fontSize":11,"textAlign":"center"`))
	}
	// The largest SVG the cleaner lets through, all of it strokes with the finest dashes.
	var path strings.Builder
	for i := 0; path.Len() < 60<<10; i++ {
		fmt.Fprintf(&path, "M%d %dL%d %d", i%24, (i*7)%24, (i*13)%24, (i*5)%24)
	}
	dashes := `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="0.01" stroke-dasharray="0.001 0.001"><path d="` + path.String() + `"/></svg>`
	big := noise(2000)
	return map[string]Request{
		"the most elements":          {Elements: grid("rectangle", `"backgroundColor":"#ff0000","roundness":{"type":3}`), Width: MaxWidth},
		"the most elements, hatched": {Elements: grid("rectangle", `"backgroundColor":"#eab3a2","fillStyle":"cross-hatch"`), Width: MaxWidth},
		// The longest lines the hatched fills can have: up to their ceiling, then solid.
		"hatched, the whole picture":      {Elements: whole("rectangle", `"backgroundColor":"#eab3a2","fillStyle":"cross-hatch","angle":0.3`, 500), Width: MaxWidth},
		"the most ellipses, dashed":       {Elements: grid("ellipse", `"backgroundColor":"#ff000080","strokeStyle":"dotted"`), Width: MaxWidth},
		"a diagram at the limits":         {Elements: diagram, Files: map[string]render.File{"globe": {MimeType: "image/svg+xml", Data: []byte(globe)}}, Width: MaxWidth},
		"every element the whole picture": {Elements: whole("ellipse", `"backgroundColor":"#ff000010","strokeStyle":"dashed","strokeWidth":4,"opacity":50`, maxElements), Width: MaxWidth},
		"every element a large photo":     {Elements: whole("image", `"fileId":"big","status":"saved","angle":0.3`, maxElements), Files: map[string]render.File{"big": {MimeType: "image/png", Data: big}}, Width: MaxWidth},
		"every element a heavy icon":      {Elements: whole("image", `"fileId":"dashes","status":"saved"`, maxElements), Files: map[string]render.File{"dashes": {MimeType: "image/svg+xml", Data: []byte(dashes)}}, Width: MaxWidth},
		"the most text":                   {Elements: grid("text", `"text":"`+strings.Repeat("W", 500)+`","fontSize":20,"fontFamily":2,"lineHeight":1.25`), Width: MaxWidth},
		"text turned, the whole picture":  {Elements: whole("text", `"text":"`+strings.Repeat("M\\n", 200)+`","fontSize":400,"fontFamily":2,"lineHeight":0.01,"angle":0.7`, 2000), Width: MaxWidth},
		"photos that do not fit in memory": {Elements: func() []json.RawMessage {
			out := []json.RawMessage{frame(2400, 1700)}
			for i := range 12 {
				out = append(out, el("image", 24, 24, 2352, 1652, fmt.Sprintf(`"fileId":"p%d","status":"saved"`, i)))
			}
			return out
		}(), Files: func() map[string]render.File {
			out := map[string]render.File{}
			for i := range 12 {
				out[fmt.Sprintf("p%d", i)] = render.File{MimeType: "image/png", Data: big}
			}
			return out
		}(), Width: MaxWidth},
	}
}

// paintable are the hostile drawings that are only large: the painter has to finish them.
// The others it may give up on, as long as it does so in time.
var paintable = map[string]bool{"the most elements": true, "the most elements, hatched": true, "the most ellipses, dashed": true, "a diagram at the limits": true, "the most text": true}

// The largest drawing the server takes and the ones that cost the most to paint (#367): each
// is answered, with the picture or with "too heavy", within the time the painter has. The
// ceiling is that time (15 s) and room for a shared machine to start and reap the process;
// the painter is stopped by the clock, so a slower machine gives up on more, not later.
func TestHostileDrawingsWithinTheTimeLimit(t *testing.T) {
	p := NewPainter()
	ceiling := p.timeout + 10*time.Second
	for name, req := range hostile() {
		t.Run(strings.ReplaceAll(name, " ", "_"), func(t *testing.T) {
			p := p
			if paintable[name] {
				// With less memory than in the server: at the ceiling itself, how the collector
				// happens to run decided whether the picture came out.
				p = NewPainter()
				p.memory = 256 << 20
			}
			start := time.Now()
			data, err := p.PNG(context.Background(), req)
			took := time.Since(start)
			t.Logf("%.2fs, %d KiB, %v", took.Seconds(), len(data)>>10, err)
			if took > ceiling {
				t.Errorf("answered in %s, over the ceiling of %s", took, ceiling)
			}
			switch {
			case err == nil:
				if cfg, cerr := png.DecodeConfig(bytes.NewReader(data)); cerr != nil || cfg.Width > MaxWidth || cfg.Width*cfg.Height > MaxPixels || len(data) > MaxPNG {
					t.Errorf("the picture: %v %+v, %d bytes", cerr, cfg, len(data))
				}
			case !errors.Is(err, ErrTooHeavy):
				t.Errorf("neither the picture nor too heavy: %v", err)
			case paintable[name]:
				t.Errorf("a drawing that is only large was given up on: %v", err)
			}
		})
	}
	// After all of that the painter still paints.
	if _, err := p.PNG(context.Background(), Request{Elements: []json.RawMessage{frame(400, 300)}}); err != nil {
		t.Errorf("after the hostile drawings: %v", err)
	}
}

// With RASTER_MEASURE=1 it paints each hostile drawing and says how long it took.
func TestMeasure(t *testing.T) {
	if os.Getenv("RASTER_MEASURE") == "" {
		t.Skip("set RASTER_MEASURE=1 to measure")
	}
	p := NewPainter()
	for name, req := range hostile() {
		start := time.Now()
		data, err := p.PNG(context.Background(), req)
		outcome := fmt.Sprintf("%d KiB", len(data)>>10)
		if err != nil {
			outcome = err.Error()
			if !errors.Is(err, ErrTooHeavy) {
				outcome = "UNEXPECTED: " + outcome
			}
		}
		fmt.Printf("%-34s %6.2fs  %s\n", name, time.Since(start).Seconds(), outcome)
	}
}

// The kernel counts the memory the runtime has mapped, in steps of 64 MB and with what it
// already gave back; the ceiling is about what the painter holds. The most text holds some
// 160 MB and maps some 280: under a ceiling between the two it has to be painted.
// With too little between the ceiling and the kernel's limit the painter died of memory it
// was not using, on a busy machine and at the real ceiling.
func TestMappedMemoryIsNotTheCeiling(t *testing.T) {
	p := NewPainter()
	p.memory = 256 << 20
	if _, err := p.PNG(context.Background(), hostile()["the most text"]); err != nil {
		t.Errorf("under %d MiB: %v", p.memory>>20, err)
	}
}
