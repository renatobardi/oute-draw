package shapes

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strings"
	"testing"
	"time"

	"github.com/renatobardi/oute-draw/internal/scene"
)

func raws(t *testing.T, list ...string) []json.RawMessage {
	t.Helper()
	out := make([]json.RawMessage, len(list))
	for i, s := range list {
		if !json.Valid([]byte(s)) {
			t.Fatalf("not JSON: %s", s)
		}
		out[i] = json.RawMessage(s)
	}
	return out
}

func in(t *testing.T, s string) []Shape {
	t.Helper()
	var out []Shape
	if err := json.Unmarshal([]byte(s), &out); err != nil {
		t.Fatal(err)
	}
	return out
}

// save merges what a call made into the drawing the way the store does.
func save(t *testing.T, stored []json.RawMessage, r Result) []json.RawMessage {
	t.Helper()
	kept, dropped, _ := scene.Safe(r.Elements)
	if dropped > 0 {
		t.Fatalf("%d elements are of a type a drawing may not hold", dropped)
	}
	out, _, rejected := scene.MergeChecked(stored, scene.Canonical(kept))
	if rejected > 0 {
		t.Fatalf("%d elements were rejected", rejected)
	}
	return out
}

func find(t *testing.T, elements []json.RawMessage, id string) element {
	t.Helper()
	for _, raw := range scene.Excalidraw(elements) {
		var el element
		if json.Unmarshal(raw, &el) == nil && el.str("id") == id {
			return el
		}
	}
	t.Fatalf("no element %s", id)
	return nil
}

func labelOf(t *testing.T, elements []json.RawMessage, id string) element {
	t.Helper()
	for _, raw := range scene.Excalidraw(elements) {
		var el element
		if json.Unmarshal(raw, &el) == nil && el.str("containerId") == id && !el.gone() {
			return el
		}
	}
	return nil
}

func must(t *testing.T) func(Result, error) Result {
	return func(r Result, err error) Result {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
		return r
	}
}

const login = `[
	{"id":"tela","type":"rectangle","x":0,"y":0,"width":360,"height":640,"rounded":true,"fill":"#ffffff"},
	{"id":"titulo","type":"text","x":130,"y":60,"text":"Entrar","fontSize":28},
	{"id":"entrar","type":"rectangle","x":40,"y":300,"width":280,"height":48,"text":"Entrar","fill":"#1f6cb0","textColor":"#ffffff","group":"acao"},
	{"id":"nota","type":"ellipse","x":500,"y":290,"width":160,"height":80,"text":"vai para a home","sketch":true},
	{"id":"seta","type":"arrow","from":"entrar","to":"nota","text":"clique"}
]`

func TestAWireframe(t *testing.T) {
	r := must(t)(Add(nil, in(t, login)))
	if len(r.IDs) != 5 || r.IDs[4] != "seta" || len(r.Warnings) != 0 {
		t.Fatalf("%v %v", r.IDs, r.Warnings)
	}
	d := save(t, nil, r)
	got := List(d)
	if len(got) != 5 {
		t.Fatalf("%d shapes: %+v", len(got), got)
	}
	// Bottom to top in the order given.
	for i, id := range []string{"tela", "titulo", "entrar", "nota", "seta"} {
		if got[i].ID != id {
			t.Errorf("place %d is of %s, want %s", i, got[i].ID, id)
		}
	}
	if *got[2].Text != "Entrar" || *got[2].TextColor != "#ffffff" || *got[2].Group != "acao" || *got[4].From != "entrar" || *got[4].To != "nota" || *got[4].Text != "clique" {
		t.Errorf("read back: %+v %+v", got[2], got[4])
	}
	// The arrow touches neither shape and is level between them.
	p := got[4].Points
	if p[0][0] != 324 || p[0][1] < 300 || p[0][1] > 348 || p[1][0] > 500 || p[1][0] < 490 {
		t.Errorf("the arrow goes %v", p)
	}
	// The label is in the middle of its shape, and both know of each other.
	b, l := find(t, d, "entrar"), labelOf(t, d, "entrar")
	if c, m := b.box().center(), l.box().center(); math.Abs(c.x-m.x) > 1 || math.Abs(c.y-m.y) > 1 {
		t.Errorf("label at %v in a shape at %v", m, c)
	}
	if a := b.attachments(); len(a) != 2 || a[0].ID != l.str("id") || a[1].ID != "seta" {
		t.Errorf("attached to the button: %+v", a)
	}
}

