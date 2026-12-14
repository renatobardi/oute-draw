package svgclean

import (
	"encoding/xml"
	"fmt"
	"io"
	"strings"
	"testing"
)

const ns = `xmlns="http://www.w3.org/2000/svg"`

func clean(t *testing.T, in string) string {
	t.Helper()
	out, err := Clean([]byte(in))
	if err != nil {
		t.Fatalf("Clean(%q): %v", in, err)
	}
	dec := xml.NewDecoder(strings.NewReader(string(out)))
	for {
		if _, err := dec.Token(); err == io.EOF {
			return string(out)
		} else if err != nil {
			t.Fatalf("output is not XML: %v\n%s", err, out)
		}
	}
}

func TestKeepsTheDrawing(t *testing.T) {
	out := clean(t, `<?xml version="1.0"?><!DOCTYPE svg><!-- c --><svg `+ns+` xmlns:xlink="http://www.w3.org/1999/xlink" width="48px" height="48px">
		<defs><linearGradient id="g"><stop offset="0" stop-color="#f00"/></linearGradient><path id="p" d="M0 0h4"/></defs>
		<style>.a{fill:url(#g);stroke:rgb(1,2,3)}</style>
		<path class="a" d="M0 0h48v48z" transform="rotate(45 24 24)"/><use xlink:href="#p"/><text x="1">a &lt; b</text></svg>`)
	for _, want := range []string{`viewBox="0 0 48 48"`, `width="24"`, `<linearGradient id="g">`, `<style>.a{fill:url(#g);stroke:rgb(1,2,3)}</style>`,
		`d="M0 0h48v48z"`, `transform="rotate(45 24 24)"`, `<use href="#p"/>`, `a &lt; b`} {
		if !strings.Contains(out, want) {
			t.Errorf("missing %q in %s", want, out)
		}
	}
}

func TestDropsWhatIsHostile(t *testing.T) {
	const shape = `<path d="M0 0h1"/>`
	for name, hostile := range map[string]string{
		"script":           `<script>alert(1)</script>`,
		"script em CDATA":  `<script><![CDATA[alert(1)]]></script>`,
		"handler":          `<rect onload="alert(1)" onclick="alert(1)" width="1" height="1"/>`,
		"foreignObject":    `<foreignObject><body xmlns="http://www.w3.org/1999/xhtml"><img src="x" onerror="alert(1)"/></body></foreignObject>`,
		"outro namespace":  `<h:script xmlns:h="http://www.w3.org/1999/xhtml">alert(1)</h:script>`,
		"link javascript":  `<a href="javascript:alert(1)"><rect width="1" height="1"/></a>`,
		"imagem externa":   `<image href="https://evil.example/x.png"/>`,
		"use externo":      `<use href="https://evil.example/x.svg#a"/>`,
		"use data":         `<use href="data:image/svg+xml;base64,PHN2Zz4=#a"/>`,
		"animação de href": `<set attributeName="href" to="javascript:alert(1)"/><animate attributeName="href" values="javascript:alert(1)"/>`,
		"url externa":      `<rect fill="url(https://evil.example/a)" width="1" height="1"/>`,
		"url no style":     `<rect style="background:url( 'http://evil.example/a' )" width="1" height="1"/>`,
		"import":           `<style>@import "https://evil.example/a.css";</style>`,
		"escape de CSS":    `<style>.a{fill:u\72l(https://evil.example/a)}</style>`,
		"comentário CSS":   `<style>.a{fill:u/**/rl(https://evil.example/a)}</style>`,
		"image-set":        `<style>.a{background:image-set("https://evil.example/a" 1x)}</style>`,
		"style com filho":  `<style><![CDATA[a{}</style><script>alert(1)</script>]]></style>`,
		"svg dentro":       `<svg onload="alert(1)"><script>alert(1)</script></svg>`,
		"xml-stylesheet":   `<?xml-stylesheet href="https://evil.example/a.css"?>`,
	} {
		out := clean(t, `<svg `+ns+` viewBox="0 0 1 1" onload="alert(1)">`+shape+hostile+`</svg>`)
		for _, bad := range []string{"alert", "evil", "<script", "onload", "onclick", "onerror", "javascript", "foreignObject", "<image", "data:", "@import"} {
			if strings.Contains(out, bad) {
				t.Errorf("%s: %q survived: %s", name, bad, out)
			}
		}
		if !strings.Contains(out, `d="M0 0h1"`) {
			t.Errorf("%s: the drawing is gone: %s", name, out)
		}
	}
}

