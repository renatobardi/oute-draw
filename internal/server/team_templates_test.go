package server

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/renatobardi/oute-draw/internal/scene"
	"github.com/renatobardi/oute-draw/internal/store"
)

// templateList is the answer of GET /api/team-templates.
type templateList struct {
	Templates []store.TeamTemplate `json:"templates"`
	Max       int                  `json:"max"`
	Stages    []string             `json:"stages"`
}

func (l templateList) byName(name string) (store.TeamTemplate, bool) {
	for _, t := range l.Templates {
		if t.Name == name {
			return t, true
		}
	}
	return store.TeamTemplate{}, false
}

func listTemplates(e *env, prefix, who string) templateList {
	e.t.Helper()
	var l templateList
	e.want(e.do("GET", prefix+"/team-templates", who, nil), 200).json(e.t, &l)
	return l
}

func rect(id string) json.RawMessage {
	return json.RawMessage(fmt.Sprintf(`{"id":%q,"type":"rectangle","x":1,"y":2,"width":30,"height":20,"version":1,"versionNonce":1}`, id))
}

func templateBody(name string, extra map[string]any) map[string]any {
	b := map[string]any{"name": name, "stage": "desenhar", "phrase": "Ponto de partida", "elements": []json.RawMessage{rect("r1")}}
	for k, v := range extra {
		b[k] = v
	}
	return b
}

// makeTemplate saves a template and returns it.
func makeTemplate(e *env, prefix, who string, body map[string]any) store.TeamTemplate {
	e.t.Helper()
	var t store.TeamTemplate
	e.want(e.do("POST", prefix+"/team-templates", who, body), 201).json(e.t, &t)
	return t
}

var png1 = []byte("\x89PNG\r\n\x1a\numa imagem do modelo")

