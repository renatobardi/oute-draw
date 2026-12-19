package render

import (
	"encoding/json"
	"fmt"
	"runtime"
	"strconv"
	"strings"
	"testing"
)

// Widths measured in Firefox 140 (getComputedTextLength of an SVG text with
// font-kerning and font-variant-ligatures off, as the picture draws it), in ems, with the
// font files the app serves.
const (
	lineText = "Fluxo de caixa: R$ 1.250,00"
	lineCut  = "Fluxo de caixa: R$ 1.250,0"
)

var browserEm = map[string]float64{"inter": 13.0237, "hand": 9.651, "mono": 15.8198}

func slideAt(width float64) string {
	return `{"id":"s","type":"frame","x":0,"y":0,"width":` + strconv.FormatFloat(width, 'f', -1, 64) + `,"height":100}`
}

func textIn(font, extra, value string) string {
	return `{"id":"t","type":"text","x":10,"y":10,"width":200,"height":20,"fontSize":16,"fontFamily":` + font +
		`,"frameId":"s","strokeColor":"#000000","text":"` + value + `"` + extra + `}`
}

func TestTextAtTheEdgeOfASlide(t *testing.T) {
	// Every font id the editor can write, with the app font the picture measures it by.
	for _, tc := range []struct{ font, face string }{
		{"6", "inter"}, {"2", "inter"}, {"5", "hand"}, {"1", "hand"}, {"3", "mono"}, {"8", "mono"},
	} {
		end := 10 + browserEm[tc.face]*16 // where the line ends, measured by the browser
		for name, c := range map[string]struct {
			edge float64
			want string
		}{
			"1 px inside":  {end + 1, ">" + lineText + "</tspan>"},
			"1 px outside": {end - 1, ">" + lineCut + "</tspan>"},
		} {
			out, err := public(t, nil, slideAt(c.edge), textIn(tc.font, "", lineText))
			if err != nil {
				t.Fatal(err)
			}
			label := fmt.Sprintf("font %s (%s), %s", tc.font, tc.face, name)
			if !strings.Contains(out, c.want) {
				t.Errorf("%s: want %s in %s", label, c.want, out)
			}
			if name == "1 px outside" && strings.Contains(out, lineText) {
				t.Errorf("%s: the character past the edge is still in the file: %s", label, out)
			}
			if name == "1 px outside" && !strings.Contains(out, `x="10"`) {
				t.Errorf("%s: what is left must start where the line did: %s", label, out)
			}
		}
	}
}

func TestCutTextByAlignment(t *testing.T) {
	// Right: the end stays at the edge and the start goes. Centre: both ends go.
	slide := `{"id":"s","type":"frame","x":20,"y":0,"width":190,"height":100}`
	right, err := public(t, nil, slide, `{"id":"t","type":"text","x":-12,"y":10,"width":222,"height":20,"fontSize":16,"fontFamily":6,"frameId":"s","strokeColor":"#000000","textAlign":"right","text":"`+lineText+`"}`)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(right, "1.250,00</tspan>") || strings.Contains(right, ">"+lineText) || strings.Contains(right, ">Fl") {
		t.Errorf("right: %s", right)
	}
	w := browserEm["inter"] * 16
	// The line is centred on 100 and as wide as w: it starts at 100 - w/2 (about -4) and ends at about 204.
	centre, err := public(t, nil, slideAt(200), `{"id":"t","type":"text","x":0,"y":10,"width":200,"height":20,"fontSize":16,"fontFamily":6,"frameId":"s","strokeColor":"#000000","textAlign":"center","text":"`+lineText+`"}`)
	if err != nil {
		t.Fatal(err)
	}
	if w <= 200 {
		t.Fatalf("the lineText is only %v wide", w)
	}
	if strings.Contains(centre, lineText) || strings.Contains(centre, ">F") || strings.Contains(centre, "00</tspan>") {
		t.Errorf("centre: %s", centre)
	}
	if !strings.Contains(centre, "luxo de caixa") {
		t.Errorf("centre lost the middle: %s", centre)
	}
}

