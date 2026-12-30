package server

import (
	"bytes"
	"encoding/base64"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"testing"

	"github.com/srwiley/oksvg"
	"github.com/srwiley/rasterx"

	"github.com/renatobardi/oute-draw/internal/store"
	"github.com/renatobardi/oute-draw/internal/svgicon"
)

// Before PR #470 an icon with a gradient was painted by the renderer as it came: the gradient,
// in the file's units, was laid over the first pixels and the rest took its last colour. The
// library keeps the PNG and not the SVG, so such an icon cannot be painted again: it stays as
// it was stored until somebody deletes it and sends the file again (#398).
func TestIconStoredWithASquashedGradientStaysAsItIs(t *testing.T) {
	e := setup(t)
	svg := `<svg xmlns="` + iconNS + `" viewBox="0 0 24 24"><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="24" y2="0"><stop stop-color="#f00"/><stop offset="1" stop-color="#00f"/></linearGradient><rect width="24" height="24" fill="url(#g)"/></svg>`

	// The old painting: the renderer with the gradient left in the file.
	old, err := oksvg.ReadIconStream(bytes.NewReader([]byte(svg)), oksvg.IgnoreErrorMode)
	if err != nil {
		t.Fatal(err)
	}
	img := image.NewRGBA(image.Rect(0, 0, svgicon.Side, svgicon.Side))
	old.Transform = rasterx.Identity.Scale(svgicon.Side/24.0*(1+1e-6), svgicon.Side/24.0)
	old.Draw(rasterx.NewDasher(svgicon.Side, svgicon.Side, rasterx.NewScannerGV(svgicon.Side, svgicon.Side, img, img.Bounds())), 1)
	var squashed bytes.Buffer
	if err := png.Encode(&squashed, img); err != nil {
		t.Fatal(err)
	}
	middle := func(data []byte) color.NRGBA {
		t.Helper()
		got, err := png.Decode(bytes.NewReader(data))
		if err != nil {
			t.Fatal(err)
		}
		return color.NRGBAModel.Convert(got.At(svgicon.Side/2, svgicon.Side/2)).(color.NRGBA)
	}
	if c := middle(squashed.Bytes()); c.B < 240 || c.R > 15 {
		t.Fatalf("the old painting is not the squashed one: the middle is %v, want the last stop (blue)", c)
	}

	var me struct{ User struct{ ID string } }
	e.want(e.do("GET", "/api/me", iconEditor, nil), http.StatusOK).json(t, &me)
	stored, err := e.srv.store.AddTeamIcon(store.WithWorkspace(t.Context(), e.srv.first), "antigo", "Antigo", squashed.Bytes(), me.User.ID)
	if err != nil {
		t.Fatal(err)
	}

	served := func() []byte {
		return e.want(e.do("GET", "/api/icons/"+stored.ID+"/png", iconEditor, nil), http.StatusOK).body
	}
	if !bytes.Equal(served(), squashed.Bytes()) {
		t.Error("the library does not serve the stored picture")
	}
	// A diagram that names it gets the same bytes.
	tok := e.token(iconEditor, "read", "write")
	var made struct{ ID string }
	e.want(e.agent("POST", "/api/v1/scenes", tok.Secret, map[string]any{"title": "x", "code": "a [icone: antigo]\n"}), http.StatusCreated).json(t, &made)
	var file struct {
		Files map[string]struct{ DataURL string }
	}
	e.want(e.agent("GET", "/api/v1/scenes/"+made.ID+"/export?format=excalidraw", tok.Secret, nil), http.StatusOK).json(t, &file)
	want := "data:image/png;base64," + base64.StdEncoding.EncodeToString(squashed.Bytes())
	if got := file.Files["dsl-icon-team-antigo-"+stored.Hash].DataURL; got != want {
		t.Errorf("the drawing's file = %.80q, want the stored picture; files: %d", got, len(file.Files))
	}
	// Sending the file under the same name does not replace it…
	e.want(e.upload("Antigo", svg), http.StatusConflict)
	if !bytes.Equal(served(), squashed.Bytes()) {
		t.Error("a refused upload rewrote the stored picture")
	}
	// …deleting it and sending it again does: the gradient becomes its average colour.
	e.want(e.do("DELETE", "/api/icons/"+stored.ID, iconEditor, nil), http.StatusNoContent)
	var again storedIcon
	e.want(e.upload("Antigo", svg), http.StatusCreated).json(t, &again)
	if c := middle(again.PNG); c != (color.NRGBA{128, 0, 128, 255}) {
		t.Errorf("sent again, the middle is %v, want the average (128, 0, 128)", c)
	}
}
