package svgicon

import (
	"fmt"
	"strings"
	"testing"
)

// What could be sent to the library before the corners and the transparency were read is
// still accepted (#398). Every case here was painted then: a stop whose offset or opacity is
// blank, a radius that is not a length, and files that grow when they are rewritten.
func TestWhatWasAcceptedStillIs(t *testing.T) {
	cases := map[string]string{}
	blank := []string{"", " ", "\n\t", "0", "0.25", ".5", "50%", " 1 "}
	for _, offset := range blank {
		for _, opacity := range []string{"", " ", "\n", ".5"} {
			cases[fmt.Sprintf("parada com offset %q e stop-opacity %q", offset, opacity)] = fmt.Sprintf(
				`<linearGradient id="g"><stop offset="%s" stop-color="#f00" stop-opacity="%s"/><stop offset="1" stop-color="#00f"/></linearGradient><rect width="24" height="24" fill="url(#g)"/>`, offset, opacity)
		}
	}
	// "" is the attribute left out.
	radii := []string{"", "0", "4", "7%", "4px", "4pt", "1e1", "-1", "nan", "inf"}
	for _, rx := range radii {
		for _, ry := range radii {
			attrs := ""
			if rx != "" {
				attrs += ` rx="` + rx + `"`
			}
			if ry != "" {
				attrs += ` ry="` + ry + `"`
			}
			cases["rect"+attrs] = `<rect width="24" height="24" fill="#f00"` + attrs + `/>`
		}
	}
	// As many as the size allows of what is written longer than it came.
	many := func(one string) string {
		var b strings.Builder
		for b.Len()+len(one) < MaxSize-1024 && strings.Count(b.String(), "<") < maxElements-8 {
			b.WriteString(one)
		}
		return b.String()
	}
	veil := `<linearGradient id="g"><stop stop-color="#fff" stop-opacity=".15"/></linearGradient>`
	cases["muitos rects com um raio em porcentagem"] = many(`<rect width="24" height="24" rx="7%"/>`)
	cases["muitos rects com um raio em porcentagem, o mais curto"] = many(`<rect rx="7%" width="9" height="9"/>`)
	square := `<rect width="24" height="24"/>`
	cases["muitas classes com um gradiente transparente"] = `<style>` + strings.Repeat("a{b:url(#g)}", 5000) + `</style>` + veil + square
	cases["um style muito longo com um gradiente transparente"] = veil + `<rect width="24" height="24" style="` + strings.Repeat("fill:url(#g);", 4900) + `"/>`
	cases["muitos elementos com preenchimento e contorno transparentes"] = veil + many(`<path d="M0 0h9v9z" fill="url(#g)" stroke="url(#g)"/>`)

	// Painted here and not in the child process: the same code, and there are too many cases
	// to start one for each.
	for name, body := range cases {
		in := icon(body)
		if len(in) > MaxSize {
			t.Fatalf("%s: %d bytes, more than MaxSize", name, len(in))
		}
		clean, err := Clean([]byte(in))
		if err == nil {
			_, err = paint(clean)
		}
		if err != nil {
			t.Errorf("%s: %v", name, err)
		}
	}
}
