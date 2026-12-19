package render

import (
	"bytes"
	"compress/zlib"
	"crypto/sha256"
	"encoding/binary"
	"hash"
	stdimage "image"
	stdcolor "image/color"
	stddraw "image/draw"
	"image/gif"
	"image/jpeg"
	"image/png"
	"io"

	"golang.org/x/image/webp"

	"github.com/renatobardi/oute-draw/internal/lru"
)

const (
	// Bounds on what one picture costs to build.
	maxImagePixels   = 12 << 20
	maxPicturePixels = 24 << 20
	maxPictureImages = 64
	maxProfile       = 1 << 20
	imageCacheBytes  = 32 << 20
)

var formats = map[string]string{"image/png": "png", "image/jpeg": "jpeg", "image/jfif": "jpeg", "image/gif": "gif", "image/webp": "webp"}

var repainted = lru.New[string](imageCacheBytes)

// cleanable reports whether a file of this type can be shown in the public picture.
func cleanable(mime string) bool { return formats[mime] != "" }

// dimensions is the size a file declares, read without decoding it.
func dimensions(mime string, data []byte) (w, h int, ok bool) {
	cfg, name, err := stdimage.DecodeConfig(bytes.NewReader(data))
	if err != nil || name != formats[mime] || cfg.Width <= 0 || cfg.Height <= 0 {
		return 0, 0, false
	}
	return cfg.Width, cfg.Height, true
}

// cleanImage returns the pixels of a file as a new PNG; ok is false when it cannot be read.
func cleanImage(mime string, data []byte) ([]byte, bool) {
	if !cleanable(mime) {
		return nil, false
	}
	var h hash.Hash = sha256.New()
	_, _ = io.WriteString(h, mime)
	_, _ = h.Write([]byte{0})
	_, _ = h.Write(data)
	key := string(h.Sum(nil))
	if v, hit := repainted.Get(key); hit {
		return []byte(v), v != ""
	}
	out, ok := repaint(mime, data)
	if !ok {
		out = nil
	}
	repainted.Put(key, string(out))
	return out, ok
}

func repaint(mime string, data []byte) ([]byte, bool) {
	if w, h, ok := dimensions(mime, data); !ok || w*h > maxImagePixels {
		return nil, false
	}
	var img stdimage.Image
	var err error
	switch formats[mime] {
	case "png":
		img, err = png.Decode(bytes.NewReader(data))
	case "jpeg":
		img, err = jpeg.Decode(bytes.NewReader(data))
	case "webp":
		img, err = webp.Decode(bytes.NewReader(data))
	case "gif":
		img, err = firstFrame(data)
	}
	if err != nil {
		return nil, false
	}
	profile, turn := metadata(formats[mime], data)
	t := readTone(profile)
	var out stdimage.Image = img
	switch img.(type) {
	case *stdimage.NRGBA, *stdimage.Gray, *stdimage.Gray16, *stdimage.NRGBA64, *stdimage.RGBA64, *stdimage.Paletted:
	default:
		out = toNRGBA(img)
	}
	if t != nil {
		out = shade(out, t)
	}
	if turn > 1 {
		out = orient(toNRGBA(out), turn)
	}
	var buf bytes.Buffer
	if (&png.Encoder{CompressionLevel: png.BestSpeed}).Encode(&buf, out) != nil {
		return nil, false
	}
	return buf.Bytes(), true
}

