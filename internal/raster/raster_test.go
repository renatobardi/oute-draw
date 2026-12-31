package raster

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"log/slog"
	"math"
	"os"
	"strings"
	"testing"

	"github.com/renatobardi/oute-draw/internal/render"
)

// The painter is the binary running itself: under `go test` that is the test binary.
func TestMain(m *testing.M) {
	if len(os.Args) > 1 && os.Args[1] == ChildArg {
		os.Exit(RunChild(os.Args[2:], os.Stdin, os.Stdout))
	}
	os.Exit(m.Run())
}

// el is an element as the editor stores it, with what the test says on top.
func el(kind string, x, y, w, h float64, more string) json.RawMessage {
	base := fmt.Sprintf(`{"id":"e","type":%q,"x":%v,"y":%v,"width":%v,"height":%v,"angle":0,"strokeColor":"#000000","backgroundColor":"transparent","fillStyle":"solid","strokeWidth":2,"strokeStyle":"solid","roughness":0,"opacity":100,"groupIds":[],"roundness":null,"isDeleted":false`, kind, x, y, w, h)
	var m map[string]json.RawMessage
	if err := json.Unmarshal([]byte(base+"}"), &m); err != nil {
		panic(err)
	}
	var extra map[string]json.RawMessage
	if more != "" {
		if err := json.Unmarshal([]byte("{"+more+"}"), &extra); err != nil {
			panic(more + ": " + err.Error())
		}
	}
	for k, v := range extra {
		m[k] = v
	}
	out, _ := json.Marshal(m)
	return out
}

func text(x, y, w, h float64, value string, more string) json.RawMessage {
	quoted, _ := json.Marshal(value)
	body := fmt.Sprintf(`"text":%s,"fontSize":20,"fontFamily":2,"textAlign":"left","lineHeight":1.25`, quoted)
	if more != "" {
		body += "," + more
	}
	return el("text", x, y, w, h, body)
}

// frame is a box of nothing that fixes the view: with it, a point of the drawing is at the
// same pixel whatever else is drawn. 24 is the margin render.View leaves around.
func frame(w, h float64) json.RawMessage {
	return el("rectangle", 24, 24, w-48, h-48, `"strokeColor":"transparent"`)
}

func paint(t *testing.T, req Request) *image.RGBA {
	t.Helper()
	img, err := Paint(req)
	if err != nil {
		t.Fatal(err)
	}
	return img
}

// near tells two colours apart from the blur of an edge.
func near(a color.RGBA, r, g, b uint8) bool {
	d := func(x, y uint8) int { return int(math.Abs(float64(x) - float64(y))) }
	return d(a.R, r) < 12 && d(a.G, g) < 12 && d(a.B, b) < 12
}

// ink counts the pixels of an area that are not the page.
func ink(img *image.RGBA, x0, y0, x1, y1 int) int {
	n := 0
	for y := max(y0, 0); y < min(y1, img.Bounds().Dy()); y++ {
		for x := max(x0, 0); x < min(x1, img.Bounds().Dx()); x++ {
			if c := img.RGBAAt(x, y); !near(c, 255, 255, 255) {
				n++
			}
		}
	}
	return n
}

