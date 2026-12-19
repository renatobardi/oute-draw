package render

import (
	"bytes"
	"compress/zlib"
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"hash/crc32"
	stdimage "image"
	stdcolor "image/color"
	"image/gif"
	"image/jpeg"
	"image/png"
	"math"
	"strings"
	"testing"
	"time"

	"golang.org/x/image/font"
	"golang.org/x/image/font/gofont/gobold"
	"golang.org/x/image/font/gofont/gobolditalic"
	"golang.org/x/image/font/gofont/goitalic"
	"golang.org/x/image/font/gofont/gomedium"
	"golang.org/x/image/font/gofont/gomono"
	"golang.org/x/image/font/gofont/gomonobold"
	"golang.org/x/image/font/gofont/gomonoitalic"
	"golang.org/x/image/font/gofont/goregular"
	"golang.org/x/image/font/sfnt"
	fx "golang.org/x/image/math/fixed"
)

func decoded(t *testing.T, data []byte) stdimage.Image {
	t.Helper()
	img, err := png.Decode(bytes.NewReader(data))
	if err != nil {
		t.Fatalf("not a picture: %v", err)
	}
	return img
}

func TestCleanImage(t *testing.T) {
	for name, f := range samples(t) {
		if !bytes.Contains(f.Data, []byte(secret)) {
			t.Fatalf("%s: the sample carries nothing", name)
		}
		out, ok := cleanImage(f.MimeType, f.Data)
		if name == "webp" {
			if ok {
				t.Errorf("%s: accepted", name)
			}
			continue
		}
		if bytes.Contains(out, []byte(secret)) {
			t.Errorf("%s: kept %q", name, out)
		}
		if ok {
			decoded(t, out)
		}
	}
	// Cut short or of another type, a file is refused rather than passed through.
	for name, f := range samples(t) {
		if _, ok := cleanImage(f.MimeType, f.Data[:14]); ok {
			t.Errorf("%s: accepted a cut file", name)
		}
	}
	for _, mime := range []string{"image/svg+xml", "image/bmp", "image/avif"} {
		if _, ok := cleanImage(mime, []byte("<svg/>")); ok {
			t.Errorf("%s accepted", mime)
		}
	}
	// A file that is not what it says it is.
	var p bytes.Buffer
	_ = png.Encode(&p, square())
	if _, ok := cleanImage("image/jpeg", p.Bytes()); ok {
		t.Error("a png passed for a jpeg")
	}
}

func TestCleanImageFormats(t *testing.T) {
	for name, b64 := range map[string]string{
		"lossless": "UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==",
		"lossy":    "UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA",
	} {
		data, _ := base64.StdEncoding.DecodeString(b64)
		out, ok := cleanImage("image/webp", data)
		if !ok {
			t.Fatalf("%s: refused", name)
		}
		if b := decoded(t, out).Bounds(); b.Dx() != 1 || b.Dy() != 1 {
			t.Errorf("%s: %v", name, b)
		}
		if _, ok := cleanImage("image/webp", append(append([]byte{}, data...), secret...)); !ok {
			t.Errorf("%s: refused with a tail", name)
		}
	}

	// A gif is drawn on the canvas it declares, from its first frame.
	pal := stdcolor.Palette{stdcolor.Transparent, stdcolor.RGBA{255, 0, 0, 255}}
	frame := stdimage.NewPaletted(stdimage.Rect(3, 2, 5, 4), pal)
	frame.SetColorIndex(3, 2, 1)
	var g bytes.Buffer
	if err := gif.EncodeAll(&g, &gif.GIF{Image: []*stdimage.Paletted{frame, frame}, Delay: []int{1, 1}, Config: stdimage.Config{Width: 8, Height: 6}}); err != nil {
		t.Fatal(err)
	}
	out, ok := cleanImage("image/gif", g.Bytes())
	if !ok {
		t.Fatal("gif refused")
	}
	img := decoded(t, out)
	if img.Bounds().Dx() != 8 || img.Bounds().Dy() != 6 {
		t.Errorf("gif canvas = %v", img.Bounds())
	}
	if r, _, _, a := img.At(3, 2).RGBA(); r>>8 != 255 || a>>8 != 255 {
		t.Errorf("gif frame is not where it was: %v", img.At(3, 2))
	}
	if _, _, _, a := img.At(0, 0).RGBA(); a != 0 {
		t.Errorf("gif canvas is not clear: %v", img.At(0, 0))
	}
}

