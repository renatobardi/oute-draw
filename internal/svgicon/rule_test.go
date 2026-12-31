package svgicon

import (
	"bytes"
	"fmt"
	"image"
	"image/color"
	"math"
	"slices"
	"strconv"
	"strings"
	"testing"
)

// Three rules, each over everything that varies and not by example (#398):
//
//	R1  a file that was accepted is still accepted;
//	R2  a rect comes out with the corner SVG gives it, however its radii are written;
//	R3  the colour of a gradient counts what its stops let through, however that is written.
//
// What varies is how a value is spelled (the tables below: every unit, keyword and notation,
// and what is not a value at all), where it is said (the attribute, the style, a class rule,
// and any two or three of them at once), how the cascade is pushed (!important, two classes,
// the same property twice in one block, the name in capitals) and what the other property of
// the pair says. The test walks the combinations; every case the two audits of the PR found
// is one of them.
//
// What each spelling means is written here by hand, from CSS and SVG, and never asked of the
// code. The picture is painted in this process: the same code the child process runs, and
// there are too many cases to start one for each.

// decl is one declaration of a property on an element.
type decl struct {
	where     byte // 'a' the attribute, 's' the style, 'c' a class rule of its own, 'x' a rule under another kind of selector
	text      string
	important bool
	shout     bool // the name of the property in capitals, with spaces around it
	apart     bool // a class rule in a style sheet of its own, among other selectors
}

// winner is the declaration CSS takes: an !important one first, then the style, a class rule
// (the later of two) and the attribute. One that cannot be read is dropped. One the security
// filter refuses (a function off its list) takes its whole style, or style sheet, with it, as
// it always did. A rule under a selector that is not a class is not read: the renderer reads
// none of those either, for anything, so the picture is the one the classes make. ok is false
// when nothing is left, and the property has its initial value.
func winner[T any](decls []decl, words map[string]T, filtered map[string]bool) (T, bool) {
	// Where a declaration lives: the style, the shared style sheet, or a sheet of its own.
	home := func(i int, d decl) int {
		if d.apart || d.where == 'x' {
			return i
		}
		return -int(d.where)
	}
	gone := map[int]bool{}
	for i, d := range decls {
		if filtered[d.text] && d.where != 'a' {
			gone[home(i, d)] = true
		}
	}
	best, at := -1, -1
	for i, d := range decls {
		if _, ok := words[d.text]; !ok || gone[home(i, d)] || d.important && d.where == 'a' || d.where == 'x' {
			continue
		}
		strength := strings.IndexByte("acs", d.where)
		if d.important {
			strength += 3
		}
		if strength >= at {
			best, at = i, strength
		}
	}
	if best < 0 {
		var zero T
		return zero, false
	}
	return words[decls[best].text], true
}

type pattern struct {
	name  string
	decls []decl
}

// patterns are the places a word can be said in, alone and against a good value (and a
// second one) said elsewhere.
func patterns(w, good, other string) []pattern {
	a := func(t string) decl { return decl{where: 'a', text: t} }
	s := func(t string) decl { return decl{where: 's', text: t} }
	c := func(t string) decl { return decl{where: 'c', text: t} }
	imp := func(d decl) decl { d.important = true; return d }
	shout := func(d decl) decl { d.shout = true; return d }
	apart := func(d decl) decl { d.apart = true; return d }
	x := func(t string) decl { return decl{where: 'x', text: t} }
	return []pattern{
		{"atributo", []decl{a(w)}},
		{"style", []decl{s(w)}},
		{"classe", []decl{c(w)}},
		{"style, e o atributo bom", []decl{s(w), a(good)}},
		{"style bom, e o atributo", []decl{s(good), a(w)}},
		{"classe, e o atributo bom", []decl{c(w), a(good)}},
		{"classe boa, e o atributo", []decl{c(good), a(w)}},
		{"style, e a classe boa", []decl{s(w), c(good)}},
		{"style bom, e a classe", []decl{s(good), c(w)}},
		{"style e classe, e o atributo bom", []decl{s(w), c(w), a(good)}},
		{"style, com classe e atributo bons", []decl{s(w), c(other), a(good)}},
		{"style !important, e o atributo bom", []decl{imp(s(w)), a(good)}},
		{"classe !important, e o atributo bom", []decl{imp(c(w)), a(good)}},
		{"classe !important, e o style bom", []decl{imp(c(w)), s(good)}},
		{"style !important, e a classe boa !important", []decl{imp(s(w)), imp(c(good))}},
		{"style bom !important, e a classe !important", []decl{imp(s(good)), imp(c(w))}},
		{"atributo com !important, que ali não vale", []decl{imp(a(w))}},
		{"atributo com !important, e o style bom", []decl{imp(a(w)), s(good)}},
		{"duas classes, a boa antes", []decl{c(good), c(w)}},
		{"duas classes, a boa depois", []decl{c(w), c(good)}},
		{"duas classes, a boa antes e !important", []decl{imp(c(good)), c(w)}},
		{"duas vezes no style, a boa antes", []decl{s(good), s(w)}},
		{"duas vezes no style, a boa depois", []decl{s(w), s(good)}},
		{"duas vezes no style, a primeira !important", []decl{imp(s(w)), s(good)}},
		{"duas classes em duas folhas, a boa antes", []decl{apart(c(good)), apart(c(w))}},
		{"duas classes em duas folhas, a boa depois", []decl{apart(c(w)), apart(c(good))}},
		{"classe numa folha à parte, e o atributo bom", []decl{apart(c(w)), a(good)}},
		{"regra de outro seletor", []decl{x(w)}},
		{"regra de outro seletor, e o atributo bom", []decl{x(w), a(good)}},
		{"regra de outro seletor !important, e a classe boa", []decl{imp(x(w)), c(good)}},
		{"nome em maiúsculas no style", []decl{shout(s(w)), a(good)}},
		{"nome em maiúsculas na classe", []decl{shout(c(w)), a(good)}},
	}
}

