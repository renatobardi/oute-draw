package server

import (
	"fmt"
	"net/url"
	"slices"
	"strings"
	"testing"

	"github.com/renatobardi/oute-draw/internal/store"
)

// titles is what the list answers, as titles, in the order it came.
func (e *env) titles(path, email string) []string {
	e.t.Helper()
	var list []store.SceneMeta
	e.want(e.do("GET", path, email, nil), 200).json(e.t, &list)
	out := []string{}
	for _, m := range list {
		out = append(out, m.Title)
	}
	return out
}

// dated gives a drawing the day it was made and the day it was last changed (December 2026).
func (e *env) dated(id string, made, changed int) {
	e.sql(`UPDATE scenes SET created_at = make_timestamptz(2026, 12, $2, 12, 0, 0), updated_at = make_timestamptz(2026, 12, $3, 12, 0, 0) WHERE id = $1`, id, made, changed)
}

// The order of the drawings is chosen from a closed list (#497); the name one ignores case
// and accents, so it does not depend on the collation of the database.
func TestSceneListInEveryOrder(t *testing.T) {
	e := setup(t)
	// name, made on, changed on
	for _, s := range []struct {
		title         string
		made, changed int
	}{{"beta", 3, 1}, {"Álamo", 1, 3}, {"Zulu", 2, 4}, {"carvalho", 4, 2}} {
		e.dated(e.newScene(s.title), s.made, s.changed)
	}
	byName := []string{"Álamo", "beta", "carvalho", "Zulu"}
	reversed := slices.Clone(byName)
	slices.Reverse(reversed)
	for sort, want := range map[string][]string{
		"":            {"Zulu", "Álamo", "carvalho", "beta"},
		"updated":     {"Zulu", "Álamo", "carvalho", "beta"},
		"name":        byName,
		"name-desc":   reversed,
		"created":     {"carvalho", "beta", "Zulu", "Álamo"},
		"created-asc": {"Álamo", "Zulu", "beta", "carvalho"},
	} {
		if got := e.titles("/api/scenes?sort="+sort, admin); !slices.Equal(got, want) {
			t.Errorf("sort=%q: %v, want %v", sort, got, want)
		}
	}
}

// Each pair is in the order it must come out: without case and without accents, and with
// nothing else taken out of the title. The accent may come composed or apart (NFD).
func TestSceneListByNameIgnoresOnlyCaseAndAccents(t *testing.T) {
	e := setup(t)
	want := []string{
		"03 plano", "3 planos",
		"ẢA", "álbum", "az", "Ạzo", // the marks of Vietnamese too: hook above and dot below
		"cafe\u0301 da manhã", "Cafez",
		"Çedilha", "cz",
		"u", "ua", "Último", "umbu",
		"Zürich 1", "zurich 2",
	}
	for i := range want {
		e.newScene(want[(i*5+3)%len(want)]) // made out of order; 5 and len(want) share no factor
	}
	if len(want)%5 == 0 {
		t.Fatal("the walk would not reach every title")
	}
	if got := e.titles("/api/scenes?sort=name", admin); !slices.Equal(got, want) {
		t.Errorf("A to Z: %q, want %q", got, want)
	}
}

// The order is applied by the database before the ceiling of 500, not to what is left of it.
func TestSceneListOrdersBeforeTheCeiling(t *testing.T) {
	e := setup(t)
	e.dated(e.newScene("Aaa, o mais antigo"), 1, 1)
	e.sql(`INSERT INTO scenes (id, title, owner_id, workspace_id, created_at, updated_at)
		SELECT gen_random_uuid(), 'm ' || lpad(n::text, 3, '0'), owner_id, workspace_id,
			make_timestamptz(2026, 12, 2, 12, 0, 0) + n * interval '1 second', make_timestamptz(2026, 12, 2, 12, 0, 0) + n * interval '1 second'
		FROM scenes, generate_series(1, 500) n`)
	for _, sort := range []string{"name", "created-asc"} {
		got := e.titles("/api/scenes?sort="+sort, admin)
		if len(got) != 500 || got[0] != "Aaa, o mais antigo" {
			t.Errorf("sort=%s: %d drawings, first %q", sort, len(got), got[0])
		}
	}
	if got := e.titles("/api/scenes", admin); len(got) != 500 || slices.Contains(got, "Aaa, o mais antigo") {
		t.Errorf("by last change the oldest is past the ceiling: %d drawings", len(got))
	}
}

