package render

import (
	"bytes"
	stdimage "image"
	stdcolor "image/color"
	"image/jpeg"
	"image/png"
	"math/rand"
	"testing"
	"time"
)

// The worst file an avatar upload accepts: as many pixels as the limit lets through, in the
// format that costs the most to decode per byte. The request has no deadline of its own, so
// the ceiling is the server's write timeout budget with room for a slow CI machine.
func TestAvatarWorstCaseWithinTheTimeLimit(t *testing.T) {
	const side = 3400 // 11.56 MP, just under maxImagePixels
	img := stdimage.NewYCbCr(stdimage.Rect(0, 0, side, side), stdimage.YCbCrSubsampleRatio420)
	rnd := rand.New(rand.NewSource(1))
	// Noise in a few blocks, flat elsewhere: many pixels in few bytes, under the 2 MiB of the upload.
	for i := 0; i < len(img.Y); i += 4096 {
		img.Y[i] = uint8(rnd.Intn(256))
	}
	var jpg bytes.Buffer
	if err := jpeg.Encode(&jpg, img, &jpeg.Options{Quality: 30}); err != nil {
		t.Fatal(err)
	}
	if jpg.Len() > 2<<20 {
		t.Fatalf("the worst case does not fit the upload: %d bytes", jpg.Len())
	}
	start := time.Now()
	out, err := Avatar(jpg.Bytes())
	took := time.Since(start)
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("%d bytes of JPEG, %dx%d: %v", jpg.Len(), side, side, took)
	if took > 10*time.Second {
		t.Fatalf("took %v, ceiling 10s", took)
	}
	cfg, _, err := stdimage.DecodeConfig(bytes.NewReader(out))
	if err != nil || cfg.Width != AvatarSize || cfg.Height != AvatarSize {
		t.Fatalf("out: %v %dx%d", err, cfg.Width, cfg.Height)
	}
}

func TestAvatarCropsTheCentreAndRefusesTooManyPixels(t *testing.T) {
	// A wide picture: red on the sides, blue in the middle square.
	src := stdimage.NewNRGBA(stdimage.Rect(0, 0, 900, 300))
	for y := 0; y < 300; y++ {
		for x := 0; x < 900; x++ {
			c := stdcolor.NRGBA{R: 255, A: 255}
			if x >= 300 && x < 600 {
				c = stdcolor.NRGBA{B: 255, A: 255}
			}
			src.SetNRGBA(x, y, c)
		}
	}
	var in bytes.Buffer
	_ = png.Encode(&in, src)
	out, err := Avatar(in.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	img, err := png.Decode(bytes.NewReader(out))
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range []stdimage.Point{{4, 4}, {128, 128}, {250, 250}} {
		if r, _, b, _ := img.At(p.X, p.Y).RGBA(); r != 0 || b != 0xffff {
			t.Fatalf("pixel %v = r%d b%d, want blue (the centre square)", p, r, b)
		}
	}
	big := stdimage.NewGray(stdimage.Rect(0, 0, 4200, 4200)) // 17.6 MP
	in.Reset()
	_ = png.Encode(&in, big)
	if _, err := Avatar(in.Bytes()); err != ErrNotAnImage {
		t.Fatalf("17.6 MP: err = %v", err)
	}
}
