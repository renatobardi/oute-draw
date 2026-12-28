package raster

import (
	"bytes"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	_ "image/gif"  // the formats a drawing may embed
	_ "image/jpeg" //
	_ "image/png"  //
	"math"
	"os"
	"strings"

	"github.com/srwiley/oksvg"
	"github.com/srwiley/rasterx"
	_ "golang.org/x/image/bmp" //
	xdraw "golang.org/x/image/draw"
	"golang.org/x/image/font/gofont/gomono"
	"golang.org/x/image/font/gofont/goregular"
	"golang.org/x/image/font/sfnt"
	"golang.org/x/image/math/f64"
	"golang.org/x/image/math/fixed"
	_ "golang.org/x/image/webp" //

	"github.com/renatobardi/oute-draw/internal/render"
	"github.com/renatobardi/oute-draw/internal/scene"
	"github.com/renatobardi/oute-draw/internal/svgicon"
)

const (
	// maxScale is how much a small drawing is enlarged, so its text stays sharp.
	maxScale = 2
	// maxSource is the largest embedded picture that is decoded: more pixels than this is
	// memory the painter does not have, and the picture is left out.
	maxSource = 16_000_000
	// maxRunes is how much text is set, in one element and in the whole drawing: a text of
	// megabytes is not something a picture shows.
	maxRunes      = 20_000
	maxRunesTotal = 400_000
	// maxRun is how many elements are read, and how many shapes go to the painter, at once.
	maxRun = 512
	// minFit is how small a line too wide for its box may get before it is let overflow.
	minFit = 0.5
)

// The Go fonts travel inside the binary (BSD licence, golang.org/x/image/font/gofont).
var (
	sans = mustFont(goregular.TTF)
	mono = mustFont(gomono.TTF)
)

func mustFont(ttf []byte) *sfnt.Font {
	f, err := sfnt.Parse(ttf)
	if err != nil {
		panic(err)
	}
	return f
}

// canvas is the picture being painted, and how the drawing maps onto it.
type canvas struct {
	img   *image.RGBA
	view  render.Box
	scale float64
	fill  *rasterx.Filler
	dash  *rasterx.Dasher
	buf   sfnt.Buffer
	runes int
	said  int
	// The strokes of hatched fills are counted over the whole drawing, not by run.
	hatch render.Hatching
	// What was read of each file, so an icon used by a hundred nodes is read once.
	icons    map[string]*oksvg.SvgIcon
	pictures map[string]image.Image
	files    map[string]render.File
}

// size is how many pixels the view takes: as wide as asked, never enlarged past maxScale,
// and never more pixels than MaxPixels.
func size(view render.Box, width int) (w, h int, scale float64) {
	vw, vh := view.MaxX-view.MinX, view.MaxY-view.MinY
	if width <= 0 {
		width = DefaultWidth
	}
	scale = math.Min(maxScale, float64(width)/vw)
	if px := vw * vh * scale * scale; px > MaxPixels {
		scale *= math.Sqrt(MaxPixels / px)
	}
	w, h = max(1, int(math.Ceil(vw*scale))), max(1, int(math.Ceil(vh*scale)))
	// Rounding up may have gone a row past the ceiling.
	if w*h > MaxPixels {
		h = max(1, MaxPixels/w)
	}
	return w, h, scale
}

// lots reads the elements a few hundred at a time and hands each lot over: fifty thousand
// of them read at once, and their SVG, are hundreds of MB that the picture does not need.
func lots(raw []json.RawMessage, each func([]scene.Element)) {
	for len(raw) > 0 {
		n := min(len(raw), maxRun)
		if els := render.Elements(raw[:n]); len(els) > 0 {
			each(els)
		}
		raw = raw[n:]
	}
}

