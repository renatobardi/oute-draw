package svgicon

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"image/png"
	"os"
	"os/exec"
	"runtime"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/renatobardi/oute-draw/internal/child"
)

// The painter is the binary running itself: under `go test` that is the test binary.
func TestMain(m *testing.M) {
	if len(os.Args) > 1 && os.Args[1] == ChildArg {
		os.Exit(RunChild(os.Args[2:], os.Stdin, os.Stdout))
	}
	os.Exit(m.Run())
}

const ns = `xmlns="` + svgSpace + `"`

func icon(body string) string { return `<svg ` + ns + ` viewBox="0 0 24 24">` + body + `</svg>` }

func convert(t *testing.T, in string) []byte {
	t.Helper()
	out, err := NewPainter().PNG(context.Background(), []byte(in))
	if err != nil {
		t.Fatalf("PNG(%.200q): %v", in, err)
	}
	return out
}

// pixel is the colour at (x, y) of the stored icon, as 8-bit r, g, b, a.
func pixel(t *testing.T, data []byte, x, y int) [4]uint32 {
	t.Helper()
	img, err := png.Decode(bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	r, g, b, a := img.At(x, y).RGBA()
	return [4]uint32{r >> 8, g >> 8, b >> 8, a >> 8}
}

func TestPaintsTheDrawing(t *testing.T) {
	red := [4]uint32{255, 0, 0, 255}
	black := [4]uint32{0, 0, 0, 255}
	none := [4]uint32{}
	for _, c := range []struct {
		name, svg string
		x, y      int
		want      [4]uint32
	}{
		{"atributo", icon(`<rect width="12" height="24" fill="#f00"/>`), 20, 64, red},
		{"fora do desenho é transparente", icon(`<rect width="12" height="24" fill="#f00"/>`), 110, 64, none},
		{"style", icon(`<rect width="24" height="24" style="fill:#f00"/>`), 64, 64, red},
		{"folha", icon(`<style>.a{fill:#f00}</style><rect class="a" width="24" height="24"/>`), 64, 64, red},
		{"use", icon(`<defs><rect id="r" width="24" height="24" fill="#f00"/></defs><use href="#r"/>`), 64, 64, red},
		{"xlink:href", `<svg ` + ns + ` xmlns:xlink="` + xlinkSpace + `" viewBox="0 0 24 24"><defs><rect id="r" width="24" height="24" fill="#f00"/></defs><use xlink:href="#r"/></svg>`, 64, 64, red},
		{"viewBox fora da origem", `<svg ` + ns + ` viewBox="100 100 24 24"><rect x="100" y="100" width="12" height="24" fill="#f00"/></svg>`, 20, 64, red},
		{"largo fica centrado", `<svg ` + ns + ` viewBox="0 0 100 50"><rect width="100" height="50" fill="#f00"/></svg>`, 64, 64, red},
		{"largo sobra em cima", `<svg ` + ns + ` viewBox="0 0 100 50"><rect width="100" height="50" fill="#f00"/></svg>`, 64, 10, none},
		{"sem viewBox", `<svg ` + ns + ` width="48px" height="48px"><rect width="48" height="48" fill="#f00"/></svg>`, 64, 64, red},
		{"traço acompanha a escala", icon(`<path d="M0 12H24" fill="none" stroke="#f00" stroke-width="6"/>`), 64, 53, red},
		{"traço não passa da largura", icon(`<path d="M0 12H24" fill="none" stroke="#f00" stroke-width="6"/>`), 64, 40, none},
		{"traço dentro de transform", icon(`<path transform="scale(2)" d="M0 6H12" fill="none" stroke="#f00" stroke-width="3"/>`), 64, 53, red},
		{"fill currentColor", icon(`<rect width="24" height="24" fill="currentColor"/>`), 64, 64, black},
		{"stroke currentColor", icon(`<path d="M0 12H24" fill="none" stroke="currentColor" stroke-width="6"/>`), 64, 53, black},
		{"com BOM", "\xEF\xBB\xBF" + icon(`<rect width="24" height="24" fill="#f00"/>`), 64, 64, red},
	} {
		if got := pixel(t, convert(t, c.svg), c.x, c.y); got != c.want {
			t.Errorf("%s: pixel (%d,%d) = %v, want %v", c.name, c.x, c.y, got, c.want)
		}
	}
}

func TestCleanDropsWhatIsHostile(t *testing.T) {
	const shape = `<path d="M 0 0h 1"/>`
	for name, hostile := range map[string]string{
		"script":           `<script>alert(1)</script>`,
		"script em CDATA":  `<script><![CDATA[alert(1)]]></script>`,
		"handler":          `<rect onload="alert(1)" onclick="alert(1)" width="1" height="1"/>`,
		"foreignObject":    `<foreignObject><body xmlns="` + w3 + `1999/xhtml"><img src="x" onerror="alert(1)"/></body></foreignObject>`,
		"outro namespace":  `<h:script xmlns:h="` + w3 + `1999/xhtml">alert(1)</h:script>`,
		"link javascript":  `<a href="javascript:alert(1)"><rect width="1" height="1"/></a>`,
		"imagem externa":   `<image href="https://evil.example/x.png"/>`,
		"use externo":      `<use href="https://evil.example/x.svg#a"/>`,
		"use data":         `<use href="data:image/svg+xml;base64,PHN2Zz4=#a"/>`,
		"animação de href": `<set attributeName="href" to="javascript:alert(1)"/><animate attributeName="href" values="javascript:alert(1)"/>`,
		"url externa":      `<rect fill="url(https://evil.example/a)" width="1" height="1"/>`,
		"url no style":     `<rect style="background:url( 'https://evil.example/a' )" width="1" height="1"/>`,
		"import":           `<style>@import "https://evil.example/a.css";</style>`,
		"escape de CSS":    `<style>.a{fill:u\72l(https://evil.example/a)}</style>`,
		"comentário CSS":   `<style>.a{fill:u/**/rl(https://evil.example/a)}</style>`,
		"image-set":        `<style>.a{background:image-set("https://evil.example/a" 1x)}</style>`,
		"style com filho":  `<style><![CDATA[a{}</style><script>alert(1)</script>]]></style>`,
		"svg dentro":       `<svg onload="alert(1)"><script>alert(1)</script></svg>`,
		"xml-stylesheet":   `<?xml-stylesheet href="https://evil.example/a.css"?>`,
	} {
		out, err := Clean([]byte(`<svg ` + ns + ` viewBox="0 0 1 1" onload="alert(1)">` + shape + hostile + `</svg>`))
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		for _, bad := range []string{"alert", "evil", "<script", "onload", "onclick", "onerror", "javascript", "foreignObject", "<image", "data:", "@import"} {
			if strings.Contains(string(out), bad) {
				t.Errorf("%s: %q survived: %s", name, bad, out)
			}
		}
		if !strings.Contains(string(out), `d="M 0 0h 1"`) {
			t.Errorf("%s: the drawing is gone: %s", name, out)
		}
	}
}

func TestRefuses(t *testing.T) {
	for name, c := range map[string]struct {
		svg  string
		want error
	}{
		"vazio":             {``, ErrInvalid},
		"não é XML":         {`olá`, ErrInvalid},
		"html":              {`<html><body/></html>`, ErrInvalid},
		"sem desenho":       {icon(`<script>alert(1)</script>`), ErrInvalid},
		"sem tamanho":       {`<svg ` + ns + `><path d="M0 0"/></svg>`, ErrInvalid},
		"viewBox ruim":      {`<svg viewBox="0 0 -1 NaN"><path d="M0 0"/></svg>`, ErrInvalid},
		"entidade":          {`<!DOCTYPE svg [<!ENTITY a "aaaa">]>` + icon(`<path d="&a;"/>`), ErrInvalid},
		"entidade externa":  {`<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]>` + icon(`<style>&x;</style><path d="M0 0"/>`), ErrInvalid},
		"sem fechar":        {`<svg viewBox="0 0 1 1"><path d="M0 0"/>`, ErrInvalid},
		"duas raízes":       {icon(`<path d="M0 0"/>`) + icon(``), ErrInvalid},
		"texto depois":      {icon(`<path d="M0 0"/>`) + "x", ErrInvalid},
		"outro charset":     {`<?xml version="1.0" encoding="UTF-16"?>` + icon(`<path d="M0 0"/>`), ErrInvalid},
		"filho quebrado":    {`<svg viewBox="0 0 1 1"><script><a></b></script></svg>`, ErrInvalid},
		"grande demais":     {icon(`<path d="` + strings.Repeat("M0 0", MaxSize) + `"/>`), ErrInvalid},
		"saída inflada":     {icon(`<style>` + strings.Repeat(`"`, MaxSize-200) + `</style><path d="M0 0"/>`), ErrInvalid},
		"aninhado demais":   {icon(strings.Repeat("<g>", maxDepth+1) + strings.Repeat("</g>", maxDepth+1)), ErrInvalid},
		"elementos demais":  {icon(strings.Repeat("<g/>", maxElements+1)), ErrInvalid},
		"texto":             {icon(`<text y="20">A</text>`), ErrUnsupported},
		"recorte":           {icon(`<clipPath id="c"><rect width="5" height="5"/></clipPath><rect clip-path="url(#c)" width="24" height="24"/>`), ErrUnsupported},
		"máscara":           {icon(`<mask id="m"/><rect width="24" height="24"/>`), ErrUnsupported},
		"padrão":            {icon(`<pattern id="p"/><rect width="24" height="24"/>`), ErrUnsupported},
		"nada pintado":      {icon(`<rect width="24" height="24" fill="none"/>`), ErrInvalid},
		"referência a nada": {icon(`<use href="#nada"/>`), ErrInvalid},
	} {
		if _, err := NewPainter().PNG(context.Background(), []byte(c.svg)); !errors.Is(err, c.want) {
			t.Errorf("%s: err = %v, want %v", name, err, c.want)
		}
	}
}

// Optimised files glue the numbers of a path together.
func TestPathData(t *testing.T) {
	for in, want := range map[string]string{
		"M0 0h24v24z":    "M 0 0h 24v 24z",
		"M1.5.5L-1-2":    "M 1.5 0.5L -1 -2",
		"a1 1 0 011 1":   "a 1 1 0 0 1 1 1",
		"a1,1,0,1,0-2,0": "a 1 1 0 1 0 -2 0",
		"M1e2 2E-1":      "M 100 0.2",
		"":               "",
	} {
		if got, ok := pathData(in); !ok || got != want {
			t.Errorf("pathData(%q) = %q, %v; want %q", in, got, ok, want)
		}
	}
	for _, bad := range []string{"10 10", "M0 0z5", "M.", "a1 1 0 2 1 1 1", "M0 0 x"} {
		if got, ok := pathData(bad); ok {
			t.Errorf("pathData(%q) = %q, want a refusal", bad, got)
		}
	}
}

func TestDeadline(t *testing.T) {
	p := NewPainter()
	p.timeout = time.Nanosecond
	if _, err := p.PNG(context.Background(), []byte(icon(`<rect width="24" height="24"/>`))); !errors.Is(err, ErrTooHeavy) {
		t.Fatalf("err = %v, want ErrTooHeavy", err)
	}
}

func TestMemoryCeiling(t *testing.T) {
	p := NewPainter()
	p.memory = 1
	// Enough work for the watcher to look at least once.
	var body strings.Builder
	for i := range 1500 {
		fmt.Fprintf(&body, `<circle cx="12" cy="12" r="%d" fill="#f00"/>`, 5+i%7)
	}
	if _, err := p.PNG(context.Background(), []byte(icon(body.String()))); !errors.Is(err, ErrTooHeavy) {
		t.Fatalf("err = %v, want ErrTooHeavy", err)
	}
}

// finePath is 172 bytes that ask for ~10^7 dashes: the painter allocates hundreds of MB a second.
const finePath = `<path d="M0 0 L1000000 1000000" stroke="#000" stroke-width="2" fill="none" stroke-dasharray="0.05 0.05"/>`

func TestMemoryCeilingHolds(t *testing.T) {
	if runtime.GOOS != "linux" {
		t.Skip("the peak is read in KB, as Linux reports it")
	}
	if child.Race {
		t.Skip("the kernel limit is off under the race detector; the production binary is not built with it")
	}
	// The ceiling the server uses, not a test value: sampled every 10 ms it was passed by 60 MB or more.
	p := NewPainter()
	if _, err := p.PNG(context.Background(), []byte(icon(finePath))); !errors.Is(err, ErrTooHeavy) {
		t.Fatalf("err = %v, want ErrTooHeavy", err)
	}
	self, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	clean, err := Clean([]byte(icon(finePath)))
	if err != nil {
		t.Fatal(err)
	}
	for i := range 3 {
		cmd := exec.Command(self, ChildArg, fmt.Sprint(p.memory))
		cmd.Env = []string{}
		cmd.Stdin = bytes.NewReader(clean)
		if err := cmd.Run(); err == nil {
			t.Fatal("the painter finished a drawing that needs gigabytes")
		}
		peak := uint64(cmd.ProcessState.SysUsage().(*syscall.Rusage).Maxrss) << 10
		if peak > p.memory {
			t.Errorf("run %d: peak %d MB, ceiling %d MB", i, peak>>20, p.memory>>20)
		}
	}
}

func TestBusy(t *testing.T) {
	p := NewPainter()
	p.wait = time.Millisecond
	for range cap(p.slots) {
		p.slots <- struct{}{}
	}
	if _, err := p.PNG(context.Background(), []byte(icon(`<rect width="24" height="24"/>`))); !errors.Is(err, ErrBusy) {
		t.Fatalf("err = %v, want ErrBusy", err)
	}
}

func TestCallerGone(t *testing.T) {
	p := NewPainter()
	for range cap(p.slots) {
		p.slots <- struct{}{}
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := p.PNG(ctx, []byte(icon(`<rect width="24" height="24"/>`))); !errors.Is(err, context.Canceled) {
		t.Fatalf("err = %v, want context.Canceled", err)
	}
}

func TestRunChildArguments(t *testing.T) {
	for _, args := range [][]string{nil, {"muito"}} {
		if code := RunChild(args, strings.NewReader(""), &bytes.Buffer{}); code != 2 {
			t.Errorf("RunChild(%v) = %d, want 2", args, code)
		}
	}
}

// chain is a drawing of n levels in which each asks for the one below it k times.
func chain(n, k int) string {
	var b strings.Builder
	b.WriteString(`<defs><path id="l0" d="M0 0h24v24z"/>`)
	for i := range n {
		fmt.Fprintf(&b, `<g id="l%d">%s</g>`, i+1, strings.Repeat(fmt.Sprintf(`<use href="#l%d"/>`, i), k))
	}
	fmt.Fprintf(&b, `</defs><use href="#l%d"/>`, n)
	return b.String()
}

// What the references multiply is counted before anything is painted, and counting it is
// cheap whatever the file says.
func TestReferencesHaveACeiling(t *testing.T) {
	long := `<path id="l0" d="M0 0h24v24z"/>`
	for i := range 900 {
		long += fmt.Sprintf(`<g id="l%d"><use href="#l%d"/></g>`, i+1, i)
	}
	for name, c := range map[string]struct {
		svg  string
		want error
	}{
		"um ícone com símbolo":       {`<symbol id="a"><path d="M0 0h24v24z"/></symbol><use href="#a"/>`, nil},
		"noventa cópias de noventa":  {chain(2, 90), nil},
		"dobra a cada nível":         {chain(100, 2), ErrTooHeavy},
		"seis por nível":             {chain(9, 6), ErrTooHeavy},
		"aponta para si":             {`<g id="a"><use href="#a"/><path d="M0 0h1v1z"/></g>`, ErrTooHeavy},
		"um aponta para o outro":     {`<g id="a"><use href="#b"/></g><g id="b"><use href="#a"/></g>`, ErrTooHeavy},
		"id repetido, um deles caro": {`<g id="l9"/>` + chain(9, 6), ErrTooHeavy},
		"cadeia comprida":            {long + strings.Repeat(`<use href="#l900"/>`, 60), ErrTooHeavy},
	} {
		start := time.Now()
		if _, err := Clean([]byte(icon(c.svg))); !errors.Is(err, c.want) {
			t.Errorf("%s: err = %v, want %v", name, err, c.want)
		}
		if took := time.Since(start); took > time.Second {
			t.Errorf("%s: %v only to count", name, took)
		}
	}
}

func TestCleanPartialLeavesOutWhatTheRendererGetsWrong(t *testing.T) {
	in := icon(`<defs><clipPath id="c"><rect width="5" height="5"/></clipPath></defs><g clip-path="url(#c)"><rect width="24" height="24"/></g><text y="20">A</text><mask id="m"/><pattern id="p"/><text y="2">B</text>`)
	if _, err := Clean([]byte(in)); !errors.Is(err, ErrUnsupported) {
		t.Fatalf("Clean must still refuse it, for an upload: %v", err)
	}
	out, dropped, err := CleanPartial([]byte(in))
	if err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(dropped, ","); got != "clipPath,text,mask,pattern" {
		t.Errorf("dropped = %q", got)
	}
	for _, bad := range []string{"<text", "<clipPath", "<mask", "<pattern", "clip-path"} {
		if strings.Contains(string(out), bad) {
			t.Errorf("%q survived: %s", bad, out)
		}
	}
	if !strings.Contains(string(out), "<rect") {
		t.Errorf("the drawing is gone: %s", out)
	}
	if _, _, err := CleanPartial([]byte(icon(`<text>A</text>`))); !errors.Is(err, ErrInvalid) {
		t.Errorf("a file that draws only text has nothing left: %v", err)
	}
}

// The renderer cannot paint a gradient at the scale of the icon, and refuses one listed after
// the shape that uses it: both are painted as the average colour of its stops.
func TestGradientsBecomeTheirAverageColour(t *testing.T) {
	in := icon(`<rect width="24" height="24" fill="url(#g)"/><g><defs><linearGradient id="g" x1="0" x2="24" gradientUnits="userSpaceOnUse"><stop stop-color="#f00"/><stop offset="1" style="stop-color:#00f"/></linearGradient></defs></g>`)
	out, err := Clean([]byte(in))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(out), "Gradient") || strings.Contains(string(out), "url(") || !strings.Contains(string(out), `fill="#800080"`) {
		t.Errorf("not flat: %s", out)
	}
	png := convert(t, in)
	for _, x := range []int{10, 64, 118} {
		if got := pixel(t, png, x, 64); got != [4]uint32{128, 0, 128, 255} {
			t.Errorf("upload painted x=%d as %v, want (128, 0, 128)", x, got)
		}
	}
	// An unequal gradient weighs each stretch: black for the first half, then black to white (a quarter grey).
	out, err = Clean([]byte(icon(`<linearGradient id="g"><stop stop-color="#000"/><stop offset="0.5" stop-color="#000"/><stop offset="1" stop-color="#fff"/></linearGradient><rect width="1" height="1" fill="url(#g)"/>`)))
	if err != nil || !strings.Contains(string(out), `fill="#404040"`) {
		t.Errorf("weighted: %v %s", err, out)
	}
}

// The worst files the cleaning takes (#398), as big as MaxSize allows, each worse for one
// part of the gradient code: chains of hrefs that do resolve (the resolver follows 8), many
// shapes asking for them, and one gradient with thousands of stops. Cleaning and the whole
// way to the PNG must stay far below the time the painter is given (5 s).
//
// Measured on a dev machine, the slowest PNG takes 35 ms, and 1.6 s with -race (what the CI
// runs); loaded by other sessions it took 4.1 s with -race (issue #481), and the shapes tests
// took up to 4.5 times their quiet time on the CI (issue #404). So with -race the ceiling is
// 12 s for the PNG (7 times the quiet time, still under the 16 s a tenfold step would take) and
// 3 s for Clean (a tenfold step of its 0.31 s); without it 4 s and 1 s. With -race the painter
// is also given 20 s, so a slow machine fails on the ceiling and not on the painter's own 5 s.
func TestCleanCeilingWithGradients(t *testing.T) {
	cleanCeiling, pngCeiling := time.Second, 4*time.Second
	painter := NewPainter()
	if raceOn {
		cleanCeiling, pngCeiling = 3*time.Second, 12*time.Second
		painter.timeout, painter.wait = 20*time.Second, 20*time.Second
	}
	fill := func(b *strings.Builder, ref func(i int) string) {
		for i := 0; b.Len() < MaxSize-64; i++ {
			fmt.Fprintf(b, `<path d="M0 0h24v24H0z" fill="url(#%s)"/>`, ref(i))
		}
	}
	cases := map[string]func() string{
		// groups of 8 gradients: g0 has the stops, each next one reaches them by href
		"cadeias de 8 que resolvem": func() string {
			var b strings.Builder
			b.WriteString(`<svg ` + ns + ` viewBox="0 0 24 24"><defs>`)
			n := 0
			for ; b.Len() < MaxSize/2; n++ {
				if n%8 == 0 {
					fmt.Fprintf(&b, `<linearGradient id="g%d"><stop stop-color="#f00"/><stop offset="1" stop-color="#00f"/></linearGradient>`, n)
				} else {
					fmt.Fprintf(&b, `<linearGradient id="g%d" href="#g%d"/>`, n, n-1)
				}
			}
			b.WriteString(`</defs>`)
			fill(&b, func(i int) string { return fmt.Sprintf("g%d", (i%(n/8*8))/8*8+7) })
			b.WriteString(`</svg>`)
			return b.String()
		},
		"milhares de paradas": func() string {
			var b strings.Builder
			b.WriteString(`<svg ` + ns + ` viewBox="0 0 24 24"><defs><linearGradient id="g">`)
			for i := 0; b.Len() < MaxSize-1024; i++ {
				fmt.Fprintf(&b, `<stop offset="%.5f" stop-color="#%06x"/>`, float64(i)/6000, i*2654435761%0xffffff)
			}
			b.WriteString(`</linearGradient></defs>`)
			for i := 0; i < 20; i++ {
				b.WriteString(`<path d="M0 0h24v24H0z" fill="url(#g)"/>`)
			}
			b.WriteString(`</svg>`)
			return b.String()
		},
		// The most rects that say one radius, each with a see-through gradient: every one is
		// rewritten twice (the radius, the colour) and painted with round corners (#398).
		"cantos de um raio só sob sombra transparente": func() string {
			var b strings.Builder
			b.WriteString(`<svg ` + ns + ` viewBox="0 0 24 24"><linearGradient id="g"><stop stop-opacity="0.3"/><stop offset="1" stop-opacity="0"/></linearGradient>`)
			for b.Len() < MaxSize-64 {
				b.WriteString(`<rect width="24" height="24" rx="25%" fill="url(#g)"/>`)
			}
			b.WriteString(`</svg>`)
			return b.String()
		},
		// The most rules and class names the style and the rects can carry between them.
		"milhares de regras e de classes": func() string {
			var b strings.Builder
			b.WriteString(`<svg ` + ns + ` viewBox="0 0 24 24"><style>`)
			for i := 0; b.Len() < MaxSize/2; i++ {
				fmt.Fprintf(&b, `.c%d{rx:4;fill:#f00}`, i)
			}
			b.WriteString(`</style>`)
			names := ""
			for i := range 100 {
				names += fmt.Sprintf("c%d ", i)
			}
			for b.Len() < MaxSize-1024 {
				b.WriteString(`<rect width="24" height="24" class="` + names + `"/>`)
			}
			b.WriteString(`</svg>`)
			return b.String()
		},
		// The largest rewritten file: every url(#g) of a style becomes a see-through colour.
		"a maior saída, de um style": func() string {
			return `<svg ` + ns + ` viewBox="0 0 24 24"><linearGradient id="g"><stop stop-color="#fff" stop-opacity=".15"/></linearGradient>` +
				`<rect width="24" height="24" style="` + strings.Repeat("fill:url(#g);", 4900) + `"/></svg>`
		},
		// What is read as it is found (#398): half the file in rules that give a stop its colour
		// and a rect its radius, the other half in stops and rects of a hundred classes each.
		"milhares de regras de cor e de raio, e cem classes por elemento": func() string {
			var b strings.Builder
			b.WriteString(`<svg ` + ns + ` viewBox="0 0 24 24"><style>`)
			for i := 0; b.Len() < MaxSize/2; i++ {
				fmt.Fprintf(&b, `.c%d{stop-color:hsl(%d 100%% 50%% / 50%%);stop-opacity:50%%;rx:1in;ry:2pc !important}`, i, i)
			}
			b.WriteString(`</style><linearGradient id="g">`)
			names := ""
			for i := range 100 {
				names += fmt.Sprintf("c%d ", i)
			}
			for b.Len() < 3*MaxSize/4 {
				b.WriteString(`<stop class="` + names + `"/>`)
			}
			b.WriteString(`</linearGradient>`)
			for b.Len() < MaxSize-1024 {
				b.WriteString(`<rect width="24" height="24" fill="url(#g)" class="` + names + `"/>`)
			}
			b.WriteString(`</svg>`)
			return b.String()
		},
		// One style as long as the file, every declaration a colour to work out.
		"um style com milhares de cores": func() string {
			return `<svg ` + ns + ` viewBox="0 0 24 24"><linearGradient id="g"><stop style="` +
				strings.Repeat("stop-color:hsla(1turn, 100%, 50%, 50%);stop-opacity:5e-1 !important;", 900) + `"/></linearGradient>` +
				`<rect width="24" height="24" fill="url(#g)"/></svg>`
		},
		// One rule for as many selectors as fit, on as many stops as fit.
		"uma regra com milhares de seletores": func() string {
			var b strings.Builder
			b.WriteString(`<svg ` + ns + ` viewBox="0 0 24 24"><style>` + strings.Repeat(".a,", MaxSize/8) + `.a{stop-color:#f00;stop-opacity:.5}</style><linearGradient id="g">`)
			for i := 0; i < maxElements-8 && b.Len() < MaxSize-1024; i++ {
				b.WriteString(`<stop class="a a a"/>`)
			}
			b.WriteString(`</linearGradient><rect width="24" height="24" fill="url(#g)"/></svg>`)
			return b.String()
		},
		"cadeia de 821 que não resolve": func() string {
			var b strings.Builder
			b.WriteString(`<svg ` + ns + ` viewBox="0 0 24 24"><defs><linearGradient id="g0"><stop stop-color="#f00"/></linearGradient>`)
			n := 0
			for ; b.Len() < MaxSize/2; n++ {
				fmt.Fprintf(&b, `<linearGradient id="g%d" href="#g%d"/>`, n+1, n)
			}
			b.WriteString(`</defs>`)
			fill(&b, func(i int) string { return fmt.Sprintf("g%d", n-i%8) })
			b.WriteString(`</svg>`)
			return b.String()
		},
	}
	for name, build := range cases {
		in := build()
		if len(in) > MaxSize {
			t.Fatalf("%s: o arquivo tem %d bytes, acima de MaxSize", name, len(in))
		}
		start := time.Now()
		_, err := Clean([]byte(in))
		took := time.Since(start)
		if err != nil && !errors.Is(err, ErrTooHeavy) {
			t.Fatalf("%s: %v", name, err)
		}
		t.Logf("%s: %d bytes, Clean %v (%v)", name, len(in), took, err)
		if took > cleanCeiling {
			t.Errorf("%s: Clean levou %v", name, took)
		}
		if err != nil {
			continue
		}
		start = time.Now()
		// A chain past 8 never reaches its stops: the shapes keep a reference nobody
		// resolves and nothing is painted, which is refused, quickly.
		_, err = painter.PNG(context.Background(), []byte(in))
		if want := strings.Contains(name, "não resolve"); want != errors.Is(err, ErrInvalid) || err != nil && !want {
			t.Fatalf("%s: PNG: %v", name, err)
		}
		took = time.Since(start)
		t.Logf("%s: até o PNG %v", name, took)
		if took > pngCeiling {
			t.Errorf("%s: até o PNG levou %v", name, took)
		}
	}
}
