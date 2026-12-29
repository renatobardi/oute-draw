package server

import (
	"encoding/json"
	"testing"

	"github.com/renatobardi/oute-draw/internal/store"
)

const keepCode = "api \"API\" [papel: servico]\nbanco \"Banco\" [papel: dados]\nfila \"Fila\" [papel: dados]\napi > banco : SQL\n"

type painted struct {
	ID, Type                     string
	Link                         *string
	Locked, IsDeleted            bool
	Opacity                      float64
	StrokeColor, BackgroundColor string
	StrokeWidth                  float64
}

// live is the drawing by element id, without what was deleted.
func (e *env) painted(id string) map[string]painted {
	e.t.Helper()
	out := map[string]painted{}
	for _, raw := range e.canvas(id) {
		var el painted
		if err := json.Unmarshal(raw, &el); err != nil {
			e.t.Fatal(err)
		}
		if !el.IsDeleted {
			out[el.ID] = el
		}
	}
	return out
}

// byHand writes over the drawing what a person in the editor would: patch changes one element.
func (e *env) byHand(id string, patch func(id string, el map[string]any)) {
	e.t.Helper()
	var els []map[string]any
	for _, raw := range e.canvas(id) {
		var el map[string]any
		if err := json.Unmarshal(raw, &el); err != nil {
			e.t.Fatal(err)
		}
		if el["isDeleted"] == true {
			continue
		}
		patch(el["id"].(string), el)
		el["version"] = el["version"].(float64) + 1
		els = append(els, el)
	}
	e.want(e.do("PUT", "/api/scenes/"+id+"/content", editor, map[string]any{"elements": els}), 200)
}

func mark(el map[string]any) {
	el["link"], el["locked"], el["opacity"], el["strokeWidth"] = "https://exemplo.test/", true, 40, 4
	el["strokeColor"], el["backgroundColor"] = "#ff0000", "#00ff00"
}

func (p painted) marked() bool {
	return p.Link != nil && *p.Link == "https://exemplo.test/" && p.Locked && p.Opacity == 40 && p.StrokeWidth == 4 &&
		p.StrokeColor == "#ff0000" && p.BackgroundColor == "#00ff00"
}

// What was put by hand stays through the three ways an agent changes the code, on both doors, in a
// team with colours of its own; the colours of the team are not taken as put by hand (#582).
func TestAgentKeepsWhatIsByHand(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	s, _ := e.tools(tok.Secret)
	team := store.DefaultTeamStyle()
	team.Name = "Casa"
	team.Palette["dados"] = store.PaletteColor{Name: "Dados", Stroke: "#123456", Soft: "#abcdef"}
	e.want(e.do("PUT", "/api/team-style", adminEmail, team), 200)

	const more = "cache \"Cache\"\n"
	path := func(id, tail string) string { return "/api/v1/scenes/" + id + tail }
	op := []map[string]any{{"op": "add_node", "id": "cache", "label": "Cache"}}
	diff := []codeEdit{{Old: "api > banco", New: more + "api > banco"}}
	tool := func(name string, args map[string]any) {
		t.Helper()
		if text, failed := e.call(s, name, args, nil); failed {
			t.Fatal(text)
		}
	}
	for name, change := range map[string]func(id string){
		"PUT code": func(id string) {
			e.want(e.agent("PUT", path(id, "/code"), tok.Secret, map[string]any{"code": keepCode + more}), 200)
		},
		"POST edits": func(id string) {
			e.want(e.agent("POST", path(id, "/code/edits"), tok.Secret, map[string]any{"edits": diff}), 200)
		},
		"POST ops": func(id string) {
			e.want(e.agent("POST", path(id, "/code/ops"), tok.Secret, map[string]any{"ops": op}), 200)
		},
		"update_scene": func(id string) { tool("update_scene", map[string]any{"id": id, "code": keepCode + more}) },
		"apply_diff":   func(id string) { tool("apply_diff", map[string]any{"id": id, "edits": diff}) },
		"edit_scene":   func(id string) { tool("edit_scene", map[string]any{"id": id, "ops": op}) },
	} {
		t.Run(name, func(t *testing.T) {
			id := e.create(tok, keepCode).ID
			fresh := e.painted(id)
			// As the editor draws it, in the team's colours, and then one node and the connection by hand.
			e.byHand(id, func(el string, v map[string]any) {
				switch el {
				case "dsl-n-fila":
					v["strokeColor"], v["backgroundColor"] = "#12345640", "#abcdef"
				case "dsl-n-banco":
					mark(v)
				case "dsl-e-0":
					v["link"], v["strokeWidth"] = "https://exemplo.test/", 4
				}
			})
			change(id)
			got := e.painted(id)
			if _, ok := got["dsl-n-cache"]; !ok {
				t.Fatal("the change is not in the drawing")
			}
			if !got["dsl-n-banco"].marked() {
				t.Errorf("node = %+v", got["dsl-n-banco"])
			}
			if line := got["dsl-e-0"]; line.Link == nil || line.StrokeWidth != 4 {
				t.Errorf("connection = %+v", line)
			}
			if is, was := got["dsl-n-fila"], fresh["dsl-n-fila"]; is.StrokeColor != was.StrokeColor || is.BackgroundColor != was.BackgroundColor {
				t.Errorf("the team's colour was taken as put by hand: %+v, want %+v", is, was)
			}
		})
	}

	// Another role: its colour is the code's, and the rest of what is by hand stays.
	id := e.create(tok, keepCode).ID
	e.byHand(id, func(el string, v map[string]any) {
		if el == "dsl-n-banco" {
			mark(v)
		}
	})
	tool("edit_scene", map[string]any{"id": id, "ops": []map[string]any{{"op": "update_node", "id": "banco", "role": "servico"}}})
	got := e.painted(id)
	if n, api := got["dsl-n-banco"], got["dsl-n-api"]; n.StrokeColor != api.StrokeColor || n.BackgroundColor != api.BackgroundColor || !n.Locked || n.Opacity != 40 || n.StrokeWidth != 4 {
		t.Errorf("node = %+v, want the colours of %+v", n, api)
	}
}

