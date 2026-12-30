package server

import (
	"encoding/json"
	"testing"

	"github.com/renatobardi/oute-draw/internal/store"
)

// #577: a amarra de cada ponta de uma mensagem de sequência (`customData.dsl.tie`: o id e a versão da mensagem, e
// de cada ponta a peça do participante, a versão e o meio dele, ou `null` para a ponta sem linha) vai no próprio
// desenho. Salvar e reabrir, por quem é do time e por convidado com link de edição, a devolve como foi gravada.
func TestTheTieOfAMessageSurvivesSavingAndReopening(t *testing.T) {
	e := setup(t)
	message := func(version int, tie string) string {
		return `{"id":"m","type":"arrow","version":` + string(rune('0'+version)) + `,"versionNonce":7,"x":0,"y":0,"width":10,"height":0,"points":[[0,0],[10,0]],"customData":{"dsl":{"k":"msg","from":"a","to":"b","tie":` + tie + `}}}`
	}
	tieOf := func(path, email string) string {
		e.t.Helper()
		var sc sceneResp
		e.want(e.do("GET", path, email, nil), 200).json(e.t, &sc)
		for _, raw := range sc.Scene.Elements {
			var el struct {
				ID         string `json:"id"`
				CustomData struct {
					DSL struct {
						K   string          `json:"k"`
						Tie json.RawMessage `json:"tie"`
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
				return string(el.CustomData.DSL.Tie)
			}
		}
		e.t.Fatal("a mensagem não voltou")
		return ""
	}

	first := `["m",1,["t",3,40],null]`
	id := e.newScene("Amarra", message(1, first))
	if got := tieOf("/api/scenes/"+id, admin); got != first {
		t.Fatalf("criada com %s, voltou %s", first, got)
	}
	var edit store.ShareLink
	e.want(e.do("POST", "/api/scenes/"+id+"/shares", admin, map[string]string{"mode": "edit"}), 201).json(t, &edit)
	for _, who := range []struct{ name, path, email, tie string }{
		{"time", "/api/scenes/" + id, admin, `["m",2,["t",5,-12.5],["u",1,0]]`},
		{"convidado", "/api/public/s/" + edit.Token, "", `["m",3,null,["u",6,1000000000]]`},
	} {
		version := 2
		if who.name == "convidado" {
			version = 3
		}
		var save store.SaveResult
		e.want(e.do("PUT", who.path+"/content", who.email, map[string]any{"elements": raw(message(version, who.tie))}), 200).json(t, &save)
		for where, target := range map[string][2]string{"time": {"/api/scenes/" + id, admin}, "link de edição": {"/api/public/s/" + edit.Token, ""}} {
			if got := tieOf(target[0], target[1]); got != who.tie {
				t.Fatalf("salvo por %s, lido por %s: %s, queria %s", who.name, where, got, who.tie)
			}
		}
	}
}