// The three cases of AGENTS.md: a tied arrow, a text inside, a group.
func TestMovingAndResizing(t *testing.T) {
	d := save(t, nil, must(t)(Add(nil, in(t, login))))
	before := labelOf(t, d, "entrar").box()
	r := must(t)(Update(d, in(t, `[{"id":"entrar","x":60,"y":400}]`)))
	d2 := save(t, d, r)
	if after := labelOf(t, d2, "entrar").box(); after.x != before.x+20 || after.y != before.y+100 {
		t.Errorf("the label went from %v to %v", before, after)
	}
	arrow := find(t, d2, "seta")
	pts, button := arrow.path(), find(t, d2, "entrar").box()
	if pts[0].x < button.x || pts[0].x > button.x+button.w+5 || pts[0].y < button.y-5 || pts[0].y > button.y+button.h+5 {
		t.Errorf("the arrow starts at %v, the button is at %v", pts[0], button)
	}
	if c, m := middle(pts), labelOf(t, d2, "seta").box().center(); math.Abs(c.x-m.x) > 1 || math.Abs(c.y-m.y) > 1 {
		t.Errorf("the label of the arrow is at %v, its middle at %v", m, c)
	}
	// What the call does not name, and is not attached, is the same to the byte.
	for _, id := range []string{"tela", "titulo", "nota"} {
		a, _ := json.Marshal(find(t, d, id))
		b, _ := json.Marshal(find(t, d2, id))
		if string(a) != string(b) {
			t.Errorf("%s changed", id)
		}
	}
	// Narrower: the text breaks into lines and stays inside.
	r = must(t)(Update(d2, in(t, `[{"id":"nota","width":110,"height":120}]`)))
	d3 := save(t, d2, r)
	l, room := labelOf(t, d3, "nota"), inside("ellipse", find(t, d3, "nota").box())
	if !strings.Contains(l.str("text"), "\n") || l.box().w > room.w+1 || l.str("originalText") != "vai para a home" {
		t.Errorf("the label is %q, %v wide in %v", l.str("text"), l.box().w, room.w)
	}
	// Too small for its text: it says so.
	r = must(t)(Update(d3, in(t, `[{"id":"nota","width":60,"height":20}]`)))
	if len(r.Warnings) != 1 || !strings.Contains(r.Warnings[0], "nota") {
		t.Errorf("warnings: %v", r.Warnings)
	}
	// One of a group moves alone; the group stays.
	if g := find(t, d2, "entrar").strings("groupIds"); len(g) != 1 || g[0] != "acao" {
		t.Errorf("groups: %v", g)
	}
}

