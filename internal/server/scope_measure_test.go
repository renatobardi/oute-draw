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

// TestMeasureStoreInAWorkspace prints what declaring the workspace costs (#275): the same
// statements through the store outside any workspace, which sends them as the binary of
// before did, and inside one. It checks nothing and runs only when asked:
//
//	DRAW_MEASURE=1 go test -count=1 -run MeasureStoreInAWorkspace -v ./internal/server/
func TestMeasureStoreInAWorkspace(t *testing.T) {
	if os.Getenv("DRAW_MEASURE") == "" {
		t.Skip("DRAW_MEASURE not set")
	}
	e := setup(t)
	ctx := context.Background()
	inside := e.srv.store
	outside, err := store.Open(ctx, os.Getenv("DRAW_TEST_DATABASE_URL"), testSchema())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(outside.Close)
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
		{"salvar conteúdo", func(st *store.Store, i int) error {
			version++
			el := json.RawMessage(fmt.Sprintf(`{"id":"s","type":"rectangle","version":%d,"versionNonce":1}`, version))
			_, err := st.SaveContent(ctx, ids[i%len(ids)], store.ContentSave{Elements: []json.RawMessage{el}, AuthorName: "Ana"})
			return err
		}},
	}
	for _, s := range steps {
		// Alternate the two stores so neither gets the warm cache alone.
		var out, in time.Duration
		for i := 0; i < rounds; i++ {
			a := time.Now()
			if err := s.run(outside, i); err != nil {
				t.Fatalf("%s, fora: %v", s.name, err)
			}
			b := time.Now()
			if err := s.run(inside, i); err != nil {
				t.Fatalf("%s, dentro: %v", s.name, err)
			}
			out += b.Sub(a)
			in += time.Since(b)
		}
		t.Logf("%-22s fora de workspace %7.1f µs   dentro %7.1f µs   diferença %+6.1f µs (%+.0f%%)", s.name,
			float64(out.Microseconds())/rounds, float64(in.Microseconds())/rounds,
			float64((in-out).Microseconds())/rounds, 100*float64(in-out)/float64(out))
	}
}
