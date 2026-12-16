package server

import (
	"bytes"
	"compress/zlib"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"hash/crc32"
	"image"
	"image/jpeg"
	"image/png"
	"regexp"
	"strings"
	"testing"
)

func TestEmbedImagePublic(t *testing.T) {
	e := setup(t)
	get := func(t *testing.T, elements ...string) string {
		t.Helper()
		id := e.newScene("Entrada", elements...)
		return string(e.want(e.do("GET", picture(e.newEmbed(id).Token), "", nil), 200).body)
	}
	const slide = `{"id":"s","type":"frame","x":0,"y":0,"width":200,"height":100}`
	text := func(value, extra string) string {
		v, _ := json.Marshal(value)
		return `{"id":"t","type":"text","fontSize":20,"text":` + string(v) + extra + `}`
	}
	framed := func(x, width, font string) string {
		return `,"frameId":"s","y":10,"height":25,"x":` + x + `,"width":` + width + `,"fontFamily":` + font
	}
	element := func(kind, extra string) string {
		return `{"id":"p","type":"` + kind + `","x":10,"y":10,"width":50,"height":10,"points":[[0,0],[37,7],[50,3]]` + extra + `}`
	}

	t.Run("1", func(t *testing.T) {
		for i, c := range []string{"Transparent", "TRANSPARENT", " transparent ", "rgba(0,0,0,0)", "RGBA(9, 9, 9, 0.0)", "hsla(0,0%,0%,0)", "rgb(0 0 0 / 0%)", "#ABC0", "oklch(0 0 0 / 0)"} {
			ink := `,"strokeColor":"` + c + `"`
			if svg := get(t, text("QZX", `,"width":20,"height":10`+ink)); strings.Contains(svg, "QZX") {
				t.Errorf("%d/a: %s", i, svg)
			}
			for _, kind := range []string{"line", "arrow", "freedraw"} {
				if svg := get(t, element(kind, ink)); strings.Contains(svg, "<path") {
					t.Errorf("%d/%s: %s", i, kind, svg)
				}
			}
			for kind, tag := range map[string]string{"rectangle": `x="10" y="10"`, "ellipse": "<ellipse", "diamond": "<path"} {
				for _, fill := range []string{"", `,"backgroundColor":"transparent"`, `,"backgroundColor":"` + c + `"`} {
					if svg := get(t, element(kind, ink+fill)); strings.Contains(svg, tag) {
						t.Errorf("%d/%s: %s", i, kind, svg)
					}
				}
				if svg := get(t, element(kind, ink+`,"backgroundColor":"#ff0000"`)); !strings.Contains(svg, tag) {
					t.Errorf("%d/%s: missing: %s", i, kind, svg)
				}
			}
		}
	})

	t.Run("2", func(t *testing.T) {
		for i, c := range []string{"#1c1917", "red", "rgb(10,20,30)", "rgba(10,20,30,0.5)", "hsl(10 20% 30%)", "oklch(0.5 0.1 20)", "lab(40% 10 10 / 0.8)", "hwb(10 20% 30%)", "color(display-p3 1 0 0)"} {
			if svg := get(t, text("QZX", `,"width":60,"height":25,"strokeColor":"`+c+`"`)); !strings.Contains(svg, "QZX") {
				t.Errorf("%d: missing: %s", i, svg)
			}
		}
	})

	t.Run("3", func(t *testing.T) {
		long := strings.Repeat("abcde ", 12) + "QZX"
		for i, el := range []string{
			text(strings.Repeat("i", 28)+"q7", framed("10", "20", "3")),
			text(strings.Repeat("i", 28)+"QZX", framed("10", "20", "3")),
			text(strings.Repeat("i", 28)+"QZX", framed("10", "20", "8")),
			text(strings.Repeat("W", 9)+"QZX", framed("10", "20", "2")),
			text(strings.Repeat("m", 10)+"QZX", framed("10", "20", "5")),
			text(strings.Repeat("﷽", 3)+"QZX", framed("10", "20", "2")),
			text(strings.Repeat("⸻", 4)+"QZX", framed("10", "20", "2")),
			text(long, framed("10", "20", "2")),
			text(long, framed("90", "20", "2")+`,"textAlign":"center"`),
			text(long, framed("170", "20", "2")+`,"textAlign":"right"`),
			text("a\nb\nc\nd\ne\nf\ng\nQZX", framed("10", "20", "2")),
			text("QZX", framed("10", "60", "2")+`,"fontSize":400,"lineHeight":0.01`),
			text("aaaaaaaa QZX", `,"x":90,"y":80,"width":20,"height":10,"angle":1.5708,"frameId":"s"`),
		} {
			if svg := get(t, slide, el); strings.Contains(svg, "QZX") || strings.Contains(svg, "q7</tspan>") {
				t.Errorf("%d: %s", i, svg)
			}
		}
	})

	t.Run("4", func(t *testing.T) {
		for i, c := range []struct{ value, x, width, font string }{
			{"• — • — • — • —", "10", "135", "2"},
			{"mmmmmmmmmmmm", "30", "144", "3"},
			{"mmmmmmmmmmmm", "30", "144", "8"},
			{"Resumo geral", "55", "130", "2"},
			{"ação", "145", "48", "2"},
			{"nota", "140", "45", "5"},
			{"日本語", "130", "60", "2"},
			{"QZX", "10", "90", "1"},
		} {
			v, _ := json.Marshal(c.value)
			want := strings.Trim(string(v), `"`)
			if svg := get(t, slide, text(c.value, framed(c.x, c.width, c.font))); !strings.Contains(svg, ">"+want+"</tspan>") {
				t.Errorf("%d: missing: %s", i, svg)
			}
		}
	})

	t.Run("5", func(t *testing.T) {
		paths := regexp.MustCompile(` d="([^"]*)"`)
		for i, el := range []string{
			`{"id":"l","type":"line","x":10,"y":10,"width":5000,"height":10,"frameId":"s","points":[[0,0],[4321,7],[4567,3]]}`,
			`{"id":"l","type":"arrow","x":10,"y":10,"width":5000,"height":10,"frameId":"s","endArrowhead":"arrow","points":[[0,0],[4321,7],[4567,3]]}`,
			`{"id":"l","type":"line","x":10,"y":10,"width":5000,"height":10,"frameId":"s","roundness":{"type":2},"points":[[0,0],[4321,7],[4567,3]]}`,
			`{"id":"l","type":"line","x":10,"y":10,"width":5000,"height":50,"frameId":"s","backgroundColor":"#ff0000","points":[[0,0],[4321,7],[4567,43],[0,0]]}`,
		} {
			svg := get(t, slide, el)
			found := paths.FindAllStringSubmatch(svg, -1)
			if len(found) == 0 {
				t.Errorf("%d: missing: %s", i, svg)
			}
			for _, d := range found {
				for _, v := range []string{"4331", "4577", "4321", "4567"} {
					if strings.Contains(d[1], v) {
						t.Errorf("%d: %s", i, svg)
					}
				}
			}
		}
	})

	data := regexp.MustCompile(`base64,([^"]+)`)
	served := func(t *testing.T, mime string, file []byte) []byte {
		t.Helper()
		id := e.newScene("Foto", `{"id":"i","type":"image","x":0,"y":0,"width":40,"height":40,"fileId":"foto"}`)
		e.want(e.do("PUT", "/api/scenes/"+id+"/files/foto", admin, file, "Content-Type", mime), 204)
		m := data.FindSubmatch(e.want(e.do("GET", picture(e.newEmbed(id).Token), "", nil), 200).body)
		if m == nil {
			return nil
		}
		out, err := base64.StdEncoding.DecodeString(string(m[1]))
		if err != nil {
			t.Fatal(err)
		}
		return out
	}
	const value = "QZXQZXQZX"

	t.Run("6", func(t *testing.T) {
		var plain bytes.Buffer
		if err := jpeg.Encode(&plain, image.NewGray(image.Rect(0, 0, 4, 4)), nil); err != nil {
			t.Fatal(err)
		}
		segment := func(marker byte, body string) []byte {
			out := binary.BigEndian.AppendUint16([]byte{0xff, marker}, uint16(len(body)+2))
			return append(out, body...)
		}
		with := func(extra []byte) []byte {
			return append(append([]byte{0xff, 0xd8}, extra...), plain.Bytes()[2:]...)
		}
		check := func(name string, file []byte) {
			out := served(t, "image/jpeg", file)
			if bytes.Contains(out, []byte(value)) {
				t.Errorf("%s: value", name)
			}
			if out != nil {
				if _, err := jpeg.Decode(bytes.NewReader(out)); err != nil {
					t.Errorf("%s: %v", name, err)
				}
			}
		}
		if served(t, "image/jpeg", plain.Bytes()) == nil {
			t.Fatal("a plain file is missing")
		}
		for i, marker := range []byte{0x02, 0xbf, 0xc4, 0xc8, 0xcc, 0xdb, 0xdc, 0xdd, 0xde, 0xdf, 0xe3, 0xf0, 0xf7, 0xfd, 0xfe} {
			check(string(rune('a'+i)), with(segment(marker, value)))
		}
		check("p", with(segment(0xe2, "ICC_PROFILE\x00\x01\x01"+value)))
		check("q", with(segment(0xee, "Adobe"+value)))
		check("r", with(segment(0xdb, "\x03"+strings.Repeat("\x01", 64)+value)))
	})

	t.Run("7", func(t *testing.T) {
		var plain bytes.Buffer
		if err := png.Encode(&plain, image.NewGray(image.Rect(0, 0, 4, 4))); err != nil {
			t.Fatal(err)
		}
		chunk := func(kind string, body []byte) []byte {
			out := binary.BigEndian.AppendUint32(nil, uint32(len(body)))
			out = append(append(out, kind...), body...)
			return binary.BigEndian.AppendUint32(out, crc32.ChecksumIEEE(out[4:]))
		}
		// signature, then IHDR; what png.Encode wrote follows.
		head, rest := plain.Bytes()[:33], plain.Bytes()[33:]
		with := func(extra []byte) []byte { return append(append(append([]byte{}, head...), extra...), rest...) }
		if served(t, "image/png", plain.Bytes()) == nil {
			t.Fatal("a plain file is missing")
		}
		for _, kind := range []string{"iCCP", "gAMA", "cHRM", "sRGB", "sBIT", "pHYs", "cICP", "PLTE", "tRNS", "IHDR"} {
			if out := served(t, "image/png", with(chunk(kind, []byte(value)))); bytes.Contains(out, []byte(value)) {
				t.Errorf("%s: value", kind)
			}
		}
		deflate := func(raw []byte) []byte {
			var b bytes.Buffer
			w, _ := zlib.NewWriterLevel(&b, zlib.NoCompression)
			_, _ = w.Write(raw)
			_ = w.Close()
			return b.Bytes()
		}
		file := func(data []byte) []byte {
			out := append(append([]byte{}, head...), chunk("IDAT", data)...)
			return append(out, chunk("IEND", nil)...)
		}
		exact := make([]byte, 4*5)
		if served(t, "image/png", file(deflate(exact))) == nil {
			t.Fatal("a stored file is missing")
		}
		for i, b := range [][]byte{
			file(append(deflate(exact), value...)),
			file(deflate(append(append([]byte{}, exact...), value...))),
		} {
			if out := served(t, "image/png", b); bytes.Contains(out, []byte(value)) {
				t.Errorf("%d: value", i)
			}
		}
	})

	t.Run("8", func(t *testing.T) {
		chunk := func(kind, body string) string {
			out := string(binary.LittleEndian.AppendUint32([]byte(kind), uint32(len(body)))) + body
			if len(body)%2 == 1 {
				out += "\x00"
			}
			return out
		}
		file := func(chunks ...string) []byte {
			body := "WEBP" + strings.Join(chunks, "")
			return append(binary.LittleEndian.AppendUint32([]byte("RIFF"), uint32(len(body))), body...)
		}
		canvas := "\x20\x00\x00\x00\x03\x00\x00\x03\x00\x00"
		frame := chunk("VP8 ", "abcd")
		if served(t, "image/webp", file(chunk("VP8X", canvas), frame)) == nil {
			t.Fatal("a plain file is missing")
		}
		for i, b := range [][]byte{
			file(chunk("VP8X", canvas), chunk("ICCP", value), frame),
			file(chunk("VP8X", canvas+value), frame),
			file(chunk("VP8X", canvas), frame, chunk("VP8X", canvas+value)),
			file(chunk("VP8X", canvas), frame, chunk("VP8 ", value)),
		} {
			if out := served(t, "image/webp", b); bytes.Contains(out, []byte(value)) {
				t.Errorf("%d: value", i)
			}
		}
	})
}