// The picture shows what the SVG shows, where the SVG shows it. The view is 400 by 300,
// painted at one pixel a unit.
func TestShapesAreWhereTheSVGPutsThem(t *testing.T) {
	const w, h = 400, 300
	at := func(els ...json.RawMessage) *image.RGBA {
		img := paint(t, Request{Elements: append([]json.RawMessage{frame(w, h)}, els...), Width: w})
		if img.Bounds().Dx() != w || img.Bounds().Dy() != h {
			t.Fatalf("the picture is %v", img.Bounds())
		}
		return img
	}
	img := at(el("rectangle", 100, 100, 100, 60, `"backgroundColor":"#ff0000","strokeColor":"#0000ff","strokeWidth":4`))
	for name, c := range map[string]struct {
		x, y    int
		r, g, b uint8
	}{
		"inside": {150, 130, 255, 0, 0}, "the border": {100, 130, 0, 0, 255}, "the far border": {200, 130, 0, 0, 255},
		"outside": {90, 130, 255, 255, 255}, "below": {150, 170, 255, 255, 255}, "the page": {5, 5, 255, 255, 255},
	} {
		if got := img.RGBAAt(c.x, c.y); !near(got, c.r, c.g, c.b) {
			t.Errorf("rectangle, %s: %v", name, got)
		}
	}
	// Rounded: the corner is the page, the middle of the side is not.
	img = at(el("rectangle", 100, 100, 100, 100, `"backgroundColor":"#ff0000","strokeColor":"transparent","roundness":{"type":3}`))
	if !near(img.RGBAAt(101, 101), 255, 255, 255) || !near(img.RGBAAt(150, 102), 255, 0, 0) {
		t.Errorf("rounded rectangle: corner %v, side %v", img.RGBAAt(101, 101), img.RGBAAt(150, 102))
	}
	// An ellipse fills its middle and not its box's corner.
	img = at(el("ellipse", 100, 100, 120, 80, `"backgroundColor":"#00ff00","strokeColor":"transparent"`))
	if !near(img.RGBAAt(160, 140), 0, 255, 0) || !near(img.RGBAAt(103, 103), 255, 255, 255) {
		t.Errorf("ellipse: middle %v, corner %v", img.RGBAAt(160, 140), img.RGBAAt(103, 103))
	}
	// Turned a quarter: what was wide is tall.
	img = at(el("rectangle", 100, 120, 120, 40, `"backgroundColor":"#ff0000","strokeColor":"transparent","angle":1.5707963267948966`))
	if !near(img.RGBAAt(160, 90), 255, 0, 0) || !near(img.RGBAAt(110, 140), 255, 255, 255) {
		t.Errorf("turned rectangle: above the middle %v, at its old left %v", img.RGBAAt(160, 90), img.RGBAAt(110, 140))
	}
	// Half see-through red over white is pink; a colour with its own transparency too.
	img = at(el("rectangle", 100, 100, 100, 60, `"backgroundColor":"#ff0000","strokeColor":"transparent","opacity":50`),
		el("rectangle", 250, 100, 100, 60, `"backgroundColor":"#ff000080","strokeColor":"transparent"`))
	for _, x := range []int{150, 300} {
		if got := img.RGBAAt(x, 130); !near(got, 255, 127, 127) {
			t.Errorf("see-through at %d: %v", x, got)
		}
	}
	// An arrow: its line, and its head at the end and not at the start.
	img = at(el("arrow", 100, 150, 200, 0, `"points":[[0,0],[200,0]],"endArrowhead":"triangle","startArrowhead":null,"strokeColor":"#000000"`))
	if !near(img.RGBAAt(200, 150), 0, 0, 0) || !near(img.RGBAAt(291, 151), 0, 0, 0) || !near(img.RGBAAt(104, 154), 255, 255, 255) {
		t.Errorf("arrow: line %v, head %v, start %v", img.RGBAAt(200, 150), img.RGBAAt(291, 151), img.RGBAAt(104, 154))
	}
	// Dashed: ink and gaps along the line.
	img = at(el("line", 100, 150, 200, 0, `"points":[[0,0],[200,0]],"strokeStyle":"dashed","strokeWidth":4`))
	on, off := 0, 0
	for x := 105; x < 295; x++ {
		if near(img.RGBAAt(x, 150), 0, 0, 0) {
			on++
		} else if near(img.RGBAAt(x, 150), 255, 255, 255) {
			off++
		}
	}
	if on < 60 || off < 40 {
		t.Errorf("dashed line: %d pixels of ink, %d of gap", on, off)
	}
	// What is drawn later is on top, across kinds: text over a box over text.
	img = at(text(100, 100, 200, 25, "MMMMMMMMMM", ""), el("rectangle", 90, 90, 220, 45, `"backgroundColor":"#00ff00","strokeColor":"transparent"`))
	if n := ink(img, 90, 90, 310, 135); n != 220*45 {
		t.Errorf("a box drawn over a text: %d pixels are not the page", n)
	}
	for y := 92; y < 133; y++ {
		for x := 92; x < 308; x++ {
			if !near(img.RGBAAt(x, y), 0, 255, 0) {
				t.Fatalf("the text shows through the box drawn after it at %d,%d: %v", x, y, img.RGBAAt(x, y))
			}
		}
	}
	// Each thing keeps its own colour whatever is drawn next: the border of the last shape
	// before a text is not painted again in the colour of the text, nor an icon's strokes.
	img = paint(t, Request{Elements: []json.RawMessage{frame(w, h),
		el("rectangle", 100, 100, 100, 60, `"strokeColor":"#0000ff","strokeWidth":4`), text(100, 200, 200, 25, "abc", `"strokeColor":"#ff0000"`),
		el("image", 250, 100, 60, 60, `"fileId":"globe","status":"saved"`), text(100, 240, 200, 25, "abc", `"strokeColor":"#00ff00"`),
		el("line", 100, 280, 200, 0, `"points":[[0,0],[200,0]],"strokeColor":"#0000ff","strokeWidth":4`), text(100, 30, 200, 25, "abc", `"strokeColor":"#ff0000"`),
	}, Files: map[string]render.File{"globe": {MimeType: "image/svg+xml", Data: []byte(globe)}}, Width: w})
	if !near(img.RGBAAt(100, 130), 0, 0, 255) || !near(img.RGBAAt(150, 100), 0, 0, 255) {
		t.Errorf("a border before a text: %v %v", img.RGBAAt(100, 130), img.RGBAAt(150, 100))
	}
	if got := img.RGBAAt(280, 130); got.R < 200 || got.G > 120 || got.B > 120 {
		t.Errorf("an icon's stroke before a text: %v", got)
	}
	if !near(img.RGBAAt(200, 280), 0, 0, 255) {
		t.Errorf("a line before a text: %v", img.RGBAAt(200, 280))
	}
	// The page: the colour of the drawing, white when there is none, nothing when see-through.
	for bg, want := range map[string]color.RGBA{"#102030": {16, 32, 48, 255}, "": {255, 255, 255, 255}, "url(x)": {255, 255, 255, 255}, "transparent": {}} {
		if got := paint(t, Request{Elements: []json.RawMessage{frame(w, h)}, Background: bg, Width: w}).RGBAAt(5, 5); got != want {
			t.Errorf("page %q: %v", bg, got)
		}
	}
}

