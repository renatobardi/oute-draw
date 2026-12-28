package render

import (
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/renatobardi/oute-draw/internal/scene"
)

func svg(t *testing.T, files map[string]File, background string, elements ...string) string {
	t.Helper()
	raw := make([]json.RawMessage, len(elements))
	for i, e := range elements {
		raw[i] = json.RawMessage(e)
	}
	out := string(SVG(Elements(raw), files, background))
	dec := xml.NewDecoder(strings.NewReader(out))
	for {
		if _, err := dec.Token(); errors.Is(err, io.EOF) {
			return out
		} else if err != nil {
			t.Fatalf("not well-formed XML: %v\n%s", err, out)
		}
	}
}

func has(t *testing.T, out string, want ...string) {
	t.Helper()
	for _, w := range want {
		if !strings.Contains(out, w) {
			t.Errorf("missing %q in\n%s", w, out)
		}
	}
}

func TestShapes(t *testing.T) {
	out := svg(t, map[string]File{"f1": {"image/png", []byte("x")}}, "",
		`{"id":"r","type":"rectangle","x":0,"y":0,"width":100,"height":40,"strokeColor":"#112233","backgroundColor":"#ff0000","strokeStyle":"dashed","strokeWidth":1,"roundness":{"type":3,"value":14},"opacity":50}`,
		`{"id":"e","type":"ellipse","x":0,"y":0,"width":20,"height":10,"angle":1.5707963267948966,"strokeStyle":"dotted"}`,
		`{"id":"d","type":"diamond","x":0,"y":0,"width":20,"height":10}`,
		`{"id":"a","type":"arrow","x":0,"y":0,"width":50,"height":0,"points":[[0,0],[50,0]],"endArrowhead":"triangle","startArrowhead":"bar","strokeColor":"#000"}`,
		`{"id":"l","type":"line","x":0,"y":0,"points":[[0,0],[5,5],[9,0]],"roundness":{"type":2}}`,
		`{"id":"t","type":"text","x":0,"y":0,"width":80,"height":20,"text":"um\ndois","fontSize":10,"fontFamily":3,"textAlign":"center"}`,
		`{"id":"i","type":"image","x":0,"y":0,"width":8,"height":8,"fileId":"f1"}`,
		`{"id":"s","type":"frame","x":0,"y":0,"width":8,"height":8}`,
	)
	has(t, out,
		`rx="10"`, `fill="#ff0000" stroke="#112233"`, `stroke-dasharray="7 6"`, `opacity="0.5"`,
		`<ellipse`, `rotate(90 10 5)`, `stroke-linecap="round"`, `M10 0L20 5L10 10L0 5Z`,
		`M0 0L50 0`, `M50 0L40`, `C`, `<tspan x="40"`, `>dois</tspan>`, `monospace`,
		`data:image/png;base64,eA==`, `stroke="#bbbbbb"`, `fill="#ffffff"`)
}

func TestArrowheads(t *testing.T) {
	for kind, want := range map[string]string{
		"arrow": `fill="none" stroke="#1e1e1e" stroke-width="1" stroke-linecap="round"`, "dot": "<circle", "circle_outline": `<circle`, "diamond": `Z" fill="#1e1e1e"`, "triangle_outline": `Z" fill="none"`,
	} {
		out := svg(t, nil, "", `{"id":"a","type":"arrow","x":0,"y":0,"points":[[0,0],[50,0]],"endArrowhead":"`+kind+`"}`)
		has(t, out, want)
		if strings.Contains(out, "opacity") {
			t.Errorf("an element without opacity is not opaque: %s", out)
		}
	}
}

func TestDeletedAndUnknownAreLeftOut(t *testing.T) {
	out := svg(t, nil, "transparent",
		`{"id":"r","type":"rectangle","x":0,"y":0,"width":9,"height":9,"isDeleted":true}`,
		`{"id":"u","type":"hologram","x":0,"y":0,"width":9,"height":9}`,
		`{"id":"i","type":"image","x":0,"y":0,"width":9,"height":9,"fileId":"gone"}`,
		`{"id":"p","type":"line","x":0,"y":0,"points":[[0,0]]}`,
		`"nonsense"`)
	if strings.Contains(out, "<g") || strings.Contains(out, "<rect") {
		t.Fatalf("drew something: %s", out)
	}
	if out := svg(t, nil, ""); !strings.Contains(out, `width="48"`) {
		t.Fatalf("empty drawing: %s", out)
	}
}

