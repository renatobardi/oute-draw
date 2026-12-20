package render

import (
	"bytes"
	"compress/zlib"
	"encoding/base64"
	"encoding/binary"
	"hash/crc32"
	stdimage "image"
	stdcolor "image/color"
	"image/jpeg"
	"image/png"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"testing"
)

// browserProfile is a whole ICC v2 profile for the Display P3 primaries with the sRGB curve,
// as a browser takes it (the one in profile() lacks the header a browser asks for).
func browserProfile() []byte {
	fixed := func(v float64) []byte { return binary.BigEndian.AppendUint32(nil, uint32(int32(math.Round(v*65536)))) }
	xyz := func(x, y, z float64) []byte {
		return append(append(append([]byte("XYZ \x00\x00\x00\x00"), fixed(x)...), fixed(y)...), fixed(z)...)
	}
	curve := binary.BigEndian.AppendUint32([]byte("curv\x00\x00\x00\x00"), 1024)
	for i := range 1024 {
		curve = binary.BigEndian.AppendUint16(curve, uint16(math.Round(decodeSRGB(float64(i)/1023)*65535)))
	}
	text := func(s string) []byte { return append(append([]byte("text\x00\x00\x00\x00"), s...), 0) }
	desc := append([]byte("desc\x00\x00\x00\x00\x00\x00\x00\x08"), "P3 test\x00"...)
	desc = append(desc, make([]byte, 4+4+2+1+67)...)
	tags := []struct {
		name string
		body []byte
	}{
		{"desc", desc}, {"cprt", text("none")}, {"wtpt", xyz(0.9642, 1, 0.8249)},
		{"rXYZ", xyz(0.5151, 0.2412, -0.0011)}, {"gXYZ", xyz(0.2920, 0.6922, 0.0419)}, {"bXYZ", xyz(0.1571, 0.0666, 0.7841)},
		{"rTRC", curve}, {"gTRC", curve}, {"bTRC", curve},
	}
	head := make([]byte, 128)
	copy(head[8:], []byte{2, 0x10, 0, 0}) // version 2.1
	copy(head[12:], "mntrRGB XYZ ")
	copy(head[36:], "acsp")
	copy(head[68:], append(append(fixed(0.9642), fixed(1)...), fixed(0.8249)...))
	out := binary.BigEndian.AppendUint32(nil, uint32(len(tags)))
	at := 128 + 4 + 12*len(tags)
	var data []byte
	for _, t := range tags {
		out = append(out, t.name...)
		out = binary.BigEndian.AppendUint32(out, uint32(at+len(data)))
		out = binary.BigEndian.AppendUint32(out, uint32(len(t.body)))
		data = append(data, t.body...)
		for len(data)%4 != 0 {
			data = append(data, 0)
		}
	}
	all := append(append(head, out...), data...)
	binary.BigEndian.PutUint32(all, uint32(len(all)))
	return all
}

// TestWriteBrowserFixtures writes the files the browser comparison reads, when
// DRAW_BROWSER_FIXTURES names a folder: swatches of every colour on a grid with the
// profile (tagged.png), the same pixels with no profile (raw.png) and what the public
// picture makes of the tagged one (clean.png).
func TestWriteBrowserFixtures(t *testing.T) {
	dir := os.Getenv("DRAW_BROWSER_FIXTURES")
	if dir == "" {
		t.Skip("DRAW_BROWSER_FIXTURES is not set")
	}
	levels := []uint8{0, 36, 73, 109, 146, 182, 219, 255}
	img := stdimage.NewNRGBA(stdimage.Rect(0, 0, 32, 16))
	for i := range 512 {
		img.SetNRGBA(i%32, i/32, stdcolor.NRGBA{levels[i>>6], levels[i>>3&7], levels[i&7], 255})
	}
	var plain bytes.Buffer
	if err := png.Encode(&plain, img); err != nil {
		t.Fatal(err)
	}
	var z bytes.Buffer
	w := zlib.NewWriter(&z)
	_, _ = w.Write(browserProfile())
	_ = w.Close()
	chunk := func(kind string, body []byte) []byte {
		out := binary.BigEndian.AppendUint32(nil, uint32(len(body)))
		out = append(append(out, kind...), body...)
		return binary.BigEndian.AppendUint32(out, crc32.ChecksumIEEE(out[4:]))
	}
	tagged := append(append(append([]byte{}, plain.Bytes()[:33]...), chunk("iCCP", append([]byte("p\x00\x00"), z.Bytes()...))...), plain.Bytes()[33:]...)
	clean, ok := cleanImage("image/png", tagged)
	if !ok {
		t.Fatal("refused")
	}
	for name, data := range map[string][]byte{"tagged.png": tagged, "clean.png": clean, "raw.png": plain.Bytes()} {
		if err := os.WriteFile(filepath.Join(dir, name), data, 0o600); err != nil {
			t.Fatal(err)
		}
	}
}

