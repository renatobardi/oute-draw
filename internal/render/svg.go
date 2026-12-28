// Package render draws a scene as SVG without a browser. It is deliberately simpler
// than the editor: shapes are clean (no hand-drawn finish), hatched fills are straight
// lines, and text uses the reader's fonts.
//
// Elements come from files anybody may have made, so nothing of them reaches the
// output unescaped: numbers are formatted here, colours must match a pattern, and
// only embedded images of known types are linked.
package render

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"html"
	"math"
	"regexp"
	"strconv"
	"strings"

	"github.com/renatobardi/oute-draw/internal/scene"
)

const (
	padding = 24
	// maxCoordinate is far beyond any real drawing; it keeps every number short.
	maxCoordinate = 1e9
)

// File is an image the drawing embeds.
type File struct {
	MimeType string
	Data     []byte
}

// Box is an area of the drawing.
type Box struct{ MinX, MinY, MaxX, MaxY float64 }

// Elements reads the live elements of a drawing, in either stored shape.
func Elements(raw []json.RawMessage) []scene.Element {
	out := make([]scene.Element, 0, len(raw))
	for _, r := range scene.Model(raw) {
		el := scene.Element{Style: &scene.Style{Opacity: 100}} // absent means opaque
		if json.Unmarshal(r, &el) == nil && !el.Deleted {
			out = append(out, el)
		}
	}
	return out
}

// Bounds is the area the elements take; ok is false when there are none.
func Bounds(elements []scene.Element) (b Box, ok bool) {
	b = Box{math.Inf(1), math.Inf(1), math.Inf(-1), math.Inf(-1)}
	for _, el := range elements {
		cx, cy := el.X+el.Width/2, el.Y+el.Height/2
		sin, cos := math.Sincos(el.Angle)
		// A free stroke is thick: its ink reaches half its width past the points.
		var half float64
		if el.Kind == "freedraw" {
			half = strokeWidth(el) / 2
		}
		for _, p := range corners(el) {
			x, y := p[0]-cx, p[1]-cy
			px, py := cx+x*cos-y*sin, cy+x*sin+y*cos
			b.MinX, b.MinY = min(b.MinX, px-half), min(b.MinY, py-half)
			b.MaxX, b.MaxY = max(b.MaxX, px+half), max(b.MaxY, py+half)
			ok = true
		}
	}
	return b, ok
}

func corners(el scene.Element) [][2]float64 {
	if pts := points(el); len(pts) > 0 {
		return pts
	}
	return [][2]float64{{el.X, el.Y}, {el.X + el.Width, el.Y}, {el.X, el.Y + el.Height}, {el.X + el.Width, el.Y + el.Height}}
}

// points is the path of a line, arrow or stroke in drawing coordinates.
func points(el scene.Element) [][2]float64 {
	if el.Path == nil {
		return nil
	}
	out := make([][2]float64, 0, len(el.Path.Points))
	for _, p := range el.Path.Points {
		if len(p) >= 2 {
			out = append(out, [2]float64{el.X + p[0], el.Y + p[1]})
		}
	}
	return out
}

var colorRe = regexp.MustCompile(`^(#[0-9a-fA-F]{3,8}|[a-zA-Z]{3,20})$`)

func color(c, def string) string {
	if colorRe.MatchString(c) {
		return c
	}
	return def
}

func visible(c string) bool { return c != "" && c != "transparent" && c != "none" }

// n formats a number; anything that is not finite would break the whole file.
func n(v float64) string {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return "0"
	}
	v = max(min(v, maxCoordinate), -maxCoordinate)
	return strconv.FormatFloat(math.Round(v*100)/100, 'f', -1, 64)
}

// SVG draws the elements. background is the colour of the page; files are the images
// by id, and one that is missing is left out.
func SVG(elements []scene.Element, files map[string]File, background string) []byte {
	var s strings.Builder
	open(&s, elements, background)
	labels := map[string][4]float64{}
	Labels(elements, labels)
	Gaps(elements, labels)
	var hatch Hatching
	for _, el := range elements {
		draw(&s, el, files, &hatch)
	}
	s.WriteString(`</svg>`)
	return []byte(s.String())
}

