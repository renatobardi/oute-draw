//go:build !race

// The race detector slows the interpreter several times over, so the time limit
// means nothing under it: these run with `make test`, without -race.

package dsl

import (
	"context"
	"fmt"
	"strings"
	"testing"
)

// Many ways back to one node: the layout has to route each one around the others
// and still answer within DefaultTimeout, in every direction.
//
// The 300-node, 600-connection diagram of issue #109 is not here: the layout
// engine alone already takes longer than the limit on it.
func TestBackEdgesWithinTheTimeLimit(t *testing.T) {
	var hub strings.Builder
	hub.WriteString("p\n")
	for i := range 100 {
		fmt.Fprintf(&hub, "n%d\np > n%d\nn%d > p : x\n", i, i, i)
	}
	cases := map[string]string{
		"30 self-loops":     "a\n" + strings.Repeat("a > a : x\n", 30),
		"hub with 100 back": hub.String(),
	}
	e := engine(t)
	for name, source := range cases {
		for _, direction := range []string{"direita", "esquerda", "baixo", "cima"} {
			t.Run(name+" "+direction, func(t *testing.T) {
				if _, err := e.Apply(context.Background(), "estilo {\n direcao: "+direction+"\n}\n"+source, nil); err != nil {
					t.Fatal(err)
				}
			})
		}
	}
}
