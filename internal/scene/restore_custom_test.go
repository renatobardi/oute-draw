package scene

import (
	"encoding/json"
	"testing"
)

// #577: what the pages write in customData.dsl (the book of a lifeline and of the ends of a sequence message, `led`)
// is content of the version. Restoring gives each element back as the version had it, whatever the current one holds:
// the book of a message is only right next to the book of the lifeline saved with it.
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
		{"mensagem com livro menor na versão", element(5, `{"k":"msg","led":[[4,80],[2,30]]}`), element(2, `{"k":"msg","led":[[1,50],null]}`), `{"k":"msg","led":[[1,50],null]}`},
		{"linha com livro menor na versão", element(5, `{"k":"life","id":"a","led":[4,80]}`), element(2, `{"k":"life","id":"a","led":[1,50]}`), `{"id":"a","k":"life","led":[1,50]}`},
		{"versão sem livro", element(5, `{"k":"msg","led":[[4,80],[2,30]]}`), element(2, `{"k":"msg"}`), `{"k":"msg"}`},
		{"outra chave qualquer, com número menor na versão", element(5, `{"k":"msg","turns":[0,2]}`), element(2, `{"k":"msg","turns":[0,0]}`), `{"k":"msg","turns":[0,0]}`},
		{"modelo", model(5, `{"k":"msg","turns":[0,2],"led":[[4,80],null]}`), model(2, `{"k":"msg","turns":[1,0],"led":[[1,50],null]}`), `{"k":"msg","led":[[1,50],null],"turns":[1,0]}`},
	} {
		out := RestoreTo([]json.RawMessage{c.current}, []json.RawMessage{c.snapshot})
		if got := dslOfRaw(out); got != c.want {
			t.Errorf("%s: dsl = %s, quero %s", c.name, got, c.want)
		}
	}
}
