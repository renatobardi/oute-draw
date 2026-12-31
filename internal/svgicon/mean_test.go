package svgicon

import (
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"
	"testing"
)

// R4: the one colour a gradient becomes is the mean of what SVG paints along it, for any two
// colours and any two opacities. SVG takes the colour and the opacity from one stop to the
// next each on its own, so a stop that lets everything through still tints the way to it:
// opaque red fading into invisible blue is purple in the middle, over whatever is under (#398).
//
// What is expected is added up point by point along the gradient, and never asked of the code.
func TestGradientMeanOfAnyTwoStops(t *testing.T) {
	type stop struct {
		at     float64
		colour string
		alpha  float64
	}
	rgb := func(c string) (v [3]float64) {
		for i := range v {
			n, err := strconv.ParseUint(c[1+2*i:3+2*i], 16, 8)
			if err != nil {
				t.Fatal(err)
			}
			v[i] = float64(n)
		}
		return v
	}
	// mean reads the gradient at many points: before the first stop and after the last their
	// colour, and between two the colour and the opacity each in a straight line.
	mean := func(stops []stop) (colour [3]float64, alpha float64) {
		const points = 4000
		for k := range points {
			x := (float64(k) + .5) / points
			from, to := stops[0], stops[0]
			for _, s := range stops {
				if s.at <= x {
					from, to = s, s
				} else {
					to = s
					break
				}
			}
			way := 0.0
			if to.at > from.at {
				way = math.Max(0, (x-from.at)/(to.at-from.at))
			}
			a := from.alpha + (to.alpha-from.alpha)*way
			one, other := rgb(from.colour), rgb(to.colour)
			for i := range colour {
				colour[i] += (one[i] + (other[i]-one[i])*way) * a
			}
			alpha += a
		}
		for i := range colour {
			if alpha > 0 {
				colour[i] /= alpha
			}
		}
		return colour, alpha / points
	}

	fill := regexp.MustCompile(`fill="(?:#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})|rgba\((\d+),(\d+),(\d+),([0-9.]+)\))"`)
	cases, broken := 0, 0
	var first []string
	check := func(stops []stop) {
		var written strings.Builder
		for _, s := range stops {
			fmt.Fprintf(&written, `<stop offset="%g" stop-color="%s" stop-opacity="%g"/>`, s.at, s.colour, s.alpha)
		}
		// The solid rect keeps an icon to see when the gradient lets everything through.
		svg := icon(`<rect width="24" height="24" fill="url(#g)"/><rect width="1" height="1" fill="#00f"/><linearGradient id="g">` + written.String() + `</linearGradient>`)
		out, err := Clean([]byte(svg))
		if err != nil {
			t.Fatalf("%v\n\t%s", err, svg)
		}
		m := fill.FindSubmatch(out)
		if m == nil {
			t.Fatalf("no fill in %s\n\t%s", out, svg)
		}
		var got [3]float64
		gotAlpha := 1.0
		for i := range got {
			if len(m[1]) > 0 {
				n, _ := strconv.ParseUint(string(m[1+i]), 16, 8)
				got[i] = float64(n)
			} else {
				got[i], _ = strconv.ParseFloat(string(m[4+i]), 64)
			}
		}
		if len(m[1]) == 0 {
			gotAlpha, _ = strconv.ParseFloat(string(m[7]), 64)
		}
		want, wantAlpha := mean(stops)
		cases++
		off := math.Abs(gotAlpha-wantAlpha) > .002
		for i := range got {
			// What is all but invisible has no colour left to compare.
			off = off || wantAlpha > .01 && math.Abs(got[i]-want[i]) > 1
		}
		if off {
			broken++
			if len(first) < 8 {
				first = append(first, fmt.Sprintf("%v: painted %v at %.3f, want %.0f at %.3f", stops, got, gotAlpha, want, wantAlpha))
			}
		}
	}

	colours := []string{"#ff0000", "#0000ff", "#00ff00", "#000000", "#ffffff", "#c08040"}
	alphas := []float64{0, .25, .5, .8, 1}
	// Where the two stops are: end to end, inside, at one end, at the same place.
	places := [][2]float64{{0, 1}, {.25, .75}, {0, .4}, {.7, 1}, {.6, .6}}
	for _, c1 := range colours {
		for _, a1 := range alphas {
			for _, c2 := range colours {
				for _, a2 := range alphas {
					for _, at := range places {
						check([]stop{{at[0], c1, a1}, {at[1], c2, a2}})
					}
				}
			}
		}
	}
	// Three stops: the stretches add up.
	few := []string{"#ff0000", "#0000ff", "#ffffff"}
	half := []float64{0, .5, 1}
	for _, c1 := range few {
		for _, a1 := range half {
			for _, c2 := range few {
				for _, a2 := range half {
					for _, c3 := range few {
						for _, a3 := range half {
							check([]stop{{0, c1, a1}, {.3, c2, a2}, {1, c3, a3}})
						}
					}
				}
			}
		}
	}

	t.Logf("%d gradientes: %d com a cor média errada (R4)", cases, broken)
	if broken > 0 {
		t.Errorf("R4: %d de %d gradientes com a cor média errada. Os primeiros:\n%s", broken, cases, strings.Join(first, "\n"))
	}
}
