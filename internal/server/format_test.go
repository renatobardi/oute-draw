package server

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"reflect"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/renatobardi/oute-draw/internal/scene"
	"github.com/renatobardi/oute-draw/internal/store"
)

// db opens the test schema the way the app and an operator would.
func db(t *testing.T) (*store.Store, *pgx.Conn) {
	t.Helper()
	url, schema := os.Getenv("DRAW_TEST_DATABASE_URL"), os.Getenv("DRAW_TEST_DB_SCHEMA")
	if schema == "" {
		schema = "draw_test"
	}
	ctx := context.Background()
	st, err := store.Open(ctx, url, schema)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(st.Close)
	conn, err := pgx.Connect(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close(ctx) })
	seeEveryWorkspace(t, conn)
	if _, err := conn.Exec(ctx, "SET search_path TO "+pgx.Identifier{schema}.Sanitize()); err != nil {
		t.Fatal(err)
	}
	return st, conn
}

// stored reads every element column as the database holds it.
func stored(t *testing.T, conn *pgx.Conn) map[string]any {
	t.Helper()
	rows, err := conn.Query(context.Background(), `SELECT 'scene ' || id, elements FROM scenes
		UNION ALL SELECT 'version ' || id, elements FROM scene_versions`)
	if err != nil {
		t.Fatal(err)
	}
	out := map[string]any{}
	var key string
	var els []byte
	if _, err := pgx.ForEachRow(rows, []any{&key, &els}, func() error {
		var v any
		err := json.Unmarshal(els, &v)
		out[key] = v
		return err
	}); err != nil {
		t.Fatal(err)
	}
	return out
}

func format(t *testing.T, st *store.Store, action string) store.FormatReport {
	t.Helper()
	rep, err := st.Format(context.Background(), action)
	if err != nil {
		t.Fatalf("format %s: %v", action, err)
	}
	return rep
}

func fixtureElements(t *testing.T, name string) []json.RawMessage {
	t.Helper()
	b, err := os.ReadFile("../scene/testdata/" + name)
	if err != nil {
		t.Fatal(err)
	}
	var f struct {
		Elements []json.RawMessage `json:"elements"`
	}
	if err := json.Unmarshal(b, &f); err != nil {
		t.Fatal(err)
	}
	return f.Elements
}

type served struct {
	Scene struct {
		Elements   []map[string]any `json:"elements"`
		SlideOrder []string         `json:"slideOrder"`
	} `json:"scene"`
}

func (e *env) scene(id string) served {
	var s served
	e.want(e.do("GET", "/api/scenes/"+id, admin, nil), 200).json(e.t, &s)
	return s
}

func kinds(t *testing.T, conn *pgx.Conn, id string) (model, engine int) {
	t.Helper()
	err := conn.QueryRow(context.Background(), `SELECT count(*) FILTER (WHERE el ? 'kind'), count(*) FILTER (WHERE el ? 'type')
		FROM scenes, jsonb_array_elements(elements) el WHERE id = $1`, id).Scan(&model, &engine)
	if err != nil {
		t.Fatal(err)
	}
	return
}