// Paint draws the request. It runs inside the painter process; a test may call it as is.
func Paint(req Request) (*image.RGBA, error) {
	// First what the picture shows: the view of the whole drawing, as internal/render has it.
	view, any := render.Box{}, false
	labels := map[string][4]float64{}
	lots(req.Elements, func(els []scene.Element) {
		if _, ok := render.Bounds(els); !ok {
			return
		}
		render.Labels(els, labels)
		v := render.View(els)
		if !any {
			view, any = v, true
			return
		}
		view = render.Box{MinX: math.Min(view.MinX, v.MinX), MinY: math.Min(view.MinY, v.MinY), MaxX: math.Max(view.MaxX, v.MaxX), MaxY: math.Max(view.MaxY, v.MaxY)}
	})
	if !any {
		return nil, ErrEmpty
	}
	// An element with coordinates beyond any drawing is cut where internal/render cuts
	// its numbers, so the others still get a picture.
	view = render.Box{MinX: within(view.MinX), MinY: within(view.MinY), MaxX: within(view.MaxX), MaxY: within(view.MaxY)}
	if !(view.MaxX-view.MinX > 0) || !(view.MaxY-view.MinY > 0) {
		return nil, ErrEmpty
	}
	w, h, scale := size(view, req.Width)
	c := &canvas{
		img: image.NewRGBA(image.Rect(0, 0, w, h)), view: view, scale: scale,
		icons: map[string]*oksvg.SvgIcon{}, pictures: map[string]image.Image{}, files: req.Files,
	}
	if page, ok := parseColor(render.Page(req.Background)); ok {
		draw.Draw(c.img, c.img.Bounds(), image.NewUniform(page), image.Point{}, draw.Src)
	}
	// One scanner for both painters: it holds two numbers a pixel, which at the largest
	// picture is most of the memory. Each of them clears it after drawing: what one leaves
	// there would otherwise be painted again by the other, in the other's colour.
	scanner := rasterx.NewScannerGV(w, h, c.img, c.img.Bounds())
	c.fill = rasterx.NewFiller(w, h, scanner)
	c.dash = rasterx.NewDasher(w, h, scanner)

	// Then the drawing, in its order. Shapes go to the painter in runs, so that a text or
	// an image between two of them lands between them.
	lots(req.Elements, func(els []scene.Element) {
		render.Gaps(els, labels)
		var run []scene.Element
		flush := func() {
			if len(run) > 0 {
				c.shapes(run)
				run = run[:0]
			}
		}
		for _, el := range els {
			switch el.Kind {
			case "text":
				flush()
				c.text(el)
			case "image":
				flush()
				c.picture(el)
			default:
				run = append(run, el)
			}
		}
		flush()
	})
	return c.img, nil
}

// within keeps a coordinate inside what a drawing can be; what is not a number is 0.
func within(v float64) float64 {
	const far = 1e9
	if math.IsNaN(v) {
		return 0
	}
	return math.Max(-far, math.Min(far, v))
}

// toView is the transform from the drawing to the picture. The hair of difference between
// the axes is on purpose: with an even scale the painter leaves stroke widths and dashes
// in pixels, and with an uneven one it strokes in the drawing's own units (see svgicon).
func (c *canvas) toView() rasterx.Matrix2D {
	return rasterx.Identity.Scale(c.scale*(1+1e-6), c.scale).Translate(-c.view.MinX, -c.view.MinY)
}

func (c *canvas) shapes(run []scene.Element) {
	icon, err := oksvg.ReadIconStream(bytes.NewReader(render.Shapes(run, c.view, &c.hatch)), oksvg.IgnoreErrorMode)
	if err != nil {
		return
	}
	icon.Transform = c.toView()
	icon.Draw(c.dash, 1)
	c.dash.Clear()
}

// at maps a point of the drawing to the picture, turned by angle around the centre of el.
func (c *canvas) at(el scene.Element, x, y float64) (float64, float64) {
	if el.Angle != 0 {
		cx, cy := el.X+el.Width/2, el.Y+el.Height/2
		sin, cos := math.Sincos(el.Angle)
		x, y = cx+(x-cx)*cos-(y-cy)*sin, cy+(x-cx)*sin+(y-cy)*cos
	}
	return (x - c.view.MinX) * c.scale, (y - c.view.MinY) * c.scale
}

func opacity(el scene.Element) float64 {
	if el.Style == nil || el.Style.Opacity < 0 || el.Style.Opacity >= 100 {
		return 1
	}
	return el.Style.Opacity / 100
}

// ---------------------------------------------------------------- text

func fix(v float64) fixed.Int26_6 {
	// Far outside the picture is all the same to it, and keeps the number in range.
	return fixed.Int26_6(math.Max(-1e6, math.Min(1e6, v)) * 64)
}

// advance is how wide a line is at one unit of size.
func (c *canvas) advance(f *sfnt.Font, line string) float64 {
	const ppem = 1024
	total := fixed.Int26_6(0)
	for _, r := range line {
		idx, err := f.GlyphIndex(&c.buf, r)
		if err != nil {
			continue
		}
		adv, err := f.GlyphAdvance(&c.buf, idx, fixed.I(ppem), 0)
		if err == nil {
			total += adv
		}
	}
	return float64(total) / 64 / ppem
}