// A drawing becomes a template with its text, its code and its images, and a new drawing made from the
// template has the same content. Comments, history and links of the source do not go.
func TestATemplateKeepsTheContentAndNothingElse(t *testing.T) {
	e := setup(t)
	e.roles()
	src := newScene(e, "/api", editorEmail, "Origem")
	e.want(e.do("PUT", "/api/scenes/"+src+"/files/img1", editorEmail, png1, "Content-Type", "image/png"), 204)
	e.want(e.do("PUT", "/api/scenes/"+src+"/files/solta", editorEmail, png1, "Content-Type", "image/png"), 204)
	e.want(e.do("POST", "/api/scenes/"+src+"/comments", editorEmail, map[string]any{"body": "segredo do comentário", "x": 1}), 201)
	e.want(e.do("POST", "/api/scenes/"+src+"/versions", editorEmail, map[string]any{"label": "versão secreta"}), 201)
	e.want(e.do("POST", "/api/scenes/"+src+"/shares", editorEmail, map[string]any{"mode": "edit"}), 201)

	made := makeTemplate(e, "/api", editorEmail, templateBody("Fluxo do time", map[string]any{
		"stage": "planejar", "code": "// tipo: fluxo\nA -> B", "fromScene": src,
		"elements": []json.RawMessage{rect("r1"), json.RawMessage(`{"id":"i1","type":"image","fileId":"img1","x":0,"y":0,"width":5,"height":5,"version":1,"versionNonce":1}`)},
		"appState": map[string]any{"viewBackgroundColor": "#123456"},
	}))
	if made.Name != "Fluxo do time" || made.Stage != "planejar" || !made.HasCode || made.Author == "" {
		t.Fatalf("created: %+v", made)
	}
	got := struct {
		store.TemplateContent
	}{}
	e.want(e.do("GET", "/api/team-templates/"+made.ID, viewerEmail, nil), 200).json(t, &got)
	if len(got.Elements) != 2 || got.Code == nil || !strings.Contains(*got.Code, "A -> B") || fmt.Sprint(got.FileIDs) != "[img1]" {
		t.Fatalf("content: %d elements, code %v, files %v (only the image the elements use goes)", len(got.Elements), got.Code, got.FileIDs)
	}
	if !strings.Contains(string(got.AppState), "#123456") {
		t.Errorf("appState = %s", got.AppState)
	}
	body := string(e.want(e.do("GET", "/api/team-templates/"+made.ID, viewerEmail, nil), 200).body)
	for _, leak := range []string{"segredo do comentário", "versão secreta", "shares", "token"} {
		if strings.Contains(body, leak) {
			t.Errorf("the template answer carries %q", leak)
		}
	}
	for table, where := range map[string]string{"comments": "scene_id", "scene_versions": "scene_id", "share_links": "scene_id"} {
		var n int
		if err := testConn(t).QueryRow(context.Background(), fmt.Sprintf(`SELECT count(*) FROM %s WHERE %s <> $1`, table, where), src).Scan(&n); err != nil {
			t.Fatal(err)
		}
		if n != 0 {
			t.Errorf("%s: %d rows of something that is not the source", table, n)
		}
	}

	var used struct{ ID string }
	e.want(e.do("POST", "/api/team-templates/"+made.ID+"/use", editorEmail, map[string]any{}), 201).json(t, &used)
	var sc sceneResp
	e.want(e.do("GET", "/api/scenes/"+used.ID, editorEmail, nil), 200).json(t, &sc)
	if sc.Scene.Title != "Fluxo do time" || len(sc.Scene.Elements) != 2 || fmt.Sprint(sc.Scene.FileIDs) != "[img1]" {
		t.Fatalf("the new drawing: %q, %d elements, files %v", sc.Scene.Title, len(sc.Scene.Elements), sc.Scene.FileIDs)
	}
	e.want(e.do("GET", "/api/scenes/"+used.ID+"/files/img1", editorEmail, nil), 200)
	var comments []json.RawMessage
	e.want(e.do("GET", "/api/scenes/"+used.ID+"/comments", editorEmail, nil), 200).json(t, &comments)
	if len(comments) != 0 {
		t.Errorf("the new drawing has %d comments", len(comments))
	}
	var shares []json.RawMessage
	e.want(e.do("GET", "/api/scenes/"+used.ID+"/shares", editorEmail, nil), 200).json(t, &shares)
	if len(shares) != 0 {
		t.Errorf("the new drawing has %d links", len(shares))
	}
}

