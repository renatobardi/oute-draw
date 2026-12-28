package render

// The moving picture (#385): dots that run along the arrows, in the order of the graph. It
// is worked out from the arrows each time and added after the still picture, so the drawing
// holds nothing of it. The movement is declared (SMIL), with no script: an <img> plays it.
//
// The order is the one the editor plays (web/src/motion/order.ts); both read the cases in
// testdata/ordem-do-fluxo.json.

import (
	"encoding/json"
	"fmt"
	"math"
	"slices"
	"strconv"
	"strings"

	"github.com/renatobardi/oute-draw/internal/scene"
)

const (
	// A drawing with more than this is served still: the reader's browser moves every dot.
	maxMotionArrows = 1000
	maxMotionPoints = 10_000

	// maxMotionWeight is how long, in milliseconds, one frame of the picture may take (weight).
	maxMotionWeight = 60

	// How long a dot takes on its arrow, and the pause before it all starts again. A long
	// path runs faster, so that a round stays near motionRound.
	motionStep  = 0.7
	motionQuick = 0.04
	motionRound = 30.0
	motionPause = 0.6

	// The dot, in the highlight colour of the app (web/src/dsl/colors.ts) over a light ring.
	motionInk  = "#b76c84"
	motionRing = "#fbfaf8"
)

// leg is an arrow of the graph: where it is in the list, when it runs, and whether it runs
// from its last point to its first.
type leg struct {
	at, step int
	back     bool
	from, to string
	message  bool
	turn     float64
}

// dslMeta is what a drawing made from code writes on its elements.
type dslMeta struct {
	Kind string  `json:"k"`
	ID   string  `json:"id"`
	Turn float64 `json:"i"`
	From string  `json:"from"`
	To   string  `json:"to"`
}

func metaOf(el scene.Element) (m dslMeta) {
	if len(el.Custom) == 0 {
		return m
	}
	var c struct {
		DSL *dslMeta `json:"dsl"`
	}
	if json.Unmarshal(el.Custom, &c) != nil || c.DSL == nil {
		return dslMeta{}
	}
	return *c.DSL
}

func boundTo(raw json.RawMessage) string {
	var b struct {
		ID string `json:"elementId"`
	}
	if len(raw) == 0 || json.Unmarshal(raw, &b) != nil {
		return ""
	}
	return b.ID
}

func headed(kind *string) bool { return kind != nil && *kind != "" }

// runs tells whether a dot can go along the element: an arrow with a length, in range.
func runs(el scene.Element) bool {
	if el.Kind != "arrow" {
		return false
	}
	pts := points(el)
	long := false
	for _, p := range pts {
		// Written so that NaN, which compares false with everything, does not pass.
		if !(math.Abs(p[0]) <= maxCoordinate && math.Abs(p[1]) <= maxCoordinate) {
			return false
		}
		long = long || p != pts[0]
	}
	return long
}