// crossed are three words said at once, in the style, in a class and in the attribute.
func crossed(words []string) []pattern {
	var out []pattern
	for _, s := range words {
		for _, c := range words {
			for _, a := range words {
				out = append(out, pattern{fmt.Sprintf("style %q, classe %q e atributo %q", s, c, a),
					[]decl{{where: 's', text: s}, {where: 'c', text: c}, {where: 'a', text: a}}})
			}
		}
	}
	return out
}

// element collects what is written on one element: attributes, a style, classes and their
// rules, in one style sheet and in sheets of their own.
type element struct {
	tag                                  string
	attrs, style, classes, rules, sheets []string
}

func (e *element) say(name string, decls []decl) {
	for _, d := range decls {
		text := d.text
		if d.important {
			text += []string{" !important", "!IMPORTANT", " ! important"}[(len(e.classes)+len(e.style))%3]
		}
		prop := name
		if d.shout {
			prop = " " + strings.ToUpper(name) + " "
		}
		switch d.where {
		case 'a':
			e.attrs = append(e.attrs, name+`="`+text+`"`)
		case 's':
			e.style = append(e.style, prop+":"+text)
		case 'x': // selectors CSS would match the element by, and that are no class
			class := fmt.Sprintf("k%d", len(e.classes))
			e.classes = append(e.classes, class)
			selector := []string{e.tag, "*", e.tag + "." + class, "svg ." + class, "[class]", "#e", "svg > * ." + class}[len(text)%7]
			if selector == "#e" {
				e.attrs = append(e.attrs, `id="e"`)
			}
			e.sheets = append(e.sheets, "<style>"+selector+"{"+prop+":"+text+"}</style>")
		case 'c':
			class := fmt.Sprintf("k%d", len(e.classes))
			e.classes = append(e.classes, class)
			if d.apart {
				e.sheets = append(e.sheets, "<style>.zz ,\n."+class+", .yy{"+prop+":"+text+"}</style>")
			} else {
				e.rules = append(e.rules, "."+class+"{"+prop+":"+text+"}")
			}
		}
	}
}

// sheet is the style sheets, in the order the rules were said: the shared one comes last, as
// its rules do in every pattern that has both kinds.
func (e *element) sheet() string {
	out := strings.Join(e.sheets, "")
	if len(e.rules) > 0 {
		out += "<style>" + strings.Join(e.rules, " ") + "</style>"
	}
	return out
}

func (e *element) String() string {
	out := strings.Join(e.attrs, " ")
	if len(e.style) > 0 {
		out += ` style="` + strings.Join(e.style, ";") + `"`
	}
	if len(e.classes) > 0 {
		out += ` class="` + strings.Join(e.classes, " ") + `"`
	}
	return out
}

// rad is a radius as it is written: so many user units, or so much of the picture.
type rad struct {
	n   float64
	rel string // "": user units; "%": of its own side of the view box; "vw", "vh", "vmin", "vmax"; "auto"
}

