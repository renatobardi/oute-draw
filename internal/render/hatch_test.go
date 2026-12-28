package render

import (
	"encoding/json"
	"fmt"
	"math"
	"math/rand/v2"
	"os"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/renatobardi/oute-draw/internal/scene"
)

func drawn(elements ...string) string {
	raw := make([]json.RawMessage, len(elements))
	for i, e := range elements {
		raw[i] = json.RawMessage(e)
	}
	return string(SVG(Elements(raw), nil, ""))
}

func shaped(kind, more string) string {
	return fmt.Sprintf(`{"id":"s","type":%q,"x":10,"y":20,"width":120,"height":80,"backgroundColor":"#eab3a2","strokeColor":"#7a1800","strokeWidth":2%s}`, kind, more)
}

var (
	hatchPath = regexp.MustCompile(`<path d="([^"]*)" fill="none" stroke="#eab3a2" stroke-width="([^"]*)"/>`)
	segment   = regexp.MustCompile(`M(\S+) (\S+?)L(\S+) ([^M]+)`)
)

// strokes reads the hatched fill of a picture: the ends of each line.
func strokes(t *testing.T, svg string) [][4]float64 {
	t.Helper()
	var out [][4]float64
	for _, p := range hatchPath.FindAllStringSubmatch(svg, -1) {
		for _, m := range segment.FindAllStringSubmatch(p[1], -1) {
			var s [4]float64
			for i := range s {
				v, err := strconv.ParseFloat(m[i+1], 64)
				if err != nil {
					t.Fatal(err)
				}
				s[i] = v
			}
			out = append(out, s)
		}
	}
	return out
}

func TestEveryFillStyleOnEveryShape(t *testing.T) {
	const closed = `,"points":[[0,0],[120,0],[120,80],[60,30],[0,80],[0,0]]`
	// inside says whether a point is in the shape, or on its edge (with what rounding the
	// numbers, and the polygon of a curve, move it).
	shapes := map[string]struct {
		kind, more string
		inside     func(x, y float64) bool
	}{
		"rectangle": {"rectangle", "", func(x, y float64) bool { return x > 9.9 && x < 130.1 && y > 19.9 && y < 100.1 }},
		"rounded": {"rectangle", `,"roundness":{"type":3,"value":20}`, func(x, y float64) bool {
			return math.Hypot(x-min(max(x, 30), 110), y-min(max(y, 40), 80)) < 20.1
		}},
		"diamond": {"diamond", "", func(x, y float64) bool { return math.Abs(x-70)/60+math.Abs(y-60)/40 < 1.01 }},
		"ellipse": {"ellipse", "", func(x, y float64) bool { return math.Hypot((x-70)/60, (y-60)/40) < 1.01 }},
		// Concave: the notch at the bottom is outside.
		"closed line": {"line", closed, func(x, y float64) bool {
			return x > 9.9 && x < 130.1 && y > 19.9 && y < 100.1 && y < 50.1+math.Abs(x-70)*50/60
		}},
		"curved closed line": {"line", closed + `,"roundness":{"type":2}`, func(x, y float64) bool { return x > -10 && x < 150 && y > 0 && y < 120 }},
	}
	for name, shape := range shapes {
		solid := drawn(shaped(shape.kind, shape.more))
		if !strings.Contains(solid, `fill="#eab3a2"`) || hatchPath.MatchString(solid) {
			t.Fatalf("%s without fillStyle: %s", name, solid)
		}
		for style, ways := range map[string]int{"solid": 0, "": 0, "dots": 0, "Hachure": 0, `"><script>`: 0, "hachure": 1, "zigzag": 1, "cross-hatch": 2} {
			value, _ := json.Marshal(style)
			got := drawn(shaped(shape.kind, shape.more+`,"fillStyle":`+string(value)))
			if strings.Contains(got, "<pattern") || strings.Contains(got, "clipPath") || strings.Contains(got, "script") {
				t.Errorf("%s %q: %s", name, style, got)
			}
			if ways == 0 {
				if got != solid {
					t.Errorf("%s %q is not solid: %s", name, style, got)
				}
				continue
			}
			lines := strokes(t, got)
			if len(lines) < 4 || strings.Contains(got, `fill="#eab3a2"`) || !strings.Contains(got, `stroke="#7a1800"`) {
				t.Fatalf("%s %q: %d lines in %s", name, style, len(lines), got)
			}
			slopes := map[bool]bool{}
			for _, l := range lines {
				slopes[(l[2]-l[0])*(l[3]-l[1]) < 0] = true
				for _, f := range []float64{0, 0.5, 1} {
					if x, y := l[0]+f*(l[2]-l[0]), l[1]+f*(l[3]-l[1]); !shape.inside(x, y) {
						t.Fatalf("%s %q: %v leaves the shape at %v,%v", name, style, l, x, y)
					}
				}
			}
			if len(slopes) != ways {
				t.Errorf("%s %q: %d directions, want %d", name, style, len(slopes), ways)
			}
		}
	}
}

