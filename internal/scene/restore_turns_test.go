package scene

import (
	"encoding/json"
	"testing"
)

// #577: restoring a version must not bring a sequence message back with fewer turns per end than it has now.
func TestRestoreKeepsTheTurnsOfAMessage(t *testing.T) {
	msg := func(version int, turns string) json.RawMessage {
		return json.RawMessage(`{"id":"m","type":"arrow","version":` + string(rune('0'+version)) + `,"versionNonce":1,"x":0,"y":0,"customData":{"dsl":{"k":"msg","from":"a","to":"b","turns":` + turns + `}}}`)
	}
	model := func(version int, turns string) json.RawMessage {
		return json.RawMessage(`{"id":"m","kind":"arrow","version":` + string(rune('0'+version)) + `,"nonce":1,"custom":{"dsl":{"k":"msg","turns":` + turns + `}}}`)
	}
	turnsOfRaw := func(out []json.RawMessage, id string) string {
		t.Helper()
		for _, raw := range out {
			var el map[string]any
			if err := json.Unmarshal(raw, &el); err != nil {
				t.Fatal(err)
			}
			if el["id"] == id {
				dsl := dslOf(el)
				if dsl == nil {
					return "sem dsl"
				}
				b, _ := json.Marshal(dsl["turns"])
				return string(b)
			}
		}
		t.Fatalf("%s não voltou", id)
		return ""
	}
	for _, c := range []struct {
		name              string
		current, snapshot json.RawMessage
		want              string
	}{
		{"snapshot com menos turnos", msg(5, "[0,2]"), msg(2, "[0,0]"), "[0,2]"},
		{"cada ponta fica com o maior", msg(5, "[0,2]"), msg(2, "[5,0]"), "[5,2]"},
		{"snapshot sem turns", msg(5, "[0,2]"), msg(2, "null"), "[0,2]"},
		{"snapshot com turns que não são contagem", msg(5, "[3,1]"), msg(2, `["x",-1]`), "[3,1]"},
		{"turns enorme no snapshot vale 0", msg(5, "[1,1]"), msg(2, "[1e12,2]"), "[1,2]"},
		{"a mensagem de agora não tinha turns", msg(5, "null"), msg(2, "[4,1]"), "[4,1]"},
		{"modelo", model(5, "[0,2]"), model(2, "[1,0]"), "[1,2]"},
	} {
		out := RestoreTo([]json.RawMessage{c.current}, []json.RawMessage{c.snapshot})
		if got := turnsOfRaw(out, "m"); got != c.want {
			t.Errorf("%s: turns = %s, quero %s", c.name, got, c.want)
		}
	}
	// Um elemento que não existe agora volta como estava.
	out := RestoreTo(nil, []json.RawMessage{msg(2, "[4,1]")})
	if got := turnsOfRaw(out, "m"); got != "[4,1]" {
		t.Errorf("sem elemento atual: turns = %s", got)
	}
}