// A drawing can come from a hostile file: nothing in it may become markup.
func TestNothingIsInjected(t *testing.T) {
	evil := `\"/><script>alert(1)</script>`
	out := svg(t, map[string]File{"f": {`text/html"><script>`, []byte("x")}}, `"/><script>`,
		`{"id":"r","type":"rectangle","x":0,"y":0,"width":9,"height":9,"strokeColor":"`+evil+`","backgroundColor":"`+evil+`","strokeStyle":"`+evil+`","link":"javascript:alert(1)"}`,
		`{"id":"t","type":"text","x":0,"y":0,"width":9,"height":9,"text":"`+evil+`\u0000\u0008","textAlign":"`+evil+`","strokeColor":"url(http:evil)"}`,
		`{"id":"a","type":"arrow","x":0,"y":0,"points":[[0,0],[9,9]],"endArrowhead":"`+evil+`"}`,
		`{"id":"i","type":"image","x":0,"y":0,"width":9,"height":9,"fileId":"f"}`)
	for _, bad := range []string{"<script", "javascript:", "url(", "<image"} {
		if strings.Contains(out, bad) {
			t.Errorf("%q reached the output: %s", bad, out)
		}
	}
	has(t, out, "&lt;script&gt;")
}

// The label of an arrow is read, not struck through: the line opens around it (#390).
func TestAnArrowOpensUnderItsLabel(t *testing.T) {
	arrow := func(points, more string) json.RawMessage {
		return json.RawMessage(`{"id":"a","type":"arrow","x":0,"y":0,"width":100,"height":0,"points":` + points + more + `}`)
	}
	label := json.RawMessage(`{"id":"t","type":"text","x":40,"y":-10,"width":20,"height":20,"text":"ok","fontSize":16,"containerId":"a"}`)
	draw := func(els ...json.RawMessage) string { return string(SVG(Elements(els), nil, "")) }
	if got := draw(arrow(`[[0,0],[100,0]]`, ""), label); !strings.Contains(got, `d="M0 0L36 0M64 0L100 0"`) {
		t.Errorf("straight: %s", got)
	}
	// A corner inside the label, and a curve.
	if got := draw(arrow(`[[0,0],[50,0],[50,100]]`, ""), label); !strings.Contains(got, `d="M0 0L36 0M50 14L50 100"`) {
		t.Errorf("corner: %s", got)
	}
	if got := draw(arrow(`[[0,0],[50,0],[100,0]]`, `,"roundness":{"type":2}`), label); strings.Count(got, "M") < 2 || strings.Contains(got, "C") {
		t.Errorf("curve: %s", got)
	}
	// Away from the label the curve stays a curve.
	if got := draw(arrow(`[[0,0],[50,0],[100,0],[200,90],[300,0],[400,9]]`, `,"roundness":{"type":2}`), label); strings.Count(got, "C") != 3 {
		t.Errorf("long curve: %s", got)
	}
	// Without a label, or with one that is gone, the line is whole.
	gone := json.RawMessage(strings.Replace(string(label), `"id":"t"`, `"id":"t","isDeleted":true`, 1))
	for _, els := range [][]json.RawMessage{{arrow(`[[0,0],[100,0]]`, "")}, {arrow(`[[0,0],[100,0]]`, ""), gone}} {
		if got := draw(els...); !strings.Contains(got, `d="M0 0L100 0"`) {
			t.Errorf("no label: %s", got)
		}
	}
	// From any file: numbers out of all proportion do not break the picture.
	for _, bad := range []string{`"x":1e308,"y":-1e308,"width":1e308,"height":1e308`, `"x":0,"y":0,"width":-5,"height":-5`} {
		l := json.RawMessage(`{"id":"t","type":"text",` + bad + `,"text":"ok","containerId":"a"}`)
		if got := draw(arrow(`[[0,0],[1e308,0],[-1e308,1e308]]`, ""), l); strings.Contains(got, "NaN") || strings.Contains(got, "Inf") {
			t.Errorf("%s: %s", bad, got)
		}
	}
}

func TestFreeStrokeIsAsThickAsTheEditors(t *testing.T) {
	stroke := func(kind string, width int) string {
		return svg(t, nil, "", fmt.Sprintf(`{"id":"s","type":%q,"x":0,"y":0,"width":40,"height":20,"strokeColor":"#112233","strokeWidth":%d,"points":[[0,0],[10,8],[20,4],[40,20]]}`, kind, width))
	}
	// 3 times the nominal width, with the round ends the editor's outline has.
	has(t, stroke("freedraw", 2), `stroke-width="6"`, `stroke-linecap="round"`)
	has(t, stroke("freedraw", 1), `stroke-width="3"`)
	// A plain line keeps its width and its ends.
	out := stroke("line", 2)
	has(t, out, `stroke-width="2"`)
	if strings.Contains(out, "stroke-linecap") {
		t.Errorf("a line must keep its ends: %s", out)
	}
	// A stroke without a width is still drawn, at the thinnest.
	has(t, svg(t, nil, "", `{"id":"s","type":"freedraw","x":0,"y":0,"width":4,"height":4,"points":[[0,0],[4,4]]}`), `stroke-width="3"`)
}

// freeStrokeCeiling is a ceiling, not a target: it sits well above what the base and the
// head take on these inputs (see the PR body), so it trips on a slowdown that grows with
// the input and not on a slow machine.
const freeStrokeCeiling = 30 * time.Second

