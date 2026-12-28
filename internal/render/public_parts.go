package render

import (
	"fmt"
	"math"
	"strconv"
	"strings"
	"unicode"

	"github.com/renatobardi/oute-draw/internal/scene"
)

func tinted(c string) bool {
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

func retain(el scene.Element) bool {
	if el.Style == nil || tinted(el.Style.Stroke) {
		return true
	}
	filled := el.Style.Fill != "" && tinted(el.Style.Fill)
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

func metric(r rune, font float64) float64 {
	w := metricBase(r)
	switch {
	case font == 3 || font == 8:
		if r <= 0x24f && w > 0 {
			return 0.66
		}
		if w > 0 && !math.IsInf(w, 1) {
			return max(w, 0.66)
		}
	case font == 1 || font == 5:
		return w * 1.25
	}
	return w
}

func metricBase(r rune) float64 {
	switch {
	case r == ' ':
		return 0.355
	case r == '\t':
		return 0.5
	case r < 0x20 || r >= 0x7f && r < 0xa0:
		return 0
	case strings.ContainsRune("iIjl.,:;'!|`", r):
		return 0.51
	case strings.ContainsRune("frt()[]-/\\{}\"", r):
		return 0.73
	case r == 'm':
		return 1.08
	case r == 'M':
		return 1.13
	case r == 'w':
		return 0.95
	case r == 'W':
		return 1.15
	case r == '@':
		return 1.04
	case r == '%':
		return 1.03
	case r >= 'a' && r <= 'z':
		return 0.74
	case r >= 'A' && r <= 'Z':
		return 0.96
	case r >= '0' && r <= '9':
		return 0.71
	case r < 0x7f:
		return 0.92
	case r <= 0xbf:
		return 1.07
	case r == 0xc6 || r == 0xe6 || r == 0xdf:
		return 1.65
	case r == 0xd7 || r == 0xf7:
		return 1.05
	case r <= 0x24f:
		switch {
		case r >= 0x1c4 && r <= 0x1cc || r >= 0x1f1 && r <= 0x1f3 || r == 0x152 || r == 0x153:
			return 1.65
		case unicode.IsUpper(r):
			return 1.3
		case r >= 0x180:
			return 1.3
		case r >= 0x100:
			return 1.1
		}
		return 0.9
	case r <= 0x2ff:
		return 1.4
	case r <= 0x36f:
		return 0.62
	case r <= 0x3ff:
		return 1.15
	case r <= 0x45f:
		return 1.4
	case r <= 0x52f:
		return 1.7
	case r >= 0x1f00 && r <= 0x1fff:
		return 1.4
	case r >= 0x590 && r <= 0x5ff:
		return 1
	case r >= 0x600 && r <= 0x6ff || r >= 0x750 && r <= 0x77f || r >= 0x8a0 && r <= 0x8ff || r >= 0xfe70 && r <= 0xfeff || r >= 0xfb50 && r <= 0xfdef:
		return 2.2
	case r >= 0xfdf0 && r <= 0xfdff:
		return 12
	case r >= 0x900 && r <= 0x97f:
		return 1.6
	case r >= 0xe00 && r <= 0xe7f:
		return 1
	case r >= 0x1100 && r <= 0x11ff, r >= 0x2e80 && r <= 0x2fdf, r >= 0x3000 && r <= 0x30ff, r >= 0x3130 && r <= 0x318f,
		r >= 0x3400 && r <= 0x4dbf, r >= 0x4e00 && r <= 0x9fff, r >= 0xac00 && r <= 0xd7a3, r >= 0xf900 && r <= 0xfaff, r >= 0xff00 && r <= 0xffef:
		return 1.2
	case r >= 0x1e00 && r <= 0x1eff:
		return 1.3
	case r >= 0x1ab0 && r <= 0x1aff || r >= 0x1dc0 && r <= 0x1dff || r >= 0x20d0 && r <= 0x20ff || r >= 0xfe20 && r <= 0xfe2f:
		return 0.62
	case r >= 0x2000 && r <= 0x206f:
		return metricPunct(r)
	case r == '₩':
		return 1.3
	case r >= 0x20a0 && r <= 0x20cf:
		if strings.ContainsRune("€₹₽₪₫₱₿₺₤₦₡₴₸₵₼₾", r) {
			return 0.95
		}
		return 2.2
	case r >= 0x2070 && r <= 0x209f:
		return 1.1
	case r >= 0x2150 && r <= 0x218f:
		return 2.2
	case r >= 0x2400 && r <= 0x243f:
		return 1.3
	case r >= 0x2100 && r <= 0x214f:
		if r == '™' || r == 'ℓ' {
			return 1.1
		}
		return 1.5
	case r >= 0x2190 && r <= 0x21ff:
		return 1.1
	case r >= 0x2200 && r <= 0x22ff:
		if strings.ContainsRune("−±×÷≠≤≥≈∞∑√∫∂∆∏∈∉∩∪⊂⊃∀∃∧∨¬≡∝∅∇", r) {
			return 1.05
		}
		return 1.5
	case r >= 0x2300 && r <= 0x23ff:
		return 1.5
	case r >= 0x2500 && r <= 0x259f:
		return 1
	case r >= 0x25a0 && r <= 0x25ff:
		return 1.2
	case r >= 0x2600 && r <= 0x27bf:
		return 1.35
	case r >= 0x2900 && r <= 0x2bff:
		return 2.2
	case r == 0x2e3a || r == 0x2e3b:
		return 4
	case r >= 0x2e00 && r <= 0x2e7f:
		return 1.4
	case r >= 0xfe00 && r <= 0xfe0f || r >= 0xe0000 && r <= 0xe01ef:
		return 0
	case r >= 0x1f000 && r <= 0x1faff:
		return 1.7
	case unicode.IsGraphic(r):
		return 2.5
	}
	return math.Inf(1)
}

func metricPunct(r rune) float64 {
	switch {
	case r >= 0x200b && r <= 0x200f || r >= 0x2028 && r <= 0x202e || r >= 0x2060 && r <= 0x206f:
		return 0
	case r <= 0x200a:
		return 1.05
	case r == '‒':
		return 0.72
	case r == '–':
		return 0.6
	case r == '—' || r == '―':
		return 1.02
	case r == '•' || r == '·':
		return 0.65
	case r == '‐' || r == '‑':
		return 0.5
	case r >= 0x2018 && r <= 0x201f || r == '‹' || r == '›':
		return 0.72
	case r == '†' || r == '‡' || r == '′' || r == '″' || r == '‰':
		return 1.5
	case r == '…':
		return 1.1
	case r == '‥' || r == '․':
		return 0.9
	}
	return 2
}

// footprint is the area a text takes when drawn: its lines, turned with the element.
func footprint(el scene.Element) (Box, bool) {
	t := el.Text
	if t == nil || t.Value == "" {
		return Bounds([]scene.Element{el})
	}
	b := Box{math.Inf(1), math.Inf(1), math.Inf(-1), math.Inf(-1)}
	cx, cy := el.X+el.Width/2, el.Y+el.Height/2
	sin, cos := math.Sincos(el.Angle)
	for _, r := range layout(el) {
		if math.IsInf(r.width, 1) || math.IsNaN(r.width) {
			inf := math.Inf(1)
			return Box{-inf, -inf, inf, inf}, true
		}
		for _, p := range [][2]float64{{r.left, r.top}, {r.left + r.width, r.top}, {r.left, r.bottom}, {r.left + r.width, r.bottom}} {
			x, y := p[0]-cx, p[1]-cy
			px, py := cx+x*cos-y*sin, cy+x*sin+y*cos
			b.MinX, b.MinY = min(b.MinX, px), min(b.MinY, py)
			b.MaxX, b.MaxY = max(b.MaxX, px), max(b.MaxY, py)
		}
	}
	return b, true
}

const steps = 8

func trace(el scene.Element, slide scene.Element, hatch *Hatching) string {
	pts := points(el)
	if len(pts) < 2 {
		return ""
	}
	closed := el.Kind == "line" && pts[0] == pts[len(pts)-1]
	_, smooth := rounded(el)
	smooth = smooth && len(pts) > 2 && (el.Connection == nil || !el.Connection.Elbowed)
	pts, area := turnedInto(el, pts, smooth, slide)

	var out strings.Builder
	if closed && paint(el, true) != paint(el, false) {
		if poly := polygon(pts, area); len(poly) > 2 {
			var d strings.Builder
			for i, p := range poly {
				cmd := "L"
				if i == 0 {
					cmd = "M"
				}
				fmt.Fprintf(&d, "%s%s %s", cmd, n(p[0]), n(p[1]))
			}
			// The points are turned already: only the lines are left to turn.
			if lines := hatch.lines(el, poly, el.Angle); lines != "" {
				out.WriteString(lines)
			} else {
				fmt.Fprintf(&out, `<path d="%sZ" fill="%s" stroke="none"/>`, d.String(), color(el.Style.Fill, "none"))
			}
		}
	}
	d := within(pts, area)
	if d != "" {
		fmt.Fprintf(&out, `<path d="%s" stroke-linejoin="round"%s/>`, d, paint(el, false))
	}
	if el.Kind == "arrow" && el.Connection != nil {
		shows := func(p [2]float64) bool {
			return p[0] >= area.MinX && p[0] <= area.MaxX && p[1] >= area.MinY && p[1] <= area.MaxY
		}
		if tip := pts[len(pts)-1]; shows(tip) {
			out.WriteString(head(el, el.Connection.EndHead, pts[len(pts)-2], tip))
		}
		if tip := pts[0]; shows(tip) {
			out.WriteString(head(el, el.Connection.StartHead, pts[1], tip))
		}
	}
	return out.String()
}

// turnedInto gives the points of a line as its slide sees them: a curve in short stretches, turned with
// the element. The area is the slide's.
func turnedInto(el scene.Element, pts [][2]float64, smooth bool, slide scene.Element) ([][2]float64, Box) {
	if smooth {
		pts = sample(pts)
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
	return pts, area
}

// within is the path of what the area leaves of a line: nothing outside it is written.
func within(pts [][2]float64, area Box) string {
	var d strings.Builder
	var pen [2]float64
	down := false
	for i := 1; i < len(pts); i++ {
		a, b, ok := trim(pts[i-1], pts[i], area)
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
	return d.String()
}

func sample(pts [][2]float64) [][2]float64 {
	out := [][2]float64{pts[0]}
	for i := 1; i < len(pts); i++ {
		before, a, b, after := pts[max(i-2, 0)], pts[i-1], pts[i], pts[min(i+1, len(pts)-1)]
		for s := 1; s < steps; s++ {
			t := float64(s) / steps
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

func trim(a, b [2]float64, box Box) (from, to [2]float64, ok bool) {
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

func polygon(poly [][2]float64, box Box) [][2]float64 {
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
