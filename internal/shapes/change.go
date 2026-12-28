package shapes

import (
	"encoding/json"
	"math"
	"slices"
	"strings"

	"github.com/renatobardi/oute-draw/internal/scene"
)

// check judges what does not depend on the drawing: every number in range, every word in its
// list. kind is the type of the shape it is for.
func (s Shape) check(kind string) error {
	path, isText := paths[kind], kind == "text"
	for _, f := range []struct {
		name   string
		v      *float64
		lo, hi float64
	}{
		{"x", s.X, -maxPlace, maxPlace}, {"y", s.Y, -maxPlace, maxPlace}, {"width", s.Width, 1, maxSize}, {"height", s.Height, 1, maxSize},
		{"fontSize", s.FontSize, 6, maxFont}, {"strokeWidth", s.StrokeWidth, 0.5, 20}, {"opacity", s.Opacity, 0, 100},
	} {
		if f.v != nil && !(*f.v >= f.lo && *f.v <= f.hi) {
			return bad("%s is a number from %v to %v", f.name, f.lo, f.hi)
		}
	}
	for _, f := range []struct {
		name string
		v    *string
		list []string
	}{
		{"font", s.Font, []string{"inter", "mono", "handwritten"}}, {"align", s.Align, aligns}, {"valign", s.VAlign, valign},
		{"strokeStyle", s.StrokeStyle, styles}, {"startHead", s.StartHead, heads}, {"endHead", s.EndHead, heads},
	} {
		if f.v != nil && !slices.Contains(f.list, *f.v) {
			return bad("%s is one of %s", f.name, strings.Join(f.list, ", "))
		}
	}
	for name, v := range map[string]*string{"stroke": s.Stroke, "fill": s.Fill, "textColor": s.TextColor} {
		if v != nil && *v != none && !colorRe.MatchString(*v) {
			return bad("%s is a color as #rrggbb, or transparent", name)
		}
	}
	if s.Group != nil && *s.Group != "" && (!idRe.MatchString(*s.Group) || strings.HasPrefix(*s.Group, "dsl-")) {
		return bad("group has letters, digits, _ and -, up to %d, and does not start with dsl-", maxID)
	}
	if s.Order != nil && *s.Order != "front" && *s.Order != "back" {
		return bad("order is front or back")
	}
	if s.Link != nil && *s.Link != "" && !scene.ValidLink(*s.Link) {
		return bad("link is an http, https or mailto address")
	}
	if s.Text != nil && len([]rune(*s.Text)) > MaxText {
		return bad("text has up to %d characters", MaxText)
	}
	if len(s.Points) > MaxPoints || s.Points != nil && len(s.Points) < 2 {
		return bad("points has from 2 to %d points", MaxPoints)
	}
	for _, p := range s.Points {
		if len(p) != 2 || !(math.Abs(p[0]) <= maxPlace && math.Abs(p[1]) <= maxPlace) {
			return bad("a point is [x, y], each from %d to %d", -maxPlace, maxPlace)
		}
	}
	switch {
	case !path && (s.Points != nil || s.Curved != nil):
		return bad("points and curved are for arrow and line")
	case kind != "arrow" && (s.From != nil || s.To != nil || s.StartHead != nil || s.EndHead != nil):
		return bad("from, to, startHead and endHead are for arrow")
	case path && (s.X != nil || s.Y != nil || s.Width != nil || s.Height != nil):
		return bad("an %s is placed by its points, not by x, y, width and height", kind)
	case isText && s.Height != nil:
		return bad("the height of a text comes from the text: leave it out")
	case isText && (s.TextColor != nil || s.VAlign != nil):
		return bad("textColor and valign are for the label of a shape; a text uses stroke")
	case !boxes[kind] && !isText && kind != "arrow" && (s.Text != nil || s.TextColor != nil || s.FontSize != nil || s.Font != nil || s.Align != nil || s.VAlign != nil):
		return bad("a %s has no text", kind)
	case kind != "rectangle" && kind != "diamond" && s.Rounded != nil:
		return bad("rounded is for rectangle and diamond")
	case kind == "freedraw" && (s.Width != nil || s.Height != nil):
		return bad("a freehand stroke can be moved, not resized")
	}
	return nil
}