// View is the area a picture of the elements shows: what they take, and a margin around.
func View(elements []scene.Element) Box {
	b, ok := Bounds(elements)
	if !ok {
		b = Box{0, 0, 0, 0}
	}
	return Box{b.MinX - padding, b.MinY - padding, b.MaxX + padding, b.MaxY + padding}
}

// Page is the colour of the page as a picture paints it: white when the drawing names
// none it can read, and "" when the page is see-through.
func Page(background string) string {
	if bg := color(background, "#ffffff"); visible(bg) {
		return bg
	}
	return ""
}

// Shapes draws, as an SVG of the given view, the elements that are neither text nor
// image, with no page behind them. It is what a painter that draws those two by itself
// (internal/raster) asks for, so a shape is traced in one place only. A painter that asks
// for the drawing in parts hands every one of them the same hatch.
func Shapes(elements []scene.Element, view Box, hatch *Hatching) []byte {
	var s strings.Builder
	w, h := view.MaxX-view.MinX, view.MaxY-view.MinY
	fmt.Fprintf(&s, `<svg xmlns="http://www.w3.org/2000/svg" width="%s" height="%s" viewBox="%s %s %s %s">`, n(w), n(h), n(view.MinX), n(view.MinY), n(w), n(h))
	for _, el := range elements {
		if el.Kind != "text" && el.Kind != "image" {
			draw(&s, el, nil, hatch)
		}
	}
	s.WriteString(`</svg>`)
	return []byte(plainColors(s.String()))
}

// A colour with its own transparency (#rrggbbaa, #rgba), as the attribute of that name
// and its -opacity: the painter this is for reads only the plain forms.
var alphaColor = regexp.MustCompile(` (fill|stroke)="#([0-9a-fA-F]{8}|[0-9a-fA-F]{4})"`)

// The same painter rounds a rectangle only when told both radii.
var rectRadius = regexp.MustCompile(`(<rect [^>]*? rx="([^"]*)")`)

func plainColors(svg string) string {
	svg = rectRadius.ReplaceAllString(svg, `$1 ry="$2"`)
	return alphaColor.ReplaceAllStringFunc(svg, func(attr string) string {
		m := alphaColor.FindStringSubmatch(attr)
		hex := m[2]
		if len(hex) == 4 {
			hex = string([]byte{hex[0], hex[0], hex[1], hex[1], hex[2], hex[2], hex[3], hex[3]})
		}
		a, _ := strconv.ParseUint(hex[6:], 16, 8)
		return fmt.Sprintf(` %s="#%s" %s-opacity="%s"`, m[1], hex[:6], m[1], n(float64(a)/255))
	})
}

// Ink is the colour an element is traced in, and whether there is any to see.
func Ink(el scene.Element) (string, bool) {
	c := stroke(el)
	return c, visible(c)
}

// open writes the root tag, sized to the elements, and the page colour.
func open(s *strings.Builder, elements []scene.Element, background string) {
	v := View(elements)
	x, y := v.MinX, v.MinY
	w, h := v.MaxX-v.MinX, v.MaxY-v.MinY
	fmt.Fprintf(s, `<svg xmlns="http://www.w3.org/2000/svg" width="%s" height="%s" viewBox="%s %s %s %s">`, n(w), n(h), n(x), n(y), n(w), n(h))
	if bg := Page(background); bg != "" {
		fmt.Fprintf(s, `<rect x="%s" y="%s" width="%s" height="%s" fill="%s"/>`, n(x), n(y), n(w), n(h), bg)
	}
}

func draw(s *strings.Builder, el scene.Element, files map[string]File, hatch *Hatching) {
	if body := shape(el, files, hatch); body != "" {
		wrap(s, el, body)
	}
}

// wrap writes an element's body with its rotation and opacity.
func wrap(s *strings.Builder, el scene.Element, body string) {
	var attrs string
	if el.Angle != 0 {
		attrs += turnAttr(el)
	}
	if el.Style != nil && el.Style.Opacity >= 0 && el.Style.Opacity < 100 {
		attrs += fmt.Sprintf(` opacity="%s"`, n(el.Style.Opacity/100))
	}
	fmt.Fprintf(s, `<g%s>%s</g>`, attrs, body)
}

