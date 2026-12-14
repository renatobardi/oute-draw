package svgclean

import (
	"regexp"
	"strings"
	"unicode/utf8"
)

// A file that passes the allowlist can still freeze the tab that draws it. Each thing
// that makes drawing expensive has its own ceiling, added up over the drawing as the
// browser expands it (use, mask, clipPath), and whatever would hide a reference from
// that sum is refused. The ceilings come from timing Chromium, with room above the
// icons of public sets.

// load is what drawing something comes to.
type load struct {
	// elements drawn.
	elements int
	// geometry is the numbers and commands of paths and points, plus the characters
	// of text: the work of rasterising an outline grows with them.
	geometry int
	// layers are the masks and clips applied, each an image composed apart.
	layers int
}

var ceiling = load{elements: 500, geometry: 20_000, layers: 64}

const (
	// glyphWeight is the outline of one character, in geometry.
	glyphWeight = 10
	// maxStops and maxSheet bound what is paid per painted pixel and per element.
	maxStops = 256
	maxSheet = 8 << 10
)

func (l load) over() bool {
	return l.elements > ceiling.elements || l.geometry > ceiling.geometry || l.layers > ceiling.layers
}

// plus adds, stopping just over the ceiling so that no sum overflows.
func (l load) plus(m load) load {
	return load{
		elements: min(l.elements+m.elements, ceiling.elements+1),
		geometry: min(l.geometry+m.geometry, ceiling.geometry+1),
		layers:   min(l.layers+m.layers, ceiling.layers+1),
	}
}

var (
	// reference is the only spelling of url() accepted, quotes in pairs, so that what
	// is counted here is what the browser follows. The name is in one of the groups.
	reference = regexp.MustCompile(`(?i)url\([ \t\r\n]*(?:"#([\p{L}\p{N}_.:-]+)"|'#([\p{L}\p{N}_.:-]+)'|#([\p{L}\p{N}_.:-]+))[ \t\r\n]*\)`)
	// sheetMasks is a style sheet that sets a mask or a clip. Its selectors may match
	// any element, the content of another mask included.
	sheetMasks = regexp.MustCompile(`(?i)(mask|clip-path)[a-z-]*[ \t\r\n\f]*:`)
	// borrowed values take the mask of the parent without naming it.
	borrowed = regexp.MustCompile(`(?i)inherit|unset|revert`)
	// token is one number or one path command.
	token = regexp.MustCompile(`[-+]?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][-+]?[0-9]+)?|[A-DF-Za-df-z]`)
	// declared is a name followed by a colon: every CSS declaration has that shape,
	// however the sheet around it is read, as escapes and comments are refused.
	declared = regexp.MustCompile(`([a-zA-Z0-9_-]+)[ \t\r\n\f]*:`)
	noDashes = regexp.MustCompile(`(?i)stroke-dasharray[ \t\r\n\f]*:[ \t\r\n\f]*none`)

	// properties are the CSS a style may set. Anything else (shadows, filters,
	// reflections, dashes) can cost without bound and changes nothing in an icon.
	properties = set(`fill fill-opacity fill-rule stroke stroke-width stroke-linecap stroke-linejoin
		stroke-miterlimit stroke-opacity stroke-dashoffset opacity color display visibility clip-path
		clip-rule mask mask-type stop-color stop-opacity solid-color solid-opacity font-family font-size
		font-weight font-style font-variant font-stretch letter-spacing word-spacing text-anchor
		dominant-baseline text-decoration text-transform text-align text-indent line-height white-space
		writing-mode direction vector-effect paint-order shape-rendering text-rendering color-rendering
		image-rendering color-interpolation mix-blend-mode isolation enable-background overflow
		transform transform-origin`)
)

// declarations keeps the allowed ones of a style attribute. Dashes stay only as
// "none": a fine pattern on a long line is millions of strokes.
func declarations(v string) string {
	var kept []string
	for _, d := range strings.Split(v, ";") {
		name, value, found := strings.Cut(d, ":")
		name = strings.ToLower(strings.TrimSpace(name))
		if found && (properties[name] || name == "stroke-dasharray" && strings.EqualFold(strings.TrimSpace(value), "none")) {
			kept = append(kept, strings.TrimSpace(d))
		}
	}
	return strings.Join(kept, ";")
}