// Deleting a template leaves the drawings made from it as they were, and deleting the drawing leaves the
// template.
func TestDeletingATemplateDoesNotTouchADrawingMadeFromIt(t *testing.T) {
	e := setup(t)
	e.roles()
	src := newScene(e, "/api", editorEmail, "Origem")
	e.want(e.do("PUT", "/api/scenes/"+src+"/files/img1", editorEmail, png1, "Content-Type", "image/png"), 204)
	made := makeTemplate(e, "/api", editorEmail, templateBody("Com imagem", map[string]any{"fromScene": src,
		"elements": []json.RawMessage{rect("r1"), json.RawMessage(`{"id":"i1","type":"image","fileId":"img1","version":1,"versionNonce":1}`)}}))
	var used struct{ ID string }
	e.want(e.do("POST", "/api/team-templates/"+made.ID+"/use", editorEmail, map[string]any{"title": "Derivado"}), 201).json(t, &used)
	var before sceneResp
	e.want(e.do("GET", "/api/scenes/"+used.ID, editorEmail, nil), 200).json(t, &before)
	// One that keeps the template's name as its title: nothing may find it by that name and take it along.
	var named struct{ ID string }
	e.want(e.do("POST", "/api/team-templates/"+made.ID+"/use", editorEmail, map[string]any{}), 201).json(t, &named)

	e.want(e.do("DELETE", "/api/team-templates/"+made.ID, editorEmail, nil), 204)
	e.want(e.do("GET", "/api/team-templates/"+made.ID, editorEmail, nil), 404)
	e.want(e.do("POST", "/api/team-templates/"+made.ID+"/use", editorEmail, map[string]any{}), 404)
	if n := countRows(t, testConn(t), "team_template_files", "WHERE template_id = $1", made.ID); n != 0 {
		t.Errorf("%d images of the deleted template are left", n)
	}

	var after sceneResp
	e.want(e.do("GET", "/api/scenes/"+used.ID, editorEmail, nil), 200).json(t, &after)
	e.want(e.do("GET", "/api/scenes/"+named.ID, editorEmail, nil), 200)
	if fmt.Sprint(before.Scene) != fmt.Sprint(after.Scene) || after.Scene.Title != "Derivado" || len(after.Scene.Elements) != 2 {
		t.Fatalf("the drawing changed when its template went:\nbefore %+v\nafter  %+v", before.Scene, after.Scene)
	}
	e.want(e.do("GET", "/api/scenes/"+used.ID+"/files/img1", editorEmail, nil), 200)
	var live []store.SceneMeta
	e.want(e.do("GET", "/api/scenes", editorEmail, nil), 200).json(t, &live)
	found := false
	for _, m := range live {
		found = found || m.ID == used.ID
	}
	if !found {
		t.Error("the drawing made from the template is not in the list any more")
	}

	// The other way round: deleting the drawing, even for good, leaves the template.
	again := makeTemplate(e, "/api", editorEmail, templateBody("Fica", nil))
	var d struct{ ID string }
	e.want(e.do("POST", "/api/team-templates/"+again.ID+"/use", editorEmail, map[string]any{}), 201).json(t, &d)
	e.want(e.do("DELETE", "/api/scenes/"+d.ID, editorEmail, nil), 204)
	e.want(e.do("DELETE", "/api/scenes/"+d.ID+"?permanent=1", editorEmail, nil), 204)
	e.want(e.do("GET", "/api/team-templates/"+again.ID, editorEmail, nil), 200)
}

// The editor creates; who made a template, or an admin, deletes it; the viewer only reads.
func TestWhoCreatesAndWhoDeletesATemplate(t *testing.T) {
	e := setup(t)
	e.roles()
	e.want(e.do("POST", "/api/team-templates", viewerEmail, templateBody("Do leitor", nil)), 403)
	e.want(e.do("POST", "/api/team-templates/x/use", viewerEmail, map[string]any{}), 403)
	mine := makeTemplate(e, "/api", editorEmail, templateBody("Do editor", nil))
	other := makeTemplate(e, "/api", adminEmail, templateBody("Do admin", nil))

	l := listTemplates(e, "/api", viewerEmail)
	if len(l.Templates) != 2 || l.Max != store.MaxTeamTemplates || len(l.Stages) != 10 {
		t.Fatalf("the viewer reads %+v", l)
	}
	e.want(e.do("DELETE", "/api/team-templates/"+mine.ID, viewerEmail, nil), 403)
	e.want(e.do("DELETE", "/api/team-templates/"+other.ID, editorEmail, nil), 403) // an editor does not delete another's
	if n := len(listTemplates(e, "/api", viewerEmail).Templates); n != 2 {
		t.Fatalf("a refused delete changed the list: %d templates", n)
	}
	e.want(e.do("DELETE", "/api/team-templates/"+mine.ID, editorEmail, nil), 204)
	e.want(e.do("DELETE", "/api/team-templates/"+other.ID, adminEmail, nil), 204)
	e.want(e.do("DELETE", "/api/team-templates/"+other.ID, adminEmail, nil), 404)
	// An editor asking for one that is not there gets 404, not a hint about whose it was.
	e.want(e.do("DELETE", "/api/team-templates/"+store.NewID(), editorEmail, nil), 404)
	// An admin deletes what an editor made.
	again := makeTemplate(e, "/api", editorEmail, templateBody("Do editor", nil))
	e.want(e.do("DELETE", "/api/team-templates/"+again.ID, adminEmail, nil), 204)
}