// What a person drew: an arrow tied off the middle, one with elbows, a text broken by hand.
func TestWhatAPersonDrewGoesAlong(t *testing.T) {
	d := raws(t,
		`{"id":"a","type":"rectangle","x":0,"y":0,"width":100,"height":100,"version":3,"index":"a0","ext1":"kept","boundElements":[{"type":"arrow","id":"torta"},{"type":"arrow","id":"cotovelo"},{"type":"text","id":"t"}]}`,
		`{"id":"t","type":"text","x":10,"y":40,"width":80,"height":40,"text":"duas\nlinhas","originalText":"duas linhas","fontSize":16,"fontFamily":5,"containerId":"a","version":2,"index":"a1"}`,
		`{"id":"torta","type":"arrow","x":104,"y":20,"width":96,"height":0,"points":[[0,0],[50,30],[96,0]],"startBinding":{"elementId":"a","focus":-0.6,"gap":4},"endBinding":null,"version":5,"index":"a2"}`,
		`{"id":"cotovelo","type":"arrow","elbowed":true,"x":104,"y":50,"width":96,"height":100,"points":[[0,0],[48,0],[48,100],[96,100]],"startBinding":{"elementId":"a","focus":0,"gap":4,"fixedPoint":[1.04,0.5]},"endBinding":null,"version":5,"index":"a3"}`,
	)
	r := must(t)(Update(d, in(t, `[{"id":"a","x":10,"y":200}]`)))
	d2 := save(t, d, r)
	if got := find(t, d2, "torta").path(); got[0] != (point{114, 220}) || got[1] != (point{154, 50}) || got[2] != (point{200, 20}) {
		t.Errorf("the arrow tied off the middle: %v", got)
	}
	got := find(t, d2, "cotovelo").path()
	for i := 1; i < len(got); i++ {
		if got[i].x != got[i-1].x && got[i].y != got[i-1].y {
			t.Errorf("a stretch of the elbow arrow is slanted: %v", got)
		}
	}
	if got[0] != (point{114, 250}) || got[len(got)-1] != (point{200, 150}) {
		t.Errorf("the elbow arrow: %v", got)
	}
	if l := find(t, d2, "t"); l.str("text") != "duas\nlinhas" || l.num("x") != 20 || l.num("y") != 240 {
		t.Errorf("the text broken by hand: %q at %v,%v", l.str("text"), l.num("x"), l.num("y"))
	}
	if string(find(t, d2, "a")["ext1"]) != `"kept"` {
		t.Error("a field nobody named was lost")
	}
	// A color is a color: the label and the arrows stay out of it.
	if r = must(t)(Update(d, in(t, `[{"id":"a","fill":"#ff0000"}]`))); len(r.Elements) != 1 {
		t.Errorf("%d elements changed for one color", len(r.Elements))
	}
}

func TestRemoving(t *testing.T) {
	d := save(t, nil, must(t)(Add(nil, in(t, login))))
	d2 := save(t, d, must(t)(Remove(d, []string{"entrar"})))
	if labelOf(t, d2, "entrar") != nil || !find(t, d2, "entrar").gone() {
		t.Error("the button or its label is still there")
	}
	if a := find(t, d2, "seta"); a.gone() || a.bound("startBinding") != "" || a.bound("endBinding") != "nota" {
		t.Error("the arrow has to stay, loose at one end")
	}
	d3 := save(t, d2, must(t)(Remove(d2, []string{"seta"})))
	if n := find(t, d3, "nota"); len(n.attachments()) != 1 {
		t.Errorf("the note still holds the arrow: %+v", n.attachments())
	}
	// The id is free again, and the new shape wins over the deleted one.
	d4 := save(t, d3, must(t)(Add(d3, in(t, `[{"id":"entrar","type":"text","x":1,"y":2,"text":"de novo"}]`))))
	if el := find(t, d4, "entrar"); el.gone() || el.str("type") != "text" {
		t.Error("the id of a removed shape did not come back")
	}
	// An empty text takes the label out and leaves the shape.
	d5 := save(t, d, must(t)(Update(d, in(t, `[{"id":"entrar","text":""}]`))))
	if labelOf(t, d5, "entrar") != nil || find(t, d5, "entrar").gone() {
		t.Error("the label did not go alone")
	}
}

func hand() []string {
	return []string{
		`{"id":"dsl-n-api","type":"rectangle","x":0,"y":0,"width":60,"height":60,"version":1,"index":"a0","customData":{"dsl":{"k":"node","id":"api"}}}`,
		`{"id":"dsl-n-db","type":"rectangle","x":300,"y":0,"width":60,"height":60,"version":1,"index":"a1","customData":{"dsl":{"k":"node","id":"db"}}}`,
		`{"id":"dsl-n-api-label","type":"text","x":0,"y":62,"width":60,"height":16,"text":"API","version":1,"index":"a2","customData":{"dsl":{"k":"nlabel","id":"api"}}}`,
		`{"id":"mao","type":"rectangle","x":0,"y":300,"width":60,"height":60,"version":1,"index":"a3"}`,
		`{"id":"presa","type":"rectangle","x":0,"y":400,"width":60,"height":60,"version":1,"index":"a4","locked":true}`,
		`{"id":"slide","type":"frame","x":0,"y":0,"width":600,"height":600,"name":"Capa","version":1,"index":"a5"}`,
		`{"id":"txt","type":"text","x":0,"y":300,"width":20,"height":16,"text":"oi","containerId":"mao","version":1,"index":"a6"}`,
		`{"id":"x","type":"embeddable","x":0,"y":0,"width":1,"height":1,"version":1,"index":"a7"}`,
	}
}