// legs reads the arrows as a graph and says when each runs. An arrow starts when every way to
// where it leaves from has arrived; the arrow that closes a cycle runs once and starts nothing
// again. The messages of a sequence run one at a time, in the order of the code.
func legs(els []scene.Element) (out []leg, steps int) {
	byID, tiles := make(map[string]int, len(els)), map[string]string{}
	for i, el := range els {
		byID[el.ID] = i
		if m := metaOf(el); m.Kind == "node" && m.ID != "" {
			if _, taken := tiles[m.ID]; !taken {
				tiles[m.ID] = el.ID
			}
		}
	}
	tile := func(id string) string {
		if t, ok := tiles[id]; ok {
			return "e:" + t
		}
		return "d:" + id
	}
	// The node an end is on: a text inside a shape, or the name and the icon of a node made from
	// code, stand for that shape. A loose end is a node of its own.
	node := func(id, loose string) string {
		if id == "" {
			return loose
		}
		if i, ok := byID[id]; ok {
			if t := els[i].Text; t != nil && t.Container != nil && *t.Container != "" {
				return "e:" + *t.Container
			}
			switch m := metaOf(els[i]); m.Kind {
			case "nlabel", "ncaption", "icon", "nside", "nfield", "nkey", "cell":
				if m.ID != "" {
					return tile(m.ID)
				}
			}
		}
		return "e:" + id
	}
	for i, el := range els {
		if !runs(el) {
			continue
		}
		if m := metaOf(el); m.Kind == "msg" && m.From != "" && m.To != "" {
			out = append(out, leg{at: i, from: tile(m.From), to: tile(m.To), message: true, turn: m.Turn})
			continue
		}
		l := leg{at: i, from: fmt.Sprintf("a:%d", i), to: fmt.Sprintf("b:%d", i)}
		if c := el.Connection; c != nil {
			l.from, l.to = node(boundTo(c.From), l.from), node(boundTo(c.To), l.to)
			if l.back = headed(c.StartHead) && !headed(c.EndHead); l.back {
				l.from, l.to = l.to, l.from
			}
		}
		out = append(out, l)
	}
	inTurn(out)
	byLevel(out)
	for _, l := range out {
		steps = max(steps, l.step+1)
	}
	return out, steps
}

// inTurn numbers the messages of a sequence.
func inTurn(all []leg) {
	var turns []float64
	for _, l := range all {
		if l.message {
			turns = append(turns, l.turn)
		}
	}
	slices.Sort(turns)
	turns = slices.Compact(turns)
	for i := range all {
		if all[i].message {
			all[i].step, _ = slices.BinarySearch(turns, all[i].turn)
		}
	}
}

// byLevel puts each arrow at the level of where it leaves from: the longest way there from a
// source. The arrow back to a node still open in the search closes a cycle, and counts for no level.
// The search goes as deep as there are arrows, which maxMotionArrows bounds.
func byLevel(all []leg) {
	index := map[string]int{}
	var leaving [][]int
	var arriving []int
	add := func(key string) int {
		i, ok := index[key]
		if !ok {
			i = len(leaving)
			index[key] = i
			leaving, arriving = append(leaving, nil), append(arriving, 0)
		}
		return i
	}
	to := make([]int, len(all))
	from := make([]int, len(all))
	for i, l := range all {
		if l.message {
			continue
		}
		from[i], to[i] = add(l.from), add(l.to)
		leaving[from[i]] = append(leaving[from[i]], i)
		if from[i] != to[i] {
			arriving[to[i]]++
		}
	}
	state := make([]int, len(leaving)) // 0 not seen, 1 open, 2 closed
	closes := make([]bool, len(all))
	var closed []int
	var visit func(int)
	visit = func(v int) {
		state[v] = 1
		for _, e := range leaving[v] {
			switch state[to[e]] {
			case 0:
				visit(to[e])
			case 1:
				closes[e] = true
			}
		}
		state[v] = 2
		closed = append(closed, v)
	}
	for _, sources := range []bool{true, false} {
		for v := range leaving {
			if state[v] == 0 && (!sources || arriving[v] == 0) {
				visit(v)
			}
		}
	}
	level := make([]int, len(leaving))
	for _, v := range slices.Backward(closed) {
		for _, e := range leaving[v] {
			all[e].step = level[v]
			if !closes[e] {
				level[to[e]] = max(level[to[e]], level[v]+1)
			}
		}
	}
}

