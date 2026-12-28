package render

// The public picture is read by people who cannot open the drawing, and whoever
// downloads it has its source. So it carries what the editor shows and nothing
// else, and its size is bounded while it is built.

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"strings"

	"github.com/renatobardi/oute-draw/internal/scene"
)

// ErrTooLarge is a drawing whose public picture would pass one of the limits.
var ErrTooLarge = errors.New("render: the picture is too large")

const (
	maxPublicBytes  = 32 << 20
	maxPublicPoints = 200_000
	maxPublicText   = 1 << 20
	maxPublicLines  = 20_000
	// frameSlack absorbs rounding when telling whether something is inside its slide.
	frameSlack = 1
)

// Shown is one element of the public picture.
type Shown struct {
	scene.Element
	// clip is the slide that cuts the element; nil when nothing does.
	clip *scene.Element
	// withheld is an image drawn as an empty box: its file would show more than the editor.
	withheld bool
	// cut is what is left of a text its slide cuts; nil when the text is drawn whole.
	cut []Cut
}

// Shows keeps what the editor shows. Transparent elements and what its slide hides
// are left out. A cropped image, one partly outside its slide or in a format
// that can hide content becomes an empty box.
func Shows(elements []scene.Element, files map[string]string) []Shown {
	slides := map[string]scene.Element{}
	for _, el := range elements {
		if el.Kind == scene.KindSlide {
			slides[el.ID] = el
		}
	}
	out := make([]Shown, 0, len(elements))
	measured := 0 // bytes of text laid out so far: laying out costs memory per character
	for _, el := range elements {
		if el.Style != nil && el.Style.Opacity <= 0 {
			continue
		}
		if !retain(el) {
			continue
		}
		shown := Shown{Element: el}
		if el.Kind == "image" {
			if el.Width == 0 || el.Height == 0 || el.Image == nil || el.Image.File == nil {
				continue
			}
			crop := bytes.TrimSpace(el.Image.Crop)
			shown.withheld = len(crop) > 0 && string(crop) != "null" ||
				files != nil && !cleanable(files[*el.Image.File])
		}
		if el.SlideID != nil && el.Kind != scene.KindSlide {
			if slide, ok := slides[*el.SlideID]; ok && el.Kind == "text" && el.Text != nil && el.Text.Value != "" {
				// More text than a picture may carry is not laid out (affordable would refuse it
				// later, but only after this had been paid for): what is left unmeasured is left out.
				if measured += len(el.Text.Value); measured > maxPublicText {
					continue
				}
				keep, cut := fitText(el, slide)
				if !keep {
					continue
				}
				shown.cut = cut
			} else if ok {
				inside, outside := against(el, slide)
				switch {
				case outside && len(el.Groups) > 0:
					continue // the editor cuts it along with the rest of its group
				case inside || outside: // the editor cuts only what overlaps the slide
				case el.Kind == "text" || el.Kind == "freedraw":
					continue // cutting it by sight would keep the hidden part in the file
				case el.Kind == "image":
					shown.withheld, shown.clip = true, &slide
				default:
					shown.clip = &slide
				}
			}
		}
		out = append(out, shown)
	}
	return out
}

// fitText says what of a text its slide leaves. The text is measured with the fonts of
// the app: a line that ends inside the slide is drawn whole, and from the character
// that passes the edge on, the rest of the line is not in the picture.
func fitText(el, slide scene.Element) (keep bool, cut []Cut) {
	area, _ := Bounds([]scene.Element{slide})
	box, _ := footprint(el)
	if box.MaxX < area.MinX || box.MinX > area.MaxX || box.MaxY < area.MinY || box.MinY > area.MaxY {
		return len(el.Groups) == 0, nil // the editor cuts only what overlaps its slide
	}
	if el.Angle != 0 { // a turned text is kept whole or not at all
		return box.MinX >= area.MinX-textSlack && box.MinY >= area.MinY-textSlack &&
			box.MaxX <= area.MaxX+textSlack && box.MaxY <= area.MaxY+textSlack, nil
	}
	kept, whole := cutText(el, area)
	switch {
	case whole:
		return true, nil
	case len(kept) == 0:
		return false, nil
	}
	return true, kept
}