func TestNothingIsHatchedWithoutAFill(t *testing.T) {
	for _, more := range []string{`"backgroundColor":"transparent"`, `"backgroundColor":"url(#x)"`, `"backgroundColor":""`} {
		got := drawn(`{"id":"r","type":"rectangle","x":0,"y":0,"width":90,"height":90,"fillStyle":"cross-hatch",` + more + `}`)
		if strings.Contains(got, "<path") || !strings.Contains(got, `fill="none"`) {
			t.Errorf("%s: %s", more, got)
		}
	}
	// No outline to see: the lines are still there.
	got := drawn(shaped("rectangle", `,"fillStyle":"hachure","strokeColor":"transparent"`))
	if len(strokes(t, got)) == 0 || !strings.Contains(got, `fill="none" stroke="none"`) {
		t.Errorf("hatched with no outline: %s", got)
	}
}

// The pairs of stroke and weave of the high contrast style (web/src/dsl/colors.ts) stay
// apart in the picture, as they do in the editor.
func TestTheHighContrastRolesStayApart(t *testing.T) {
	src, err := os.ReadFile("../../web/src/dsl/colors.ts")
	if err != nil {
		t.Fatal(err)
	}
	roles := regexp.MustCompile(`(\w+): \{ strokeStyle: "([\w-]+)", fillStyle: "([\w-]+)" \}`).FindAllStringSubmatch(string(src), -1)
	if len(roles) != 8 {
		t.Fatalf("%d roles read, want 8", len(roles))
	}
	seen := map[string]string{}
	for _, r := range roles {
		got := drawn(shaped("rectangle", fmt.Sprintf(`,"strokeStyle":%q,"fillStyle":%q`, r[2], r[3])))
		stroke := "solid"
		switch {
		case strings.Contains(got, `stroke-dasharray="0.1 `):
			stroke = "dotted"
		case strings.Contains(got, "stroke-dasharray"):
			stroke = "dashed"
		}
		slopes := map[bool]bool{}
		for _, l := range strokes(t, got) {
			slopes[(l[2]-l[0])*(l[3]-l[1]) < 0] = true
		}
		look := fmt.Sprintf("%s stroke, %d directions", stroke, len(slopes))
		if other, taken := seen[look]; taken {
			t.Errorf("%s and %s look the same: %s", r[1], other, look)
		}
		seen[look] = r[1]
	}
}

func TestHatchCeilings(t *testing.T) {
	big := `{"id":"r","type":"rectangle","x":0,"y":0,"width":1e8,"height":1e8,"backgroundColor":"#eab3a2","fillStyle":"cross-hatch"}`
	// Too large for lines four widths apart: further apart, not more of them.
	if got := len(strokes(t, drawn(big))); got < maxHatchLines || got > 2*maxHatchLines+2 {
		t.Errorf("a huge shape took %d lines", got)
	}
	// The drawing has a ceiling: what comes after it is filled solid.
	many := make([]string, 1000)
	for i := range many {
		many[i] = big
	}
	got := drawn(many...)
	if lines := len(strokes(t, got)); lines > maxHatchDrawing || lines < maxHatchDrawing/2 || strings.Count(got, `fill="#eab3a2"`) == 0 {
		t.Errorf("%d lines, %d solid", lines, strings.Count(got, `fill="#eab3a2"`))
	}
	// Numbers no drawing has: solid, or nothing, never a runaway.
	for _, more := range []string{`"x":1e308,"width":1e308,"height":10`, `"x":0,"width":1e308,"height":1e308`, `"x":0,"width":-50,"height":50`, `"x":0,"width":0,"height":0`, `"x":0,"width":50,"height":50,"strokeWidth":1e308`} {
		got := drawn(`{"id":"r","type":"ellipse","y":0,"backgroundColor":"#eab3a2","fillStyle":"cross-hatch",` + more + `}`)
		if len(got) > 1<<20 || strings.Contains(got, "NaN") || strings.Contains(got, "Inf") {
			t.Errorf("%s: %d bytes", more, len(got))
		}
	}
	// A shape almost of no size: the distance between its lines rounds to zero (found in the
	// audit of #539, where it took the whole picture down).
	for _, kind := range []string{"diamond", "rectangle", "ellipse"} {
		got := drawn(`{"id":"r","type":"` + kind + `","x":0,"y":0,"width":1e-323,"height":0,"backgroundColor":"#eab3a2","fillStyle":"cross-hatch"}`)
		if hatchPath.MatchString(got) || !strings.HasSuffix(got, "</svg>") {
			t.Errorf("%s of almost no size: %s", kind, got)
		}
	}
	// A closed line that crosses itself thousands of times is filled solid.
	var zigzag strings.Builder
	for i := range 1500 {
		fmt.Fprintf(&zigzag, "[%d,%d],", i%500, (i%2)*500)
	}
	comb := `{"id":"l","type":"line","x":0,"y":0,"width":500,"height":500,"backgroundColor":"#eab3a2","fillStyle":"hachure","points":[` + zigzag.String() + `[0,0]]}`
	if got := drawn(comb); hatchPath.MatchString(got) || !strings.Contains(got, `fill="#eab3a2"`) {
		t.Errorf("the comb was hatched: %d bytes", len(got))
	}
}