func TestTheDiagramByCodeIsNotTouched(t *testing.T) {
	d := raws(t, hand()...)
	// An arrow may hold on to a node, by its id in the code.
	r := must(t)(Add(d, in(t, `[{"id":"s","type":"arrow","from":"mao","to":"api"}]`)))
	if got := List(save(t, d, r)); got[len(got)-1].ID != "s" || *got[len(got)-1].To != "dsl-n-api" {
		t.Errorf("the arrow to a node: %+v", got[len(got)-1])
	}
	for _, c := range []struct{ body, says string }{
		{`[{"id":"dsl-n-api","x":5}]`, "change it in the code"},
		{`[{"id":"api","x":5}]`, "change it in the code"},
		{`[{"id":"dsl-n-api-label","text":"x"}]`, "change it in the code"},
		{`[{"id":"presa","x":5}]`, "locked"},
		{`[{"id":"slide","x":5}]`, "slide"},
		{`[{"id":"txt","text":"x"}]`, "mao"},
		{`[{"id":"x","x":5}]`, "not a shape"},
		{`[{"id":"nada","x":5}]`, "no element"},
		{`[{"id":"mao","x":5},{"id":"mao","y":5}]`, "twice"},
		{`[{"id":"mao","type":"ellipse"}]`, "does not change"},
	} {
		_, err := Update(d, in(t, c.body))
		var known *Error
		if !errors.As(err, &known) || !strings.Contains(err.Error(), c.says) {
			t.Errorf("%s: %v, want %q", c.body, err, c.says)
		}
		if _, err := Remove(d, []string{in(t, c.body)[0].ID}); err == nil && in(t, c.body)[0].ID != "mao" {
			t.Errorf("%s was removed", c.body)
		}
	}
	if _, err := Add(d, in(t, `[{"type":"arrow","from":"api","to":"db"}]`)); err == nil || !strings.Contains(err.Error(), "code") {
		t.Errorf("a connection between nodes: %v", err)
	}
	got := List(d)
	if len(got) != 5 { // two nodes, the shape, the locked one, the slide
		t.Fatalf("%d shapes: %+v", len(got), got)
	}
	if !got[0].Code || got[0].Node != "api" || got[2].Code || *got[2].Text != "oi" || !got[3].Locked || *got[4].Text != "Capa" {
		t.Errorf("read: %+v", got)
	}
}

