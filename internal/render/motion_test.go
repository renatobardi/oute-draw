package render

import (
	"context"
	"encoding/json"
	"encoding/xml"
	"fmt"
	"io"
	"os"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"time"
)

func rawElements(list ...string) []json.RawMessage {
	out := make([]json.RawMessage, len(list))
	for i, e := range list {
		out[i] = json.RawMessage(e)
	}
	return out
}

func moving(t *testing.T, raw []json.RawMessage) string {
	t.Helper()
	out, err := Moving(context.Background(), Shows(Elements(raw), nil), nil, "")
	if err != nil {
		t.Fatal(err)
	}
	declared(t, out)
	return out
}

func still(t *testing.T, raw []json.RawMessage) string {
	t.Helper()
	out, err := Public(context.Background(), Shows(Elements(raw), nil), nil, "")
	if err != nil {
		t.Fatal(err)
	}
	return out
}

// declared fails when the picture holds anything but the closed list of tags and attributes, a
// reference out of the file, or a number that is not one.
func declared(t *testing.T, svg string) {
	t.Helper()
	tags := map[string]bool{"svg": true, "g": true, "rect": true, "ellipse": true, "path": true, "circle": true, "text": true, "tspan": true,
		"clipPath": true, "style": true, "animateMotion": true, "animate": true}
	dec := xml.NewDecoder(strings.NewReader(svg))
	for {
		tok, err := dec.Token()
		if err == io.EOF {
			return
		}
		if err != nil {
			t.Fatalf("not XML: %v", err)
		}
		el, ok := tok.(xml.StartElement)
		if !ok {
			continue
		}
		if !tags[el.Name.Local] {
			t.Fatalf("<%s> in the picture", el.Name.Local)
		}
		for _, a := range el.Attr {
			if strings.HasPrefix(strings.ToLower(a.Name.Local), "on") || strings.HasSuffix(a.Name.Local, "href") {
				t.Fatalf("%s=%q in <%s>", a.Name.Local, a.Value, el.Name.Local)
			}
			if a.Name.Local != "xmlns" && strings.Contains(a.Value, "//") || strings.Contains(a.Value, "url(") && !strings.HasPrefix(a.Value, "url(#") {
				t.Fatalf("%s=%q in <%s>", a.Name.Local, a.Value, el.Name.Local)
			}
			if el.Name.Local != "text" && (strings.Contains(a.Value, "NaN") || strings.Contains(a.Value, "Inf")) {
				t.Fatalf("%s=%q in <%s>", a.Name.Local, a.Value, el.Name.Local)
			}
		}
	}
}

// The cases are the editor's too (web/src/motion/order.test.ts): the picture and the screen play
// the arrows in the same order.
func TestMotionOrder(t *testing.T) {
	data, err := os.ReadFile("testdata/ordem-do-fluxo.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Name     string
		Elements []json.RawMessage
		Steps    map[string]int
	}
	if err := json.Unmarshal(data, &cases); err != nil {
		t.Fatal(err)
	}
	for _, c := range cases {
		els := Elements(c.Elements)
		all, steps := legs(els)
		got, last := map[string]int{}, -1
		for _, l := range all {
			got[els[l.at].ID] = l.step
			last = max(last, l.step)
		}
		if fmt.Sprint(got) != fmt.Sprint(c.Steps) || steps != last+1 {
			t.Errorf("%s: %v in %d steps, want %v", c.Name, got, steps, c.Steps)
		}
	}
}