// References to references would make a small file expand without limit.
func TestNestedUse(t *testing.T) {
	out := clean(t, `<svg `+ns+` viewBox="0 0 1 1"><defs><path id="a" d="M0 0h1"/><g id="b"><use href="#a"/></g><g id="c"><use href="#b"/></g></defs><use href="#c"/><use href="#a"/><use href="#nada"/></svg>`)
	if got := strings.Count(out, "<use"); got != 2 { // the one in b and the last but one
		t.Errorf("uses = %d: %s", got, out)
	}
	many := clean(t, `<svg `+ns+` viewBox="0 0 1 1"><path id="a" d="M0 0h1"/>`+strings.Repeat(`<use href="#a"/>`, 500)+`</svg>`)
	if got := strings.Count(many, "<use"); got != maxUses {
		t.Errorf("uses = %d, want %d", got, maxUses)
	}
}

func TestRefuses(t *testing.T) {
	for name, in := range map[string]string{
		"vazio":            ``,
		"não é XML":        `olá`,
		"html":             `<html><body/></html>`,
		"sem desenho":      `<svg ` + ns + ` viewBox="0 0 1 1"><script>alert(1)</script></svg>`,
		"sem tamanho":      `<svg ` + ns + `><path d="M0 0"/></svg>`,
		"viewBox ruim":     `<svg ` + ns + ` viewBox="0 0 -1 NaN"><path d="M0 0"/></svg>`,
		"entidade":         `<!DOCTYPE svg [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;">]><svg ` + ns + ` viewBox="0 0 1 1"><text>&b;</text></svg>`,
		"entidade externa": `<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg ` + ns + ` viewBox="0 0 1 1"><text>&x;</text></svg>`,
		"sem fechar":       `<svg ` + ns + ` viewBox="0 0 1 1"><path d="M0 0"/>`,
		"duas raízes":      `<svg viewBox="0 0 1 1"><path d="M0 0"/></svg><svg viewBox="0 0 1 1"/>`,
		"texto depois":     `<svg viewBox="0 0 1 1"><path d="M0 0"/></svg>x`,
		"outro charset":    `<?xml version="1.0" encoding="UTF-16"?><svg viewBox="0 0 1 1"><path d="M0 0"/></svg>`,
		"grande demais":    `<svg viewBox="0 0 1 1"><path d="` + strings.Repeat("M0 0", MaxSize) + `"/></svg>`,
		"aninhado demais":  `<svg viewBox="0 0 1 1">` + strings.Repeat("<g>", maxDepth+1) + `<path d="M0 0"/>` + strings.Repeat("</g>", maxDepth+1) + `</svg>`,
		"elementos demais": `<svg viewBox="0 0 1 1">` + strings.Repeat("<g/>", maxElements+1) + `<path d="M0 0"/></svg>`,
		"saída inflada":    `<svg viewBox="0 0 1 1"><text>` + strings.Repeat(`"`, MaxSize-100) + `</text></svg>`,
	} {
		if out, err := Clean([]byte(in)); err == nil {
			t.Errorf("%s: accepted as %.200s", name, out)
		}
	}
}