func TestWhatIsRefused(t *testing.T) {
	d := raws(t, hand()...)
	long := strings.Repeat("a", MaxText+1)
	points := strings.TrimSuffix(strings.Repeat("[0,0],", MaxPoints+1), ",")
	for name, body := range map[string]string{
		"nothing":                `[]`,
		"a type that loads":      `[{"type":"embeddable","x":0,"y":0,"width":9,"height":9}]`,
		"iframe":                 `[{"type":"iframe","x":0,"y":0,"width":9,"height":9}]`,
		"image":                  `[{"type":"image","x":0,"y":0,"width":9,"height":9}]`,
		"no type":                `[{"x":0,"y":0,"width":9,"height":9}]`,
		"script link":            `[{"type":"rectangle","x":0,"y":0,"width":9,"height":9,"link":"javascript:alert(1)"}]`,
		"relative link":          `[{"type":"rectangle","x":0,"y":0,"width":9,"height":9,"link":"//x.example"}]`,
		"color with css":         `[{"type":"rectangle","x":0,"y":0,"width":9,"height":9,"fill":"url(https://x.example)"}]`,
		"far away":               `[{"type":"rectangle","x":1e300,"y":0,"width":9,"height":9}]`,
		"no size":                `[{"type":"rectangle","x":0,"y":0,"width":0,"height":9}]`,
		"negative":               `[{"type":"rectangle","x":0,"y":0,"width":-9,"height":9}]`,
		"id of the diagram":      `[{"id":"dsl-n-api","type":"rectangle","x":0,"y":0,"width":9,"height":9}]`,
		"id of a node":           `[{"id":"api","type":"rectangle","x":0,"y":0,"width":9,"height":9}]`,
		"id in use":              `[{"id":"mao","type":"rectangle","x":0,"y":0,"width":9,"height":9}]`,
		"id twice":               `[{"id":"q","type":"text","x":0,"y":0,"text":"a"},{"id":"q","type":"text","x":0,"y":0,"text":"b"}]`,
		"id with markup":         `[{"id":"<b>","type":"text","x":0,"y":0,"text":"a"}]`,
		"group of the diagram":   `[{"type":"text","x":0,"y":0,"text":"a","group":"dsl-ng-api"}]`,
		"empty text":             `[{"type":"text","x":0,"y":0,"text":" \n "}]`,
		"long text":              `[{"type":"text","x":0,"y":0,"text":"` + long + `"}]`,
		"too many points":        `[{"type":"line","points":[` + points + `]}]`,
		"one point":              `[{"type":"line","points":[[0,0]]}]`,
		"a point of three":       `[{"type":"line","points":[[0,0,0],[1,1,1]]}]`,
		"arrow to nowhere":       `[{"type":"arrow","from":"mao"}]`,
		"arrow to nothing there": `[{"type":"arrow","from":"mao","to":"nada"}]`,
		"arrow to a slide":       `[{"type":"arrow","from":"mao","to":"slide"}]`,
		"arrow to itself":        `[{"type":"arrow","from":"mao","to":"mao"}]`,
		"line tied":              `[{"type":"line","points":[[0,0],[1,1]],"from":"mao"}]`,
		"text on a line":         `[{"type":"line","points":[[0,0],[1,1]],"text":"a"}]`,
		"the second is wrong":    `[{"id":"ok","type":"text","x":0,"y":0,"text":"a"},{"type":"text","x":0,"y":0}]`,
	} {
		r, err := Add(d, in(t, body))
		var known *Error
		if !errors.As(err, &known) || len(r.Elements) != 0 {
			t.Errorf("%s: %v, %d elements", name, err, len(r.Elements))
		}
	}
	if _, err := Add(d, make([]Shape, MaxPerCall+1)); err == nil {
		t.Error("over the most per call")
	}
	full := make([]json.RawMessage, MaxLive)
	for i := range full {
		full[i] = json.RawMessage(fmt.Sprintf(`{"id":"e%d","type":"line"}`, i))
	}
	if _, err := Add(full, in(t, `[{"type":"text","x":0,"y":0,"text":"a"}]`)); err == nil {
		t.Error("over the most per drawing")
	}
}

// Elements come from files and from guests: none of these may break the reading or a change.
func TestHostileElementsAreRead(t *testing.T) {
	d := raws(t,
		`null`, `7`, `{}`, `{"id":5}`, `{"id":"n","type":7}`,
		`{"id":"a","type":"rectangle","x":"1","y":null,"width":{},"height":[],"version":-4,"index":"?","boundElements":"x","groupIds":{"a":1},"customData":[1]}`,
		`{"id":"b","type":"arrow","points":[["x"],[],[1],null,[1,2,3]],"startBinding":{"elementId":"b"},"endBinding":{"elementId":"a"},"version":1e30}`,
		`{"id":"c","type":"text","containerId":"c","text":5,"fontSize":-1}`,
		`{"id":"d","type":"rectangle","customData":{"dsl":{"k":{"x":1},"id":[]}}}`,
		`{"id":"e","type":"rectangle","customData":{"dsl":{"k":"node","id":"__proto__"}},"link":"javascript:alert(1)"}`,
		`{"id":"a","type":"ellipse"}`,
	)
	for _, l := range List(d) {
		if l.Link != nil {
			t.Errorf("%s hands out the link %q", l.ID, *l.Link)
		}
	}
	if _, err := Update(d, in(t, `[{"id":"a","x":5,"y":5,"width":50,"height":50,"text":"x"}]`)); err != nil {
		t.Error(err)
	}
	if _, err := Update(d, in(t, `[{"id":"b","points":[[0,0],[9,9]]}]`)); err != nil {
		t.Error(err)
	}
	if _, err := Remove(d, []string{"a", "b"}); err != nil {
		t.Error(err)
	}
}

