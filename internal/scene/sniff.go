package scene

import (
	"bytes"
	"net/http"
)

// svgHead is how far into a file the <svg> tag of a picture is looked for: past a
// declaration, a DOCTYPE and the comments some editors write first.
const svgHead = 64 << 10

// ImageType reads what a file is from its bytes. It answers the type to keep: the one the
// bytes say, which may be another picture than declared (a JPEG named .png is common, and
// still a picture). It answers false for anything that is not one of ImageTypes. An SVG is
// a document, so its type is never guessed: only a file declared as one is taken as one.
func ImageType(declared string, data []byte) (string, bool) {
	switch t := http.DetectContentType(data); t {
	case "image/png", "image/gif", "image/webp", "image/bmp", "image/x-icon":
		return t, true
	case "image/jpeg":
		if declared == "image/jfif" {
			return declared, true
		}
		return t, true
	}
	if len(data) >= 12 && string(data[4:8]) == "ftyp" {
		// The brands follow, four bytes each; the first box says how long the list is.
		head := data[8:min(len(data), 64)]
		if bytes.Contains(head, []byte("avif")) || bytes.Contains(head, []byte("avis")) {
			return "image/avif", true
		}
		return "", false
	}
	if declared == "image/svg+xml" && bytes.Contains(data[:min(len(data), svgHead)], []byte("<svg")) {
		return declared, true
	}
	return "", false
}
