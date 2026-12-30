package svgicon

import (
	"bytes"
	"context"
	"fmt"
	"image/png"
	"testing"
)

// A rect that says only one of rx and ry is rounded by it on both axes (SVG 2, "auto"); the
// renderer takes the other as zero and painted a square corner. 159 Azure icons say only rx (#398).
func TestRectWithOneRadiusHasRoundCorners(t *testing.T) {
	// In each case the point (ux, uy) of the drawing is outside the rounded corner and inside
	// the rectangle: it must not be painted. The middle of the top edge must be.
	for name, c := range map[string]struct {
		w, h   int
		body   string
		ux, uy float64
	}{
		"rx só":                       {24, 24, `<rect width="24" height="24" rx="8"/>`, 1, 1},
		"ry só":                       {24, 24, `<rect width="24" height="24" ry="8"/>`, 1, 1},
		"rx só, ry auto":              {24, 24, `<rect width="24" height="24" rx="8" ry="auto"/>`, 1, 1},
		"ry só, rx auto":              {24, 24, `<rect width="24" height="24" rx="auto" ry="8"/>`, 1, 1},
		"em grupo":                    {24, 24, `<g><rect width="24" height="24" rx="8"/></g>`, 1, 1},
		"por use":                     {24, 24, `<defs><rect id="r" width="24" height="24" rx="8"/></defs><use href="#r"/>`, 1, 1},
		"maior que a metade do lado":  {24, 24, `<rect width="24" height="24" rx="100"/>`, 3, 3},
		"rx em % num desenho largo":   {48, 24, `<rect width="48" height="24" rx="25%"/>`, 4, 2},
		"ry em % num desenho largo":   {48, 24, `<rect width="48" height="24" ry="50%"/>`, 2, 4},
		"com unidade px":              {24, 24, `<rect width="24" height="24" rx="8px"/>`, 1, 1},
		"com espaços em volta do rx":  {24, 24, `<rect width="24" height="24" rx=" 8 "/>`, 1, 1},
		"com os dois raios, como era": {24, 24, `<rect width="24" height="24" rx="8" ry="8"/>`, 1, 1},
	} {
		svg := fmt.Sprintf(`<svg %s viewBox="0 0 %d %d">%s</svg>`, ns, c.w, c.h, c.body)
		out, err := NewPainter().PNG(context.Background(), []byte(svg))
		if err != nil {
			t.Errorf("%s: %v", name, err)
			continue
		}
		img, err := png.Decode(bytes.NewReader(out))
		if err != nil {
			t.Fatal(err)
		}
		scale := float64(Side) / float64(max(c.w, c.h))
		left, top := (Side-float64(c.w)*scale)/2, (Side-float64(c.h)*scale)/2
		at := func(ux, uy float64) uint32 {
			_, _, _, a := img.At(int(left+ux*scale), int(top+uy*scale)).RGBA()
			return a >> 8
		}
		if a := at(c.ux, c.uy); a > 40 {
			t.Errorf("%s: the corner at (%v, %v) is painted (alpha %d), want it rounded off", name, c.ux, c.uy, a)
		}
		if a := at(float64(c.w)/2, 1); a < 200 {
			t.Errorf("%s: the top edge is not painted (alpha %d)", name, a)
		}
	}
}