// turnAttr is the rotation of an element about its middle.
func turnAttr(el scene.Element) string {
	return fmt.Sprintf(` transform="rotate(%s %s %s)"`, n(el.Angle*180/math.Pi), n(el.X+el.Width/2), n(el.Y+el.Height/2))
}

func shape(el scene.Element, files map[string]File, hatch *Hatching) string {
	switch el.Kind {
	case "rectangle", "embeddable", "iframe":
		r := radius(el)
		return hatch.fill(el, func() [][2]float64 { return rectPolygon(el.X, el.Y, el.Width, el.Height, r) }, func(paint string) string {
			return fmt.Sprintf(`<rect x="%s" y="%s" width="%s" height="%s" rx="%s"%s/>`,
				n(el.X), n(el.Y), n(el.Width), n(el.Height), n(r), paint)
		})
	case "ellipse":
		cx, cy, rx, ry := el.X+el.Width/2, el.Y+el.Height/2, el.Width/2, el.Height/2
		return hatch.fill(el, func() [][2]float64 {
			if !(rx > 0 && ry > 0) {
				return nil
			}
			return ellipsePolygon(cx, cy, rx, ry, 0, 2*math.Pi, 72)
		}, func(paint string) string {
			return fmt.Sprintf(`<ellipse cx="%s" cy="%s" rx="%s" ry="%s"%s/>`, n(cx), n(cy), n(rx), n(ry), paint)
		})
	case "diamond":
		cx, cy := el.X+el.Width/2, el.Y+el.Height/2
		return hatch.fill(el, func() [][2]float64 {
			return [][2]float64{{cx, el.Y}, {el.X + el.Width, cy}, {cx, el.Y + el.Height}, {el.X, cy}}
		}, func(paint string) string {
			return fmt.Sprintf(`<path d="M%s %sL%s %sL%s %sL%s %sZ" stroke-linejoin="round"%s/>`,
				n(cx), n(el.Y), n(el.X+el.Width), n(cy), n(cx), n(el.Y+el.Height), n(el.X), n(cy), paint)
		})
	case "line", "arrow", "freedraw":
		return line(el, hatch)
	case "text":
		return text(el)
	case "image":
		return image(el, files)
	case scene.KindSlide:
		return fmt.Sprintf(`<rect x="%s" y="%s" width="%s" height="%s" rx="8" fill="none" stroke="#bbbbbb"/>`,
			n(el.X), n(el.Y), n(el.Width), n(el.Height))
	}
	return ""
}

// freedrawScale is how much thicker the editor draws a free stroke than its nominal
// width: it fills an outline of 4.25 times the width, thinned by speed. Measured with
// the editor's own outline on a sine stroke, the mean width is 2.6 to 2.9 times the
// nominal width at 6 to 15 px between points; 3 is the round figure that stays close.
const freedrawScale = 3

func strokeWidth(el scene.Element) float64 {
	w := 1.0
	if el.Style != nil && el.Style.StrokeWidth > 0 {
		w = el.Style.StrokeWidth
	}
	if el.Kind == "freedraw" {
		w *= freedrawScale
	}
	return w
}

func stroke(el scene.Element) string {
	if el.Style == nil {
		return "#1e1e1e"
	}
	return color(el.Style.Stroke, "#1e1e1e")
}

func paint(el scene.Element, filled bool) string {
	fill := "none"
	if filled && el.Style != nil && visible(el.Style.Fill) {
		fill = color(el.Style.Fill, "none")
	}
	line := stroke(el)
	if !visible(line) {
		return fmt.Sprintf(` fill="%s" stroke="none"`, fill)
	}
	w := strokeWidth(el)
	out := fmt.Sprintf(` fill="%s" stroke="%s" stroke-width="%s"`, fill, line, n(w))
	if el.Kind == "freedraw" {
		out += ` stroke-linecap="round"`
	}
	if el.Style != nil {
		switch el.Style.StrokeStyle {
		case "dashed":
			out += fmt.Sprintf(` stroke-dasharray="%s %s"`, n(6+w), n(5+w))
		case "dotted":
			out += fmt.Sprintf(` stroke-linecap="round" stroke-dasharray="0.1 %s"`, n(4+w))
		}
	}
	return out
}

