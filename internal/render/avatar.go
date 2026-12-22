package render

import (
	"bytes"
	"errors"
	stdimage "image"
	"image/png"

	xdraw "golang.org/x/image/draw"
)

// AvatarSize is the side, in pixels, of every stored avatar.
const AvatarSize = 256

// maxAvatarPixels bounds what one avatar costs to decode: a phone photo fits, a
// decompression bomb does not. It is checked on the declared size, before decoding.
const maxAvatarPixels = 16 << 20

// ErrNotAnImage: the bytes are not a PNG, JPEG or WebP this server can read, or declare
// more pixels than an avatar may have.
var ErrNotAnImage = errors.New("not a PNG, JPEG or WebP image an avatar can be made from")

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
	clean, ok := repaint(mime, data)
	if !ok {
		return nil, ErrNotAnImage
	}
	src, err := png.Decode(bytes.NewReader(clean))
	if err != nil {
		return nil, ErrNotAnImage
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
