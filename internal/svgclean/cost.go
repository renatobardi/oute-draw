package svgclean

import (
	"regexp"
	"strings"
)

// A file that passes the allowlist can still freeze the tab that draws it: references
// to references (use, mask, clipPath) multiply. So what the file expands to is added
// up, and whatever would hide a reference from that sum is refused.

// maxCost is how many elements a drawing may come to once every reference is followed.
const maxCost = 5000

var (
	// reference is the only spelling of url() accepted, quotes in pairs, so that what
	// is counted here is what the browser follows. The name is in one of the groups.
	reference = regexp.MustCompile(`(?i)url\([ \t\r\n]*(?:"#([\p{L}\p{N}_.:-]+)"|'#([\p{L}\p{N}_.:-]+)'|#([\p{L}\p{N}_.:-]+))[ \t\r\n]*\)`)
	// sheetMasks is a style sheet that sets a mask or a clip. Its selectors may match
	// any element, the content of another mask included.
	sheetMasks = regexp.MustCompile(`(?i)(mask|clip-path|(^|[;{ \t\r\n])all)[a-z-]*[ \t\r\n]*:`)
	// borrowed values take the mask of the parent without naming it.
	borrowed = regexp.MustCompile(`(?i)inherit|unset|revert`)
)

// bounded reports whether drawing the tree has a small, known cost.
func bounded(root *node) bool {
	ids := map[string]*node{}
	if !index(root, ids) || !plain(root) {
		return false
	}
	c := counter{ids: ids, done: map[*node]int{}, open: map[*node]bool{}}
	return c.cost(root) <= maxCost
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

// plain reports that every reference in the tree is written where it can be counted.
func plain(n *node) bool {
	for _, a := range n.attrs {
		if !exact(a.Value) {
			return false
		}
		switch a.Name.Local {
		case "mask", "clip-path":
			if borrowed.MatchString(a.Value) {
				return false
			}
		case "style":
			if !inline(a.Value) {
				return false
			}
		}
	}
	if n.name == "style" {
		if css := sheet(n); !exact(css) || sheetMasks.MatchString(css) {
			return false
		}
	}
	for _, c := range n.children {
		if !plain(c) {
			return false
		}
	}
	return true
}

func exact(v string) bool {
	return strings.Count(strings.ToLower(v), "url(") == len(reference.FindAllString(v, -1))
}

// inline checks a style attribute.
func inline(v string) bool {
	for _, declaration := range strings.Split(v, ";") {
		property, value, _ := strings.Cut(declaration, ":")
		property = strings.ToLower(strings.TrimSpace(property))
		if property == "all" {
			return false
		}
		if (strings.Contains(property, "mask") || strings.Contains(property, "clip-path")) && borrowed.MatchString(value) {
			return false
		}
	}
	return true
}

type counter struct {
	ids  map[string]*node
	done map[*node]int
	// open are the nodes being added up: reaching one again is a cycle.
	open map[*node]bool
}

// cost is how many elements drawing n comes to, up to just over maxCost.
func (c *counter) cost(n *node) int {
	if v, ok := c.done[n]; ok {
		return v
	}
	if c.open[n] {
		return maxCost + 1
	}
	c.open[n] = true
	defer delete(c.open, n)
	total := 1
	add := func(m *node) {
		if m != nil && total <= maxCost {
			total += c.cost(m)
		}
	}
	for _, child := range n.children {
		add(child)
	}
	if n.name == "use" {
		add(c.ids[strings.TrimPrefix(get(n, "href"), "#")])
	}
	for _, a := range n.attrs {
		for _, m := range reference.FindAllStringSubmatch(a.Value, -1) {
			if t := c.ids[m[1]+m[2]+m[3]]; t != nil && (t.name == "mask" || t.name == "clipPath") {
				add(t)
			}
		}
	}
	total = min(total, maxCost+1)
	c.done[n] = total
	return total
}
