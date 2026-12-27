package server

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"github.com/renatobardi/oute-draw/internal/store"
)

// styleList is the answer of GET /api/team-styles, and of every write on the list.
type styleList struct {
	Styles   []store.StyleEntry `json:"styles"`
	Default  store.TeamStyle    `json:"default"`
	Max      int                `json:"max"`
	Released int                `json:"released"`
}

func (l styleList) byName(name string) (store.StyleEntry, bool) {
	for _, s := range l.Styles {
		if s.Name == name {
			return s, true
		}
	}
	return store.StyleEntry{}, false
}

func (l styleList) names() []string {
	out := make([]string, 0, len(l.Styles))
	for _, s := range l.Styles {
		out = append(out, s.Name)
	}
	return out
}

func styleNamed(name string) map[string]any {
	b := teamStyleBody()
	b["name"] = name
	return b
}

// listStyles reads the list as who, in the path prefix given ("/api" or "/api/w/vizinho").
func listStyles(e *env, prefix, who string) styleList {
	e.t.Helper()
	var l styleList
	e.want(e.do("GET", prefix+"/team-styles", who, nil), 200).json(e.t, &l)
	return l
}

// newScene makes a drawing as who and returns its id.
func newScene(e *env, prefix, who, title string) string {
	e.t.Helper()
	var made struct{ ID string }
	e.want(e.do("POST", prefix+"/scenes", who, map[string]any{"title": title}), 201).json(e.t, &made)
	return made.ID
}

func sceneStyle(e *env, prefix, who, id string) *string {
	e.t.Helper()
	var sc struct {
		Scene struct {
			StyleID *string `json:"styleId"`
		} `json:"scene"`
	}
	e.want(e.do("GET", prefix+"/scenes/"+id, who, nil), 200).json(e.t, &sc)
	return sc.Scene.StyleID
}

// A workspace that never saved a style starts with one: the built-in, as the default.
func TestTheListStartsWithTheBuiltInDefault(t *testing.T) {
	e := setup(t)
	e.roles()
	l := listStyles(e, "/api", viewerEmail)
	if len(l.Styles) != 1 || l.Styles[0].Name != "Padrão do Draw" || !l.Styles[0].Default || l.Styles[0].Style.Palette["servico"].Stroke != "#1f6cb0" {
		t.Fatalf("starts as %+v, want only the default Padrão do Draw", l.Styles)
	}
	if l.Max != store.MaxTeamStyles {
		t.Errorf("max = %d, want %d", l.Max, store.MaxTeamStyles)
	}
	// Reading it again does not add another.
	if again := listStyles(e, "/api", viewerEmail); len(again.Styles) != 1 || again.Styles[0].ID != l.Styles[0].ID {
		t.Errorf("the second read = %+v", again.Styles)
	}
}

// Only an admin creates, changes, makes default and deletes; the refused calls change nothing.
func TestOnlyAnAdminChangesTheListOfStyles(t *testing.T) {
	e := setup(t)
	e.roles()
	var made styleList
	e.want(e.do("POST", "/api/team-styles", adminEmail, styleNamed("Cliente A")), 201).json(t, &made)
	a, ok := made.byName("Cliente A")
	if !ok {
		t.Fatalf("the created style is not in the list: %v", made.names())
	}
	before := listStyles(e, "/api", adminEmail)
	for _, who := range []string{editorEmail, viewerEmail} {
		e.want(e.do("POST", "/api/team-styles", who, styleNamed("Invasor")), 403)
		e.want(e.do("PUT", "/api/team-styles/"+a.ID, who, styleNamed("Renomeado")), 403)
		e.want(e.do("PUT", "/api/team-styles/"+a.ID+"/default", who, nil), 403)
		e.want(e.do("DELETE", "/api/team-styles/"+a.ID, who, nil), 403)
	}
	after := listStyles(e, "/api", adminEmail)
	if fmt.Sprint(before.Styles) != fmt.Sprint(after.Styles) {
		t.Fatalf("a refused call changed the list:\nbefore %+v\nafter  %+v", before.Styles, after.Styles)
	}
	// Everybody reads it.
	for _, who := range []string{editorEmail, viewerEmail} {
		if l := listStyles(e, "/api", who); len(l.Styles) != 2 {
			t.Errorf("%s reads %v", who, l.names())
		}
	}
	// The admin does all four.
	e.want(e.do("PUT", "/api/team-styles/"+a.ID, adminEmail, styleNamed("Cliente A2")), 200)
	e.want(e.do("PUT", "/api/team-styles/"+a.ID+"/default", adminEmail, nil), 200)
	var l styleList
	e.want(e.do("DELETE", "/api/team-styles/"+listStyles(e, "/api", adminEmail).Styles[1].ID, adminEmail, nil), 200).json(t, &l)
	if len(l.Styles) != 1 || l.Styles[0].Name != "Cliente A2" || !l.Styles[0].Default {
		t.Fatalf("after the admin's calls: %+v", l.Styles)
	}
}