func rounded(el scene.Element) (value float64, ok bool) {
	if el.Style == nil || len(el.Style.Roundness) == 0 {
		return 0, false
	}
	var r *struct {
		Value float64 `json:"value"`
	}
	if json.Unmarshal(el.Style.Roundness, &r) != nil || r == nil {
		return 0, false
	}
	return r.Value, true
}

// radius follows the editor: a quarter of the short side, up to the chosen value.
func radius(el scene.Element) float64 {
	value, ok := rounded(el)
	if !ok {
		return 0
	}
	if value <= 0 {
		value = 32
	}
	return min(value, min(math.Abs(el.Width), math.Abs(el.Height))/4)
}

// Labels adds to boxes where the texts tied to another element are, by that element's id.
func Labels(elements []scene.Element, boxes map[string][4]float64) {
	for _, el := range elements {
		if el.Kind == "text" && el.Text != nil && el.Text.Container != nil && el.Text.Value != "" {
			boxes[*el.Text.Container] = [4]float64{el.X, el.Y, el.Width, el.Height}
		}
	}
}

// Gaps opens each arrow under its label, as the editor does.
func Gaps(elements []scene.Element, boxes map[string][4]float64) {
	for i := range elements {
		if b, ok := boxes[elements[i].ID]; ok && elements[i].Kind == "arrow" && elements[i].Angle == 0 {
			elements[i].Gap = &b
		}
	}
}

// opened writes the path of an arrow without what falls in the gap for its label.
type opened struct {
	d      strings.Builder
	lo, hi [2]float64
	down   bool // the pen is at the end of the last stretch
}

func at(p [2]float64) string { return n(p[0]) + " " + n(p[1]) }

// to draws a straight stretch.
func (o *opened) to(a, b [2]float64) {
	in, out := 0.0, 1.0 // the part of it inside the gap
	for k := range 2 {
		by := b[k] - a[k]
		if by == 0 {
			if a[k] < o.lo[k] || a[k] > o.hi[k] {
				in, out = 1, 0
			}
			continue
		}
		t, u := (o.lo[k]-a[k])/by, (o.hi[k]-a[k])/by
		in, out = max(in, min(t, u)), min(out, max(t, u))
	}
	on := func(t float64) [2]float64 { return [2]float64{a[0] + (b[0]-a[0])*t, a[1] + (b[1]-a[1])*t} }
	whole := !(in < out)
	if !o.down && (whole || in > 0) {
		o.d.WriteString("M" + at(a))
	}
	if whole {
		o.d.WriteString("L" + at(b))
		o.down = true
		return
	}
	if o.down || in > 0 {
		o.d.WriteString("L" + at(on(in)))
	}
	if o.down = out < 1; o.down {
		o.d.WriteString("M" + at(on(out)) + "L" + at(b))
	}
}

// curve draws a cubic: whole when it does not come near the gap, else in short stretches.
func (o *opened) curve(a, c1, c2, b [2]float64) {
	near := true
	for k := range 2 {
		near = near && min(a[k], c1[k], c2[k], b[k]) <= o.hi[k] && max(a[k], c1[k], c2[k], b[k]) >= o.lo[k]
	}
	if !near {
		if !o.down {
			o.d.WriteString("M" + at(a))
		}
		o.down = true
		o.d.WriteString("C" + at(c1) + " " + at(c2) + " " + at(b))
		return
	}
	const steps = 12
	last := a
	for s := 1; s <= steps; s++ {
		t := float64(s) / steps
		u := 1 - t
		p := b
		if s < steps {
			for k := range 2 {
				p[k] = u*u*u*a[k] + 3*u*u*t*c1[k] + 3*u*t*t*c2[k] + t*t*t*b[k]
			}
		}
		o.to(last, p)
		last = p
	}
}

