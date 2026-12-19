package render

import (
	"bytes"
	"encoding/base64"
	"encoding/binary"
	stdimage "image"
	stdcolor "image/color"
	"image/jpeg"
	"image/png"
	"regexp"
	"strings"
	"testing"
)

var dataURI = regexp.MustCompile(`href="data:([a-z/]+);base64,([^"]+)"`)

// served is what the picture of a drawing with one image carries for it.
func served(t *testing.T, mime string, data []byte) (kind string, out []byte, svg string) {
	t.Helper()
	svg, err := public(t, map[string]File{"f": {mime, data}}, imageEl("i", "f", ""))
	if err != nil {
		t.Fatal(err)
	}
	m := dataURI.FindStringSubmatch(svg)
	if m == nil {
		return "", nil, svg
	}
	out, err = base64.StdEncoding.DecodeString(m[2])
	if err != nil {
		t.Fatal(err)
	}
	return m[1], out, svg
}

func photo(t *testing.T) []byte {
	t.Helper()
	img := stdimage.NewRGBA(stdimage.Rect(0, 0, 64, 48))
	for y := range 48 {
		for x := range 64 {
			img.Set(x, y, stdcolor.RGBA{uint8(x * 4), uint8(y * 5), uint8(x*y) >> 3, 255})
		}
	}
	var b bytes.Buffer
	if err := jpeg.Encode(&b, img, &jpeg.Options{Quality: 90}); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

// segments is the markers of a JPEG file up to its first scan.
func segments(t *testing.T, data []byte) []byte {
	t.Helper()
	var markers []byte
	for i := 2; i+4 <= len(data); {
		markers = append(markers, data[i+1])
		if data[i+1] == 0xda {
			break
		}
		i += 2 + int(binary.BigEndian.Uint16(data[i+2:]))
	}
	return markers
}

func withBlock(file []byte, marker byte, body string) []byte {
	seg := binary.BigEndian.AppendUint16([]byte{0xff, marker}, uint16(len(body)+2))
	return append(append([]byte{0xff, 0xd8}, append(seg, body...)...), file[2:]...)
}

func TestAJpegGoesOutAsAJpeg(t *testing.T) {
	plain := photo(t)
	// What a phone adds: a comment, EXIF with a place, a vendor block, a second picture and a tail.
	file := withBlock(withBlock(withBlock(plain, 0xfe, secret), 0xe1, "Exif\x00\x00"+secret), 0xe5, secret)
	file = append(append(file, plain...), secret...)

	kind, out, svg := served(t, "image/jpeg", file)
	if kind != "image/jpeg" {
		t.Fatalf("served as %q: %.200s", kind, svg)
	}
	if bytes.Contains(out, []byte(secret)) || strings.Contains(svg, secret) {
		t.Error("a block that draws nothing went out")
	}
	for _, m := range segments(t, out) {
		if m >= 0xe0 && m <= 0xef || m == 0xfe {
			t.Errorf("block %#x went out", m)
		}
	}
	// The pixels are drawn again, so they are close to the file's, not the same.
	want, _ := jpeg.Decode(bytes.NewReader(plain))
	got, err := jpeg.Decode(bytes.NewReader(out))
	if err != nil {
		t.Fatal(err)
	}
	for y := range 48 {
		for x := range 64 {
			wr, wg, wb, _ := want.At(x, y).RGBA()
			gr, gg, gb, _ := got.At(x, y).RGBA()
			for _, d := range []int{int(wr>>8) - int(gr>>8), int(wg>>8) - int(gg>>8), int(wb>>8) - int(gb>>8)} {
				if d < -16 || d > 16 {
					t.Fatalf("pixel %d,%d = %v, want near %v", x, y, got.At(x, y), want.At(x, y))
				}
			}
		}
	}
	if bytes.HasPrefix(out, []byte("\x89PNG")) || len(out) > 2*len(plain) {
		t.Errorf("served %d bytes for a file of %d", len(out), len(plain))
	}
}

func TestAJpegKeepsItsTurnWithoutItsExif(t *testing.T) {
	for turn, matrix := range map[uint16]string{
		2: "-1 0 0 1 1000 0", 3: "-1 0 0 -1 1000 1000", 4: "1 0 0 -1 0 1000", 5: "0 1 1 0 0 0",
		6: "0 1 -1 0 1000 0", 7: "0 -1 -1 0 1000 1000", 8: "0 -1 1 0 0 1000",
	} {
		file := withBlock(photo(t), 0xe1, "Exif\x00\x00"+string(onlyOrientation(turn)))
		kind, out, svg := served(t, "image/jpeg", file)
		if kind != "image/jpeg" || bytes.Contains(out, []byte("Exif")) {
			t.Errorf("turn %d: %q, EXIF kept = %v", turn, kind, bytes.Contains(out, []byte("Exif")))
		}
		if !strings.Contains(svg, `transform="matrix(`+matrix+`)"`) {
			t.Errorf("turn %d: no matrix %s in %.300s", turn, matrix, svg)
		}
	}
	if _, _, svg := served(t, "image/jpeg", photo(t)); strings.Contains(svg, "transform=") {
		t.Errorf("a photo that is upright was turned: %.300s", svg)
	}
}

func TestAJpegThatNeedsWorkIsDrawnAgain(t *testing.T) {
	plain := photo(t)
	icc := profile()
	profileBlock := "ICC_PROFILE\x00\x01\x01" + string(icc)
	for name, file := range map[string][]byte{
		"colour profile": withBlock(plain, 0xe2, profileBlock),
	} {
		kind, out, _ := served(t, "image/jpeg", file)
		if again, _, _ := served(t, "image/jpeg", file); again != kind { // the second time comes from the cache
			t.Errorf("%s: served as %q, then as %q", name, kind, again)
		}
		if kind != "image/png" {
			t.Errorf("%s: served as %q", name, kind)
			continue
		}
		if _, err := png.Decode(bytes.NewReader(out)); err != nil {
			t.Errorf("%s: %v", name, err)
		}
		if bytes.Contains(out, []byte("ICC_PROFILE")) {
			t.Errorf("%s: the block went out", name)
		}
	}
	// The colours of a profile are applied, as they are for a PNG.
	_, converted, _ := served(t, "image/jpeg", withBlock(plain, 0xe2, profileBlock))
	_, same, _ := served(t, "image/jpeg", plain)
	a, _ := png.Decode(bytes.NewReader(converted))
	b, _ := jpeg.Decode(bytes.NewReader(same))
	if a == nil || b == nil || a.At(40, 30) == b.At(40, 30) {
		t.Errorf("the profile changed nothing: %v %v", a, b)
	}
}

func TestAJpegThatIsNotWholeIsNotServed(t *testing.T) {
	plain := photo(t)
	for name, file := range map[string][]byte{
		"cut short":        plain[:len(plain)/2],
		"table of a block": withBlock(plain, 0xdb, "\x03"+strings.Repeat("\x01", 64)+secret),
		"huffman junk":     withBlock(plain, 0xc4, secret),
		"arithmetic":       withBlock(plain, 0xcc, "\x00\x01"),
		"no end":           plain[:len(plain)-2],
	} {
		if kind, out, svg := served(t, "image/jpeg", file); kind == "image/jpeg" && bytes.Contains(out, []byte(secret)) {
			t.Errorf("%s: served with the secret in it: %.200s", name, svg)
		} else if kind == "image/jpeg" {
			if _, err := jpeg.Decode(bytes.NewReader(out)); err != nil {
				t.Errorf("%s: served a file that does not decode: %v", name, err)
			}
		}
	}
}

// A table the decoder reads and never uses is a place to put bytes: the file's own tables are
// not copied, so what is in them does not go out.
func TestAJpegDoesNotCarryItsTables(t *testing.T) {
	plain := photo(t)
	secret64 := strings.Repeat(secret, 10)[:64]
	counts := make([]byte, 16)
	counts[3] = byte(len(secret)) // as many codes of 4 bits as there are symbols
	for name, file := range map[string][]byte{
		"quantisation table 3": withBlock(plain, 0xdb, "\x03"+secret64),
		"huffman table 3":      withBlock(plain, 0xc4, "\x03"+string(counts)+secret),
		"both":                 withBlock(withBlock(plain, 0xdb, "\x03"+secret64), 0xc4, "\x13"+string(counts)+secret),
		"restart interval":     withBlock(plain, 0xdd, "\x00\x00"),
		"after the end":        append(append([]byte{}, plain...), secret64...),
	} {
		kind, out, svg := served(t, "image/jpeg", file)
		if kind != "image/jpeg" {
			t.Errorf("%s: served as %q", name, kind)
			continue
		}
		if bytes.Contains(out, []byte(secret)) || strings.Contains(svg, secret) {
			t.Errorf("%s: the bytes of a table went out", name)
		}
		if _, err := jpeg.Decode(bytes.NewReader(out)); err != nil {
			t.Errorf("%s: %v", name, err)
		}
	}
}