// Images is the elements whose file content the picture needs.
func Images(shown []Shown) []scene.Element {
	var out []scene.Element
	for _, el := range shown {
		if el.Kind == "image" && !el.withheld {
			out = append(out, el.Element)
		}
	}
	return out
}

// against places an element relative to the slide that cuts it.
func against(el, slide scene.Element) (inside, outside bool) {
	b, ok := Bounds([]scene.Element{el})
	if el.Kind == "text" {
		b, ok = footprint(el)
	}
	s, _ := Bounds([]scene.Element{slide})
	if !ok {
		return true, false
	}
	inside = b.MinX >= s.MinX-frameSlack && b.MinY >= s.MinY-frameSlack && b.MaxX <= s.MaxX+frameSlack && b.MaxY <= s.MaxY+frameSlack
	outside = b.MaxX < s.MinX || b.MinX > s.MaxX || b.MaxY < s.MinY || b.MinY > s.MaxY
	return inside, outside
}

// seeThrough reports a colour written with no alpha at all.
func seeThrough(c string) bool {
	return len(c) == 9 && strings.HasPrefix(c, "#") && strings.HasSuffix(c, "00") ||
		len(c) == 5 && strings.HasPrefix(c, "#") && strings.HasSuffix(c, "0")
}

// Public draws the picture served without a login. Each image file is written once,
// however many elements use it, and carries its pixels only.
func Public(ctx context.Context, shown []Shown, files map[string]File, background string) (string, error) {
	return compose(ctx, shown, files, background, false)
}

// Moving is the same picture with dots that run along its arrows. Past what a browser should
// move, or past the size of a picture, it is the still one.
func Moving(ctx context.Context, shown []Shown, files map[string]File, background string) (string, error) {
	return compose(ctx, shown, files, background, true)
}

func compose(ctx context.Context, shown []Shown, files map[string]File, background string, moving bool) (string, error) {
	if err := affordable(shown); err != nil {
		return "", err
	}
	// What a slide cuts off does not size the picture: the slide itself does.
	var sized []scene.Element
	for _, el := range shown {
		if el.clip != nil {
			sized = append(sized, *el.clip)
		} else {
			sized = append(sized, el.Element)
		}
	}
	var s strings.Builder
	open(&s, sized, background)

	// The line of an arrow opens around its label, as in the editor and in the exported picture.
	// Only the labels this picture shows count: one the slide hides leaves the line whole.
	shown = openArrows(shown)

	defined := map[string]string{} // file id → symbol id, "" when its content is unusable
	clips, spent := 0, 0
	var hatch Hatching
	for _, el := range shown {
		body, drawn := "", el.Element
		switch {
		case el.clip != nil && (el.Kind == "line" || el.Kind == "arrow"):
			body, drawn.Angle = trace(el.Element, *el.clip, &hatch), 0
		case el.cut != nil:
			body = textCut(el.Element, el.cut)
		case el.Kind != "image":
			body = shape(el.Element, nil, &hatch)
		case !el.withheld:
			id := *el.Image.File
			symbol, done := defined[id]
			if !done {
				f, ok := files[id]
				if !ok {
					continue // the upload never arrived
				}
				if len(defined) >= maxPictureImages {
					return "", ErrTooLarge
				}
				if w, h, ok := dimensions(f.MimeType, f.Data); ok && w*h <= maxImagePixels {
					if spent += w * h; spent > maxPicturePixels {
						return "", ErrTooLarge
					}
					if err := ctx.Err(); err != nil {
						return "", err
					}
					if pic, clean := cleanPicture(f.MimeType, f.Data); clean {
						symbol = fmt.Sprintf("f%d", len(defined))
						fmt.Fprintf(&s, `<symbol id="%s" viewBox="0 0 1000 1000" preserveAspectRatio="none"><image width="1000" height="1000" preserveAspectRatio="none"%s href="data:%s;base64,%s"/></symbol>`,
							symbol, turned(pic.turn), pic.mime, base64.StdEncoding.EncodeToString(pic.data))
					}
				}
				defined[id] = symbol
			}
			if symbol == "" {
				body = placeholder(el.Element)
			} else {
				body = fmt.Sprintf(`<use href="#%s" x="%s" y="%s" width="%s" height="%s"/>`, symbol, n(el.X), n(el.Y), n(el.Width), n(el.Height))
			}
		default:
			body = placeholder(el.Element)
		}
		if body == "" {
			continue
		}
		if el.clip != nil {
			// The slide may come after its content, so the cut is defined at first use.
			id := fmt.Sprintf("c%d", clips)
			clips++
			slide := el.clip
			fmt.Fprintf(&s, `<clipPath id="%s">%s</clipPath><g clip-path="url(#%s)">`, id, cutOut(slide, el.Element), id)
		}
		wrap(&s, drawn, body)
		if el.clip != nil {
			s.WriteString(`</g>`)
		}
		if s.Len() > maxPublicBytes {
			return "", ErrTooLarge
		}
	}
	if moving {
		if dots := motion(shown); s.Len()+len(dots) <= maxPublicBytes {
			s.WriteString(dots)
		}
	}
	s.WriteString(`</svg>`)
	return s.String(), nil
}