func TestTheListRefusesWhatIsNotAStyleOrAName(t *testing.T) {
	e := setup(t)
	e.roles()
	e.want(e.do("POST", "/api/team-styles", adminEmail, styleNamed("Um")), 201)
	for what, body := range map[string]map[string]any{
		"the same name":               styleNamed("Um"),
		"the same name in other case": styleNamed("UM"),
		"the name of the default":     styleNamed("padrão do draw"),
		"an unknown aspect":           func() map[string]any { b := styleNamed("Dois"); b["connector"] = "zigzag"; return b }(),
		"a hostile colour": func() map[string]any {
			b := styleNamed("Dois")
			b["palette"].(map[string]store.PaletteColor)["dados"] = store.PaletteColor{Name: "x", Stroke: "#fff;}</style><script>", Soft: "#ffffff"}
			return b
		}(),
		"an empty name":           styleNamed("  "),
		"a name with a control":   styleNamed("a\x00b"),
		"a name that is too long": styleNamed(strings.Repeat("a", 61)),
	} {
		r := e.do("POST", "/api/team-styles", adminEmail, body)
		want := 400
		if strings.HasPrefix(what, "the ") && strings.Contains(what, "name") && !strings.Contains(what, "long") {
			want = 409
		}
		if r.status != want {
			t.Errorf("%s: status %d, want %d; body: %s", what, r.status, want, r.body)
		}
	}
	// Renaming into a name that is taken is refused the same way.
	l := listStyles(e, "/api", adminEmail)
	um, _ := l.byName("Um")
	e.want(e.do("PUT", "/api/team-styles/"+um.ID, adminEmail, styleNamed("Padrão do Draw")), 409)
	e.want(e.do("PUT", "/api/team-styles/"+um.ID, adminEmail, styleNamed("Um")), 200) // its own name is not a clash
	e.want(e.do("PUT", "/api/team-styles/"+store.NewID(), adminEmail, styleNamed("Fantasma")), 404)
	e.want(e.do("PUT", "/api/team-styles/not-a-uuid", adminEmail, styleNamed("Fantasma")), 404)
	if got := listStyles(e, "/api", adminEmail); len(got.Styles) != 2 {
		t.Errorf("the refused calls left %v", got.names())
	}
}

func TestTheListHasALimit(t *testing.T) {
	e := setup(t)
	e.roles()
	for i := 1; i < store.MaxTeamStyles; i++ { // the default is one of them
		e.want(e.do("POST", "/api/team-styles", adminEmail, styleNamed(fmt.Sprintf("Estilo %d", i))), 201)
	}
	e.want(e.do("POST", "/api/team-styles", adminEmail, styleNamed("Um a mais")), 422)
	if n := len(listStyles(e, "/api", adminEmail).Styles); n != store.MaxTeamStyles {
		t.Errorf("%d styles, want %d", n, store.MaxTeamStyles)
	}
}