func (b *board) add(id string, s Shape, order, labelOrder *string) error {
	if !boxes[s.Type] && !paths[s.Type] && s.Type != "text" {
		return bad("type is rectangle, ellipse, diamond, text, arrow or line")
	}
	if s.Order != nil {
		return bad("order is for changing a shape that is already there: a new one goes on top, in the order it comes")
	}
	if err := s.check(s.Type); err != nil {
		return err
	}
	el := element{}
	switch {
	case s.Type == "text":
		if s.X == nil || s.Y == nil || s.Text == nil || clean(*s.Text) == "" {
			return bad("a text needs x, y and text")
		}
	case paths[s.Type]:
		both := s.From != nil && *s.From != "" && s.To != nil && *s.To != ""
		if s.Points == nil && !both {
			return bad("give points, or both from and to")
		}
	case s.X == nil || s.Y == nil || s.Width == nil || s.Height == nil:
		return bad("a %s needs x, y, width and height", s.Type)
	}
	b.put(el, id, s.Type, order)
	switch s.Type {
	case "text":
		textFields(el, "left", "top")
		el.set("containerId", nil)
	case "arrow":
		for k, v := range map[string]any{"startBinding": nil, "endBinding": nil, "startArrowhead": nil, "endArrowhead": "arrow", "elbowed": false} {
			el.set(k, v)
		}
	case "line":
		for _, k := range []string{"startBinding", "endBinding", "startArrowhead", "endArrowhead"} {
			el.set(k, nil)
		}
	}
	return b.apply(el, s, labelOrder)
}

func textFields(t element, align, vertical string) {
	for k, v := range map[string]any{"text": "", "originalText": "", "fontSize": defaultSize, "fontFamily": fonts["inter"], "lineHeight": lead,
		"textAlign": align, "verticalAlign": vertical, "autoResize": true} {
		t.set(k, v)
	}
}

func (b *board) update(el element, s Shape, labelOrder *string) error {
	kind := el.str("type")
	if s.Type != "" && s.Type != kind {
		return bad("this is a %s: the type of a shape does not change; remove it and add another", kind)
	}
	if err := s.check(kind); err != nil {
		return err
	}
	if kind == "text" && s.Text != nil && clean(*s.Text) == "" {
		return bad("a text cannot be empty: remove it instead")
	}
	b.touch(el)
	return b.apply(el, s, labelOrder)
}

// clean takes out what no font draws.
func clean(s string) string {
	s = strings.NewReplacer("\r\n", "\n", "\r", "\n", "\t", "    ").Replace(s)
	s = strings.Map(func(r rune) rune {
		if r < 0x20 && r != '\n' || r == 0x7f || r == 0x2028 || r == 0x2029 {
			return -1
		}
		return r
	}, s)
	if strings.TrimSpace(s) == "" {
		return ""
	}
	return s
}