// radii is every way to write a radius, and what it is. A length is in user units: 96 to the
// inch, 16 to the em (no font size is read here, so it is the initial one), half an em to
// the ex and the ch (what CSS gives them when there is no font to measure).
var radii = map[string]rad{
	"0": {0, ""}, "8": {8, ""}, " 8 ": {8, ""}, "\t8\n": {8, ""}, "+8": {8, ""}, "8.0": {8, ""}, "8.": {8, ""}, ".8e1": {8, ""}, "8E0": {8, ""}, "80e-1": {8, ""},
	"4": {4, ""}, "2": {2, ""}, "0.5": {.5, ""}, "7.123456789": {7.123456789, ""}, "7.99999992": {7.99999992, ""}, "33.333333%": {33.333333, "%"}, "1e3": {1000, ""}, "8px": {8, ""}, "8PX": {8, ""}, "8Px": {8, ""}, "0px": {0, ""}, "6pt": {8, ""}, "6PT": {8, ""},
	".5pc": {8, ""}, "2pc": {32, ""}, "1in": {96, ""}, "1IN": {96, ""}, ".25in": {24, ""}, ".5em": {8, ""}, "1em": {16, ""}, "1EM": {16, ""},
	"1rem": {16, ""}, "1ex": {8, ""}, "1ch": {8, ""}, "2.54cm": {96, ""}, "25.4mm": {96, ""}, "2mm": {2 * 96 / 25.4, ""}, ".2cm": {2 * 96 / 25.4, ""}, "101.6q": {96, ""}, "101.6Q": {96, ""}, "8e0px": {8, ""}, "1e308in": {math.MaxFloat64, ""},
	"25%": {25, "%"}, " 25% ": {25, "%"}, "100%": {100, "%"}, "0%": {0, "%"}, "2.5e1%": {25, "%"},
	"10vw": {10, "vw"}, "50vh": {50, "vh"}, "50VH": {50, "vh"}, "50vmin": {50, "vmin"}, "25vmax": {25, "vmax"}, "10svw": {10, "vw"}, "50dvh": {50, "vh"}, "10vi": {10, "vw"}, "50vb": {50, "vh"}, "10cqw": {10, "vw"}, "50cqmin": {50, "vmin"},
	"1e308%": {math.MaxFloat64, ""},
	"auto":   {0, "auto"}, "AUTO": {0, "auto"}, " auto ": {0, "auto"}, "Auto": {0, "auto"},
	// The keywords every property takes: valid, so they win the cascade, and what they give
	// here is the initial value (no parent of a rect has a radius to hand down).
	"inherit": {0, "auto"}, "initial": {0, "auto"}, "unset": {0, "auto"}, "revert": {0, "auto"}, "INHERIT": {0, "auto"},
}

// notRadii are not radii: CSS drops the declaration, and the next one in the cascade is used.
var notRadii = []string{"", " ", "-1", "-1px", "-.5em", "-25%", "nan", "NaN", "inf", "-inf", "infinity", "0x8", "banana", "none", "8 8", "8px 8px",
	"8xx", "8 px", "px", "%", "8%%", "1e999", "1e999%", "8,8", "--8", "8e", "e8", ".", "+", "#8", "8px8", "auto auto", "8 auto"}

// filteredLengths and filteredColours call a function the security filter has no place for: it
// leaves out the attribute, the style or the style sheet that does, as it did before this.
var (
	filteredLengths = map[string]bool{"calc(8px)": true, "min(8px, 4px)": true, "var(--r)": true}
	filteredColours = map[string]bool{"hwb(0 0% 0% / .5)": true, "color(srgb 1 0 0 / .5)": true, "lab(54 81 70 / .5)": true,
		"color-mix(in srgb, red, transparent)": true, "var(--c)": true, "oklch(63% .26 29 / .5)": true}
)

// corner is the corner SVG gives a rect of w by h in a picture of the same size: a radius
// that is auto follows the other, two of them make a square corner, and neither is more than
// half its side.
func corner(rx, ry rad, w, h float64) (x, y float64) {
	abs := func(r rad, side float64) float64 {
		switch r.rel {
		case "%":
			return r.n / 100 * side
		case "vw":
			return r.n / 100 * w
		case "vh":
			return r.n / 100 * h
		case "vmin":
			return r.n / 100 * math.Min(w, h)
		case "vmax":
			return r.n / 100 * math.Max(w, h)
		}
		return r.n
	}
	switch autoX, autoY := rx.rel == "auto", ry.rel == "auto"; {
	case autoX && autoY:
		return 0, 0
	case autoX:
		x, y = abs(ry, h), abs(ry, h)
	case autoY:
		x, y = abs(rx, w), abs(rx, w)
	default:
		x, y = abs(rx, w), abs(ry, h)
	}
	return math.Min(x, w/2), math.Min(y, h/2)
}

// colours is every way to write the colour of a stop, and what it is.
var colours = map[string]color.NRGBA{}