// The style a drawing follows is the one it picked, not the default of the workspace.
func TestAgentComparesWithTheStyleTheDrawingPicked(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	team := store.DefaultTeamStyle()
	team.Name = "Cliente"
	team.Palette["dados"] = store.PaletteColor{Name: "Dados", Stroke: "#123456", Soft: "#abcdef"}
	var list struct {
		Styles []struct{ ID, Name string }
	}
	e.want(e.do("POST", "/api/team-styles", adminEmail, team), 201).json(t, &list)
	id := e.create(tok, keepCode).ID
	fresh := e.painted(id)
	for _, s := range list.Styles {
		if s.Name == "Cliente" {
			e.want(e.do("PATCH", "/api/scenes/"+id, editor, map[string]any{"styleId": s.ID}), 204)
		}
	}
	e.byHand(id, func(el string, v map[string]any) {
		if el == "dsl-n-fila" {
			v["strokeColor"], v["backgroundColor"] = "#12345640", "#abcdef"
		}
	})
	e.want(e.agent("PUT", "/api/v1/scenes/"+id+"/code", tok.Secret, map[string]any{"code": keepCode + "cache\n"}), 200)
	if is, was := e.painted(id)["dsl-n-fila"], fresh["dsl-n-fila"]; is.BackgroundColor != was.BackgroundColor {
		t.Errorf("%+v, want %+v", is, was)
	}
}

// A link outside the accepted schemes, planted in the row of the drawing, is not written again.
func TestAgentDoesNotKeepAHostileLink(t *testing.T) {
	e := setup(t)
	tok := e.token(editor, "read", "write")
	for _, link := range []string{"javascript:alert(1)", "data:text/html,<script>alert(1)</script>", "/sair", "https:hostil.test"} {
		id := e.create(tok, keepCode).ID
		var els []json.RawMessage
		for _, raw := range e.canvas(id) {
			var el map[string]any
			if err := json.Unmarshal(raw, &el); err != nil {
				t.Fatal(err)
			}
			el["link"], el["locked"] = link, true
			raw, _ := json.Marshal(el)
			els = append(els, raw)
		}
		res, err := e.srv.applyCode(store.WithWorkspace(t.Context(), e.srv.first), keepCode+"cache\n", els, nil)
		if err != nil {
			t.Fatal(err)
		}
		for _, raw := range res.Elements {
			var el painted
			if err := json.Unmarshal(raw, &el); err != nil {
				t.Fatal(err)
			}
			if el.Link != nil && !el.IsDeleted {
				t.Fatalf("%s kept in %s", link, el.ID)
			}
			if el.ID == "dsl-n-banco" && !el.Locked {
				t.Fatal("the lock beside it was lost")
			}
		}
	}
}
