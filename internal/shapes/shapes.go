// Package shapes is free drawing for an agent (#390): it reads, adds, changes and removes
// single shapes of a drawing, placed where the caller says. It is the counterpart of the
// diagram language (internal/dsl), which places things by itself.
//
// An agent sends a small, closed set of fields (Shape), never an element of the canvas: what
// it sends cannot carry a type, a key or a script the app does not know. A call is all or
// nothing, and touches only what it names, plus what is attached to it: the text inside a
// shape and the arrows bound to it, as moving it in the editor does.
//
// Everything here works on the `.excalidraw` form of the elements and on the raw values, so a
// field nobody changed goes back exactly as it was.
package shapes

import (
	"encoding/json"
	"fmt"
	"math"
	"regexp"
	"slices"
	"strings"

	"github.com/renatobardi/oute-draw/internal/scene"
)

// What one call, and one drawing, may hold.
const (
	MaxPerCall = 200
	// MaxLive is how many elements a drawing may have for a call to add more to it.
	MaxLive     = 5_000
	MaxText     = 5_000
	MaxPoints   = 200
	maxPlace    = 100_000
	maxSize     = 20_000
	maxFont     = 200
	maxID       = 64
	defaultSize = 16
)

// Shape is one shape as an agent writes it. In a change, what is absent stays as it is.
type Shape struct {
	ID          string      `json:"id,omitempty" jsonschema:"id da forma: letras, números, _ e -, até 64. Ao criar é opcional; dê um quando uma seta da mesma chamada precisar dele"`
	Type        string      `json:"type,omitempty" jsonschema:"rectangle, ellipse, diamond, text, arrow ou line. Só ao criar"`
	X           *float64    `json:"x,omitempty" jsonschema:"canto esquerdo, em pixels; cresce para a direita"`
	Y           *float64    `json:"y,omitempty" jsonschema:"topo, em pixels; cresce para baixo"`
	Width       *float64    `json:"width,omitempty" jsonschema:"largura. Num text é opcional: com ela, o texto quebra em linhas"`
	Height      *float64    `json:"height,omitempty" jsonschema:"altura. Num text ela sai do texto"`
	Points      [][]float64 `json:"points,omitempty" jsonschema:"só arrow e line: os pontos [x, y] do caminho, nas mesmas coordenadas do desenho (de 2 a 200)"`
	From        *string     `json:"from,omitempty" jsonschema:"só arrow: id da forma, ou do nó do diagrama, de onde ela sai. Fica presa: acompanha a forma. Vazio solta"`
	To          *string     `json:"to,omitempty" jsonschema:"só arrow: id da forma, ou do nó do diagrama, aonde ela chega. Vazio solta"`
	Text        *string     `json:"text,omitempty" jsonschema:"o texto de um text; ou o rótulo dentro de um rectangle, ellipse ou diamond, ou no meio de uma arrow. Vazio tira o rótulo"`
	FontSize    *float64    `json:"fontSize,omitempty" jsonschema:"tamanho do texto, de 6 a 200; o padrão é 16"`
	Font        *string     `json:"font,omitempty" jsonschema:"inter (o padrão), mono ou handwritten"`
	Align       *string     `json:"align,omitempty" jsonschema:"left, center ou right"`
	VAlign      *string     `json:"valign,omitempty" jsonschema:"do rótulo dentro da forma: top, middle ou bottom"`
	TextColor   *string     `json:"textColor,omitempty" jsonschema:"cor do rótulo dentro da forma ou da seta, #rrggbb. Num text, use stroke"`
	Stroke      *string     `json:"stroke,omitempty" jsonschema:"cor do traço (num text, do texto): #rrggbb ou transparent"`
	Fill        *string     `json:"fill,omitempty" jsonschema:"cor do fundo: #rrggbb ou transparent (o padrão)"`
	StrokeWidth *float64    `json:"strokeWidth,omitempty" jsonschema:"espessura do traço, de 0.5 a 20; o padrão é 1"`
	StrokeStyle *string     `json:"strokeStyle,omitempty" jsonschema:"solid (o padrão), dashed ou dotted"`
	Opacity     *float64    `json:"opacity,omitempty" jsonschema:"de 0 a 100; o padrão é 100"`
	Rounded     *bool       `json:"rounded,omitempty" jsonschema:"cantos arredondados, em rectangle e diamond"`
	Curved      *bool       `json:"curved,omitempty" jsonschema:"arrow e line: curva suave pelos pontos, em vez de trechos retos"`
	Sketch      *bool       `json:"sketch,omitempty" jsonschema:"traço de esboço, como feito à mão"`
	StartHead   *string     `json:"startHead,omitempty" jsonschema:"só arrow, a ponta do começo: none (o padrão), arrow, triangle, circle, bar ou diamond"`
	EndHead     *string     `json:"endHead,omitempty" jsonschema:"só arrow, a ponta do fim: arrow (o padrão), none, triangle, circle, bar ou diamond"`
	Group       *string     `json:"group,omitempty" jsonschema:"nome de um grupo: formas do mesmo grupo são selecionadas juntas no editor. Vazio tira do grupo"`
	Link        *string     `json:"link,omitempty" jsonschema:"endereço http, https ou mailto que a forma abre. Vazio tira"`
	Order       *string     `json:"order,omitempty" jsonschema:"só ao mudar: front põe a forma, com o rótulo, por cima de tudo o que o desenho tem; back, por baixo de tudo. Sem o campo, a ordem fica"`
}

