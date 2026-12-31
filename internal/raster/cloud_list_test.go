package raster

import (
	"bytes"
	"encoding/json"
	"errors"
	"flag"
	"image"
	"io/fs"
	"os"
	"slices"
	"strings"
	"testing"

	"github.com/srwiley/oksvg"
	"github.com/srwiley/rasterx"

	"github.com/renatobardi/oute-draw/internal/svgicon"
)

// writeCloudList rewrites the list from the pack; for when the pack or the painter changes.
var writeCloudList = flag.Bool("write-cloud-list", false, "rewrite testdata/cloud_icons_refused.tsv")

const (
	cloudPack = "../../web/src/dsl/cloud.gen.json"
	cloudList = "testdata/cloud_icons_refused.tsv"
)

// cloudCauses says why the painter refused an official file as it is (#398): what it has that
// the painter cannot do (recorte, máscara, texto, padrão), and a gradient listed after the
// shape that uses it, which the renderer refuses along with the whole file.
func cloudCauses(t *testing.T, slug string, data []byte) []string {
	_, dropped, err := svgicon.CleanPartial(data)
	if err != nil {
		t.Errorf("%s: %v", slug, err)
		return nil
	}
	names := map[string]string{"clipPath": "recorte", "mask": "máscara", "text": "texto", "tspan": "texto", "textPath": "texto", "pattern": "padrão"}
	var out []string
	for _, d := range dropped {
		if name := names[d]; name != "" && !slices.Contains(out, name) {
			out = append(out, name)
		}
	}
	_, err = oksvg.ReadReplacingCurrentColor(bytes.NewReader(data), "#000000", oksvg.IgnoreErrorMode)
	if err != nil {
		if !strings.Contains(err.Error(), "url(#") {
			t.Errorf("%s: refused for a cause this list does not name: %v", slug, err)
		}
		out = append(out, "gradiente")
	}
	slices.Sort(out)
	return out
}

// Every icon of the pack goes through the painter's own reading and leaves something on the
// picture, and the list of those the file as it is would not, with the cause of each, is the
// one in testdata. The pack is downloaded by `npm run icons` and stays out of Git: without it
// the test is skipped. `make check` builds the web first and has it; the CI jobs that run the
// Go tests do not.
func TestCloudPackThroughThePainter(t *testing.T) {
	data, err := os.ReadFile(cloudPack)
	if errors.Is(err, fs.ErrNotExist) {
		t.Skip("no cloud icon pack: cd web && npm ci && npm run icons")
	}
	if err != nil {
		t.Fatal(err)
	}
	var pack map[string][2]string
	if err := json.Unmarshal(data, &pack); err != nil {
		t.Fatal(err)
	}
	slugs := make([]string, 0, len(pack))
	for slug := range pack {
		slugs = append(slugs, slug)
	}
	slices.Sort(slugs)
	var list strings.Builder
	list.WriteString("# Ícones de nuvem que o pintor recusava como vêm no arquivo oficial, e a causa (#398).\n" +
		"# Refazer: cd web && npm ci && npm run icons && cd .. && go test ./internal/raster -run CloudPack -write-cloud-list\n")
	for _, slug := range slugs {
		svg := []byte(pack[slug][1])
		if causes := cloudCauses(t, slug, svg); len(causes) > 0 {
			list.WriteString(slug + "\t" + strings.Join(causes, ", ") + "\n")
		}
		const side = 32
		icon := (&canvas{said: 1 << 20}).read(slug, svg)
		if icon == nil {
			t.Errorf("%s: the painter leaves it out", slug)
			continue
		}
		img := image.NewRGBA(image.Rect(0, 0, side, side))
		icon.SetTarget(-icon.ViewBox.X*side/icon.ViewBox.W, -icon.ViewBox.Y*side/icon.ViewBox.H, side, side)
		icon.Draw(rasterx.NewDasher(side, side, rasterx.NewScannerGV(side, side, img, img.Bounds())), 1)
		if !slices.ContainsFunc(img.Pix, func(v uint8) bool { return v != 0 }) {
			t.Errorf("%s: the painter leaves an empty square", slug)
		}
	}
	if *writeCloudList {
		if err := os.WriteFile(cloudList, []byte(list.String()), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	want, err := os.ReadFile(cloudList)
	if err != nil {
		t.Fatal(err)
	}
	if got := list.String(); got != string(want) {
		t.Errorf("the list of refused icons changed (%d lines, %d in %s); run with -write-cloud-list and read the difference",
			strings.Count(got, "\n"), strings.Count(string(want), "\n"), cloudList)
	}
}