// Hostile input: the biggest drawing, a type that is not on the list, a link that is not one, and what
// the limits refuse.
func TestATemplateTakesHostileInput(t *testing.T) {
	e := setup(t)
	e.roles()

	// The biggest drawing the server takes (scene.MaxElements), saved within a time far from the request's.
	big := make([]json.RawMessage, scene.MaxElements)
	for i := range big {
		big[i] = rect(fmt.Sprintf("e%d", i))
	}
	start := time.Now()
	huge := makeTemplate(e, "/api", editorEmail, templateBody("O maior", map[string]any{"elements": big}))
	took := time.Since(start)
	if took > 30*time.Second {
		t.Errorf("saving %d elements took %s", len(big), took)
	}
	var back store.TemplateContent
	start = time.Now()
	e.want(e.do("GET", "/api/team-templates/"+huge.ID, editorEmail, nil), 200).json(t, &back)
	if len(back.Elements) != scene.MaxElements || time.Since(start) > 30*time.Second {
		t.Errorf("read back %d elements in %s", len(back.Elements), time.Since(start))
	}
	e.want(e.do("DELETE", "/api/team-templates/"+huge.ID, editorEmail, nil), 204)
	// One more is refused, and nothing is stored.
	e.want(e.do("POST", "/api/team-templates", editorEmail, templateBody("Passou", map[string]any{"elements": append(big, rect("a mais"))})), 413)
	// A body past what a drawing takes is refused before it is read.
	e.want(e.do("POST", "/api/team-templates", editorEmail, templateBody("Pesado", map[string]any{"phrase": strings.Repeat("x", maxSceneBody+1)})), 413)

	// A type outside the list goes, and a link that is not an address becomes none.
	hostile := []json.RawMessage{
		rect("ok"),
		json.RawMessage(`{"id":"if","type":"iframe","link":"https://x.test","version":1,"versionNonce":1}`),
		json.RawMessage(`{"id":"em","type":"embeddable","link":"https://x.test","version":1,"versionNonce":1}`),
		json.RawMessage(`{"id":"lj","type":"rectangle","link":"javascript:alert(1)","version":1,"versionNonce":1}`),
		json.RawMessage(`{"id":"lr","type":"rectangle","link":"//evil.test/x","version":1,"versionNonce":1}`),
		json.RawMessage(`{"id":"lg","type":"rectangle","link":"https://bom.test/a","version":1,"versionNonce":1}`),
		json.RawMessage(`{"id":"cd","type":"rectangle","customData":{"role":"x","script":"<img src=x onerror=alert(1)>"},"version":1,"versionNonce":1}`),
	}
	made := makeTemplate(e, "/api", editorEmail, templateBody("Hostil", map[string]any{"elements": hostile}))
	raw := e.want(e.do("GET", "/api/team-templates/"+made.ID, viewerEmail, nil), 200).body
	var c store.TemplateContent
	if err := json.Unmarshal(raw, &c); err != nil {
		t.Fatal(err)
	}
	ids := map[string]json.RawMessage{}
	for _, el := range c.Elements {
		var o struct{ ID string }
		_ = json.Unmarshal(el, &o)
		ids[o.ID] = el
	}
	if len(c.Elements) != 5 || ids["if"] != nil || ids["em"] != nil {
		t.Fatalf("elements served: %d (ids %v), want the 5 of a type on the list", len(c.Elements), idKeys(ids))
	}
	for _, bad := range []string{"lj", "lr"} {
		if !strings.Contains(string(ids[bad]), `"link":null`) {
			t.Errorf("%s: the invalid link was kept: %s", bad, ids[bad])
		}
	}
	if !strings.Contains(string(ids["lg"]), `"link":"https://bom.test/a"`) {
		t.Errorf("a good link was lost: %s", ids["lg"])
	}
	for _, s := range []string{"onerror", "javascript:", "iframe", "embeddable", "evil.test"} {
		if strings.Contains(string(raw), s) {
			t.Errorf("the answer still carries %q", s)
		}
	}
	// What is stored is clean too, not only what is served.
	var stored string
	if err := testConn(t).QueryRow(context.Background(), `SELECT elements::text FROM team_templates WHERE id = $1`, made.ID).Scan(&stored); err != nil {
		t.Fatal(err)
	}
	for _, s := range []string{"onerror", "javascript:", "iframe", "embeddable", "evil.test"} {
		if strings.Contains(stored, s) {
			t.Errorf("the stored template carries %q", s)
		}
	}

	// The text of the template.
	for name, body := range map[string]map[string]any{
		"empty name":        templateBody("   ", nil),
		"long name":         templateBody(strings.Repeat("n", store.MaxTemplateName+1), nil),
		"long phrase":       templateBody("Frase", map[string]any{"phrase": strings.Repeat("f", store.MaxTemplatePhrase+1)}),
		"unknown stage":     templateBody("Etapa", map[string]any{"stage": "inventada"}),
		"no stage":          templateBody("Etapa", map[string]any{"stage": ""}),
		"long code":         templateBody("Código", map[string]any{"code": strings.Repeat("c", store.MaxTemplateCode+1)}),
		"control in code":   templateBody("Código", map[string]any{"code": "A\x07B"}),
		"drawing from none": templateBody("Imagem", map[string]any{"fromScene": store.NewID(), "elements": []json.RawMessage{json.RawMessage(`{"id":"i","type":"image","fileId":"f1","version":1,"versionNonce":1}`)}}),
	} {
		want := 400
		if name == "drawing from none" {
			want = 404
		}
		if r := e.do("POST", "/api/team-templates", editorEmail, body); r.status != want {
			t.Errorf("%s: status %d, want %d; body %s", name, r.status, want, r.body)
		}
	}
	e.want(e.do("POST", "/api/team-templates", editorEmail, []byte(`{"name": `)), 400)
	// Invisible and reordering characters are taken out, so a name cannot hide behind them.
	hidden := makeTemplate(e, "/api", editorEmail, templateBody("Flu\u200bxo\u202e\x00", map[string]any{"phrase": "Ponto\u200b de partida"}))
	if hidden.Name != "Fluxo" || hidden.Phrase != "Ponto de partida" {
		t.Errorf("name %q, phrase %q: the invisible characters stayed", hidden.Name, hidden.Phrase)
	}
	e.want(e.do("POST", "/api/team-templates", editorEmail, templateBody("Flu\u200bxo", nil)), 409)
	e.want(e.do("DELETE", "/api/team-templates/"+hidden.ID, editorEmail, nil), 204)
	// The same name, in another case, is the same name.
	e.want(e.do("POST", "/api/team-templates", editorEmail, templateBody("HOSTIL", nil)), 409)
	// Nothing of the refused ones is there: the first one made and the hostile one.
	if l := listTemplates(e, "/api", viewerEmail); len(l.Templates) != 1 {
		t.Errorf("%d templates after the refusals, want 1", len(l.Templates))
	}
}

