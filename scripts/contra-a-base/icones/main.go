// "Contra a base" do pintor de ícones (#398). O mesmo programa é compilado na base e no PR, e usa só o que os dois
// têm: os dois caminhos por onde um SVG vira PNG (o envio de ícone, svgicon, e o PNG do desenho, raster).
//
//	icones gera <semente> <n>   escreve n SVGs, um por linha em JSON
//	icones pinta                lê os SVGs e escreve, por linha, o hash dos PNGs (ou o erro)
//	icones carga <caso>         pinta o pior caso e escreve o tamanho e os segundos
//
// Fica de fora do sorteio o que o PR muda de propósito, porque ali a base e o PR devem diferir: retângulo com só um
// de rx e ry (a base o pinta de canto reto) e qualquer transparência vinda de stop-opacity ou de rgba() (a base a
// ignora no gradiente e pinta outra cor no rgba()). Os dois têm teste próprio: corners_test.go e alpha_test.go.
package main

import (
	"bufio"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"math/rand/v2"
	"os"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/renatobardi/oute-draw/internal/raster"
	"github.com/renatobardi/oute-draw/internal/render"
	"github.com/renatobardi/oute-draw/internal/svgicon"
)

const head = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">`

// piece é uma peça do desenho de um ícone; o sorteio cria, move, apaga, desfaz, repete e reordena peças.
type piece struct{ body, transform string }

func shape(r *rand.Rand) string {
	n := func(max int) int { return r.IntN(max) }
	color := func() string { return fmt.Sprintf("#%06x", n(1<<24)) }
	paint := color()
	switch n(5) {
	case 0:
		paint = fmt.Sprintf("url(#g%d)", n(3))
	case 1:
		paint = "currentColor"
	case 2:
		paint = "rgb(" + strconv.Itoa(n(256)) + "," + strconv.Itoa(n(256)) + ",0)"
	}
	extra := ""
	if n(4) == 0 {
		extra = fmt.Sprintf(` fill-opacity="0.%d"`, 1+n(9))
	}
	if n(5) == 0 {
		extra += fmt.Sprintf(` stroke="%s" stroke-width="%d"`, color(), 1+n(3))
	}
	// Recorte e texto saem raros: o envio recusa o arquivo que tem um, e só o desenho o pinta.
	kind := n(7)
	if n(30) == 0 {
		kind = 7 + n(2)
	}
	switch kind {
	case 0:
		return fmt.Sprintf(`<rect x="%d" y="%d" width="%d" height="%d" fill="%s"%s/>`, n(12), n(12), 1+n(12), 1+n(12), paint, extra)
	case 1:
		radius := 1 + n(6)
		return fmt.Sprintf(`<rect x="%d" y="%d" width="%d" height="%d" rx="%d" ry="%d" fill="%s"%s/>`, n(12), n(12), 1+n(12), 1+n(12), radius, 1+n(6), paint, extra)
	case 2:
		return fmt.Sprintf(`<circle cx="%d" cy="%d" r="%d" fill="%s"%s/>`, n(24), n(24), 1+n(8), paint, extra)
	case 3:
		return fmt.Sprintf(`<path d="M%d %dh%dv%dz" fill="%s"%s/>`, n(20), n(20), 1+n(12), 1+n(12), paint, extra)
	case 4:
		return fmt.Sprintf(`<ellipse cx="%d" cy="%d" rx="%d" ry="%d" style="fill:%s"%s/>`, n(24), n(24), 1+n(8), 1+n(8), paint, extra)
	case 5:
		return fmt.Sprintf(`<g fill="%s"><polygon points="%d,%d %d,%d %d,%d"/></g>`, paint, n(24), n(24), n(24), n(24), n(24), n(24))
	case 6:
		return fmt.Sprintf(`<defs><rect id="u" width="%d" height="%d"/></defs><use href="#u" x="%d" fill="%s"/>`, 1+n(10), 1+n(10), n(10), paint)
	case 7:
		return fmt.Sprintf(`<clipPath id="c"><rect width="%d" height="%d"/></clipPath>`, 1+n(24), 1+n(24))
	default:
		return fmt.Sprintf(`<text x="%d" y="%d">a</text>`, n(24), n(24))
	}
}