func init() {
	for c, texts := range map[color.NRGBA][]string{
		{255, 0, 0, 255}: {"#f00", "#F00", "#ff0000", "#FF0000", "red", "RED", "Red", " red ", "rgb(255,0,0)", "RGB(255, 0, 0)", "rgb( 255 , 0 , 0 )",
			"rgb(100%,0%,0%)", "rgb(255 0 0)", "rgb(100% 0% 0%)", "rgb(255.0 0 0)", "rgba(255,0,0,1)", "rgb(255 0 0 / 1)", "rgb(255 0 0 / 100%)", "rgb(300,-5,0)",
			"hsl(0,100%,50%)", "hsl(0, 100%, 50%)", "hsl(0 100% 50%)", "hsl(0deg 100% 50%)", "hsl(360,100%,50%)", "hsl(1turn 100% 50%)", "hsl(400grad 100% 50%)",
			"hsl(0rad 100% 50%)", "HSL(0,100%,50%)", "hsla(0,100%,50%,1)", "hsl(720deg 100% 50%)", "#ff0000ff", "#f00f"},
		{255, 0, 0, 136}: {"#f008", "#F008", "#ff000088"}, // each digit doubled: 88 of ff
		{255, 0, 0, 128}: {"#ff000080", "#FF000080", "rgba(255,0,0,.5)", "rgba(255,0,0,0.5)", "rgba(255, 0, 0, 50%)", "rgb(255,0,0,.5)",
			"rgb(255 0 0 / 50%)", "rgb(255 0 0 / .5)", "rgb(255 0 0/.5)", "rgba(255 0 0 / 0.5)", "rgb(100% 0% 0% / 50%)", "hsla(0,100%,50%,.5)",
			"hsla(0, 100%, 50%, 50%)", "hsl(0,100%,50%,.5)", "hsl(0 100% 50% / .5)", "hsla(0 100% 50% / 50%)", "RGBA(255,0,0,.5)", "rgb(255 0 0 / 5e-1)"},
		{0, 0, 255, 255}:     {"#00f", "blue", "rgb(0,0,255)", "hsl(240 100% 50%)", "hsl(-120,100%,50%)", "hsl(240deg,100%,50%)"},
		{0, 255, 0, 255}:     {"lime", "#0f0", "hsl(120deg 100% 50%)", "hsl(120 100% 50%)", "rgb(0% 100% 0%)"},
		{0, 128, 0, 255}:     {"green", "rgb(0 128 0)", "rgb(none 128 none)", "hsl(120,100%,25%)", "#008000"},
		{0, 255, 255, 255}:   {"cyan", "aqua", "hsl(0.5turn 100% 50%)", "hsl(180 100% 50%)"},
		{128, 128, 128, 255}: {"gray", "grey", "hsl(0 0% 50%)", "rgb(50%,50%,50%)", "#808080"},
		{102, 51, 153, 255}:  {"rebeccapurple", "#639"},
		// transparent is black that lets everything through, and none for an alpha is zero.
		{0, 0, 0, 0}:     {"transparent", "TRANSPARENT", "Transparent", "#0000", "#00000000", "rgba(0,0,0,0)", "rgb(0 0 0 / 0)", "rgb(0 0 0 / 0%)", "rgb(0 0 0 / none)"},
		{255, 255, 0, 0}: {"#ff00", "rgba(255,255,0,0)", "hsl(60 100% 50% / 0)"},
		// currentColor is the colour property, which is black where nothing sets it: the painter
		// says the same of it in a fill. The keywords every property takes give the initial value.
		{0, 0, 0, 255}: {"currentColor", "currentcolor", "CURRENTCOLOR", "black", "#000", "inherit", "initial", "unset", "revert", "Inherit"},
	} {
		for _, text := range texts {
			colours[text] = c
		}
	}
}

// notColours are not colours this reads: invalid ones, which CSS drops, and two valid kinds it
// has no answer for (a system colour, which is the browser's to choose, and one made from
// another). The next declaration in the cascade is used.
var notColours = []string{"", " ", "none", "NONE", "context-fill", "context-stroke", "banana", "#ff", "#ggg", "#f", "#ff000", "#ff00000", "#ff0000800",
	"ff0000", "rgb(255,0)", "rgb(255,0,0,0,0)", "rgb(a,b,c)", "rgb()", "rgb(255 0 0 0.5)", "rgb(255 0 0 / )", "url(#x)", "red blue", "#f00 #00f",
	"hsl(0 100% 50% / .5 / .5)", "rgb(from red r g b / .5)", "canvastext", "red/2"}