func TestFormatMigrationIsReversible(t *testing.T) {
	e := setup(t)
	st, conn := db(t)

	elements := fixtureElements(t, "shapes.excalidraw")
	var created struct{ ID string }
	e.want(e.do("POST", "/api/scenes", admin, map[string]any{"title": "real", "elements": elements}), 201).json(t, &created)
	e.want(e.do("POST", "/api/scenes/"+created.ID+"/versions", admin, map[string]any{"label": "v1"}), 201)
	empty := e.newScene("empty")
	// Rows the API would never write today: they must survive untouched.
	if _, err := conn.Exec(context.Background(), `UPDATE scenes SET elements = '["junk", {"version": 2}]' WHERE id = $1`, empty); err != nil {
		t.Fatal(err)
	}
	before := stored(t, conn)
	servedBefore := e.scene(created.ID)
	n := len(elements)

	if rep := format(t, st, store.FormatStatus); rep.Model {
		t.Fatal("a fresh database must keep the old format until asked")
	}
	if rep := format(t, st, store.FormatCheck); rep.Model || rep.Scenes != 2 || rep.Versions != 1 || rep.Elements != 2*n+2 {
		t.Fatalf("check = %+v", rep)
	}
	if !reflect.DeepEqual(stored(t, conn), before) {
		t.Fatal("check wrote something")
	}
	if model, engine := kinds(t, conn, created.ID); model != 0 || engine != n {
		t.Fatalf("before: %d model, %d engine", model, engine)
	}

	if rep := format(t, st, store.FormatUp); !rep.Model {
		t.Fatalf("up = %+v", rep)
	}
	if model, engine := kinds(t, conn, created.ID); model != n || engine != 0 {
		t.Fatalf("after up: %d model, %d engine", model, engine)
	}
	if !reflect.DeepEqual(e.scene(created.ID), servedBefore) {
		t.Fatal("the API changed what it serves")
	}
	format(t, st, store.FormatUp) // running it again is a no-op
	format(t, st, store.FormatCheck)

	if rep := format(t, st, store.FormatDown); rep.Model {
		t.Fatalf("down = %+v", rep)
	}
	if !reflect.DeepEqual(stored(t, conn), before) {
		t.Fatalf("down did not give the data back:\n%v\n%v", before, stored(t, conn))
	}
}

func TestEditingAfterMigration(t *testing.T) {
	e := setup(t)
	st, conn := db(t)
	format(t, st, store.FormatUp)

	id := e.newScene("new", `{"id":"a","type":"text","version":1,"versionNonce":9,"text":"before"}`)
	e.want(e.do("PUT", "/api/scenes/"+id+"/content", admin, map[string]any{"elements": raw(
		`{"id":"a","type":"text","version":2,"versionNonce":9,"text":"after"}`,
		`{"id":"b","type":"frame","version":1,"versionNonce":1,"name":"Capa"}`,
	)}), 200)
	if model, engine := kinds(t, conn, id); model != 2 || engine != 0 {
		t.Fatalf("stored: %d model, %d engine", model, engine)
	}
	if got := e.scene(id).Scene.Elements; got[0]["text"] != "after" || got[1]["type"] != "frame" {
		t.Fatalf("served = %v", got)
	}
	var v struct{ ID string }
	e.want(e.do("POST", "/api/scenes/"+id+"/versions", admin, map[string]any{"label": "v"}), 201).json(t, &v)
	var version struct{ Elements []map[string]any }
	e.want(e.do("GET", "/api/scenes/"+id+"/versions/"+v.ID, admin, nil), 200).json(t, &version)
	if version.Elements[0]["type"] != "text" {
		t.Fatalf("version = %v", version.Elements)
	}
	e.want(e.do("POST", "/api/scenes/"+id+"/versions/"+v.ID+"/restore", admin, nil), 200)
	var found []struct{ ID string }
	e.want(e.do("GET", "/api/scenes?q=after", admin, nil), 200).json(t, &found)
	if len(found) != 1 {
		t.Fatalf("search = %v", found)
	}

	// Data written after the migration also comes back on rollback.
	format(t, st, store.FormatDown)
	if model, engine := kinds(t, conn, id); model != 0 || engine != 2 {
		t.Fatalf("after down: %d model, %d engine", model, engine)
	}
}