// gradients são os três do ícone, opacos, com as paradas sorteadas; um deles herda as paradas de outro. O offset sai
// em porcentagem, decimal, em branco ou não sai.
func gradients(r *rand.Rand) string {
	var b strings.Builder
	b.WriteString(`<defs>`)
	for i := range 2 {
		fmt.Fprintf(&b, `<linearGradient id="g%d">`, i)
		for s := range 1 + r.IntN(4) {
			offset := []string{
				fmt.Sprintf(` offset="%d%%"`, s*25), fmt.Sprintf(` offset=" 0.%d "`, s*25+r.IntN(5)), ` offset=" "`, "",
			}[r.IntN(4)]
			fmt.Fprintf(&b, `<stop%s stop-color="#%06x"/>`, offset, r.IntN(1<<24))
		}
		b.WriteString(`</linearGradient>`)
	}
	b.WriteString(`<radialGradient id="g2" href="#g0"/></defs>`)
	return b.String()
}

func generate(seed uint64, n int, out io.Writer) {
	r := rand.New(rand.NewPCG(seed, 398))
	enc := json.NewEncoder(out)
	var doc, undone []piece
	defs := gradients(r)
	first := false
	for i := range n {
		if i%40 == 0 { // outro arquivo
			doc, undone, defs, first = nil, nil, gradients(r), r.IntN(2) == 0
		}
		switch op := r.IntN(10); {
		case op < 4 || len(doc) == 0: // criar
			doc = append(doc, piece{body: shape(r)})
		case op == 4: // mover
			doc[r.IntN(len(doc))].transform = fmt.Sprintf("translate(%d %d) scale(1.%d)", r.IntN(6)-3, r.IntN(6)-3, r.IntN(9))
		case op == 5: // apagar
			at := r.IntN(len(doc))
			undone = append(undone, doc[at])
			doc = slices.Delete(doc, at, at+1)
		case op == 6 && len(undone) > 0: // desfazer
			doc, undone = append(doc, undone[len(undone)-1]), undone[:len(undone)-1]
		case op == 7: // repetir
			doc = append(doc, doc[r.IntN(len(doc))])
		case op == 8: // fora de ordem
			a, b := r.IntN(len(doc)), r.IntN(len(doc))
			doc[a], doc[b] = doc[b], doc[a]
		case op == 9: // os gradientes passam do fim para o começo, ou de volta
			first = !first
		} // senão, reabrir: o mesmo arquivo de novo
		if len(doc) > 24 {
			doc = doc[len(doc)-24:]
		}
		var b strings.Builder
		b.WriteString(head)
		if first {
			b.WriteString(defs)
		}
		for _, p := range doc {
			if p.transform == "" {
				b.WriteString(p.body)
			} else {
				b.WriteString(`<g transform="` + p.transform + `">` + p.body + `</g>`)
			}
		}
		if !first {
			b.WriteString(defs)
		}
		b.WriteString(`</svg>`)
		if err := enc.Encode(b.String()); err != nil {
			panic(err)
		}
	}
}

func scene(svg string, side int) raster.Request {
	el := func(kind, more string) json.RawMessage {
		return json.RawMessage(fmt.Sprintf(`{"id":"%s","type":%q,"x":0,"y":0,"width":%d,"height":%d,"angle":0,"strokeColor":"transparent","backgroundColor":"transparent","opacity":100,"groupIds":[],"isDeleted":false%s}`, kind, kind, side, side, more))
	}
	return raster.Request{Elements: []json.RawMessage{el("image", `,"fileId":"i","status":"saved"`)}, Width: side,
		Files: map[string]render.File{"i": {MimeType: "image/svg+xml", Data: []byte(svg)}}}
}

