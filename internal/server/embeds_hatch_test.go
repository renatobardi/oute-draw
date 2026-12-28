package server

import (
	"fmt"
	"strings"
	"testing"
)

// The picture without a login hatches the fills too (#509): a fillStyle anybody may have
// written never reaches it, and no shape, however large, makes it large.
func TestEmbedImageHatchedByAHostileDrawing(t *testing.T) {
	e := setup(t)
	box := func(id, fillStyle string, side float64) string {
		return fmt.Sprintf(`{"id":%q,"type":"rectangle","x":0,"y":0,"width":%g,"height":%g,"backgroundColor":"#eab3a2","fillStyle":%q,"version":1,"versionNonce":1}`, id, side, side, fillStyle)
	}
	const hostile = `"/><script>SEGREDO</script><path d="`
	// Almost of no size: it took the whole picture down (audit of #539).
	const speck = `{"id":"speck","type":"diamond","x":0,"y":0,"width":1e-323,"height":0,"backgroundColor":"#eab3a2","fillStyle":"cross-hatch","version":1,"versionNonce":1}`
	elements := []string{speck, box("h", hostile, 100), box("big", "cross-hatch", 1e8)}
	for i := range 2000 {
		elements = append(elements, box(fmt.Sprintf("m%d", i), "cross-hatch", []float64{1000, 1e300}[i%2]))
	}
	embed := e.newEmbed(e.newScene("Trama", elements...))

	got := e.want(e.do("GET", picture(embed.Token), "", nil), 200)
	body := string(got.body)
	if !strings.HasPrefix(body, "<svg ") || !strings.HasSuffix(body, "</svg>") {
		t.Errorf("not a whole picture: %.300s", body)
	}
	if strings.Contains(body, "SEGREDO") || strings.Contains(body, "<script") || strings.Contains(body, "<pattern") {
		t.Errorf("the fillStyle reached the picture: %.300s", body)
	}
	if !strings.Contains(body, `fill="none" stroke="#eab3a2"`) {
		t.Errorf("nothing was hatched: %.300s", body)
	}
	// 2000 elements of solid fill are under 400 KB; the lines of a whole drawing add at
	// most 20 thousand strokes of a few dozen bytes.
	if len(body) > 2<<20 {
		t.Errorf("the picture has %d bytes", len(body))
	}
	t.Logf("%d bytes", len(body))
}
