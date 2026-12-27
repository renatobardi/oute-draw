package shapes

import (
	"encoding/json"
	"fmt"
	"math"
	"math/rand/v2"
	"slices"
	"strings"
	"time"

	"github.com/renatobardi/oute-draw/internal/render"
	"github.com/renatobardi/oute-draw/internal/scene"
)

// element is one element in the `.excalidraw` form, its values as they came.
type element map[string]json.RawMessage

func (e element) set(key string, v any) {
	raw, err := json.Marshal(v)
	if err != nil { // a number that is not one: nothing here makes it from checked input
		raw = json.RawMessage("null")
	}
	e[key] = raw
}

func (e element) str(key string) string {
	var s string
	_ = json.Unmarshal(e[key], &s)
	return s
}

func (e element) number(key string) (float64, bool) {
	var n *float64
	if json.Unmarshal(e[key], &n) != nil || n == nil {
		return 0, false
	}
	return *n, true
}

func (e element) num(key string) float64 { n, _ := e.number(key); return n }

func (e element) flag(key string) bool { return string(e[key]) == "true" }

func (e element) gone() bool { return e.flag("isDeleted") }

func (e element) strings(key string) []string {
	var s []string
	_ = json.Unmarshal(e[key], &s)
	return s
}

// code says what part of a diagram made by code this is ("" for none), and of which node.
func (e element) code() (part, node string) {
	var custom struct {
		DSL *struct {
			K  any `json:"k"`
			ID any `json:"id"`
		} `json:"dsl"`
	}
	if json.Unmarshal(e["customData"], &custom) != nil || custom.DSL == nil {
		return "", ""
	}
	part, _ = custom.DSL.K.(string)
	if part == "" {
		return "unknown", ""
	}
	if part == "node" {
		node, _ = custom.DSL.ID.(string)
	}
	return part, node
}

// content is the text as it was written, before it was broken into lines.
func (e element) content() string {
	if s := e.str("originalText"); s != "" {
		return s
	}
	return e.str("text")
}

// bound is the id a binding of an arrow points to.
func (e element) bound(key string) string {
	var b struct {
		ElementID string `json:"elementId"`
	}
	_ = json.Unmarshal(e[key], &b)
	return b.ElementID
}

type point struct{ x, y float64 }

type box struct{ x, y, w, h float64 }

func (b box) center() point { return point{b.x + b.w/2, b.y + b.h/2} }

// path is the points of a line, in the coordinates of the drawing.
func (e element) path() []point {
	var local [][]float64
	_ = json.Unmarshal(e["points"], &local)
	x, y := e.num("x"), e.num("y")
	out := make([]point, 0, len(local))
	for _, p := range local {
		if len(p) >= 2 {
			out = append(out, point{x + p[0], y + p[1]})
		}
	}
	return out
}

// setPath stores points the way the canvas does: relative to the first one.
func (e element) setPath(pts []point) {
	local := make([][]float64, len(pts))
	lo, hi := pts[0], pts[0]
	for i, p := range pts {
		local[i] = []float64{round(p.x - pts[0].x), round(p.y - pts[0].y)}
		lo, hi = point{min(lo.x, p.x), min(lo.y, p.y)}, point{max(hi.x, p.x), max(hi.y, p.y)}
	}
	e.set("points", local)
	e.set("x", round(pts[0].x))
	e.set("y", round(pts[0].y))
	e.set("width", round(hi.x-lo.x))
	e.set("height", round(hi.y-lo.y))
	e.set("lastCommittedPoint", nil)
}

// box is where the element is, unturned. A freehand stroke starts at its first point, not at
// its corner.
func (e element) box() box {
	at := box{e.num("x"), e.num("y"), e.num("width"), e.num("height")}
	if pts := e.path(); len(pts) > 0 {
		lo, hi := pts[0], pts[0]
		for _, p := range pts {
			lo, hi = point{min(lo.x, p.x), min(lo.y, p.y)}, point{max(hi.x, p.x), max(hi.y, p.y)}
		}
		at = box{lo.x, lo.y, hi.x - lo.x, hi.y - lo.y}
	}
	return at
}

