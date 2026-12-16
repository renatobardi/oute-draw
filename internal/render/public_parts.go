package render

import (
	"fmt"
	"math"
	"strconv"
	"strings"
	"unicode"

	"github.com/renatobardi/oute-draw/internal/scene"
)

// usable reads a stored colour for the public picture.
func usable(c string) bool {
	s := strings.ToLower(strings.TrimSpace(c))
	switch {
	case s == "":
		return true
	case s == "transparent" || s == "none":
		return false
	case colorRe.MatchString(s):
		return !seeThrough(s)
	}
	name, rest, ok := strings.Cut(s, "(")
	if !ok || !strings.HasSuffix(rest, ")") || strings.ContainsAny(strings.TrimSuffix(rest, ")"), "()") {
		return false
	}
	switch name {
	case "rgb", "rgba", "hsl", "hsla", "hwb", "lab", "lch", "oklab", "oklch", "color":
	default:
		return false
	}
	body, alpha, slash := strings.Cut(strings.TrimSuffix(rest, ")"), "/")
	parts := strings.FieldsFunc(body, func(r rune) bool { return r == ',' || r == ' ' })
	if !slash {
		if len(parts) == 4 && name != "color" {
			alpha = parts[3]
		} else {
			return len(parts) == 3 || len(parts) == 4
		}
	}
	v, err := strconv.ParseFloat(strings.TrimSuffix(strings.TrimSpace(alpha), "%"), 64)
	return err == nil && v > 0
}

func keep(el scene.Element) bool {
	if el.Style == nil || usable(el.Style.Stroke) {
		return true
	}
	filled := el.Style.Fill != "" && usable(el.Style.Fill)
	switch el.Kind {
	case "text", "arrow", "freedraw":
		return false
	case "rectangle", "embeddable", "iframe", "ellipse", "diamond":
		return filled
	case "line":
		pts := points(el)
		return filled && len(pts) > 1 && pts[0] == pts[len(pts)-1]
	}
	return true
}

// advance is an upper bound for the width of a character, in units of the font size.
func advance(r rune, font float64) float64 {
	mono := font == 3 || font == 8
	scale := 1.0
	if font == 1 || font == 5 {
		scale = 1.15
	}
	switch {
	case unicode.In(r, unicode.Mn, unicode.Me) || r < 0x20 && r != '\t':
		return 0
	case r >= 0x3041 && r <= 0x30ff || r >= 0x3400 && r <= 0x4dbf || r >= 0x4e00 && r <= 0x9fff || r >= 0xac00 && r <= 0xd7a3 || r >= 0xff01 && r <= 0xff60:
		if mono {
			return 1.25
		}
		return 1.05
	case r >= 0x1f300 && r <= 0x1faff || r >= 0x2600 && r <= 0x27bf:
		return 1.5
	}
	latin := r == '\t' || r >= 0x20 && r <= 0x7e || r >= 0xa0 && r <= 0x24f
	punct := r >= 0x2010 && r <= 0x2027
	other := r >= 0x370 && r <= 0x4ff
	if !latin && !punct && !other {
		return math.Inf(1)
	}
	if mono {
		return 0.62
	}
	w := 0.7
	switch {
	case strings.ContainsRune("iIjl.,:;'! \t", r):
		w = 0.3
	case strings.ContainsRune("frt()[]-/\\", r):
		w = 0.42
	case r == '•':
		w = 0.55
	case r == 'm':
		w = 0.9
	case r == 'M':
		w = 0.93
	case r == 'w':
		w = 0.84
	case r == 'W' || r == '@' || r == '%':
		w = 1.04
	case r == '—' || r == '―' || r == '…':
		w = 1.03
	case strings.ContainsRune("ÆŒæœǄǅǆǇǈǊǋǱǲ", r):
		w = 1.3
	case other:
		w = 1.15
	case punct:
		w = 0.75
	case unicode.IsUpper(r):
		w = 0.8
	case unicode.IsLower(r):
		w = 0.63
	case unicode.IsDigit(r):
		w = 0.65
	}
	return w * scale
}

func extent(el scene.Element) (Box, bool) {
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
			w += advance(r, t.Font)
		}
		lines, width = lines+1, max(width, w*size)
	}
	if math.IsInf(width, 1) || math.IsNaN(width) {
		inf := math.Inf(1)
		return Box{-inf, -inf, inf, inf}, true
	}
	left := el.X
	switch t.Align {
	case "center":
		left = el.X + (el.Width-width)/2
	case "right":
		left = el.X + el.Width - width
	}
	first := el.Y + 0.5*size*lead + 0.35*size
	last := first + float64(lines-1)*size*lead
	top, bottom := min(el.Y, first-0.95*size), max(el.Y+float64(lines)*size*lead, last+0.25*size)
	cx, cy := el.X+el.Width/2, el.Y+el.Height/2
	sin, cos := math.Sincos(el.Angle)
	for _, p := range [][2]float64{{left, top}, {left + width, top}, {left, bottom}, {left + width, bottom}} {
		x, y := p[0]-cx, p[1]-cy
		px, py := cx+x*cos-y*sin, cy+x*sin+y*cos
		b.MinX, b.MinY = min(b.MinX, px), min(b.MinY, py)
		b.MaxX, b.MaxY = max(b.MaxX, px), max(b.MaxY, py)
	}
	return b, true
}

const curveSteps = 8

func outline(el scene.Element, slide scene.Element) string {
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
		if poly := region(pts, area); len(poly) > 2 {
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
		a, b, ok := span(pts[i-1], pts[i], area)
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

func span(a, b [2]float64, box Box) (from, to [2]float64, ok bool) {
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

func region(poly [][2]float64, box Box) [][2]float64 {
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
