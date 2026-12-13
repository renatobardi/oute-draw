package scene

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"reflect"
	"strings"
	"testing"
)

// The fixtures were drawn in the app: each `.excalidraw` was saved by the canvas
// itself and each `.draw` by the web adapter from the same drawing.
var fixtures = []string{"shapes", "connectors"}

func fixture(t *testing.T, name string) []byte {
	t.Helper()
	b, err := os.ReadFile("testdata/" + name)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func generic(t *testing.T, b []byte) map[string]any {
	t.Helper()
	var v map[string]any
	if err := json.Unmarshal(b, &v); err != nil {
		t.Fatal(err)
	}
	return v
}

// withoutSlidePositions drops what only a `.draw` saved from a scene carries.
func withoutSlidePositions(list any) any {
	for _, el := range list.([]any) {
		delete(el.(map[string]any), "slideIndex")
	}
	return list
}

func TestRoundTripRealFiles(t *testing.T) {
	for _, name := range fixtures {
		original := fixture(t, name+".excalidraw")
		doc, err := Import(original)
		if err != nil {
			t.Fatalf("%s: import: %v", name, err)
		}
		draw, err := Encode(doc)
		if err != nil {
			t.Fatal(err)
		}
		doc, err = Decode(draw)
		if err != nil {
			t.Fatalf("%s: decode: %v", name, err)
		}
		back, err := Export(doc)
		if err != nil {
			t.Fatal(err)
		}
		want, got := generic(t, original), generic(t, back)
		for _, key := range []string{"elements", "files", "appState"} {
			if !reflect.DeepEqual(want[key], got[key]) {
				t.Errorf("%s: %s changed on the way back:\n%v\n%v", name, key, want[key], got[key])
			}
		}
	}
}

// The web adapter and this one must write the same model.
func TestSameModelAsWebAdapter(t *testing.T) {
	for _, name := range fixtures {
		doc, err := Import(fixture(t, name+".excalidraw"))
		if err != nil {
			t.Fatal(err)
		}
		encoded, err := Encode(doc)
		if err != nil {
			t.Fatal(err)
		}
		web := fixture(t, name+".draw")
		if _, err := Decode(web); err != nil {
			t.Fatalf("%s: the web's .draw is refused: %v", name, err)
		}
		got, want := generic(t, encoded), generic(t, web)
		if !reflect.DeepEqual(got["elements"], withoutSlidePositions(want["elements"])) {
			t.Errorf("%s: models differ:\n%v\n%v", name, got["elements"], want["elements"])
		}
	}
}

func TestFixtureConcepts(t *testing.T) {
	doc, err := Decode(fixture(t, "shapes.draw"))
	if err != nil {
		t.Fatal(err)
	}
	groups := Groups(doc.Elements)
	// The diamond, first on the board, is only in the outer group.
	if len(groups) != 2 || groups[0].Parent != "" || groups[1].Parent != groups[0].ID {
		t.Errorf("groups = %+v", groups)
	}
	kinds, roles := map[string]int{}, map[Role]int{}
	for _, raw := range doc.Elements {
		var el Element
		if err := json.Unmarshal(raw, &el); err != nil {
			t.Fatal(err)
		}
		kinds[el.Kind]++
		if el.Role != "" {
			roles[el.Role]++
		}
	}
	if kinds[KindSlide] != 2 || kinds["image"] != 1 || kinds["frame"] != 0 || roles["servico"] != 1 || len(doc.Files) != 1 {
		t.Errorf("kinds = %v, roles = %v, files = %d", kinds, roles, len(doc.Files))
	}
	if got := SlideOrder(doc.Elements); !reflect.DeepEqual(got, doc.Slides) {
		t.Errorf("slide order = %v, want %v", got, doc.Slides)
	}
}

func TestConversionKeepsOddValues(t *testing.T) {
	for _, in := range []string{
		`{"id":"a","type":"frame","frameId":null,"groupIds":[],"customData":{}}`,
		`{"id":"a","type":"text","customData":null,"text":""}`,
		`{"id":"a","type":"rectangle","customData":{"role":"dados","other":1}}`,
		`{"id":"a","type":"rectangle","customData":{"role":5}}`,
		`{"id":"a","type":"slide"}`,
		`{"id":"a","type":7}`,
		`{"id":"a","type":""}`,
		`{"id":"a","version":1}`,
		`{"id":"a","type":"rectangle","kind":"x","style":"y","ext":{"z":1},"big":12345678901234567890}`,
	} {
		model := ToModel(json.RawMessage(in))
		if again := ToModel(model); !bytes.Equal(again, model) {
			t.Errorf("%s: model is not stable: %s then %s", in, model, again)
		}
		if got := ToExcalidraw(model); !reflect.DeepEqual(generic(t, got), generic(t, []byte(in))) {
			t.Errorf("%s came back as %s", in, got)
		}
	}
	for _, in := range []string{`"text"`, `3`, `null`} {
		if got := ToModel(json.RawMessage(in)); string(got) != in {
			t.Errorf("non-object %s became %s", in, got)
		}
		if got := ToExcalidraw(json.RawMessage(in)); string(got) != in {
			t.Errorf("non-object %s became %s", in, got)
		}
	}
}

// An element already in the model loses what the model has no name for.
func TestModelInputIsCanonicalised(t *testing.T) {
	got := ToModel(json.RawMessage(`{"id":"a","kind":"rectangle","style":{},"slideIndex":0,"surprise":1,"role":"dados"}`))
	if string(got) != `{"id":"a","kind":"rectangle","role":"dados"}` {
		t.Fatalf("canonical = %s", got)
	}
}

func TestSlideOrder(t *testing.T) {
	got := SlideOrder(els(t,
		`{"id":"b","kind":"slide","slideIndex":1}`, `{"id":"a","kind":"slide","slideIndex":0}`,
		`{"id":"c","kind":"slide"}`, `{"id":"r","kind":"rectangle","slideIndex":2}`, `{"id":"f","type":"frame"}`, `7`,
	))
	if !reflect.DeepEqual(got, []string{"a", "b"}) {
		t.Fatalf("order = %v", got)
	}
}

// draw builds a `.draw` around the given elements and files.
func draw(elements, files string) []byte {
	return []byte(fmt.Sprintf(`{"type":"oute-draw","version":1,"elements":[%s],"files":{%s}}`, elements, files))
}

func TestMalformedFilesAreRefused(t *testing.T) {
	el := `{"id":"a","kind":"rectangle"}`
	png := `"mimeType":"image/png","dataURL":"data:image/png;base64,aGk="`
	many := strings.TrimSuffix(strings.Repeat(`{},`, MaxElements+1), ",")
	files := make([]string, MaxFiles+1)
	for i := range files {
		files[i] = fmt.Sprintf(`"f%d":{%s}`, i, png)
	}
	cases := map[string][]byte{
		"empty":            nil,
		"truncated":        draw(el, "")[:30],
		"not an object":    []byte(`[1,2]`),
		"gzip":             {0x1f, 0x8b, 8, 0},
		"zip":              []byte("PK\x03\x04rest"),
		"png":              []byte("\x89PNG\r\n"),
		"zstd":             {0x28, 0xb5, 0x2f, 0xfd},
		"too big":          bytes.Repeat([]byte(" "), MaxDocumentBytes+1),
		"too deep":         []byte(strings.Repeat("[", MaxDepth+1) + strings.Repeat("]", MaxDepth+1)),
		"other type":       []byte(`{"type":"excalidraw","version":2,"elements":[]}`),
		"future version":   []byte(`{"type":"oute-draw","version":2,"elements":[]}`),
		"no elements":      []byte(`{"type":"oute-draw","version":1}`),
		"too many":         draw(many, ""),
		"element not obj":  draw(`3`, ""),
		"bad field type":   draw(`{"id":"a","kind":"rectangle","x":"left"}`, ""),
		"bad points":       draw(`{"id":"a","kind":"line","path":{"points":[["a"]]}}`, ""),
		"no id":            draw(`{"kind":"rectangle"}`, ""),
		"no kind":          draw(`{"id":"a"}`, ""),
		"repeated id":      draw(el+","+el, ""),
		"too many files":   draw(el, strings.Join(files, ",")),
		"bad file id":      draw(el, `"../x":{`+png+`}`),
		"bad file type":    draw(el, `"f":{"mimeType":"text/html","dataURL":"data:text/html;base64,aGk="}`),
		"file too large":   draw(el, `"f":{"mimeType":"image/png","dataURL":"data:image/png;base64,`+strings.Repeat("A", MaxDataURL)+`"}`),
		"not a data url":   draw(el, `"f":{"mimeType":"image/png","dataURL":"javascript:alert(1)"}`),
		"type mismatch":    draw(el, `"f":{"mimeType":"image/png","dataURL":"data:image/gif;base64,aGk="}`),
		"bad base64":       draw(el, `"f":{"mimeType":"image/png","dataURL":"data:image/png;base64,***"}`),
		"escaped brackets": []byte(`{"type":"oute-draw\"` + strings.Repeat("[", 100) + `","version":1,"elements":[]}`),
	}
	for name, data := range cases {
		if _, err := Decode(data); !errors.Is(err, ErrInvalidDocument) {
			t.Errorf("%s: err = %v", name, err)
		}
	}
	// Brackets inside a string do not count as nesting.
	if _, err := Decode(draw(`{"id":"a","kind":"text","text":{"value":"\"`+strings.Repeat("[", 100)+`"}}`, "")); err != nil {
		t.Errorf("brackets in text refused: %v", err)
	}
}

func TestImportRefuses(t *testing.T) {
	for name, data := range map[string][]byte{
		"gzip":        {0x1f, 0x8b},
		"not json":    []byte("{"),
		"a .draw":     draw("", ""),
		"no elements": []byte(`{"type":"excalidraw"}`),
		"no id":       []byte(`{"type":"excalidraw","elements":[{"type":"rectangle"}]}`),
	} {
		if _, err := Import(data); !errors.Is(err, ErrInvalidDocument) {
			t.Errorf("%s: err = %v", name, err)
		}
	}
}

func TestEncodeEmptyDocument(t *testing.T) {
	b, err := Encode(Document{})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := Decode(b); err != nil {
		t.Fatalf("%s: %v", b, err)
	}
	if b, err = Export(Document{}); err != nil || !strings.Contains(string(b), `"files":{}`) {
		t.Fatalf("export = %s, %v", b, err)
	}
}
