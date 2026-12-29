package server

import (
	"os"
	"slices"
	"strconv"
	"testing"
	"time"

	"github.com/renatobardi/oute-draw/internal/store"
)

var sceneListOrders = []string{"updated", "name", "name-desc", "created", "created-asc"}

// seedDrawings writes n drawings with titles of titleRunes characters, all accented (the
// longest the server takes is 200): the name order normalizes each one before comparing.
func (e *env) seedDrawings(n, titleRunes int) {
	e.newScene("primeiro")
	e.sql(`INSERT INTO scenes (id, title, owner_id, workspace_id, text_content, created_at, updated_at)
		SELECT gen_random_uuid(), left(repeat(translate(md5(g::text), '0123456789abcdef', 'áàâãéêíóôõúüçABC'), 8), $2),
			owner_id, workspace_id, repeat('texto do desenho ', 100), now() - g * interval '1 second', now() - g * interval '1 minute'
		FROM scenes, generate_series(1, $1::int - 1) g`, n, titleRunes)
	e.sql(`ANALYZE scenes`)
}

// listTime is the middle of `runs` requests for the list in one order.
func (e *env) listTime(order string, runs int) (time.Duration, int) {
	e.t.Helper()
	var took []time.Duration
	var list []store.SceneMeta
	for range runs {
		start := time.Now()
		r := e.do("GET", "/api/scenes?sort="+order, admin, nil)
		took = append(took, time.Since(start))
		e.want(r, 200).json(e.t, &list)
	}
	slices.Sort(took)
	return took[len(took)/2], len(list)
}

// The ceiling: 2000 drawings, four times what a list answers, with the longest titles. The
// limit is far above what it takes (tens of milliseconds) and far below what a person waits.
func TestSceneListStaysUnderItsCeiling(t *testing.T) {
	e := setup(t)
	e.seedDrawings(2000, 200)
	for _, order := range sceneListOrders {
		took, n := e.listTime(order, 5)
		if n != 500 || took > 2*time.Second {
			t.Errorf("sort=%s: %d drawings in %v", order, n, took)
		}
	}
}

// DRAW_MEASURE=1 go test -count=1 -run MeasureTheSceneList -v ./internal/server
// It asks only the address, so it runs on the version before the orders too (which ignores them).
func TestMeasureTheSceneList(t *testing.T) {
	if os.Getenv("DRAW_MEASURE") == "" {
		t.Skip("DRAW_MEASURE not set")
	}
	for _, c := range []struct{ drawings, title int }{{500, 30}, {500, 200}, {5000, 200}} {
		t.Run(strconv.Itoa(c.drawings)+"x"+strconv.Itoa(c.title), func(t *testing.T) {
			e := setup(t)
			e.seedDrawings(c.drawings, c.title)
			e.listTime("updated", 3) // the first requests of a process are slower
			for _, order := range sceneListOrders {
				took, n := e.listTime(order, 31)
				t.Logf("%d drawings, titles of %d: sort=%-11s median of 31 = %v (%d answered)", c.drawings, c.title, order, took.Round(100*time.Microsecond), n)
			}
		})
	}
}