func result(png []byte, err error) string {
	if err != nil {
		return "erro: " + err.Error()
	}
	return fmt.Sprintf("%x", sha256.Sum256(png))[:16]
}

func paintAll(in io.Reader, out io.Writer) {
	icons, scenes := svgicon.NewPainter(), raster.NewPainter()
	lines := bufio.NewScanner(in)
	lines.Buffer(nil, 1<<22)
	for lines.Scan() {
		var svg string
		if err := json.Unmarshal(lines.Bytes(), &svg); err != nil {
			panic(err)
		}
		upload := result(icons.PNG(context.Background(), []byte(svg)))
		drawing := result(scenes.PNG(context.Background(), scene(svg, 96)))
		fmt.Fprintln(out, upload, drawing)
	}
}

// load é o maior arquivo aceito (64 KiB), de um dos piores casos, pelos dois caminhos.
func load(kind string) {
	var b strings.Builder
	b.WriteString(head + `<linearGradient id="g"><stop stop-opacity="0.3" stop-color="#f00"/><stop offset="1" stop-opacity="0.1"/></linearGradient>`)
	one := `<rect width="24" height="24" rx="8" fill="url(#g)"/>` // um raio só, sob gradiente transparente
	if kind == "comum" {
		one = `<rect width="24" height="24" rx="8" ry="8" fill="#f00" fill-opacity="0.3"/>` // o que a base já pintava igual
	}
	switch kind {
	case "classes": // metade do arquivo em regras, metade em retângulos com cem classes cada
		b.WriteString(`<style>`)
		for i := 0; b.Len() < svgicon.MaxSize/2; i++ {
			fmt.Fprintf(&b, `.c%d{rx:4;fill:#f00}`, i)
		}
		b.WriteString(`</style>`)
		names := ""
		for i := range 100 {
			names += fmt.Sprintf("c%d ", i)
		}
		one = `<rect width="24" height="24" class="` + names + `"/>`
	case "style": // a maior saída: cada url(#g) do style vira uma cor com transparência
		one = `<rect width="24" height="24" style="` + strings.Repeat("fill:url(#g);", 4900) + `"/>`
	}
	for first := true; first || kind != "style" && b.Len() < svgicon.MaxSize-1024; first = false {
		b.WriteString(one)
	}
	b.WriteString(`</svg>`)
	start := time.Now()
	_, upload := svgicon.NewPainter().PNG(context.Background(), []byte(b.String()))
	_, drawing := raster.NewPainter().PNG(context.Background(), scene(b.String(), 512))
	took := time.Since(start).Seconds()
	if upload != nil || drawing != nil {
		fmt.Fprintln(os.Stderr, "envio:", upload, "desenho:", drawing)
		os.Exit(1)
	}
	fmt.Printf("%d %.2f\n", b.Len(), took)
}

func main() {
	if len(os.Args) > 1 {
		switch os.Args[1] {
		case svgicon.ChildArg:
			os.Exit(svgicon.RunChild(os.Args[2:], os.Stdin, os.Stdout))
		case raster.ChildArg:
			os.Exit(raster.RunChild(os.Args[2:], os.Stdin, os.Stdout))
		case "gera":
			seed, err := strconv.ParseUint(os.Args[2], 10, 64)
			n, nErr := strconv.Atoi(os.Args[3])
			if err != nil || nErr != nil {
				break
			}
			generate(seed, n, os.Stdout)
			return
		case "pinta":
			paintAll(os.Stdin, os.Stdout)
			return
		case "carga":
			load(os.Args[2])
			return
		}
	}
	fmt.Fprintln(os.Stderr, "uso: icones gera <semente> <n> | pinta | carga <transparente|comum|classes|style>")
	os.Exit(2)
}