func TestOrderKeys(t *testing.T) {
	for k, want := range map[string]string{"": "a0", "a0": "a1", "a9": "aA", "az": "b00", "a0V": "a1", "bzz": "c000", "Zz": "a0", "Zy": "Zz", "Yzz": "Z0", "?": "", "b1": "", "a!": ""} {
		if got := nextKey(k); got != want {
			t.Errorf("after %q comes %q, want %q", k, got, want)
		}
	}
	keys := above(raws(t, `{"index":"az"}`, `{"order":"b05"}`, `{"index":7}`), 3)
	if *keys[0] != "b06" || *keys[2] != "b08" {
		t.Errorf("%s %s", *keys[0], *keys[2])
	}
}

// The largest a call may ask of the largest drawing it may add to: everything tied to one
// shape, texts that break at every letter. The ceiling is far over what it takes and far under
// the time of a request; it is there to catch work that grows with the square of the drawing.
//
// Measured on a dev machine, the slowest step ("arrows") takes 0.5 s, and 3.9 s with -race (what
// the CI runs); on the CI it took up to 17.3 s (issue #404). So the ceiling with -race is 35 s,
// twice the worst CI time and about nine times the clean one, and without it 4 s, eight times.
//
// Measured for issue #404, with a step ten times worse (the "arrows" call repeated 10 times):
// 76 s with -race, over the 35 s, so the ceiling catches it; 3.6 s without -race on an idle
// machine, under the 4 s, so that mode does not catch it. It stays at 4 s because "arrows"
// took 1.4 to 1.9 s without -race on the same machine under other sessions' load (0.34 s idle):
// a lower ceiling would fail with noise. The CI runs only with -race; the check of a step
// ten times worse is the one with -race.
func TestTheLargestCallsWithinTheTimeLimit(t *testing.T) {
	ceiling := 4 * time.Second
	if raceOn {
		ceiling = 35 * time.Second
	}
	d := raws(t, `{"id":"hub","type":"rectangle","x":0,"y":0,"width":100,"height":100,"version":1,"index":"a0"}`)
	var held []string
	for i := range MaxLive - 1 {
		held = append(held, fmt.Sprintf(`{"type":"arrow","id":"h%d"}`, i))
		d = append(d, raws(t, fmt.Sprintf(`{"id":"h%d","type":"arrow","x":0,"y":0,"points":[[0,0],[500,%d]],"startBinding":{"elementId":"hub","focus":0},"version":1}`, i, i))...)
	}
	d[0] = json.RawMessage(strings.Replace(string(d[0]), `"version"`, `"boundElements":[`+strings.Join(held, ",")+`],"version"`, 1))
	many := make([]Shape, MaxPerCall)
	ids := make([]string, MaxPerCall)
	text, thin, zero := strings.Repeat("W", MaxText), 1.0, 0.0
	for i := range many {
		many[i] = Shape{Type: "text", X: &zero, Y: &zero, Width: &thin, Text: &text}
		ids[i] = fmt.Sprintf("h%d", i)
	}
	tied := make([]Shape, MaxPerCall)
	for i := range tied {
		tied[i] = Shape{ID: ids[i], To: ptr("hub"), Points: [][]float64{{1, 1}, {2, 2}}}
	}
	for name, run := range map[string]func() error{
		"texts":  func() error { _, err := Add(d[:1], many); return err },
		"arrows": func() error { _, err := Update(d, tied); return err },
		"hub":    func() error { _, err := Update(d, in(t, `[{"id":"hub","x":9,"width":300}]`)); return err },
		"remove": func() error { _, err := Remove(d, append([]string{"hub"}, ids[1:]...)); return err },
		"read":   func() error { List(d); return nil },
	} {
		start := time.Now()
		if err := run(); err != nil {
			t.Errorf("%s: %v", name, err)
		}
		took := time.Since(start)
		t.Logf("%s: %s", name, took.Round(time.Millisecond))
		if took > ceiling {
			t.Errorf("%s took %s, over %s", name, took, ceiling)
		}
	}
}