// What the picture was before the option existed, byte for byte. The file was written by the
// commit before it (f45aa72), with -run TestStillPicture and DRAW_WRITE_STILL=1.
func TestStillPicture(t *testing.T) {
	raw := stillFixture()
	out, err := Public(context.Background(), Shows(Elements(raw), nil), nil, "#fbfaf8")
	if err != nil {
		t.Fatal(err)
	}
	const file = "testdata/parado.svg"
	if os.Getenv("DRAW_WRITE_STILL") == "1" {
		if err := os.WriteFile(file, []byte(out), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	want, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	if out != string(want) {
		t.Errorf("the still picture changed: %d bytes, want %d", len(out), len(want))
	}
}

// stillFixture has every way a line is written: straight, curved, turned, opened by a label, cut by a
// slide, closed and filled, and by hand.
func stillFixture() []json.RawMessage {
	arrow := func(id, extra string) string {
		return `{"id":"` + id + `","type":"arrow","strokeColor":"#1c19178c","strokeWidth":1.5,"startArrowhead":null,"endArrowhead":"triangle",` + extra + `}`
	}
	return rawElements(
		`{"id":"s","type":"frame","x":0,"y":0,"width":300,"height":200,"name":"Um"}`,
		`{"id":"a","type":"rectangle","x":10,"y":10,"width":80,"height":40,"strokeColor":"#1f6cb0","backgroundColor":"#ddedff","fillStyle":"hachure","roundness":{"type":3}}`,
		`{"id":"b","type":"ellipse","x":180,"y":90,"width":80,"height":40,"strokeColor":"#267b4c"}`,
		`{"id":"c","type":"diamond","x":400,"y":90,"width":80,"height":40,"strokeColor":"#c13c36","backgroundColor":"#ffe7e4"}`,
		arrow("ab", `"x":90,"y":30,"width":90,"height":80,"points":[[0,0],[45,0],[45,80],[90,80]],"startBinding":{"elementId":"a"},"endBinding":{"elementId":"b"}`),
		`{"id":"t","type":"text","x":110,"y":60,"width":50,"height":20,"text":"grava <&\">","fontSize":16,"containerId":"ab","strokeColor":"#1c1917"}`,
		arrow("bc", `"x":260,"y":110,"width":140,"height":30,"roundness":{"type":2},"points":[[0,0],[70,-30],[140,0]],"frameId":"s"`),
		arrow("ca", `"x":440,"y":130,"width":400,"height":90,"angle":0.4,"roundness":{"type":2},"startArrowhead":"dot","points":[[0,0],[-200,90],[-400,-90]]`),
		arrow("cut", `"x":10,"y":150,"width":5000,"height":10,"angle":0.02,"roundness":{"type":2},"frameId":"s","points":[[0,0],[2500,7],[4567,3]]`),
		`{"id":"l","type":"line","x":10,"y":300,"width":100,"height":80,"strokeColor":"#b17000","backgroundColor":"#fdecd1","points":[[0,0],[100,0],[50,80],[0,0]]}`,
		`{"id":"f","type":"freedraw","x":200,"y":300,"width":100,"height":50,"strokeColor":"#1c1917","points":[[0,0],[30,40],[60,10],[100,50]]}`,
	)
}

func TestMovingPicture(t *testing.T) {
	raw := stillFixture()
	plain, out := still(t, raw), moving(t, raw)
	// The still picture is whole at the start of the moving one.
	dots, ok := strings.CutPrefix(out, strings.TrimSuffix(plain, "</svg>"))
	if !ok {
		t.Fatal("the moving picture does not start as the still one")
	}
	if n := strings.Count(dots, "<animateMotion "); n != 4 {
		t.Errorf("%d dots, want one for each of 4 arrows", n)
	}
	if !strings.Contains(dots, "@media (prefers-reduced-motion:reduce){.fluxo{display:none}}") {
		t.Error("nothing stops it for who asks for less motion")
	}
	// What the slide hides of an arrow is not in the path of its dot either.
	for _, v := range []string{"4577", "4567", "2510", "2500"} {
		if strings.Contains(dots, v) {
			t.Errorf("%s, past the slide, is in the path", v)
		}
	}
	// The times are in order, from 0 to 1, as many as the values.
	attr := regexp.MustCompile(`(?:keyPoints|values)="([^"]*)" keyTimes="([^"]*)"`)
	found := attr.FindAllStringSubmatch(dots, -1)
	if len(found) != 8 {
		t.Fatalf("%d animations, want 8", len(found))
	}
	for _, m := range found {
		times := strings.Split(m[2], ";")
		if len(times) != len(strings.Split(m[1], ";")) || times[0] != "0" {
			t.Errorf("values %s at %s", m[1], m[2])
		}
		last := 0.0
		for _, v := range times {
			f, err := strconv.ParseFloat(v, 64)
			if err != nil || f < last || f > 1 {
				t.Errorf("times %s", m[2])
				break
			}
			last = f
		}
	}
	// No arrow, no dots: the two pictures are the same.
	box := rawElements(`{"id":"a","type":"rectangle","x":0,"y":0,"width":100,"height":50}`)
	if a, b := still(t, box), moving(t, box); a != b {
		t.Errorf("a drawing with no arrow moves: %s", b)
	}
}

// Whatever is written in a drawing, the moving picture has only its own tags, attributes and
// numbers, and names nothing of the drawing.
func TestMovingPictureHostile(t *testing.T) {
	const attack = `"/><script>alert(1)</script><animate attributeName=\"href\" to=\"javascript:alert(1)\" onbegin=\"alert(1)`
	q := func(s string) string { b, _ := json.Marshal(s); return string(b) }
	evil := q(attack)
	arrow := func(id, from, to, points, extra string) string {
		return `{"id":` + id + `,"type":"arrow","x":0,"y":0,"width":100,"height":10,"strokeColor":"#1c1917","endArrowhead":"triangle","link":` + evil + `,"startBinding":{"elementId":` + from + `},"endBinding":{"elementId":` + to + `},"points":` + points + extra + `}`
	}
	raw := rawElements(
		`{"id":`+evil+`,"type":"rectangle","x":0,"y":0,"width":100,"height":50,"link":"https://fora.example/x"}`,
		`{"id":"t","type":"text","x":0,"y":0,"width":100,"height":20,"text":`+evil+`,"fontSize":16,"strokeColor":"#1c1917"}`,
		arrow(evil, evil, `"t"`, `[[0,0],[100,10]]`, `,"customData":{"dsl":{"k":"msg","i":1e308,"from":`+evil+`,"to":"x"}}`),
		arrow(`"cor"`, `"t"`, evil, `[[0,0],[100,10]]`, `,"strokeStyle":`+evil+`,"endArrowhead":`+evil),
		arrow(`"y"`, `"a"`, `"b"`, `[[0,0],[90,90]]`, `,"angle":1e300`),
		arrow(`"z"`, `"a"`, `"b"`, `[["NaN",0],[null,1]]`, ``),
		arrow(`"w"`, `"a"`, `"b"`, `[[],[1],[2,3,4]]`, ``),
		arrow(`"u"`, `"u"`, `"u"`, `[[0,0],[5,5]]`, `,"customData":"nada"`),
	)
	out := moving(t, raw)
	dots := out[strings.Index(out, `<style>`):]
	for _, s := range []string{"alert", "script", "fora.example", "href", "e+"} {
		if strings.Contains(dots, s) {
			t.Errorf("%q in what moves: %s", s, dots)
		}
	}
	if n := strings.Count(dots, "<animateMotion "); n != 4 {
		t.Errorf("%d dots, want 4", n)
	}
	// A coordinate out of any scale makes the whole picture still: nothing of it reaches a path.
	for name, wild := range map[string]string{
		"points": arrow(`"x"`, `"a"`, `"b"`, `[[0,0],[1e308,1e308],[-1e308,5]]`, ``),
		"origin": arrow(`"v"`, `7`, `{}`, `[[0,0],[5,5]]`, `,"x":1e308`),
	} {
		all := append(rawElements(wild), raw...)
		if a, b := still(t, all), moving(t, all); a != b {
			t.Errorf("%s out of scale: the picture moves", name)
		}
	}
}

// The arrows are small: a point costs the reader to paint (weighPoint), so with the most points allowed
// there is room for little else, and what these graphs are for is how many arrows, not how long.
//
// chain, rings and mesh are graphs that would cost the most: the longest way, a cycle on every
// node, and every arrow between few nodes.
func motionGraph(kind string, arrows, points int) []json.RawMessage {
	path := make([]string, points)
	for i := range path {
		path[i] = fmt.Sprintf("[%d,%d]", i*7%9, i*13%5)
	}
	d := strings.Join(path, ",")
	out := make([]json.RawMessage, 0, arrows+1)
	out = append(out, json.RawMessage(`{"id":"papel","type":"rectangle","x":0,"y":0,"width":9000,"height":5000,"strokeColor":"#1c1917"}`))
	for i := range arrows {
		from, to := i, i+1
		switch kind {
		case "ciclos":
			from, to = i/2+i%2, i/2+1-i%2
		case "malha":
			from, to = i%31, i*17%37
		case "ciclo":
			to = (i + 1) % arrows
		}
		out = append(out, json.RawMessage(fmt.Sprintf(`{"id":"e%d","type":"arrow","x":%d,"y":0,"width":90,"height":50,"strokeColor":"#1c1917","roundness":{"type":2},"endArrowhead":"triangle","startBinding":{"elementId":"n%d"},"endBinding":{"elementId":"n%d"},"points":[%s]}`, i, i, from, to, d)))
	}
	return out
}

// What a reader's browser would paint again at every frame is weighed; the cases are the editor's too.
func TestMovingPictureWeight(t *testing.T) {
	data, err := os.ReadFile("testdata/peso-do-fluxo.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Name   string
		Base   []json.RawMessage
		Groups []struct {
			Count   int
			Element map[string]any
		}
		Heavy bool
	}
	if err := json.Unmarshal(data, &cases); err != nil {
		t.Fatal(err)
	}
	for _, c := range cases {
		raw := c.Base
		for g, group := range c.Groups {
			for i := range group.Count {
				group.Element["id"] = fmt.Sprintf("g%d-%d", g, i)
				el, err := json.Marshal(group.Element)
				if err != nil {
					t.Fatal(err)
				}
				raw = append(raw, el)
			}
		}
		if got := tooHeavy(Shows(Elements(raw), nil)); got != c.Heavy {
			t.Errorf("%s: heavy = %v, want %v", c.Name, got, c.Heavy)
		}
	}
	// A heavy drawing with an arrow is served still.
	raw := []json.RawMessage{json.RawMessage(`{"id":"s","type":"arrow","x":0,"y":0,"width":900,"height":500,"strokeColor":"#1c1917","points":[[0,0],[900,500]]}`)}
	light := moving(t, raw)
	for i := range 100 {
		raw = append(raw, json.RawMessage(fmt.Sprintf(`{"id":"r%d","type":"rectangle","x":0,"y":0,"width":900,"height":500,"strokeColor":"#1c1917","backgroundColor":"#ddedff","opacity":50}`, i)))
	}
	if !strings.Contains(light, "<animateMotion ") || moving(t, raw) != still(t, raw) {
		t.Error("a heavy drawing moves, or a light one does not")
	}
}

func TestMovingPictureLimit(t *testing.T) {
	most := motionGraph("corrente", maxMotionArrows, maxMotionPoints/maxMotionArrows)
	if n := strings.Count(moving(t, most), "<animateMotion "); n != maxMotionArrows {
		t.Errorf("%d dots at the limit, want %d", n, maxMotionArrows)
	}
	for name, raw := range map[string][]json.RawMessage{
		"arrows": motionGraph("corrente", maxMotionArrows+1, 2),
		"points": motionGraph("corrente", 10, maxMotionPoints/10+1),
	} {
		if a, b := still(t, raw), moving(t, raw); a != b {
			t.Errorf("past the limit of %s the picture is not the still one", name)
		}
	}
}

// The route builds a picture in 8 s (embedDraw). The worst drawings that still move take a
// fraction of that, so a slow machine fits and a cost that grows with the square does not.
func TestMovingPictureTime(t *testing.T) {
	const ceiling = 3 * time.Second
	for _, kind := range []string{"corrente", "ciclo", "ciclos", "malha", "pesado"} {
		raw := motionGraph(kind, maxMotionArrows, maxMotionPoints/maxMotionArrows)
		// As many shapes as still move, each with what code writes on it; and, in the last round, as many
		// as the route reads (8 MiB of elements), which come out still.
		shapes := 300
		if kind == "pesado" {
			shapes = 30_000
		}
		for i := range shapes {
			raw = append(raw, json.RawMessage(fmt.Sprintf(`{"id":"n%d","type":"rectangle","x":%d,"y":0,"width":80,"height":40,"strokeColor":"#1c1917","customData":{"dsl":{"k":"node","id":"no%d","group":null,"order":%d,"eff":"servico"}}}`, i, i, i, i)))
		}
		shown := Shows(Elements(raw), nil)
		start := time.Now()
		if _, err := Public(context.Background(), shown, nil, ""); err != nil {
			t.Fatal(err)
		}
		before := time.Since(start)
		start = time.Now()
		out, err := Moving(context.Background(), shown, nil, "")
		took := time.Since(start)
		if err != nil || strings.Contains(out, "<animateMotion ") == (kind == "pesado") {
			t.Fatalf("%s: err %v, or it moves when it should not", kind, err)
		}
		t.Logf("%s: still %v, moving %v, %d bytes", kind, before, took, len(out))
		if took > ceiling {
			t.Errorf("%s: %v, want under %v", kind, took, ceiling)
		}
	}
}