func TestOrientation(t *testing.T) {
	// 2x1: left red, right blue.
	src := stdimage.NewGray(stdimage.Rect(0, 0, 3, 2))
	for i := range src.Pix {
		src.Pix[i] = uint8(10 * (i + 1))
	}
	var j bytes.Buffer
	if err := jpeg.Encode(&j, src, &jpeg.Options{Quality: 100}); err != nil {
		t.Fatal(err)
	}
	for turn, size := range map[uint16][2]int{1: {3, 2}, 2: {3, 2}, 3: {3, 2}, 4: {3, 2}, 5: {2, 3}, 6: {2, 3}, 7: {2, 3}, 8: {2, 3}} {
		exif := append([]byte("Exif\x00\x00"), onlyOrientation(turn)...)
		file := append([]byte{0xff, 0xd8, 0xff, 0xe1, 0, byte(len(exif) + 2)}, exif...)
		file = append(file, j.Bytes()[2:]...)
		out, ok := cleanImage("image/jpeg", file)
		if !ok {
			t.Fatalf("%d: refused", turn)
		}
		if b := decoded(t, out).Bounds(); b.Dx() != size[0] || b.Dy() != size[1] {
			t.Errorf("%d: size %v, want %v", turn, b.Size(), size)
		}
	}
	// Rotated a quarter turn clockwise, the top left corner moves to the top right.
	exif := append([]byte("Exif\x00\x00"), onlyOrientation(6)...)
	file := append([]byte{0xff, 0xd8, 0xff, 0xe1, 0, byte(len(exif) + 2)}, exif...)
	file = append(file, j.Bytes()[2:]...)
	flat, _ := cleanImage("image/jpeg", j.Bytes())
	turned, _ := cleanImage("image/jpeg", file)
	a, b := decoded(t, flat), decoded(t, turned)
	x, y := stdcolor.GrayModel.Convert(a.At(0, 0)), stdcolor.GrayModel.Convert(b.At(1, 0))
	if x != y {
		t.Errorf("corner = %v, want %v", y, x)
	}
}

// onlyOrientation is a TIFF block that says the rotation and nothing else.
func onlyOrientation(v uint16) []byte {
	out := []byte{'M', 'M', 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0}
	binary.BigEndian.PutUint16(out[18:], v)
	return out
}

// profile is a matrix and curve profile for the Display P3 primaries.
func profile() []byte {
	fixed := func(v float64) []byte { return binary.BigEndian.AppendUint32(nil, uint32(int32(math.Round(v*65536)))) }
	xyz := func(x, y, z float64) []byte {
		return append(append(append([]byte("XYZ \x00\x00\x00\x00"), fixed(x)...), fixed(y)...), fixed(z)...)
	}
	curve := []byte("para\x00\x00\x00\x00\x00\x03\x00\x00")
	for _, v := range []float64{2.4, 1 / 1.055, 0.055 / 1.055, 1 / 12.92, 0.04045} {
		curve = append(curve, fixed(v)...)
	}
	tags := []struct {
		name string
		body []byte
	}{
		{"rXYZ", xyz(0.5151, 0.2412, -0.0011)}, {"gXYZ", xyz(0.2920, 0.6922, 0.0419)}, {"bXYZ", xyz(0.1571, 0.0666, 0.7841)},
		{"rTRC", curve}, {"gTRC", curve}, {"bTRC", curve},
	}
	out := make([]byte, 128)
	copy(out[16:], "RGB XYZ ")
	out = binary.BigEndian.AppendUint32(out, uint32(len(tags)))
	at := 132 + 12*len(tags)
	var data []byte
	for _, t := range tags {
		out = append(out, t.name...)
		out = binary.BigEndian.AppendUint32(out, uint32(at+len(data)))
		out = binary.BigEndian.AppendUint32(out, uint32(len(t.body)))
		data = append(data, t.body...)
	}
	return append(out, data...)
}