// tooHeavy tells whether the still picture costs too much to be painted over and over: a browser that
// animates anything in an <img> paints all of it again at every frame, so what a reader pays once in the
// still picture is paid many times a second in the moving one. The weights are milliseconds measured with
// scripts/browser-check/fluxo-animado-pesado.mjs, without a graphics card, and most of them rounded up; web/src/motion/weight.ts has
// the same ones, and both are held to testdata/peso-do-fluxo.json.
func tooHeavy(shown []Shown) bool {
	els := make([]scene.Element, len(shown))
	for i, el := range shown {
		els[i] = el.Element
		if el.clip != nil {
			els[i] = *el.clip // what a slide cuts does not size the picture
		}
	}
	v := View(els)
	w, h := v.MaxX-v.MinX, v.MaxY-v.MinY
	if !(w <= maxCoordinate && h <= maxCoordinate) {
		return true
	}
	// The part a reader has on the screen at once. A picture fits the page by its width, or keeps its
	// own size, so one far taller or wider than a screen shows a piece of it, and not a small one.
	wide := min(w, maxShown)
	tall := min(h, wide)
	c := canvas{area: wide * tall, across: math.Hypot(wide, tall), glyphs: map[letterform]bool{}}
	total := 0.0
	for _, el := range shown {
		total += c.weight(el)
	}
	// Written so that what is not a number is too heavy.
	return !(total <= maxMotionWeight)
}

// maxShown is the widest part of a picture taken to be on the screen at once.
const maxShown = 1600

// The weights, in milliseconds.
const (
	weighOne    = 0.006  // any element
	weighPoint  = 0.0045 // each point of a line, a stroke or an arrow
	weighLength = 0.1    // a line as long as the screen is across
	weighHatch  = 0.02   // the same, of a hatched fill
	weighPaint  = 2.0    // a fill as large as the screen
	weighLayer  = 2.0    // one that is see-through, or cut by its slide
	weighDash   = 0.0025 // each dash
	weighDot    = 0.01   // each dot
	weighLetter = 0.0005 // each letter
	weighGlyph  = 0.025  // each different letter, at 16 px: browsers keep only so many drawn
	weighFigure = 30.0   // a large emoji as large as the screen, scaled again at every frame

	keptGlyph = 256 // past this size a letter is an outline
)

type letterform struct {
	letter     rune
	size, font float64
	angle      float64 // turned, a letter is drawn apart
}

type canvas struct {
	area, across float64
	glyphs       map[letterform]bool
}

// part is how much of the screen an area takes.
func (c canvas) part(area float64) float64 { return min(area/c.area, 1) }

func (c canvas) weight(el Shown) float64 {
	see := el.Style != nil && el.Style.Opacity < 100
	if el.Kind == "text" {
		return c.text(el.Element, see)
	}
	width, height, long, corners := math.Abs(el.Width), math.Abs(el.Height), 0.0, 4.0
	if pts := points(el.Element); el.Path != nil {
		b, _ := Bounds([]scene.Element{el.Element})
		width, height = b.MaxX-b.MinX, b.MaxY-b.MinY
		for i := 1; i < len(pts); i++ {
			long += math.Hypot(pts[i][0]-pts[i-1][0], pts[i][1]-pts[i-1][1])
		}
		if len(pts) == 0 {
			width, height = 0, 0
		}
		corners += float64(len(pts))
	} else {
		long = 2 * (width + height)
	}
	thick := strokeWidth(el.Element)
	area := c.part(width * height)
	total := weighOne + weighPoint*(corners-4) + weighLength*long/c.across + weighPaint*(long+thick*corners)*thick/c.area
	if el.Style != nil {
		switch el.Style.StrokeStyle {
		case "dashed":
			total += weighDash * long / (11 + 2*thick)
		case "dotted":
			total += weighDot * long / (4 + thick)
		}
		if visible(el.Style.Fill) || el.Kind == "image" {
			total += weighPaint * area
		}
		if ways := directions(el.Element); ways > 0 {
			gap := max(4*thick, 4, max(width, height)/maxHatchLines)
			total += weighHatch * float64(ways) * min(width*height, c.area) / gap / c.across
		}
	}
	layer := c.part((width + thick) * (height + thick))
	if see {
		total += weighLayer * layer
	}
	if el.clip != nil {
		total += weighLayer * layer
	}
	return total
}

