package render

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"encoding/xml"
	"errors"
	stdimage "image"
	stdcolor "image/color"
	"image/gif"
	"image/jpeg"
	"image/png"
	"io"
	"strings"
	"testing"
)

func public(t *testing.T, files map[string]File, elements ...string) (string, error) {
	t.Helper()
	raw := make([]json.RawMessage, len(elements))
	for i, e := range elements {
		raw[i] = json.RawMessage(e)
	}
	types := map[string]string{}
	for id, f := range files {
		types[id] = f.MimeType
	}
	out, err := Public(Shows(Elements(raw), types), files, "")
	if err != nil {
		return "", err
	}
	dec := xml.NewDecoder(strings.NewReader(out))
	for {
		if _, err := dec.Token(); errors.Is(err, io.EOF) {
			return out, nil
		} else if err != nil {
			t.Fatalf("not well-formed XML: %v\n%s", err, out)
		}
	}
}

const secret = "SEGREDO"

func square() stdimage.Image {
	img := stdimage.NewPaletted(stdimage.Rect(0, 0, 4, 4), stdcolor.Palette{stdcolor.White, stdcolor.Black})
	img.Set(1, 1, stdcolor.Black)
	return img
}

// samples are images that carry text the editor never shows.
func samples(t *testing.T) map[string]File {
	t.Helper()
	var p, j, g bytes.Buffer
	if err := errors.Join(png.Encode(&p, square()), jpeg.Encode(&j, square(), nil), gif.Encode(&g, square(), nil)); err != nil {
		t.Fatal(err)
	}
	// PNG: a text chunk before the end and a tail after it.
	head, end := p.Bytes()[:p.Len()-12], p.Bytes()[p.Len()-12:]
	withPNG := append(append(append([]byte{}, head...), []byte("\x00\x00\x00\x07tEXt"+secret+"0000")...), end...)
	withPNG = append(withPNG, secret...)
	// JPEG: a comment, an EXIF block that turns the picture and a second picture after the end.
	exif := append([]byte("Exif\x00\x00"), onlyOrientation(6)...)
	exif = append(exif, secret...)
	withJPEG := append([]byte{0xff, 0xd8, 0xff, 0xfe, 0, 9}, secret...)
	withJPEG = append(append(withJPEG, 0xff, 0xe1, 0, byte(len(exif)+2)), exif...)
	withJPEG = append(append(withJPEG, j.Bytes()[2:]...), secret...)
	// GIF: a comment after the frame.
	withGIF := append(append([]byte{}, g.Bytes()[:g.Len()-1]...), append([]byte("!\xfe\x07"+secret+"\x00"), 0x3b)...)
	webp := []byte("RIFF\x00\x00\x00\x00WEBPVP8 \x04\x00\x00\x00abcdEXIF\x07\x00\x00\x00" + secret + "\x00")
	webp[4] = byte(len(webp) - 8)
	return map[string]File{
		"png": {"image/png", withPNG}, "jpeg": {"image/jpeg", withJPEG},
		"gif": {"image/gif", withGIF}, "webp": {"image/webp", webp},
	}
}

func TestCleanImage(t *testing.T) {
	for name, f := range samples(t) {
		if !bytes.Contains(f.Data, []byte(secret)) {
			t.Fatalf("%s: the sample carries nothing", name)
		}
		out, ok := cleanImage(f.MimeType, f.Data)
		if !ok {
			t.Fatalf("%s: refused", name)
		}
		if bytes.Contains(out, []byte(secret)) {
			t.Errorf("%s: kept %q", name, out)
		}
		if name == "webp" {
			continue // not a picture the standard library reads
		}
		if _, _, err := stdimage.Decode(bytes.NewReader(out)); err != nil {
			t.Errorf("%s: no longer opens: %v", name, err)
		}
		if name == "jpeg" && !bytes.Contains(out, onlyOrientation(6)) {
			t.Error("jpeg: lost the rotation")
		}
	}
	// Cut short or of another type, a file is refused rather than passed through.
	for name, f := range samples(t) {
		if _, ok := cleanImage(f.MimeType, f.Data[:14]); ok {
			t.Errorf("%s: accepted a cut file", name)
		}
	}
	if _, ok := cleanImage("image/svg+xml", []byte("<svg/>")); ok {
		t.Error("svg accepted")
	}
}

func imageEl(id, file, extra string) string {
	return `{"id":"` + id + `","type":"image","x":0,"y":0,"width":40,"height":40,"fileId":"` + file + `"` + extra + `}`
}