// apply writes the fields that came into a shape that is already on the board.
func (b *board) apply(el element, s Shape, labelOrder *string) error {
	kind, id := el.str("type"), el.str("id")
	put := func(key string, v *string) {
		if v != nil {
			el.set(key, *v)
		}
	}
	put("strokeColor", s.Stroke)
	put("backgroundColor", s.Fill)
	put("strokeStyle", s.StrokeStyle)
	if s.StrokeWidth != nil {
		el.set("strokeWidth", *s.StrokeWidth)
	}
	if s.Opacity != nil {
		el.set("opacity", *s.Opacity)
	}
	if s.Sketch != nil {
		el.set("roughness", map[bool]int{true: 1}[*s.Sketch])
	}
	if s.Rounded != nil {
		el.set("roundness", nil)
		if *s.Rounded {
			el.set("roundness", map[string]int{"type": map[string]int{"rectangle": 3, "diamond": 2}[kind]})
		}
	}
	if s.Curved != nil {
		el.set("roundness", nil)
		if *s.Curved {
			el.set("roundness", map[string]int{"type": 2})
		}
	}
	for key, v := range map[string]*string{"startArrowhead": s.StartHead, "endArrowhead": s.EndHead} {
		if v == nil {
			continue
		}
		put(key, v)
		if *v == "none" {
			el.set(key, nil)
		}
	}
	if s.Group != nil {
		groups := []string{}
		if *s.Group != "" {
			groups = append(groups, *s.Group)
		}
		el.set("groupIds", groups)
	}
	if s.Link != nil {
		put("link", s.Link)
		if *s.Link == "" {
			el.set("link", nil)
		}
	}

	if paths[kind] {
		if err := b.route(el, s); err != nil {
			return err
		}
	} else {
		was := el.box()
		at := was
		for _, f := range []struct{ v, to *float64 }{{s.X, &at.x}, {s.Y, &at.y}, {s.Width, &at.w}, {s.Height, &at.h}} {
			if f.v != nil {
				*f.to = *f.v
			}
		}
		// By the difference: a freehand stroke is stored from its first point, not its corner.
		el.set("x", round(el.num("x")+at.x-was.x))
		el.set("y", round(el.num("y")+at.y-was.y))
		if kind != "freedraw" {
			el.set("width", at.w)
			el.set("height", at.h)
		}
		if kind == "text" {
			b.write(el, s)
			width := 0.0
			if s.Width != nil {
				el.set("autoResize", false)
			}
			if string(el["autoResize"]) == "false" {
				width = at.w
			}
			fit(el, width)
			if width > 0 {
				el.set("width", width)
			}
		}
		if now := el.box(); now != was {
			b.moved[id] = was
		}
	}
	if kind == "text" {
		return nil
	}
	return b.relabel(el, s, labelOrder)
}

// write puts the fields of the text into a text element.
func (b *board) write(t element, s Shape) {
	if s.Text != nil {
		t.set("originalText", clean(*s.Text))
	}
	if s.FontSize != nil {
		t.set("fontSize", *s.FontSize)
	}
	if s.Font != nil {
		t.set("fontFamily", fonts[*s.Font])
	}
	if s.Align != nil {
		t.set("textAlign", *s.Align)
	}
	if s.VAlign != nil {
		t.set("verticalAlign", *s.VAlign)
	}
}

// relabel makes, changes or takes out the text of a shape, and puts it in its place.
func (b *board) relabel(el element, s Shape, order *string) error {
	id := el.str("id")
	t := b.label(el)
	if t != nil && s.Text != nil && clean(*s.Text) == "" {
		b.touch(t)
		t.set("isDeleted", true)
		delete(b.labels, id)
		b.detach(el, t.str("id"))
		return nil
	}
	if t == nil {
		if s.Text == nil || clean(*s.Text) == "" {
			if s.FontSize != nil || s.Font != nil || s.Align != nil || s.VAlign != nil || s.TextColor != nil {
				return bad("it has no text: fontSize, font, align, valign and textColor need one")
			}
			return nil
		}
		t = element{}
		b.put(t, b.freeID("t"), "text", order)
		textFields(t, "center", "middle")
		t.set("containerId", id)
		b.labels[id] = t
		b.attach(el, "text", t.str("id"))
	}
	refit := s.Text != nil || s.FontSize != nil || s.Font != nil || s.Align != nil || s.VAlign != nil
	_, moved := b.moved[id]
	if !refit && !moved && !b.routed[id] && s.TextColor == nil && s.Opacity == nil && s.Group == nil {
		return nil // nothing of this is about the label
	}
	b.touch(t)
	b.write(t, s)
	if s.TextColor != nil {
		t.set("strokeColor", *s.TextColor)
	}
	if s.Opacity != nil {
		t.set("opacity", *s.Opacity)
	}
	if s.Group != nil || refit {
		t["groupIds"] = el["groupIds"]
	}
	if refit || moved || b.routed[id] {
		b.placeLabel(el, refit)
	}
	return nil
}