// board is the drawing during one call.
type board struct {
	all   []element
	byID  map[string]element
	nodes map[string]string // id of a node in the code -> id of its element
	live  int

	labels  map[string]element   // container -> its text
	arrows  map[string][]element // shape -> what is bound to it
	changed []element
	touched map[string]bool
	moved   map[string]box // shape -> where it was
	routed  map[string]bool
	warned  []string
	now     int64
}

func newBoard(elements []json.RawMessage) *board {
	b := &board{
		byID: map[string]element{}, nodes: map[string]string{}, labels: map[string]element{}, arrows: map[string][]element{},
		touched: map[string]bool{}, moved: map[string]box{}, routed: map[string]bool{}, now: time.Now().UnixMilli(),
	}
	for _, raw := range scene.Excalidraw(elements) {
		var el element
		if json.Unmarshal(raw, &el) != nil || el == nil {
			continue
		}
		id := el.str("id")
		if id == "" || b.byID[id] != nil {
			continue
		}
		b.all = append(b.all, el)
		b.byID[id] = el
		if el.gone() {
			continue
		}
		b.live++
		if part, node := el.code(); part == "node" && node != "" && b.nodes[node] == "" {
			b.nodes[node] = id
		}
		if c := el.str("containerId"); c != "" && el.str("type") == "text" && b.labels[c] == nil {
			b.labels[c] = el
		}
		b.index(el)
	}
	return b
}

// index remembers an arrow under the shapes it is bound to.
func (b *board) index(el element) {
	if el.str("type") != "arrow" {
		return
	}
	from, to := el.bound("startBinding"), el.bound("endBinding")
	if from != "" {
		b.arrows[from] = append(b.arrows[from], el)
	}
	if to != "" && to != from {
		b.arrows[to] = append(b.arrows[to], el)
	}
}

func (b *board) alive(id string) element {
	if el := b.byID[id]; el != nil && !el.gone() {
		return el
	}
	return nil
}

func (b *board) label(of element) element { return b.labels[of.str("id")] }

// mine is a shape this call may change: there, drawn by hand or by an agent, and not locked.
func (b *board) mine(id string) (element, error) {
	el := b.alive(id)
	if el == nil {
		if b.nodes[id] != "" {
			return nil, bad("%.64q is a node of the diagram: change it in the code", id)
		}
		return nil, bad("there is no element %.64q in this drawing", id)
	}
	if part, _ := el.code(); part != "" {
		return nil, bad("%.64q is part of the diagram made by code: change it in the code", id)
	}
	if c := el.str("containerId"); c != "" && b.alive(c) != nil {
		return nil, bad("%.64q is the text of %.64q: change that one's text", id, c)
	}
	if el.flag("locked") {
		return nil, bad("%.64q was locked by a person in the editor", id)
	}
	switch kind := el.str("type"); {
	case kind == "frame":
		return nil, bad("%.64q is a slide: slides are changed in the editor", id)
	case !scene.ElementTypes[kind]:
		return nil, bad("%.64q is not a shape", id)
	}
	return el, nil
}

func nonce() int64 { return rand.Int64N(1 << 31) }

func (b *board) freeID(prefix string) string {
	for {
		if id := fmt.Sprintf("%s-%012x", prefix, rand.Uint64()>>16); b.byID[id] == nil {
			return id
		}
	}
}

// touch marks an element as changed by this call: it has to win over the stored copy.
func (b *board) touch(el element) {
	id := el.str("id")
	if b.touched[id] {
		return
	}
	b.touched[id] = true
	b.changed = append(b.changed, el)
	el.set("version", int64(max(0, min(el.num("version"), scene.MaxVersion-1)))+1)
	el.set("versionNonce", nonce())
	el.set("updated", b.now)
}

