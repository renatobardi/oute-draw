package render

import (
	"encoding/json"
	"encoding/xml"
	"errors"
	"io"
	"strings"
	"testing"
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
