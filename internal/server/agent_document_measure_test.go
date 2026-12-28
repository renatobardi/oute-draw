package server

import (
	"bytes"
	"context"
	"fmt"
	"os"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/renatobardi/oute-draw/internal/dsl"
	"github.com/renatobardi/oute-draw/web"
)

// TestMeasureAgentDocument prints how long the conversion of each hostile document takes
// (#516). With DRAW_MEASURE_BASE, a document.js built from another commit, it is timed too. It checks nothing and runs only when asked:
//
//	DRAW_MEASURE=1 go test -count=1 -run 'MeasureAgentDocument$' -v ./internal/server
func TestMeasureAgentDocument(t *testing.T) {
	if os.Getenv("DRAW_MEASURE") == "" {
		t.Skip("DRAW_MEASURE not set")
	}
	type run struct {
		what string
		f    func([][]byte) (int, error)
	}
	ctx := context.Background()
	head := dsl.New(web.DocumentScript(), 1, documentTimeout)
	runs := []run{
		{"head, export", func(in [][]byte) (int, error) { s, err := head.Markdown(ctx, in); return len(s), err }},
		{"head, agent", func(in [][]byte) (int, error) { d, err := head.AgentDocument(ctx, in); return len(d.Markdown), err }},
	}
	if path := os.Getenv("DRAW_MEASURE_BASE"); path != "" {
		script, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		base := dsl.New(script, 1, documentTimeout)
		runs = append([]run{
			{"base, export", func(in [][]byte) (int, error) { s, err := base.Markdown(ctx, in); return len(s), err }},
			{"base, agent", func(in [][]byte) (int, error) { d, err := base.AgentDocument(ctx, in); return len(d.Markdown), err }},
		}, runs...)
	}
	// What the bundle itself costs shows in the smallest call, the median of 100, one of each in
	// turn. The first loads the script and is not counted.
	small := [][]byte{richDocument(t)}
	took := make([][]time.Duration, len(runs))
	for i := range 101 {
		for j, r := range runs {
			start := time.Now()
			if _, err := r.f(small); err != nil {
				t.Fatal(err)
			}
			if i > 0 {
				took[j] = append(took[j], time.Since(start))
			}
		}
	}
	for j, r := range runs {
		slices.Sort(took[j])
		t.Logf("| small document | %d | %s | %.1f ms |", len(small[0]), r.what, float64(took[j][50].Microseconds())/1000)
	}
	for name, build := range hostileDocuments() {
		in := [][]byte{build()}
		for _, r := range runs {
			start := time.Now()
			n, err := r.f(in)
			said := "ok"
			if err != nil {
				said, _, _ = strings.Cut(err.Error(), "\n")
				said = said[:min(len(said), 80)]
			}
			t.Logf("| %s | %d | %s | %.2fs | %d | %s |", name, len(in[0]), r.what, time.Since(start).Seconds(), n, said)
		}
	}
}

// TestMeasureExportWithAgentsReading prints how long two exports at once take, alone and with
// 8 agent readers asking without pause for a heavy document of a third workspace (#516):
//
//	DRAW_MEASURE=1 go test -count=1 -run 'MeasureExportWithAgentsReading' -v ./internal/server
func TestMeasureExportWithAgentsReading(t *testing.T) {
	if os.Getenv("DRAW_MEASURE") == "" {
		t.Skip("DRAW_MEASURE not set")
	}
	e, a, b := twoTenants(t)
	freeExports(e)
	e.srv.agentLimit = newLimiter(1e6, 1e6)
	e.srv.agentSpaceLimit = newLimiter(1e6, 1e6)
	const carol = "carol@oute.pro"
	// A third workspace, for the readers: what they read is in neither export.
	e.srv.cfg.Signup, e.srv.cfg.MaxWorkspaces = "open", 10
	e.srv.spaceLimit, e.srv.spaceIPLimit = newLimiter(6000, 1000), newLimiter(6000, 1000)
	e.want(e.createSpace(carol, "Hostil", "hostil"), 201)
	var tok tokenResp
	e.want(e.do("POST", "/api/w/hostil/tokens", carol, map[string]any{"name": "agente", "scopes": []string{"read", "write"}}), 201).json(t, &tok)
	small := richDocument(t)
	for _, space := range []string{a, b} {
		e.sql(`INSERT INTO scenes (id, title, workspace_id) SELECT gen_random_uuid(), 'Desenho', $1 FROM generate_series(1, 25)`, space)
		e.sql(`INSERT INTO scene_doc_updates (scene_id, workspace_id, data) SELECT id, workspace_id, $2 FROM scenes WHERE workspace_id = $1 AND title = 'Desenho'`, space, small)
	}
	for _, name := range []string{"wide table", "many figures", "many paragraphs"} {
		made := e.create(tok, "")
		e.storeUpdates(made.ID, hostileDocuments()[name]())
		exports := func(what string) {
			start := time.Now()
			var wg sync.WaitGroup
			var asStored atomic.Int32
			for slug, who := range map[string]string{"oute": alice, "vizinho": bob} {
				wg.Go(func() {
					r := e.do("GET", "/api/w/"+slug+"/workspace/export", who, nil)
					if r.status != 200 {
						t.Errorf("export of %s = %d %.200s", slug, r.status, r.body)
					}
					asStored.Add(int32(bytes.Count(r.body, []byte(".yjs.json"))))
				})
			}
			wg.Wait()
			t.Logf("| %s | %s | %.1fs | %d names of documents as stored |", name, what, time.Since(start).Seconds(), asStored.Load())
		}
		exports("no agents")
		var stop atomic.Bool
		var readers sync.WaitGroup
		var mu sync.Mutex
		statuses := map[int]int{}
		for range 8 {
			readers.Go(func() {
				for !stop.Load() {
					r := e.agent("GET", "/api/v1/scenes/"+made.ID+"/document", tok.Secret, nil)
					mu.Lock()
					statuses[r.status]++
					mu.Unlock()
				}
			})
		}
		time.Sleep(2 * time.Second)
		exports("8 agent readers")
		stop.Store(true)
		readers.Wait()
		t.Logf("readers, by status: %s", fmt.Sprint(statuses))
	}
}
