package render

import (
	"math"
	"strings"

	"github.com/renatobardi/oute-draw/internal/scene"
)

// Text is measured with the widths of the fonts the app serves (fontmetrics.go), the
// same ones the editor draws it with. A character those fonts do not have is taken by
// the browser from some other font, so it is given the widest width it could have
// (metric) and its line is no longer cut by character: it stays whole or goes.

// textSlack absorbs the rounding of the sums, not a pixel of the drawing.
const textSlack = 1e-6

// faceOf names the app font that family() asks the reader for.
func faceOf(id float64) string {
	switch id {
	case 1, 5:
		return "hand"
	case 3, 8:
		return "mono"
	}
	return "inter"
}

// glyph is the width of one character in ems; exact is false when it is only a bound.
func glyph(r rune, font float64) (w float64, exact bool) {
	f := faces[faceOf(font)]
	if a, ok := f.advance[r]; ok {
		return float64(a) / f.per, true
	}
	return metric(r, font), false
}

// row is one line of a text, laid out.
type row struct {
	index       int // the line's place in the text
	text        string
	left, width float64
	top, bottom float64
	exact       bool      // every character is measured, none is a bound
	runes       []rune    // the characters of the line
	advance     []float64 // the width of each one
	from        []float64 // where each one starts
}

// layout places each line of a text as the picture draws it: as wide as its
// characters, starting where the alignment puts it, as high as the line.
func layout(el scene.Element) []row {
	t := el.Text
	size, lead := t.Size, t.LineHeight
	if size <= 0 {
		size = 16
	}
	if lead <= 0 {
		lead = 1.25
	}
	var rows []row
	for i, l := range strings.Split(t.Value, "\n") {
		r := row{index: i, text: l, exact: true, runes: []rune(l)}
		r.advance, r.from = make([]float64, 0, len(r.runes)), make([]float64, 0, len(r.runes))
		for _, c := range r.runes {
			w, exact := glyph(c, t.Font)
			r.advance = append(r.advance, w*size)
			r.width += w * size
			r.exact = r.exact && exact
		}
		switch t.Align {
		case "center":
			r.left = el.X + (el.Width-r.width)/2
		case "right":
			r.left = el.X + el.Width - r.width
		default:
			r.left = el.X
		}
		at := r.left
		for _, w := range r.advance {
			r.from = append(r.from, at)
			at += w
		}
		base := el.Y + (float64(i)+0.5)*size*lead + 0.35*size
		r.top = min(el.Y+float64(i)*size*lead, base-0.95*size)
		r.bottom = max(el.Y+float64(i+1)*size*lead, base+0.25*size)
		rows = append(rows, r)
	}
	return rows
}

// fits tells whether the line, as it is drawn, is inside the area.
func (r row) fits(area Box) bool {
	return r.left >= area.MinX-textSlack && r.left+r.width <= area.MaxX+textSlack && r.within(area)
}

// within tells whether the line is between the top and the bottom of the area.
func (r row) within(area Box) bool {
	return r.top >= area.MinY-textSlack && r.bottom <= area.MaxY+textSlack
}

// Cut is a line of a text that a slide cuts: what is left of it and where it starts.
type Cut struct {
	Index int
	Text  string
	X     float64
}

// cutText keeps of a text only what is inside the area. A line wholly inside stays as
// it is. One that passes a side loses the characters that do, when every character
// of it is measured, and goes whole otherwise. One above or below goes. whole is true
// when nothing was taken.
func cutText(el scene.Element, area Box) (kept []Cut, whole bool) {
	whole = true
	for _, r := range layout(el) {
		if r.text == "" {
			continue
		}
		if r.fits(area) {
			kept = append(kept, Cut{r.index, r.text, r.left})
			continue
		}
		whole = false
		if !r.exact || math.IsNaN(r.width) || !r.within(area) {
			continue
		}
		first, last := -1, -2
		for i := range r.runes {
			inside := r.from[i] >= area.MinX-textSlack && r.from[i]+r.advance[i] <= area.MaxX+textSlack
			if r.advance[i] == 0 { // a mark goes with the character before it
				inside = last == i-1
			}
			if !inside {
				continue
			}
			if first < 0 {
				first = i
			}
			last = i
		}
		if first < 0 {
			continue
		}
		if s := string(r.runes[first : last+1]); strings.TrimSpace(s) != "" {
			kept = append(kept, Cut{r.index, s, r.from[first]})
		}
	}
	return kept, whole
}

// TextWidth is how wide one line of text is, in the font of the editor with that id.
func TextWidth(line string, size, font float64) float64 {
	w := 0.0
	for _, r := range line {
		g, _ := glyph(r, font)
		w += g * size
	}
	return w
}
