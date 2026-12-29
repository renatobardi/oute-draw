package server

import (
	"bytes"
	"encoding/xml"
	"errors"
	"io"
	"regexp"
	"strings"
	"testing"
)

// The public picture, asked at its route and without a login, of a drawing whose order of
// painting was changed (#390) and that carries hostile input (#533): the answer paints in the
// order asked, opens the arrow around its label, writes what people typed as text only, and a
// refused order leaves it byte for byte.
func TestEmbedImageWithOrderAndHostileInput(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	made := e.create(tok, "")
	path := "/api/v1/scenes/" + made.ID + "/elements"
	const hostile = `</tspan></text><script>alert(1)</script>"'&`
	box := func(id, text string, x, y int) map[string]any {
		return map[string]any{"id": id, "type": "rectangle", "x": x, "y": y, "width": 200, "height": 80, "text": text}
	}
	var got shapeAnswer
	e.want(e.agent("POST", path, tok.Secret, map[string]any{"elements": []any{
		box("a", "PRIMEIRA "+hostile, 0, 0), box("b", "SEGUNDA", 40, 20), box("c", "TERCEIRA", 700, 0),
		map[string]any{"id": "seta", "type": "arrow", "from": "b", "to": "c", "text": "<b>rótulo</b>"},
	}}), 201).json(t, &got)
	token := e.newEmbed(made.ID).Token

	opened := regexp.MustCompile(` d="M[^"ML]+L[^"ML]+M[^"ML]+L[^"ML]+"`)
	get := func(when string) string {
		t.Helper()
		r := e.want(e.do("GET", picture(token), "", nil), 200)
		if kind, policy := r.header.Get("Content-Type"), r.header.Get("Content-Security-Policy"); kind != "image/svg+xml" || !strings.HasPrefix(policy, "default-src 'none'") {
			t.Errorf("%s: served as %q with %q", when, kind, policy)
		}
		for dec := xml.NewDecoder(bytes.NewReader(r.body)); ; {
			if _, err := dec.Token(); errors.Is(err, io.EOF) {
				break
			} else if err != nil {
				t.Fatalf("%s: not well-formed XML: %v\n%s", when, err, r.body)
			}
		}
		out := string(r.body)
		for _, bad := range []string{"<script", "<b>", "NaN", "Inf", "javascript:"} {
			if strings.Contains(out, bad) {
				t.Errorf("%s: %q in the picture: %s", when, bad, out)
			}
		}
		return out
	}
	// over is whether the second box is painted after, so on top of, the first.
	over := func(out string) bool {
		t.Helper()
		first, second := strings.Index(out, "PRIMEIRA"), strings.Index(out, "SEGUNDA")
		if first < 0 || second < 0 {
			t.Fatalf("a label is missing: %s", out)
		}
		return second > first
	}
	before := get("as drawn")
	if !over(before) || !strings.Contains(before, "&lt;script&gt;") || !opened.MatchString(before) {
		t.Errorf("as drawn: over %v, escaped %v, opened %v\n%s", over(before), strings.Contains(before, "&lt;script&gt;"), opened.MatchString(before), before)
	}
	for _, step := range []struct {
		id, order string
		over      bool
	}{{"a", "front", false}, {"a", "back", true}, {"b", "back", false}, {"seta", "front", false}} {
		e.want(e.agent("PATCH", path, tok.Secret, map[string]any{"elements": []any{map[string]any{"id": step.id, "order": step.order}}}), 200)
		out := get(step.id + " " + step.order)
		if over(out) != step.over || !opened.MatchString(out) {
			t.Errorf("%s %s: second over first %v, want %v; opened %v\n%s", step.id, step.order, over(out), step.over, opened.MatchString(out), out)
		}
	}

	// A refused order changes nothing of what is served.
	saved := get("saved")
	for name, order := range map[string]any{
		"a number": 7, "markup": hostile, "css": "z-index:99999", "empty": "", "a long word": strings.Repeat("front", 10_000),
		"an object": map[string]any{"front": hostile},
	} {
		if r := e.agent("PATCH", path, tok.Secret, map[string]any{"elements": []any{map[string]any{"id": "a", "order": order}}}); r.status != 400 && r.status != 422 {
			t.Errorf("%s: %d %s", name, r.status, r.body)
		}
		if out := get("after " + name); out != saved {
			t.Errorf("%s: the picture changed:\n%s", name, out)
		}
	}

	// The door of the editor takes elements as they come: order, keys and numbers from anywhere.
	const forged = `"order":"<script>alert(1)</script>","index":"\"/><script>alert(2)</script>","strokeColor":"#112233"`
	e.want(e.do("PUT", "/api/scenes/"+made.ID+"/content", admin, map[string]any{"elements": raw(
		`{"id":"x","type":"arrow","x":0,"y":300,"width":300,"height":0,"points":[[0,0],[300,0]],`+forged+`}`,
		`{"id":"y","type":"text","x":1e308,"y":-1e308,"width":1e308,"height":1e308,"fontSize":1e308,"text":"<script>y</script>","containerId":"x",`+forged+`}`,
		`{"id":"z","type":"rectangle","x":0,"y":0,"width":-5,"height":-5,"angle":1e308,`+forged+`}`,
	)}), 200)
	get("forged elements")
}