// What one file expands to is bounded: each of these, a few KB, froze the tab.
func TestRefusesExpansion(t *testing.T) {
	const rect = `<rect width="24" height="24" fill="#fff"`
	// Masks that point at masks: eight copies each, nine deep.
	chain := func(apply func(next int) string, extra string) string {
		s := `<svg viewBox="0 0 24 24">` + extra
		for i := 9; i > 0; i-- {
			body := rect + `/>`
			if i < 9 {
				body = strings.Repeat(apply(i+1), 8)
			}
			s += fmt.Sprintf(`<mask id="m%d">%s</mask>`, i, body)
		}
		return s + rect + ` mask="url(#m1)"/></svg>`
	}
	// The repeated id: the check read the empty one, the browser the full one.
	hidden := `<svg viewBox="0 0 24 24"><use href="#none">`
	full := `<defs><path id="l0" d="M0 0h24v24z"/>`
	for i := range 10 {
		hidden += fmt.Sprintf(`<g id="l%d"/>`, i)
		if i > 0 {
			full += fmt.Sprintf(`<g id="l%d">%s</g>`, i, strings.Repeat(fmt.Sprintf(`<use href="#l%d"/>`, i-1), 6))
		}
	}
	hidden += `</use>` + full + `</defs><use href="#l9"/></svg>`

	group := `<svg viewBox="0 0 1 1"><defs><g id="g">` + strings.Repeat(`<path d="M0 0h1"/>`, 200) + `</g></defs>`
	one := `<svg viewBox="0 0 1 1"><mask id="a">` + rect + `/></mask>`
	for name, in := range map[string]string{
		"id repetido":                  hidden,
		"máscara em máscara":           chain(func(n int) string { return fmt.Sprintf(`%s mask="url(#m%d)"/>`, rect, n) }, ""),
		"pelo style":                   chain(func(n int) string { return fmt.Sprintf(`%s style="mask:url('#m%d')"/>`, rect, n) }, ""),
		"pelo clip-path":               `<svg viewBox="0 0 1 1"><clipPath id="c">` + strings.Repeat(`<path d="M0 0h1"/>`, 100) + `</clipPath>` + strings.Repeat(`<path d="M0 0h1" clip-path="url(#c)"/>`, 100) + `</svg>`,
		"use de um grupo grande":       group + strings.Repeat(`<use href="#g"/>`, 60) + `</svg>`,
		"herdada":                      one + `<g mask="url(#a)"><rect mask="inherit"/></g></svg>`,
		"herdada no style":             one + `<g mask="url(#a)"><rect style="MASK: Inherit"/></g></svg>`,
		"folha com máscara":            one + `<style>rect{mask:url(#a)}</style>` + rect + `/></svg>`,
		"folha com recorte":            one + `<style>*{-webkit-clip-path :url(#a)}</style>` + rect + `/></svg>`,
		"url que se lê de dois jeitos": `<svg viewBox="0 0 1 1"><mask id="a)b">` + rect + `/></mask>` + rect + ` mask="url(&quot;#a)b&quot;)"/></svg>`,
		"url sem fechar":               one + rect + ` mask="url(#a"/></svg>`,
		"ciclo":                        `<svg viewBox="0 0 1 1"><mask id="a">` + rect + ` mask="url(#a)"/></mask>` + rect + ` mask="url(#a)"/></svg>`,
	} {
		if len(in) > MaxSize {
			t.Fatalf("%s: the case is over the size limit", name)
		}
		if out, err := Clean([]byte(in)); err == nil {
			t.Errorf("%s: accepted as %.200s", name, out)
		}
	}
}

// The references icons normally carry stay.
func TestKeepsOrdinaryReferences(t *testing.T) {
	out := clean(t, `<svg viewBox="0 0 24 24"><defs><linearGradient id="g"><stop offset="0"/></linearGradient><clipPath id="clip-path"><rect width="24" height="24"/></clipPath><mask id="m" style="mask-type:alpha"><rect width="24" height="24" fill="url(#g)"/></mask></defs><style>.a{fill:url(#g)}</style><g clip-path="url(#clip-path)" mask="url( '#m' )"><path class="a" d="M0 0h24" style="fill:inherit"/></g></svg>`)
	for _, want := range []string{`clip-path="url(#clip-path)"`, `<mask id="m" style="mask-type:alpha">`, `.a{fill:url(#g)}`, `style="fill:inherit"`} {
		if !strings.Contains(out, want) {
			t.Errorf("missing %q in %s", want, out)
		}
	}
}