func TestFreeStrokeManyElementsStaysUnderTheCeiling(t *testing.T) {
	const ceiling = freeStrokeCeiling
	// The suite runs 10 thousand strokes; DRAW_TEST_LARGEST_STROKE=1 runs the 50 thousand a document can hold.
	count := 10_000
	if os.Getenv("DRAW_TEST_LARGEST_STROKE") == "1" {
		count = scene.MaxElements
	}
	elements := make([]json.RawMessage, 0, count)
	for i := range count {
		var b strings.Builder
		fmt.Fprintf(&b, `{"id":"s%d","type":"freedraw","x":%d,"y":0,"width":90,"height":90,"strokeWidth":4,"points":[`, i, i)
		for p := range 20 {
			if p > 0 {
				b.WriteByte(',')
			}
			fmt.Fprintf(&b, "[%d,%d]", p*5, (p*37)%90)
		}
		b.WriteString("]}")
		elements = append(elements, json.RawMessage(b.String()))
	}
	start := time.Now()
	out := SVG(Elements(elements), nil, "")
	took := time.Since(start)
	t.Logf("%d free strokes: %v, %d bytes", len(elements), took, len(out))
	if took > ceiling {
		t.Errorf("drawing the largest accepted drawing took %v, over %v", took, ceiling)
	}

}

// One stroke with many points. The suite runs it with 500 thousand points: under -race in
// the CI, the largest a document can hold (6 million) took 65 s and starved the other
// packages' timing tests. DRAW_TEST_LARGEST_STROKE=1 runs the largest, for a measurement.
func TestFreeStrokeManyPointsStaysUnderTheCeiling(t *testing.T) {
	const ceiling = freeStrokeCeiling
	points := 500_000
	if os.Getenv("DRAW_TEST_LARGEST_STROKE") == "1" {
		points = 6_000_000
	}
	built := time.Now()
	var b strings.Builder
	b.WriteString(`{"id":"big","type":"freedraw","x":0,"y":0,"width":900,"height":900,"strokeWidth":4,"points":[`)
	for p := range points {
		if p > 0 {
			b.WriteByte(',')
		}
		fmt.Fprintf(&b, "[%d,%d]", p%900, (p*37)%900)
	}
	b.WriteString("]}")
	raw := json.RawMessage(b.String())
	if len(raw) > scene.MaxDocumentBytes {
		t.Fatalf("the input is %d bytes, over what the server accepts (%d)", len(raw), scene.MaxDocumentBytes)
	}
	t.Logf("input built in %v, %d bytes", time.Since(built), len(raw))
	start := time.Now()
	SVG(Elements([]json.RawMessage{raw}), nil, "")
	took := time.Since(start)
	t.Logf("one stroke with %d points: %v", points, took)
	if took > ceiling {
		t.Errorf("drawing one stroke with %d points took %v, over %v", points, took, ceiling)
	}
}

func TestAThickFreeStrokeIsNotCutAtTheEdge(t *testing.T) {
	el := Elements([]json.RawMessage{json.RawMessage(`{"id":"s","type":"freedraw","x":0,"y":0,"width":10,"height":10,"strokeWidth":20,"points":[[0,0],[10,10]]}`)})
	b, ok := Bounds(el)
	if !ok || b.MinX > -30 || b.MaxX < 40 || b.MinY > -30 || b.MaxY < 40 {
		t.Errorf("bounds %v leave out the 60 px ink of a stroke of width 20", b)
	}
}

// The crow's feet of a relation (#440), at the size of the canvas: 20 px, half of the last stretch when it is short.
func TestCrowFeet(t *testing.T) {
	arrow := func(width int, start, end string) string {
		return string(SVG(Elements([]json.RawMessage{json.RawMessage(fmt.Sprintf(`{"id":"a","type":"arrow","x":0,"y":0,"width":%d,"height":0,"points":[[0,0],[%d,0]],"startArrowhead":%q,"endArrowhead":%q,"strokeColor":"#000000","strokeWidth":1}`, width, width, start, end))}), nil, ""))
	}
	one, many, both := "M81.87 8.45L81.87 -8.45", "M98.13 8.45L80 0L98.13 -8.45", "M98.13 8.45L80 0L98.13 -8.45M81.87 8.45L81.87 -8.45"
	for _, c := range []struct{ start, end, want string }{
		{"crowfoot_many", "crowfoot_one", `d="` + one + `"`},
		{"crowfoot_one", "crowfoot_many", `d="` + many + `"`},
		{"crowfoot_one", "crowfoot_one_or_many", `d="` + both + `"`},
		{"crowfoot_one", "crowfoot_many", `d="M18.13 -8.45L18.13 8.45"`},
	} {
		if svg := arrow(100, c.start, c.end); !strings.Contains(svg, c.want) {
			t.Errorf("%s to %s: %s, want %s", c.start, c.end, svg, c.want)
		}
	}
	if svg := arrow(20, "crowfoot_one", "crowfoot_one"); !strings.Contains(svg, `d="M10.94 4.23L10.94 -4.23"`) {
		t.Errorf("short: %s", svg)
	}
	// A name the canvas does not know draws the open arrow, as before.
	if svg := arrow(100, "crowfoot_one", `x"/><script>`); strings.Contains(svg, "script") {
		t.Errorf("hostile: %s", svg)
	}
}
