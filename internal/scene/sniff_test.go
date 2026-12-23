package scene

import (
	"strings"
	"testing"
)

func TestImageTypeComesFromTheBytes(t *testing.T) {
	png := "\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"
	jpeg := "\xff\xd8\xff\xe0\x00\x10JFIF"
	avif := "\x00\x00\x00\x1cftypavif\x00\x00\x00\x00mif1miaf"
	for _, c := range []struct{ declared, data, want string }{
		{"image/png", png, "image/png"},
		{"image/jpeg", png, "image/png"}, // named wrong, still a picture
		{"image/jpeg", jpeg, "image/jpeg"},
		{"image/jfif", jpeg, "image/jfif"},
		{"image/gif", "GIF89a\x01\x00", "image/gif"},
		{"image/webp", "RIFF\x24\x00\x00\x00WEBPVP8 ", "image/webp"},
		{"image/bmp", "BM\x46\x00", "image/bmp"},
		{"image/x-icon", "\x00\x00\x01\x00\x01\x00", "image/x-icon"},
		{"image/avif", avif, "image/avif"},
		{"image/svg+xml", `<svg xmlns="http://www.w3.org/2000/svg"/>`, "image/svg+xml"},
		{"image/svg+xml", "\ufeff<?xml version=\"1.0\"?><!-- " + strings.Repeat("a", 5000) + " --><svg/>", "image/svg+xml"},
		// Not pictures, whatever they say they are.
		{"image/png", "<html><script>alert(1)</script></html>", ""},
		{"image/png", `<svg xmlns="http://www.w3.org/2000/svg"/>`, ""}, // an SVG has to say it is one
		{"image/svg+xml", "<html></html>", ""},
		{"image/svg+xml", strings.Repeat(" ", svgHead) + "<svg/>", ""},
		{"image/avif", "\x00\x00\x00\x18ftypisom\x00\x00\x00\x00mp42", ""},
		{"image/avif", "\x00\x00\x00\x18ftyp", ""},
		{"image/png", "%PDF-1.7", ""},
		{"image/png", "PK\x03\x04", ""},
		{"image/png", "", ""},
		{"image/png", "\x89PN", ""},
	} {
		got, ok := ImageType(c.declared, []byte(c.data))
		if got != c.want || ok != (c.want != "") {
			t.Errorf("%s, %.20q: %q, %v; want %q", c.declared, c.data, got, ok, c.want)
		}
	}
}