func idKeys(m map[string]json.RawMessage) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	return out
}

// The images a template carries have a ceiling, and the list has one too.
func TestATemplateHasCeilings(t *testing.T) {
	e := setup(t)
	e.roles()
	src := newScene(e, "/api", editorEmail, "Imagens")
	img := append([]byte("\x89PNG\r\n\x1a\n"), make([]byte, 1<<20)...)
	for i := 0; i < 3; i++ {
		e.want(e.do("PUT", fmt.Sprintf("/api/scenes/%s/files/img%d", src, i), editorEmail, img, "Content-Type", "image/png"), 204)
	}
	els := []json.RawMessage{
		json.RawMessage(`{"id":"i0","type":"image","fileId":"img0","version":1,"versionNonce":1}`),
		json.RawMessage(`{"id":"i1","type":"image","fileId":"img1","version":1,"versionNonce":1}`),
		json.RawMessage(`{"id":"i2","type":"image","fileId":"img2","version":1,"versionNonce":1}`),
	}
	// Under the ceiling: 3 MiB go.
	made := makeTemplate(e, "/api", editorEmail, templateBody("Três imagens", map[string]any{"fromScene": src, "elements": els}))
	if n := countRows(t, testConn(t), "team_template_files", "WHERE template_id = $1", made.ID); n != 3 {
		t.Errorf("%d images in the template, want 3", n)
	}
	// Over it: a template that would carry more than the ceiling is refused, whole.
	conn := testConn(t)
	if _, err := conn.Exec(context.Background(), `UPDATE scene_files SET data = repeat('x', $2) :: bytea WHERE scene_id = $1 AND file_id = 'img0'`, src, store.MaxTemplateFileBytes+1); err != nil {
		t.Fatal(err)
	}
	e.want(e.do("POST", "/api/team-templates", editorEmail, templateBody("Pesadas", map[string]any{"fromScene": src, "elements": els})), 413)
	if n := countRows(t, conn, "team_templates", "WHERE lower(name) = 'pesadas'"); n != 0 {
		t.Errorf("a template refused for its images was stored (%d)", n)
	}

	// The list: the one after the last is refused (422), the rest is unchanged.
	if _, err := conn.Exec(context.Background(), `INSERT INTO team_templates (id, workspace_id, name, stage, elements)
		SELECT gen_random_uuid(), (SELECT workspace_id FROM team_templates LIMIT 1), 'cheio-' || g, 'testar', '[]'
		FROM generate_series(1, $1) g`, store.MaxTeamTemplates-1); err != nil {
		t.Fatal(err)
	}
	if n := len(listTemplates(e, "/api", viewerEmail).Templates); n != store.MaxTeamTemplates {
		t.Fatalf("%d templates, want %d", n, store.MaxTeamTemplates)
	}
	e.want(e.do("POST", "/api/team-templates", editorEmail, templateBody("A que passa", nil)), 422)
	if n := len(listTemplates(e, "/api", viewerEmail).Templates); n != store.MaxTeamTemplates {
		t.Errorf("%d templates after the refusal", n)
	}
}

