package render

// An image file holds more than the editor shows: comments, text blocks, the EXIF
// thumbnail of the picture before it was cut, data after the end, other frames.
// cleanImage keeps what is needed to paint the first frame.

import (
	"bytes"
	"encoding/binary"
	"hash/crc32"
)

var cleaners = map[string]func([]byte) ([]byte, bool){
	"image/png":  cleanPNG,
	"image/jpeg": cleanJPEG,
	"image/jfif": cleanJPEG,
	"image/gif":  cleanGIF,
	"image/webp": cleanWebP,
}

// cleanable reports whether the public picture can carry files of this type. SVG and
// the rarer formats cannot be cleaned here.
func cleanable(mime string) bool { return cleaners[mime] != nil }

// cleanImage returns the file with its pixels only; ok is false when it cannot be read.
func cleanImage(mime string, data []byte) ([]byte, bool) {
	clean := cleaners[mime]
	if clean == nil {
		return nil, false
	}
	return clean(data)
}

// orientation reads the EXIF rotation of a TIFF block; 0 when there is none to apply.
// Dropping it would show the picture turned.
func orientation(tiff []byte) uint16 {
	if len(tiff) < 8 {
		return 0
	}
	var order binary.ByteOrder = binary.BigEndian
	if string(tiff[:2]) == "II" {
		order = binary.LittleEndian
	}
	at := int(order.Uint32(tiff[4:]))
	if at < 8 || at > len(tiff)-2 {
		return 0
	}
	for i := range int(order.Uint16(tiff[at:])) {
		entry := at + 2 + 12*i
		if entry+12 > len(tiff) {
			break
		}
		if order.Uint16(tiff[entry:]) == 0x0112 {
			if v := order.Uint16(tiff[entry+8:]); v >= 2 && v <= 8 {
				return v
			}
			break
		}
	}
	return 0
}

// onlyOrientation is a TIFF block that says the rotation and nothing else.
func onlyOrientation(v uint16) []byte {
	out := []byte{'M', 'M', 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0}
	binary.BigEndian.PutUint16(out[18:], v)
	return out
}

var pngSignature = []byte("\x89PNG\r\n\x1a\n")

// cleanPNG keeps the chunks that paint the still picture.
func cleanPNG(data []byte) ([]byte, bool) {
	if !bytes.HasPrefix(data, pngSignature) {
		return nil, false
	}
	out := append([]byte{}, pngSignature...)
	chunk := func(kind string, body []byte) {
		out = binary.BigEndian.AppendUint32(out, uint32(len(body)))
		start := len(out)
		out = append(append(out, kind...), body...)
		out = binary.BigEndian.AppendUint32(out, crc32.ChecksumIEEE(out[start:]))
	}
	for rest := data[len(pngSignature):]; len(rest) >= 12; {
		size := int(binary.BigEndian.Uint32(rest))
		if size < 0 || size > len(rest)-12 {
			return nil, false
		}
		kind, body := string(rest[4:8]), rest[8:8+size]
		switch kind {
		case "IHDR", "PLTE", "IDAT", "tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "sBIT", "pHYs", "cICP":
			chunk(kind, body)
		case "eXIf":
			if v := orientation(body); v != 0 {
				chunk(kind, onlyOrientation(v))
			}
		case "IEND":
			chunk(kind, nil)
			return out, true
		}
		rest = rest[12+size:]
	}
	return nil, false
}

// cleanJPEG drops comments, application blocks (and the thumbnails in them) and
// whatever follows the end of the first picture.
func cleanJPEG(data []byte) ([]byte, bool) {
	if len(data) < 4 || data[0] != 0xff || data[1] != 0xd8 {
		return nil, false
	}
	out := []byte{0xff, 0xd8}
	segment := func(marker byte, body []byte) {
		out = append(out, 0xff, marker)
		out = binary.BigEndian.AppendUint16(out, uint16(len(body)+2))
		out = append(out, body...)
	}
	for i := 2; i+1 < len(data); {
		if data[i] != 0xff {
			return nil, false
		}
		marker := data[i+1]
		switch {
		case marker == 0xff: // fill byte
			i++
			continue
		case marker == 0xd9:
			return append(out, 0xff, 0xd9), true
		case marker == 0x01 || marker >= 0xd0 && marker <= 0xd7:
			out = append(out, 0xff, marker)
			i += 2
			continue
		}
		if i+4 > len(data) {
			break
		}
		size := int(binary.BigEndian.Uint16(data[i+2:]))
		if size < 2 || i+2+size > len(data) {
			return nil, false
		}
		body := data[i+4 : i+2+size]
		i += 2 + size
		switch {
		case marker == 0xe0:
			if len(body) >= 12 && string(body[:5]) == "JFIF\x00" {
				segment(marker, append(append([]byte{}, body[:12]...), 0, 0)) // no thumbnail
			}
		case marker == 0xe1:
			if len(body) > 6 && string(body[:6]) == "Exif\x00\x00" {
				if v := orientation(body[6:]); v != 0 {
					segment(marker, append([]byte("Exif\x00\x00"), onlyOrientation(v)...))
				}
			}
		case marker == 0xe2:
			if bytes.HasPrefix(body, []byte("ICC_PROFILE\x00")) {
				segment(marker, body)
			}
		case marker == 0xee:
			if bytes.HasPrefix(body, []byte("Adobe")) && len(body) >= 12 {
				segment(marker, body[:12])
			}
		case !codes(marker): // comments, other blocks and markers that paint nothing
		default:
			segment(marker, body)
			if marker != 0xda {
				continue
			}
			// The coded picture runs to the next marker that is not part of it.
			end := i
			for end+1 < len(data) && (data[end] != 0xff || data[end+1] == 0 || data[end+1] >= 0xd0 && data[end+1] <= 0xd7) {
				end++
			}
			if end+1 >= len(data) {
				return nil, false
			}
			out = append(out, data[i:end]...)
			i = end
		}
	}
	return nil, false
}

