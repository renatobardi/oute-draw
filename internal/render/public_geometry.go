package render

import (
	"fmt"
	"math"
	"strconv"
	"strings"

	"github.com/renatobardi/oute-draw/internal/scene"
)

// paints reports whether a colour, as stored, leaves a mark in the editor. A colour
// this cannot read is taken not to.
func paints(c string) bool {
	s := strings.ToLower(strings.TrimSpace(c))
	switch {
	case s == "":
		return true // the default ink
	case s == "transparent" || s == "none":
		return false
	case colorRe.MatchString(s):
		return !seeThrough(s)
	}
	name, rest, ok := strings.Cut(s, "(")
	if !ok || !strings.HasSuffix(rest, ")") {
		return false
	}
	switch name {
	case "rgb", "rgba", "hsl", "hsla":
	default:
		return false
	}
	parts := strings.FieldsFunc(strings.TrimSuffix(rest, ")"), func(r rune) bool {
		return r == ',' || r == '/' || r == ' '
	})
	switch len(parts) {
	case 3:
		return true
	case 4:
		alpha, err := strconv.ParseFloat(strings.TrimSuffix(parts[3], "%"), 64)
		return err == nil && alpha > 0
	}
	return false
}

// marks reports whether a text, line, arrow or stroke shows anything at all.
func marks(el scene.Element) bool {
	if el.Style == nil || paints(el.Style.Stroke) {
		return true
	}
	switch el.Kind {
	case "text", "arrow", "freedraw":
		return false
	case "line":
		pts := points(el)
		closed := len(pts) > 1 && pts[0] == pts[len(pts)-1]
		return closed && el.Style.Fill != "" && paints(el.Style.Fill)
	}
	return true
}

// advance is roughly how wide a character is, in units of the font size.
func advance(r rune) float64 {
	switch {
	case strings.ContainsRune("iIjl.,:;'!| ", r):
		return 0.28
	case strings.ContainsRune("frt()[]-", r):
		return 0.38
	case strings.ContainsRune("mwMW@", r):
		return 0.85
	case r >= 'A' && r <= 'Z':
		return 0.65
	case r >= 0x1100:
		return 1
	}
	return 0.5
}

// textReach is the area a text takes: its declared box together with what its content
// needs, since the two are stored separately and need not agree.
func textReach(el scene.Element) (Box, bool) {
	b, ok := Bounds([]scene.Element{el})
	t := el.Text
	if t == nil || t.Value == "" {
		return b, ok
	}
	size, lead := t.Size, t.LineHeight
	if size <= 0 {
		size = 16
	}
	if lead <= 0 {
		lead = 1.25
	}
	lines, width := 0, 0.0
	for _, l := range strings.Split(t.Value, "\n") {
		w := 0.0
		for _, r := range l {
			w += advance(r)
		}
		lines, width = lines+1, max(width, w*size)
	}
	left := el.X
	switch t.Align {
	case "center":
		left = el.X + (el.Width-width)/2
	case "right":
		left = el.X + el.Width - width
	}
	height := float64(lines) * size * lead
	cx, cy := el.X+el.Width/2, el.Y+el.Height/2
	sin, cos := math.Sincos(el.Angle)
	for _, p := range [][2]float64{{left, el.Y}, {left + width, el.Y}, {left, el.Y + height}, {left + width, el.Y + height}} {
		x, y := p[0]-cx, p[1]-cy
		px, py := cx+x*cos-y*sin, cy+x*sin+y*cos
		b.MinX, b.MinY = min(b.MinX, px), min(b.MinY, py)
		b.MaxX, b.MaxY = max(b.MaxX, px), max(b.MaxY, py)
	}
	return b, true
}

// curveSteps is how many straight pieces stand for one span of a curve that is cut.
const curveSteps = 8