// Listed is a shape of the drawing as an agent reads it.
type Listed struct {
	Shape
	Node   string `json:"node,omitempty" jsonschema:"id do nó no código do diagrama"`
	Code   bool   `json:"code,omitempty" jsonschema:"faz parte do diagrama feito por código: mude pelo código, não por aqui"`
	Locked bool   `json:"locked,omitempty" jsonschema:"travada por uma pessoa no editor: não pode ser mudada"`
}

// Result is what a call changes: the elements to save, the ids it named or made, and what the
// caller may not expect of the picture.
type Result struct {
	Elements []json.RawMessage
	IDs      []string
	Warnings []string
}

// Error is a refusal the caller should read; nothing was changed.
type Error struct{ msg string }

func (e *Error) Error() string { return e.msg }

func bad(format string, a ...any) error { return &Error{fmt.Sprintf(format, a...)} }

var (
	idRe    = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)
	colorRe = regexp.MustCompile(`^#(?:[0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})$`)

	boxes  = map[string]bool{"rectangle": true, "ellipse": true, "diamond": true}
	paths  = map[string]bool{"arrow": true, "line": true}
	fonts  = map[string]float64{"inter": 6, "mono": 3, "handwritten": 5}
	styles = []string{"solid", "dashed", "dotted"}
	heads  = []string{"none", "arrow", "triangle", "circle", "bar", "diamond"}
	aligns = []string{"left", "center", "right"}
	valign = []string{"top", "middle", "bottom"}
)

const (
	// ink is what the app writes and draws with (web/src/dsl/colors.ts).
	ink  = "#1c1917"
	lead = 1.25
	none = "transparent"
)

// Add puts new shapes on top of the drawing, in the order they come.
func Add(elements []json.RawMessage, in []Shape) (Result, error) {
	if err := count(len(in)); err != nil {
		return Result{}, err
	}
	b := newBoard(elements)
	if b.live+len(in) > MaxLive {
		return Result{}, bad("this drawing has %d elements: with %d more it goes over the %d a call may add to", b.live, len(in), MaxLive)
	}
	order := above(elements, 2*len(in))
	ids := make([]string, len(in))
	for i, s := range in {
		if s.ID == "" {
			continue
		}
		if !idRe.MatchString(s.ID) || strings.HasPrefix(s.ID, "dsl-") {
			return Result{}, bad("element %d: an id has letters, digits, _ and -, up to %d, and does not start with dsl-", i+1, maxID)
		}
		if old := b.byID[s.ID]; slices.Contains(ids[:i], s.ID) || b.nodes[s.ID] != "" || old != nil && !old.gone() {
			return Result{}, bad("element %d: the id %q is already in use", i+1, s.ID)
		}
		ids[i] = s.ID
	}
	// The shapes first, so that an arrow may name one that comes after it.
	for _, arrows := range []bool{false, true} {
		for i, s := range in {
			if paths[s.Type] != arrows {
				continue
			}
			if ids[i] == "" {
				ids[i] = b.freeID("s")
			}
			if err := b.add(ids[i], s, order[2*i], order[2*i+1]); err != nil {
				return Result{}, bad("element %d%s: %s", i+1, named(s.ID), err)
			}
		}
	}
	return b.result(ids), nil
}