// A workspace does not read, change or delete the template of another, through the app and through
// the database.
func TestAWorkspaceDoesNotReachTheTemplatesOfAnother(t *testing.T) {
	e, a, b := twoTenants(t)
	src := newScene(e, "/api/w/vizinho", bob, "Do vizinho")
	e.want(e.do("PUT", "/api/w/vizinho/scenes/"+src+"/files/img1", bob, png1, "Content-Type", "image/png"), 204)
	theirs := makeTemplate(e, "/api/w/vizinho", bob, templateBody("Só do vizinho", map[string]any{"fromScene": src,
		"elements": []json.RawMessage{json.RawMessage(`{"id":"i1","type":"image","fileId":"img1","version":1,"versionNonce":1}`)}}))
	mine := makeTemplate(e, "/api/w/oute", alice, templateBody("Só meu", nil))

	if _, ok := listTemplates(e, "/api/w/oute", alice).byName("Só do vizinho"); ok {
		t.Error("alice sees the neighbour's template in her list")
	}
	if _, ok := listTemplates(e, "/api/w/vizinho", bob).byName("Só meu"); ok {
		t.Error("bob sees the first workspace's template in his list")
	}
	// By its address, in her own workspace: not there. In the neighbour's: not a member.
	for _, path := range []string{"/api/team-templates/", "/api/w/oute/team-templates/"} {
		e.want(e.do("GET", path+theirs.ID, alice, nil), 404)
		e.want(e.do("DELETE", path+theirs.ID, alice, nil), 404)
		e.want(e.do("POST", path+theirs.ID+"/use", alice, map[string]any{}), 404)
	}
	e.want(e.do("GET", "/api/w/vizinho/team-templates", alice, nil), 404)
	e.want(e.do("GET", "/api/w/vizinho/team-templates/"+theirs.ID, alice, nil), 404)
	e.want(e.do("POST", "/api/w/vizinho/team-templates", alice, templateBody("Intruso", nil)), 404)
	e.want(e.do("DELETE", "/api/w/vizinho/team-templates/"+theirs.ID, alice, nil), 404)
	e.want(e.do("POST", "/api/w/vizinho/team-templates/"+theirs.ID+"/use", alice, map[string]any{}), 404)
	// Taking the images of a drawing that is not hers.
	e.want(e.do("POST", "/api/w/oute/team-templates", alice, templateBody("Imagem alheia", map[string]any{"fromScene": src,
		"elements": []json.RawMessage{json.RawMessage(`{"id":"i1","type":"image","fileId":"img1","version":1,"versionNonce":1}`)}})), 404)
	// Bob does not delete hers either.
	e.want(e.do("DELETE", "/api/w/vizinho/team-templates/"+mine.ID, bob, nil), 404)
	// Each workspace has the template the seed gave it (twoWorkspaces) and the one made here.
	if len(listTemplates(e, "/api/w/vizinho", bob).Templates) != 2 || len(listTemplates(e, "/api/w/oute", alice).Templates) != 2 {
		t.Fatal("a refused call changed a list")
	}

	// The database: from inside one workspace, the other's rows are not there to read, change or take.
	ctx := context.Background()
	inA := wsConn(t, a)
	for _, table := range []string{"team_templates", "team_template_files"} {
		if n := countRows(t, inA, table, "WHERE workspace_id = $1", b); n != 0 {
			t.Errorf("%s: %d rows of the neighbour were read by naming its workspace", table, n)
		}
	}
	if n := countRows(t, inA, "team_templates", ""); n != 2 {
		t.Errorf("inside the first workspace %d templates are seen, want its 2 (the seed's and the one made here)", n)
	}
	if tag, err := inA.Exec(ctx, `UPDATE team_templates SET name = 'tomado' WHERE id = $1`, theirs.ID); err != nil || tag.RowsAffected() != 0 {
		t.Errorf("update of the neighbour's template: %v, %v rows", err, tag.RowsAffected())
	}
	if tag, err := inA.Exec(ctx, `DELETE FROM team_templates WHERE id = $1`, theirs.ID); err != nil || tag.RowsAffected() != 0 {
		t.Errorf("delete of the neighbour's template: %v, %v rows", err, tag.RowsAffected())
	}
	if tag, err := inA.Exec(ctx, `DELETE FROM team_template_files WHERE template_id = $1`, theirs.ID); err != nil || tag.RowsAffected() != 0 {
		t.Errorf("delete of the neighbour's image: %v, %v rows", err, tag.RowsAffected())
	}
	if _, err := inA.Exec(ctx, `INSERT INTO team_templates (id, workspace_id, name, stage, elements) VALUES ($1, $2, 'plantado', 'testar', '[]')`, store.NewID(), b); err == nil {
		t.Error("a row for the neighbour's workspace was accepted")
	}
	if _, err := inA.Exec(ctx, `INSERT INTO team_template_files (workspace_id, template_id, file_id, mime_type, data) VALUES ($1, $2, 'x', 'image/png', 'x')`, b, theirs.ID); err == nil {
		t.Error("an image for the neighbour's template was accepted")
	}
	// An image of one workspace cannot hang from the template of another: the key carries the workspace.
	if _, err := inA.Exec(ctx, `INSERT INTO team_template_files (template_id, file_id, mime_type, data) VALUES ($1, 'x', 'image/png', 'x')`, theirs.ID); err == nil {
		t.Error("an image of this workspace was hung on the neighbour's template")
	}
	// The neighbour's content is as it was.
	var c store.TemplateContent
	e.want(e.do("GET", "/api/w/vizinho/team-templates/"+theirs.ID, bob, nil), 200).json(t, &c)
	if c.Name != "Só do vizinho" || fmt.Sprint(c.FileIDs) != "[img1]" {
		t.Errorf("the neighbour's template changed: %q, %v", c.Name, c.FileIDs)
	}
}