// cutLine draws a line or arrow with only the geometry that is inside the slide. A clip
// path alone would hide the rest and still carry it. The result is already rotated.
func cutLine(el scene.Element, slide scene.Element) string {
	pts := points(el)
	if len(pts) < 2 {
		return ""
	}
	closed := el.Kind == "line" && pts[0] == pts[len(pts)-1]
	_, smooth := rounded(el)
	smooth = smooth && len(pts) > 2 && (el.Connection == nil || !el.Connection.Elbowed)
	if smooth {
		pts = flatten(pts)
	}
	if el.Angle != 0 {
		cx, cy := el.X+el.Width/2, el.Y+el.Height/2
		sin, cos := math.Sincos(el.Angle)
		for i, p := range pts {
			x, y := p[0]-cx, p[1]-cy
			pts[i] = [2]float64{cx + x*cos - y*sin, cy + x*sin + y*cos}
		}
	}
	area, _ := Bounds([]scene.Element{slide})
	area = Box{area.MinX - frameSlack, area.MinY - frameSlack, area.MaxX + frameSlack, area.MaxY + frameSlack}

	var out strings.Builder
	if closed && paint(el, true) != paint(el, false) {
		if poly := cutPolygon(pts, area); len(poly) > 2 {
			var d strings.Builder
			for i, p := range poly {
				cmd := "L"
				if i == 0 {
					cmd = "M"
				}
				fmt.Fprintf(&d, "%s%s %s", cmd, n(p[0]), n(p[1]))
			}
			fmt.Fprintf(&out, `<path d="%sZ" fill="%s" stroke="none"/>`, d.String(), color(el.Style.Fill, "none"))
		}
	}
	var d strings.Builder
	var pen [2]float64
	down := false
	for i := 1; i < len(pts); i++ {
		a, b, ok := cutSegment(pts[i-1], pts[i], area)
		if !ok {
			down = false
			continue
		}
		if !down || a != pen {
			fmt.Fprintf(&d, "M%s %s", n(a[0]), n(a[1]))
		}
		fmt.Fprintf(&d, "L%s %s", n(b[0]), n(b[1]))
		pen, down = b, true
	}
	if d.Len() > 0 {
		fmt.Fprintf(&out, `<path d="%s" stroke-linejoin="round"%s/>`, d.String(), paint(el, false))
	}
	if el.Kind == "arrow" && el.Connection != nil {
		within := func(p [2]float64) bool {
			return p[0] >= area.MinX && p[0] <= area.MaxX && p[1] >= area.MinY && p[1] <= area.MaxY
		}
		if tip := pts[len(pts)-1]; within(tip) {
			out.WriteString(head(el, el.Connection.EndHead, pts[len(pts)-2], tip))
		}
		if tip := pts[0]; within(tip) {
			out.WriteString(head(el, el.Connection.StartHead, pts[1], tip))
		}
	}
	return out.String()
}

func flatten(pts [][2]float64) [][2]float64 {
	out := [][2]float64{pts[0]}
	for i := 1; i < len(pts); i++ {
		before, a, b, after := pts[max(i-2, 0)], pts[i-1], pts[i], pts[min(i+1, len(pts)-1)]
		for s := 1; s < curveSteps; s++ {
			t := float64(s) / curveSteps
			u := 1 - t
			var p [2]float64
			for k := range p {
				c1, c2 := a[k]+(b[k]-before[k])/6, b[k]-(after[k]-a[k])/6
				p[k] = u*u*u*a[k] + 3*u*u*t*c1 + 3*u*t*t*c2 + t*t*t*b[k]
			}
			out = append(out, p)
		}
		out = append(out, b)
	}
	return out
}

// cutSegment is the part of a–b inside the box (Liang–Barsky); ok is false when none is.
func cutSegment(a, b [2]float64, box Box) (from, to [2]float64, ok bool) {
	t0, t1 := 0.0, 1.0
	dx, dy := b[0]-a[0], b[1]-a[1]
	for _, e := range [4][2]float64{{-dx, a[0] - box.MinX}, {dx, box.MaxX - a[0]}, {-dy, a[1] - box.MinY}, {dy, box.MaxY - a[1]}} {
		p, q := e[0], e[1]
		switch {
		case p == 0:
			if q < 0 {
				return from, to, false
			}
		case p < 0:
			t0 = max(t0, q/p)
		default:
			t1 = min(t1, q/p)
		}
	}
	if !(t0 <= t1) {
		return from, to, false
	}
	from, to = a, b
	if t0 > 0 {
		from = clamp([2]float64{a[0] + t0*dx, a[1] + t0*dy}, box)
	}
	if t1 < 1 {
		to = clamp([2]float64{a[0] + t1*dx, a[1] + t1*dy}, box)
	}
	return from, to, true
}

func clamp(p [2]float64, box Box) [2]float64 {
	return [2]float64{min(max(p[0], box.MinX), box.MaxX), min(max(p[1], box.MinY), box.MaxY)}
}

// cutPolygon is the part of a polygon inside the box (Sutherland–Hodgman).
func cutPolygon(poly [][2]float64, box Box) [][2]float64 {
	edges := []struct {
		axis  int
		limit float64
		sign  float64
	}{{0, box.MinX, 1}, {0, box.MaxX, -1}, {1, box.MinY, 1}, {1, box.MaxY, -1}}
	for _, e := range edges {
		if len(poly) == 0 {
			return nil
		}
		in := func(p [2]float64) bool { return (p[e.axis]-e.limit)*e.sign >= 0 }
		next := make([][2]float64, 0, len(poly)+4)
		prev := poly[len(poly)-1]
		for _, p := range poly {
			if in(p) != in(prev) {
				t := (e.limit - prev[e.axis]) / (p[e.axis] - prev[e.axis])
				next = append(next, clamp([2]float64{prev[0] + t*(p[0]-prev[0]), prev[1] + t*(p[1]-prev[1])}, box))
			}
			if in(p) {
				next = append(next, p)
			}
			prev = p
		}
		poly = next
	}
	return poly
}
