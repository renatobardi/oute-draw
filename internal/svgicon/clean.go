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
	"io"
	"math"
	"strconv"
	"strings"
)

const (
	// MaxSize is the largest upload read.
	MaxSize = 64 << 10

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
	if len(data) > MaxSize {
		return nil, ErrInvalid
	}
	root, err := parse(bytes.TrimPrefix(data, []byte{0xEF, 0xBB, 0xBF}))
	if err != nil {
		return nil, err
	}
	box, ok := viewBox(root)
	if !ok || !draws(root) {
		return nil, ErrInvalid
	}
	if !affordable(root) {
		return nil, ErrTooHeavy
	}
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
	if out.Len() > 2*MaxSize {
		return nil, ErrInvalid
	}
	return out.Bytes(), nil
}

func attr(name, value string) xml.Attr { return xml.Attr{Name: xml.Name{Local: name}, Value: value} }

func ours(space string) bool { return space == "" || space == svgSpace }

// parse reads the file into a tree of the allowed elements and attributes. The
// decoder is strict and knows no custom entity, so one declared in a DOCTYPE is
// an error rather than something expanded.
func parse(data []byte) (*node, error) {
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
				return nil, ErrUnsupported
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
