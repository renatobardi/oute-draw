//go:build ignore

// Gera quadro-branco.png: um desenho sintético, em tom de quadro branco, usado como foto de
// referência nos testes (#149). Rodar: go run gerar_quadro.go
package main

import (
	"image"
	"image/color"
	"image/png"
	"math/rand/v2"
	"os"

	"golang.org/x/image/font"
	"golang.org/x/image/font/basicfont"
	"golang.org/x/image/math/fixed"
)

func main() {
	const w, h = 640, 360
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	rng := rand.New(rand.NewPCG(149, 20))
	// A luz de uma foto: um degradê suave e um pouco de ruído.
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			v := 236 + uint8(14*x/w) - uint8(10*y/h) + uint8(rng.IntN(5))
			img.Set(x, y, color.RGBA{v, v, v - 4, 255})
		}
	}
	ink := color.RGBA{20, 28, 80, 255}
	box := func(x, y int, label string) {
		for t := 0; t < 3; t++ {
			r := image.Rect(x+t, y+t, x+130-t, y+60-t)
			for i := r.Min.X; i < r.Max.X; i++ {
				img.Set(i, r.Min.Y, ink)
				img.Set(i, r.Max.Y-1, ink)
			}
			for j := r.Min.Y; j < r.Max.Y; j++ {
				img.Set(r.Min.X, j, ink)
				img.Set(r.Max.X-1, j, ink)
			}
		}
		d := &font.Drawer{Dst: img, Src: image.NewUniform(ink), Face: basicfont.Face7x13,
			Dot: fixed.P(x+16, y+34)}
		d.DrawString(label)
	}
	arrow := func(x1, y, x2 int) {
		for x := x1; x < x2; x++ {
			for t := -1; t <= 1; t++ {
				img.Set(x, y+t, ink)
			}
		}
		for k := 0; k < 9; k++ {
			for t := -k / 2; t <= k/2; t++ {
				img.Set(x2-k, y+t, ink)
			}
		}
	}
	box(30, 60, "Navegador")
	box(250, 60, "oauth2-proxy")
	box(470, 60, "App Go")
	box(470, 230, "Postgres")
	arrow(160, 90, 250)
	arrow(380, 90, 470)
	// Seta para baixo, do App ao Postgres.
	for y := 120; y < 230; y++ {
		for t := -1; t <= 1; t++ {
			img.Set(535+t, y, ink)
		}
	}
	for k := 0; k < 9; k++ {
		for t := -k / 2; t <= k/2; t++ {
			img.Set(535+t, 230-k, ink)
		}
	}
	f, err := os.Create("quadro-branco.png")
	if err != nil {
		panic(err)
	}
	defer f.Close()
	if err := png.Encode(f, img); err != nil {
		panic(err)
	}
}