// TestWriteTurnFixtures writes, for each EXIF rotation, the public picture of a photo that
// asks for it (turn-N-new.svg) and the same picture with the pixels turned beforehand
// and saved as a PNG, which is what the picture was before a JPEG stayed a JPEG
// (turn-N-old.svg). A browser draws both and they must be the same.
func TestWriteTurnFixtures(t *testing.T) {
	dir := os.Getenv("DRAW_BROWSER_FIXTURES")
	if dir == "" {
		t.Skip("DRAW_BROWSER_FIXTURES is not set")
	}
	symbol := regexp.MustCompile(`<image [^>]*href="data:image/jpeg;base64,[^"]*"/>`)
	for turn := uint16(1); turn <= 8; turn++ {
		file := photo(t)
		if turn > 1 {
			file = withBlock(file, 0xe1, "Exif\x00\x00"+string(onlyOrientation(turn)))
		}
		w, h := 64, 48
		if turn >= 5 {
			w, h = 48, 64
		}
		el := `{"id":"i","type":"image","x":0,"y":0,"width":` + strconv.Itoa(w) + `,"height":` + strconv.Itoa(h) + `,"fileId":"f"}`
		svg, err := public(t, map[string]File{"f": {"image/jpeg", file}}, el)
		if err != nil {
			t.Fatal(err)
		}
		turnedPNG, ok := cleanImage("image/jpeg", file) // the pixels turned the way they were before
		if !ok {
			t.Fatal("refused")
		}
		old := symbol.ReplaceAllString(svg, `<image width="1000" height="1000" preserveAspectRatio="none" href="data:image/png;base64,`+base64.StdEncoding.EncodeToString(turnedPNG)+`"/>`)
		for name, body := range map[string]string{"new": svg, "old": old} {
			if err := os.WriteFile(filepath.Join(dir, "turn-"+strconv.Itoa(int(turn))+"-"+name+".svg"), []byte(body), 0o600); err != nil {
				t.Fatal(err)
			}
		}
	}
}

// TestWriteJPEGColourFixtures writes the file of a photo as a camera leaves it (jpeg-orig.jpg)
// and the JPEG the public picture carries for it (jpeg-new.jpg, taken out of the SVG), for a
// browser to draw and compare pixel by pixel. DRAW_BROWSER_PHOTO names a JPEG file to use in
// place of the generated photo.
func TestWriteJPEGColourFixtures(t *testing.T) {
	dir := os.Getenv("DRAW_BROWSER_FIXTURES")
	if dir == "" {
		t.Skip("DRAW_BROWSER_FIXTURES is not set")
	}
	img := stdimage.NewRGBA(stdimage.Rect(0, 0, 160, 120))
	seed := uint32(7)
	for y := range 120 {
		for x := range 160 {
			seed = seed*1664525 + 1013904223
			noise := int(seed>>28) - 8 // grain of a sensor: -8 to 7
			sky := 255 * float64(y) / 119
			r := 40 + 0.55*sky + 60*math.Sin(float64(x)/23)
			g := 90 + 0.45*sky + 40*math.Cos(float64(x+y)/31)
			b := 200 - 0.6*sky + 30*math.Sin(float64(y)/17)
			clamp := func(v float64) uint8 { return uint8(math.Max(0, math.Min(255, v+float64(noise)))) }
			img.Set(x, y, stdcolor.RGBA{clamp(r), clamp(g), clamp(b), 255})
		}
	}
	var orig bytes.Buffer
	if err := jpeg.Encode(&orig, img, &jpeg.Options{Quality: 92}); err != nil {
		t.Fatal(err)
	}
	if path := os.Getenv("DRAW_BROWSER_PHOTO"); path != "" { // a real photo instead of the generated one
		file, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		orig.Reset()
		orig.Write(file)
	}
	svg, err := public(t, map[string]File{"f": {"image/jpeg", orig.Bytes()}},
		`{"id":"i","type":"image","x":0,"y":0,"width":160,"height":120,"fileId":"f"}`)
	if err != nil {
		t.Fatal(err)
	}
	m := regexp.MustCompile(`href="data:image/jpeg;base64,([^"]*)"`).FindStringSubmatch(svg)
	if m == nil {
		t.Fatal("the picture did not stay a JPEG")
	}
	recoded, err := base64.StdEncoding.DecodeString(m[1])
	if err != nil {
		t.Fatal(err)
	}
	for name, data := range map[string][]byte{"jpeg-orig.jpg": orig.Bytes(), "jpeg-new.jpg": recoded} {
		if err := os.WriteFile(filepath.Join(dir, name), data, 0o600); err != nil {
			t.Fatal(err)
		}
	}
}
