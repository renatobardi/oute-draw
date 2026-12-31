package svgicon

import (
	"image/color"
	"math"
	"regexp"
	"strconv"
	"strings"

	"github.com/srwiley/oksvg"
)

// What a rect and a stop say of the properties this package reads for itself: the two radii
// of a rect, and the colour, the opacity and the offset of a stop. Each declaration is read
// into its value where it is found, and one that cannot be read says nothing, as CSS drops an
// invalid declaration: there is no text chosen first and read later, so nothing here can
// refuse a file, and a value nobody reads never hides one that can be read (#398).

// said is one property of an element: its value, and how strongly it was said.
type said[T any] struct {
	v  T
	at int // 0: not said
}

// How strongly, from the weakest: CSS takes the style before a class rule before the
// attribute, and an !important declaration before them all.
const (
	asFillIn    = 1 // the offset in a style
	asAttribute = 2
	asClass     = 3       // plus the place of the rule in the file: of two classes, the later rule wins
	asStyle     = 1 << 20 // above any place: the file has fewer rules than bytes
	important   = 1 << 21 // on top of asClass and of asStyle
)

// hear takes the value when nothing stronger was said; of two as strong, the later.
func (s *said[T]) hear(v T, at int) {
	if at >= s.at {
		*s = said[T]{v, at}
	}
}

// or is the value, or the initial one when nothing was said.
func (s said[T]) or(initial T) T {
	if s.at == 0 {
		return initial
	}
	return s.v
}

// look is what an element says of every property read here.
type look struct {
	rx, ry  said[length]
	colour  said[color.NRGBA]
	opacity said[float64]
	offset  said[float64]
}

var (
	bang  = regexp.MustCompile(`(?i)\s*!\s*important$`)
	black = color.NRGBA{A: 0xFF}
	auto  = length{of: "auto"}
	// wide are the keywords every property takes. They are valid, so they win the cascade like
	// any value; what they give is the initial value, since none of these properties is set on
	// what a rect or a stop could take it from.
	wide = set(`inherit initial unset revert revert-layer`)
)

// hear takes one declaration, said with strength at.
func (l *look) hear(name, value string, at int) {
	value = strings.TrimSpace(value)
	if name == "offset" {
		// An attribute and no CSS property: a style only fills in for it, as it always did here.
		if at == asStyle {
			at = asFillIn
		}
		if f, ok := fraction(value); ok && at <= asAttribute {
			l.offset.hear(f, at)
		}
		return
	}
	if rest := bang.ReplaceAllString(value, ""); rest != value && at >= asClass {
		value, at = rest, at+important
	}
	switch name {
	case "rx":
		hear(&l.rx, value, at, readLength, auto)
	case "ry":
		hear(&l.ry, value, at, readLength, auto)
	case "stop-color":
		hear(&l.colour, value, at, readColour, black)
	case "stop-opacity":
		hear(&l.opacity, value, at, fraction, 1)
	}
}

func hear[T any](s *said[T], value string, at int, read func(string) (T, bool), initial T) {
	if wide[strings.ToLower(value)] {
		s.hear(initial, at)
	} else if v, ok := read(value); ok {
		s.hear(v, at)
	}
}

// over lays what another look says over this one, each property by its strength.
func (l *look) over(top look) {
	l.rx.hear(top.rx.v, top.rx.at)
	l.ry.hear(top.ry.v, top.ry.at)
	l.colour.hear(top.colour.v, top.colour.at)
	l.opacity.hear(top.opacity.v, top.opacity.at)
	l.offset.hear(top.offset.v, top.offset.at)
}

// declarations calls f with every "name: value" of a style, the name in lower case.
func declarations(style string, f func(name, value string)) {
	for _, decl := range strings.Split(style, ";") {
		if name, value, ok := strings.Cut(decl, ":"); ok {
			f(strings.ToLower(strings.TrimSpace(name)), value)
		}
	}
}

// classes are the `.name { … }` rules of the file's style sheets, the selectors the renderer
// reads too, each already read into what it says. A rule that says nothing read here is not
// kept: every class of a selector list times every declaration would grow with the square of
// the file.
type classes map[string]look