func TestPublicShowsWhatTheEditorShows(t *testing.T) {
	files := samples(t)
	files["vector"] = File{"image/svg+xml", []byte("<svg><!--" + secret + "--></svg>")}
	data := func(id string) string { return base64.StdEncoding.EncodeToString(files[id].Data) }
	frame := `{"id":"s","type":"frame","x":0,"y":0,"width":200,"height":100}`
	text := func(id, extra string) string {
		return `{"id":"` + id + `","type":"text","width":20,"height":10,"text":"` + id + `","strokeColor":"#000000",` + extra + `}`
	}
	for name, tc := range map[string]struct {
		element string
		shown   bool
		box     bool
	}{
		"cropped image":      {imageEl("i", "png", `,"crop":{"x":0,"y":0,"width":2,"height":2,"naturalWidth":4,"naturalHeight":4}`), false, true},
		"svg image":          {imageEl("i", "vector", ""), false, true},
		"image over a slide": {imageEl("i", "png", `,"frameId":"s","x":180`), false, true},
		"transparent image":  {imageEl("i", "png", `,"opacity":0`), false, false},
		"grouped off slide":  {imageEl("i", "png", `,"frameId":"s","x":500,"groupIds":["g"]`), false, false},
		"transparent text":   {text("t", `"opacity":0`), false, false},
		"clear ink":          {`{"id":"t","type":"text","width":20,"height":10,"text":"t","strokeColor":"#00000000"}`, false, false},
		"grouped text off":   {text("t", `"x":500,"frameId":"s","groupIds":["g"]`), false, false},
		"text over a slide":  {text("t", `"x":190,"frameId":"s"`), false, false},
	} {
		out, err := public(t, files, frame, tc.element)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if strings.Contains(out, "data:") || strings.Contains(out, "<text") {
			t.Errorf("%s: content in the picture: %s", name, out)
		}
		if got := strings.Contains(out, `fill="#f0efed"`); got != tc.box {
			t.Errorf("%s: empty box = %v, want %v", name, got, tc.box)
		}
	}

	// The editor cuts only what overlaps the slide: what is wholly outside stays.
	beside, err := public(t, files, frame, text("fora", `"x":500,"frameId":"s"`))
	if err != nil {
		t.Fatal(err)
	}
	has(t, beside, ">fora</tspan>")

	// What is inside the slide shows, and a shape over its edge is cut there.
	out, err := public(t, files, imageEl("i", "png", `,"frameId":"s"`), text("dentro", `"frameId":"s"`),
		`{"id":"r","type":"rectangle","x":180,"y":10,"width":100,"height":20,"frameId":"s"}`, frame)
	if err != nil {
		t.Fatal(err)
	}
	clean, _ := cleanImage("image/png", files["png"].Data)
	has(t, out, ">dentro</tspan>", base64.StdEncoding.EncodeToString(clean), `<clipPath id="c0"><rect x="0" y="0" width="200" height="100"/></clipPath>`,
		`clip-path="url(#c0)"`, `width="248"`)
	if strings.Contains(out, data("png")) {
		t.Error("the stored file went out as it is")
	}
}

func TestPublicCost(t *testing.T) {
	files := samples(t)
	// An image used many times is written once.
	var many []string
	for range 100 {
		many = append(many, imageEl("i", "png", ""))
	}
	out, err := public(t, files, many...)
	if err != nil {
		t.Fatal(err)
	}
	if n := strings.Count(out, "data:"); n != 1 || strings.Count(out, `<use href="#f0"`) != 100 {
		t.Fatalf("data written %d times", n)
	}

	text := func(value string) string {
		v, _ := json.Marshal(value)
		return `{"id":"t","type":"text","width":1,"height":1,"text":` + string(v) + `}`
	}
	path := `{"id":"l","type":"line","points":[` + strings.Repeat("[0,0],", maxPublicPoints) + `[1,1]]}`
	// Each shape is small; together they pass the size of the answer.
	box := `{"id":"r","type":"rectangle","x":123456789.12,"y":123456789.12,"width":123456789.12,"height":123456789.12,"strokeStyle":"dashed"}`
	boxes := strings.Split(strings.Repeat(box+"\n", maxPublicBytes/150), "\n")
	for name, elements := range map[string][]string{
		"lines":  {text(strings.Repeat("\n", maxPublicLines))},
		"text":   {text(strings.Repeat("a", maxPublicText+1))},
		"points": {path},
		"bytes":  boxes[:len(boxes)-1],
	} {
		if _, err := public(t, nil, elements...); !errors.Is(err, ErrTooLarge) {
			t.Errorf("%s: err = %v, want ErrTooLarge", name, err)
		}
	}
	// A number as large as a float gets does not make a long answer.
	if got := n(1e308); got != "1000000000" {
		t.Errorf("n = %q", got)
	}
}