func ids(l []Listed) string {
	out := make([]string, len(l))
	for i, s := range l {
		out[i] = s.ID
	}
	return strings.Join(out, " ")
}

// What is painted last is on top (#390): order moves a shape that is already there, with its label.
func TestChangingTheOrderOfPainting(t *testing.T) {
	d := save(t, nil, must(t)(Add(nil, in(t, login))))
	if got := ids(List(d)); got != "tela titulo entrar nota seta" {
		t.Fatal(got)
	}
	// To the front: the button is over the arrow, and its label is over the button.
	r := must(t)(Update(d, in(t, `[{"id":"entrar","order":"front"}]`)))
	for _, raw := range r.Elements {
		var el element
		_ = json.Unmarshal(raw, &el)
		if id := el.str("id"); id != "entrar" && el.str("containerId") != "entrar" {
			t.Errorf("a call about the button also changes %s", id)
		}
	}
	d2 := save(t, d, r)
	if got := ids(List(d2)); got != "tela titulo nota seta entrar" {
		t.Errorf("front: %s", got)
	}
	if b, l := find(t, d2, "entrar"), labelOf(t, d2, "entrar"); b.str("index") >= l.str("index") {
		t.Errorf("the label (%s) is not over its shape (%s)", l.str("index"), b.str("index"))
	}
	if b, top := find(t, d2, "seta"), find(t, d2, "entrar"); b.str("index") >= top.str("index") {
		t.Error("the button is not over the arrow")
	}
	if v, was := find(t, d2, "entrar").num("version"), find(t, d, "entrar").num("version"); v <= was {
		t.Errorf("version %v after %v: the change would lose to the stored copy", v, was)
	}
	// To the back: under the screen itself, and what the shape said stays as it was.
	d3 := save(t, d2, must(t)(Update(d2, in(t, `[{"id":"nota","order":"back"}]`))))
	if got := ids(List(d3)); got != "nota tela titulo seta entrar" {
		t.Errorf("back: %s", got)
	}
	if n := List(d3)[0]; *n.Text != "vai para a home" || *n.Width != 160 {
		t.Errorf("the shape was changed besides its order: %+v", n)
	}
	// Several at once keep the order they came in, and may come with other changes.
	d4 := save(t, d3, must(t)(Update(d3, in(t, `[{"id":"entrar","order":"back"},{"id":"titulo","order":"back","x":10},{"id":"tela","order":"front"},{"id":"seta","order":"front"}]`))))
	if got := ids(List(d4)); got != "entrar titulo nota tela seta" {
		t.Errorf("the last one sent to the front is on top: %s", got)
	}
	if x := *List(d4)[1].X; x != 10 {
		t.Errorf("x = %v", x)
	}
	// A text added in the same call stays under what is sent to the front.
	d5 := save(t, d4, must(t)(Update(d4, in(t, `[{"id":"nota","text":"fim","order":"front"}]`))))
	if got := ids(List(d5)); !strings.HasSuffix(got, "nota") {
		t.Errorf("with a new label: %s", got)
	}
	if b, l := find(t, d5, "nota"), labelOf(t, d5, "nota"); l == nil || b.str("index") >= l.str("index") {
		t.Error("the new label is not over the shape")
	}
	// Again and again does not run out of keys quickly, nor repeat one.
	cur := d5
	for range 30 {
		cur = save(t, cur, must(t)(Update(cur, in(t, `[{"id":"tela","order":"back"},{"id":"seta","order":"front"}]`))))
	}
	seen := map[string]bool{}
	for _, raw := range scene.Excalidraw(cur) {
		var el element
		_ = json.Unmarshal(raw, &el)
		if k := el.str("index"); k == "" || seen[k] {
			t.Errorf("the key %q is empty or used twice", k)
		} else {
			seen[k] = true
		}
	}
}