// The drawing keeps which style it uses; an editor chooses, a viewer does not, and a drawing that never
// chose follows the default.
func TestADrawingKeepsTheStyleItUses(t *testing.T) {
	e := setup(t)
	e.roles()
	var l styleList
	e.want(e.do("POST", "/api/team-styles", adminEmail, styleNamed("Cliente A")), 201).json(t, &l)
	a, _ := l.byName("Cliente A")
	id := newScene(e, "/api", editorEmail, "Arquitetura")
	if got := sceneStyle(e, "/api", viewerEmail, id); got != nil {
		t.Fatalf("a new drawing has style %q, want none (it follows the default)", *got)
	}
	e.want(e.do("PATCH", "/api/scenes/"+id, viewerEmail, map[string]any{"styleId": a.ID}), 403)
	e.want(e.do("PATCH", "/api/scenes/"+id, editorEmail, map[string]any{"styleId": a.ID}), 204)
	if got := sceneStyle(e, "/api", viewerEmail, id); got == nil || *got != a.ID {
		t.Fatalf("the drawing's style = %v, want %s", got, a.ID)
	}
	// A title change does not touch the choice; null goes back to following the default.
	e.want(e.do("PATCH", "/api/scenes/"+id, editorEmail, map[string]any{"title": "Outro título"}), 204)
	if got := sceneStyle(e, "/api", viewerEmail, id); got == nil || *got != a.ID {
		t.Fatalf("a title change moved the style to %v", got)
	}
	// A copy picks the same style.
	var dup struct{ ID string }
	e.want(e.do("POST", "/api/scenes/"+id+"/duplicate", editorEmail, map[string]any{}), 201).json(t, &dup)
	if got := sceneStyle(e, "/api", viewerEmail, dup.ID); got == nil || *got != a.ID {
		t.Errorf("the copy's style = %v, want %s", got, a.ID)
	}
	// What is not a style of the workspace is refused, and the choice stays.
	for _, bad := range []any{store.NewID(), "not-a-uuid", 7} {
		if r := e.do("PATCH", "/api/scenes/"+id, editorEmail, map[string]any{"styleId": bad}); r.status != 404 && r.status != 400 {
			t.Errorf("styleId %v: status %d, want 404 or 400", bad, r.status)
		}
	}
	if got := sceneStyle(e, "/api", viewerEmail, id); got == nil || *got != a.ID {
		t.Errorf("a refused choice moved the style to %v", got)
	}
	e.want(e.do("PATCH", "/api/scenes/"+id, editorEmail, map[string]any{"styleId": nil}), 204)
	if got := sceneStyle(e, "/api", viewerEmail, id); got != nil {
		t.Errorf("after choosing the default, the style is %q", *got)
	}
}

// Deleting a style that drawings use: they go back to following the default, nothing of their content
// changes, the answer says how many were released, and the default itself cannot be deleted.
func TestDeletingAStyleInUse(t *testing.T) {
	e := setup(t)
	e.roles()
	var l styleList
	e.want(e.do("POST", "/api/team-styles", adminEmail, styleNamed("Cliente A")), 201).json(t, &l)
	a, _ := l.byName("Cliente A")
	d, _ := l.byName("Padrão do Draw")
	usesA, alsoA, usesNone := newScene(e, "/api", editorEmail, "usa A"), newScene(e, "/api", editorEmail, "usa A também"), newScene(e, "/api", editorEmail, "segue o padrão")
	for _, id := range []string{usesA, alsoA} {
		e.want(e.do("PATCH", "/api/scenes/"+id, editorEmail, map[string]any{"styleId": a.ID}), 204)
	}
	var version int64
	e.sqlRow(`SELECT version FROM scenes WHERE id = $1`, []any{usesA}, &version)
	if got, _ := listStyles(e, "/api", viewerEmail).byName("Cliente A"); got.Scenes != 2 {
		t.Fatalf("the list says %d drawings use Cliente A, want 2", got.Scenes)
	}

	// The default stays.
	r := e.want(e.do("DELETE", "/api/team-styles/"+d.ID, adminEmail, nil), 409)
	if !strings.Contains(string(r.body), "default") {
		t.Errorf("the refusal does not say why: %s", r.body)
	}
	if _, ok := listStyles(e, "/api", adminEmail).byName("Padrão do Draw"); !ok {
		t.Fatal("the default was deleted")
	}
	// The other one goes, with its drawings.
	var after styleList
	e.want(e.do("DELETE", "/api/team-styles/"+a.ID, adminEmail, nil), 200).json(t, &after)
	if after.Released != 2 || len(after.Styles) != 1 {
		t.Fatalf("after deleting: released %d, styles %v; want 2 and only the default", after.Released, after.names())
	}
	for _, id := range []string{usesA, alsoA, usesNone} {
		if got := sceneStyle(e, "/api", viewerEmail, id); got != nil {
			t.Errorf("drawing %s still has style %q", id, *got)
		}
	}
	var v2 int64
	var trashed bool
	e.sqlRow(`SELECT version, deleted_at IS NOT NULL FROM scenes WHERE id = $1`, []any{usesA}, &v2, &trashed)
	if v2 != version || trashed {
		t.Errorf("the drawing's version went from %d to %d (trashed: %v)", version, v2, trashed)
	}
	e.want(e.do("DELETE", "/api/team-styles/"+a.ID, adminEmail, nil), 404)
}

