package render

import (
	"bytes"
	"errors"
	stdimage "image"
	"image/jpeg"
	"image/png"

	xdraw "golang.org/x/image/draw"
	"golang.org/x/image/webp"
)

// AvatarSize is the side, in pixels, of every stored avatar.
const AvatarSize = 256

// maxAvatarPixels bounds what one avatar costs to decode: a phone photo fits, a
// decompression bomb does not. It is checked on the declared size, before decoding.
const maxAvatarPixels = 16 << 20

// ErrNotAnImage: the bytes are not a PNG, JPEG or WebP this server can read, or declare
// more pixels than an avatar may have.
var ErrNotAnImage = errors.New("not a PNG, JPEG or WebP image an avatar can be made from")

// avatarWork is the longest side, in pixels, of the copy the careful steps work on.
const avatarWork = 4 * AvatarSize

var avatarMimes = map[string]string{"png": "image/png", "jpeg": "image/jpeg", "webp": "image/webp"}

// Avatar turns a picture a person sent (or that came from Gravatar or GitHub) into the
// one thing the server stores and serves: a square PNG of AvatarSize, painted here from
// the pixels. The type comes from the bytes, never from what the sender declared; the
// colour profile and the turn of a phone photo are applied; nothing else of the file survives.
func Avatar(data []byte) ([]byte, error) {
	cfg, name, err := stdimage.DecodeConfig(bytes.NewReader(data))
	mime := avatarMimes[name]
	if err != nil || mime == "" || cfg.Width <= 0 || cfg.Height <= 0 || cfg.Width*cfg.Height > maxAvatarPixels ||
		cfg.Width*cfg.Height > maxImagePixels {
		return nil, ErrNotAnImage
	}
	// The picture is shrunk before anything else touches its pixels: the colour profile
	// and the turn are then applied to at most avatarWork pixels a side, whatever came in.
	raw, ok := decodeRaw(name, data)
	if !ok {
		return nil, ErrNotAnImage
	}
	profile, turn := metadata(name, data)
	var src stdimage.Image = shrink(raw, avatarWork)
	if t := readTone(profile); t != nil {
		src = shade(toNRGBA(src), t)
	}
	if turn > 1 {
		src = orient(toNRGBA(src), turn)
	}
	// The centre square, scaled to the stored size.
	b := src.Bounds()
	side := min(b.Dx(), b.Dy())
	x0, y0 := b.Min.X+(b.Dx()-side)/2, b.Min.Y+(b.Dy()-side)/2
	dst := stdimage.NewNRGBA(stdimage.Rect(0, 0, AvatarSize, AvatarSize))
	xdraw.CatmullRom.Scale(dst, dst.Bounds(), src, stdimage.Rect(x0, y0, x0+side, y0+side), xdraw.Src, nil)
	var out bytes.Buffer
	if err := png.Encode(&out, dst); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

// decodeRaw decodes one of the three formats an avatar may come in, as the decoder gives it.
func decodeRaw(format string, data []byte) (stdimage.Image, bool) {
	var img stdimage.Image
	var err error
	switch format {
	case "png":
		img, err = png.Decode(bytes.NewReader(data))
	case "jpeg":
		img, err = jpeg.Decode(bytes.NewReader(data))
	case "webp":
		img, err = webp.Decode(bytes.NewReader(data))
	}
	return img, err == nil && img != nil
}

// shrink returns the picture with its longest side at most max, in one cheap pass over the
// source: what bounds the cost of the largest file accepted. A smaller picture comes back
// as it is.
func shrink(src stdimage.Image, max int) stdimage.Image {
	b := src.Bounds()
	k := (maxInt(b.Dx(), b.Dy()) + max - 1) / max
	if k <= 1 {
		return src
	}
	w, h := b.Dx()/k, b.Dy()/k
	if w == 0 || h == 0 {
		return src
	}
	dst := stdimage.NewNRGBA(stdimage.Rect(0, 0, w, h))
	// A quick pass that samples the source sparsely; the careful kernel of the last step
	// smooths what is left.
	xdraw.ApproxBiLinear.Scale(dst, dst.Bounds(), src, stdimage.Rect(b.Min.X, b.Min.Y, b.Min.X+w*k, b.Min.Y+h*k), xdraw.Src, nil)
	return dst
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}