// Who made it and the collection narrow the list, alone and together with the search and the trash.
func TestSceneListFilters(t *testing.T) {
	e := setup(t)
	ed := e.me(editor)
	boss := e.me(admin)
	var col store.Collection
	e.want(e.do("POST", "/api/collections", admin, map[string]string{"name": "Arquitetura"}), 201).json(t, &col)
	mine := e.newScene("do admin, na coleção")
	e.want(e.do("PATCH", "/api/scenes/"+mine, admin, map[string]any{"collectionId": col.ID}), 204)
	e.newScene("do admin, solto")
	var made struct{ ID string }
	e.want(e.do("POST", "/api/scenes", editor, map[string]any{"title": "do editor, na coleção", "collectionId": col.ID}), 201).json(t, &made)
	gone := e.newScene("do admin, na lixeira")
	e.want(e.do("DELETE", "/api/scenes/"+gone, admin, nil), 204)

	for query, want := range map[string][]string{
		"owner=" + ed.ID:                           {"do editor, na coleção"},
		"owner=" + boss.ID:                         {"do admin, na coleção", "do admin, solto"},
		"collection=" + col.ID:                     {"do admin, na coleção", "do editor, na coleção"},
		"collection=none":                          {"do admin, solto"},
		"collection=none&owner=" + ed.ID:           {},
		"collection=" + col.ID + "&owner=" + ed.ID: {"do editor, na coleção"},
		"owner=" + boss.ID + "&q=solto":            {"do admin, solto"},
		"owner=" + ed.ID + "&trash=1":              {},
		"owner=" + boss.ID + "&trash=1":            {"do admin, na lixeira"},
		"owner=" + store.NewID():                   {},
	} {
		if got := e.titles("/api/scenes?sort=name&"+query, admin); !slices.Equal(got, want) {
			t.Errorf("%s: %v, want %v", query, got, want)
		}
	}
}

// What is not on the list is refused, not ignored and not handed to the database.
func TestSceneListRefusesWhatIsNotOnTheList(t *testing.T) {
	e := setup(t)
	id := e.newScene("fica")
	hostile := []string{
		"x", "Name", "name ", "updated_at", "name; DROP TABLE scenes", "name' OR '1'='1", "s.title", "1", strings.Repeat("a", 5000), "\x00",
	}
	for _, bad := range hostile {
		for _, key := range []string{"sort", "owner", "collection"} {
			r := e.do("GET", "/api/scenes?"+key+"="+url.QueryEscape(bad), admin, nil)
			if r.status != 400 {
				t.Errorf("%s=%.40q = %d, want 400; %.120s", key, bad, r.status, r.body)
			}
		}
	}
	// "none" is of the collection only.
	e.want(e.do("GET", "/api/scenes?owner=none", admin, nil), 400)
	e.want(e.do("GET", "/api/scenes/"+id, admin, nil), 200)
}

// No order and no filter reaches the drawings of another workspace.
func TestSceneListStaysInsideTheWorkspace(t *testing.T) {
	e, _, b := twoTenants(t)
	who := func(email string) string { return e.me(email).ID }
	// Somebody of both: the filter by that person returns what they made here only.
	const both = "dos.dois@exemplo.test"
	e.want(e.do("GET", "/api/me", both, nil), 200)
	e.sql(`INSERT INTO memberships (workspace_id, user_id, role) SELECT $1, id, 'editor' FROM users WHERE email = $2`, b, both)
	e.srv.forgetUsers()
	e.want(e.do("POST", "/api/w/oute/scenes", both, map[string]any{"title": "daqui"}), 201)
	e.want(e.do("POST", "/api/w/vizinho/scenes", both, map[string]any{"title": "de lá"}), 201)

	for _, sort := range []string{"updated", "name", "name-desc", "created", "created-asc"} {
		base := "/api/w/oute/scenes?sort=" + sort
		if got := e.titles(base+"&owner="+who(both), alice); !slices.Equal(got, []string{"daqui"}) {
			t.Errorf("sort=%s: by who is of both: %v", sort, got)
		}
		for name, query := range map[string]string{
			"the neighbour's person":     "&owner=" + who(bob),
			"the neighbour's seed":       "&owner=" + seedID(2, 1),
			"the neighbour's collection": "&collection=" + seedID(2, 2),
		} {
			if got := e.titles(base+query, alice); len(got) != 0 {
				t.Errorf("sort=%s: %s returns %v", sort, name, got)
			}
		}
		if all := e.titles(base, alice); slices.Contains(all, "de lá") || len(all) != 2 {
			t.Errorf("sort=%s: the whole list is %v", sort, all)
		}
		e.want(e.do("GET", fmt.Sprintf("/api/w/vizinho/scenes?sort=%s", sort), alice, nil), 404)
	}
}