// Update changes the shapes it names, only in the fields that came.
func Update(elements []json.RawMessage, in []Shape) (Result, error) {
	if err := count(len(in)); err != nil {
		return Result{}, err
	}
	b := newBoard(elements)
	fronts, backs := 0, 0
	for _, s := range in {
		if s.Order != nil {
			fronts += map[bool]int{true: 2}[*s.Order == "front"]
			backs += map[bool]int{true: 2}[*s.Order == "back"]
		}
	}
	order := above(elements, len(in)+fronts)
	var down []*string
	if backs > 0 {
		if down = below(elements, backs); down == nil {
			return Result{}, bad("order: the order of this drawing cannot be read, so nothing can be sent back")
		}
	}
	ids := make([]string, len(in))
	for i, s := range in {
		if slices.Contains(ids[:i], s.ID) {
			return Result{}, bad("element %d (%.64q) comes twice: say everything about it at once", i+1, s.ID)
		}
		ids[i] = s.ID
	}
	for _, arrows := range []bool{false, true} {
		for i, s := range in {
			el, err := b.mine(s.ID)
			if err != nil {
				return Result{}, bad("element %d: %s", i+1, err)
			}
			if paths[el.str("type")] != arrows {
				continue
			}
			if err := b.update(el, s, order[i]); err != nil {
				return Result{}, bad("element %d (%s): %s", i+1, s.ID, err)
			}
		}
	}
	// By the order they came: the last of those sent to the front is the one on top, and the first
	// of those sent to the back is the one at the bottom.
	up, next := order[len(in):], 0
	for i, s := range in {
		if s.Order == nil {
			continue
		}
		var keys []*string
		if *s.Order == "back" {
			keys, down = down[:2], down[2:]
		} else {
			keys, next = up[next:next+2], next+2
		}
		if err := b.reorder(b.byID[s.ID], keys); err != nil {
			return Result{}, bad("element %d (%s): %s", i+1, s.ID, err)
		}
	}
	b.follow()
	return b.result(ids), nil
}

// Remove takes shapes out of the drawing, with their labels. An arrow that was bound to one
// stays where it is, loose, as when a person deletes the shape.
func Remove(elements []json.RawMessage, ids []string) (Result, error) {
	if err := count(len(ids)); err != nil {
		return Result{}, err
	}
	b := newBoard(elements)
	var out []element
	for i, id := range ids {
		if slices.Contains(ids[:i], id) {
			return Result{}, bad("element %d (%.64q) comes twice", i+1, id)
		}
		el, err := b.mine(id)
		if err != nil {
			return Result{}, bad("element %d: %s", i+1, err)
		}
		out = append(out, el)
	}
	for _, el := range out {
		b.remove(el)
	}
	return b.result(ids), nil
}

func count(n int) error {
	if n == 0 || n > MaxPerCall {
		return bad("send from 1 to %d elements", MaxPerCall)
	}
	return nil
}

func named(id string) string {
	if id == "" {
		return ""
	}
	return " (" + id + ")"
}

// List is what the drawing shows, bottom to top: each shape with its label folded into it. Of
// a diagram made by code only the nodes and groups come, which is what one draws around.
func List(elements []json.RawMessage) []Listed {
	b := newBoard(elements)
	out := []Listed{}
	for _, el := range b.all {
		kind := el.str("type")
		if el.gone() || !scene.ElementTypes[kind] {
			continue
		}
		if el.str("containerId") != "" && b.alive(el.str("containerId")) != nil {
			continue
		}
		mark, node := el.code()
		if mark != "" && mark != "node" && mark != "group" {
			continue
		}
		l := Listed{Shape: b.describe(el), Code: mark != "", Node: node, Locked: el.flag("locked")}
		out = append(out, l)
	}
	return out
}

func ptr[T any](v T) *T { return &v }

// short keeps what a drawing says of itself (it may come from any file) to a size.
func short(s string) *string {
	if s == "" {
		return nil
	}
	return ptr(s[:min(len(s), 64)])
}

func (b *board) describe(el element) Shape {
	kind := el.str("type")
	s := Shape{ID: el.str("id"), Type: kind, Stroke: short(el.str("strokeColor")), StrokeWidth: ptr(el.num("strokeWidth"))}
	if fill := el.str("backgroundColor"); fill != none {
		s.Fill = short(fill)
	}
	if v := el.str("strokeStyle"); v != "solid" {
		s.StrokeStyle = short(v)
	}
	if v, ok := el.number("opacity"); ok && v != 100 {
		s.Opacity = &v
	}
	if groups := el.strings("groupIds"); len(groups) > 0 {
		s.Group = short(groups[len(groups)-1])
	}
	if link := el.str("link"); scene.ValidLink(link) {
		s.Link = &link
	}
	if paths[kind] {
		if pts := el.path(); len(pts) <= MaxPoints {
			for _, p := range pts {
				s.Points = append(s.Points, []float64{p.x, p.y})
			}
		}
		s.From, s.To = short(el.bound("startBinding")), short(el.bound("endBinding"))
	} else {
		at := el.box()
		s.X, s.Y, s.Width, s.Height = ptr(round(at.x)), ptr(round(at.y)), ptr(round(at.w)), ptr(round(at.h))
	}
	text := el
	if kind != "text" {
		text = b.label(el)
	}
	if kind == "frame" {
		s.Text = short(el.str("name"))
	}
	if text != nil {
		s.Text, s.FontSize = ptr(text.content()), ptr(text.num("fontSize"))
		if kind != "text" {
			s.TextColor = short(text.str("strokeColor"))
		}
	}
	return s
}

// round is to a hundredth of a pixel, what the editor itself keeps at most.
func round(v float64) float64 { return math.Round(v*100) / 100 }
