package server

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"image/png"
	"io"
	"net/http"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/renatobardi/oute-draw/internal/dsl"
	"github.com/renatobardi/oute-draw/internal/raster"
	"github.com/renatobardi/oute-draw/internal/store"
	"github.com/renatobardi/oute-draw/internal/svgicon"
)

// An uploaded icon is painted, and the diagram language runs, by the binary running itself: under `go test` that is
// the test binary.
func TestMain(m *testing.M) {
	if len(os.Args) > 1 {
		run := map[string]func([]string, io.Reader, io.Writer) int{
			svgicon.ChildArg: svgicon.RunChild, dsl.ChildArg: dsl.RunChild, raster.ChildArg: raster.RunChild,
		}[os.Args[1]]
		if run != nil {
			becomePlainChild()
			os.Exit(run(os.Args[2:], os.Stdin, os.Stdout))
		}
	}
	done, err := buildPlainChild()
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	code := m.Run()
	done()
	os.Exit(code)
}

const iconEditor = "editor@oute.pro"

// A namespace is an identifier, not an address anybody opens.
const iconNS = "http:" + "//www.w3.org/2000/svg"

func squareSVG(body string) string {
	return `<svg xmlns="` + iconNS + `" viewBox="0 0 24 24"><rect width="24" height="24" fill="#d00"/>` + body + `</svg>`
}

type storedIcon struct {
	ID, Slug, Name, Hash string
	PNG                  []byte
}

func (e *env) upload(name, svg string) resp {
	e.t.Helper()
	return e.do("POST", "/api/icons", iconEditor, map[string]string{"name": name, "svg": svg})
}

// onlyPixels fails unless the icon is exactly these fields and its picture is a PNG of
// the fixed size: what the server hands a browser has no markup in it.
func onlyPixels(t *testing.T, raw json.RawMessage) storedIcon {
	t.Helper()
	var fields map[string]any
	if err := json.Unmarshal(raw, &fields); err != nil {
		t.Fatalf("decode %s: %v", raw, err)
	}
	for k := range fields {
		switch k {
		case "id", "slug", "name", "hash", "png":
		default:
			t.Errorf("unexpected field %q in %s", k, raw)
		}
	}
	var icon storedIcon
	if err := json.Unmarshal(raw, &icon); err != nil {
		t.Fatal(err)
	}
	img, err := png.Decode(bytes.NewReader(icon.PNG))
	if err != nil {
		t.Fatalf("the icon is not a PNG: %v", err)
	}
	if b := img.Bounds(); b.Dx() != svgicon.Side || b.Dy() != svgicon.Side {
		t.Fatalf("icon is %v", b)
	}
	return icon
}

// onlyNames fails unless a list entry is exactly the names of an icon: no picture goes with the list.
func onlyNames(t *testing.T, raw json.RawMessage) storedIcon {
	t.Helper()
	var fields map[string]any
	if err := json.Unmarshal(raw, &fields); err != nil {
		t.Fatalf("decode %s: %v", raw, err)
	}
	for _, k := range []string{"id", "slug", "name", "hash"} {
		if _, ok := fields[k]; !ok {
			t.Errorf("no %q in %s", k, raw)
		}
	}
	if len(fields) != 4 {
		t.Errorf("the list entry has more than the names: %s", raw)
	}
	var icon storedIcon
	if err := json.Unmarshal(raw, &icon); err != nil {
		t.Fatal(err)
	}
	return icon
}

