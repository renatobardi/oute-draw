package raster

import (
	"encoding/json"
	"image/color"
	"testing"

	"github.com/renatobardi/oute-draw/internal/render"
)

func TestTheWeaveIsPainted(t *testing.T) {
	// Of the pixels well inside a square, how many took the fill.
	share := func(fillStyle string) float64 {
		square := el("rectangle", 0, 0, 100, 100, `"backgroundColor":"#000000","strokeColor":"transparent","strokeWidth":2,"fillStyle":"`+fillStyle+`"`)
		img, err := Paint(Request{Elements: []json.RawMessage{square}, Width: MaxWidth})
		if err != nil {
			t.Fatal(err)
		}
		b := img.Bounds()
		inked, all := 0, 0
		for y := b.Dy() / 3; y < 2*b.Dy()/3; y++ {
			for x := b.Dx() / 3; x < 2*b.Dx()/3; x++ {
				if all++; color.GrayModel.Convert(img.At(x, y)).(color.Gray).Y < 128 {
					inked++
				}
			}
		}
		return float64(inked) / float64(all)
	}
	solid, one, two := share("solid"), share("hachure"), share("cross-hatch")
	if solid < 0.99 || one < 0.05 || one > 0.3 || two < one*1.5 || two > 0.5 {
		t.Errorf("inked: solid %.2f, hachure %.2f, cross-hatch %.2f", solid, one, two)
	}
}

// The ceiling of the hatched strokes is of the drawing, not of each run of shapes.
func TestTheHatchCeilingSpansTheRuns(t *testing.T) {
	var hatch render.Hatching
	raw := make([]json.RawMessage, 400)
	for i := range raw {
		raw[i] = el("rectangle", 0, 0, 1000, 1000, `"backgroundColor":"#eab3a2","fillStyle":"cross-hatch"`)
	}
	elements := render.Elements(raw)
	view := render.View(elements)
	first, second := render.Shapes(elements, view, &hatch), render.Shapes(elements, view, &hatch)
	if len(second) >= len(first)/2 {
		t.Errorf("the second run is %d bytes, the first %d", len(second), len(first))
	}
}