// Making another style the default: the drawings that follow the default pick it up, those that chose keep
// theirs, and the route from before the list reads and writes the default.
func TestChangingTheDefault(t *testing.T) {
	e := setup(t)
	e.roles()
	var l styleList
	e.want(e.do("POST", "/api/team-styles", adminEmail, styleNamed("Cliente A")), 201).json(t, &l)
	a, _ := l.byName("Cliente A")
	d, _ := l.byName("Padrão do Draw")
	e.want(e.do("PUT", "/api/team-styles/"+a.ID+"/default", adminEmail, nil), 200).json(t, &l)
	if l.Styles[0].Name != "Cliente A" || !l.Styles[0].Default || l.Styles[1].Default {
		t.Fatalf("after the change: %+v", l.Styles)
	}
	var old teamStyleView
	e.want(e.do("GET", "/api/team-style", viewerEmail, nil), 200).json(t, &old)
	if old.Style.Name != "Cliente A" || old.Style.Color != "strong" {
		t.Fatalf("the route from before reads %+v, want the new default", old.Style)
	}
	var legacy string
	e.sqlRow(`SELECT style->>'name' FROM team_style`, nil, &legacy)
	if legacy != "Cliente A" {
		t.Errorf("team_style.style, the column the previous binary reads, holds %q", legacy)
	}
	// The old route writes the default, not a new style.
	body := teamStyleBody()
	body["name"] = "Cliente A (novo)"
	e.want(e.do("PUT", "/api/team-style", adminEmail, body), 200)
	l = listStyles(e, "/api", viewerEmail)
	if len(l.Styles) != 2 || l.Styles[0].Name != "Cliente A (novo)" || l.Styles[0].ID != a.ID {
		t.Errorf("after the old route wrote: %v", l.names())
	}
	// A name taken by another style is a conflict there too.
	body["name"] = d.Name
	e.want(e.do("PUT", "/api/team-style", adminEmail, body), 409)
	e.want(e.do("PUT", "/api/team-styles/"+store.NewID()+"/default", adminEmail, nil), 404)
	if got := listStyles(e, "/api", adminEmail); got.Styles[0].ID != a.ID {
		t.Errorf("a refused call moved the default to %s", got.Styles[0].Name)
	}
}