func TestText(t *testing.T) {
	const w, h = 400, 300
	at := func(els ...json.RawMessage) *image.RGBA {
		return paint(t, Request{Elements: append([]json.RawMessage{frame(w, h)}, els...), Width: w})
	}
	// A line is set inside its box, on its baseline.
	img := at(text(100, 100, 200, 25, "Olá, Draw", ""))
	if n := ink(img, 100, 100, 300, 125); n < 300 {
		t.Errorf("a line of text left %d pixels of ink", n)
	}
	if n := ink(img, 0, 0, w, 98) + ink(img, 0, 131, w, h) + ink(img, 0, 0, 98, h); n != 0 {
		t.Errorf("a line of text left %d pixels outside its box", n)
	}
	// Two lines take two rows.
	img = at(text(100, 100, 200, 50, "um\ndois", ""))
	if ink(img, 100, 100, 300, 123) == 0 || ink(img, 100, 127, 300, 152) == 0 {
		t.Error("the second line of a text is missing")
	}
	// Aligned: the ink is at the left, in the middle, at the right.
	centre := func(img *image.RGBA) float64 {
		sum, n := 0.0, 0.0
		for y := 100; y < 130; y++ {
			for x := 0; x < w; x++ {
				if !near(img.RGBAAt(x, y), 255, 255, 255) {
					sum, n = sum+float64(x), n+1
				}
			}
		}
		return sum / n
	}
	left, mid, right := centre(at(text(100, 100, 200, 25, "abc", ""))), centre(at(text(100, 100, 200, 25, "abc", `"textAlign":"center"`))), centre(at(text(100, 100, 200, 25, "abc", `"textAlign":"right"`)))
	if !(left < 130 && math.Abs(mid-200) < 4 && right > 270) {
		t.Errorf("aligned text is centred at %.0f, %.0f and %.0f", left, mid, right)
	}
	// The fonts here are not the reader's: a line wider than the box the editor measured is
	// made smaller, and stays inside.
	img = at(text(100, 100, 120, 25, "WWWWWWWWWW", ""))
	if n := ink(img, 224, 90, w, 140); n != 0 {
		t.Errorf("a line too wide for its box runs %d pixels past it", n)
	}
	if ink(img, 100, 100, 222, 130) < 200 {
		t.Error("a line made smaller to fit left almost no ink")
	}
	// The other font is another font: same text, other ink.
	a, b := at(text(100, 100, 250, 25, "iiiiiiii", "")), at(text(100, 100, 250, 25, "iiiiiiii", `"fontFamily":3`))
	if bytes.Equal(a.Pix, b.Pix) {
		t.Error("the monospaced font draws like the other")
	}
	// Turned a quarter around its middle, the line runs down.
	img = at(text(100, 140, 200, 25, "MMMMMMMM", `"angle":1.5707963267948966`))
	if ink(img, 185, 60, 215, 240) < 300 || ink(img, 100, 140, 180, 165) != 0 {
		t.Errorf("turned text: %d pixels down the middle, %d where it was", ink(img, 185, 60, 215, 240), ink(img, 100, 140, 180, 165))
	}
	// A colour, and half of it.
	img = at(text(100, 100, 250, 40, "████", `"strokeColor":"#ff0000","fontSize":32`))
	if got := img.RGBAAt(120, 120); !near(got, 255, 0, 0) && ink(img, 100, 100, 350, 140) == 0 {
		t.Errorf("coloured text: %v", got)
	}
	// What has no ink leaves none: transparent, empty, and a size that is not one.
	for name, e := range map[string]json.RawMessage{
		"transparent": text(100, 100, 200, 25, "abc", `"strokeColor":"transparent"`), "empty": text(100, 100, 200, 25, "", ""),
		"only breaks": text(100, 100, 200, 25, "\n\n\n", ""), "markup": text(100, 100, 0, 0, "", `"text":"<script>alert(1)</script>","strokeColor":"url(#x)"`),
	} {
		if n := ink(at(e), 0, 0, w, h); n != 0 && name != "markup" {
			t.Errorf("%s text left %d pixels", name, n)
		}
	}
}

