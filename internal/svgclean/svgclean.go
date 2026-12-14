// Package svgclean rebuilds an uploaded SVG icon from an allowlist: the output is
// written from scratch, so whatever is not named here does not come out. Scripts,
// event handlers, foreign content, animation, links and references to anything
// outside the file are all left behind.
package svgclean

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
	maxUses     = 64

	// Namespaces are identifiers, not addresses anybody opens.
	w3         = "http:" + "//www.w3.org/"
	xlinkSpace = w3 + "1999/xlink"
	svgSpace   = w3 + "2000/svg"
)

// ErrInvalid is a file that is not an SVG this package can turn into an icon.
var ErrInvalid = errors.New("not a usable SVG")

func set(names string) map[string]bool {
	out := map[string]bool{}
	for _, n := range strings.Fields(names) {
		out[n] = true
	}
	return out
}

var (
	elements = set(`svg g defs symbol use path rect circle ellipse line polyline polygon
		text tspan title desc style linearGradient radialGradient stop clipPath mask`)
	drawn  = set(`path rect circle ellipse line polyline polygon text use`)
	texted = set(`text tspan title desc style`)
	attrs  = set(`id class style transform d x y x1 y1 x2 y2 cx cy r rx ry fx fy dx dy width height
		points viewBox preserveAspectRatio fill fill-opacity fill-rule stroke stroke-width
		stroke-linecap stroke-linejoin stroke-miterlimit stroke-dasharray stroke-dashoffset
		stroke-opacity opacity color display visibility clip-path clip-rule clipPathUnits mask
		maskUnits maskContentUnits gradientUnits gradientTransform spreadMethod offset stop-color
		stop-opacity font-family font-size font-weight font-style text-anchor dominant-baseline
		letter-spacing vector-effect paint-order shape-rendering href`)
	// functions a value may call; url only with a reference inside the file.
	functions = set(`rgb rgba hsl hsla url translate translatex translatey scale scalex scaley
		rotate matrix skewx skewy calc`)
)

type node struct {
	name     string
	attrs    []xml.Attr
	children []*node
	text     string // a run of text, when name is ""
}

// Clean returns the icon as a new SVG document, 24 by 24, or ErrInvalid.
func Clean(data []byte) ([]byte, error) {
	if len(data) > MaxSize {
		return nil, ErrInvalid
	}
	root, err := parse(data)
	if err != nil {
		return nil, ErrInvalid
	}
	box, ok := viewBox(root)
	if !ok {
		return nil, ErrInvalid
	}
	dropUses(root)
	if !draws(root) || !bounded(root) {
		return nil, ErrInvalid
	}
	kept := []xml.Attr{attr("xmlns", svgSpace), attr("width", "24"), attr("height", "24"), attr("viewBox", box)}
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
			return nil, err
		}
		switch t := tok.(type) {
		case xml.StartElement:
			allowed := ours(t.Name.Space) && elements[t.Name.Local]
			if len(open) == 0 {
				if root != nil || !allowed || t.Name.Local != "svg" {
					return nil, ErrInvalid
				}
			} else if !allowed || t.Name.Local == "svg" {
				if err := dec.Skip(); err != nil {
					return nil, err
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
			if parent := open[len(open)-1]; texted[parent.name] {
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
		switch name {
		case "style":
			value = declarations(value)
		case "stroke-dasharray":
			if !strings.EqualFold(strings.TrimSpace(value), "none") {
				value = ""
			}
		}
		if value == "" && (name == "style" || name == "stroke-dasharray") {
			continue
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

// sheet is the text of a <style>, as a browser reads it: its own runs of text only.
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

// dropUses keeps a <use> only when what it points at has no <use> of its own, and
// only so many of them: references inside references multiply without limit.
func dropUses(root *node) {
	ids := map[string]*node{}
	var index func(n *node)
	index = func(n *node) {
		if id := get(n, "id"); id != "" && ids[id] == nil {
			ids[id] = n
		}
		for _, c := range n.children {
			index(c)
		}
	}
	index(root)
	var hasUse func(n *node) bool
	hasUse = func(n *node) bool {
		if n.name == "use" {
			return true
		}
		for _, c := range n.children {
			if hasUse(c) {
				return true
			}
		}
		return false
	}
	// Decided on the tree as read, before any of it is removed.
	bad := map[*node]bool{}
	uses := 0
	var judge func(n *node)
	judge = func(n *node) {
		if n.name == "use" {
			uses++
			target := ids[strings.TrimPrefix(get(n, "href"), "#")]
			bad[n] = uses > maxUses || target == nil || hasUse(target)
		}
		for _, c := range n.children {
			judge(c)
		}
	}
	judge(root)
	var prune func(n *node)
	prune = func(n *node) {
		kept := n.children[:0]
		for _, c := range n.children {
			if !bad[c] {
				prune(c)
				kept = append(kept, c)
			}
		}
		n.children = kept
	}
	prune(root)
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
