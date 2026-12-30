// "Contra a base" do pintor de ícones (#398). O mesmo programa é compilado na base e no PR, e usa só o que os dois
// têm: os dois caminhos por onde um SVG vira PNG (o envio de ícone, svgicon, e o PNG do desenho, raster).
//
//	icones gera <semente> <n>   escreve n SVGs, um por linha em JSON, com a família de cada um
//	icones pinta                lê os SVGs e escreve, por linha, a família e o hash dos PNGs (ou o erro)
//	icones carga <caso>         pinta o pior caso e escreve o tamanho e os segundos
//
// São duas famílias de arquivo, e cada uma se compara de um jeito:
//
//   - "igual": o que o PR não muda. A base e o PR têm de pintar os mesmos bytes.
//   - "aceito": o que o PR lê de outro jeito de propósito, e por isso pinta diferente da base. É o raio do retângulo e
//     a cor, a transparência e o offset da parada, escritos de todo jeito (unidade, palavra-chave, notação de cor,
//     valor que não se lê) no atributo, no style e em classe, com !important. A base só lia o atributo e, na parada,
//     o style; pintava de canto reto o retângulo com um raio só e ignorava a transparência. Aqui a regra é outra: o
//     arquivo que a base aceita, o PR aceita. Todo arquivo dessa família leva uma forma sólida, porque um ícone cuja
//     única forma fica invisível é recusado por estar vazio, e isso não é o que se mede.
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

// spellings são as grafias de cada propriedade que o PR lê por conta própria: válidas, válidas só em CSS, inválidas e as
// que o filtro de segurança tira.
var spellings = map[string][]string{
	"rx": {"8", "4", "0", "25%", "auto", "8px", "8PX", "6pt", "1em", ".5pc", "1in", "2.54cm", "10vw", "inherit", "", " ", "-1", "nan", "inf", "0x8",
		"banana", "8 8", "1e999", "calc(8px)", "+8", "8.", ".8e1", "1e308in"},
	"stop-color": {"#f00", "#00F", "red", "RebeccaPurple", "rgb(255,0,0)", "rgb(50%,0%,0%)", "rgba(255,0,0,.5)", "rgb(255 0 0 / 50%)", "rgb(255,0,0,.5)",
		"#ff000080", "#f008", "hsl(120,100%,25%)", "hsla(0,100%,50%,.5)", "hsl(0 100% 50% / .5)", "hsl(120deg, 100%, 50%)", "transparent", "currentColor",
		"inherit", "initial", "none", "context-fill", "banana", "", " ", "#ff", "url(#x)", "hwb(0 0% 0% / .5)", "rgb(from red r g b / .5)", "rgb(255,0"},
	"stop-opacity": {".5", "0.25", "50%", "1", "0", "2", "-1", "inherit", "", " ", "meio", "nan", "0,5", "calc(.5)"},
	"offset":       {"0", ".5", "50%", "1", " 0.25 ", "2", "-1", "", " ", "banana", "nan", "50 %"},
}

func init() { spellings["ry"] = spellings["rx"] }

// spelled escreve as propriedades num elemento: cada uma no atributo, no style (até duas vezes) e nas classes da folha,
// ou em nenhum deles.
func spelled(r *rand.Rand, props ...string) string {
	var attrs, style []string
	for _, prop := range props {
		word := func() string { return spellings[prop][r.IntN(len(spellings[prop]))] }
		if r.IntN(2) == 0 {
			attrs = append(attrs, " "+prop+`="`+word()+`"`)
		}
		for range r.IntN(3) {
			name, value := prop, word()
			if r.IntN(8) == 0 {
				name = " " + strings.ToUpper(prop) + " "
			}
			if r.IntN(8) == 0 {
				value += " !important"
			}
			style = append(style, name+":"+value)
		}
	}
	out := strings.Join(attrs, "")
	if len(style) > 0 {
		out += ` style="` + strings.Join(style, ";") + `"`
	}
	switch r.IntN(3) {
	case 1:
		out += fmt.Sprintf(` class="k%d"`, r.IntN(6))
	case 2:
		out += fmt.Sprintf(` class="k%d k%d"`, r.IntN(6), r.IntN(6))
	}
	return out
}

// sheet são seis classes, em uma ou duas folhas, cada uma com até três das propriedades.
func sheet(r *rand.Rand) string {
	props := []string{"rx", "ry", "stop-color", "stop-opacity", "offset", "fill"}
	var b strings.Builder
	b.WriteString(`<style>`)
	for i := range 6 {
		if i == 3 && r.IntN(2) == 0 {
			b.WriteString(`</style><style>`)
		}
		fmt.Fprintf(&b, ".k%d", i)
		if r.IntN(4) == 0 {
			fmt.Fprintf(&b, ", .k%d", r.IntN(6))
		}
		b.WriteString("{")
		for range 1 + r.IntN(3) {
			prop := props[r.IntN(len(props))]
			value := "#0a0"
			if words := spellings[prop]; words != nil {
				value = words[r.IntN(len(words))]
			}
			if r.IntN(8) == 0 {
				value += "!important"
			}
			b.WriteString(prop + ":" + value + ";")
		}
		b.WriteString("}")
	}
	b.WriteString(`</style>`)
	return b.String()
}