// Few elements can still be slow to draw: each of these froze or stalled the tab.
func TestRefusesExpensiveDrawing(t *testing.T) {
	const head = `<svg viewBox="0 0 1000 1000">`
	long := func(points int) string {
		var d strings.Builder
		d.WriteString("M0 0")
		for i := range points {
			fmt.Fprintf(&d, "L%d %d", i*37%1000, i*91%1000)
		}
		return d.String()
	}
	reused := func(body string, times int) string {
		return head + `<defs><g id="g">` + body + `</g></defs>` + strings.Repeat(`<use href="#g"/>`, times) + `</svg>`
	}
	const rect = `<rect width="1000" height="1000"/>`
	stops := strings.Repeat(`<stop offset="0"/>`, maxStops+1)
	for name, in := range map[string]string{
		"geometria repetida por use":   reused(`<polygon points="`+strings.Repeat("0,0 900,900 0,900 900,0 ", 100)+`"/>`, 64),
		"um caminho longo":             head + `<path d="` + long(8000) + `"/></svg>`,
		"números colados":              head + `<path d="M0 0` + strings.Repeat("a1 1 0 011 1", 4500) + `"/></svg>`,
		"recortes por caminho longo":   head + `<clipPath id="c"><path d="` + long(400) + `"/></clipPath>` + strings.Repeat(`<path d="M0 0h9" clip-path="url(#c)"/>`, 60) + `</svg>`,
		"texto longo repetido":         reused(`<text y="500">`+strings.Repeat("W", 100)+`</text>`, 64),
		"elementos demais ao expandir": reused(strings.Repeat(rect, 20), 64),
		"camadas demais":               head + `<mask id="m">` + rect + `</mask>` + strings.Repeat(`<rect width="9" height="9" mask="url(#m)"/>`, ceiling.layers+1) + `</svg>`,
		"paradas demais":               head + `<linearGradient id="g">` + stops + `</linearGradient><rect width="9" height="9" fill="url(#g)"/></svg>`,
		"folha grande":                 head + `<style>` + strings.Repeat(`g g .a{fill:red}`, 600) + `</style>` + rect + `</svg>`,
		"sombra na folha":              head + `<style>text{text-shadow:1px 1px 90px red,1px 1px 90px red}</style><text y="500">W</text></svg>`,
		"filtro na folha":              head + `<style>rect{FILTER :drop-shadow}</style>` + rect + `</svg>`,
		"tracejado na folha":           head + `<style>path{stroke-dasharray:.001}</style><path d="M0 0H1000" stroke="red"/></svg>`,
	} {
		if len(in) > MaxSize {
			t.Fatalf("%s: the case is over the size limit", name)
		}
		if out, err := Clean([]byte(in)); err == nil {
			t.Errorf("%s: accepted as %.200s", name, out)
		}
	}
}

// Dashes and whatever CSS is not on the list are left out of attributes.
func TestDropsExpensiveStyle(t *testing.T) {
	out := clean(t, `<svg viewBox="0 0 1 1" style="box-shadow:0 0 9px red;fill:red"><g stroke-dasharray=".001 .001"><path d="M0 0H1000" style="stroke-dasharray:.001;text-shadow:1px 1px 9px red;-webkit-box-reflect:below;all:inherit;stroke:blue"/><path d="M0 1h1" stroke-dasharray="none" style="stroke-dasharray: none"/></g></svg>`)
	for _, bad := range []string{".001", "shadow", "reflect", "all:"} {
		if strings.Contains(out, bad) {
			t.Errorf("%q survived: %s", bad, out)
		}
	}
	for _, want := range []string{`style="fill:red"`, `style="stroke:blue"`, `stroke-dasharray="none"`, `style="stroke-dasharray: none"`} {
		if !strings.Contains(out, want) {
			t.Errorf("missing %q in %s", want, out)
		}
	}
	clean(t, `<svg viewBox="0 0 1 1"><style>.a{stroke-dasharray:none;enable-background:new}</style><path class="a" d="M0 0h1"/></svg>`)
}
