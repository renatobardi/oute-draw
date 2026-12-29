//go:build !race

package dsl

import (
	"fmt"
	"strings"
	"testing"
)

// The grid has its own layout, with no layout engine behind it (#441). The biggest ones the server takes: 300 cards
// that take all of the 60 columns, with an icon and a caption; 300 anywhere; 300 diamonds under 120 names; and names
// that fill the code. They fit in DefaultTimeout with a wide margin.
func TestGridWithinTheTimeLimit(t *testing.T) {
	state := 5
	next := func(n int) int {
		state = state * 48271 % 2147483647
		return 1 + state%n
	}
	cards := func(head string, card func(i int) string) string {
		var b strings.Builder
		b.WriteString("grade\n" + head)
		for i := range 300 {
			fmt.Fprintf(&b, "c%d[%s]\n", i, card(i))
		}
		return b.String()
	}
	names := func(prefix string) string {
		out := make([]string, 60)
		for i := range out {
			out[i] = fmt.Sprintf("%s%d", prefix, i)
		}
		return strings.Join(out, ",")
	}
	huge := `"` + strings.Repeat("W", 4000) + `"`
	const tracks = "colunas: 60\nlinhas: 60\n"
	for _, c := range []struct {
		name, source string
		elements     int
	}{
		{"300 cards of the whole width", cards(tracks, func(i int) string { return fmt.Sprintf("coluna:1,linha:%d,largura:60,icone:ia,legenda:a", 1+i%60) }), 1319},
		{"300 cards scattered", cards(tracks, func(int) string {
			c := next(60)
			return fmt.Sprintf("coluna:%d,linha:%d,largura:%d", c, next(60), next(61-c))
		}), 719},
		{"300 diamonds with every name", cards("colunas: "+names("c")+"\nlinhas: "+names("l")+"\n", func(i int) string { return fmt.Sprintf("coluna:c%d,linha:l%d,forma:decisao,legenda:a", i%60, i%60) }), 1141},
		{"names of 4000 letters", "grade\ncolunas: " + huge + "\nlinhas: " + huge + "\neixos: " + huge + "," + huge + "\n", 7},
	} {
		if len(c.source) > MaxSource-40 {
			t.Fatalf("%s has %d bytes", c.name, len(c.source))
		}
		layOut(t, c.name, c.source, ceiling{1, 1}, []string{"direita"}, c.elements)
	}
}