// curved tells whether the path through the points of an element is drawn as a curve.
func curved(el scene.Element, pts [][2]float64) bool {
	_, smooth := rounded(el)
	return (smooth || el.Kind == "freedraw") && len(pts) > 2 && (el.Connection == nil || !el.Connection.Elbowed)
}

// outline is the path through the points, straight or curved, opened at the gap when there is one.
func outline(pts [][2]float64, smooth bool, gap *opened) string {
	var d strings.Builder
	d.WriteString("M" + at(pts[0]))
	for i := 1; i < len(pts); i++ {
		if !smooth {
			if gap != nil {
				gap.to(pts[i-1], pts[i])
			} else {
				d.WriteString("L" + at(pts[i]))
			}
			continue
		}
		// Catmull-Rom as a cubic: the curve goes through every point.
		before, a, b, after := pts[max(i-2, 0)], pts[i-1], pts[i], pts[min(i+1, len(pts)-1)]
		c1 := [2]float64{a[0] + (b[0]-before[0])/6, a[1] + (b[1]-before[1])/6}
		c2 := [2]float64{b[0] - (after[0]-a[0])/6, b[1] - (after[1]-a[1])/6}
		if gap != nil {
			gap.curve(a, c1, c2, b)
		} else {
			d.WriteString("C" + at(c1) + " " + at(c2) + " " + at(b))
		}
	}
	if gap != nil {
		return gap.d.String()
	}
	return d.String()
}

func line(el scene.Element, hatch *Hatching) string {
	pts := points(el)
	if len(pts) < 2 {
		return ""
	}
	smooth := curved(el, pts)
	closed := el.Kind == "line" && pts[0] == pts[len(pts)-1]
	var gap *opened
	if g := el.Gap; g != nil {
		const pad = 4
		gap = &opened{lo: [2]float64{g[0] - pad, g[1] - pad}, hi: [2]float64{g[0] + g[2] + pad, g[1] + g[3] + pad}}
	}
	path := outline(pts, smooth, gap)
	element := func(paint string) string {
		return fmt.Sprintf(`<path d="%s" stroke-linejoin="round"%s/>`, path, paint)
	}
	var out string
	if closed {
		out = hatch.fill(el, func() [][2]float64 {
			switch {
			case len(pts) > maxHatchPoints:
				return nil
			case smooth:
				return sample(pts)
			}
			return pts
		}, element)
	} else {
		out = element(paint(el, false))
	}
	if el.Kind == "arrow" && el.Connection != nil {
		out += head(el, el.Connection.EndHead, pts[len(pts)-2], pts[len(pts)-1])
		out += head(el, el.Connection.StartHead, pts[1], pts[0])
	}
	return out
}

// head draws the end of an arrow that arrives at tip coming from from.
func head(el scene.Element, kind *string, from, tip [2]float64) string {
	ink := stroke(el)
	if kind == nil || *kind == "" || !visible(ink) {
		return ""
	}
	dx, dy := tip[0]-from[0], tip[1]-from[1]
	length := math.Hypot(dx, dy)
	if length == 0 {
		return ""
	}
	dx, dy = dx/length, dy/length
	size := min(8+2*strokeWidth(el), max(length, 4))
	at := func(back, side float64) string {
		return n(tip[0]-dx*back-dy*side) + " " + n(tip[1]-dy*back+dx*side)
	}
	solid := fmt.Sprintf(` fill="%s" stroke="none"`, ink)
	open := fmt.Sprintf(` fill="none" stroke="%s" stroke-width="%s" stroke-linecap="round"`, ink, n(strokeWidth(el)))
	style := solid
	if strings.HasSuffix(*kind, "_outline") {
		style = open
	}
	switch strings.TrimSuffix(*kind, "_outline") {
	case "triangle":
		return fmt.Sprintf(`<path d="M%sL%sL%sZ"%s/>`, at(0, 0), at(size, size/2.4), at(size, -size/2.4), style)
	case "diamond":
		return fmt.Sprintf(`<path d="M%sL%sL%sL%sZ"%s/>`, at(0, 0), at(size/2, size/3), at(size, 0), at(size/2, -size/3), style)
	case "dot", "circle":
		return fmt.Sprintf(`<circle cx="%s" cy="%s" r="%s"%s/>`, n(tip[0]), n(tip[1]), n(size/3), style)
	case "bar":
		return fmt.Sprintf(`<path d="M%sL%s"%s/>`, at(0, size/2), at(0, -size/2), open)
	case "crowfoot_one", "crowfoot_many", "crowfoot_one_or_many":
		// How many, at an end of a relation (#440), with the measures of the canvas: 20 px, less on a short
		// stretch, opening 25° to each side of the line.
		foot := min(20, length/2)
		back, side := foot*math.Cos(25*math.Pi/180), foot*math.Sin(25*math.Pi/180)
		var d string
		if *kind != "crowfoot_one" {
			d = "M" + at(foot-back, side) + "L" + at(foot, 0) + "L" + at(foot-back, -side)
		}
		if *kind != "crowfoot_many" {
			d += "M" + at(back, side) + "L" + at(back, -side)
		}
		return fmt.Sprintf(`<path d="%s"%s/>`, d, open)
	}
	return fmt.Sprintf(`<path d="M%sL%sL%s"%s/>`, at(size, size/2), at(0, 0), at(size, -size/2), open)
}