func TestCutTextLines(t *testing.T) {
	// A line below the slide goes; the one above it stays whole.
	short := `{"id":"s","type":"frame","x":0,"y":0,"width":300,"height":30}`
	out, err := public(t, nil, short, textIn("6", "", `de cima\nde baixo`))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out, ">de cima</tspan>") || strings.Contains(out, "baixo") {
		t.Errorf("lines: %s", out)
	}
	// A line with a character no app font has is not cut by character: whole or gone.
	for edge, want := range map[float64]bool{300: true, 40: false} {
		out, err := public(t, nil, slideAt(edge), textIn("6", "", "ab 日本語"))
		if err != nil {
			t.Fatal(err)
		}
		if got := strings.Contains(out, ">ab 日本語</tspan>"); got != want {
			t.Errorf("edge %v: shown = %v, want %v: %s", edge, got, want, out)
		}
		if !want && (strings.Contains(out, "ab") || strings.Contains(out, "<text")) {
			t.Errorf("edge %v: part of an unmeasured line stayed: %s", edge, out)
		}
	}
	// Hostile sizes do not make a line fit, and nothing past the edge is written.
	for _, size := range []string{"1e300", "-5", "0"} {
		out, err := public(t, nil, slideAt(100), textIn("6", `,"fontSize":`+size, "visivel e SEGREDO que passa da borda do slide"))
		if err != nil {
			t.Fatalf("size %s: %v", size, err)
		}
		if strings.Contains(out, "SEGREDO") {
			t.Errorf("size %s: what the slide cuts is in the file: %s", size, out)
		}
	}
}

func TestCutTextKeepsNoLooseMark(t *testing.T) {
	// The base character of the first mark is cut at the left edge; the mark, which has no
	// width of its own, would be inside, and goes with its base.
	slide := `{"id":"s","type":"frame","x":50,"y":0,"width":50,"height":100}`
	out, err := public(t, nil, slide, `{"id":"t","type":"text","x":0,"y":10,"width":100,"height":20,"fontSize":16,"fontFamily":3,"frameId":"s","strokeColor":"#000000","textAlign":"right","text":"e\u0301bcdef"}`)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out, ">bcdef</tspan>") || strings.Contains(out, "\u0301") {
		t.Errorf("mark: %s", out)
	}
}

func TestTurnedTextIsWholeOrGone(t *testing.T) {
	for angle, want := range map[string]bool{"0.3": true, "1.2": false} {
		// A text well inside the slide; the angle that swings its end past the bottom edge puts it out.
		out, err := public(t, nil, `{"id":"s","type":"frame","x":0,"y":0,"width":200,"height":100}`,
			`{"id":"t","type":"text","x":20,"y":40,"width":40,"height":20,"fontSize":16,"fontFamily":6,"frameId":"s","strokeColor":"#000000","angle":`+angle+`,"text":"Hello Hello Hello"}`)
		if err != nil {
			t.Fatal(err)
		}
		if got := strings.Contains(out, ">Hello Hello Hello</tspan>"); got != want {
			t.Errorf("angle %s: shown = %v, want %v: %s", angle, got, want, out)
		}
	}
}

func TestTextInASlideIsMeasuredWithinTheCap(t *testing.T) {
	// A line as long as the scene allows is not laid out: it is left out. The proof is what
	// Shows allocates, not how long it takes, so a slow or instrumented run (-race) does not
	// change the result: laying the line out would allocate hundreds of MB.
	huge := strings.Repeat("a", 8<<20)
	raw := []json.RawMessage{json.RawMessage(slideAt(200)), json.RawMessage(textIn("6", "", huge))}
	els := Elements(raw)
	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)
	shown := Shows(els, nil)
	runtime.ReadMemStats(&after)
	if got := after.TotalAlloc - before.TotalAlloc; got > 64<<20 {
		t.Errorf("Shows allocated %d MiB for a line past the cap, want it left unmeasured", got>>20)
	}
	for _, el := range shown {
		if el.cut != nil {
			t.Errorf("a line past the cap was measured: %d rows", len(el.cut))
		}
	}
	out, err := public(t, nil, slideAt(200), textIn("6", "", huge))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(out, "<text") {
		t.Error("text past the cap is in the picture")
	}
}

// BenchmarkLongLineInASlide is the most a picture lets through: a line of the whole text cap.
func BenchmarkLongLineInASlide(b *testing.B) {
	line := strings.Repeat("a", maxPublicText-1)
	raw := []json.RawMessage{json.RawMessage(slideAt(200)), json.RawMessage(textIn("6", "", line))}
	b.ReportAllocs()
	for range b.N {
		Shows(Elements(raw), nil)
	}
}

func TestTextAtEveryEditorSize(t *testing.T) {
	for _, size := range []float64{16, 20, 28, 36} {
		for _, tc := range []struct{ font, face string }{{"6", "inter"}, {"5", "hand"}, {"3", "mono"}} {
			end := 10 + browserEm[tc.face]*size
			for name, c := range map[string]struct {
				edge float64
				want string
			}{"inside": {end + 1, ">" + lineText + "</tspan>"}, "outside": {end - 1, ">" + lineCut + "</tspan>"}} {
				extra := `,"fontSize":` + strconv.FormatFloat(size, 'f', -1, 64)
				out, err := public(t, nil, slideAt(c.edge), textIn(tc.font, extra, lineText))
				if err != nil {
					t.Fatal(err)
				}
				if !strings.Contains(out, c.want) {
					t.Errorf("size %v, %s, 1 px %s: want %s in %s", size, tc.face, name, c.want, out)
				}
			}
		}
	}
}
