// Package svgicon turns an SVG icon somebody uploaded into a small PNG. The file is
// first rebuilt from an allowlist (clean.go) and then painted in a separate process
// with a deadline and a memory ceiling (render.go), so the only thing that ever
// reaches a browser is pixels: what an SVG costs to draw is paid here, once, or the
// upload is refused.
package svgicon

import (
	"bytes"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

const (
	// MaxSize is the largest upload read.
	MaxSize = 64 << 10
	// maxClean is the largest rebuilt file painted. It is above twice the upload, the ceiling
	// while colours were written as short as the url(#g) they replace: a see-through one takes
	// up to 23 letters for those 7. Four times holds every icon of the cloud pack and each
	// worst case the tests build, and still refuses a file whose every byte is escaped into
	// five. It does not hold everything the old ceiling held: a file put together to swell in
	// three ways at once (a radius in % on each of two thousand rects, thousands of escaped
	// apostrophes and thousands of url(#g) in one attribute) goes past it and is refused.
	maxClean = 4 * MaxSize

	maxElements = 2000
	maxDepth    = 32
	// maxDrawn is how many elements a drawing may ask for once every <use> is followed: a few
	// lines that point at each other can ask for millions.
	maxDrawn = 20000

	// Namespaces are identifiers, not addresses anybody opens.
	w3         = "http:" + "//www.w3.org/"
	xlinkSpace = w3 + "1999/xlink"
	svgSpace   = w3 + "2000/svg"
)

var (
	// ErrInvalid is a file that is not an SVG this package can turn into an icon.
	ErrInvalid = errors.New("not a usable SVG")
	// ErrUnsupported is an SVG that uses something the renderer would get wrong: text,
	// clipping, masks or patterns. Painting it without them would store another icon.
	ErrUnsupported = errors.New("the SVG uses text, clipping, masks or patterns")
)

func set(names string) map[string]bool {
	out := map[string]bool{}
	for _, n := range strings.Fields(names) {
		out[n] = true
	}
	return out
}

var (
	elements    = set(`svg g defs symbol use path rect circle ellipse line polyline polygon style linearGradient radialGradient stop`)
	unsupported = set(`text tspan textPath clipPath mask pattern`)
	drawn       = set(`path rect circle ellipse line polyline polygon use`)
	attrs       = set(`id class style transform d x y x1 y1 x2 y2 cx cy r rx ry fx fy width height
		points viewBox preserveAspectRatio fill fill-opacity fill-rule stroke stroke-width
		stroke-linecap stroke-linejoin stroke-miterlimit stroke-dasharray stroke-dashoffset
		stroke-opacity opacity color display visibility gradientUnits gradientTransform
		spreadMethod offset stop-color stop-opacity href`)
	// functions a value may call; url only with a reference inside the file.
	functions = set(`rgb rgba hsl hsla url translate translatex translatey scale scalex scaley
		rotate matrix skewx skewy`)
)

type node struct {
	name     string
	attrs    []xml.Attr
	children []*node
	text     string // a run of text, when name is ""
}

// Clean returns the icon as a new SVG document holding only what is on the allowlist:
// scripts, event handlers, foreign content, animation, links, images and references to
// anything outside the file are left behind.
func Clean(data []byte) ([]byte, error) {
	out, _, err := clean(data, false)
	return out, err
}

// CleanPartial is Clean for a file that is only painted, never stored: text, clipping,
// masks and patterns are left out of it, and what they were is returned (each name once, in
// the order the file has them), instead of the whole file being refused. What the file shows
// without them is the accepted part: a clip that is the size of the icon changes nothing, a
// mask shows the shape whole. The caller says so in its log rather than hiding it.
func CleanPartial(data []byte) (out []byte, dropped []string, err error) {
	return clean(data, true)
}

func clean(data []byte, partial bool) ([]byte, []string, error) {
	if len(data) > MaxSize {
		return nil, nil, ErrInvalid
	}
	var dropped []string
	var drop *[]string
	if partial {
		drop = &dropped
	}
	root, err := parse(bytes.TrimPrefix(data, []byte{0xEF, 0xBB, 0xBF}), drop)
	if err != nil {
		return nil, nil, err
	}
	box, ok := viewBox(root)
	if !ok || !draws(root) {
		return nil, nil, ErrInvalid
	}
	if !affordable(root) {
		return nil, nil, ErrTooHeavy
	}
	rules := classRules(root)
	if flatGradients(root, rules) {
		dropped = append(dropped, "gradient")
	}
	side := strings.Fields(box)
	w, _ := strconv.ParseFloat(side[2], 64)
	h, _ := strconv.ParseFloat(side[3], 64)
	roundCorners(root, rules, w, h)
	kept := []xml.Attr{attr("xmlns", svgSpace), attr("viewBox", box)}
	for _, a := range root.attrs {
		switch a.Name.Local {
		case "width", "height", "viewBox", "x", "y":
		default:
			kept = append(kept, a)
		}
	}
	root.attrs = kept
	var out bytes.Buffer
	write(&out, root)
	if out.Len() > maxClean {
		return nil, nil, ErrInvalid
	}
	return out.Bytes(), dropped, nil
}

// roundCorners writes out the two radii of a rect as numbers, in a picture of w by h. With
// only one of rx and ry, or the other "auto", SVG rounds both by it, and the renderer (oksvg)
// took the other as zero and painted a square corner (the Azure icons: #398). The renderer
// reads them from the attributes only, and refuses the whole file on one it cannot read: here
// they are read as CSS has them (said.go) and written back as two numbers.
func roundCorners(n *node, rules classes, w, h float64) {
	if n.name == "rect" {
		said := rules.look(n)
		rx, ry := said.rx.or(auto), said.ry.or(auto)
		// A side in pt, cm or mm is drawn as that many user units, unconverted: the rect is
		// smaller than SVG has it, and the corner keeps its proportion to it.
		perX, perY := taken(get(n, "width")), taken(get(n, "height"))
		x, y := rx.in(w, w, h, perX), ry.in(h, w, h, perY)
		if rx == auto {
			x = ry.in(h, w, h, perX)
		}
		if ry == auto {
			y = rx.in(w, w, h, perY)
		}
		n.attrs = slices.DeleteFunc(n.attrs, func(a xml.Attr) bool { return a.Name.Local == "rx" || a.Name.Local == "ry" })
		if rx != auto || ry != auto {
			// Every digit of the number, so it is read back as the one it is: the last bit of a
			// radius moves a pixel, and a radius the renderer already read is worked out here by
			// the sum it does, so the rect is painted to the pixel as it was. And a number the
			// renderer reads: it keeps a radius to half the side, whatever its size.
			digits := func(f float64) string { return strconv.FormatFloat(math.Min(f, math.MaxFloat64), 'g', -1, 64) }
			n.attrs = append(n.attrs, attr("rx", digits(x)), attr("ry", digits(y)))
		}
	}
	for _, c := range n.children {
		roundCorners(c, rules, w, h)
	}
}

// taken is how many user units SVG makes of each one the renderer takes a side to have.
func taken(side string) float64 {
	for _, unit := range []string{"pt", "cm", "mm"} {
		if strings.HasSuffix(strings.TrimSpace(side), unit) {
			return units[unit]
		}
	}
	return 1
}

// flatGradients replaces every `url(#id)` that points at a gradient by one colour, the average
// of the gradient's stops, and drops the gradients. The renderer (oksvg) does not carry its
// own transform to a gradient: one in the file's units is laid over the first pixels of the
// picture, whatever size the icon is painted at, and one listed after the shape that uses it
// is refused along with the whole file (the Azure icons: #398). A flat colour is what that
// reduces to when it is painted right; a gradient is lost, a drawing is not. It says whether
// there was any gradient, so CleanPartial can name it among what the painting lacks.
func flatGradients(root *node, rules classes) bool {
	grads := map[string]*node{}
	var take func(n *node)
	take = func(n *node) {
		kept := n.children[:0]
		for _, c := range n.children {
			if c.name == "linearGradient" || c.name == "radialGradient" {
				if id := get(c, "id"); id != "" {
					grads[id] = c
				}
				continue
			}
			take(c)
			kept = append(kept, c)
		}
		n.children = kept
	}
	take(root)
	if len(grads) == 0 {
		return false
	}
	flat := map[string]string{}
	for id := range grads {
		if c, ok := averageStop(grads, rules, id, 0); ok {
			flat[id] = c
		}
	}
	swap := func(v string) string {
		return urlRef.ReplaceAllStringFunc(v, func(ref string) string {
			if c, ok := flat[urlRef.FindStringSubmatch(ref)[1]]; ok {
				return c
			}
			return ref
		})
	}
	var walk func(n *node)
	walk = func(n *node) {
		if n.name == "" {
			n.text = swap(n.text)
		}
		for i := range n.attrs {
			n.attrs[i].Value = swap(n.attrs[i].Value)
		}
		for _, c := range n.children {
			walk(c)
		}
	}
	walk(root)
	return true
}

// urlRef is a reference to an id of the file; the id has the form `local` lets through.
var urlRef = regexp.MustCompile(`url\(\s*["']?#([A-Za-z0-9_.-]+)["']?\s*\)`)

// averageStop is the colour of a gradient averaged over its length, as #rrggbb, or as
// rgba() when the gradient lets something show through. The colour of each point weighs by
// what it covers: black at 30% that fades out is a light shadow, not black (azure-a: #398).
// A gradient without stops of its own takes the ones of the gradient its href names.
func averageStop(grads map[string]*node, rules classes, id string, depth int) (string, bool) {
	g := grads[id]
	if g == nil || depth > 8 {
		return "", false
	}
	type stop struct {
		at     float64
		colour [3]float64
		p      [4]float64 // the colour already multiplied by the alpha, and the alpha
	}
	var stops []stop
	for _, c := range g.children {
		if c.name != "stop" {
			continue
		}
		said := rules.look(c)
		n := said.colour.or(black)
		alpha := float64(n.A) / 0xFF * said.opacity.or(1)
		at := said.offset.or(0)
		if len(stops) > 0 {
			at = math.Max(at, stops[len(stops)-1].at)
		}
		colour := [3]float64{float64(n.R), float64(n.G), float64(n.B)}
		stops = append(stops, stop{at, colour, [4]float64{colour[0] * alpha, colour[1] * alpha, colour[2] * alpha, alpha}})
	}
	if len(stops) == 0 {
		if href := get(g, "href"); local(href) {
			return averageStop(grads, rules, href[1:], depth+1)
		}
		return "", false
	}
	// The part before the first stop and after the last has their colour. Between two, SVG
	// takes the colour and the alpha each in a straight line, and what is painted is their
	// product: its mean is the mean of the two ends less a term for both changing at once,
	// which is 0 when the two stops have one colour or one alpha.
	var sum [4]float64
	add := func(w float64, a, b stop) {
		for i := range sum {
			sum[i] += w * (a.p[i] + b.p[i]) / 2
		}
		for i := range a.colour {
			sum[i] -= w * (a.colour[i] - b.colour[i]) * (a.p[3] - b.p[3]) / 6
		}
	}
	add(stops[0].at, stops[0], stops[0])
	for i := 1; i < len(stops); i++ {
		add(stops[i].at-stops[i-1].at, stops[i-1], stops[i])
	}
	add(1-stops[len(stops)-1].at, stops[len(stops)-1], stops[len(stops)-1])
	// An opaque gradient is left out of the division: the weights add up to 1 only nearly,
	// and the hair would round a half the other way.
	alpha := sum[3]
	opaque := alpha > 1-1e-9
	if !opaque && alpha > 0 {
		for i := range 3 {
			sum[i] /= alpha
		}
	}
	red, green, blue := int(math.Round(sum[0])), int(math.Round(sum[1])), int(math.Round(sum[2]))
	if opaque {
		return fmt.Sprintf("#%02x%02x%02x", red, green, blue), true
	}
	return fmt.Sprintf("rgba(%d,%d,%d,%.3f)", red, green, blue, alpha), true
}

func attr(name, value string) xml.Attr { return xml.Attr{Name: xml.Name{Local: name}, Value: value} }

func ours(space string) bool { return space == "" || space == svgSpace }

// parse reads the file into a tree of the allowed elements and attributes. The
// decoder is strict and knows no custom entity, so one declared in a DOCTYPE is
// an error rather than something expanded.
func parse(data []byte, drop *[]string) (*node, error) {
	dec := xml.NewDecoder(bytes.NewReader(data))
	var root *node
	var open []*node
	count := 0
	for {
		tok, err := dec.Token()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, ErrInvalid
		}
		switch t := tok.(type) {
		case xml.StartElement:
			allowed := ours(t.Name.Space) && elements[t.Name.Local]
			if len(open) == 0 {
				if root != nil || !allowed || t.Name.Local != "svg" {
					return nil, ErrInvalid
				}
			} else if ours(t.Name.Space) && unsupported[t.Name.Local] {
				if drop == nil {
					return nil, ErrUnsupported
				}
				if !slices.Contains(*drop, t.Name.Local) {
					*drop = append(*drop, t.Name.Local)
				}
				if err := dec.Skip(); err != nil {
					return nil, ErrInvalid
				}
				continue
			} else if !allowed || t.Name.Local == "svg" {
				if err := dec.Skip(); err != nil {
					return nil, ErrInvalid
				}
				continue
			}
			if count++; count > maxElements || len(open) >= maxDepth {
				return nil, ErrInvalid
			}
			n := &node{name: t.Name.Local, attrs: cleanAttrs(t.Attr)}
			if root == nil {
				root = n
			} else {
				parent := open[len(open)-1]
				parent.children = append(parent.children, n)
			}
			open = append(open, n)
		case xml.EndElement:
			n := open[len(open)-1]
			open = open[:len(open)-1]
			if n.name == "style" && !safe(sheet(n)) {
				n.children = nil
			}
		case xml.CharData:
			if len(open) == 0 {
				if len(bytes.TrimSpace(t)) > 0 {
					return nil, ErrInvalid
				}
				continue
			}
			if parent := open[len(open)-1]; parent.name == "style" {
				parent.children = append(parent.children, &node{text: string(t)})
			}
		}
	}
	if root == nil || len(open) > 0 {
		return nil, ErrInvalid
	}
	return root, nil
}