func classRules(root *node) classes {
	rules := classes{}
	place := 0
	var walk func(n *node)
	walk = func(n *node) {
		if n.name == "style" {
			for _, block := range strings.Split(sheet(n), "}") {
				selectors, body, ok := strings.Cut(block, "{")
				if !ok {
					continue
				}
				place++
				var rule look
				declarations(body, func(name, value string) { rule.hear(name, value, asClass+place) })
				if rule == (look{}) {
					continue
				}
				for _, selector := range strings.Split(selectors, ",") {
					if class, ok := strings.CutPrefix(strings.TrimSpace(selector), "."); ok {
						said := rules[class]
						said.over(rule)
						rules[class] = said
					}
				}
			}
		}
		for _, c := range n.children {
			walk(c)
		}
	}
	walk(root)
	return rules
}

// look is what an element says: by its attributes, by the rules of its classes and by its style.
func (c classes) look(n *node) look {
	var l look
	for _, a := range n.attrs {
		l.hear(a.Name.Local, a.Value, asAttribute)
	}
	for _, class := range strings.Fields(get(n, "class")) {
		l.over(c[class])
	}
	declarations(get(n, "style"), func(name, value string) { l.hear(name, value, asStyle) })
	return l
}

// length is a radius as it is written.
type length struct {
	n  float64
	of string // a unit of units, "" for user units; "%", "vw", "vh", "vmin", "vmax": hundredths of the picture; "auto"
}

var (
	// units are the CSS lengths that do not depend on the picture, in user units: 96 to the inch.
	// No font size is read here, so an em is the initial 16, and an ex and a ch are the half of
	// it CSS gives them where there is no font to measure.
	units = map[string]float64{"": 1, "px": 1, "in": 96, "cm": 96 / 2.54, "mm": 96 / 25.4, "q": 96 / 101.6, "pt": 96.0 / 72, "pc": 16,
		"em": 16, "rem": 16, "ex": 8, "rex": 8, "ch": 8, "rch": 8, "ic": 16, "ric": 16}
	// shares are the ones that are hundredths of the picture, which is the view box here.
	shares = map[string]string{"%": "%"}
)

func init() {
	for _, size := range []string{"", "s", "l", "d"} { // the small, large and dynamic viewports are the one picture
		for unit, of := range map[string]string{"w": "vw", "h": "vh", "i": "vw", "b": "vh", "min": "vmin", "max": "vmax"} {
			shares[size+"v"+unit] = of
			shares["cq"+unit] = of // there is no container but the picture
		}
	}
}

// readLength reads a radius: auto, or a number from zero up with a CSS unit, a percentage or
// nothing after it. The number is read by what the renderer reads one with (strconv), so a
// radius it read before is still read.
func readLength(v string) (length, bool) {
	v = strings.ToLower(v)
	if v == "auto" {
		return auto, true
	}
	i := len(v)
	for i > 0 && (v[i-1] == '%' || letter(rune(v[i-1]))) {
		i--
	}
	digits := v[:i]
	if v[i:] == "%" {
		// The renderer lets a space come before the sign, which CSS does not: "8 %" was painted
		// as 8%, and still is.
		digits = strings.TrimSpace(digits)
	}
	n, ok := number(digits)
	if !ok || n < 0 {
		return length{}, false
	}
	if _, ok := units[v[i:]]; ok {
		return length{n, v[i:]}, true
	}
	of, ok := shares[v[i:]]
	return length{n, of}, ok
}

// in is the length in the units the renderer draws a side in, in a picture of w by h: side is
// the one a percentage is of, and per is how many user units SVG makes of one of those. With
// per 1, a number and a percentage come out of the sum the renderer does itself.
func (l length) in(side, w, h, per float64) float64 {
	var whole float64
	switch l.of {
	case "%":
		whole = side
	case "vw":
		whole = w
	case "vh":
		whole = h
	case "vmin":
		whole = math.Min(w, h)
	case "vmax":
		whole = math.Max(w, h)
	default:
		// The unit over the one of the side, first: a radius in the unit of its side is the
		// number it is written as, and not one converted there and back.
		return l.n * (units[l.of] / per)
	}
	return l.n / 100 * whole / per
}

func number(v string) (float64, bool) {
	f, err := strconv.ParseFloat(v, 64)
	return f, err == nil && !math.IsNaN(f) && !math.IsInf(f, 0)
}

// fraction reads a number or a percentage and keeps it from 0 to 1, as the offset and the
// opacity of a stop, and the alpha of a colour, are written.
func fraction(v string) (float64, bool) {
	return part(v, 1)
}

