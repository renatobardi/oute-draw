package server

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"image"
	"image/png"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/renatobardi/oute-draw/internal/raster"
	"github.com/renatobardi/oute-draw/internal/store"
)

// notPage counts the pixels that are not the colour of the corner.
func notPage(img image.Image) int {
	b := img.Bounds()
	page := img.At(b.Min.X, b.Min.Y)
	n := 0
	for y := b.Min.Y; y < b.Max.Y; y++ {
		for x := b.Min.X; x < b.Max.X; x++ {
			if img.At(x, y) != page {
				n++
			}
		}
	}
	return n
}

// An agent that sees pictures asks for the picture of what it made (#367): by the route
// and by the tool, as a PNG of the width it asks for.
func TestThePictureOfADrawing(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	made := e.create(tok, diagram)
	path := "/api/v1/scenes/" + made.ID + "/export"

	r := e.want(e.agent("GET", path+"?format=png", tok.Secret, nil), 200)
	img, err := png.Decode(bytes.NewReader(r.body))
	if err != nil {
		t.Fatalf("the answer is not a PNG: %v; %.80q", err, r.body)
	}
	if b := img.Bounds(); b.Dx() < 200 || b.Dx() > raster.DefaultWidth || b.Dy() < 100 || notPage(img) < 2000 {
		t.Errorf("the picture is %v with %d pixels of drawing", b, notPage(img))
	}
	if ct := r.header.Get("Content-Type"); ct != "image/png" || !strings.Contains(r.header.Get("Content-Disposition"), `.png`) ||
		!strings.Contains(r.header.Get("Content-Security-Policy"), "sandbox") || r.header.Get("Cache-Control") != "no-store" {
		t.Errorf("headers: %v", r.header)
	}
	// As wide as asked, and no wider.
	for _, width := range []string{"64", "300", "2400"} {
		got, err := png.DecodeConfig(bytes.NewReader(e.want(e.agent("GET", path+"?format=png&width="+width, tok.Secret, nil), 200).body))
		if err != nil || (width != "2400" && got.Width != map[string]int{"64": 64, "300": 300}[width]) || got.Width > raster.MaxWidth {
			t.Errorf("width=%s: %+v %v", width, got, err)
		}
	}
	for name, query := range map[string]string{
		"too narrow": "?format=png&width=63", "too wide": "?format=png&width=2401", "zero": "?format=png&width=0", "negative": "?format=png&width=-300",
		"not a number": "?format=png&width=wide", "a float": "?format=png&width=300.5", "huge": "?format=png&width=99999999999999999999",
		"width for svg": "?format=svg&width=300", "width for the file": "?format=draw&width=300", "width, no format": "?width=300",
		"another format": "?format=jpeg", "upper": "?format=PNG", "a path": "?format=png/../svg",
	} {
		if r := e.agent("GET", path+query, tok.Secret, nil); r.status != 400 || bytes.HasPrefix(r.body, []byte("\x89PNG")) {
			t.Errorf("%s: %d %.80q", name, r.status, r.body)
		}
	}
	// The other formats are as they were.
	if r := e.want(e.agent("GET", path, tok.Secret, nil), 200); !bytes.HasPrefix(r.body, []byte("<svg")) {
		t.Errorf("without a format: %.40q", r.body)
	}

	// By the tool: the picture goes as an image, which the client hands to the model as one.
	s, err := e.mcp(tok.Secret)
	if err != nil {
		t.Fatal(err)
	}
	show := func(args map[string]any) (*mcp.CallToolResult, image.Image) {
		t.Helper()
		args["id"] = made.ID
		res, err := s.CallTool(t.Context(), &mcp.CallToolParams{Name: "export_image", Arguments: args})
		if err != nil {
			t.Fatal(err)
		}
		if res.IsError || len(res.Content) != 1 {
			return res, nil
		}
		pic, ok := res.Content[0].(*mcp.ImageContent)
		if !ok || pic.MIMEType != "image/png" {
			return res, nil
		}
		img, err := png.Decode(bytes.NewReader(pic.Data))
		if err != nil {
			t.Fatalf("the tool's picture: %v", err)
		}
		return res, img
	}
	if _, img := show(map[string]any{"format": "png"}); img == nil || img.Bounds().Dx() > 1200 || notPage(img) < 2000 {
		t.Errorf("export_image png: %v", img)
	}
	if _, img := show(map[string]any{"format": "png", "width": 200}); img == nil || img.Bounds().Dx() != 200 {
		t.Errorf("export_image png, 200 wide: %v", img)
	}
	// Without a format it is the text of the SVG, as before.
	if text, failed := e.call(s, "export_image", map[string]any{"id": made.ID}, nil); failed || !strings.HasPrefix(text, "<svg") {
		t.Errorf("export_image: %v %.40q", failed, text)
	}
	if text, failed := e.call(s, "export_image", map[string]any{"id": made.ID, "format": "svg"}, nil); failed || !strings.HasPrefix(text, "<svg") {
		t.Errorf("export_image svg: %v %.40q", failed, text)
	}
	for name, args := range map[string]map[string]any{
		"too narrow": {"format": "png", "width": 10}, "too wide": {"format": "png", "width": 99999}, "width for svg": {"width": 300},
		"another format": {"format": "gif"}, "no such drawing": {"id2": 1},
	} {
		args["id"] = made.ID
		if name == "no such drawing" {
			args = map[string]any{"id": store.NewID(), "format": "png"}
		}
		res, err := s.CallTool(t.Context(), &mcp.CallToolParams{Name: "export_image", Arguments: args})
		if err == nil && !res.IsError {
			t.Errorf("%s: answered %+v", name, res.Content)
		}
	}
	// The tools that change a drawing say how to look at the result.
	tools, err := s.ListTools(t.Context(), nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, tool := range tools.Tools {
		switch tool.Name {
		case "create_scene", "update_scene", "apply_diff", "export_image":
			if !strings.Contains(tool.Description, "format=png") {
				t.Errorf("%s does not say that the picture can be asked for", tool.Name)
			}
		}
	}

	// In the trail like any other call.
	var calls []store.APICall
	e.want(e.do("GET", "/api/tokens/calls", editor, nil), 200).json(t, &calls)
	seen := map[string]bool{}
	for _, c := range calls {
		seen[c.Route+" "+c.Tool] = true
	}
	if !seen["/api/v1/scenes/{id}/export "] || !seen["/mcp export_image"] {
		t.Errorf("the trail: %v", seen)
	}

	// Without the read scope there is no picture, by either door; nor of what is not there.
	blind := e.token(editor, "write")
	e.want(e.agent("GET", path+"?format=png", blind.Secret, nil), 403)
	e.want(e.agent("GET", "/api/v1/scenes/"+store.NewID()+"/export?format=png", tok.Secret, nil), 404)
	e.want(e.do("DELETE", "/api/scenes/"+made.ID, editor, nil), 204)
	e.want(e.agent("GET", path+"?format=png", tok.Secret, nil), 404)
}

// What the painter cannot give, and how the agent is told what to do about it.
func TestWhenThereIsNoPicture(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	made := e.create(tok, diagram)
	path := "/api/v1/scenes/" + made.ID + "/export?format=png"

	// A drawing with nothing in it has no picture; its SVG is still an (empty) SVG.
	empty := e.newScene("Vazio")
	if r := e.agent("GET", "/api/v1/scenes/"+empty+"/export?format=png", tok.Secret, nil); r.status != 422 || !strings.Contains(string(r.body), "empty") {
		t.Errorf("an empty drawing: %d %s", r.status, r.body)
	}
	e.want(e.agent("GET", "/api/v1/scenes/"+empty+"/export", tok.Secret, nil), 200)

	// Too heavy for the time it has: it says so, and what to try.
	e.srv.pictures = raster.NewPainterFor(time.Nanosecond, time.Second, 2)
	r := e.agent("GET", path, tok.Secret, nil)
	if r.status != 422 || !strings.Contains(string(r.body), "smaller width") {
		t.Errorf("a picture that takes too long: %d %s", r.status, r.body)
	}
	s, err := e.mcp(tok.Secret)
	if err != nil {
		t.Fatal(err)
	}
	if text, failed := e.call(s, "export_image", map[string]any{"id": made.ID, "format": "png"}, nil); !failed || !strings.Contains(text, "smaller width") {
		t.Errorf("export_image of a picture that takes too long: %v %s", failed, text)
	}
	// Every painter taken: come back in a few seconds. Nothing waits for long.
	e.srv.pictures = raster.NewPainterFor(time.Minute, 50*time.Millisecond, 0)
	start := time.Now()
	r = e.agent("GET", path, tok.Secret, nil)
	if r.status != http.StatusServiceUnavailable || r.header.Get("Retry-After") == "" || time.Since(start) > 5*time.Second {
		t.Errorf("with every painter taken: %d %s after %s", r.status, r.body, time.Since(start))
	}
	// The SVG never needed a painter.
	e.want(e.agent("GET", "/api/v1/scenes/"+made.ID+"/export", tok.Secret, nil), 200)
	// A refusal is in the trail with its status, and nothing else broke.
	var calls []store.APICall
	e.want(e.do("GET", "/api/tokens/calls", editor, nil), 200).json(t, &calls)
	statuses := map[int]bool{}
	for _, c := range calls {
		statuses[c.Status] = true
	}
	if !statuses[422] || !statuses[503] {
		t.Errorf("the trail has %v", statuses)
	}
}

// The isometric pieces of the architecture kit (#451) come out in the SVG and in the PNG the server
// draws, by the Portuguese name and by the English one. Each piece is one picture of flat-coloured
// paths, and the role colours it: a drawing with the role changed gives another picture.
func TestAgentDrawsIsometricPieces(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	pieces := [][2]string{
		{"peca-servidor", "piece-server"}, {"peca-rack", "piece-rack"}, {"peca-portao", "piece-gate"}, {"peca-fila", "piece-queue"},
		{"peca-silo", "piece-silo"}, {"peca-nuvem", "piece-cloud"}, {"peca-tela", "piece-screen"}, {"peca-escudo", "piece-shield"},
	}
	for lang, col := range map[string]int{"pt": 0, "en": 1} {
		var code, plain, other strings.Builder
		for i, names := range pieces {
			fmt.Fprintf(&code, "n%d [icone: %s, papel: servico]\n", i, names[col])
			fmt.Fprintf(&other, "n%d [icone: %s, papel: dados]\n", i, names[col])
			fmt.Fprintf(&plain, "n%d [icone: cubo]\n", i)
		}
		made := map[string]struct{ ID, Code string }{}
		for name, src := range map[string]string{"piece": code.String(), "role": other.String(), "cube": plain.String()} {
			var m struct{ ID, Code string }
			e.want(e.agent("POST", "/api/v1/scenes", tok.Secret, map[string]any{"title": "Peças " + lang + " " + name, "code": src}), http.StatusCreated).json(t, &m)
			made[name] = m
		}
		export := func(name, format string) []byte {
			return e.want(e.agent("GET", "/api/v1/scenes/"+made[name].ID+"/export?format="+format, tok.Secret, nil), http.StatusOK).body
		}

		var file struct {
			Files map[string]struct{ DataURL string }
		}
		if err := json.Unmarshal(export("piece", "excalidraw"), &file); err != nil {
			t.Fatal(err)
		}
		if len(file.Files) != len(pieces) {
			t.Fatalf("%s: %d piece files, want %d", lang, len(file.Files), len(pieces))
		}
		for id, f := range file.Files {
			b64, _ := strings.CutPrefix(f.DataURL, "data:image/svg+xml;base64,")
			data, err := base64.StdEncoding.DecodeString(b64)
			if err != nil || !strings.HasPrefix(id, "dsl-piece-") || !strings.Contains(string(data), "<path") || strings.ContainsAny(string(data), "\n") ||
				strings.Contains(string(data), "currentColor") || strings.Contains(string(data), "Gradient") {
				t.Errorf("%s %s: err=%v svg=%.120q", lang, id, err, data)
			}
		}

		svg := string(export("piece", "svg"))
		if n := strings.Count(svg, "<image"); n < len(pieces) {
			t.Errorf("%s: the SVG draws %d pictures, want %d", lang, n, len(pieces))
		}
		withBody, otherBody, cubeBody := export("piece", "png"), export("role", "png"), export("cube", "png")
		with, err := png.Decode(bytes.NewReader(withBody))
		if err != nil {
			t.Fatalf("%s: not a PNG: %v", lang, err)
		}
		if a := notPage(with); a < 4000 || bytes.Equal(withBody, cubeBody) {
			t.Errorf("%s: the PNG has %d painted pixels, or is the same as the one with cubes: the pieces did not come out", lang, a)
		}
		// Another role, another picture: the tones are the role's, in the PNG as well.
		if bytes.Equal(withBody, otherBody) {
			t.Errorf("%s: the PNG did not change with the role", lang)
		}
	}
}