// family maps the editor's font ids to what a reader is likely to have.
func family(id float64) string {
	switch id {
	case 1, 5:
		return "'Patrick Hand', cursive"
	case 3, 8:
		return "ui-monospace, Menlo, Consolas, monospace"
	}
	return "Inter, system-ui, sans-serif"
}

func text(el scene.Element) string { return textCut(el, nil) }

// textCut draws a text; with cuts it draws only those lines, each from where it starts.
func textCut(el scene.Element, cuts []Cut) string {
	t := el.Text
	ink := stroke(el)
	if t == nil || t.Value == "" || !visible(ink) {
		return ""
	}
	size, lead := t.Size, t.LineHeight
	if size <= 0 {
		size = 16
	}
	if lead <= 0 {
		lead = 1.25
	}
	x, anchor := el.X, "start"
	switch t.Align {
	case "center":
		x, anchor = el.X+el.Width/2, "middle"
	case "right":
		x, anchor = el.X+el.Width, "end"
	}
	// The baseline sits about a third of the size below the middle of the line.
	baseline := func(i int) string { return n(el.Y + (float64(i)+0.5)*size*lead + size*0.35) }
	var s strings.Builder
	// Without kerning and ligatures a line is as wide as the sum of its characters, which is
	// what measure.go cuts it by.
	fmt.Fprintf(&s, `<text font-family="%s" font-size="%s" fill="%s" text-anchor="%s" style="font-kerning:none;font-variant-ligatures:none" xml:space="preserve">`, family(t.Font), n(size), ink, anchor)
	if cuts == nil {
		for i, l := range strings.Split(t.Value, "\n") {
			fmt.Fprintf(&s, `<tspan x="%s" y="%s">%s</tspan>`, n(x), baseline(i), escape(l))
		}
	}
	for _, c := range cuts {
		// What is left of a line starts where it did, so it is placed there, not by the alignment.
		fmt.Fprintf(&s, `<tspan x="%s" y="%s" text-anchor="start">%s</tspan>`, n(c.X), baseline(c.Index), escape(c.Text))
	}
	s.WriteString(`</text>`)
	return s.String()
}

// escape also drops the control characters XML does not allow.
func escape(s string) string {
	return html.EscapeString(strings.Map(func(r rune) rune {
		if r < 0x20 && r != '\t' || r == 0xfffe || r == 0xffff {
			return -1
		}
		return r
	}, s))
}

func image(el scene.Element, files map[string]File) string {
	if el.Image == nil || el.Image.File == nil {
		return ""
	}
	f, ok := files[*el.Image.File]
	if !ok || !scene.ImageTypes[f.MimeType] {
		return ""
	}
	return fmt.Sprintf(`<image x="%s" y="%s" width="%s" height="%s" preserveAspectRatio="none" href="data:%s;base64,%s"/>`,
		n(el.X), n(el.Y), n(el.Width), n(el.Height), f.MimeType, base64.StdEncoding.EncodeToString(f.Data))
}
