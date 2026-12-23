package server

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"testing"
	"time"

	"github.com/renatobardi/oute-draw/internal/store"
)

// TestMeasureStoreInAWorkspace prints how long four common statements take through the
// store inside a workspace. It checks nothing and runs only when asked; the numbers of two
// branches are compared by running it on each:
//
//	DRAW_MEASURE=1 go test -count=1 -run MeasureStoreInAWorkspace -v ./internal/server/
func TestMeasureStoreInAWorkspace(t *testing.T) {
	if os.Getenv("DRAW_MEASURE") == "" {
		t.Skip("DRAW_MEASURE not set")
	}
	e := setup(t)
	ctx := context.Background()
	inside := e.first()
	owner, err := inside.EnsureUser(ctx, "ana@exemplo.test", "Ana", "editor", false)
	if err != nil {
		t.Fatal(err)
	}
	var ids []string
	for i := 0; i < 200; i++ {
		id, err := inside.CreateScene(ctx, store.NewScene{Title: fmt.Sprintf("Desenho %d", i), OwnerID: owner.ID,
			Elements: []json.RawMessage{json.RawMessage(fmt.Sprintf(`{"id":"e%d","type":"text","text":"pedido %d","version":1,"versionNonce":1}`, i, i))}})
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, id)
	}
	const rounds = 500
	blob := make([]byte, 100<<10)
	version := 2
	steps := []struct {
		name string
		run  func(st *store.Store, i int) error
	}{
		{"listar 200 desenhos", func(st *store.Store, _ int) error {
			_, err := st.ListScenes(ctx, store.SceneFilter{})
			return err
		}},
		{"buscar por texto", func(st *store.Store, _ int) error {
			_, err := st.ListScenes(ctx, store.SceneFilter{Query: "pedido 17"})
			return err
		}},
		{"ler um desenho", func(st *store.Store, i int) error {
			_, err := st.GetScene(ctx, ids[i%len(ids)])
			return err
		}},
		{"criar desenho", func(st *store.Store, i int) error {
			_, err := st.CreateScene(ctx, store.NewScene{Title: "medido", OwnerID: owner.ID})
			return err
		}},
		{"enviar arquivo 100 KB", func(st *store.Store, i int) error {
			version++
			return st.PutFile(ctx, ids[i%len(ids)], fmt.Sprint("medido", version), "image/png", blob)
		}},
		{"salvar conteúdo", func(st *store.Store, i int) error {
			version++
			el := json.RawMessage(fmt.Sprintf(`{"id":"s","type":"rectangle","version":%d,"versionNonce":1}`, version))
			_, err := st.SaveContent(ctx, ids[i%len(ids)], store.ContentSave{Elements: []json.RawMessage{el}, AuthorName: "Ana"})
			return err
		}},
	}
	for _, s := range steps {
		start := time.Now()
		for i := 0; i < rounds; i++ {
			if err := s.run(inside, i); err != nil {
				t.Fatalf("%s: %v", s.name, err)
			}
		}
		t.Logf("%-22s %7.1f µs", s.name, float64(time.Since(start).Microseconds())/rounds)
	}
}
