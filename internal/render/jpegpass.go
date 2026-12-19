package render

import (
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"fmt"
	"image/jpeg"
)

// A photo is the biggest thing a picture carries, and as a PNG it is several times
// the size of the JPEG it came from. So a JPEG goes out as a JPEG, without being
// decoded and written again: only the parts that draw it are copied. Everything
// else (comments, EXIF, thumbnails, vendor blocks, whatever follows the end of the
// image) is left behind.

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

// keepJPEG copies the image of a JPEG file as it is.
func keepJPEG(mime string, data []byte) (picture, bool) {
	sum := sha256.Sum256(append([]byte("jpeg\x00"+mime+"\x00"), data...))
	key := string(sum[:])
	if v, hit := repainted.Get(key); hit {
		if len(v) < 3 {
			return picture{}, false
		}
		return picture{"image/jpeg", []byte(v[2:]), uint16(v[0])<<8 | uint16(v[1])}, true
	}
	p, ok := strip(data)
	if !ok {
		repainted.Put(key, "")
		return picture{}, false
	}
	repainted.Put(key, string([]byte{byte(p.turn >> 8), byte(p.turn)})+string(p.data))
	return p, true
}

// strip keeps of a JPEG file the tables, the frame and the scans, each segment only if
// it is exactly the size its kind has. ok is false for a file it does not take as it
// is: one with a colour profile to apply, an arithmetic or lossless one, one with more
// than 8 bits or with other than 1 or 3 components, one with an Adobe block (it changes
// what the colours mean) or one that is cut short.
func strip(data []byte) (p picture, ok bool) {
	w, h, ok := dimensions("image/jpeg", data)
	if !ok || w*h > maxImagePixels || len(data) < 4 || data[0] != 0xff || data[1] != 0xd8 {
		return p, false
	}
	profile, turn := jpegMetadata(data)
	if readTone(profile) != nil {
		return p, false
	}
	out := []byte{0xff, 0xd8}
	var framed, scanned bool
	for i := 2; ; {
		for i+1 < len(data) && data[i] == 0xff && data[i+1] == 0xff {
			i++ // fill bytes before a marker
		}
		if i+2 > len(data) || data[i] != 0xff {
			return p, false
		}
		marker := data[i+1]
		if marker == 0xd9 {
			break
		}
		if i+4 > len(data) {
			return p, false
		}
		size := int(binary.BigEndian.Uint16(data[i+2:]))
		if size < 2 || i+2+size > len(data) {
			return p, false
		}
		body, segment := data[i+4:i+2+size], data[i:i+2+size]
		i += 2 + size
		switch {
		case marker == 0xdb && dqt(body), marker == 0xc4 && dht(body), marker == 0xdd && len(body) == 2:
			out = append(out, segment...)
		case marker == 0xc0 || marker == 0xc1 || marker == 0xc2:
			if framed || len(body) < 6 || body[0] != 8 || (body[5] != 1 && body[5] != 3) || len(body) != 6+3*int(body[5]) {
				return p, false
			}
			framed = true
			out = append(out, segment...)
		case marker == 0xda:
			if !framed || len(body) < 1 || len(body) != 1+2*int(body[0])+3 || body[0] < 1 || body[0] > 3 {
				return p, false
			}
			start := i
			for i < len(data) {
				if data[i] != 0xff {
					i++
					continue
				}
				// Inside a scan 0xff is followed by 0 or by a restart; anything else is a marker.
				j := i + 1
				for j < len(data) && data[j] == 0xff {
					j++
				}
				if j >= len(data) {
					return p, false
				}
				if data[j] == 0 || data[j] >= 0xd0 && data[j] <= 0xd7 {
					i = j + 1
					continue
				}
				i = j - 1
				break
			}
			out = append(append(out, segment...), data[start:i]...)
			scanned = true
		case marker == 0xe0 || marker >= 0xe1 && marker <= 0xed || marker == 0xef || marker == 0xfe:
			// A block that holds no pixels: dropped.
		default:
			return p, false // Adobe, arithmetic, lossless, hierarchical, or not a marker at all
		}
	}
	if !framed || !scanned {
		return p, false
	}
	out = append(out, 0xff, 0xd9)
	// The file must decode whole: a JPEG the decoder refuses is not shown. Bytes the decoder
	// skips between the last pixels and the end marker cannot be told from the scan without
	// decoding its Huffman codes, so they are the one thing that is copied along.
	img, err := jpeg.Decode(bytes.NewReader(out))
	if err != nil || img.Bounds().Dx() != w || img.Bounds().Dy() != h {
		return p, false
	}
	return picture{"image/jpeg", out, turn}, true
}

// dqt tells whether a segment body is whole quantisation tables and nothing else.
func dqt(b []byte) bool {
	for len(b) > 0 {
		n := 65
		if b[0]>>4 == 1 {
			n = 129
		} else if b[0]>>4 != 0 {
			return false
		}
		if b[0]&0xf > 3 || len(b) < n {
			return false
		}
		b = b[n:]
	}
	return true
}

// dht tells whether a segment body is whole Huffman tables and nothing else.
func dht(b []byte) bool {
	for len(b) > 0 {
		if len(b) < 17 || b[0]>>4 > 1 || b[0]&0xf > 3 {
			return false
		}
		n := 0
		for _, c := range b[1:17] {
			n += int(c)
		}
		if n > 256 || len(b) < 17+n {
			return false
		}
		b = b[17+n:]
	}
	return true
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
