package render

import (
	"encoding/binary"
	"math"
)

// A colour profile reduced to what is needed to show the pixels in sRGB.
type tone struct {
	gray  bool
	curve [3]func(float64) float64
	m     [9]float64 // device linear RGB to sRGB linear
}

var (
	toSRGB = [9]float64{3.1338561, -1.6168667, -0.4906146, -0.9787684, 1.9161415, 0.0334540, 0.0719453, -0.2289914, 1.4052427}
	srgb   [8192]float64
)

func init() {
	for i := range srgb {
		srgb[i] = encodeSRGB(float64(i) / float64(len(srgb)-1))
	}
}

func encodeSRGB(v float64) float64 {
	if v <= 0.0031308 {
		return 12.92 * v
	}
	return 1.055*math.Pow(v, 1/2.4) - 0.055
}

func decodeSRGB(v float64) float64 {
	if v <= 0.04045 {
		return v / 12.92
	}
	return math.Pow((v+0.055)/1.055, 2.4)
}

// readTone reads a profile; nil means the pixels are shown as they are.
func readTone(p []byte) *tone {
	if len(p) < 132 || len(p) > maxProfile {
		return nil
	}
	space, pcs := string(p[16:20]), string(p[20:24])
	if pcs != "XYZ " || space != "RGB " && space != "GRAY" {
		return nil
	}
	count := int(binary.BigEndian.Uint32(p[128:]))
	if count > 100 || 132+12*count > len(p) {
		return nil
	}
	tags := map[string][]byte{}
	for i := range count {
		e := p[132+12*i:]
		at, size := int(binary.BigEndian.Uint32(e[4:])), int(binary.BigEndian.Uint32(e[8:]))
		if at < 0 || size < 0 || at > len(p) || size > len(p)-at {
			return nil
		}
		tags[string(e[:4])] = p[at : at+size]
	}
	t := &tone{}
	if space == "GRAY" {
		f := curveOf(tags["kTRC"])
		if f == nil {
			return nil
		}
		t.gray, t.curve = true, [3]func(float64) float64{f, f, f}
		return t
	}
	var cols [3][3]float64
	for i, name := range []string{"r", "g", "b"} {
		x := xyzOf(tags[name+"XYZ"])
		f := curveOf(tags[name+"TRC"])
		if x == nil || f == nil {
			return nil
		}
		cols[i], t.curve[i] = *x, f
	}
	for r := range 3 {
		for c := range 3 {
			for k := range 3 {
				t.m[r*3+c] += toSRGB[r*3+k] * cols[c][k]
			}
		}
	}
	if t.plain() {
		return nil
	}
	return t
}

func xyzOf(b []byte) *[3]float64 {
	if len(b) < 20 || string(b[:4]) != "XYZ " {
		return nil
	}
	var v [3]float64
	for i := range v {
		v[i] = float64(int32(binary.BigEndian.Uint32(b[8+4*i:]))) / 65536
	}
	return &v
}

func fixed(b []byte, i int) float64 { return float64(int32(binary.BigEndian.Uint32(b[i:]))) / 65536 }

func curveOf(b []byte) func(float64) float64 {
	if len(b) < 12 {
		return nil
	}
	switch string(b[:4]) {
	case "curv":
		n := int(binary.BigEndian.Uint32(b[8:]))
		switch {
		case n == 0:
			return func(x float64) float64 { return x }
		case n == 1 && len(b) >= 14:
			g := float64(binary.BigEndian.Uint16(b[12:])) / 256
			return func(x float64) float64 { return math.Pow(x, g) }
		case n > 1 && n <= 1<<16 && len(b) >= 12+2*n:
			return func(x float64) float64 {
				at := min(max(x, 0), 1) * float64(n-1)
				i := min(int(at), n-2)
				a, c := float64(binary.BigEndian.Uint16(b[12+2*i:])), float64(binary.BigEndian.Uint16(b[14+2*i:]))
				return (a + (c-a)*(at-float64(i))) / 65535
			}
		}
	case "para":
		kind := int(binary.BigEndian.Uint16(b[8:]))
		need := []int{1, 3, 4, 5, 7}
		if kind >= len(need) || len(b) < 12+4*need[kind] {
			return nil
		}
		p := make([]float64, 7)
		for i := range need[kind] {
			p[i] = fixed(b, 12+4*i)
		}
		g, a, bb, c, d, e, f := p[0], p[1], p[2], p[3], p[4], p[5], p[6]
		return func(x float64) float64 {
			switch kind {
			case 0:
				return math.Pow(x, g)
			case 1:
				if a != 0 && x >= -bb/a {
					return math.Pow(a*x+bb, g)
				}
				return 0
			case 2:
				if a != 0 && x >= -bb/a {
					return math.Pow(a*x+bb, g) + c
				}
				return c
			case 3:
				if x >= d {
					return math.Pow(a*x+bb, g)
				}
				return c * x
			}
			if x >= d {
				return math.Pow(a*x+bb, g) + e
			}
			return c*x + f
		}
	}
	return nil
}

// plain reports whether the profile shows colours as sRGB would.
func (t *tone) plain() bool {
	if t.gray {
		return false
	}
	for _, in := range [][3]uint8{{0, 0, 0}, {255, 255, 255}, {255, 0, 0}, {0, 255, 0}, {0, 0, 255}, {128, 128, 128}, {64, 128, 192}, {200, 100, 50}, {20, 20, 20}} {
		r, g, b := t.apply(in[0], in[1], in[2], nil)
		if math.Abs(float64(r)-float64(in[0])) > 2 || math.Abs(float64(g)-float64(in[1])) > 2 || math.Abs(float64(b)-float64(in[2])) > 2 {
			return false
		}
	}
	return true
}

// lut is the linear value of every 8-bit level, per channel.
type lut [3][256]float64

func (t *tone) levels() *lut {
	var l lut
	for c := range 3 {
		for i := range 256 {
			l[c][i] = min(max(t.curve[c](float64(i)/255), 0), 1)
		}
	}
	return &l
}

func (t *tone) apply(r, g, b uint8, l *lut) (uint8, uint8, uint8) {
	if l == nil {
		l = t.levels()
	}
	if t.gray {
		v := toByte(l[0][r])
		return v, v, v
	}
	lr, lg, lb := l[0][r], l[1][g], l[2][b]
	return toByte(t.m[0]*lr + t.m[1]*lg + t.m[2]*lb), toByte(t.m[3]*lr + t.m[4]*lg + t.m[5]*lb), toByte(t.m[6]*lr + t.m[7]*lg + t.m[8]*lb)
}

func toByte(v float64) uint8 {
	// NaN fails every comparison, so min and max alone would pass it on and the
	// conversion to an integer would then depend on the architecture.
	if math.IsNaN(v) {
		return 0
	}
	v = min(max(v, 0), 1)
	return uint8(srgb[int(v*float64(len(srgb)-1)+0.5)]*255 + 0.5)
}
