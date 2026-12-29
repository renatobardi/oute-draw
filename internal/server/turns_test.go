package server

import (
	"encoding/json"
	"testing"

	"github.com/renatobardi/oute-draw/internal/store"
)

// #577: o contador de turnos de cada ponta de uma mensagem de sequência (`customData.dsl.turns`) vai no próprio
// desenho. Salvar e reabrir, por quem é do time e por convidado com link de edição, o devolve como foi gravado.
func TestTurnsOfAMessageSurviveSavingAndReopening(t *testing.T) {
	e := setup(t)
	message := func(version int, turns string) string {
		return `{"id":"m","type":"arrow","version":` + string(rune('0'+version)) + `,"versionNonce":7,"x":0,"y":0,"width":10,"height":0,"points":[[0,0],[10,0]],"customData":{"dsl":{"k":"msg","from":"a","to":"b","turns":` + turns + `}}}`
	}
	turnsOf := func(path, email string) string {
		e.t.Helper()
		var sc sceneResp
		e.want(e.do("GET", path, email, nil), 200).json(e.t, &sc)
		for _, raw := range sc.Scene.Elements {
			var el struct {
				ID         string `json:"id"`
				CustomData struct {
					DSL struct {
						K     string          `json:"k"`
						Turns json.RawMessage `json:"turns"`
					} `json:"dsl"`
				} `json:"customData"`
			}
			if err := json.Unmarshal(raw, &el); err != nil {
				e.t.Fatal(err)
			}
			if el.ID == "m" {
				if el.CustomData.DSL.K != "msg" {
					e.t.Fatalf("o resto de dsl se perdeu: %s", raw)
				}
				return string(el.CustomData.DSL.Turns)
			}
		}
		e.t.Fatal("a mensagem não voltou")
		return ""
	}

	id := e.newScene("Turnos", message(1, "[3,1]"))
	if got := turnsOf("/api/scenes/"+id, admin); got != "[3,1]" {
		t.Fatalf("criada com [3,1], voltou %s", got)
	}
	var edit store.ShareLink
	e.want(e.do("POST", "/api/scenes/"+id+"/shares", admin, map[string]string{"mode": "edit"}), 201).json(t, &edit)
	for _, who := range []struct{ name, path, email, turns string }{
		{"time", "/api/scenes/" + id, admin, "[5,2]"},
		{"convidado", "/api/public/s/" + edit.Token, "", "[6,2]"},
	} {
		version := 2
		if who.name == "convidado" {
			version = 3
		}
		var save store.SaveResult
		e.want(e.do("PUT", who.path+"/content", who.email, map[string]any{"elements": raw(message(version, who.turns))}), 200).json(t, &save)
		for where, target := range map[string][2]string{"time": {"/api/scenes/" + id, admin}, "link de edição": {"/api/public/s/" + edit.Token, ""}} {
			if got := turnsOf(target[0], target[1]); got != who.turns {
				t.Fatalf("salvo por %s, lido por %s: %s, queria %s", who.name, where, got, who.turns)
			}
		}
	}
}