// firstFrame draws the first frame of a GIF on the canvas the file declares.
func firstFrame(data []byte) (stdimage.Image, error) {
	cfg, err := gif.DecodeConfig(bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	frame, err := gif.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	canvas := stdimage.NewNRGBA(stdimage.Rect(0, 0, cfg.Width, cfg.Height))
	stddraw.Draw(canvas, frame.Bounds(), frame, frame.Bounds().Min, stddraw.Over)
	return canvas, nil
}

func toNRGBA(src stdimage.Image) *stdimage.NRGBA {
	b := src.Bounds()
	dst := stdimage.NewNRGBA(stdimage.Rect(0, 0, b.Dx(), b.Dy()))
	switch s := src.(type) {
	case *stdimage.NRGBA:
		for y := range b.Dy() {
			copy(dst.Pix[y*dst.Stride:][:4*b.Dx()], s.Pix[(y+b.Min.Y-s.Rect.Min.Y)*s.Stride+4*(b.Min.X-s.Rect.Min.X):])
		}
	case *stdimage.YCbCr:
		for y := range b.Dy() {
			for x := range b.Dx() {
				yi, ci := s.YOffset(b.Min.X+x, b.Min.Y+y), s.COffset(b.Min.X+x, b.Min.Y+y)
				r, g, bl := stdcolor.YCbCrToRGB(s.Y[yi], s.Cb[ci], s.Cr[ci])
				o := y*dst.Stride + 4*x
				dst.Pix[o], dst.Pix[o+1], dst.Pix[o+2], dst.Pix[o+3] = r, g, bl, 255
			}
		}
	default:
		stddraw.Draw(dst, dst.Bounds(), src, b.Min, stddraw.Src)
	}
	return dst
}

// shade moves the colours of an image from its profile to sRGB.
func shade(src stdimage.Image, t *tone) stdimage.Image {
	l := t.levels()
	if p, ok := src.(*stdimage.Paletted); ok {
		pal := make(stdcolor.Palette, len(p.Palette))
		for i, c := range p.Palette {
			n := stdcolor.NRGBAModel.Convert(c).(stdcolor.NRGBA)
			n.R, n.G, n.B = t.apply(n.R, n.G, n.B, l)
			pal[i] = n
		}
		return &stdimage.Paletted{Pix: p.Pix, Stride: p.Stride, Rect: p.Rect, Palette: pal}
	}
	dst := toNRGBA(src)
	for i := 0; i+3 < len(dst.Pix); i += 4 {
		dst.Pix[i], dst.Pix[i+1], dst.Pix[i+2] = t.apply(dst.Pix[i], dst.Pix[i+1], dst.Pix[i+2], l)
	}
	return dst
}

// orient turns the pixels the way the EXIF value 2 to 8 asks for.
func orient(src *stdimage.NRGBA, v uint16) *stdimage.NRGBA {
	w, h := src.Rect.Dx(), src.Rect.Dy()
	dw, dh := w, h
	if v >= 5 {
		dw, dh = h, w
	}
	dst := stdimage.NewNRGBA(stdimage.Rect(0, 0, dw, dh))
	for y := range h {
		for x := range w {
			var nx, ny int
			switch v {
			case 2:
				nx, ny = w-1-x, y
			case 3:
				nx, ny = w-1-x, h-1-y
			case 4:
				nx, ny = x, h-1-y
			case 5:
				nx, ny = y, x
			case 6:
				nx, ny = h-1-y, x
			case 7:
				nx, ny = h-1-y, w-1-x
			default:
				nx, ny = y, w-1-x
			}
			copy(dst.Pix[ny*dst.Stride+4*nx:][:4], src.Pix[y*src.Stride+4*x:])
		}
	}
	return dst
}

// metadata reads the colour profile and the turn a file asks for.
func metadata(format string, data []byte) (profile []byte, turn uint16) {
	switch format {
	case "jpeg":
		return jpegMetadata(data)
	case "png":
		if !bytes.HasPrefix(data, pngSignature) {
			return nil, 0
		}
		for rest := data[len(pngSignature):]; len(rest) >= 12; {
			size := int(binary.BigEndian.Uint32(rest))
			if size < 0 || size > len(rest)-12 {
				break
			}
			switch kind, body := string(rest[4:8]), rest[8:8+size]; kind {
			case "iCCP":
				if i := bytes.IndexByte(body, 0); i > 0 && i+2 < len(body) && body[i+1] == 0 {
					if z, err := zlib.NewReader(bytes.NewReader(body[i+2:])); err == nil {
						profile, _ = io.ReadAll(io.LimitReader(z, maxProfile+1))
					}
				}
			case "eXIf":
				turn = orientation(body)
			case "IDAT":
				return profile, turn
			}
			rest = rest[12+size:]
		}
	case "webp":
		if len(data) < 20 || string(data[:4]) != "RIFF" {
			return nil, 0
		}
		for rest := data[12:]; len(rest) >= 8; {
			n := int(binary.LittleEndian.Uint32(rest[4:]))
			if n < 0 || n > len(rest)-8 {
				break
			}
			switch body := rest[8 : 8+n]; string(rest[:4]) {
			case "ICCP":
				profile = body
			case "EXIF":
				turn = orientation(bytes.TrimPrefix(body, []byte("Exif\x00\x00")))
			}
			rest = rest[min(8+n+n%2, len(rest)):]
		}
	}
	return profile, turn
}

var pngSignature = []byte("\x89PNG\r\n\x1a\n")

func jpegMetadata(data []byte) (profile []byte, turn uint16) {
	var parts [][]byte
	for i := 2; i+4 <= len(data) && data[i] == 0xff; {
		marker := data[i+1]
		if marker == 0xda || marker == 0xd9 {
			break
		}
		if marker == 0xff {
			i++
			continue
		}
		size := int(binary.BigEndian.Uint16(data[i+2:]))
		if size < 2 || i+2+size > len(data) {
			break
		}
		body := data[i+4 : i+2+size]
		switch {
		case marker == 0xe1 && len(body) > 6 && string(body[:6]) == "Exif\x00\x00":
			turn = orientation(body[6:])
		case marker == 0xe2 && len(body) > 14 && string(body[:12]) == "ICC_PROFILE\x00":
			for len(parts) < int(body[12]) {
				parts = append(parts, nil)
			}
			if n := int(body[12]); n >= 1 && n <= len(parts) && int(body[13]) <= len(parts) && body[13] >= 1 {
				parts[body[13]-1] = body[14:]
			}
		}
		i += 2 + size
	}
	for _, p := range parts {
		if p == nil {
			return nil, turn
		}
		profile = append(profile, p...)
	}
	return profile, turn
}