// No size, place, angle or width makes the fill panic or write what is not a number.
func TestHatchingAnyShape(t *testing.T) {
	special := []float64{0, math.Copysign(0, -1), 5e-324, 1e-323, 4e-323, 1e-320, 2.3e-308, 1e-300, 1e-12, 0.001, 0.01, 0.011, 1, -1, -80,
		1e9, -1e9, 1e9 + 1, 1e16, 1e300, math.MaxFloat64, -math.MaxFloat64, math.NaN(), math.Inf(1), math.Inf(-1)}
	random := rand.New(rand.NewPCG(509, 539))
	number := func() float64 {
		switch random.IntN(3) {
		case 0:
			return special[random.IntN(len(special))]
		case 1:
			return float64(random.IntN(2000)-500) * math.Pow(10, float64(random.IntN(5)-2))
		}
		return math.Float64frombits(random.Uint64())
	}
	kinds := []string{"rectangle", "ellipse", "diamond", "line"}
	for i := range 100_000 {
		el := scene.Element{
			ID: "s", Kind: kinds[random.IntN(len(kinds))], X: number(), Y: number(), Width: number(), Height: number(),
			Style: &scene.Style{Fill: "#eab3a2", FillStyle: []string{"hachure", "cross-hatch"}[random.IntN(2)], StrokeWidth: number(), Opacity: 100},
		}
		// The ordinary sizes matter too: half the shapes sit at the origin.
		if random.IntN(2) == 0 {
			el.X, el.Y = 0, 0
		}
		if el.Kind == "line" {
			a, b := [2]float64{number(), number()}, [2]float64{number(), number()}
			el.Path = &scene.Path{Points: [][]float64{{0, 0}, a[:], b[:], {0, 0}}}
		}
		turn := 0.0
		if random.IntN(4) == 0 {
			turn = number()
		}
		var out string
		func() {
			defer func() {
				if r := recover(); r != nil {
					t.Fatalf("shape %d, %s %v,%v %vx%v, width %v: %v", i, el.Kind, el.X, el.Y, el.Width, el.Height, el.Style.StrokeWidth, r)
				}
			}()
			out = string(SVG([]scene.Element{el}, nil, ""))
			// As a line cut by its slide asks for it, turned with the shape.
			out += (&Hatching{}).lines(el, [][2]float64{{el.X, el.Y}, {el.X + el.Width, el.Y}, {el.X, el.Y + el.Height}}, turn)
		}()
		if strings.Contains(out, "NaN") || strings.Contains(out, "Inf") || len(out) > 1<<17 {
			t.Fatalf("shape %d, %+v %+v: %d bytes: %.300s", i, el, *el.Style, len(out), out)
		}
	}
}

// hatchCeiling is far above what these take, and below what a run without the limits of
// hatch.go would: it trips on a cost that grows with the drawing, not on a slow machine.
const hatchCeiling = 30 * time.Second

func TestHatchedDrawingStaysUnderTheCeiling(t *testing.T) {
	// As many hatched shapes as a drawing may have (scene.MaxElements), and closed lines of
	// the most points that are hatched.
	many := make([]json.RawMessage, 50_000)
	for i := range many {
		many[i] = json.RawMessage(fmt.Sprintf(`{"id":"e%d","type":"ellipse","x":%d,"y":%d,"width":900,"height":900,"backgroundColor":"#eab3a2","fillStyle":"cross-hatch"}`, i, i%250, i/250))
	}
	var points strings.Builder
	for i := range maxHatchPoints - 1 {
		fmt.Fprintf(&points, "[%d,%d],", i%500, (i%2)*500)
	}
	combs := make([]json.RawMessage, 500)
	for i := range combs {
		combs[i] = json.RawMessage(`{"id":"l","type":"line","x":0,"y":0,"width":500,"height":500,"roundness":{"type":2},"backgroundColor":"#eab3a2","fillStyle":"cross-hatch","points":[` + points.String() + `[0,0]]}`)
	}
	for name, raw := range map[string][]json.RawMessage{"shapes": many, "lines": combs} {
		elements := Elements(raw)
		start := time.Now()
		out := SVG(elements, nil, "")
		took := time.Since(start)
		t.Logf("%s: %v, %d bytes", name, took, len(out))
		if took > hatchCeiling {
			t.Errorf("%s took %v, over %v", name, took, hatchCeiling)
		}
	}
}
