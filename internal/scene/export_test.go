package scene

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
	"testing"
	"time"
)

func drawFile(id, mime string, data []byte) DrawFile {
	return DrawFile{ID: id, MimeType: mime, Size: int64(len(data)), Created: time.UnixMilli(5), Open: func() (io.Reader, error) { return bytes.NewReader(data), nil }}
}

// What WriteDraw writes is a `.draw` the reader takes, with the images, the canvas settings
// and the order of the slides, whichever shape the elements are stored in.
func TestWriteDrawReadsBack(t *testing.T) {
	src, err := Import(fixture(t, "shapes.excalidraw"))
	if err != nil {
		t.Fatal(err)
	}
	live := 0
	for _, raw := range src.Elements {
		var el Element
		if json.Unmarshal(raw, &el) == nil && !el.Deleted {
			live++
		}
	}
	for shape, list := range map[string][]json.RawMessage{"model": src.Elements, "excalidraw": Excalidraw(src.Elements)} {
		stored, _ := json.Marshal(list)
		var b bytes.Buffer
		info, err := WriteDraw(&b, stored, json.RawMessage(`{"viewBackgroundColor":"#fff","gridSize":20,"scrollX":9,"token":"x"}`), nil, nil)
		if err != nil {
			t.Fatal(err)
		}
		d, err := Decode(b.Bytes())
		if err != nil {
			t.Fatalf("%s: %v", shape, err)
		}
		if len(d.Elements) != live || info.Elements != live || info.LeftOut != 0 {
			t.Errorf("%s: %d elements in the file, info %+v, want %d", shape, len(d.Elements), info, live)
		}
		if string(d.AppState) != `{"gridSize":20,"viewBackgroundColor":"#fff"}` {
			t.Errorf("%s: appState %s", shape, d.AppState)
		}
	}
}

func TestWriteDrawSlidesAndImages(t *testing.T) {
	stored := []byte(`[
		{"id":"f1","type":"frame","version":1},{"id":"f2","kind":"slide","version":1},{"id":"gone","type":"frame","isDeleted":true},
		{"id":"i1","type":"image","fileId":"usada"},{"id":"i2","kind":"image","image":{"file":"perdida"}}]`)
	png := []byte("\x89PNG-dados")
	var b bytes.Buffer
	missing := drawFile("perdida", "image/png", nil)
	missing.Open = func() (io.Reader, error) { return nil, ErrGone }
	info, err := WriteDraw(&b, stored, nil, []string{"f2", "gone", "f1", "f2", "nada"}, []DrawFile{
		drawFile("usada", "image/png", png), drawFile("orfa", "image/png", png), missing,
	})
	if err != nil {
		t.Fatal(err)
	}
	d, err := Decode(b.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	if fmt.Sprint(d.Slides) != "[f2 f1]" || fmt.Sprint(SlideOrder(d.Elements)) != "[f2 f1]" {
		t.Errorf("slides %v, positions %v, want f2 f1", d.Slides, SlideOrder(d.Elements))
	}
	if len(d.Files) != 1 || d.Files["usada"].MimeType != "image/png" || !info.Embedded["usada"] || info.Missing != 1 || !info.Opens || info.Why != "images" {
		t.Errorf("files %v, info %+v", d.Files, info)
	}
	// An image that could not be read is an error, not a drawing without it.
	down := errors.New("banco fora")
	bad := drawFile("usada", "image/png", png)
	bad.Open = func() (io.Reader, error) { return nil, down }
	if _, err := WriteDraw(&bytes.Buffer{}, stored, nil, nil, []DrawFile{bad}); !errors.Is(err, down) {
		t.Errorf("a failed read = %v", err)
	}
}

// One element that the reader refuses would take the whole drawing along: it stays out,
// counted, and the others go.
func TestWriteDrawHostileElements(t *testing.T) {
	deep := strings.Repeat(`{"a":`, 200) + "1" + strings.Repeat("}", 200)
	stored := []byte(`[null,3,"x",[],{},{"id":"ok","type":"rectangle"},{"id":"ok","type":"ellipse"},{"type":"rectangle"},{"id":"semtipo"},
		{"id":"web","type":"iframe","link":"javascript:alert(1)"},{"id":7,"type":"text"},
		{"id":"fundo","type":"rectangle","customData":{"dsl":` + deep + `}},
		{"id":"\"},\"x\":{","type":"text","text":"</script>\u2028"},{"id":"img","type":"image","fileId":"../../etc"}]`)
	var b bytes.Buffer
	info, err := WriteDraw(&b, stored, json.RawMessage(`[1]`), nil, []DrawFile{
		drawFile("../../etc", "image/png", []byte("x")), drawFile("img", "text/html", []byte("x")),
	})
	if err != nil {
		t.Fatal(err)
	}
	d, err := Decode(b.Bytes())
	if err != nil {
		t.Fatalf("%v\n%s", err, b.Bytes())
	}
	if len(d.Elements) != 3 || info.Elements != 3 || info.LeftOut != 7 || len(d.Files) != 0 {
		t.Errorf("%d elements, %d files, info %+v", len(d.Elements), len(d.Files), info)
	}
	for _, bad := range []string{``, `{}`, `null`, `[{"id":`, `[{]`} {
		if _, err := WriteDraw(&bytes.Buffer{}, []byte(bad), nil, nil, nil); err == nil {
			t.Errorf("stored elements %q were written", bad)
		}
	}
}

// Images past what the reader takes stay out of the file, and the info says so.
func TestWriteDrawStopsAtTheReadersLimit(t *testing.T) {
	var els []string
	var files []DrawFile
	data := bytes.Repeat([]byte{7}, 15<<20)
	for i := range 5 {
		id := fmt.Sprintf("img%d", i)
		els = append(els, fmt.Sprintf(`{"id":"e%d","type":"image","fileId":%q}`, i, id))
		files = append(files, drawFile(id, "image/png", data))
	}
	var b bytes.Buffer
	info, err := WriteDraw(&b, []byte("["+strings.Join(els, ",")+"]"), nil, nil, files)
	if err != nil {
		t.Fatal(err)
	}
	if b.Len() > MaxDocumentBytes || len(info.Embedded) != 3 || info.Missing != 2 || !info.Opens {
		t.Errorf("%d bytes, info %+v", b.Len(), info)
	}
	if _, err := Decode(b.Bytes()); err != nil {
		t.Error(err)
	}
}

func TestImageExt(t *testing.T) {
	for mime := range ImageTypes {
		if ext := ImageExt(mime); ext == ".bin" || strings.ContainsAny(ext[1:], "./+") {
			t.Errorf("%s: %q", mime, ext)
		}
	}
	if ImageExt("text/../html") != ".bin" {
		t.Error("an unknown type picked its own extension")
	}
}
