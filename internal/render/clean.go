package render

// An image file holds more than the editor shows: comments, text blocks, the EXIF
// thumbnail of the picture before it was cut, data after the end, other frames.
// cleanImage keeps what is needed to paint the first frame.

import (
	"bytes"
	"compress/zlib"
	"encoding/binary"
	"hash/crc32"
	"io"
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
	var head pngHeader
	var pixels []byte
	seen := map[string]bool{}
	for rest := data[len(pngSignature):]; len(rest) >= 12; {
		size := int(binary.BigEndian.Uint32(rest))
		if size < 0 || size > len(rest)-12 {
			return nil, false
		}
		kind, body := string(rest[4:8]), rest[8:8+size]
		if !seen["IHDR"] {
			var ok bool
			if head, ok = readPNGHeader(kind, body); !ok {
				return nil, false
			}
		}
		switch {
		case kind == "IDAT":
			pixels = append(pixels, body...)
		case kind == "IEND":
			n, ok := head.stream(pixels)
			if !ok {
				return nil, false
			}
			chunk("IDAT", pixels[:n])
			chunk(kind, nil)
			return out, true
		case kind == "eXIf":
			if v := orientation(body); v != 0 && !seen[kind] {
				chunk(kind, onlyOrientation(v))
			}
		case !seen[kind] && head.accepts(kind, body):
			chunk(kind, body)
		}
		seen[kind] = true
		rest = rest[12+size:]
	}
	return nil, false
}

type pngHeader struct {
	width, height         int
	depth, colour, scheme int
}

func readPNGHeader(kind string, body []byte) (pngHeader, bool) {
	if kind != "IHDR" || len(body) != 13 || body[10] != 0 || body[11] != 0 || body[12] > 1 {
		return pngHeader{}, false
	}
	h := pngHeader{int(binary.BigEndian.Uint32(body)), int(binary.BigEndian.Uint32(body[4:])), int(body[8]), int(body[9]), int(body[12])}
	switch h.depth {
	case 1, 2, 4, 8, 16:
	default:
		return h, false
	}
	return h, h.channels() > 0 && h.width > 0 && h.height > 0 && h.width <= 1<<20 && h.height <= 1<<20
}

func (h pngHeader) channels() int {
	switch h.colour {
	case 0, 3:
		return 1
	case 2:
		return 3
	case 4:
		return 2
	case 6:
		return 4
	}
	return 0
}

func (h pngHeader) accepts(kind string, body []byte) bool {
	size := len(body)
	switch kind {
	case "IHDR":
		return size == 13
	case "PLTE":
		return h.colour == 3 && size > 0 && size%3 == 0 && size <= 3<<min(h.depth, 8)
	case "tRNS":
		switch h.colour {
		case 0:
			return size == 2
		case 2:
			return size == 6
		case 3:
			return size > 0 && size <= 1<<min(h.depth, 8)
		}
	case "gAMA":
		return size == 4
	case "cHRM":
		return size == 32
	case "sRGB":
		return size == 1 && body[0] <= 3
	case "sBIT":
		want := h.channels()
		if h.colour == 3 {
			want = 3
		}
		if size != want {
			return false
		}
		for _, v := range body {
			if v == 0 || v > 16 {
				return false
			}
		}
		return true
	case "pHYs":
		return size == 9 && body[8] <= 1
	case "cICP":
		return size == 4 && body[2] == 0 && body[3] <= 1
	}
	return false
}

// stream returns the length of the compressed data the header accounts for.
func (h pngHeader) stream(data []byte) (int, bool) {
	row := func(width int) int64 { return 1 + (int64(width)*int64(h.depth*h.channels())+7)/8 }
	want := int64(h.height) * row(h.width)
	if h.scheme == 1 {
		want = 0
		for _, p := range [7][4]int{{0, 0, 8, 8}, {4, 0, 8, 8}, {0, 4, 4, 8}, {2, 0, 4, 4}, {0, 2, 2, 4}, {1, 0, 2, 2}, {0, 1, 1, 2}} {
			w, rows := (h.width-p[0]+p[2]-1)/p[2], (h.height-p[1]+p[3]-1)/p[3]
			if w > 0 && rows > 0 {
				want += int64(rows) * row(w)
			}
		}
	}
	if want > maxDecoded {
		return 0, false
	}
	src := bytes.NewReader(data)
	z, err := zlib.NewReader(src)
	if err != nil {
		return 0, false
	}
	defer z.Close()
	got, err := io.Copy(io.Discard, io.LimitReader(z, want+1))
	if err != nil || got != want {
		return 0, false
	}
	return len(data) - src.Len(), true
}

// maxDecoded bounds how much one image is expanded while it is read.
const maxDecoded = 512 << 20

func cleanJPEG(data []byte) ([]byte, bool) {
	if len(data) < 4 || data[0] != 0xff || data[1] != 0xd8 {
		return nil, false
	}
	out := []byte{0xff, 0xd8}
	var seen jpegState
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
		case marker == 0xee:
			if bytes.HasPrefix(body, []byte("Adobe")) && len(body) >= 12 && body[11] <= 2 {
				segment(marker, []byte{'A', 'd', 'o', 'b', 'e', 0, 100, 0, 0, 0, 0, body[11]})
			}
		case !seen.kept(marker):
		case !seen.accepts(marker, body):
			return nil, false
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

type jpegState struct {
	frame  bool
	quant  [4]bool
	tables [2][4]bool
}

func (*jpegState) kept(marker byte) bool {
	switch marker {
	case 0xc0, 0xc1, 0xc2, 0xc4, 0xda, 0xdb, 0xdd:
		return true
	}
	return false
}

func (s *jpegState) accepts(marker byte, body []byte) bool {
	switch marker {
	case 0xc0, 0xc1, 0xc2:
		if s.frame || len(body) < 6 || body[5] < 1 || body[5] > 4 || len(body) != 6+3*int(body[5]) {
			return false
		}
		s.frame = true
	case 0xdd:
		return len(body) == 2
	case 0xda:
		if !s.frame || len(body) < 1 || body[0] < 1 || body[0] > 4 || len(body) != 4+2*int(body[0]) {
			return false
		}
		s.tables = [2][4]bool{}
	case 0xdb:
		for len(body) > 0 {
			precision, id := body[0]>>4, body[0]&15
			size := 1 + 64*(int(precision)+1)
			if precision > 1 || id > 3 || s.quant[id] || len(body) < size {
				return false
			}
			s.quant[id], body = true, body[size:]
		}
	case 0xc4:
		for len(body) > 0 {
			if len(body) < 17 {
				return false
			}
			class, id := body[0]>>4, body[0]&15
			if class > 1 || id > 3 || s.tables[class][id] {
				return false
			}
			count := 0
			for _, c := range body[1:17] {
				count += int(c)
			}
			if count > 256 || len(body) < 17+count {
				return false
			}
			var used [256]bool
			for _, v := range body[17 : 17+count] {
				if used[v] || class == 0 && v > 16 {
					return false
				}
				used[v] = true
			}
			s.tables[class][id], body = true, body[17+count:]
		}
	}
	return true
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
	seen := map[string]bool{}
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
			if len(body) != 10 || len(out) != 12 {
				return nil, false
			}
			flags = len(out) + 8
			chunk(kind, append([]byte{body[0] & 0x10, 0, 0, 0}, body[4:]...))
		case "VP8 ", "VP8L", "ALPH":
			slot := kind
			if kind == "VP8L" {
				slot = "VP8 "
			}
			if seen[slot] {
				return nil, false
			}
			seen[slot] = true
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