// text sets the lines of a text element, as internal/render places them: by the
// alignment, each on its baseline. The fonts here are not the reader's, so a line wider
// than the box the editor measured is made smaller until it fits.
func (c *canvas) text(el scene.Element) {
	t := el.Text
	ink, seen := render.Ink(el)
	col, ok := parseColor(ink)
	if t == nil || t.Value == "" || !seen || !ok {
		return
	}
	size, lead := t.Size, t.LineHeight
	if !(size > 0) || size > 4096 {
		size = 16
	}
	if !(lead > 0) || lead > 16 {
		lead = 1.25
	}
	f := sans
	if t.Font == 3 || t.Font == 8 {
		f = mono
	}
	// So much text and no more, in one element and in the whole picture.
	left := min(maxRunes, maxRunesTotal-c.runes)
	if left <= 0 {
		return
	}
	value := t.Value
	if len(value) > left {
		// Cut by bytes first, so a text of megabytes is not turned into runes whole.
		if r := []rune(value[:min(len(value), 4*left)]); len(r) > left {
			value = string(r[:left])
		}
	}
	lines := strings.Split(value, "\n")
	widest := 0.0
	c.runes += len(value)
	for _, l := range lines {
		widest = math.Max(widest, c.advance(f, l))
	}
	fit := 1.0
	if box := math.Abs(el.Width); box > 0 && widest*size > box {
		fit = math.Max(minFit, box/(widest*size))
	}
	ppem := size * fit * c.scale
	if !(ppem >= 1) {
		return // too small to read: nothing is better than a smudge
	}
	col.A = uint8(float64(col.A) * opacity(el))
	c.fill.SetColor(col)
	c.fill.SetWinding(true)
	for i, l := range lines {
		// The baseline sits about a third of the size below the middle of the line.
		y := el.Y + (float64(i)+0.5)*size*lead + size*0.35
		if py := (y - c.view.MinY) * c.scale; el.Angle == 0 && (py < -ppem || py > float64(c.img.Bounds().Dy())+ppem) {
			continue
		}
		width := c.advance(f, l) * size * fit
		x := el.X
		switch t.Align {
		case "center":
			x = el.X + el.Width/2 - width/2
		case "right":
			x = el.X + el.Width - width
		}
		for _, r := range l {
			idx, err := f.GlyphIndex(&c.buf, r)
			if err != nil {
				continue
			}
			segs, err := f.LoadGlyph(&c.buf, idx, fixed.Int26_6(ppem*64), nil)
			if err == nil {
				c.glyph(el, segs, x, y)
			}
			if adv, err := f.GlyphAdvance(&c.buf, idx, fixed.Int26_6(ppem*64), 0); err == nil {
				x += float64(adv) / 64 / c.scale
			}
		}
	}
	c.fill.Draw()
	c.fill.Clear()
}

// glyph adds the outline of one letter, whose origin is at (x, y) of the drawing.
func (c *canvas) glyph(el scene.Element, segs sfnt.Segments, x, y float64) {
	pt := func(p fixed.Point26_6) fixed.Point26_6 {
		px, py := c.at(el, x+float64(p.X)/64/c.scale, y+float64(p.Y)/64/c.scale)
		return fixed.Point26_6{X: fix(px), Y: fix(py)}
	}
	open := false
	for _, s := range segs {
		switch s.Op {
		case sfnt.SegmentOpMoveTo:
			if open {
				c.fill.Stop(true)
			}
			c.fill.Start(pt(s.Args[0]))
			open = true
		case sfnt.SegmentOpLineTo:
			c.fill.Line(pt(s.Args[0]))
		case sfnt.SegmentOpQuadTo:
			c.fill.QuadBezier(pt(s.Args[0]), pt(s.Args[1]))
		case sfnt.SegmentOpCubeTo:
			c.fill.CubeBezier(pt(s.Args[0]), pt(s.Args[1]), pt(s.Args[2]))
		}
	}
	if open {
		c.fill.Stop(true)
	}
}

// ---------------------------------------------------------------- images