func TestTheOrderIsRefusedWhenItShouldBe(t *testing.T) {
	d := raws(t, hand()...)
	for name, body := range map[string]string{
		"a word of the css":     `[{"id":"mao","order":"z-index: 9999"}]`,
		"a number as a word":    `[{"id":"mao","order":"1"}]`,
		"other case":            `[{"id":"mao","order":"Front"}]`,
		"empty":                 `[{"id":"mao","order":""}]`,
		"a node of the diagram": `[{"id":"api","order":"front"}]`,
		"a thing that is not":   `[{"id":"nada","order":"front"}]`,
		"twice in a call":       `[{"id":"mao","order":"front"},{"id":"mao","order":"back"}]`,
		"the second is wrong":   `[{"id":"mao","order":"front"},{"id":"mao2","order":"top"}]`,
		"a slide":               `[{"id":"slide","order":"back"}]`,
	} {
		r, err := Update(d, in(t, body))
		var known *Error
		if !errors.As(err, &known) || len(r.Elements) != 0 {
			t.Errorf("%s: %v, %d elements", name, err, len(r.Elements))
		}
	}
	// Not on a shape that is new: it goes on top, in the order it comes.
	if r, err := Add(d, in(t, `[{"type":"text","x":0,"y":0,"text":"a","order":"back"}]`)); err == nil || len(r.Elements) != 0 {
		t.Errorf("order in add: %v", err)
	}
	// A drawing whose keys cannot be read cannot be sent to the back, and nothing is changed.
	odd := raws(t, `{"id":"a","type":"rectangle","x":0,"y":0,"width":9,"height":9,"version":1,"index":"?"}`, `{"id":"b","type":"rectangle","x":0,"y":0,"width":9,"height":9,"version":1}`)
	if r, err := Update(odd, in(t, `[{"id":"a","order":"back"}]`)); err == nil || len(r.Elements) != 0 {
		t.Errorf("without keys: %v", err)
	}
	// Locked by a person: not by this field either.
	locked := raws(t, `{"id":"l","type":"rectangle","x":0,"y":0,"width":9,"height":9,"version":1,"index":"a0","locked":true}`)
	if _, err := Update(locked, in(t, `[{"id":"l","order":"front"}]`)); err == nil {
		t.Error("a locked shape was moved")
	}
}

func TestPreviousKeys(t *testing.T) {
	for k, want := range map[string]string{"a1": "a0", "a0": "Zz", "b00": "az", "c000": "bzz", "a1V": "a1", "aA": "a9", "Z0": "Yzz", "Zz": "Zy", "A0": "", "?": "", "": "", "b1": "", "a!": "", "0": ""} {
		if got := prevKey(k); got != want {
			t.Errorf("before %q comes %q, want %q", k, got, want)
		}
		if want != "" && k != "" && want >= k {
			t.Errorf("%q is not before %q", want, k)
		}
	}
	// Going down and coming back up is the same road.
	for _, k := range []string{"a5", "b10", "Zy", "a1"} {
		if got := nextKey(prevKey(k)); got != k {
			t.Errorf("%q, down and up: %q", k, got)
		}
	}
	keys := below(raws(t, `{"index":"b05"}`, `{"order":"a1"}`, `{"index":7}`), 3)
	if *keys[0] >= *keys[1] || *keys[1] >= *keys[2] || *keys[2] >= "a1" || *keys[2] != "a0" {
		t.Errorf("%v", []string{*keys[0], *keys[1], *keys[2]})
	}
	if below(raws(t, `{"id":"x"}`), 2) != nil {
		t.Error("keys out of nothing")
	}
}
