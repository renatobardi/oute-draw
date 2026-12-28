package render

// The hatched fills (#509). They are written as plain lines cut to the shape, with no
// <pattern> nor clipPath: the painter of the PNG (internal/raster) reads neither.

import (
	"math"
	"slices"
	"strings"

	"github.com/renatobardi/oute-draw/internal/scene"
)

const (
	// maxHatchLines is how many lines one direction of a shape takes: past it they
	// are set further apart.
	maxHatchLines = 200
	// maxHatchShape and maxHatchDrawing are how many strokes the lines of one shape, and
	// of all the shapes of a drawing, may add up to. A shape past either is filled solid.
	maxHatchShape   = 2000
	maxHatchDrawing = 20_000
	// maxHatchPoints is the longest closed line that is hatched.
	maxHatchPoints = 2000
	// hatchAngle is the slope of the editor's lines, rising to the right; the second
	// direction of a cross-hatch is square to it.
	hatchAngle = -49 * math.Pi / 180
)

// Hatching counts the strokes spent on the hatched fills of one drawing. The zero value
// is ready, and one is shared by everything that draws the same picture.
type Hatching struct{ spent int }

// directions is how many sets of lines the fill of an element takes: 0 is solid, which
// is also what an unknown style gets.
func directions(el scene.Element) int {
	if el.Style == nil || !visible(el.Style.Fill) || color(el.Style.Fill, "") == "" {
		return 0
	}
	switch el.Style.FillStyle {
	case "hachure", "zigzag":
		return 1
	case "cross-hatch":
		return 2
	}
	return 0
}

// fill writes a closed shape: element writes it with the given paint, and outline is the
// same geometry as a polygon, asked for only when the fill is hatched.
func (h *Hatching) fill(el scene.Element, outline func() [][2]float64, element func(paint string) string) string {
	if directions(el) > 0 {
		if lines := h.lines(el, outline(), 0); lines != "" {
			return lines + element(paint(el, false))
		}
	}
	return element(paint(el, true))
}

// lines is the hatched fill of a polygon, turned with the shape by turn; "" when the fill
// is not hatched or does not fit the ceilings, and the caller fills it solid.
func (h *Hatching) lines(el scene.Element, poly [][2]float64, turn float64) string {
	ways := directions(el)
	if ways == 0 || len(poly) < 3 || h.spent >= maxHatchDrawing {
		return ""
	}
	for _, p := range poly {
		// Also false for what is not a number.
		if !(math.Abs(p[0]) <= maxCoordinate && math.Abs(p[1]) <= maxCoordinate) {
			return ""
		}
	}
	width := strokeWidth(el)

	sets := make([]hatchSet, ways)
	crossings := 0
	for w := range sets {
		s := &sets[w]
		s.sin, s.cos = math.Sincos(hatchAngle + turn + float64(w)*math.Pi/2)
		s.pts = make([][2]float64, len(poly))
		low, high := math.Inf(1), math.Inf(-1)
		for i, p := range poly {
			s.pts[i] = [2]float64{p[0]*s.cos + p[1]*s.sin, p[1]*s.cos - p[0]*s.sin}
			low, high = min(low, s.pts[i][1]), max(high, s.pts[i][1])
		}
		extent := high - low
		// The numbers of the picture have two decimals: a shape this small shows no
		// lines, and the distance between them would round to zero. Also false for what
		// is not a number.
		if !(extent > 0.01) {
			return ""
		}
		// As the editor, four widths apart; closer in a shape too small for that, so
		// it still shows lines, and further in one that would take too many.
		s.gap = max(min(max(4*width, 4), extent/2), extent/maxHatchLines)
		s.first = low + s.gap/2
		// Checked while still a float: what is out of range, or not a number, does not
		// survive the conversion, and it sizes what is allocated below.
		count := math.Floor((high-s.first)/s.gap) + 1
		if !(count >= 1 && count <= maxHatchLines+1) {
			return ""
		}
		s.count = int(count)
		for i, a := range s.pts {
			from, to := s.crossed(a[1], s.pts[(i+1)%len(s.pts)][1])
			crossings += max(to-from, 0)
		}
		if crossings/2 > min(maxHatchShape, maxHatchDrawing-h.spent) {
			return ""
		}
	}
	if crossings < 2 {
		return ""
	}
	h.spent += crossings / 2

	var d strings.Builder
	for _, s := range sets {
		cuts := make([][]float64, s.count)
		for i, a := range s.pts {
			b := s.pts[(i+1)%len(s.pts)]
			from, to := s.crossed(a[1], b[1])
			for k := from; k < to; k++ {
				v := s.first + float64(k)*s.gap
				cuts[k] = append(cuts[k], a[0]+(v-a[1])/(b[1]-a[1])*(b[0]-a[0]))
			}
		}
		// Inside is between the first cut and the second, the third and the fourth, and so on.
		for k, xs := range cuts {
			slices.Sort(xs)
			v := s.first + float64(k)*s.gap
			on := func(u float64) [2]float64 { return [2]float64{u*s.cos - v*s.sin, u*s.sin + v*s.cos} }
			for i := 1; i < len(xs); i += 2 {
				d.WriteString("M" + at(on(xs[i-1])) + "L" + at(on(xs[i])))
			}
		}
	}
	if d.Len() == 0 {
		return ""
	}
	thick := min(max(width/2, 0.5), sets[0].gap/2)
	return `<path d="` + d.String() + `" fill="none" stroke="` + el.Style.Fill + `" stroke-width="` + n(thick) + `"/>`
}

// hatchSet is one direction of lines over a polygon.
type hatchSet struct {
	sin, cos, first, gap float64
	pts                  [][2]float64 // the polygon turned so that the lines are level
	count                int
}

// crossed is the lines, from and up to (not included), that cross an edge between these
// two heights. A line through a vertex counts for one of its two edges.
func (s *hatchSet) crossed(a, b float64) (from, to int) {
	line := func(v float64) int {
		k := math.Ceil((v - s.first) / s.gap)
		if !(k > 0) { // below the first line, or not a number
			return 0
		}
		return int(min(k, float64(s.count)))
	}
	return line(min(a, b)), line(max(a, b))
}

// ellipsePolygon and rectPolygon trace the outlines the lines are cut to.
func ellipsePolygon(cx, cy, rx, ry, from, sweep float64, steps int) [][2]float64 {
	out := make([][2]float64, 0, steps+1)
	for i := range steps + 1 {
		sin, cos := math.Sincos(from + sweep*float64(i)/float64(steps))
		out = append(out, [2]float64{cx + rx*cos, cy + ry*sin})
	}
	return out
}

func rectPolygon(x, y, w, h, r float64) [][2]float64 {
	if !(w > 0 && h > 0) {
		return nil // as SVG, which draws no such rectangle
	}
	if !(r > 0) {
		return [][2]float64{{x, y}, {x + w, y}, {x + w, y + h}, {x, y + h}}
	}
	var out [][2]float64
	for i, c := range [4][2]float64{{x + w - r, y + r}, {x + w - r, y + h - r}, {x + r, y + h - r}, {x + r, y + r}} {
		out = append(out, ellipsePolygon(c[0], c[1], r, r, float64(i-1)*math.Pi/2, math.Pi/2, 8)...)
	}
	return out
}