// opacities is every way to write a stop-opacity, and what it is: a number or a percentage,
// kept between 0 and 1.
var opacities = map[string]float64{
	".5": .5, "0.5": .5, " .5 ": .5, "50%": .5, "50.0%": .5, "+.5": .5, "5e-1": .5, "0.50": .5, "5E-1": .5, " 50% ": .5,
	".75": .75, "0.25": .25, "25%": .25,
	"1": 1, "1.0": 1, "100%": 1, "2": 1, "200%": 1, "1e3": 1,
	"0": 0, "0.0": 0, "0%": 0, "-1": 0, "-50%": 0, "-0": 0,
	"inherit": 1, "initial": 1, "unset": 1, "revert": 1,
}

var notOpacities = []string{"", " ", "meio", "nan", "inf", ".5.5", "50 %", "0,5", "%", "0.5px", "none", "auto", "1/2", "--.5", ".5 .5", "50%%"}

var filteredNumbers = map[string]bool{"calc(.5)": true, "var(--o)": true}

// offsets is every way to write the offset of a stop; what is not one counts as 0.
var offsets = map[string]float64{
	"0": 0, "0.5": .5, ".5": .5, "50%": .5, " 50% ": .5, "5e-1": .5, "+.5": .5, "1": 1, "100%": 1, "2": 1, "200%": 1, "-1": 0, "-50%": 0, "0.25": .25, "25%": .25,
}

var notOffsets = []string{"", " ", "\n\t", "banana", "50 %", "nan", "0,5", "half", "%", ".5.5", "inherit"}

func keys[T any](m map[string]T, more ...[]string) []string {
	var out []string
	for k := range m {
		out = append(out, k)
	}
	for _, list := range more {
		out = append(out, list...)
	}
	slices.Sort(out)
	return out
}

func sorted(m map[string]bool) []string { return keys(m) }

func painted(svg string) (*image.RGBA, error) {
	clean, err := Clean([]byte(svg))
	if err != nil {
		return nil, err
	}
	img, err := paint(clean)
	if err != nil {
		return nil, err
	}
	return img.(*image.RGBA), nil
}

// tally counts the cases of a rule and keeps the first of those that break it.
type tally struct {
	cases, broken int
	first         []string
}

func (c *tally) breakf(format string, args ...any) {
	if c.broken++; len(c.first) < 12 {
		c.first = append(c.first, fmt.Sprintf(format, args...))
	}
}

