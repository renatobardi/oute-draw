package scene

import (
	"encoding/json"
	"testing"
)

// #577: what the pages write in customData.dsl (the tie of the ends of a sequence message, `tie`) is content of the
// version. Restoring gives each element back as the version had it, whatever the current one holds. The restored
// element gets a new version, so a tie written for the old one no longer counts, and the pages go by position.
func TestRestoreGivesCustomDataBackAsTheVersionHadIt(t *testing.T) {
	element := func(version int, dsl string) json.RawMessage {
		return json.RawMessage(`{"id":"m","type":"arrow","version":` + string(rune('0'+version)) + `,"versionNonce":1,"x":0,"y":0,"customData":{"dsl":` + dsl + `}}`)
	}
	model := func(version int, dsl string) json.RawMessage {
		return json.RawMessage(`{"id":"m","kind":"arrow","version":` + string(rune('0'+version)) + `,"nonce":1,"custom":{"dsl":` + dsl + `}}`)
	}
	dslOfRaw := func(out []json.RawMessage) string {
		t.Helper()
		for _, raw := range out {
			var el struct {
				ID         string `json:"id"`
				CustomData struct {
					DSL json.RawMessage `json:"dsl"`
				} `json:"customData"`
				Custom struct {
					DSL json.RawMessage `json:"dsl"`
				} `json:"custom"`
			}
			if err := json.Unmarshal(raw, &el); err != nil {
				t.Fatal(err)
			}
			if el.ID == "m" {
				return string(el.CustomData.DSL) + string(el.Custom.DSL)
			}
		}
		t.Fatal("m não voltou")
		return ""
	}
	for _, c := range []struct {
		name              string
		current, snapshot json.RawMessage
		want              string
	}{
		{"mensagem com amarra mais antiga na versão", element(5, `{"k":"msg","tie":["m",5,["t",4,80],["u",2,30]]}`), element(2, `{"k":"msg","tie":["m",2,["t",1,50],null]}`), `{"k":"msg","tie":["m",2,["t",1,50],null]}`},
		{"linha de vida com corte na versão", element(5, `{"k":"life","id":"a"}`), element(2, `{"k":"life","id":"a","cut":-40}`), `{"cut":-40,"id":"a","k":"life"}`},
		{"versão sem amarra", element(5, `{"k":"msg","tie":["m",5,["t",4,80],["u",2,30]]}`), element(2, `{"k":"msg"}`), `{"k":"msg"}`},
		{"outra chave qualquer, com número menor na versão", element(5, `{"k":"msg","turns":[0,2]}`), element(2, `{"k":"msg","turns":[0,0]}`), `{"k":"msg","turns":[0,0]}`},
		{"modelo", model(5, `{"k":"msg","turns":[0,2],"tie":["m",5,["t",4,80],null]}`), model(2, `{"k":"msg","turns":[1,0],"tie":["m",2,["t",1,50],null]}`), `{"k":"msg","tie":["m",2,["t",1,50],null],"turns":[1,0]}`},
	} {
		out := RestoreTo([]json.RawMessage{c.current}, []json.RawMessage{c.snapshot})
		if got := dslOfRaw(out); got != c.want {
			t.Errorf("%s: dsl = %s, quero %s", c.name, got, c.want)
		}
	}
}