// ---------------------------------------------------------------- arrows

// gap is what an arrow leaves between its end and the shape.
const gap = 4

// target is the shape an arrow may hold on to, by its id or by the id of a node in the code.
func (b *board) target(id string) (element, error) {
	el := b.alive(id)
	if el == nil {
		el = b.alive(b.nodes[id])
	}
	if el == nil {
		return nil, bad("there is no shape %.64q to tie the arrow to", id)
	}
	if c := el.str("containerId"); c != "" && b.alive(c) != nil {
		el = b.alive(c)
	}
	if kind := el.str("type"); !boxes[kind] && kind != "text" && kind != "image" {
		return nil, bad("an arrow holds on to a shape, a text or an image, not to a %s", kind)
	}
	return el, nil
}

// route places an arrow or a line: by its points, by what it is tied to, or both.
func (b *board) route(el element, s Shape) error {
	id := el.str("id")
	if s.From != nil || s.To != nil {
		for _, end := range []struct {
			key string
			v   *string
		}{{"startBinding", s.From}, {"endBinding", s.To}} {
			if end.v == nil {
				continue
			}
			var to element
			if *end.v != "" {
				var err error
				if to, err = b.target(*end.v); err != nil {
					return err
				}
			}
			old := b.alive(el.bound(end.key))
			el.set(end.key, nil)
			if to != nil {
				el.set(end.key, map[string]any{"elementId": to.str("id"), "focus": 0, "gap": gap})
			}
			if old != nil && el.bound("startBinding") != old.str("id") && el.bound("endBinding") != old.str("id") {
				b.detach(old, id)
			}
			if to != nil {
				b.attach(to, "arrow", id)
			}
		}
		b.index(el)
		if from, to := b.alive(el.bound("startBinding")), b.alive(el.bound("endBinding")); from != nil && to != nil {
			a, _ := from.code()
			c, _ := to.code()
			if a != "" && c != "" {
				return bad("a connection between two nodes of the diagram belongs in its code")
			}
		}
	}
	if s.Points == nil && s.From == nil && s.To == nil {
		return nil
	}
	pts := el.path()
	if s.Points != nil {
		pts = nil
		for _, p := range s.Points {
			pts = append(pts, point{p[0], p[1]})
		}
		if el.flag("elbowed") {
			// The points given are the path: the canvas would bend an elbow arrow again.
			el.set("elbowed", false)
			delete(el, "fixedSegments")
		}
	}
	from, to := b.alive(el.bound("startBinding")), b.alive(el.bound("endBinding"))
	if len(pts) < 2 {
		if from == nil || to == nil {
			return bad("give points, or both from and to")
		}
		if from.str("id") == to.str("id") {
			return bad("an arrow from a shape to itself needs points")
		}
		pts = []point{from.box().center(), to.box().center()}
	}
	el.setPath(ends(pts, from, to))
	b.routed[id] = true
	return nil
}

// ends brings the first and the last point of a path to the edge of what they are tied to,
// aiming at its middle.
func ends(pts []point, from, to element) []point {
	pts = slices.Clone(pts)
	last := len(pts) - 1
	first, second, before, end := pts[0], pts[1], pts[last-1], pts[last]
	if len(pts) == 2 {
		if from != nil {
			before = from.box().center()
		}
		if to != nil {
			second = to.box().center()
		}
	}
	if from != nil {
		first = edge(from, second)
	}
	if to != nil {
		end = edge(to, before)
	}
	pts[0], pts[last] = first, end
	return pts
}

