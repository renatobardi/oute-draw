package server

import (
	"context"
	"strings"
	"testing"

	"github.com/renatobardi/oute-draw/internal/store"
)

const (
	adminEmail  = "admin@oute.pro"
	editorEmail = "ana@oute.pro"
	viewerEmail = "vic@oute.pro"
)

// roles makes sure the three people exist with the roles of the test.
func (e *env) roles() {
	e.t.Helper()
	for _, email := range []string{adminEmail, editorEmail, viewerEmail} {
		e.want(e.do("GET", "/api/me", email, nil), 200)
	}
	var users []struct{ ID, Email string }
	e.want(e.do("GET", "/api/users", adminEmail, nil), 200).json(e.t, &users)
	for _, u := range users {
		if u.Email == viewerEmail {
			e.want(e.do("PATCH", "/api/users/"+u.ID, adminEmail, map[string]string{"role": "viewer"}), 204)
		}
	}
}

func teamStyleBody() map[string]any {
	d := store.DefaultTeamStyle()
	d.Name = "Estilo da casa"
	d.Palette["servico"] = store.PaletteColor{Name: "Azul da casa", Stroke: "#0A5CAD", Soft: "#e0efff"}
	d.Color, d.Connector, d.Text = "strong", "straight", "m"
	return map[string]any{
		"name": d.Name, "palette": d.Palette, "color": d.Color, "finish": d.Finish,
		"font": d.Font, "connector": d.Connector, "text": d.Text,
	}
}

func TestTeamStyleStartsAsOuteDefaultAndAdminEditsIt(t *testing.T) {
	e := setup(t)
	e.roles()
	var got teamStyleView
	e.want(e.do("GET", "/api/team-style", viewerEmail, nil), 200).json(t, &got)
	if got.Style.Name != "Padrão do Draw" || got.Style.Color != "pastel" || got.Style.Palette["servico"].Stroke != "#1f6cb0" {
		t.Fatalf("starts as %+v, want Padrão do Draw", got.Style)
	}
	if len(got.Presets.Examples) != 0 || got.Presets.Rules != "" {
		t.Fatalf("presets start as %+v", got.Presets)
	}

	e.want(e.do("PUT", "/api/team-style", adminEmail, teamStyleBody()), 200).json(t, &got)
	// Colours are kept in lower case; the default stays reachable for going back.
	if got.Style.Name != "Estilo da casa" || got.Style.Palette["servico"].Stroke != "#0a5cad" || got.Style.Connector != "straight" || got.Default.Name != "Padrão do Draw" {
		t.Fatalf("saved = %+v", got)
	}
	var again teamStyleView
	e.want(e.do("GET", "/api/team-style", viewerEmail, nil), 200).json(t, &again)
	if again.Style.Palette["servico"].Name != "Azul da casa" || again.Style.Text != "m" {
		t.Fatalf("read back = %+v", again.Style)
	}
}

// Before #238 the default was called "Oute padrão". A team that saved a style without renaming it
// still has that name in the database: it is read with the new name, and the palette it saved stays.
func TestAStyleSavedWithTheOldDefaultNameIsReadWithTheNewOne(t *testing.T) {
	e := setup(t)
	e.roles()
	body := teamStyleBody()
	body["name"] = "Oute padrão"
	var got teamStyleView
	e.want(e.do("PUT", "/api/team-style", adminEmail, body), 200)
	e.want(e.do("GET", "/api/team-style", viewerEmail, nil), 200).json(t, &got)
	if got.Style.Name != "Padrão do Draw" || got.Style.Palette["servico"].Stroke != "#0a5cad" {
		t.Fatalf("read back = %+v, want the new name with the saved palette", got.Style)
	}
}

func TestOnlyAnAdminChangesTheTeamStyleAndThePresets(t *testing.T) {
	e := setup(t)
	e.roles()
	presets := map[string]any{"rules": "Sempre use papéis.", "examples": []any{}, "references": []any{}}
	for _, who := range []string{editorEmail, viewerEmail} {
		e.want(e.do("PUT", "/api/team-style", who, teamStyleBody()), 403)
		e.want(e.do("PUT", "/api/ai/presets", who, presets), 403)
	}
	// Nothing was written by the refused calls.
	var got teamStyleView
	e.want(e.do("GET", "/api/team-style", adminEmail, nil), 200).json(t, &got)
	if got.Style.Name != "Padrão do Draw" || got.Presets.Rules != "" {
		t.Fatalf("a refused call changed %+v", got)
	}
	var rows int
	if err := testConn(t).QueryRow(context.Background(), `SELECT count(*) FROM team_style`).Scan(&rows); err != nil || rows != 0 {
		t.Fatalf("rows = %d, %v; want none", rows, err)
	}
}