// part reads one value of a colour: a number up to full, or a percentage of it.
func part(v string, full float64) (float64, bool) {
	digits, pct := strings.CutSuffix(v, "%")
	f, ok := number(digits)
	if pct {
		f *= full / 100
	}
	return math.Min(math.Max(f, 0), full), ok
}

// readColour reads a colour as CSS writes one with what the security filter lets through:
// a name, transparent, currentColor, #rgb with or without the alpha, and rgb() and hsl() with
// commas or with spaces and a slash. currentColor is black, as the renderer has it (Read).
func readColour(v string) (color.NRGBA, bool) {
	v = strings.ToLower(v)
	switch v {
	case "transparent":
		return color.NRGBA{}, true
	case "currentcolor":
		return black, true
	case "rebeccapurple": // the one name CSS has that SVG 1.1, and so the renderer, has not
		return color.NRGBA{0x66, 0x33, 0x99, 0xFF}, true
	}
	// What the renderer reads is read by it: a stop has the colour a fill of the same text has.
	if c, err := oksvg.ParseSVGColor(v); err == nil && c != nil {
		return color.NRGBAModel.Convert(c).(color.NRGBA), true
	}
	if hex, ok := strings.CutPrefix(v, "#"); ok {
		if len(hex) == 4 {
			hex = string([]byte{hex[0], hex[0], hex[1], hex[1], hex[2], hex[2], hex[3], hex[3]})
		}
		n, err := strconv.ParseUint(hex, 16, 32)
		return color.NRGBA{uint8(n >> 24), uint8(n >> 16), uint8(n >> 8), uint8(n)}, err == nil && len(hex) == 8
	}
	name, args, _ := strings.Cut(v, "(")
	args, closed := strings.CutSuffix(args, ")")
	// The alpha is a fourth value between commas, or comes after a slash.
	var parts []string
	alpha := "1"
	if strings.Contains(args, ",") {
		parts = strings.Split(args, ",")
		if len(parts) == 4 {
			parts, alpha = parts[:3], parts[3]
		}
	} else {
		var slash bool
		if args, alpha, slash = strings.Cut(args, "/"); !slash {
			alpha = "1"
		}
		parts = strings.Fields(args)
	}
	if !closed || len(parts) != 3 {
		return color.NRGBA{}, false
	}
	var c [4]float64
	ok := true
	read := func(i int, v string, full float64) {
		if v = strings.TrimSpace(v); v == "none" { // a missing one counts as zero
			return
		}
		var valid bool
		c[i], valid = part(v, full)
		ok = ok && valid
	}
	read(3, alpha, 1)
	switch name {
	case "rgb", "rgba":
		for i, p := range parts {
			read(i, p, 255)
		}
	case "hsl", "hsla":
		hue, valid := angle(strings.TrimSpace(parts[0]))
		read(1, strings.TrimSuffix(strings.TrimSpace(parts[1]), "%"), 100)
		read(2, strings.TrimSuffix(strings.TrimSpace(parts[2]), "%"), 100)
		ok = ok && valid
		s, l := c[1]/100, c[2]/100
		for i, n := range []float64{0, 8, 4} { // the conversion as CSS Color writes it
			k := math.Mod(n+hue/30, 12)
			c[i] = 255 * (l - s*math.Min(l, 1-l)*math.Max(-1, math.Min(math.Min(k-3, 9-k), 1)))
		}
	default:
		ok = false
	}
	return color.NRGBA{uint8(math.Round(c[0])), uint8(math.Round(c[1])), uint8(math.Round(c[2])), uint8(math.Round(c[3] * 0xFF))}, ok
}

// angle reads a hue, in degrees from 0 to 360.
func angle(v string) (float64, bool) {
	turn := 360.0
	for _, unit := range []struct { // grad before the rad it ends in
		name string
		turn float64
	}{{"deg", 360}, {"grad", 400}, {"rad", 2 * math.Pi}, {"turn", 1}} {
		if digits, ok := strings.CutSuffix(v, unit.name); ok {
			v, turn = digits, unit.turn
			break
		}
	}
	if v == "none" {
		return 0, true
	}
	f, ok := number(v)
	return math.Mod(math.Mod(f/turn*360, 360)+360, 360), ok
}