// plainSheet reports a style sheet that only sets what is allowed.
func plainSheet(css string) bool {
	if !exact(css) || sheetMasks.MatchString(css) {
		return false
	}
	for _, m := range declared.FindAllStringSubmatch(noDashes.ReplaceAllString(css, ""), -1) {
		if !properties[strings.ToLower(m[1])] {
			return false
		}
	}
	return true
}

// bounded reports whether drawing the tree has a small, known cost.
func bounded(root *node) bool {
	ids := map[string]*node{}
	var seen census
	if !index(root, ids) || !plain(root, &seen) || seen.stops > maxStops || seen.sheet > maxSheet {
		return false
	}
	c := counter{ids: ids, done: map[*node]load{}, open: map[*node]bool{}}
	return !c.cost(root, "").over()
}

// index maps the ids; a repeated one is refused, as which element it names would
// depend on who is reading.
func index(n *node, ids map[string]*node) bool {
	if id := get(n, "id"); id != "" {
		if ids[id] != nil {
			return false
		}
		ids[id] = n
	}
	for _, c := range n.children {
		if !index(c, ids) {
			return false
		}
	}
	return true
}

// census is what is bounded in the file as written.
type census struct{ stops, sheet int }

// plain reports that every reference in the tree is written where it can be counted.
func plain(n *node, seen *census) bool {
	for _, a := range n.attrs {
		if !exact(a.Value) || (a.Name.Local == "mask" || a.Name.Local == "clip-path") && borrowed.MatchString(a.Value) {
			return false
		}
		if a.Name.Local == "style" && !inline(a.Value) {
			return false
		}
	}
	switch n.name {
	case "stop":
		seen.stops++
	case "style":
		css := sheet(n)
		seen.sheet += len(css)
		if !plainSheet(css) {
			return false
		}
	}
	for _, c := range n.children {
		if !plain(c, seen) {
			return false
		}
	}
	return true
}

func exact(v string) bool {
	return strings.Count(strings.ToLower(v), "url(") == len(reference.FindAllString(v, -1))
}

// inline checks that a style attribute borrows no mask.
func inline(v string) bool {
	for _, d := range strings.Split(v, ";") {
		property, value, _ := strings.Cut(d, ":")
		property = strings.ToLower(strings.TrimSpace(property))
		if (strings.Contains(property, "mask") || property == "clip-path") && borrowed.MatchString(value) {
			return false
		}
	}
	return true
}

type counter struct {
	ids  map[string]*node
	done map[*node]load
	// open are the nodes being added up: reaching one again is a cycle.
	open map[*node]bool
}

// cost is what drawing n comes to, up to just over the ceiling. parent is the name of
// the element around a run of text.
func (c *counter) cost(n *node, parent string) load {
	if n.name == "" {
		if parent != "text" && parent != "tspan" {
			return load{} // a title, a description or a sheet: nothing is painted
		}
		return load{}.plus(load{geometry: glyphWeight * utf8.RuneCountInString(n.text)})
	}
	if v, ok := c.done[n]; ok {
		return v
	}
	if c.open[n] {
		return load{elements: ceiling.elements + 1}
	}
	c.open[n] = true
	defer delete(c.open, n)

	total := load{}.plus(load{elements: 1, geometry: outline(n)})
	for _, child := range n.children {
		if total.over() {
			break
		}
		total = total.plus(c.cost(child, n.name))
	}
	if t := c.ids[strings.TrimPrefix(get(n, "href"), "#")]; n.name == "use" && t != nil && !total.over() {
		total = total.plus(c.cost(t, n.name))
	}
	for _, a := range n.attrs {
		for _, m := range reference.FindAllStringSubmatch(a.Value, -1) {
			t := c.ids[m[1]+m[2]+m[3]]
			if t != nil && (t.name == "mask" || t.name == "clipPath") && !total.over() {
				total = total.plus(load{layers: 1}).plus(c.cost(t, n.name))
			}
		}
	}
	c.done[n] = total
	return total
}

// outline weighs the shape an element writes out. A quarter of the length is the floor,
// for the spellings that run numbers together.
func outline(n *node) int {
	total := 0
	for _, name := range []string{"d", "points"} {
		v := get(n, name)
		total += max(len(token.FindAllStringIndex(v, -1)), len(v)/4)
	}
	return total
}
