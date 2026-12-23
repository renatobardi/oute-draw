package server

import (
	"bytes"
	"compress/zlib"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"hash/crc32"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"io"
	"regexp"
	"strings"
	"sync"
	"testing"

	"golang.org/x/image/webp"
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
			text(strings.Repeat("ԱԲԳԴԵԶԷ", 3)+"QZX", framed("10", "20", "2")),
			text(strings.Repeat("→", 12)+"QZX", framed("10", "20", "2")),
			text(strings.Repeat("€", 12)+"QZX", framed("10", "20", "2")),
			text(strings.Repeat("—", 10)+"QZX", framed("10", "20", "2")),
			text(strings.Repeat("™", 20)+"QZX", framed("10", "20", "2")),
			text(strings.Repeat("•", 20)+"QZX", framed("10", "20", "8")),
			text(strings.Repeat("m", 16)+"QZX", framed("10", "20", "5")),
			text(strings.Repeat("﷽", 3)+"QZX", framed("10", "20", "2")),
			text(strings.Repeat("⸻", 4)+"QZX", framed("10", "20", "2")),
			text(long, framed("10", "20", "2")),
			text(long, framed("90", "20", "2")+`,"textAlign":"center"`),
			text("a\nb\nc\nd\ne\nf\ng\nQZX", framed("10", "20", "2")),
			text("QZX", framed("10", "60", "2")+`,"fontSize":400,"lineHeight":0.01`),
			text("aaaaaaaa QZX", `,"x":90,"y":80,"width":20,"height":10,"angle":1.5708,"frameId":"s"`),
		} {
			if svg := get(t, slide, el); strings.Contains(svg, "QZX") || strings.Contains(svg, "q7</tspan>") {
				t.Errorf("%d: %s", i, svg)
			}
		}
	})

	t.Run("3b", func(t *testing.T) {
		// A text that passes the left edge of its slide loses its start; the end that is inside stays.
		long := strings.Repeat("abcde ", 12) + "QZX"
		svg := get(t, slide, text(long, framed("170", "20", "2")+`,"textAlign":"right"`))
		if !strings.Contains(svg, "QZX</tspan>") || strings.Contains(svg, "abcde abcde abcde") || !strings.Contains(svg, `text-anchor="start"`) {
			t.Errorf("right: %s", svg)
		}
		// One that passes the right edge loses its end, and what is cut is not in the file.
		svg = get(t, slide, text("visivel "+strings.Repeat("W", 20)+"SEGREDO", framed("10", "20", "2")))
		if !strings.Contains(svg, ">visivel WWW") || strings.Contains(svg, "SEGREDO") || strings.Contains(svg, strings.Repeat("W", 20)) {
			t.Errorf("left: %s", svg)
		}
		// A hostile value is escaped, and what the slide cuts does not come back through it.
		svg = get(t, slide, text(`</tspan><script>x</script>&"'`+strings.Repeat("W", 20)+"SEGREDO", framed("10", "20", "2")))
		if strings.Contains(svg, "<script") || strings.Contains(svg, "SEGREDO") || !strings.Contains(svg, "&lt;/tspan&gt;") {
			t.Errorf("hostile: %s", svg)
		}
	})

	t.Run("4", func(t *testing.T) {
		for i, c := range []struct{ value, x, width, font string }{
			{"• — • — • — • —", "10", "135", "2"},
			{"mmmmmmmmmmmm", "30", "144", "3"},
			{"mmmmmmmmmmmm", "30", "144", "8"},
			{"Resumo geral", "10", "130", "2"},
			{"ação", "130", "48", "2"},
			{"nota", "110", "45", "5"},
			{"日本語", "120", "60", "2"},
			{"QZX", "10", "90", "1"},
			{"€ 1.200", "10", "80", "2"},
			{"A → B", "10", "50", "2"},
			{"Oute™", "10", "60", "2"},
			{"Gateway API", "10", "120", "2"},
			{"R$ 1.200,00", "10", "120", "2"},
			{"ԱԲԳ", "10", "40", "2"},
			{"x² + y³ ≤ 10", "10", "100", "2"},
			{"Ωmega ½ ¼ ¾", "10", "100", "2"},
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

	data := regexp.MustCompile(`href="data:([a-z/]+);base64,([^"]+)`)
	served := func(t *testing.T, mime string, file []byte) (string, []byte) {
		t.Helper()
		id := e.newScene("Foto", `{"id":"i","type":"image","x":0,"y":0,"width":40,"height":40,"fileId":"foto"}`)
		e.want(e.do("PUT", "/api/scenes/"+id+"/files/foto", admin, file, "Content-Type", mime), 204)
		m := data.FindSubmatch(e.want(e.do("GET", picture(e.newEmbed(id).Token), "", nil), 200).body)
		if m == nil {
			return "", nil
		}
		out, err := base64.StdEncoding.DecodeString(string(m[2]))
		if err != nil {
			t.Fatal(err)
		}
		return string(m[1]), out
	}
	const value = "QZXQZXQZX"
	agree := func(t *testing.T, name, mime string, file []byte, decode func(io.Reader) (image.Image, error)) {
		t.Helper()
		kind, out := served(t, mime, file)
		want, err := decode(bytes.NewReader(file))
		if err != nil {
			if out != nil {
				t.Errorf("%s: served a file that does not decode", name)
			}
			return
		}
		if out == nil {
			t.Errorf("%s: a file that decodes was not served", name)
			return
		}
		if bytes.Contains(out, []byte(value)) {
			t.Errorf("%s: value", name)
		}
		// A JPEG goes out as a JPEG, drawn as it was; the rest goes out as a PNG.
		served := pngDecode
		if kind == "image/jpeg" {
			served = jpegDecode
		} else if kind != "image/png" {
			t.Errorf("%s: served as %q", name, kind)
			return
		}
		got, err := served(bytes.NewReader(out))
		if err != nil {
			t.Errorf("%s: %v", name, err)
			return
		}
		// A JPEG is drawn again, so its pixels are near the file's; a PNG's are the same.
		slack := 0
		if kind == "image/jpeg" {
			slack = 16
		}
		if got.Bounds().Size() != want.Bounds().Size() {
			t.Errorf("%s: size %v, want %v", name, got.Bounds().Size(), want.Bounds().Size())
			return
		}
		b := want.Bounds()
		for y := 0; y < b.Dy(); y++ {
			for x := 0; x < b.Dx(); x++ {
				a1, a2 := color.NRGBAModel.Convert(want.At(b.Min.X+x, b.Min.Y+y)), color.NRGBAModel.Convert(got.At(x, y))
				c1, c2 := a1.(color.NRGBA), a2.(color.NRGBA)
				if near(c1.R, c2.R, slack) || near(c1.G, c2.G, slack) || near(c1.B, c2.B, slack) || c1.A != c2.A {
					t.Errorf("%s: pixel %d,%d = %v, want %v", name, x, y, a2, a1)
					return
				}
			}
		}
	}
	chunk := func(kind string, body []byte) []byte {
		out := binary.BigEndian.AppendUint32(nil, uint32(len(body)))
		out = append(append(out, kind...), body...)
		return binary.BigEndian.AppendUint32(out, crc32.ChecksumIEEE(out[4:]))
	}

	t.Run("6", func(t *testing.T) {
		pic := image.NewGray(image.Rect(0, 0, 9, 9))
		for i := range pic.Pix {
			pic.Pix[i] = uint8(i * 3)
		}
		var plain bytes.Buffer
		if err := jpeg.Encode(&plain, pic, nil); err != nil {
			t.Fatal(err)
		}
		segment := func(marker byte, body string) []byte {
			out := binary.BigEndian.AppendUint16([]byte{0xff, marker}, uint16(len(body)+2))
			return append(out, body...)
		}
		with := func(extra []byte) []byte {
			return append(append([]byte{0xff, 0xd8}, extra...), plain.Bytes()[2:]...)
		}
		agree(t, "plain", "image/jpeg", plain.Bytes(), jpegDecode)
		// A JPEG goes out as a JPEG: the plain one and the ones whose extra block only holds data.
		for name, file := range map[string][]byte{"plain": plain.Bytes(), "app0": with(segment(0xe0, value)), "exif": with(segment(0xe1, value)),
			"app3": with(segment(0xe3, value)), "comment": with(segment(0xfe, value))} {
			if kind, _ := served(t, "image/jpeg", file); kind != "image/jpeg" {
				t.Errorf("%s: served as %q, want image/jpeg", name, kind)
			}
		}
		for _, marker := range []byte{0x02, 0xbf, 0xc4, 0xc8, 0xcc, 0xdb, 0xdc, 0xdd, 0xde, 0xdf, 0xe0, 0xe1, 0xe3, 0xe9, 0xef, 0xf0, 0xf7, 0xfd, 0xfe} {
			agree(t, string(rune('a'+marker%26))+strings.ToUpper(string(rune('a'+marker/26))), "image/jpeg", with(segment(marker, value)), jpegDecode)
		}
		agree(t, "icc", "image/jpeg", with(segment(0xe2, "ICC_PROFILE\x00\x01\x01"+value)), jpegDecode)
		agree(t, "adobe", "image/jpeg", with(segment(0xee, "Adobe"+value)), jpegDecode)
		agree(t, "table", "image/jpeg", with(segment(0xdb, "\x03"+strings.Repeat("\x01", 64)+value)), jpegDecode)
		// A well-formed table the scan never uses, with 64 bytes of the value in it, is the
		// channel a copy of the file's tables would leave open: the tables are not copied.
		hidden := strings.Repeat(value, 8)[:64]
		counts := string(make([]byte, 3)) + "\x09" + string(make([]byte, 12))
		for name, file := range map[string][]byte{
			"quantisation table 3": with(segment(0xdb, "\x03"+hidden)),
			"huffman table 3":      with(segment(0xc4, "\x03"+counts+value)),
		} {
			if kind, out := served(t, "image/jpeg", file); kind != "image/jpeg" || bytes.Contains(out, []byte("QZX")) {
				t.Errorf("%s: served as %q, value in it = %v", name, kind, bytes.Contains(out, []byte("QZX")))
			}
		}
		agree(t, "tail", "image/jpeg", append(append([]byte{}, plain.Bytes()...), value...), jpegDecode)
		agree(t, "tail in the scan", "image/jpeg", append(append([]byte{}, plain.Bytes()[:len(plain.Bytes())-2]...), append([]byte(value), 0xff, 0xd9)...), jpegDecode)
	})

	t.Run("7", func(t *testing.T) {
		pic := image.NewNRGBA(image.Rect(0, 0, 5, 4))
		for i := range pic.Pix {
			pic.Pix[i] = uint8(i * 5)
		}
		var plain bytes.Buffer
		if err := png.Encode(&plain, pic); err != nil {
			t.Fatal(err)
		}
		head, rest := plain.Bytes()[:33], plain.Bytes()[33:]
		with := func(extra []byte) []byte { return append(append(append([]byte{}, head...), extra...), rest...) }
		agree(t, "plain", "image/png", plain.Bytes(), pngDecode)
		for _, kind := range []string{"iCCP", "gAMA", "cHRM", "sRGB", "sBIT", "pHYs", "cICP", "PLTE", "tRNS", "tEXt", "zTXt", "iTXt", "eXIf", "vpAg", "zzZz", "IHDR"} {
			agree(t, kind, "image/png", with(chunk(kind, []byte(value))), pngDecode)
		}
		agree(t, "tail", "image/png", append(append([]byte{}, plain.Bytes()...), value...), pngDecode)
		agree(t, "chunk after", "image/png", append(append([]byte{}, plain.Bytes()...), chunk("tEXt", []byte(value))...), pngDecode)
		var z bytes.Buffer
		w, _ := zlib.NewWriterLevel(&z, zlib.NoCompression)
		_, _ = w.Write(append(make([]byte, 4*(1+5*4)), value...))
		_ = w.Close()
		more := append(append(append([]byte{}, head...), chunk("IDAT", z.Bytes())...), chunk("IEND", nil)...)
		agree(t, "rows", "image/png", more, pngDecode)
	})

	t.Run("8", func(t *testing.T) {
		sample, _ := base64.StdEncoding.DecodeString("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==")
		frame := string(sample[12:])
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
		canvas := "\x38\x00\x00\x00\x00\x00\x00\x00\x00\x00"
		agree(t, "plain", "image/webp", sample, webpDecode)
		for i, b := range [][]byte{
			file(chunk("VP8X", canvas), chunk("ICCP", value), frame),
			file(chunk("VP8X", canvas+value), frame),
			file(chunk("VP8X", canvas), frame, chunk("EXIF", value)),
			file(chunk("VP8X", canvas), frame, chunk("XMP ", value)),
			file(chunk("VP8X", canvas), frame, chunk("zzzz", value)),
			file(frame, chunk("zzzz", value)),
			append(append([]byte{}, sample...), value...),
		} {
			agree(t, string(rune('a'+i)), "image/webp", b, webpDecode)
		}
	})
}

// near is true when two samples are further apart than slack.
func near(a, b uint8, slack int) bool {
	d := int(a) - int(b)
	return d < -slack || d > slack
}

func jpegDecode(r io.Reader) (image.Image, error) { return jpeg.Decode(r) }
func pngDecode(r io.Reader) (image.Image, error)  { return png.Decode(r) }
func webpDecode(r io.Reader) (image.Image, error) { return webp.Decode(r) }

func TestEmbedImageCost(t *testing.T) {
	e := setup(t)
	gray := func(w, h int) []byte {
		var b bytes.Buffer
		if err := png.Encode(&b, image.NewGray(image.Rect(0, 0, w, h))); err != nil {
			t.Fatal(err)
		}
		return b.Bytes()
	}
	scene := func(files map[string][]byte) string {
		var els []string
		for name := range files {
			els = append(els, `{"id":"`+name+`","type":"image","x":0,"y":0,"width":40,"height":40,"fileId":"`+name+`"}`)
		}
		id := e.newScene("Fotos", els...)
		for name, data := range files {
			e.want(e.do("PUT", "/api/scenes/"+id+"/files/"+name, admin, data, "Content-Type", "image/png"), 204)
		}
		return id
	}

	// Built once, however many ask and however many tokens there are.
	id := scene(map[string][]byte{"a": gray(300, 300), "b": gray(300, 200)})
	first, second := e.newEmbed(id), e.newEmbed(id)
	before := e.srv.embedDrawn.Load()
	var wait sync.WaitGroup
	for i := range 8 {
		wait.Add(1)
		go func() {
			defer wait.Done()
			token := first.Token
			if i%2 == 1 {
				token = second.Token
			}
			if res := e.do("GET", picture(token), "", nil); res.status != 200 {
				t.Errorf("status %d", res.status)
			}
		}()
	}
	wait.Wait()
	for range 5 {
		e.want(e.do("GET", picture(first.Token), "", nil), 200)
	}
	if n := e.srv.embedDrawn.Load() - before; n != 1 {
		t.Errorf("built %d times, want 1", n)
	}
	// A change is built again; revoking still takes effect with the picture kept.
	e.want(e.do("PUT", "/api/scenes/"+id+"/content", admin, map[string]any{"elements": raw(boxElement)}), 200)
	e.want(e.do("GET", picture(first.Token), "", nil), 200)
	e.want(e.do("GET", picture(first.Token), "", nil), 200)
	if n := e.srv.embedDrawn.Load() - before; n != 2 {
		t.Errorf("built %d times after a change, want 2", n)
	}
	e.want(e.do("DELETE", "/api/scenes/"+id+"/embeds/"+first.ID, admin, nil), 204)
	e.want(e.do("GET", picture(first.Token), "", nil), 404)
	e.want(e.do("GET", picture(second.Token), "", nil), 200)

	// What one picture may cost.
	files := map[string][]byte{}
	for i := range 9 {
		files[string(rune('a'+i))] = gray(2000, 2000)
	}
	over := e.newEmbed(scene(files))
	e.want(e.do("GET", picture(over.Token), "", nil), 413)
	// The refusal is remembered: asking again builds nothing, until the drawing changes.
	built := e.srv.embedDrawn.Load()
	for range 5 {
		e.want(e.do("GET", picture(over.Token), "", nil), 413)
	}
	if n := e.srv.embedDrawn.Load() - built; n != 0 {
		t.Errorf("a drawing already refused was built %d more times", n)
	}

	files = map[string][]byte{"big": gray(5000, 5000)}
	huge := e.newEmbed(scene(files))
	body := string(e.want(e.do("GET", picture(huge.Token), "", nil), 200).body)
	if strings.Contains(body, "base64") || !strings.Contains(body, `fill="#f0efed"`) {
		t.Errorf("an image over the bound: %.120s", body)
	}
}