// put adds a new element. An id used by something deleted is free again.
func (b *board) put(el element, id, kind string, order *string) {
	version := 0.0
	if old := b.byID[id]; old != nil {
		version = old.num("version")
	}
	for k, v := range map[string]any{
		"id": id, "type": kind, "x": 0, "y": 0, "width": 0, "height": 0, "angle": 0, "version": version, "index": order,
		"isDeleted": false, "groupIds": []string{}, "frameId": nil, "boundElements": nil, "link": nil, "locked": false, "seed": nonce(),
		"strokeColor": ink, "backgroundColor": none, "fillStyle": "solid", "strokeWidth": 1, "strokeStyle": "solid",
		"roughness": 0, "opacity": 100, "roundness": nil,
	} {
		el.set(k, v)
	}
	b.all = append(b.all, el)
	b.byID[id] = el
	b.touch(el)
}

func (b *board) result(ids []string) Result {
	out := Result{IDs: ids, Warnings: b.warned}
	for _, el := range b.changed {
		raw, _ := json.Marshal(el)
		out.Elements = append(out.Elements, raw)
	}
	return out
}

// attach and detach keep the list a shape has of what hangs on it.
type attached struct {
	Type string `json:"type"`
	ID   string `json:"id"`
}

func (e element) attachments() []attached {
	var list []attached
	_ = json.Unmarshal(e["boundElements"], &list)
	return list
}

func (b *board) attach(to element, kind, id string) {
	list := to.attachments()
	if slices.ContainsFunc(list, func(a attached) bool { return a.ID == id }) {
		return
	}
	b.touch(to)
	to.set("boundElements", append(list, attached{kind, id}))
}

func (b *board) detach(from element, id string) {
	list := from.attachments()
	kept := slices.DeleteFunc(slices.Clone(list), func(a attached) bool { return a.ID == id })
	if len(kept) == len(list) {
		return
	}
	b.touch(from)
	from.set("boundElements", kept)
}

func (b *board) remove(el element) {
	id := el.str("id")
	b.touch(el)
	el.set("isDeleted", true)
	if t := b.label(el); t != nil {
		b.touch(t)
		t.set("isDeleted", true)
		delete(b.labels, id)
	}
	for _, key := range []string{"startBinding", "endBinding"} {
		if to := b.alive(el.bound(key)); to != nil {
			b.detach(to, id)
		}
	}
	for _, a := range b.arrows[id] {
		if a.gone() {
			continue
		}
		b.touch(a)
		for _, key := range []string{"startBinding", "endBinding"} {
			if a.bound(key) == id {
				a.set(key, nil)
			}
		}
	}
}

// ---------------------------------------------------------------- order

const digits = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"

// above gives n places on top of everything there is, in the keys the canvas orders by. A key
// this does not understand (a file from outside) leaves them without one: they go last.
func above(elements []json.RawMessage, n int) []*string {
	out := make([]*string, n)
	top := ""
	for _, raw := range elements {
		var el struct {
			Order *string `json:"order"`
			Index *string `json:"index"`
		}
		if json.Unmarshal(raw, &el) != nil {
			continue
		}
		for _, k := range []*string{el.Order, el.Index} {
			if k != nil && *k > top {
				top = *k
			}
		}
	}
	for i := range out {
		if top = nextKey(top); top == "" {
			return make([]*string, n)
		}
		k := top
		out[i] = &k
	}
	return out
}

// below gives n places under everything there is, lowest first. It gives none when a drawing has
// no key, or its lowest one has no key under it: the shapes then cannot be sent to the back.
func below(elements []json.RawMessage, n int) []*string {
	low := ""
	for _, raw := range elements {
		var el struct {
			Order *string `json:"order"`
			Index *string `json:"index"`
		}
		if json.Unmarshal(raw, &el) != nil {
			continue
		}
		for _, k := range []*string{el.Order, el.Index} {
			if k != nil && *k != "" && (low == "" || *k < low) {
				low = *k
			}
		}
	}
	out := make([]*string, n)
	for i := n - 1; i >= 0; i-- {
		if low = prevKey(low); low == "" {
			return nil
		}
		k := low
		out[i] = &k
	}
	return out
}