// The export of the workspace carries the templates, with their images and code, and no other workspace's.
func TestTheExportCarriesTheTemplates(t *testing.T) {
	e, _, _ := twoTenants(t)
	freeExports(e)
	src := newScene(e, "/api/w/vizinho", bob, "Origem")
	e.want(e.do("PUT", "/api/w/vizinho/scenes/"+src+"/files/img1", bob, png1, "Content-Type", "image/png"), 204)
	made := makeTemplate(e, "/api/w/vizinho", bob, templateBody("Modelo do time", map[string]any{
		"stage": "testar", "phrase": "Para testar", "code": "// tipo: fluxo\nA -> B", "fromScene": src,
		"elements": []json.RawMessage{rect("r1"), json.RawMessage(`{"id":"i1","type":"image","fileId":"img1","x":0,"y":0,"width":4,"height":4,"version":1,"versionNonce":1}`)},
	}))
	makeTemplate(e, "/api/w/oute", alice, templateBody("Do outro workspace", nil))

	files := unzip(t, e.want(e.do("GET", exportPath, bob, nil), 200).body)
	m := manifestOf(t, files)
	// The neighbour has the template the seed gave it (twoWorkspaces) and the one made here.
	if len(m.Templates) != 2 {
		t.Fatalf("the manifest lists %d templates, want 2: %+v", len(m.Templates), m.Templates)
	}
	var x exportTemplate
	for _, c := range m.Templates {
		if c.ID == made.ID {
			x = c
		}
	}
	if x.ID != made.ID || x.Name != "Modelo do time" || x.Stage != "testar" || x.Phrase != "Para testar" || !strings.Contains(x.Code, "A -> B") ||
		x.File != "modelos/Modelo do time.draw" || x.Elements != 2 || !x.Importable || len(x.Images) != 1 {
		t.Errorf("the template in the manifest: %+v", x)
	}
	doc, err := scene.Decode(files[x.File])
	if err != nil {
		t.Fatalf("the file of the template: %v", err)
	}
	if len(doc.Elements) != 2 || len(doc.Files) != 1 {
		t.Errorf("the file has %d elements and %d images, want 2 and 1", len(doc.Elements), len(doc.Files))
	}
	for name, data := range files {
		if strings.Contains(string(data), "Do outro workspace") {
			t.Errorf("%s carries the other workspace's template", name)
		}
	}
	if !strings.Contains(string(files["LEIA-ME.txt"]), "modelos/") {
		t.Error("the README does not say what modelos/ is")
	}
}

// Usar um modelo numa coleção que não existe, ou que é de outro workspace, não cria desenho.
func TestUsingATemplateInAnotherCollectionIsRefused(t *testing.T) {
	e, _, _ := twoTenants(t)
	made := makeTemplate(e, "/api/w/oute", alice, templateBody("Com coleção", nil))
	var before []store.SceneMeta
	e.want(e.do("GET", "/api/w/oute/scenes", alice, nil), 200).json(t, &before)
	for name, id := range map[string]string{"of the neighbour": seedID(2, 2), "none": store.NewID(), "not an id": "isto-nao-e-id"} {
		if r := e.do("POST", "/api/w/oute/team-templates/"+made.ID+"/use", alice, map[string]any{"collectionId": id}); r.status < 400 || r.status >= 500 {
			t.Errorf("a collection %s: status %d, want a 4xx; body %s", name, r.status, r.body)
		}
	}
	var after []store.SceneMeta
	e.want(e.do("GET", "/api/w/oute/scenes", alice, nil), 200).json(t, &after)
	if len(after) != len(before) {
		t.Errorf("a refused use left %d drawings, there were %d", len(after), len(before))
	}
}
