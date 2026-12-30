package svgicon

import (
	"bytes"
	"context"
	"image/color"
	"image/png"
	"testing"
)

// The painter keeps a colour and throws its alpha away. A gradient made see-through by
// stop-opacity was painted solid: the left leg of azure-a, under a shadow of 30% black, came
// out black, and fill="rgba(…, .6)" came out dark and opaque (azure-horizondb) (#398).
func TestSeeThroughColoursStaySeeThrough(t *testing.T) {
	grad := func(stops string) string { return `<defs><linearGradient id="g">` + stops + `</linearGradient></defs>` }
	half := grad(`<stop stop-color="#f00" stop-opacity=".5"/><stop offset="1" stop-color="#00f" stop-opacity=".5"/>`)
	full := `width="24" height="24"`
	// want is the colour of the middle of the icon, not premultiplied.
	for name, c := range map[string]struct {
		body string
		want color.NRGBA
	}{
		"as duas paradas pela metade": {half + `<rect ` + full + ` fill="url(#g)"/>`, color.NRGBA{128, 0, 128, 128}},
		// As the browser paints it: the colour goes to blue while the opacity goes to nothing.
		"a parada invisível tinge o trecho até ela": {grad(`<stop stop-color="#f00"/><stop offset="1" stop-color="#00f" stop-opacity="0"/>`) +
			`<rect ` + full + ` fill="url(#g)"/>`, color.NRGBA{170, 0, 85, 128}},
		"sombra sobre uma cor": {grad(`<stop stop-opacity="0.3"/><stop offset="1" stop-opacity="0"/>`) +
			`<rect ` + full + ` fill="#00f"/><rect ` + full + ` fill="url(#g)"/>`, color.NRGBA{0, 0, 217, 255}},
		"toda invisível": {grad(`<stop stop-color="#f00" stop-opacity="0"/>`) +
			`<rect ` + full + ` fill="#00f"/><rect ` + full + ` fill="url(#g)"/>`, color.NRGBA{0, 0, 255, 255}},
		"em porcentagem e no style": {grad(`<stop stop-color="#f00" stop-opacity="50%"/><stop offset="1" style="stop-color:#f00;stop-opacity:.5"/>`) +
			`<rect ` + full + ` fill="url(#g)"/>`, color.NRGBA{255, 0, 0, 128}},
		"stop-opacity ilegível conta como não dito": {grad(`<stop stop-color="#f00" stop-opacity="meio"/>`) + `<rect ` + full + ` fill="url(#g)"/>`,
			color.NRGBA{255, 0, 0, 255}},
		"offset em branco vale 0": {grad("<stop offset=\" \n\" stop-color=\"#f00\"/><stop offset=\"1\" stop-color=\"#00f\"/>") +
			`<rect ` + full + ` fill="url(#g)"/>`, color.NRGBA{128, 0, 128, 255}},
		"stop-opacity em branco conta como não dito": {grad("<stop stop-color=\"#f00\" stop-opacity=\" \n\"/>") + `<rect ` + full + ` fill="url(#g)"/>`,
			color.NRGBA{255, 0, 0, 255}},
		"atributo em branco deixa valer o style": {grad(`<stop stop-color="#f00" stop-opacity=" " style="stop-opacity:.5"/>`) +
			`<rect ` + full + ` fill="url(#g)"/>`, color.NRGBA{255, 0, 0, 128}},
		"stop-opacity numa classe": {`<style>.s{stop-opacity:.5}</style>` + grad(`<stop class="s" stop-color="#f00"/>`) +
			`<rect ` + full + ` fill="url(#g)"/>`, color.NRGBA{255, 0, 0, 128}},
		"cor e transparência numa de duas classes": {`<style>.x{fill:#000} .y, .s{stop-color:#f00;stop-opacity:.5}</style>` + grad(`<stop class="x s"/>`) +
			`<rect ` + full + ` fill="url(#g)"/>`, color.NRGBA{255, 0, 0, 128}},
		"o style da parada vence o atributo": {grad(`<stop stop-color="#00f" stop-opacity="1" style="STOP-COLOR:#f00;stop-opacity:.5"/>`) +
			`<rect ` + full + ` fill="url(#g)"/>`, color.NRGBA{255, 0, 0, 128}},
		"a classe vence o atributo": {`<style>.s{stop-color:#f00;stop-opacity:.5}</style>` + grad(`<stop class="s" stop-color="#00f" stop-opacity="1"/>`) +
			`<rect ` + full + ` fill="url(#g)"/>`, color.NRGBA{255, 0, 0, 128}},
		"o style vence a classe": {`<style>.s{stop-color:#00f;stop-opacity:1}</style>` + grad(`<stop class="s" style="stop-color:#f00;stop-opacity:.5"/>`) +
			`<rect ` + full + ` fill="url(#g)"/>`, color.NRGBA{255, 0, 0, 128}},
		"parada em rgba": {grad(`<stop stop-color="rgba(255,0,0,.5)"/>`) + `<rect ` + full + ` fill="url(#g)"/>`, color.NRGBA{255, 0, 0, 128}},
		"no contorno":    {half + `<path d="M0 12h24" stroke="url(#g)" stroke-width="12" fill="none"/>`, color.NRGBA{128, 0, 128, 128}},
		"no style":       {half + `<rect ` + full + ` style="fill:url(#g)"/>`, color.NRGBA{128, 0, 128, 128}},
		"numa classe":    {`<style>.a{fill:url(#g)}</style>` + half + `<rect ` + full + ` class="a"/>`, color.NRGBA{128, 0, 128, 128}},
		"herdada do grupo, e o filho com cor sólida não herda": {half + `<g fill="url(#g)"><rect width="1" height="1"/><rect ` + full + ` fill="#0f0"/></g>`,
			color.NRGBA{0, 255, 0, 255}},
		"por use":                        {half + `<defs><rect id="r" ` + full + `/></defs><use href="#r" fill="url(#g)"/>`, color.NRGBA{128, 0, 128, 128}},
		"com o fill-opacity do elemento": {half + `<rect ` + full + ` fill="url(#g)" fill-opacity=".5"/>`, color.NRGBA{128, 0, 128, 64}},
		"rgba direto no fill":            {`<rect ` + full + ` fill="rgba(6, 103, 195, .5)"/>`, color.NRGBA{6, 103, 195, 128}},
		"rgba direto no stroke":          {`<path d="M0 12h24" stroke="rgba(255,0,0,.5)" stroke-width="12" fill="none"/>`, color.NRGBA{255, 0, 0, 128}},
	} {
		out, err := NewPainter().PNG(context.Background(), []byte(icon(c.body)))
		if err != nil {
			t.Errorf("%s: %v", name, err)
			continue
		}
		img, err := png.Decode(bytes.NewReader(out))
		if err != nil {
			t.Fatal(err)
		}
		got := color.NRGBAModel.Convert(img.At(Side/2, Side/2)).(color.NRGBA)
		for i, pair := range [][2]uint8{{got.R, c.want.R}, {got.G, c.want.G}, {got.B, c.want.B}, {got.A, c.want.A}} {
			// Rounding, and what going through premultiplied pixels and back loses.
			if d := int(pair[0]) - int(pair[1]); d < -4 || d > 4 {
				t.Errorf("%s: the middle is %v, want %v (channel %d)", name, got, c.want, i)
				break
			}
		}
	}
}