func TestCleanImageKeepsColours(t *testing.T) {
	icc := profile()
	var z bytes.Buffer
	w := zlib.NewWriter(&z)
	_, _ = w.Write(icc)
	_ = w.Close()
	chunk := func(kind string, body []byte) []byte {
		out := binary.BigEndian.AppendUint32(nil, uint32(len(body)))
		out = append(append(out, kind...), body...)
		return binary.BigEndian.AppendUint32(out, crc32.ChecksumIEEE(out[4:]))
	}
	src := stdimage.NewNRGBA(stdimage.Rect(0, 0, 2, 1))
	src.SetNRGBA(0, 0, stdcolor.NRGBA{200, 100, 50, 255})
	src.SetNRGBA(1, 0, stdcolor.NRGBA{200, 100, 50, 128})
	var p bytes.Buffer
	if err := png.Encode(&p, src); err != nil {
		t.Fatal(err)
	}
	// The profile goes right after the header, as the format wants.
	file := append(append(append([]byte{}, p.Bytes()[:33]...), chunk("iCCP", append([]byte("p\x00\x00"), z.Bytes()...))...), p.Bytes()[33:]...)

	out, ok := cleanImage("image/png", file)
	if !ok {
		t.Fatal("refused")
	}
	if bytes.Contains(out, []byte("iCCP")) {
		t.Error("the profile stayed")
	}
	img := decoded(t, out)
	for x, alpha := range []uint8{255, 128} {
		c := stdcolor.NRGBAModel.Convert(img.At(x, 0)).(stdcolor.NRGBA)
		if math.Abs(float64(c.R)-215) > 2 || math.Abs(float64(c.G)-93) > 2 || math.Abs(float64(c.B)-31) > 2 || c.A != alpha {
			t.Errorf("pixel %d = %v, want about 215 93 31 %d", x, c, alpha)
		}
	}
	// Without a profile, or with one that shows sRGB as it is, nothing moves.
	plain, _ := cleanImage("image/png", p.Bytes())
	if c := stdcolor.NRGBAModel.Convert(decoded(t, plain).At(0, 0)).(stdcolor.NRGBA); c.R != 200 || c.G != 100 || c.B != 50 {
		t.Errorf("plain = %v", c)
	}
	if got := readTone(profile()[:200]); got != nil {
		t.Error("a cut profile was read")
	}
}

func TestPublicCostLimits(t *testing.T) {
	gray := func(w, h int) File {
		var b bytes.Buffer
		if err := png.Encode(&b, stdimage.NewGray(stdimage.Rect(0, 0, w, h))); err != nil {
			t.Fatal(err)
		}
		return File{"image/png", b.Bytes()}
	}
	files := map[string]File{"a": gray(2000, 2000), "big": gray(4000, 4000), "tiny": gray(2, 2)}
	pics := func(ids ...string) []string {
		var out []string
		for _, id := range ids {
			out = append(out, imageEl(id, id, ""))
		}
		return out
	}

	// One image over the bound is an empty box; the picture is still served.
	out, err := public(t, files, pics("big")...)
	if err != nil || strings.Contains(out, "data:") || !strings.Contains(out, `fill="#f0efed"`) {
		t.Errorf("one image over the bound: %v %.80s", err, out)
	}
	// Together they pass what one picture may cost.
	var same []string
	for i := range 9 {
		id := string(rune('p' + i))
		files[id], same = files["a"], append(same, id)
	}
	if _, err := public(t, files, pics(same...)...); !errors.Is(err, ErrTooLarge) {
		t.Errorf("sum of the pixels: %v", err)
	}
	// Many small files.
	many := map[string]File{}
	var ids []string
	for i := range maxPictureImages + 1 {
		id := "f" + strings.Repeat("x", i%7) + string(rune('a'+i/26)) + string(rune('a'+i%26))
		many[id], ids = files["tiny"], append(ids, id)
	}
	if _, err := public(t, many, pics(ids...)...); !errors.Is(err, ErrTooLarge) {
		t.Errorf("number of images: %v", err)
	}
	// A picture whose time has run out stops before the next image.
	ctx, cancel := context.WithDeadline(context.Background(), time.Now().Add(-time.Second))
	defer cancel()
	el := Elements([]json.RawMessage{json.RawMessage(imageEl("a", "a", ""))})
	if _, err := Public(ctx, Shows(el, map[string]string{"a": "image/png"}), files, ""); !errors.Is(err, context.DeadlineExceeded) {
		t.Errorf("deadline: %v", err)
	}
}