// written são os gradientes e a folha de um arquivo da família "aceito", e a forma sólida que ele sempre leva.
func written(r *rand.Rand) string {
	var b strings.Builder
	b.WriteString(`<path d="M0 0h2v2z" fill="#123456"/>` + sheet(r) + `<defs>`)
	for i := range 2 {
		fmt.Fprintf(&b, `<linearGradient id="g%d">`, i)
		for range 1 + r.IntN(4) {
			b.WriteString(`<stop` + spelled(r, "offset", "stop-color", "stop-opacity") + `/>`)
		}
		b.WriteString(`</linearGradient>`)
	}
	b.WriteString(`<radialGradient id="g2" href="#g0"/></defs>`)
	return b.String()
}

// rounded é um retângulo com os raios escritos de todo jeito, pintado com cor ou com um dos gradientes.
func rounded(r *rand.Rand) string {
	paint := fmt.Sprintf("#%06x", r.IntN(1<<24))
	if r.IntN(2) == 0 {
		paint = fmt.Sprintf("url(#g%d)", r.IntN(3))
	}
	return fmt.Sprintf(`<rect x="%d" y="%d" width="%d" height="%d" fill="%s"%s/>`, r.IntN(12), r.IntN(12), 1+r.IntN(12), 1+r.IntN(12), paint, spelled(r, "rx", "ry"))
}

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
		radius := func() string { // inteiro, de muitas casas ou em porcentagem: a base lê os três
			switch n(4) {
			case 0:
				return fmt.Sprintf("%d.%07d", n(6), n(10000000))
			case 1:
				return fmt.Sprintf("%d.%06d%%", 1+n(40), n(1000000))
			}
			return strconv.Itoa(1 + n(6))
		}
		return fmt.Sprintf(`<rect x="%d" y="%d" width="%d" height="%d" rx="%s" ry="%s" fill="%s"%s/>`, n(12), n(12), 1+n(12), 1+n(12), radius(), radius(), paint, extra)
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

// entry é um arquivo sorteado e a família dele.
type entry struct {
	Family string `json:"familia"`
	SVG    string `json:"svg"`
}

func generate(seed uint64, n int, out io.Writer) {
	r := rand.New(rand.NewPCG(seed, 398))
	enc := json.NewEncoder(out)
	var doc, undone []piece
	var defs string
	first, family := false, ""
	fresh := func() string {
		if family == "aceito" {
			return written(r)
		}
		return gradients(r)
	}
	for i := range n {
		if i%40 == 0 { // outro arquivo, de uma família e da outra
			family = []string{"igual", "aceito"}[i/40%2]
			doc, undone, defs, first = nil, nil, fresh(), r.IntN(2) == 0
		}
		switch op := r.IntN(10); {
		case op < 4 || len(doc) == 0: // criar
			if family == "aceito" && r.IntN(2) == 0 {
				doc = append(doc, piece{body: rounded(r)})
			} else {
				doc = append(doc, piece{body: shape(r)})
			}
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
		if family == "aceito" && r.IntN(3) == 0 { // as paradas e a folha escritas de outro jeito
			defs = fresh()
		}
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
		if err := enc.Encode(entry{family, b.String()}); err != nil {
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

// result é o hash do PNG, ou o erro, numa palavra só.
func result(png []byte, err error) string {
	if err != nil {
		return "erro:" + strings.ReplaceAll(err.Error(), " ", "_")
	}
	return fmt.Sprintf("%x", sha256.Sum256(png))[:16]
}

func paintAll(in io.Reader, out io.Writer) {
	icons, scenes := svgicon.NewPainter(), raster.NewPainter()
	// O desenho não dá erro pelo ícone que recusa: pinta sem ele. "vazio" é o hash desse desenho.
	empty := result(scenes.PNG(context.Background(), scene("", 96)))
	lines := bufio.NewScanner(in)
	lines.Buffer(nil, 1<<22)
	for lines.Scan() {
		var e entry
		if err := json.Unmarshal(lines.Bytes(), &e); err != nil {
			panic(err)
		}
		upload := result(icons.PNG(context.Background(), []byte(e.SVG)))
		drawing := result(scenes.PNG(context.Background(), scene(e.SVG, 96)))
		if drawing == empty {
			drawing = "vazio"
		}
		fmt.Fprintln(out, e.Family, upload, drawing)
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
	case "grafias": // o que o PR passou a ler: regras de cor e de raio, paradas e retângulos com cem classes e style longo
		b.WriteString(`<style>`)
		for i := 0; b.Len() < svgicon.MaxSize/3; i++ {
			fmt.Fprintf(&b, `.c%d{stop-color:hsl(%d 100%% 50%% / 50%%);stop-opacity:50%%;rx:1in;ry:2pc !important}`, i, i)
		}
		b.WriteString(`</style><linearGradient id="h">`)
		names := ""
		for i := range 100 {
			names += fmt.Sprintf("c%d ", i)
		}
		// O atributo é o que a base lê; o style e as classes, só o PR.
		colours := strings.Repeat("stop-color:hsla(1turn, 100%, 50%, 50%);stop-opacity:5e-1 !important;", 20)
		for b.Len() < 2*svgicon.MaxSize/3 {
			b.WriteString(`<stop stop-color="#f00" class="` + names + `" style="` + colours + `"/>`)
		}
		b.WriteString(`</linearGradient>`)
		one = `<rect width="24" height="24" rx="8" ry="8" fill="url(#h)" class="` + names + `" style="rx:1in;ry:6pt"/>`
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
	fmt.Fprintln(os.Stderr, "uso: icones gera <semente> <n> | pinta | carga <transparente|comum|classes|style|grafias>")
	os.Exit(2)
}