func (c canvas) text(el scene.Element, see bool) float64 {
	t := el.Text
	if t == nil {
		return weighOne
	}
	size, lead := t.Size, t.LineHeight
	if size <= 0 {
		size = 16
	}
	if lead <= 0 {
		lead = 1.25
	}
	total, figure := weighOne, false
	letters, line, longest, lines := 0, 0, 0, 1
	for _, r := range t.Value {
		letters++
		if r == '\n' {
			line, lines = 0, lines+1
			continue
		}
		line++
		longest = max(longest, line)
		figure = figure || r >= 0x2000
		if g := (letterform{r, size, t.Font, el.Angle}); !c.glyphs[g] {
			c.glyphs[g] = true
			kept := min(size, keptGlyph) / 16
			total += weighGlyph * max(1, kept*kept/2)
		}
	}
	area := c.part(float64(lines) * size * lead * float64(longest) * size)
	total += weighLetter*float64(letters) + weighPaint*area
	if see {
		total += weighLayer * area
	}
	if figure && size > 200 {
		total += weighFigure * area
	}
	return total
}

// motion is what goes after the still picture for its arrows to run; "" when there is none, or
// more than a reader's browser should move.
func motion(shown []Shown) string {
	if tooHeavy(shown) {
		return ""
	}
	arrows, pts := 0, 0
	for _, el := range shown {
		if el.Kind == "arrow" && el.Path != nil {
			arrows, pts = arrows+1, pts+len(el.Path.Points)
		}
	}
	if arrows == 0 || arrows > maxMotionArrows || pts > maxMotionPoints {
		return ""
	}
	els := make([]scene.Element, len(shown))
	for i := range shown {
		els[i] = shown[i].Element
	}
	all, steps := legs(els)
	if len(all) == 0 {
		return ""
	}
	step := min(motionStep, max(motionQuick, motionRound/float64(steps)))
	round := float64(steps)*step + motionPause
	at := func(t float64) string { return strconv.FormatFloat(math.Round(t/round*1e5)/1e5, 'f', -1, 64) }
	loop := fmt.Sprintf(` dur="%ss" repeatCount="indefinite"`, strconv.FormatFloat(round, 'f', 3, 64))
	var s strings.Builder
	// Whoever asks the system for less motion sees the still picture.
	fmt.Fprintf(&s, `<style>@media (prefers-reduced-motion:reduce){.fluxo{display:none}}</style><g class="fluxo" fill="%s" stroke="%s" stroke-width="1.5">`, motionInk, motionRing)
	for _, l := range all {
		d, turn := trail(shown[l.at])
		if d == "" {
			continue
		}
		start, end := at(float64(l.step)*step), at(float64(l.step+1)*step)
		seen, seenAt := "0;1;0", "0;"+start+";"+end
		run, runAt := "0;0;1;1", "0;"+start+";"+end+";1"
		if l.back {
			run = "1;1;0;0"
		}
		if l.step == 0 {
			seen, seenAt = "1;0", "0;"+end
		}
		fmt.Fprintf(&s, `<g%s><circle r="6" opacity="0"><animateMotion%s calcMode="linear" keyPoints="%s" keyTimes="%s" path="%s"/><animate attributeName="opacity"%s calcMode="discrete" values="%s" keyTimes="%s"/></circle></g>`,
			turn, loop, run, runAt, d, loop, seen, seenAt)
	}
	s.WriteString(`</g>`)
	return s.String()
}

// trail is the path a dot takes along an arrow, and the turn of the arrow as an attribute. Of one
// its slide cuts, it is what the picture shows of it, already turned.
func trail(el Shown) (d, turn string) {
	pts := points(el.Element)
	smooth := curved(el.Element, pts)
	if el.clip != nil {
		return within(turnedInto(el.Element, pts, smooth, *el.clip)), ""
	}
	if el.Angle != 0 {
		turn = turnAttr(el.Element)
	}
	// In straight stretches: some browsers measure every curve again at every frame.
	if smooth {
		pts = sample(pts)
	}
	return outline(pts, false, nil), turn
}