func TestTeamStyleRefusesWhatIsNotAStyle(t *testing.T) {
	e := setup(t)
	e.roles()
	bad := map[string]func(m map[string]any){
		"unknown aspect": func(m map[string]any) { m["connector"] = "zigzag" },
		"bad colour": func(m map[string]any) {
			m["palette"].(map[string]store.PaletteColor)["dados"] = store.PaletteColor{Name: "x", Stroke: "red", Soft: "#ffffff"}
		},
		"hostile colour": func(m map[string]any) {
			m["palette"].(map[string]store.PaletteColor)["dados"] = store.PaletteColor{Name: "x", Stroke: "#fff;}</style><script>", Soft: "#ffffff"}
		},
		"missing role": func(m map[string]any) { delete(m["palette"].(map[string]store.PaletteColor), "destaque") },
		"extra role": func(m map[string]any) {
			m["palette"].(map[string]store.PaletteColor)["roxo"] = store.PaletteColor{Name: "x", Stroke: "#000000", Soft: "#ffffff"}
		},
		"empty name":      func(m map[string]any) { m["name"] = "  " },
		"control in name": func(m map[string]any) { m["name"] = "a\x00b" },
		"long name":       func(m map[string]any) { m["name"] = strings.Repeat("a", 61) },
	}
	for name, mutate := range bad {
		body := teamStyleBody()
		mutate(body)
		e.want(e.do("PUT", "/api/team-style", adminEmail, body), 400)
		_ = name
	}
	var got teamStyleView
	e.want(e.do("GET", "/api/team-style", adminEmail, nil), 200).json(t, &got)
	if got.Style.Name != "Padrão do Draw" {
		t.Fatalf("a refused style was kept: %+v", got.Style)
	}
}

func TestAIPresetsLimitsAndIndependence(t *testing.T) {
	e := setup(t)
	e.roles()
	e.want(e.do("PUT", "/api/team-style", adminEmail, teamStyleBody()), 200)
	ok := map[string]any{
		"rules":      "Use sempre o papel dados para bancos.",
		"examples":   []map[string]string{{"title": "Login", "code": "a \"A\"\nb \"B\"\na > b"}},
		"references": []map[string]string{{"title": "Glossário", "text": "LXC é o contêiner do host."}},
	}
	var got teamStyleView
	e.want(e.do("PUT", "/api/ai/presets", adminEmail, ok), 200).json(t, &got)
	if got.Presets.Rules == "" || len(got.Presets.Examples) != 1 || len(got.Presets.References) != 1 {
		t.Fatalf("presets = %+v", got.Presets)
	}
	// Saving the presets leaves the style, and the other way round.
	if got.Style.Name != "Estilo da casa" {
		t.Fatalf("the presets overwrote the style: %+v", got.Style)
	}
	e.want(e.do("PUT", "/api/team-style", adminEmail, teamStyleBody()), 200).json(t, &got)
	if got.Presets.Rules == "" {
		t.Fatal("the style overwrote the presets")
	}

	many := make([]map[string]string, 6)
	for i := range many {
		many[i] = map[string]string{"title": "x", "code": "a"}
	}
	for name, body := range map[string]map[string]any{
		"long rules":     {"rules": strings.Repeat("a", 2001)},
		"six examples":   {"examples": many},
		"empty example":  {"examples": []map[string]string{{"title": "x", "code": " "}}},
		"long reference": {"references": []map[string]string{{"title": "x", "text": strings.Repeat("a", 501)}}},
		"control rules":  {"rules": "a\x00b"},
	} {
		if r := e.do("PUT", "/api/ai/presets", adminEmail, body); r.status != 400 {
			t.Errorf("%s: status %d, want 400", name, r.status)
		}
	}
}

func TestAnUnreadableRowFallsBackToTheDefault(t *testing.T) {
	e := setup(t)
	e.roles()
	if _, err := testConn(t).Exec(context.Background(),
		`INSERT INTO team_style (style, presets) VALUES ('{"name":"","palette":{}}', '{"rules":5}')`); err != nil {
		t.Fatal(err)
	}
	var got teamStyleView
	e.want(e.do("GET", "/api/team-style", viewerEmail, nil), 200).json(t, &got)
	if got.Style.Name != "Padrão do Draw" || got.Presets.Rules != "" {
		t.Fatalf("an unreadable row gave %+v", got)
	}
}

// presetsBody is what the admin saves in the tests of the AI calls.
func presetsBody() map[string]any {
	return map[string]any{
		"rules":      "REGRA-DO-TIME: todo banco leva o papel dados.",
		"examples":   []map[string]string{{"title": "Login", "code": "MODELO-DE-DESENHO a > b ``` fim"}},
		"references": []map[string]string{{"title": "Glossário", "text": "REFERENCIA-DO-TIME: LXC é o contêiner do host."}},
	}
}