// mustPNG reads an icon's picture the way the editor does and wraps it as the JSON onlyPixels reads.
func mustPNG(t *testing.T, e *env, id string) json.RawMessage {
	t.Helper()
	r := e.want(e.do("GET", "/api/icons/"+id+"/png", iconEditor, nil), http.StatusOK)
	raw, err := json.Marshal(map[string]any{"png": r.body})
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

func TestTeamIcons(t *testing.T) {
	e := setup(t)
	var made json.RawMessage
	e.want(e.upload("Gateway Interno", squareSVG("")), http.StatusCreated).json(t, &made)
	icon := onlyPixels(t, made)
	if icon.Slug != "gateway-interno" || icon.Name != "Gateway Interno" || icon.Hash == "" {
		t.Fatalf("icon = %+v", icon)
	}
	var list []json.RawMessage
	e.want(e.do("GET", "/api/icons", iconEditor, nil), http.StatusOK).json(t, &list)
	if len(list) != 1 || onlyNames(t, list[0]).ID != icon.ID {
		t.Fatalf("list = %s", list)
	}
	e.want(e.upload("gateway  interno!", squareSVG("")), http.StatusConflict)
	e.want(e.upload("???", squareSVG("")), http.StatusBadRequest)
	e.want(e.upload(strings.Repeat("a", 80), squareSVG("")), http.StatusCreated)
	e.want(e.upload("grande", squareSVG(strings.Repeat(" ", svgicon.MaxSize))), http.StatusRequestEntityTooLarge)
	e.want(e.upload("corpo grande", strings.Repeat(" ", maxIconBody)), http.StatusRequestEntityTooLarge)

	e.want(e.do("DELETE", "/api/icons/"+icon.ID, iconEditor, nil), http.StatusNoContent)
	e.want(e.do("DELETE", "/api/icons/"+icon.ID, iconEditor, nil), http.StatusNotFound)
	e.want(e.do("DELETE", "/api/icons/nao-e-uuid", iconEditor, nil), http.StatusNotFound)
}

// An editor that already has the library asks with the tag and gets nothing back; a change in the library
// (an icon in, an icon out) gives it a new tag and the whole list.
func TestTeamIconsListRevalidates(t *testing.T) {
	e := setup(t)
	first := e.want(e.do("GET", "/api/icons", iconEditor, nil), http.StatusOK)
	tag := first.header.Get("ETag")
	if tag == "" || first.header.Get("Cache-Control") != "private, no-cache" {
		t.Fatalf("ETag = %q, Cache-Control = %q", tag, first.header.Get("Cache-Control"))
	}
	if again := e.want(e.do("GET", "/api/icons", iconEditor, nil, "If-None-Match", tag), http.StatusNotModified); len(again.body) != 0 {
		t.Errorf("a 304 with a body: %q", again.body)
	}
	var made json.RawMessage
	e.want(e.upload("Gateway Interno", squareSVG("")), http.StatusCreated).json(t, &made)
	icon := onlyPixels(t, made)
	second := e.want(e.do("GET", "/api/icons", iconEditor, nil, "If-None-Match", tag), http.StatusOK)
	tag2 := second.header.Get("ETag")
	if tag2 == tag || !bytes.Contains(second.body, []byte(icon.ID)) || bytes.Contains(second.body, []byte(`"png"`)) {
		t.Fatalf("new icon: ETag %q (was %q), body %s", tag2, tag, second.body)
	}
	e.want(e.do("GET", "/api/icons", iconEditor, nil, "If-None-Match", tag2), http.StatusNotModified)
	e.want(e.do("DELETE", "/api/icons/"+icon.ID, iconEditor, nil), http.StatusNoContent)
	third := e.want(e.do("GET", "/api/icons", iconEditor, nil, "If-None-Match", tag2), http.StatusOK)
	if third.header.Get("ETag") != tag {
		t.Errorf("empty library again: ETag %q, want %q", third.header.Get("ETag"), tag)
	}
	e.want(e.do("GET", "/api/icons", "", nil, "If-None-Match", tag), http.StatusUnauthorized)
}

// The editor asks for a picture only when something on screen uses it (#127): by id, with the hash
// as the tag, so a picture it already has costs a 304; a deleted icon is a 404 on the next look.
func TestTeamIconPNGRevalidates(t *testing.T) {
	e := setup(t)
	var made json.RawMessage
	e.want(e.upload("Gateway Interno", squareSVG("")), http.StatusCreated).json(t, &made)
	icon := onlyPixels(t, made)

	first := e.want(e.do("GET", "/api/icons/"+icon.ID+"/png", iconEditor, nil), http.StatusOK)
	tag := first.header.Get("ETag")
	if tag != `"`+icon.Hash+`"` || first.header.Get("Cache-Control") != "private, no-cache" || first.header.Get("Content-Type") != "image/png" {
		t.Fatalf("ETag %q, Cache-Control %q, Content-Type %q", tag, first.header.Get("Cache-Control"), first.header.Get("Content-Type"))
	}
	if !bytes.Equal(first.body, icon.PNG) {
		t.Error("the picture is not the one that was stored")
	}
	if again := e.want(e.do("GET", "/api/icons/"+icon.ID+"/png", iconEditor, nil, "If-None-Match", tag), http.StatusNotModified); len(again.body) != 0 {
		t.Errorf("a 304 with a body: %q", again.body)
	}
	e.want(e.do("GET", "/api/icons/"+icon.ID+"/png", iconEditor, nil, "If-None-Match", `"outro"`), http.StatusOK)

	// Hostile ids are not found, whatever they look like, and nobody without a login sees a picture.
	for _, id := range []string{"nao-e-uuid", "..%2Fme", "%27%20OR%201%3D1", "00000000-0000-0000-0000-000000000000"} {
		e.want(e.do("GET", "/api/icons/"+id+"/png", iconEditor, nil), http.StatusNotFound)
	}
	e.want(e.do("GET", "/api/icons/"+icon.ID+"/png", "", nil, "If-None-Match", tag), http.StatusUnauthorized)
	e.want(e.agent("GET", "/api/icons/"+icon.ID+"/png", e.token(iconEditor, "read").Secret, nil), http.StatusUnauthorized)

	e.want(e.do("DELETE", "/api/icons/"+icon.ID, iconEditor, nil), http.StatusNoContent)
	e.want(e.do("GET", "/api/icons/"+icon.ID+"/png", iconEditor, nil, "If-None-Match", tag), http.StatusNotFound)
}

func TestTeamIconsAccess(t *testing.T) {
	e := setup(t)
	body := map[string]string{"name": "x", "svg": squareSVG("")}
	for _, c := range []struct{ method, path string }{{"GET", "/api/icons"}, {"POST", "/api/icons"}, {"DELETE", "/api/icons/x"}} {
		e.want(e.do(c.method, c.path, "", body), http.StatusUnauthorized)
	}
	e.want(e.do("POST", "/api/icons", iconEditor, body, "Origin", "https://evil.example"), http.StatusForbidden)
	tok := e.token(iconEditor, "read", "write")
	e.want(e.agent("POST", "/api/icons", tok.Secret, body), http.StatusUnauthorized)

	var me struct{ User struct{ ID string } }
	e.want(e.do("GET", "/api/me", "viewer@oute.pro", nil), http.StatusOK).json(t, &me)
	e.want(e.do("PATCH", "/api/users/"+me.User.ID, "admin@oute.pro", map[string]string{"role": "viewer"}), http.StatusNoContent)
	e.want(e.do("GET", "/api/icons", "viewer@oute.pro", nil), http.StatusOK)
	e.want(e.do("POST", "/api/icons", "viewer@oute.pro", body), http.StatusForbidden)
	e.want(e.do("DELETE", "/api/icons/x", "viewer@oute.pro", nil), http.StatusForbidden)
}

func TestTeamIconLibraryFull(t *testing.T) {
	e := setup(t)
	var me struct{ User struct{ ID string } }
	e.want(e.do("GET", "/api/me", iconEditor, nil), http.StatusOK).json(t, &me)
	for i := range 200 {
		if _, err := e.first().AddTeamIcon(t.Context(), fmt.Sprintf("i%d", i), "i", []byte("x"), me.User.ID); err != nil {
			t.Fatal(err)
		}
	}
	e.want(e.upload("mais um", squareSVG("")), http.StatusUnprocessableEntity)
}

// Two uploads at once, one place left: the count and the insert are one decision, not two.
func TestTeamIconLibraryFullConcurrently(t *testing.T) {
	e := setup(t)
	var me struct{ User struct{ ID string } }
	e.want(e.do("GET", "/api/me", iconEditor, nil), http.StatusOK).json(t, &me)
	for i := range store.MaxTeamIcons - 1 {
		if _, err := e.first().AddTeamIcon(t.Context(), fmt.Sprintf("i%d", i), "i", []byte("x"), me.User.ID); err != nil {
			t.Fatal(err)
		}
	}
	const racers = 16
	// The window between the count and the insert is small: many rounds, each starting from one place left.
	for round := range 40 {
		var wg sync.WaitGroup
		start := make(chan struct{})
		errs := make([]error, racers)
		for i := range racers {
			wg.Add(1)
			go func() {
				defer wg.Done()
				<-start
				_, errs[i] = e.first().AddTeamIcon(t.Context(), fmt.Sprintf("corrida%d-%d", round, i), "c", []byte("x"), me.User.ID)
			}()
		}
		close(start)
		wg.Wait()
		added := 0
		for _, err := range errs {
			switch {
			case err == nil:
				added++
			case !errors.Is(err, store.ErrTooMany):
				t.Errorf("unexpected error: %v", err)
			}
		}
		icons, err := e.first().TeamIconNames(t.Context())
		if err != nil {
			t.Fatal(err)
		}
		if added != 1 || len(icons) != store.MaxTeamIcons {
			t.Fatalf("round %d: %d uploads got in, library has %d icons; want 1 and %d", round, added, len(icons), store.MaxTeamIcons)
		}
		for _, icon := range icons {
			if strings.HasPrefix(icon.Slug, "corrida") {
				if err := e.first().DeleteTeamIcon(t.Context(), icon.ID); err != nil {
					t.Fatal(err)
				}
			}
		}
	}
}

// Active content in the file never comes back, in any form: the answer to the upload
// and the list are a PNG and nothing of the text that was sent.
func TestTeamIconHostileInput(t *testing.T) {
	e := setup(t)
	for i, hostile := range []string{
		`<script>alert('marca-hostil')</script>`,
		`<rect width="1" height="1" onload="alert('marca-hostil')"/>`,
		`<foreignObject><body xmlns="http:` + `//www.w3.org/1999/xhtml"><img src="x" onerror="alert('marca-hostil')"/></body></foreignObject>`,
		`<a href="javascript:alert('marca-hostil')"><rect width="1" height="1"/></a>`,
		`<image href="https://marca-hostil.example/x.png"/>`,
		`<use href="https://marca-hostil.example/x.svg#a"/>`,
		`<style>@import "https://marca-hostil.example/a.css";</style>`,
		`<rect width="1" height="1" fill="url(https://marca-hostil.example/a)"/>`,
		`<!-- marca-hostil --><desc>marca-hostil</desc><title>marca-hostil</title>`,
	} {
		res := e.upload(fmt.Sprintf("hostil %d", i), squareSVG(hostile))
		if res.status != http.StatusCreated {
			t.Fatalf("%s: status = %d; body: %s", hostile, res.status, res.body)
		}
		icon := onlyPixels(t, res.body)
		for _, bad := range []string{"marca-hostil", "alert", "<svg", "<script", "javascript:"} {
			if bytes.Contains(res.body, []byte(bad)) || bytes.Contains(icon.PNG, []byte(bad)) {
				t.Errorf("%s: %q came back", hostile, bad)
			}
		}
	}
	var list []json.RawMessage
	e.want(e.do("GET", "/api/icons", iconEditor, nil), http.StatusOK).json(t, &list)
	if len(list) != 9 {
		t.Fatalf("stored %d icons", len(list))
	}
	for _, raw := range list {
		// The list carries names; the picture is one request away, and it is a PNG.
		listed := onlyNames(t, raw)
		onlyPixels(t, mustPNG(t, e, listed.ID))
	}
}

// The files of the three audits of PR #94, each of which froze or crashed the tab of
// whoever opened the library when it was served as SVG. Each one is either refused or
// becomes a 128×128 PNG, and the server answers in bounded time.
func TestTeamIconFilesThatFrozeTheTab(t *testing.T) {
	e := setup(t)
	const small = `<svg xmlns="` + iconNS + `" viewBox="0 0 24 24">`
	const big = `<svg xmlns="` + iconNS + `" viewBox="0 0 1000 1000">`
	join := func(n int, f func(int) string) string {
		var b strings.Builder
		for i := range n {
			b.WriteString(f(i))
		}
		return b.String()
	}
	levels := `<defs><path id="l0" d="M0 0h24v24z"/>` + join(9, func(i int) string {
		return fmt.Sprintf(`<g id="l%d">%s</g>`, i+1, strings.Repeat(fmt.Sprintf(`<use href="#l%d"/>`, i), 6))
	}) + `</defs><use href="#l9"/></svg>`
	hidden := `<use href="#none">` + join(10, func(i int) string { return fmt.Sprintf(`<g id="l%d"/>`, i) }) + `</use>`
	const rect = `<rect width="24" height="24" fill="#fff"`
	masks := ""
	for i := 9; i > 0; i-- {
		body := rect + `/>`
		if i < 9 {
			body = strings.Repeat(fmt.Sprintf(`%s mask="url(#m%d)"/>`, rect, i+1), 8)
		}
		masks += fmt.Sprintf(`<mask id="m%d">%s</mask>`, i, body)
	}
	dashed := func(n, step int) string {
		return join(n, func(i int) string {
			return fmt.Sprintf(`<path d="M0 %dH1000" stroke="red" stroke-width="9" stroke-dasharray=".001"/>`, i*step+5)
		})
	}
	curves := func(n int) string {
		return "M0 0" + join(n, func(i int) string {
			return fmt.Sprintf("C%d %d %d %d %d %d", i*377%1000, i*911%1000, i*613%1000, i*131%1000, i*271%1000, i*733%1000)
		})
	}
	scaled := func(n int) string {
		return big + `<path transform="scale(1e9)" stroke="red" d="` + curves(n) + `"/></svg>`
	}
	points := func(n int, format string) string {
		return join(n, func(i int) string { return fmt.Sprintf(format, i*377%1000, i*911%1000) })
	}

	for _, c := range []struct{ name, svg string }{
		{"1a use com id repetido", small + hidden + levels},
		{"1b máscara em máscara", small + masks + `<rect width="24" height="24" mask="url(#m1)"/></svg>`},
		{"1 use em cadeia", small + levels},
		{"2a tracejado com use", big + `<defs><g id="g">` + dashed(70, 14) + `</g></defs>` + strings.Repeat(`<use href="#g"/>`, 64) + `</svg>`},
		{"2b 900 linhas tracejadas", big + join(900, func(i int) string {
			return fmt.Sprintf(`<path d="M0 %dH999" stroke="red" stroke-dasharray=".001"/>`, i)
		}) + `</svg>`},
		{"2c polígono de 7000 pontos com 64 use", big + `<defs><polygon id="p" fill="none" stroke="red" stroke-width="80" points="` + points(7000, "%d,%d ") + `"/></defs>` + strings.Repeat(`<use href="#p"/>`, 64) + `</svg>`},
		{"2d 600 recortes por caminho longo", big + `<clipPath id="c"><path d="M0 0` + points(3500, "L%d %d") + `z"/></clipPath>` + strings.Repeat(`<rect width="9" height="9" clip-path="url(#c)"/>`, 600) + `</svg>`},
		{"3a 100 curvas em escala", scaled(100)},
		{"3b 200 curvas em escala", scaled(200)},
		{"3c 300 curvas em escala", scaled(300)},
		{"3d viewBox minúsculo", `<svg xmlns="` + iconNS + `" viewBox="0 0 0.000001 0.000001"><path stroke="red" d="` + curves(300) + `"/></svg>`},
		{"3e transform em style aninhado", big + `<style><style>path{transform:scale(1e9)}</style></style><path stroke="red" d="` + curves(300) + `"/></svg>`},
	} {
		t.Run(c.name, func(t *testing.T) {
			e.t = t
			if len(c.svg) > svgicon.MaxSize {
				t.Fatalf("the case is %d bytes: it would be refused by size alone", len(c.svg))
			}
			start := time.Now()
			res := e.upload(c.name, c.svg)
			// 5 s for a painter and 5 s of queue, plus slack for a loaded machine.
			if took := time.Since(start); took > 30*time.Second {
				t.Fatalf("the answer took %v", took)
			}
			switch res.status {
			case http.StatusCreated:
				onlyPixels(t, res.body)
			case http.StatusBadRequest:
			default:
				t.Fatalf("status = %d; body: %s", res.status, res.body)
			}
			t.Logf("%d bytes: %d em %v", len(c.svg), res.status, time.Since(start).Round(time.Millisecond))
		})
	}
}

// Whoever sends SVG after SVG waits; another person does not.
func TestTeamIconUploadsHaveAPace(t *testing.T) {
	e := setup(t)
	now := time.Now()
	e.srv.iconLimit = newLimiter(iconsPerMinute, 2)
	e.srv.iconLimit.now = func() time.Time { return now }
	bad := map[string]string{"name": "x", "svg": "nada"}
	for range 2 {
		e.want(e.do("POST", "/api/icons", editor, bad), 400)
	}
	if r := e.do("POST", "/api/icons", editor, bad); r.status != http.StatusTooManyRequests || r.header.Get("Retry-After") == "" {
		t.Fatalf("past the pace = %d (Retry-After %q), want 429", r.status, r.header.Get("Retry-After"))
	}
	e.want(e.do("POST", "/api/icons", admin, bad), 400)
	now = now.Add(time.Minute)
	e.want(e.do("POST", "/api/icons", editor, bad), 400)
}

// The agents' door names a team icon and the drawing gets the PNG.
func TestAgentUsesTeamIcons(t *testing.T) {
	e := setup(t)
	var icon storedIcon
	e.want(e.upload("Gateway Interno", squareSVG("")), http.StatusCreated).json(t, &icon)
	tok := e.token(iconEditor, "read", "write")

	code := "a [icone: gateway-interno]\nb [icone: banco]\na > b\n"
	var made struct{ ID, Code string }
	e.want(e.agent("POST", "/api/v1/scenes", tok.Secret, map[string]any{"title": "Time", "code": code}), http.StatusCreated).json(t, &made)
	var file struct {
		Files map[string]struct{ DataURL string }
	}
	e.want(e.agent("GET", "/api/v1/scenes/"+made.ID+"/export?format=excalidraw", tok.Secret, nil), http.StatusOK).json(t, &file)
	want := "data:image/png;base64," + base64.StdEncoding.EncodeToString(icon.PNG)
	if got := file.Files["dsl-icon-team-gateway-interno-"+icon.Hash].DataURL; got != want {
		t.Fatalf("file = %.120q; files: %d", got, len(file.Files))
	}
	var read struct{ Code string }
	e.want(e.agent("GET", "/api/v1/scenes/"+made.ID, tok.Secret, nil), http.StatusOK).json(t, &read)
	if !strings.Contains(read.Code, "[icone: gateway-interno]") {
		t.Fatalf("code = %q", read.Code)
	}

	e.want(e.do("DELETE", "/api/icons/"+icon.ID, iconEditor, nil), http.StatusNoContent)
	e.want(e.agent("POST", "/api/v1/scenes", tok.Secret, map[string]any{"title": "x", "code": code}), http.StatusUnprocessableEntity)
}