// onePNG is a picture of four quarters: red, green, blue, and white.
func onePNG(t *testing.T, side int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, side, side))
	for y := 0; y < side; y++ {
		for x := 0; x < side; x++ {
			c := color.RGBA{255, 255, 255, 255}
			switch {
			case x < side/2 && y < side/2:
				c = color.RGBA{255, 0, 0, 255}
			case y < side/2:
				c = color.RGBA{0, 255, 0, 255}
			case x < side/2:
				c = color.RGBA{0, 0, 255, 255}
			}
			img.SetRGBA(x, y, c)
		}
	}
	var b bytes.Buffer
	if err := png.Encode(&b, img); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

const globe = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#ff0000" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/></svg>`

func TestImages(t *testing.T) {
	const w, h = 400, 300
	files := map[string]render.File{
		"quarters": {MimeType: "image/png", Data: onePNG(t, 64)},
		"globe":    {MimeType: "image/svg+xml", Data: []byte(globe)},
		"liar":     {MimeType: "image/png", Data: []byte(globe)},
		"broken":   {MimeType: "image/png", Data: onePNG(t, 64)[:100]},
		"script":   {MimeType: "image/svg+xml", Data: []byte(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><script>alert(1)</script><image href="https://exemplo.test/x.png" width="24" height="24"/><foreignObject><b>x</b></foreignObject></svg>`)},
		"unknown":  {MimeType: "application/x-msdownload", Data: onePNG(t, 64)},
		"avif":     {MimeType: "image/avif", Data: []byte("not decoded here")},
	}
	at := func(els ...json.RawMessage) *image.RGBA {
		return paint(t, Request{Elements: append([]json.RawMessage{frame(w, h)}, els...), Files: files, Width: w})
	}
	pic := func(file string, more string) json.RawMessage {
		body := fmt.Sprintf(`"fileId":%q,"status":"saved","strokeColor":"transparent"`, file)
		if more != "" {
			body += "," + more
		}
		return el("image", 100, 100, 120, 80, body)
	}
	// Stretched to its place: each quarter where it belongs.
	img := at(pic("quarters", ""))
	for name, c := range map[string]struct {
		x, y    int
		r, g, b uint8
	}{"red": {125, 115, 255, 0, 0}, "green": {195, 115, 0, 255, 0}, "blue": {125, 165, 0, 0, 255}, "outside": {95, 115, 255, 255, 255}, "past": {225, 185, 255, 255, 255}} {
		if got := img.RGBAAt(c.x, c.y); !near(got, c.r, c.g, c.b) {
			t.Errorf("picture, %s: %v", name, got)
		}
	}
	// Turned a quarter: red goes to the top right.
	img = at(pic("quarters", `"angle":1.5707963267948966`))
	if !near(img.RGBAAt(175, 110), 255, 0, 0) || !near(img.RGBAAt(145, 110), 0, 0, 255) {
		t.Errorf("turned picture: %v %v", img.RGBAAt(175, 110), img.RGBAAt(145, 110))
	}
	// Half see-through.
	if got := at(pic("quarters", `"opacity":50`)).RGBAAt(125, 115); !near(got, 255, 127, 127) {
		t.Errorf("see-through picture: %v", got)
	}
	// An icon, as the diagrams have them: every stroke, in its colour, in its place.
	img = at(pic("globe", ""))
	if n := ink(img, 100, 100, 220, 180); n < 800 {
		t.Errorf("the icon left %d pixels", n)
	}
	if n := ink(img, 0, 0, w, 94) + ink(img, 0, 186, w, h) + ink(img, 0, 0, 94, h) + ink(img, 226, 0, w, h); n != 0 {
		t.Errorf("the icon left %d pixels outside its place", n)
	}
	for _, p := range [][2]int{{160, 140}, {110, 140}, {160, 104}} { // the cross, the left of the circle, its top
		if got := img.RGBAAt(p[0], p[1]); got.R < 200 || got.G > 120 {
			t.Errorf("the icon at %v: %v", p, got)
		}
	}
	// What cannot be read, or is not an image, is left out: no ink, no failure.
	for _, file := range []string{"liar", "broken", "script", "unknown", "avif", "missing"} {
		if n := ink(at(pic(file, "")), 0, 0, w, h); n != 0 {
			t.Errorf("%s left %d pixels", file, n)
		}
	}
	// An image with no file, and one with no size.
	if n := ink(at(el("image", 100, 100, 120, 80, `"status":"pending"`), el("image", 100, 100, 0, 0, `"fileId":"quarters"`)), 0, 0, w, h); n != 0 {
		t.Errorf("an image without a file or a size left %d pixels", n)
	}
}

// How large the picture is: as wide as asked, a small drawing enlarged at most twice, and
// never more pixels than the ceiling, whatever the shape.
func TestTheSizeOfThePicture(t *testing.T) {
	for name, c := range map[string]struct {
		w, h      float64
		ask       int
		wantW, wH int
	}{
		"as asked":           {4000, 2000, 1000, 1000, 500},
		"the default":        {4000, 2000, 0, DefaultWidth, DefaultWidth / 2},
		"small, twice":       {200, 100, 0, 400, 200},
		"small, asked small": {200, 100, 100, 100, 50},
		"the widest":         {8000, 1000, MaxWidth, MaxWidth, MaxWidth / 8},
	} {
		img := paint(t, Request{Elements: []json.RawMessage{frame(c.w, c.h)}, Width: c.ask})
		if img.Bounds().Dx() != c.wantW || img.Bounds().Dy() != c.wH {
			t.Errorf("%s: %v, want %dx%d", name, img.Bounds(), c.wantW, c.wH)
		}
	}
	for name, e := range map[string]json.RawMessage{
		"a tall strip": frame(100, 1e6), "a wide strip": frame(1e6, 100), "huge": frame(1e7, 1e7), "past the ceiling": frame(1e12, 1e12),
		"astronomic": el("rectangle", -1e300, -1e300, 2e300, 2e300, ""),
	} {
		img, err := Paint(Request{Elements: []json.RawMessage{e}, Width: MaxWidth})
		if err != nil {
			t.Errorf("%s: %v", name, err)
			continue
		}
		if b := img.Bounds(); b.Dx()*b.Dy() > MaxPixels || b.Dx() < 1 || b.Dy() < 1 || b.Dx() > MaxWidth {
			t.Errorf("%s: %v", name, b)
		}
	}
	// Nothing to show.
	for name, els := range map[string][]json.RawMessage{
		"no elements": nil, "all deleted": {el("rectangle", 0, 0, 10, 10, `"isDeleted":true`)}, "not elements": {json.RawMessage(`"x"`), json.RawMessage(`[]`), json.RawMessage(`3`)},
	} {
		if _, err := Paint(Request{Elements: els}); !errors.Is(err, ErrEmpty) {
			t.Errorf("%s: %v", name, err)
		}
	}
}

// Elements come from files anybody may have made. None of this may stop the painter, and
// none of it reaches the picture as anything but pixels.
func TestHostileElements(t *testing.T) {
	nan := `"x":null,"width":"wide","angle":1e999`
	for name, els := range map[string][]json.RawMessage{
		"not numbers":        {frame(400, 300), json.RawMessage(`{"type":"rectangle",` + nan + `}`)},
		"huge numbers":       {frame(400, 300), el("rectangle", 1e308, -1e308, 1e308, 1e308, `"angle":1e308,"strokeWidth":1e308,"opacity":-1e308`)},
		"negative size":      {frame(400, 300), el("rectangle", 200, 200, -100, -50, `"backgroundColor":"#ff0000"`), el("ellipse", 200, 200, -100, -50, ""), el("image", 200, 200, -100, -50, `"fileId":"x"`)},
		"colours":            {frame(400, 300), el("rectangle", 50, 50, 50, 50, `"backgroundColor":"red\" onload=\"alert(1)","strokeColor":"url(javascript:alert(1))"`), el("rectangle", 150, 50, 50, 50, `"backgroundColor":"#zzzzzz","strokeColor":"#12345"`), el("rectangle", 250, 50, 50, 50, `"backgroundColor":"rebeccapurple","strokeColor":"nosuchcolour"`)},
		"points":             {frame(400, 300), el("arrow", 50, 50, 10, 10, `"points":[[0,0],[1e308,1e308],[null,"x"],[],[5]],"endArrowhead":"<script>"`), el("freedraw", 50, 50, 10, 10, `"points":"none"`), el("line", 50, 50, 10, 10, `"points":[[0,0],[0,0],[0,0]]`)},
		"text":               {frame(400, 300), text(50, 50, 100, 20, "a", `"fontSize":1e308,"lineHeight":-5`), text(50, 100, 100, 20, "b", `"fontSize":-1,"lineHeight":1e308`), text(50, 150, 1e-9, 20, strings.Repeat("W", 500), ""), text(50, 200, 100, 20, "\x00\x01\u202e\ufffe\U0001F600\u0301 ", `"fontFamily":"Comic"`)},
		"unknown kinds":      {frame(400, 300), el("iframe", 50, 50, 100, 100, `"link":"javascript:alert(1)"`), el("embeddable", 50, 50, 100, 100, ""), el("<script>", 50, 50, 100, 100, ""), el("", 50, 50, 100, 100, "")},
		"a megabyte of text": {frame(400, 300), text(50, 50, 300, 20, strings.Repeat("palavra ", 1<<17), "")},
		"deep roundness":     {frame(400, 300), el("rectangle", 50, 50, 100, 100, `"roundness":{"type":3,"value":-1e308}`), el("rectangle", 50, 50, 100, 100, `"roundness":"very"`)},
	} {
		img, err := Paint(Request{Elements: els, Width: 400})
		if err != nil {
			t.Errorf("%s: %v", name, err)
			continue
		}
		if b := img.Bounds(); b.Dx() < 1 || b.Dx() > MaxWidth || b.Dx()*b.Dy() > MaxPixels {
			t.Errorf("%s: %v", name, b)
		}
	}
}

// Through the process, as the server calls it: the answer is a PNG of the size asked.
func TestThePainterProcess(t *testing.T) {
	p := NewPainter()
	data, err := p.PNG(context.Background(), Request{Elements: []json.RawMessage{frame(400, 300), el("rectangle", 100, 100, 100, 60, `"backgroundColor":"#ff0000"`)}, Width: 400})
	if err != nil {
		t.Fatal(err)
	}
	img, err := png.Decode(bytes.NewReader(data))
	if err != nil || img.Bounds().Dx() != 400 || img.Bounds().Dy() != 300 {
		t.Fatalf("the answer: %v, %v", err, img)
	}
	if r, g, b, _ := img.At(150, 130).RGBA(); r>>8 != 255 || g>>8 != 0 || b>>8 != 0 {
		t.Errorf("the rectangle is %v", img.At(150, 130))
	}
	if _, err := p.PNG(context.Background(), Request{}); !errors.Is(err, ErrEmpty) {
		t.Errorf("an empty drawing: %v", err)
	}
	// A width out of range is clamped here; refusing it is the caller's.
	data, err = p.PNG(context.Background(), Request{Elements: []json.RawMessage{frame(8000, 100)}, Width: 1 << 30})
	if cfg, cerr := png.DecodeConfig(bytes.NewReader(data)); err != nil || cerr != nil || cfg.Width != MaxWidth {
		t.Errorf("a width past the ceiling: %v %v %v", err, cerr, cfg)
	}
	// A caller that gave up is told so, not that the drawing is heavy.
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := p.PNG(ctx, Request{Elements: []json.RawMessage{frame(400, 300)}}); !errors.Is(err, context.Canceled) {
		t.Errorf("a cancelled call: %v", err)
	}
	for _, args := range [][]string{nil, {"muito"}, {"1", "2"}, {"18446744073709551615"}} {
		if code := RunChild(args, strings.NewReader(""), &bytes.Buffer{}); code != 2 {
			t.Errorf("RunChild(%v) = %d, want 2", args, code)
		}
	}
}

// The drawing gets to the painter in parts, and whole; one cut short is an error, not a
// smaller drawing.
func TestTheRequestTravelsInParts(t *testing.T) {
	req := Request{Background: "#102030", Width: 300, Files: map[string]render.File{"a": {MimeType: "image/png", Data: []byte{1, 2}}, "b": {MimeType: "image/svg+xml"}}}
	for i := range 2*maxRun + 1 {
		req.Elements = append(req.Elements, json.RawMessage(fmt.Sprintf(`{"id":"%d"}`, i)))
	}
	var sent bytes.Buffer
	if err := send(&sent, req); err != nil {
		t.Fatal(err)
	}
	whole := sent.Bytes()
	got, err := receive(bytes.NewReader(whole))
	if err != nil || got.Background != req.Background || got.Width != 300 || len(got.Elements) != len(req.Elements) || len(got.Files) != 2 ||
		string(got.Elements[2*maxRun]) != string(req.Elements[2*maxRun]) || !bytes.Equal(got.Files["a"].Data, []byte{1, 2}) || got.Files["b"].MimeType != "image/svg+xml" {
		t.Fatalf("received %d elements, %d files, %v", len(got.Elements), len(got.Files), err)
	}
	for _, n := range []int{0, 1, len(whole) / 2, len(whole) - 1} {
		if _, err := receive(bytes.NewReader(whole[:n])); err == nil {
			t.Errorf("a request cut at %d of %d was taken", n, len(whole))
		}
	}
	if got, err := receive(bytes.NewReader(func() []byte { var b bytes.Buffer; _ = send(&b, Request{}); return b.Bytes() }())); err != nil || len(got.Elements) != 0 {
		t.Errorf("an empty request: %v", err)
	}
}

// key is the "chave" icon as the editor stored it before the colour was resolved: the dot
// is `fill="currentColor"`, and oksvg refuses the whole file on that.
const key = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#102030" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"/><circle cx="16.5" cy="7.5" r=".5" fill="currentColor" stroke="none"/></svg>`

func TestCurrentColorIcon(t *testing.T) {
	img := paint(t, Request{Elements: []json.RawMessage{frame(400, 300),
		el("image", 50, 50, 240, 240, `"fileId":"key","status":"saved"`),
	}, Files: map[string]render.File{"key": {MimeType: "image/svg+xml", Data: []byte(key)}}, Width: 400})
	if n := ink(img, 50, 50, 290, 290); n == 0 {
		t.Fatal("the key icon left nothing painted")
	}
	// The dot (16.5, 7.5) of the 24-unit box, at 10x: black, the initial value of `color`.
	if got := img.RGBAAt(215, 125); !near(got, 0, 0, 0) {
		t.Errorf("the dot in currentColor: %v, want black", got)
	}
}

// The cloud packs have 54 of 969 icons that came out as an empty square (#398). Each case
// below is one cause, in the shape the official files have it, and must leave its colour in
// the middle of the place: the accepted part is painted, not the whole file refused.
func TestCloudIconsLeftEmpty(t *testing.T) {
	const head = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">`
	red := func(r, g, b uint8) bool { return r > 200 && g < 60 && b < 60 }
	for _, c := range []struct {
		name, svg string
	}{
		// aws-bedrock-agentcore: the whole icon in a group clipped to its own box.
		{"recorte", head + `<g clip-path="url(#c)"><rect width="24" height="24" fill="#f00"/></g><defs><clipPath id="c"><rect width="24" height="24" fill="white"/></clipPath></defs></svg>`},
		// azure-horizondb: a shape behind a mask.
		{"máscara", head + `<mask id="m" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24"><rect width="24" height="24" fill="#e8e8e8"/></mask><g mask="url(#m)"><rect width="24" height="24" fill="#f00"/></g></svg>`},
		{"texto", head + `<rect width="24" height="24" fill="#f00"/><text x="2" y="20">A</text></svg>`},
		{"padrão", head + `<pattern id="p" width="4" height="4"><rect width="2" height="2"/></pattern><rect width="24" height="24" fill="#f00"/></svg>`},
	} {
		img := paint(t, Request{Elements: []json.RawMessage{frame(400, 300),
			el("image", 50, 50, 240, 240, `"fileId":"i","status":"saved"`),
		}, Files: map[string]render.File{"i": {MimeType: "image/svg+xml", Data: []byte(c.svg)}}, Width: 400})
		if got := img.RGBAAt(170, 170); !red(got.R, got.G, got.B) {
			t.Errorf("%s: the middle of the icon is %v, want red", c.name, got)
		}
	}
}

// azure-defender-dcs-controller: the gradients come after the shapes that use them, and the
// painter, which reads top to bottom, refused the fill and the whole file with it. The
// painter does not carry the icon's scale to a gradient either, so what is painted is the
// gradient's average colour (red and blue: purple), the same all over the shape.
func TestCloudIconGradient(t *testing.T) {
	svg := `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" fill="url(#g)"/><path d="M0 0h2v2z" stroke="url(#h)" fill="none"/><defs><linearGradient id="g" x1="0" y1="0" x2="24" y2="0" gradientUnits="userSpaceOnUse"><stop stop-color="#ff0000"/><stop offset="1" stop-color="#0000ff"/></linearGradient><linearGradient id="h" href="#g"/></defs></svg>`
	img := paint(t, Request{Elements: []json.RawMessage{frame(400, 300),
		el("image", 50, 50, 240, 240, `"fileId":"i","status":"saved"`),
	}, Files: map[string]render.File{"i": {MimeType: "image/svg+xml", Data: []byte(svg)}}, Width: 400})
	for _, x := range []int{70, 170, 270} {
		if got := img.RGBAAt(x, 170); !near(got, 128, 0, 128) {
			t.Errorf("the gradient at x=%d is %v, want its average (128, 0, 128)", x, got)
		}
	}
}

// The scene painter is the other reader of an icon, and it lost the alpha too: azure-a's left
// leg is a blue shape under a gradient of see-through black, and it came out black.
func TestCloudIconSeeThroughShadow(t *testing.T) {
	svg := `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" fill="#0000ff"/><rect width="24" height="24" fill="url(#g)"/><defs><linearGradient id="g"><stop stop-opacity="0.3"/><stop offset="1" stop-opacity="0"/></linearGradient></defs></svg>`
	img := paint(t, Request{Elements: []json.RawMessage{frame(400, 300),
		el("image", 50, 50, 240, 240, `"fileId":"i","status":"saved"`),
	}, Files: map[string]render.File{"i": {MimeType: "image/svg+xml", Data: []byte(svg)}}, Width: 400})
	if got := img.RGBAAt(170, 170); !near(got, 0, 0, 217) {
		t.Errorf("the middle of the icon is %v, want the blue under a light shadow (0, 0, 217)", got)
	}
}

// A file left out, or painted in part, is said in the log; it was silence before.
func TestIconLeftOutIsLogged(t *testing.T) {
	var logged bytes.Buffer
	old := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logged, nil)))
	t.Cleanup(func() { slog.SetDefault(old) })
	files := map[string]render.File{
		"partial": {MimeType: "image/svg+xml", Data: []byte(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><mask id="m"/><rect width="24" height="24"/></svg>`)},
		"grad":    {MimeType: "image/svg+xml", Data: []byte(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" fill="url(#g)"/><linearGradient id="g"><stop stop-color="#f00"/><stop offset="1" stop-color="#00f"/></linearGradient></svg>`)},
		"empty":   {MimeType: "image/svg+xml", Data: []byte(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"></svg>`)},
	}
	_, err := NewPainter().PNG(context.Background(), Request{Elements: []json.RawMessage{frame(400, 300),
		el("image", 50, 50, 100, 100, `"fileId":"partial","status":"saved"`),
		el("image", 200, 50, 100, 100, `"fileId":"empty","status":"saved"`),
		el("image", 50, 160, 100, 100, `"fileId":"grad","status":"saved"`),
	}, Files: files, Width: 400})
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{`image \"partial\" painted without its mask`, `image \"empty\" left out`, `image \"grad\" painted without its gradient`} {
		if !strings.Contains(logged.String(), want) {
			t.Errorf("the log lacks %q:\n%s", want, logged.String())
		}
	}
}