// picture lays an embedded image over its place. One the painter cannot read (a format
// it does not know, a file that is not what it says, too many pixels) is left out, as a
// missing one is in the SVG.
func (c *canvas) picture(el scene.Element) {
	if el.Image == nil || el.Image.File == nil || !(math.Abs(el.Width) > 0) || !(math.Abs(el.Height) > 0) {
		return
	}
	id := *el.Image.File
	f, ok := c.files[id]
	if !ok || !scene.ImageTypes[f.MimeType] {
		return
	}
	if f.MimeType == "image/svg+xml" {
		c.vector(el, id, f.Data)
		return
	}
	src, seen := c.pictures[id]
	if !seen {
		src = decode(f.Data)
		c.pictures[id] = src
	}
	if src == nil {
		return
	}
	b := src.Bounds()
	// From the pixels of the file to its place in the drawing, turned, then to the picture.
	sx, sy := el.Width/float64(b.Dx()), el.Height/float64(b.Dy())
	ox, oy := c.at(el, el.X, el.Y)
	sin, cos := math.Sincos(el.Angle)
	m := f64.Aff3{
		sx * cos * c.scale, -sy * sin * c.scale, ox - float64(b.Min.X)*sx*cos*c.scale + float64(b.Min.Y)*sy*sin*c.scale,
		sx * sin * c.scale, sy * cos * c.scale, oy - float64(b.Min.X)*sx*sin*c.scale - float64(b.Min.Y)*sy*cos*c.scale,
	}
	var opts *xdraw.Options
	if o := opacity(el); o < 1 {
		opts = &xdraw.Options{SrcMask: image.NewUniform(color.Alpha{A: uint8(o * 255)})}
	}
	xdraw.ApproxBiLinear.Transform(c.img, m, src, b, xdraw.Over, opts)
}

// decode reads a raster file; nil when it cannot, or when it is too large to hold.
func decode(data []byte) image.Image {
	cfg, _, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || cfg.Width < 1 || cfg.Height < 1 || cfg.Width > maxSource/cfg.Height {
		return nil
	}
	img, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return nil
	}
	return img
}

// read turns an SVG file into what oksvg paints; nil when it cannot. It never goes quiet
// about it: a file left out, or painted without its text, clipping, masks or patterns, is
// said on stderr, which the parent logs (raster.go). Without that, an icon the painter
// refused was an empty square in the picture and nobody could tell why.
func (c *canvas) read(id string, data []byte) *oksvg.SvgIcon {
	clean, dropped, err := svgicon.CleanPartial(data)
	if err != nil {
		c.say("image %q left out: %v", id, err)
		return nil
	}
	if len(dropped) > 0 {
		c.say("image %q painted without its %s", id, strings.Join(dropped, ", "))
	}
	// currentColor has no meaning outside a page: oksvg refuses the whole file on it.
	// Black is the initial value of `color`.
	got, err := oksvg.ReadReplacingCurrentColor(bytes.NewReader(clean), "#000000", oksvg.IgnoreErrorMode)
	if err != nil {
		c.say("image %q left out: %v", id, err)
		return nil
	}
	if !(got.ViewBox.W > 0) || !(got.ViewBox.H > 0) {
		c.say("image %q left out: empty view box", id)
		return nil
	}
	return got
}

// say writes one line of what happened to a file, at most 20 a picture: the parent keeps
// the first bytes of stderr and logs them.
func (c *canvas) say(format string, args ...any) {
	if c.said++; c.said <= 20 {
		fmt.Fprintf(os.Stderr, format+"\n", args...)
	}
}

// vector paints an SVG file in its place. It goes through the same cleaning as an
// uploaded icon: what is left has no script, no link and nothing from outside the file.
func (c *canvas) vector(el scene.Element, id string, data []byte) {
	icon, seen := c.icons[id]
	if !seen {
		icon = c.read(id, data)
		c.icons[id] = icon
	}
	if icon == nil {
		return
	}
	box := icon.ViewBox
	cx, cy := el.X+el.Width/2, el.Y+el.Height/2
	icon.Transform = c.toView().
		Translate(cx, cy).Rotate(el.Angle).Translate(-cx, -cy).
		Translate(el.X, el.Y).Scale(el.Width/box.W*(1+1e-6), el.Height/box.H).Translate(-box.X, -box.Y)
	icon.Draw(c.dash, opacity(el))
	c.dash.Clear()
}

// ---------------------------------------------------------------- colours

// parseColor reads a colour as internal/render lets it through: #rgb, #rgba, #rrggbb,
// #rrggbbaa or a name.
func parseColor(s string) (color.NRGBA, bool) {
	if s == "" {
		return color.NRGBA{}, false
	}
	c, err := oksvg.ParseSVGColor(s)
	if err != nil || c == nil {
		return color.NRGBA{}, false
	}
	n := color.NRGBAModel.Convert(c).(color.NRGBA)
	return n, n.A > 0
}
