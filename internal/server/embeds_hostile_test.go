package server

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/jpeg"
	"regexp"
	"strings"
	"testing"
)

// Drawings are made by whoever can edit them, and the picture is read by anybody with
// its address. These ask the route itself and read what it answers.
func TestEmbedImageHostileInput(t *testing.T) {
	e := setup(t)
	get := func(t *testing.T, elements ...string) string {
		t.Helper()
		id := e.newScene("Entrada", elements...)
		return string(e.want(e.do("GET", picture(e.newEmbed(id).Token), "", nil), 200).body)
	}
	const slide = `{"id":"s","type":"frame","x":0,"y":0,"width":200,"height":100}`
	text := func(value, extra string) string {
		v, _ := json.Marshal(value)
		return `{"id":"t","type":"text","width":20,"height":10,"fontSize":20,"text":` + string(v) + extra + `}`
	}
	stroke := func(kind, extra string) string {
		return `{"id":"p","type":"` + kind + `","x":10,"y":10,"width":50,"height":10,"points":[[0,0],[37,7],[50,3]]` + extra + `}`
	}

	for _, c := range []string{"Transparent", "TRANSPARENT", " transparent ", "rgba(0,0,0,0)", "RGBA(9, 9, 9, 0.0)", "hsla(0,0%,0%,0)", "rgb(0 0 0 / 0%)", "#ABC0", "oklch(0 0 0 / 0)"} {
		if svg := get(t, text("MARCA", `,"strokeColor":"`+c+`"`)); strings.Contains(svg, "MARCA") {
			t.Errorf("text, %q: %s", c, svg)
		}
		for _, kind := range []string{"line", "arrow", "freedraw"} {
			if svg := get(t, stroke(kind, `,"strokeColor":"`+c+`"`)); strings.Contains(svg, "<path") {
				t.Errorf("%s, %q: %s", kind, c, svg)
			}
		}
	}
	for _, c := range []string{"#1c1917", "red", "rgb(10,20,30)", "rgba(10,20,30,0.5)", "hsl(10 20% 30%)"} {
		if svg := get(t, text("MARCA", `,"strokeColor":"`+c+`"`)); !strings.Contains(svg, "MARCA") {
			t.Errorf("text, %q is missing: %s", c, svg)
		}
	}

	for name, element := range map[string]string{
		"tall":     text("a\nb\nc\nd\ne\nf\ng\nMARCA", `,"x":10,"y":10,"frameId":"s"`),
		"wide":     text(strings.Repeat("abcde ", 12)+"MARCA", `,"x":10,"y":10,"frameId":"s"`),
		"centered": text(strings.Repeat("abcde ", 12)+"MARCA", `,"x":90,"y":10,"textAlign":"center","frameId":"s"`),
		"right":    text(strings.Repeat("abcde ", 12)+"MARCA", `,"x":170,"y":10,"textAlign":"right","frameId":"s"`),
		"turned":   text("aaaaaaaa MARCA", `,"x":90,"y":80,"angle":1.5708,"frameId":"s"`),
	} {
		if svg := get(t, slide, element); strings.Contains(svg, "MARCA") {
			t.Errorf("text on a slide, %s: %s", name, svg)
		}
	}
	if svg := get(t, slide, text("MARCA", `,"x":10,"y":10,"width":90,"height":25,"frameId":"s"`)); !strings.Contains(svg, "MARCA") {
		t.Errorf("text well inside a slide is missing: %s", svg)
	}

	paths := regexp.MustCompile(` d="([^"]*)"`)
	for name, element := range map[string]string{
		"line":   `{"id":"l","type":"line","x":10,"y":10,"width":5000,"height":10,"frameId":"s","points":[[0,0],[4321,7],[4567,3]]}`,
		"arrow":  `{"id":"l","type":"arrow","x":10,"y":10,"width":5000,"height":10,"frameId":"s","endArrowhead":"arrow","points":[[0,0],[4321,7],[4567,3]]}`,
		"curve":  `{"id":"l","type":"line","x":10,"y":10,"width":5000,"height":10,"frameId":"s","roundness":{"type":2},"points":[[0,0],[4321,7],[4567,3]]}`,
		"closed": `{"id":"l","type":"line","x":10,"y":10,"width":5000,"height":50,"frameId":"s","backgroundColor":"#ff0000","points":[[0,0],[4321,7],[4567,43],[0,0]]}`,
	} {
		svg := get(t, slide, element)
		found := paths.FindAllStringSubmatch(svg, -1)
		if len(found) == 0 {
			t.Errorf("%s: the part inside the slide is missing: %s", name, svg)
		}
		for _, d := range found {
			for _, far := range []string{"4331", "4577", "4321", "4567"} {
				if strings.Contains(d[1], far) {
					t.Errorf("%s: %s is in the picture: %s", name, far, svg)
				}
			}
		}
	}

	var plain bytes.Buffer
	if err := jpeg.Encode(&plain, image.NewGray(image.Rect(0, 0, 4, 4)), nil); err != nil {
		t.Fatal(err)
	}
	data := regexp.MustCompile(`base64,([^"]+)`)
	for _, marker := range []byte{0x02, 0xbf, 0xc8, 0xf0, 0xf7, 0xfd} {
		file := append([]byte{0xff, 0xd8, 0xff, marker, 0, 7}, "MARCA"...)
		file = append(file, plain.Bytes()[2:]...)
		id := e.newScene("Foto", `{"id":"i","type":"image","x":0,"y":0,"width":40,"height":40,"fileId":"foto"}`)
		e.want(e.do("PUT", "/api/scenes/"+id+"/files/foto", admin, file, "Content-Type", "image/jpeg"), 204)
		svg := e.want(e.do("GET", picture(e.newEmbed(id).Token), "", nil), 200).body
		m := data.FindSubmatch(svg)
		if m == nil {
			t.Fatalf("file %#x: no image in %s", marker, svg)
		}
		out, err := base64.StdEncoding.DecodeString(string(m[1]))
		if err != nil {
			t.Fatal(err)
		}
		if bytes.Contains(out, []byte("MARCA")) {
			t.Errorf("file %#x: more than the picture went out", marker)
		}
		if _, err := jpeg.Decode(bytes.NewReader(out)); err != nil {
			t.Errorf("file %#x: no longer opens: %v", marker, err)
		}
	}
}