func cleanAttrs(in []xml.Attr) []xml.Attr {
	var out []xml.Attr
	seen := map[string]bool{}
	for _, a := range in {
		name := a.Name.Local
		// Only unprefixed attributes, plus the old spelling of href.
		if a.Name.Space != "" && !(name == "href" && (a.Name.Space == xlinkSpace || a.Name.Space == "xlink")) {
			continue
		}
		if !attrs[name] || seen[name] {
			continue
		}
		if name == "href" && !local(a.Value) || name != "href" && !safe(a.Value) {
			continue
		}
		value := a.Value
		if name == "d" {
			var ok bool
			if value, ok = pathData(value); !ok {
				continue
			}
		}
		seen[name] = true
		out = append(out, attr(name, value))
	}
	return out
}

// local reports a reference to an id of the same file.
func local(v string) bool {
	if len(v) < 2 || v[0] != '#' {
		return false
	}
	return strings.IndexFunc(v[1:], func(r rune) bool { return !letter(r) && !(r >= '0' && r <= '9') && !strings.ContainsRune("_.-", r) }) < 0
}

func letter(r rune) bool { return r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' }

// safe rejects a value, or a style sheet, that could reach outside the file. Escapes,
// at-rules and comments are refused outright, so nothing can be spelled another way.
func safe(v string) bool {
	if strings.ContainsAny(v, `\@<`) || strings.Contains(v, "/*") {
		return false
	}
	for i := 0; i < len(v); i++ {
		if v[i] != '(' {
			continue
		}
		start := i
		for start > 0 && (letter(rune(v[start-1])) || v[start-1] == '-') {
			start--
		}
		name := strings.ToLower(v[start:i])
		if !functions[name] {
			return false
		}
		if name == "url" && !strings.HasPrefix(strings.TrimLeft(v[i+1:], " \t\r\n\"'"), "#") {
			return false
		}
	}
	return true
}

// sheet is the text of a <style>: its own runs of text only.
func sheet(n *node) string {
	var css strings.Builder
	for _, c := range n.children {
		css.WriteString(c.text)
	}
	return css.String()
}

func get(n *node, name string) string {
	for _, a := range n.attrs {
		if a.Name.Local == name {
			return a.Value
		}
	}
	return ""
}

// viewBox is the file's own, or one made from its width and height.
func viewBox(root *node) (string, bool) {
	parts := strings.FieldsFunc(get(root, "viewBox"), func(r rune) bool { return r == ' ' || r == ',' || r == '\t' || r == '\n' || r == '\r' })
	if len(parts) == 0 {
		parts = []string{"0", "0", strings.TrimSuffix(get(root, "width"), "px"), strings.TrimSuffix(get(root, "height"), "px")}
	}
	if len(parts) != 4 {
		return "", false
	}
	for i, p := range parts {
		v, err := strconv.ParseFloat(p, 64)
		if err != nil || math.IsNaN(v) || math.Abs(v) > 1e6 || i >= 2 && v <= 0 {
			return "", false
		}
	}
	return strings.Join(parts, " "), true
}

func draws(n *node) bool {
	if drawn[n.name] {
		return true
	}
	for _, c := range n.children {
		if draws(c) {
			return true
		}
	}
	return false
}

// affordable counts what the drawing asks for with every <use> followed, and refuses one
// past maxDrawn, or that points at itself. Each element is counted once: the time does not
// grow with what the references would multiply.
func affordable(root *node) bool {
	ids := map[string][]*node{}
	var index func(n *node)
	index = func(n *node) {
		if id := get(n, "id"); id != "" {
			ids[id] = append(ids[id], n)
		}
		for _, c := range n.children {
			index(c)
		}
	}
	index(root)
	const over = maxDrawn + 1
	known := map[*node]int{} // over while it is being counted: that is a circle
	var cost func(n *node) int
	cost = func(n *node) int {
		if c, ok := known[n]; ok {
			return c
		}
		known[n] = over
		total := 1
		for _, c := range n.children {
			if c.name == "defs" || c.name == "symbol" {
				continue // drawn only by who refers to what is in it
			}
			total = min(over, total+cost(c))
		}
		if n.name == "use" {
			most := 0 // the id may be repeated: the dearest of them counts
			for _, target := range ids[strings.TrimPrefix(get(n, "href"), "#")] {
				most = max(most, cost(target))
			}
			total = min(over, total+most)
		}
		known[n] = total
		return total
	}
	return cost(root) <= maxDrawn
}

// write puts the tree out. Names come from the allowlist; values and text are escaped.
func write(out *bytes.Buffer, n *node) {
	if n.name == "" {
		_ = xml.EscapeText(out, []byte(n.text))
		return
	}
	out.WriteString("<" + n.name)
	for _, a := range n.attrs {
		out.WriteString(" " + a.Name.Local + `="`)
		_ = xml.EscapeText(out, []byte(a.Value))
		out.WriteString(`"`)
	}
	if len(n.children) == 0 {
		out.WriteString("/>")
		return
	}
	out.WriteString(">")
	for _, c := range n.children {
		write(out, c)
	}
	out.WriteString("</" + n.name + ">")
}

// pathData rewrites the data of a path with every number standing alone. Optimised
// files glue them together ("a1 1 0 011 1", "1.5.5"), and the renderer misreads the
// flags of an arc written that way. ok is false when the data does not parse.
func pathData(d string) (string, bool) {
	var out strings.Builder
	var cmd byte
	n := 0 // numbers read for the current command
	i := 0
	digit := func(j int) bool { return j < len(d) && d[j] >= '0' && d[j] <= '9' }
	for i < len(d) {
		c := d[i]
		switch {
		case c == ' ' || c == ',' || c == '\t' || c == '\n' || c == '\r':
			i++
			continue
		case strings.IndexByte("MmZzLlHhVvCcSsQqTtAa", c) >= 0:
			cmd, n = c, 0
			out.WriteByte(c)
			i++
			continue
		case cmd == 0 || cmd == 'Z' || cmd == 'z':
			return "", false
		}
		start := i
		if (cmd == 'A' || cmd == 'a') && (n%7 == 3 || n%7 == 4) {
			if c != '0' && c != '1' {
				return "", false
			}
			i++
		} else {
			if c == '+' || c == '-' {
				i++
			}
			digits := false
			for digit(i) {
				i, digits = i+1, true
			}
			if i < len(d) && d[i] == '.' {
				for i++; digit(i); i++ {
					digits = true
				}
			}
			if !digits {
				return "", false
			}
			if i < len(d) && (d[i] == 'e' || d[i] == 'E') {
				j := i + 1
				if j < len(d) && (d[j] == '+' || d[j] == '-') {
					j++
				}
				if digit(j) {
					for i = j; digit(i); i++ {
					}
				}
			}
		}
		v, err := strconv.ParseFloat(d[start:i], 64)
		if err != nil {
			return "", false
		}
		out.WriteByte(' ')
		// Without an exponent, which the renderer does not read either.
		out.WriteString(strconv.FormatFloat(v, 'f', -1, 64))
		n++
	}
	return out.String(), true
}