// The dashboard posts a `.draw`'s elements as they are in the file.
func TestImportDrawElements(t *testing.T) {
	e := setup(t)
	_, conn := db(t)
	elements := fixtureElements(t, "shapes.draw")
	var created struct{ ID string }
	e.want(e.do("POST", "/api/scenes", admin, map[string]any{"title": "imported", "elements": elements}), 201).json(t, &created)
	got := e.scene(created.ID).Scene
	want := fixtureElements(t, "shapes.excalidraw")
	if len(got.Elements) != len(want) || !reflect.DeepEqual(got.SlideOrder, scene.SlideOrder(elements)) || len(got.SlideOrder) != 2 {
		t.Fatalf("%d elements, slides %v", len(got.Elements), got.SlideOrder)
	}
	for i, raw := range want {
		var w map[string]any
		if err := json.Unmarshal(raw, &w); err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(got.Elements[i], w) {
			t.Errorf("element %d:\n%v\n%v", i, got.Elements[i], w)
		}
	}
	// Without the migration, what is stored stays readable by older images.
	if model, engine := kinds(t, conn, created.ID); model != 0 || engine != len(want) {
		t.Fatalf("stored: %d model, %d engine", model, engine)
	}
}

func TestFormatRefuses(t *testing.T) {
	e := setup(t)
	st, conn := db(t)
	id := e.newScene("odd")
	ctx := context.Background()
	exec := func(q string) {
		t.Helper()
		if _, err := conn.Exec(ctx, q); err != nil {
			t.Fatal(err)
		}
	}
	refused := func(action, why string) {
		t.Helper()
		if _, err := st.Format(ctx, action); err == nil || !strings.Contains(err.Error(), why) {
			t.Fatalf("%s: err = %v, want %q", action, err, why)
		}
	}
	refused("sideways", "unknown format action")

	// Looks like the model to the reader but is not canonical: converting it would
	// drop a key, so nothing is converted.
	exec(`UPDATE scenes SET elements = '[{"id":"a","kind":"rectangle","surprise":1}]'`)
	before := stored(t, conn)
	refused(store.FormatUp, "element 0 would not survive")
	refused(store.FormatCheck, id)
	if !reflect.DeepEqual(stored(t, conn), before) || format(t, st, store.FormatStatus).Model {
		t.Fatal("a refused migration must change nothing")
	}

	exec(`UPDATE scenes SET elements = '{"not":"a list"}'`)
	refused(store.FormatUp, id)
}

func TestTooManyElements(t *testing.T) {
	e := setup(t)
	id := e.newScene("big")
	many := raw(strings.Split(strings.Repeat(`{}|`, scene.MaxElements+1), "|")[:scene.MaxElements+1]...)
	e.want(e.do("POST", "/api/scenes", admin, map[string]any{"title": "x", "elements": many}), 413)
	e.want(e.do("PUT", fmt.Sprintf("/api/scenes/%s/content", id), admin, map[string]any{"elements": many}), 413)
}

// Elements a client sends already in the model are made canonical, so a rollback
// is never blocked by what one of them carried.
func TestModelInputNeverBlocksRollback(t *testing.T) {
	for _, action := range []string{store.FormatStatus, store.FormatUp} {
		e := setup(t)
		st, conn := db(t)
		format(t, st, action)
		sent := `{"id":"a","kind":"rectangle","version":1,"style":{},"surprise":1,"slideIndex":3}`
		id := e.newScene("new", sent)
		e.want(e.do("PUT", "/api/scenes/"+id+"/content", admin, map[string]any{"elements": raw(
			`{"id":"b","kind":"text","version":1,"surprise":2,"text":{"value":"oi"}}`,
		)}), 200)
		format(t, st, store.FormatUp)
		format(t, st, store.FormatDown)
		var left int
		if err := conn.QueryRow(context.Background(), `SELECT count(*) FROM scenes, jsonb_array_elements(elements) el
			WHERE id = $1 AND (el ? 'surprise' OR el ? 'slideIndex' OR el ? 'style' OR el ? 'kind')`, id).Scan(&left); err != nil {
			t.Fatal(err)
		}
		if got := e.scene(id).Scene.Elements; left != 0 || len(got) != 2 || got[1]["text"] != "oi" {
			t.Fatalf("%s: %d left, served %v", action, left, got)
		}
	}
}
