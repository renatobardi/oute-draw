package render

import (
	"bytes"
	"crypto/sha256"
	"fmt"
	stdimage "image"
	"image/jpeg"
)

// A photo is the biggest thing a picture carries, and as a PNG it is several times
// the size of the JPEG it came from. So a JPEG goes out as a JPEG. It is decoded and
// written again by this package's encoder, never copied: a file's own bytes are not
// trusted to hold only a picture, since tables, comments, EXIF, thumbnails and whatever
// follows the end of the image can all carry what the file's owner never meant to show.
// What goes out is only what the decoder read as pixels, in tables the encoder makes.

// reencodeQuality is the quality the pixels are written with. A photo is already lossy, so
// this is a second pass over it: high enough that it is not seen, low enough to stay well
// under the PNG.
const reencodeQuality = 90

// picture is the image of a file, ready to be put in the public picture.
type picture struct {
	mime string
	data []byte
	// turn is the EXIF rotation (2 to 8) that was left out of the data and that the
	// drawing must apply; 0 when the pixels are already as they should be.
	turn uint16
}

// cleanPicture is the file as it goes in the public picture. A JPEG stays a JPEG
// unless its colours need a profile, or it is of a kind the browsers do not all
// read; then, like every other format, it is drawn again as a PNG.
func cleanPicture(mime string, data []byte) (picture, bool) {
	if formats[mime] == "jpeg" {
		if p, ok := keepJPEG(mime, data); ok {
			return p, true
		}
	}
	out, ok := cleanImage(mime, data)
	return picture{mime: "image/png", data: out}, ok
}

// keepJPEG draws a JPEG file again as a JPEG.
func keepJPEG(mime string, data []byte) (picture, bool) {
	sum := sha256.Sum256(append([]byte("jpeg\x00"+mime+"\x00"), data...))
	key := string(sum[:])
	if v, hit := repainted.Get(key); hit {
		if len(v) < 3 {
			return picture{}, false
		}
		return picture{"image/jpeg", []byte(v[2:]), uint16(v[0])<<8 | uint16(v[1])}, true
	}
	p, ok := reencode(data)
	if !ok {
		repainted.Put(key, "")
		return picture{}, false
	}
	repainted.Put(key, string([]byte{byte(p.turn >> 8), byte(p.turn)})+string(p.data))
	return p, true
}

// reencode decodes a JPEG file and writes its pixels again as a JPEG. ok is false for a file
// it does not take: one with a colour profile to apply (that is applied when it is drawn as
// a PNG), one the decoder refuses (cut short, arithmetic, lossless, more than 8 bits) or one
// that does not come out as grey, YCbCr or RGB (CMYK, for one). The EXIF rotation is not
// applied to the pixels: it goes along as turn, for the drawing to apply.
func reencode(data []byte) (p picture, ok bool) {
	w, h, ok := dimensions("image/jpeg", data)
	if !ok || w*h > maxImagePixels {
		return p, false
	}
	profile, turn := jpegMetadata(data)
	if readTone(profile) != nil {
		return p, false
	}
	img, err := jpeg.Decode(bytes.NewReader(data))
	if err != nil || img.Bounds().Dx() != w || img.Bounds().Dy() != h {
		return p, false
	}
	switch img.(type) {
	case *stdimage.Gray, *stdimage.YCbCr, *stdimage.RGBA:
	default:
		return p, false
	}
	var out bytes.Buffer
	if err := jpeg.Encode(&out, img, &jpeg.Options{Quality: reencodeQuality}); err != nil {
		return p, false
	}
	return picture{"image/jpeg", out.Bytes(), turn}, true
}

// turned is the matrix that puts a file's pixels the way its EXIF rotation says, in the
// 1000 by 1000 square the picture is drawn in. The square makes it right whatever the
// shape of the photo: the pixels are stretched to it, turned in it, and the symbol is
// stretched to the box of the element.
func turned(turn uint16) string {
	m := map[uint16]string{
		2: "-1 0 0 1 1000 0", 3: "-1 0 0 -1 1000 1000", 4: "1 0 0 -1 0 1000", 5: "0 1 1 0 0 0",
		6: "0 1 -1 0 1000 0", 7: "0 -1 -1 0 1000 1000", 8: "0 -1 1 0 0 1000",
	}[turn]
	if m == "" {
		return ""
	}
	return fmt.Sprintf(` transform="matrix(%s)"`, m)
}