// What the workspace saved before the list is the default after it, and no drawing changes (migration 0035).
func TestTheStyleSavedBeforeBecomesTheDefault(t *testing.T) {
	setup(t)
	conn := testConn(t)
	ctx := context.Background()
	const step = "0035_team_styles.sql"
	run := schemaUpTo(t, conn, step)
	var first string
	if err := conn.QueryRow(ctx, `SELECT id FROM workspaces`).Scan(&first); err != nil {
		t.Fatal(err)
	}
	second := store.NewID()
	if _, err := conn.Exec(ctx, `INSERT INTO workspaces (id, slug, name) VALUES ($1, 'vizinho', 'Vizinho')`, second); err != nil {
		t.Fatal(err)
	}
	d := store.DefaultTeamStyle()
	d.Name = "Estilo da casa"
	inside := wsConn(t, first)
	const write = `INSERT INTO team_style (style) VALUES ($1) ON CONFLICT (workspace_id) DO UPDATE SET style = EXCLUDED.style`
	raw := fmt.Sprintf(`{"name":"Estilo da casa","palette":%s,"color":"strong","finish":"clean","font":"inter","connector":"straight","text":"m"}`, mustJSON(t, d.Palette))
	if _, err := inside.Exec(ctx, write, raw); err != nil {
		t.Fatal(err)
	}
	// The neighbour saved nothing; a drawing of each.
	for _, ws := range []string{first, second} {
		if _, err := wsConn(t, ws).Exec(ctx, `INSERT INTO scenes (id, title, elements) VALUES (gen_random_uuid(), 'Antes', '[{"id":"a","type":"rectangle"}]')`); err != nil {
			t.Fatal(err)
		}
	}
	const fingerprint = `SELECT coalesce(md5(string_agg(md5(s::text), '' ORDER BY s.id)), '') FROM (SELECT id, title, elements, app_state, version, updated_at FROM scenes) s`
	var scenesBefore string
	if err := conn.QueryRow(ctx, fingerprint).Scan(&scenesBefore); err != nil {
		t.Fatal(err)
	}

	run(step)

	var name, color string
	var isDefault bool
	if err := conn.QueryRow(ctx, `SELECT name, style->>'color', is_default FROM team_styles WHERE workspace_id = $1`, first).Scan(&name, &color, &isDefault); err != nil || name != "Estilo da casa" || color != "strong" || !isDefault {
		t.Fatalf("the saved style became %q (color %q, default %v): %v", name, color, isDefault, err)
	}
	if n := countRows(t, conn, "team_styles", "WHERE workspace_id = $1", second); n != 0 {
		t.Errorf("the workspace that saved nothing got %d styles in the migration; its default is the built-in, written on first use", n)
	}
	if n := countRows(t, conn, "team_styles", ""); n != 1 {
		t.Errorf("%d styles after the migration, want 1", n)
	}
	var scenesAfter string
	if err := conn.QueryRow(ctx, fingerprint).Scan(&scenesAfter); err != nil || scenesAfter != scenesBefore {
		t.Errorf("the drawings changed in the migration (%v)", err)
	}
	if n := countRows(t, conn, "scenes", "WHERE style_id IS NOT NULL"); n != 0 {
		t.Errorf("%d drawings picked a style in the migration, want none", n)
	}
}

// The legacy name, an empty name and a missing name in the style saved before the list (migration 0035, #477):
// the legacy name becomes the built-in one (in the column and inside the JSON); an empty or missing name makes
// no style, because the server already uses the built-in default there.
func TestTheStyleSavedBeforeWithLegacyEmptyOrMissingName(t *testing.T) {
	setup(t)
	conn := testConn(t)
	ctx := context.Background()
	const step = "0035_team_styles.sql"
	run := schemaUpTo(t, conn, step)
	var first string
	if err := conn.QueryRow(ctx, `SELECT id FROM workspaces`).Scan(&first); err != nil {
		t.Fatal(err)
	}
	d := store.DefaultTeamStyle()
	palette := mustJSON(t, d.Palette)
	cases := []struct {
		slug, raw string
		want      string // "" = no style row
	}{
		{"legado", fmt.Sprintf(`{"name":"Oute padrão","palette":%s,"color":"strong"}`, palette), "Padrão do Draw"},
		{"vazio", fmt.Sprintf(`{"name":"","palette":%s}`, palette), ""},
		{"branco", fmt.Sprintf(`{"name":"   ","palette":%s}`, palette), ""},
		{"nulo", fmt.Sprintf(`{"palette":%s}`, palette), ""},
	}
	ids := map[string]string{}
	for i, c := range cases {
		id := first
		if i > 0 {
			id = store.NewID()
			if _, err := conn.Exec(ctx, `INSERT INTO workspaces (id, slug, name) VALUES ($1, $2, $2)`, id, c.slug); err != nil {
				t.Fatal(err)
			}
		}
		ids[c.slug] = id
		if _, err := wsConn(t, id).Exec(ctx, `INSERT INTO team_style (style) VALUES ($1) ON CONFLICT (workspace_id) DO UPDATE SET style = EXCLUDED.style`, c.raw); err != nil {
			t.Fatal(err)
		}
	}

	run(step)

	for _, c := range cases {
		var n int
		var name, inside string
		var isDefault bool
		err := conn.QueryRow(ctx, `SELECT count(*) FROM team_styles WHERE workspace_id = $1`, ids[c.slug]).Scan(&n)
		if err != nil {
			t.Fatal(err)
		}
		if c.want == "" {
			if n != 0 {
				t.Errorf("%s: %d styles from a style with no usable name, want none", c.slug, n)
			}
			continue
		}
		if n != 1 {
			t.Fatalf("%s: %d styles, want 1", c.slug, n)
		}
		if err := conn.QueryRow(ctx, `SELECT name, style->>'name', is_default FROM team_styles WHERE workspace_id = $1`, ids[c.slug]).Scan(&name, &inside, &isDefault); err != nil {
			t.Fatal(err)
		}
		if name != c.want || inside != c.want || !isDefault {
			t.Errorf("%s: name %q, name in the JSON %q, default %v; want %q in both and default", c.slug, name, inside, isDefault, c.want)
		}
	}
}

