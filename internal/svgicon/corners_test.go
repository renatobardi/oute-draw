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
		"o outro não é número":        {24, 24, `<rect width="24" height="24" rx="8" ry="nan"/>`, 1, 1},
		"o outro é negativo":          {24, 24, `<rect width="24" height="24" rx="-1" ry="8"/>`, 1, 1},
		"rx no style":                 {24, 24, `<rect width="24" height="24" style="fill:#000;rx:8"/>`, 1, 1},
		"ry numa classe":              {24, 24, `<style>.c{ry:8}</style><rect class="c" width="24" height="24"/>`, 1, 1},
		"rx numa de duas classes":     {24, 24, `<style>.x{fill:#000} .y, .c{rx:8}</style><rect class="x c" width="24" height="24"/>`, 1, 1},
		"o style vence o atributo":    {24, 24, `<rect width="24" height="24" rx="0" style="rx:8"/>`, 1, 1},
		"a classe vence o atributo":   {24, 24, `<style>.c{rx:8}</style><rect class="c" width="24" height="24" rx="0"/>`, 1, 1},
		"rx em % no style":            {48, 24, `<rect width="48" height="24" style="rx:25%"/>`, 4, 2},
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

// A radius that says nothing is no radius: "auto", the value rx and ry have when left out,
// and what is not a length. The rect is square, and the file is not refused for it.
func TestRectWithNoRadiusIsSquare(t *testing.T) {
	for _, radii := range []string{
		`rx="auto"`, `ry="auto"`, `rx="auto" ry="auto"`, `style="rx:auto"`, `rx="8" style="rx:auto"`,
		`rx="nan"`, `rx="inf" ry="nan"`, `rx="-4"`, `rx="1e999%"`, `rx="round"`,
	} {
		out, err := NewPainter().PNG(context.Background(), []byte(icon(`<rect width="24" height="24" `+radii+`/>`)))
		if err != nil {
			t.Errorf("%s: %v", radii, err)
			continue
		}
		if a := pixel(t, out, 1, 1)[3]; a < 200 {
			t.Errorf("%s: the corner is not painted (alpha %d), want a square one", radii, a)
		}
	}
}