func TestPresetsGoIntoEveryAICallAndOnlyThen(t *testing.T) {
	e := withAI(t, true, true)
	e.want(e.generate(person), 200)
	first := e.fake.calls()[0].system
	if first != ttdSystem {
		t.Fatalf("without presets the system text changed:\n%s", first)
	}

	e.want(e.do("PUT", "/api/ai/presets", adminEmail, presetsBody()), 200)
	e.fake.reply(okDSL, cacheOps)
	e.want(e.generate(person), 200)
	e.want(e.edit(openDrawing, "adicione um serviço de cache"), 200)
	calls := e.fake.calls()
	if len(calls) != 3 {
		t.Fatalf("%d calls to the model, want 3", len(calls))
	}
	for i, system := range []string{calls[1].system, calls[2].system} {
		base := []string{ttdSystem, editSystem}[i]
		if !strings.HasPrefix(system, base) {
			t.Errorf("call %d: the system text of the feature is not first", i+1)
		}
		for _, want := range []string{"REGRA-DO-TIME: todo banco leva o papel dados.", "MODELO-DE-DESENHO a > b", "REFERENCIA-DO-TIME", "Glossário", "Login", "never change the output format"} {
			if !strings.Contains(system, want) {
				t.Errorf("call %d did not carry %q:\n%s", i+1, want, system)
			}
		}
		// A fence inside an example cannot close the one around it.
		if strings.Count(system[len(base):], "```") != 2 {
			t.Errorf("call %d: the example broke out of its fence:\n%s", i+1, system)
		}
	}
	// The user prompt is not touched.
	if strings.Contains(calls[1].prompt, "REGRA-DO-TIME") {
		t.Fatal("the presets leaked into the user prompt")
	}
}

func TestPresetsAlsoGoWhenThePersonUsesOwnKeyAndTheyAreChargedAsPrompt(t *testing.T) {
	e := withAI(t, true, true)
	e.want(e.do("PUT", "/api/ai/presets", adminEmail, presetsBody()), 200)
	e.want(e.saveKey(person, ownKey), 200)
	e.want(e.generate(person), 200)
	calls := e.fake.calls()
	if len(calls) != 1 || !strings.Contains(calls[0].system, "REGRA-DO-TIME") {
		t.Fatalf("calls = %+v", calls)
	}
	if keys := e.fake.messageKeys(); len(keys) != 1 || keys[0] != ownKey {
		t.Fatalf("keys used = %v", keys)
	}
}

func TestAnEditorCannotChangePresetsThatTheAIReads(t *testing.T) {
	e := withAI(t, true, true)
	e.want(e.do("PUT", "/api/ai/presets", person, presetsBody()), 403)
	e.want(e.generate(person), 200)
	if system := e.fake.calls()[0].system; system != ttdSystem {
		t.Fatalf("a refused preset reached the model:\n%s", system)
	}
}

// A database error while the presets are read is not an unreadable row: the call is refused
// before it reaches the provider and before any debit, instead of going out without the
// team rules the person believes are active.
func TestAPresetsReadErrorRefusesTheCallBeforeTheProviderAndTheDebit(t *testing.T) {
	e := withAI(t, true, true)
	e.want(e.do("PUT", "/api/ai/presets", adminEmail, presetsBody()), 200)
	e.exec(`ALTER TABLE team_style RENAME TO team_style_gone`)

	if r := e.generate(person); r.status != 500 {
		t.Fatalf("status %d, want 500", r.status)
	}
	if n := len(e.fake.calls()); n != 0 {
		t.Fatalf("%d calls reached the provider with the presets unread", n)
	}
	if n := e.intq(`SELECT count(*) FROM workspace_ai_entries WHERE kind = 'debit'`); n != 0 {
		t.Fatalf("%d debits for a call that never left", n)
	}
	if r := e.edit(openDrawing, "adicione um serviço de cache"); r.status != 500 {
		t.Fatalf("edit: status %d, want 500", r.status)
	}
	if n := len(e.fake.calls()); n != 0 {
		t.Fatalf("%d edit calls reached the provider", n)
	}
}

// A palette saved with the six roles of before #428 opens and saves with no error: the new roles take the default.
func TestTeamStyleSavedWithSixRolesOpensAndSavesAgain(t *testing.T) {
	e := setup(t)
	e.roles()
	body := teamStyleBody()
	six := map[string]store.PaletteColor{}
	for id, c := range body["palette"].(map[string]store.PaletteColor) {
		if id != "pessoa" && id != "ia" {
			six[id] = c
		}
	}
	body["palette"] = six
	var got teamStyleView
	e.want(e.do("PUT", "/api/team-style", adminEmail, body), 200).json(t, &got)
	def := store.DefaultTeamStyle().Palette
	if len(got.Style.Palette) != 8 || got.Style.Palette["pessoa"] != def["pessoa"] || got.Style.Palette["ia"] != def["ia"] || got.Style.Palette["servico"].Stroke != "#0a5cad" {
		t.Fatalf("saved with six = %+v, want the eight roles, the new ones in the default colour", got.Style.Palette)
	}
	// Opened and saved again, as the editor does.
	var again teamStyleView
	e.want(e.do("GET", "/api/team-style", viewerEmail, nil), 200).json(t, &again)
	e.want(e.do("PUT", "/api/team-style", adminEmail, map[string]any{
		"name": again.Style.Name, "palette": again.Style.Palette, "color": again.Style.Color, "finish": again.Style.Finish,
		"font": again.Style.Font, "connector": again.Style.Connector, "text": again.Style.Text,
	}), 200)
	// A palette lacking an old role is still refused.
	delete(six, "dados")
	six["pessoa"] = def["pessoa"]
	body["palette"] = six
	e.want(e.do("PUT", "/api/team-style", adminEmail, body), 400)
}