// prevKey is a whole key before k, the way nextKey is the one after: the digits counted down in
// base 62, and when they run out, the group below it. It is "" when there is none, or when k is
// not a key.
func prevKey(k string) string {
	size := 0
	switch head := k; {
	case k == "":
	case head[0] >= 'a' && head[0] <= 'z':
		size = int(head[0]-'a') + 2
	case head[0] >= 'A' && head[0] <= 'Z':
		size = int('Z'-head[0]) + 2
	}
	if size == 0 || len(k) < size {
		return ""
	}
	if len(k) > size { // the part after the whole key only adds to it
		return k[:size]
	}
	digs := []byte(k[1:size])
	for i := len(digs) - 1; i >= 0; i-- {
		d := strings.IndexByte(digits, digs[i])
		if d < 0 {
			return ""
		}
		if d > 0 {
			digs[i] = digits[d-1]
			return k[:1] + string(digs)
		}
		digs[i] = digits[len(digits)-1]
	}
	// Underflow: every digit was a zero.
	last := string(digits[len(digits)-1])
	switch head := k[0]; {
	case head == 'a':
		return "Zz"
	case head > 'a':
		return string(head-1) + strings.Repeat(last, len(digs)-1)
	case head > 'A':
		return string(head-1) + strings.Repeat(last, len(digs)+1)
	}
	return ""
}

// reorder gives a shape and its label two keys, the shape's below the label's: the text has to
// paint over what it is the text of.
func (b *board) reorder(el element, keys []*string) error {
	if len(keys) != 2 || keys[0] == nil || keys[1] == nil {
		return bad("the order of this drawing cannot be read")
	}
	b.touch(el)
	el.set("index", *keys[0])
	if t := b.label(el); t != nil {
		b.touch(t)
		t.set("index", *keys[1])
	}
	return nil
}

// nextKey is the next whole key after k: a letter that says how many digits follow, and the
// digits, counted in base 62.
func nextKey(k string) string {
	if k == "" {
		return "a0"
	}
	size := 0
	switch head := k[0]; {
	case head >= 'a' && head <= 'z':
		size = int(head-'a') + 2
	case head >= 'A' && head <= 'Z':
		size = int('Z'-head) + 2
	}
	if size == 0 || len(k) < size {
		return ""
	}
	digs := []byte(k[1:size])
	for i := len(digs) - 1; i >= 0; i-- {
		d := strings.IndexByte(digits, digs[i])
		if d < 0 {
			return ""
		}
		if d+1 < len(digits) {
			digs[i] = digits[d+1]
			return k[:1] + string(digs)
		}
		digs[i] = digits[0]
	}
	switch head := k[0]; {
	case head == 'Z':
		return "a0"
	case head == 'z':
		return ""
	case head > 'Z':
		return string(head+1) + string(digs) + digits[:1]
	default:
		return string(head+1) + string(digs[1:])
	}
}

// ---------------------------------------------------------------- text

// wrap breaks a text into lines no wider than width; a word wider than that is cut.
func wrap(text string, width, size, font float64) string {
	var out []string
	space := render.TextWidth(" ", size, font)
	for _, line := range strings.Split(text, "\n") {
		cur, used := "", 0.0
		for _, word := range strings.Split(line, " ") {
			w := render.TextWidth(word, size, font)
			if cur != "" && used+space+w <= width {
				cur, used = cur+" "+word, used+space+w
				continue
			}
			if cur != "" {
				out = append(out, cur)
			}
			if w <= width {
				cur, used = word, w
				continue
			}
			var part strings.Builder
			used = 0
			for _, r := range word {
				g := render.TextWidth(string(r), size, font)
				if part.Len() > 0 && used+g > width {
					out = append(out, part.String())
					part.Reset()
					used = 0
				}
				part.WriteRune(r)
				used += g
			}
			cur = part.String()
		}
		out = append(out, cur)
	}
	return strings.Join(out, "\n")
}