// openArrows gives each arrow the box of its label. It works on a copy: the caller's list is
// not touched.
func openArrows(shown []Shown) []Shown {
	els := make([]scene.Element, 0, len(shown))
	for _, el := range shown {
		els = append(els, el.Element)
	}
	labels := map[string][4]float64{}
	Labels(els, labels)
	if len(labels) == 0 {
		return shown
	}
	Gaps(els, labels)
	out := make([]Shown, len(shown))
	copy(out, shown)
	for i := range out {
		out[i].Gap = els[i].Gap
	}
	return out
}

// cutOut is the clip of a slide: its rectangle, less the room an arrow leaves for its label.
// The hole is cut to the slide, so that it never widens what the slide shows.
func cutOut(slide *scene.Element, el scene.Element) string {
	x0, y0, x1, y1 := slide.X, slide.Y, slide.X+slide.Width, slide.Y+slide.Height
	rect := func(x0, y0, x1, y1 float64) string {
		return fmt.Sprintf("M%s %sL%s %sL%s %sL%s %sZ", n(x0), n(y0), n(x1), n(y0), n(x1), n(y1), n(x0), n(y1))
	}
	if g := el.Gap; g != nil && (el.Kind == "arrow" || el.Kind == "line") {
		const pad = 4 // as in line()
		hx0, hy0 := max(g[0]-pad, x0), max(g[1]-pad, y0)
		hx1, hy1 := min(g[0]+g[2]+pad, x1), min(g[1]+g[3]+pad, y1)
		if hx0 < hx1 && hy0 < hy1 {
			return fmt.Sprintf(`<path clip-rule="evenodd" d="%s%s"/>`, rect(x0, y0, x1, y1), rect(hx0, hy0, hx1, hy1))
		}
	}
	return fmt.Sprintf(`<rect x="%s" y="%s" width="%s" height="%s"/>`, n(slide.X), n(slide.Y), n(slide.Width), n(slide.Height))
}

// affordable bounds what a single element can turn into, before any of it is built.
func affordable(shown []Shown) error {
	points, text, lines := 0, 0, 0
	for _, el := range shown {
		if el.Path != nil {
			points += len(el.Path.Points)
		}
		if el.Text != nil {
			text += len(el.Text.Value)
			lines += 1 + strings.Count(el.Text.Value, "\n")
		}
	}
	if points > maxPublicPoints || text > maxPublicText || lines > maxPublicLines {
		return ErrTooLarge
	}
	return nil
}

// placeholder marks where an image is without carrying any of it.
func placeholder(el scene.Element) string {
	return fmt.Sprintf(`<rect x="%s" y="%s" width="%s" height="%s" fill="#f0efed" stroke="#a8a29e" stroke-dasharray="6 5"/>`,
		n(el.X), n(el.Y), n(el.Width), n(el.Height))
}