func TestRepeatedImagesAreNotRepeatedWork(t *testing.T) {
	var b bytes.Buffer
	img := stdimage.NewNRGBA(stdimage.Rect(0, 0, 600, 600))
	for i := range img.Pix {
		img.Pix[i] = uint8(i * 7 >> 3)
	}
	if err := png.Encode(&b, img); err != nil {
		t.Fatal(err)
	}
	// Distinct data every run, so an earlier test cannot have kept it.
	data := append(b.Bytes(), []byte(t.Name())...)
	data[len(data)-1] ^= byte(time.Now().UnixNano())
	start := time.Now()
	first, ok := cleanImage("image/png", data)
	cold := time.Since(start)
	if !ok {
		t.Fatal("refused")
	}
	start = time.Now()
	for range 50 {
		again, _ := cleanImage("image/png", data)
		if !bytes.Equal(again, first) {
			t.Fatal("not the same answer")
		}
	}
	if warm := time.Since(start) / 50; warm*20 > cold {
		t.Errorf("a repeat takes %v, the first %v", warm, cold)
	}
}

func TestMetricCoversFonts(t *testing.T) {
	faces := map[string]struct {
		data []byte
		font float64
	}{
		"regular": {goregular.TTF, 2}, "bold": {gobold.TTF, 2}, "italic": {goitalic.TTF, 2}, "bold italic": {gobolditalic.TTF, 2},
		"medium": {gomedium.TTF, 2}, "mono": {gomono.TTF, 3}, "mono bold": {gomonobold.TTF, 3}, "mono italic": {gomonoitalic.TTF, 3},
	}
	var buf sfnt.Buffer
	checked := 0
	for name, face := range faces {
		f, err := sfnt.Parse(face.data)
		if err != nil {
			t.Fatal(err)
		}
		for r := rune(0x20); r < 0x2c00; r++ {
			g, err := f.GlyphIndex(&buf, r)
			if err != nil || g == 0 {
				continue
			}
			adv, err := f.GlyphAdvance(&buf, g, fx.I(1000), font.HintingNone)
			if err != nil {
				continue
			}
			checked++
			if w, bound := float64(adv)/64/1000, metric(r, face.font); w > bound {
				t.Errorf("%s: U+%04X is %.3f wide, the bound is %.3f", name, r, w, bound)
			}
		}
	}
	if checked < 4000 {
		t.Errorf("only %d glyphs were checked", checked)
	}
	for _, r := range []rune{0x2e3b, 0xfdfd, 0xe000} {
		if got := metric(r, 2); got < 3 {
			t.Errorf("U+%04X: the bound is %v", r, got)
		}
	}
}

func TestToneNeverDependsOnNaN(t *testing.T) {
	for _, v := range []float64{math.NaN(), math.Inf(1), math.Inf(-1), -1, 2} {
		want := map[bool]uint8{true: 255}[v > 1]
		if got := toByte(v); got != want {
			t.Errorf("toByte(%v) = %d, want %d", v, got, want)
		}
	}
	// A profile whose curve gives NaN (0 to a negative power) still yields fixed pixels.
	tn := &tone{curve: [3]func(float64) float64{
		func(float64) float64 { return math.NaN() },
		func(float64) float64 { return math.NaN() },
		func(float64) float64 { return math.NaN() },
	}, m: [9]float64{1, 0, 0, 0, 1, 0, 0, 0, 1}}
	if r, g, b := tn.apply(10, 20, 30, nil); r != 0 || g != 0 || b != 0 {
		t.Errorf("NaN curve = %d %d %d, want 0 0 0", r, g, b)
	}
}