// fit gives a text element the size its lines take. width 0 leaves each line whole.
func fit(t element, width float64) {
	size, font, l := t.num("fontSize"), t.num("fontFamily"), t.num("lineHeight")
	if size <= 0 {
		size = defaultSize
	}
	if l <= 0 {
		l = lead
	}
	text := t.content()
	if width > 0 {
		text = wrap(text, width, size, font)
	}
	widest, lines := 0.0, strings.Split(text, "\n")
	for _, line := range lines {
		widest = max(widest, render.TextWidth(line, size, font))
	}
	t.set("text", text)
	t.set("width", math.Ceil(widest))
	t.set("height", round(float64(len(lines))*size*l))
}

// pad is what the canvas keeps free between a shape and the text in it.
const pad = 5

// inside is the part of a shape its label may take.
func inside(kind string, at box) box {
	w, h := at.w, at.h
	switch kind {
	case "ellipse":
		w, h = w*math.Sqrt2/2, h*math.Sqrt2/2
	case "diamond":
		w, h = w/2, h/2
	}
	w, h = max(w-2*pad, 1), max(h-2*pad, 1)
	c := at.center()
	return box{c.x - w/2, c.y - h/2, w, h}
}

// middle is the point half way along a path.
func middle(pts []point) point {
	total := 0.0
	for i := 1; i < len(pts); i++ {
		total += math.Hypot(pts[i].x-pts[i-1].x, pts[i].y-pts[i-1].y)
	}
	left := total / 2
	for i := 1; i < len(pts); i++ {
		a, c := pts[i-1], pts[i]
		d := math.Hypot(c.x-a.x, c.y-a.y)
		if d > 0 && left <= d {
			return point{a.x + (c.x-a.x)*left/d, a.y + (c.y-a.y)*left/d}
		}
		left -= d
	}
	return pts[0]
}

// placeLabel puts the text of a shape, or of an arrow, where it belongs now. refit breaks the
// text into lines again; without it a label only goes along, as somebody left it.
func (b *board) placeLabel(of element, refit bool) {
	t := b.label(of)
	if t == nil {
		return
	}
	b.touch(t)
	kind := of.str("type")
	if kind == "arrow" {
		pts := of.path()
		if len(pts) == 0 {
			return
		}
		if refit {
			fit(t, 0)
		}
		c := middle(pts)
		t.set("x", round(c.x-t.num("width")/2))
		t.set("y", round(c.y-t.num("height")/2))
		return
	}
	if was, ok := b.moved[of.str("id")]; ok && !refit {
		now := of.box()
		if now.w == was.w && now.h == was.h {
			t.set("x", round(t.num("x")+now.x-was.x))
			t.set("y", round(t.num("y")+now.y-was.y))
			return
		}
	}
	in := inside(kind, of.box())
	fit(t, in.w)
	w, h := t.num("width"), t.num("height")
	x, y := in.x+(in.w-w)/2, in.y+(in.h-h)/2
	switch t.str("textAlign") {
	case "left":
		x = in.x
	case "right":
		x = in.x + in.w - w
	}
	switch t.str("verticalAlign") {
	case "top":
		y = in.y
	case "bottom":
		y = in.y + in.h - h
	}
	t.set("x", round(x))
	t.set("y", round(y))
	t.set("angle", of.num("angle"))
	if h > in.h+1 {
		b.warned = append(b.warned, fmt.Sprintf("%s: the text takes %.0f px of height and the shape has room for %.0f: make it larger, or the text smaller", of.str("id"), h, in.h))
	}
}