func TestStopsAndRadiiHoweverTheyAreWritten(t *testing.T) {
	var accepted, corners, shades tally
	accept := func(name, svg string) *image.RGBA {
		accepted.cases++
		if len(svg) > MaxSize {
			t.Fatalf("%s: %d bytes, more than MaxSize", name, len(svg))
		}
		img, err := painted(svg)
		if err != nil {
			accepted.breakf("%s: %v\n\t%.300s", name, err, svg)
			return nil
		}
		return img
	}

	// R2. A rect of 48 by 24, so a percentage of one side is not the same length on the other.
	const w, h = 48, 24
	wide := func(body string) string { return fmt.Sprintf(`<svg %s viewBox="0 0 %d %d">%s</svg>`, ns, w, h, body) }
	plain := map[string]*image.RGBA{} // the same corner written the plain way, both radii as numbers
	// sides are the two sides of the rect as written, and how many user units the renderer makes
	// of one of each: it takes a side in pt, cm or mm as that many user units, unconverted.
	type sides struct {
		w, h   string
		sx, sy float64
	}
	rectOf := func(name string, rx, ry []decl, wrap func(rect string) string, side sides) {
		e := element{tag: "rect"}
		e.say("rx", rx)
		e.say("ry", ry)
		svg := wide(e.sheet() + wrap(`<rect width="`+side.w+`" height="`+side.h+`" `+e.String()+`/>`))
		img := accept(name, svg)
		if img == nil {
			return
		}
		corners.cases++
		x, okX := winner(rx, radii, filteredLengths)
		y, okY := winner(ry, radii, filteredLengths)
		if !okX {
			x = rad{0, "auto"}
		}
		if !okY {
			y = rad{0, "auto"}
		}
		// The corner SVG gives the rect, in the proportion to its sides the renderer draws them at.
		wantX, wantY := corner(x, y, w, h)
		wantX, wantY = wantX*side.sx, wantY*side.sy
		// Written the plain way, to twelve digits: the picture is the same but for the noise of
		// the sums, which the code does not round away (it would move what the renderer already
		// read by its last bit).
		num := func(f float64) string { return strconv.FormatFloat(f, 'g', 12, 64) }
		same := `<rect width="` + num(w*side.sx) + `" height="` + num(h*side.sy) + `" rx="` + num(wantX) + `" ry="` + num(wantY) + `"/>`
		key := wrap(same)
		if plain[key] == nil {
			// Painted by the renderer as it is: nothing of this package rewrites it on the way.
			img, err := paint([]byte(wide(key)))
			if err != nil {
				t.Fatalf("the plain %s: %v", key, err)
			}
			plain[key] = img.(*image.RGBA)
		}
		// The point half a unit in from the corner: outside a corner of 4 or more, inside a square
		// one. A rect drawn a pixel or two wide has no corner to look at.
		_, _, _, a := img.At(1, (Side-h*Side/w)/2+1).RGBA()
		switch {
		case apart(img, plain[key]) > noise:
			corners.breakf("%s: not painted as %s\n\t%s", name, same, svg)
		case side.sx < .1:
		case wantX >= 4 && wantY >= 4 && a>>8 > 40, (wantX == 0 || wantY == 0) && a>>8 < 200:
			corners.breakf("%s: the corner pixel has alpha %d, painted as %s\n\t%s", name, a>>8, same, svg)
		}
	}
	rect := func(name string, rx, ry []decl, wrap func(rect string) string) {
		rectOf(name, rx, ry, wrap, sides{"48", "24", 1, 1})
	}
	bare := func(rect string) string { return rect }
	allRadii := keys(radii, notRadii, sorted(filteredLengths))
	for _, word := range allRadii {
		for _, p := range patterns(word, "4", "2pc") {
			rect(fmt.Sprintf("rx %q, %s", word, p.name), p.decls, nil, bare)
			rect(fmt.Sprintf("ry %q, %s", word, p.name), nil, p.decls, bare)
			// The other radius said, by its attribute: the one being walked must not undo it.
			rect(fmt.Sprintf("rx %q, %s, com ry=\"8\"", word, p.name), p.decls, []decl{{where: 'a', text: "8"}}, bare)
		}
	}
	few := []string{"8", "4", "banana", "", "inherit", "auto", "25%", "8px"}
	for _, p := range crossed(few) {
		rect("rx: "+p.name, p.decls, nil, bare)
		rect("ry: "+p.name+`, com rx="2"`, []decl{{where: 'a', text: "2"}}, p.decls, bare)
	}
	// The two radii against each other, each in every place, and the rect inside a group, a
	// symbol and behind a use.
	pair := []string{"\x00", "auto", "8", "4", "25%", "1em", "-1", "nan", "banana", "0", "inherit", "8PX", "", "1in", "7.123456789", "33.333333%"}
	said := func(where byte, text string) []decl {
		if text == "\x00" { // not said at all
			return nil
		}
		return []decl{{where: where, text: text}}
	}
	wraps := map[string]func(string) string{
		"solto":     bare,
		"num grupo": func(rect string) string { return `<g transform="translate(0 0)">` + rect + `</g>` },
		"por use":   func(rect string) string { return `<defs><g id="u">` + rect + `</g></defs><use href="#u"/>` },
		"em symbol": func(rect string) string { return `<symbol id="u">` + rect + `</symbol><use href="#u"/>` },
	}
	for _, places := range []string{"aa", "ss", "cc", "as", "sa", "ca", "ac", "sc", "cs"} {
		for _, x := range pair {
			for _, y := range pair {
				for where, wrap := range wraps {
					if where != "solto" && places != "as" && places != "cc" {
						continue
					}
					rect(fmt.Sprintf("rx %q em %c e ry %q em %c, %s", x, places[0], y, places[1], where), said(places[0], x), said(places[1], y), wrap)
				}
			}
		}
	}

	// The sides with a unit. The renderer takes 36pt as 36 user units where SVG makes 48 of
	// them, so the rect is drawn smaller than SVG says: its corner keeps the proportion to it.
	// A rect all in millimetres is the picture it was, and not a rounder one.
	const pt, mm = 72.0 / 96, 25.4 / 96
	for _, side := range []sides{{"48px", "24px", 1, 1}, {"36pt", "18pt", pt, pt}, {"12.7mm", "6.35mm", mm, mm}, {"1.27cm", ".635cm", mm / 10, mm / 10},
		{"36pt", "24", pt, 1}, {"48", "6.35mm", 1, mm}, {"100%", "100%", 1, 1}} {
		for _, x := range append(pair, "6pt", "2mm", ".2cm") {
			for _, y := range append(pair, "6pt", "2mm", ".2cm") {
				rectOf(fmt.Sprintf("rx %q e ry %q num rect de %s por %s", x, y, side.w, side.h), said('a', x), said('s', y), bare, side)
			}
		}
	}

	// What the renderer already read as SVG has it: both radii by their attributes, in user
	// units, px or a percentage. It paints them to the pixel as it did, and it is touchy: the
	// last bit of a radius moves a pixel.
	asItIs := func(name, svg string) {
		img := accept(name, svg)
		if img == nil {
			return
		}
		corners.cases++
		if as, err := paint([]byte(svg)); err != nil {
			t.Fatalf("%s: the renderer alone: %v", name, err)
		} else if !bytes.Equal(img.Pix, as.(*image.RGBA).Pix) {
			corners.breakf("%s: not painted as the renderer paints the file as it is\n\t%s", name, svg)
		}
	}
	already := []string{"0", "8", "4", "2.5", "7.123456789", "0.000001", "1e1", "1E1", "8.", "+8", ".5", " 8 ", "8px", "25%", "12.5%", "33.333333%", "8 %",
		"100", "1e3", "1e-3"}
	for _, size := range []string{`width="24" height="24"`, `width="20" height="10"`, `width="10" height="20"`, `x="2" y="3" width="17" height="9"`} {
		for _, x := range already {
			for _, y := range already {
				asItIs(fmt.Sprintf("rx %q e ry %q, que o pintor já lia, num rect de %s", x, y, size), icon(`<rect `+size+` rx="`+x+`" ry="`+y+`"/>`))
			}
		}
	}
	// And a rect all in one unit, sides and radii: the renderer takes each number as it is
	// written, and the radius is still that number, not one converted there and back.
	for _, unit := range []string{"pt", "cm", "mm"} {
		for _, x := range []string{"3.1", "1.7", "8.5", "3.5", "7", "0.7", "12.3", "2"} {
			for _, y := range []string{"3.1", "1.7", "8.5", "6.9", "7", "0.7", "9.5", "2"} {
				asItIs(fmt.Sprintf("rx %q e ry %q num rect todo em %s", x, y, unit),
					icon(`<rect width="20`+unit+`" height="16`+unit+`" rx="`+x+unit+`" ry="`+y+unit+`"/>`))
			}
		}
	}

	// R3. One stop is the whole gradient, so the left half of the icon is its colour through
	// its opacity. The right half is solid: a stop that lets everything through still leaves
	// an icon.
	gradient := func(stops string) string {
		return `<linearGradient id="g">` + stops + `</linearGradient><rect width="12" height="24" fill="url(#g)"/><rect x="12" width="12" height="24" fill="#00f"/>`
	}
	shade := func(name, svg string, want color.NRGBA) {
		img := accept(name, svg)
		if img == nil {
			return
		}
		shades.cases++
		got := color.NRGBAModel.Convert(img.At(Side/4, Side/2)).(color.NRGBA)
		near := func(a, b uint8) bool { return int(a)-int(b) <= 4 && int(b)-int(a) <= 4 }
		// What is all but invisible has no colour left to compare.
		if !near(got.A, want.A) || want.A > 8 && !(near(got.R, want.R) && near(got.G, want.G) && near(got.B, want.B)) {
			shades.breakf("%s: the stop is painted %v, want %v\n\t%s", name, got, want, svg)
		}
	}
	stop := func(name string, colour, opacity []decl) {
		e := element{tag: "stop"}
		e.say("stop-color", colour)
		e.say("stop-opacity", opacity)
		want, ok := winner(colour, colours, filteredColours)
		if !ok {
			want = color.NRGBA{0, 0, 0, 255}
		}
		if o, ok := winner(opacity, opacities, filteredNumbers); ok {
			want.A = uint8(math.Round(float64(want.A) * o))
		}
		shade(name, icon(e.sheet()+gradient(`<stop `+e.String()+`/>`)), want)
	}
	for _, word := range keys(colours, notColours, sorted(filteredColours)) {
		for _, p := range patterns(word, "#0f0", "gray") {
			stop(fmt.Sprintf("stop-color %q, %s", word, p.name), p.decls, nil)
		}
	}
	red := []decl{{where: 'a', text: "#f00"}}
	for _, word := range keys(opacities, notOpacities, sorted(filteredNumbers)) {
		for _, p := range patterns(word, ".75", "0.25") {
			stop(fmt.Sprintf("stop-opacity %q, %s", word, p.name), red, p.decls)
		}
	}
	for _, p := range crossed([]string{"#f00", "#0f0", "banana", "", "inherit", "transparent", "rgb(255 0 0 / 50%)"}) {
		stop("stop-color: "+p.name, p.decls, nil)
	}
	for _, p := range crossed([]string{".5", ".75", "meio", "", "inherit", "0", "50%"}) {
		stop("stop-opacity: "+p.name, red, p.decls)
	}
	// The colour against the opacity, each in every place: the two multiply.
	for _, places := range []string{"aa", "ss", "cc", "as", "sa", "ca", "ac", "sc", "cs"} {
		for _, c := range []string{"\x00", "#f00", "rgb(255 0 0 / 50%)", "#ff000080", "transparent", "banana", "inherit", "hsla(0,100%,50%,.5)", "currentColor", "none"} {
			for _, o := range []string{"\x00", ".5", "50%", "0", "meio", "inherit", "2", ""} {
				stop(fmt.Sprintf("stop-color %q em %c e stop-opacity %q em %c", c, places[0], o, places[1]), said(places[0], c), said(places[1], o))
			}
		}
	}
	// The offset is an attribute and no CSS property: the style only fills in for it, as it
	// always did here. Red up to the offset and then fading into blue at the end, the gradient
	// is red by the offset and half of the rest.
	for _, word := range keys(offsets, notOffsets) {
		for name, decls := range map[string][]decl{
			"atributo":                   {{where: 'a', text: word}},
			"style":                      {{where: 's', text: word}},
			"atributo, e o style com .5": {{where: 'a', text: word}, {where: 's', text: ".5"}},
			"atributo .5, e o style":     {{where: 'a', text: ".5"}, {where: 's', text: word}},
		} {
			var e element
			e.say("offset", decls)
			at := 0.0
			for _, d := range decls { // the attribute first; the style when it says nothing
				if v, ok := offsets[d.text]; ok {
					at = v
					break
				}
			}
			redShare := at + (1-at)/2
			want := color.NRGBA{uint8(math.Round(255 * redShare)), 0, uint8(math.Round(255 * (1 - redShare))), 255}
			shade(fmt.Sprintf("offset %q, %s", word, name), icon(gradient(`<stop stop-color="#f00" `+e.String()+`/><stop offset="1" stop-color="#00f"/>`)), want)
		}
	}

	// R1 again, by size: as many as fit of what is written longer than it came.
	many := func(one string) string {
		var b strings.Builder
		for b.Len()+len(one) < MaxSize-1024 && strings.Count(b.String(), "<") < maxElements-8 {
			b.WriteString(one)
		}
		return b.String()
	}
	veil := `<linearGradient id="g"><stop stop-color="#fff" stop-opacity=".15"/></linearGradient>`
	for name, body := range map[string]string{
		"muitos rects com um raio em porcentagem":                     many(`<rect width="24" height="24" rx="7%"/>`),
		"muitos rects com um raio em porcentagem, o mais curto":       many(`<rect rx="7%" width="9" height="9"/>`),
		"muitos rects com o raio no style":                            many(`<rect style="rx:7%" width="9" height="9"/>`),
		"muitos rects com o raio em polegadas":                        many(`<rect rx=".07in" width="9" height="9"/>`),
		"muitos rects com o raio em milímetros, de muitas casas":      many(`<rect rx="1mm" width="9" height="9"/>`),
		"muitas classes com um gradiente transparente":                `<style>` + strings.Repeat("a{b:url(#g)}", 5000) + `</style>` + veil + `<rect width="24" height="24"/>`,
		"um style muito longo com um gradiente transparente":          veil + `<rect width="24" height="24" style="` + strings.Repeat("fill:url(#g);", 4900) + `"/>`,
		"muitos elementos com preenchimento e contorno transparentes": veil + many(`<path d="M0 0h9v9z" fill="url(#g)" stroke="url(#g)"/>`),
		"muitas paradas com a cor numa classe que não se lê": `<style>.s{stop-color:banana}</style><linearGradient id="g">` +
			many(`<stop class="s" stop-color="#f00"/>`) + `</linearGradient><rect width="24" height="24" fill="url(#g)"/>`,
	} {
		accept(name, icon(body))
	}

	t.Logf("%d combinações: %d recusadas (R1); de %d rects, %d com o canto errado (R2); de %d paradas, %d com a cor errada (R3)",
		accepted.cases, accepted.broken, corners.cases, corners.broken, shades.cases, shades.broken)
	for rule, c := range map[string]tally{"R1, o arquivo é aceito": accepted, "R2, o canto que o SVG manda": corners, "R3, a cor conta a transparência": shades} {
		if c.broken > 0 {
			t.Errorf("%s: %d de %d combinações falham. As primeiras:\n%s", rule, c.broken, c.cases, strings.Join(c.first, "\n"))
		}
	}
}

// noise is how far the last bit of a radius moves a pixel of the renderer: 10vw of 48 is 4.8
// by hand and 4.800000000000001 by the sum, and the edge of the rect comes out up to 12 levels
// of 255 away. A radius that is wrong moves whole pixels.
const noise = 16

// apart is the most any channel of any pixel differs between two pictures of one size.
func apart(a, b *image.RGBA) int {
	most := 0
	for i := range a.Pix {
		d := int(a.Pix[i]) - int(b.Pix[i])
		if d < 0 {
			d = -d
		}
		most = max(most, d)
	}
	return most
}