// codes reports whether a segment is one the picture is decoded from: frames, tables,
// the restart interval, the line count and scans.
func codes(marker byte) bool {
	switch {
	case marker == 0xc8:
		return false
	case marker >= 0xc0 && marker <= 0xcf:
		return true
	}
	return marker >= 0xda && marker <= 0xdf && marker != 0xd9
}

// cleanGIF keeps the first frame.
func cleanGIF(data []byte) ([]byte, bool) {
	if len(data) < 13 || string(data[:6]) != "GIF87a" && string(data[:6]) != "GIF89a" {
		return nil, false
	}
	table := func(flags byte) int {
		if flags&0x80 == 0 {
			return 0
		}
		return 3 << (flags&7 + 1)
	}
	// blocks returns where the run of sized blocks starting at i ends.
	blocks := func(i int) int {
		for i < len(data) {
			if data[i] == 0 {
				return i + 1
			}
			i += 1 + int(data[i])
		}
		return -1
	}
	i := 13 + table(data[10])
	if i > len(data) {
		return nil, false
	}
	out := append([]byte{}, data[:i]...)
	for i+1 < len(data) {
		switch data[i] {
		case 0x21:
			end := blocks(i + 2)
			if end < 0 {
				return nil, false
			}
			if data[i+1] == 0xf9 && end-i == 8 { // transparency of the frame
				out = append(out, data[i:end]...)
			}
			i = end
		case 0x2c:
			if i+10 > len(data) {
				return nil, false
			}
			start := i + 10 + table(data[i+9])
			end := blocks(start + 1) // after the minimum code size
			if start >= len(data) || end < 0 {
				return nil, false
			}
			return append(append(out, data[i:end]...), 0x3b), true
		default:
			return nil, false
		}
	}
	return nil, false
}

// cleanWebP drops the metadata chunks; an animation is refused.
func cleanWebP(data []byte) ([]byte, bool) {
	if len(data) < 20 || string(data[:4]) != "RIFF" || string(data[8:12]) != "WEBP" {
		return nil, false
	}
	size := int(binary.LittleEndian.Uint32(data[4:]))
	if size < 4 || size > len(data)-8 {
		return nil, false
	}
	out := append([]byte{}, data[:12]...)
	flags, turn := -1, uint16(0)
	chunk := func(kind string, body []byte) {
		out = append(out, kind...)
		out = binary.LittleEndian.AppendUint32(out, uint32(len(body)))
		out = append(out, body...)
		if len(body)%2 == 1 {
			out = append(out, 0)
		}
	}
	for rest := data[12 : 8+size]; len(rest) >= 8; {
		n := int(binary.LittleEndian.Uint32(rest[4:]))
		if n < 0 || n > len(rest)-8 {
			return nil, false
		}
		kind, body := string(rest[:4]), rest[8:8+n]
		switch kind {
		case "VP8X":
			flags = len(out) + 8
			chunk(kind, body)
		case "VP8 ", "VP8L", "ALPH", "ICCP":
			chunk(kind, body)
		case "EXIF":
			turn = orientation(bytes.TrimPrefix(body, []byte("Exif\x00\x00")))
		case "ANIM", "ANMF":
			return nil, false
		}
		rest = rest[min(8+n+n%2, len(rest)):]
	}
	if flags >= 0 && flags < len(out) {
		out[flags] &^= 0x08 | 0x04 // no EXIF, no XMP
		if turn != 0 {
			out[flags] |= 0x08
			chunk("EXIF", onlyOrientation(turn))
		}
	}
	binary.LittleEndian.PutUint32(out[4:], uint32(len(out)-8))
	return out, true
}