// edge is where the line from the middle of a shape to p leaves it, a little outside.
func edge(of element, p point) point {
	at := of.box()
	c := at.center()
	dx, dy := p.x-c.x, p.y-c.y
	if dx == 0 && dy == 0 {
		dy = 1
	}
	w, h := max(at.w/2, 0.5), max(at.h/2, 0.5)
	var k float64
	switch of.str("type") {
	case "ellipse":
		k = 1 / math.Hypot(dx/w, dy/h)
	case "diamond":
		k = 1 / (math.Abs(dx)/w + math.Abs(dy)/h)
	default:
		k = 1 / max(math.Abs(dx)/w, math.Abs(dy)/h)
	}
	k += gap / math.Hypot(dx, dy)
	return point{c.x + dx*k, c.y + dy*k}
}

// follow takes the arrows along with the shapes this call moved or resized, whoever drew them.
func (b *board) follow() {
	done := map[string]bool{}
	for _, el := range slices.Clone(b.changed) {
		if _, ok := b.moved[el.str("id")]; !ok {
			continue
		}
		for _, a := range b.arrows[el.str("id")] {
			if id := a.str("id"); !done[id] && !b.routed[id] && !a.gone() {
				done[id] = true
				b.reroute(a)
			}
		}
	}
}

func (b *board) reroute(a element) {
	pts := a.path()
	from, to := b.alive(a.bound("startBinding")), b.alive(a.bound("endBinding"))
	if len(pts) < 2 || from == nil && to == nil {
		return
	}
	b.touch(a)
	last := len(pts) - 1
	aimed := func(key string, of element) bool {
		var t struct {
			Focus *float64 `json:"focus"`
		}
		return of == nil || json.Unmarshal(a[key], &t) == nil && t.Focus != nil && math.Abs(*t.Focus) < 0.01 && of.num("angle") == 0
	}
	if !a.flag("elbowed") && aimed("startBinding", from) && aimed("endBinding", to) {
		pts = ends(pts, from, to)
	} else {
		// Tied off the middle, or turned: each end keeps its place on the shape.
		start, end := b.carried(from, pts[0]), b.carried(to, pts[last])
		if a.flag("elbowed") {
			pts = bend(pts, start, end)
		} else {
			pts[0], pts[last] = start, end
		}
		if len(pts)-1 != last {
			a.set("fixedSegments", nil)
		}
	}
	a.setPath(pts)
	b.placeLabel(a, false)
}

// carried is where a point tied to a shape goes when the shape does.
func (b *board) carried(of element, p point) point {
	if of == nil {
		return p
	}
	was, ok := b.moved[of.str("id")]
	if !ok {
		return p
	}
	now := of.box()
	scale := func(v, from, size, to, sized float64) float64 {
		if size <= 0 {
			return v + to - from
		}
		// Outside the shape the distance to its side stays; inside, the proportion does.
		switch {
		case v < from:
			return to - (from - v)
		case v > from+size:
			return to + sized + (v - from - size)
		}
		return to + (v-from)/size*sized
	}
	return point{scale(p.x, was.x, was.w, now.x, now.w), scale(p.y, was.y, was.h, now.y, now.h)}
}

// bend moves the ends of an elbow arrow and keeps every stretch level or upright.
func bend(pts []point, start, end point) []point {
	level := func(a, c point) bool { return math.Abs(a.y-c.y) <= math.Abs(a.x-c.x) }
	last := len(pts) - 1
	if last == 1 {
		if start.x == end.x || start.y == end.y {
			return []point{start, end}
		}
		if level(pts[0], pts[1]) {
			x := (start.x + end.x) / 2
			return []point{start, {x, start.y}, {x, end.y}, end}
		}
		y := (start.y + end.y) / 2
		return []point{start, {start.x, y}, {end.x, y}, end}
	}
	first, final := level(pts[0], pts[1]), level(pts[last-1], pts[last])
	out := slices.Clone(pts)
	out[0], out[last] = start, end
	if first {
		out[1].y = start.y
	} else {
		out[1].x = start.x
	}
	if final {
		out[last-1].y = end.y
	} else {
		out[last-1].x = end.x
	}
	return out
}