func mustJSON(t *testing.T, v any) string {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

// Two workspaces: each has its own list; an admin of one reaches nothing of the other, by address or by id;
// and a drawing cannot pick the style of another workspace, even by the database.
func TestStylesAreOfEachWorkspace(t *testing.T) {
	e, _, _ := twoTenants(t)
	e.want(e.do("POST", "/api/w/vizinho/team-styles", bob, styleNamed("Só do vizinho")), 201)
	e.want(e.do("POST", "/api/w/oute/team-styles", alice, styleNamed("Só da primeira")), 201)
	mine, theirs := listStyles(e, "/api/w/oute", alice), listStyles(e, "/api/w/vizinho", bob)
	if _, ok := mine.byName("Só do vizinho"); ok {
		t.Errorf("alice reads the neighbour's style: %v", mine.names())
	}
	if _, ok := theirs.byName("Só da primeira"); ok {
		t.Errorf("bob reads the first workspace's style: %v", theirs.names())
	}
	if _, ok := theirs.byName("Só do vizinho"); !ok {
		t.Errorf("bob does not read back what he saved: %v", theirs.names())
	}
	neighbour, _ := theirs.byName("Só do vizinho")
	own, _ := mine.byName("Só da primeira")

	// Alice is nobody in the neighbour: every call on its address is a 404, and changes nothing.
	e.want(e.do("GET", "/api/w/vizinho/team-styles", alice, nil), 404)
	e.want(e.do("POST", "/api/w/vizinho/team-styles", alice, styleNamed("Intruso")), 404)
	e.want(e.do("PUT", "/api/w/vizinho/team-styles/"+neighbour.ID, alice, styleNamed("Intruso")), 404)
	e.want(e.do("PUT", "/api/w/vizinho/team-styles/"+neighbour.ID+"/default", alice, nil), 404)
	e.want(e.do("DELETE", "/api/w/vizinho/team-styles/"+neighbour.ID, alice, nil), 404)
	// ...and by the id of the neighbour's style on her own address: it does not exist there.
	e.want(e.do("PUT", "/api/w/oute/team-styles/"+neighbour.ID, alice, styleNamed("Intruso")), 404)
	e.want(e.do("PUT", "/api/w/oute/team-styles/"+neighbour.ID+"/default", alice, nil), 404)
	e.want(e.do("DELETE", "/api/w/oute/team-styles/"+neighbour.ID, alice, nil), 404)
	if got := listStyles(e, "/api/w/vizinho", bob); fmt.Sprint(got.Styles) != fmt.Sprint(theirs.Styles) {
		t.Errorf("the neighbour's list changed:\nbefore %+v\nafter  %+v", theirs.Styles, got.Styles)
	}

	// A drawing of hers cannot pick the neighbour's style.
	scene := newScene(e, "/api/w/oute", alice, "da alice")
	e.want(e.do("PATCH", "/api/w/oute/scenes/"+scene, alice, map[string]any{"styleId": neighbour.ID}), 404)
	if got := sceneStyle(e, "/api/w/oute", alice, scene); got != nil {
		t.Errorf("the drawing picked the neighbour's style %q", *got)
	}
	e.want(e.do("PATCH", "/api/w/oute/scenes/"+scene, alice, map[string]any{"styleId": own.ID}), 204)
	// The database refuses it too, whatever the route says.
	if _, err := testConn(t).Exec(context.Background(), `UPDATE scenes SET style_id = $1 WHERE id = $2`, neighbour.ID, scene); err == nil {
		t.Error("the database let a drawing point at the style of another workspace")
	}
	// Deleting a style in the neighbour frees none of hers, and the other way round.
	e.want(e.do("DELETE", "/api/w/vizinho/team-styles/"+neighbour.ID, bob, nil), 200)
	if got := sceneStyle(e, "/api/w/oute", alice, scene); got == nil || *got != own.ID {
		t.Errorf("deleting a style of the neighbour moved the drawing's style to %v", got)
	}
}
