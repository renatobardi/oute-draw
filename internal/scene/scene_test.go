package scene

import (
	"encoding/json"
	"testing"
)

func els(t *testing.T, items ...string) []json.RawMessage {
	t.Helper()
	out := make([]json.RawMessage, len(items))
	for i, s := range items {
		out[i] = json.RawMessage(s)
	}
	return out
}

func ids(t *testing.T, list []json.RawMessage) []string {
	t.Helper()
	var out []string
	for _, raw := range list {
		var m struct {
			ID      string `json:"id"`
			Version int64  `json:"version"`
		}
		if err := json.Unmarshal(raw, &m); err != nil {
			t.Fatal(err)
		}
		out = append(out, m.ID)
	}
	return out
}

func TestMergeHigherVersionWins(t *testing.T) {
	stored := els(t, `{"id":"a","kind":"rectangle","version":3,"nonce":1,"order":"a0","x":1}`)
	merged, changed := Merge(stored, els(t, `{"id":"a","kind":"rectangle","version":2,"nonce":1,"order":"a0","x":9}`))
	if changed || string(merged[0]) != string(stored[0]) {
		t.Fatalf("stale element replaced the stored one: %s", merged[0])
	}
	newer := `{"id":"a","kind":"rectangle","version":4,"nonce":7,"order":"a0","x":9}`
	merged, changed = Merge(stored, els(t, newer))
	if !changed || string(merged[0]) != newer {
		t.Fatalf("newer element did not win: %s", merged[0])
	}
}

func TestMergeTieBreaksOnLowerNonce(t *testing.T) {
	stored := els(t, `{"id":"a","kind":"rectangle","version":3,"nonce":50}`)
	if _, changed := Merge(stored, els(t, `{"id":"a","kind":"rectangle","version":3,"nonce":90}`)); changed {
		t.Fatal("higher nonce must lose the tie")
	}
	if _, changed := Merge(stored, els(t, `{"id":"a","kind":"rectangle","version":3,"nonce":10}`)); !changed {
		t.Fatal("lower nonce must win the tie")
	}
}

func TestMergeKeepsTombstonesAndOrdersByIndex(t *testing.T) {
	stored := els(t,
		`{"id":"a","kind":"rectangle","version":1,"nonce":1,"order":"a0"}`,
		`{"id":"c","kind":"rectangle","version":1,"nonce":1,"order":"a2"}`,
	)
	merged, changed := Merge(stored, els(t,
		`{"id":"b","kind":"rectangle","version":1,"nonce":1,"order":"a1"}`,
		`{"id":"a","kind":"rectangle","version":2,"nonce":1,"order":"a0","deleted":true}`,
	))
	if !changed {
		t.Fatal("expected a change")
	}
	got := ids(t, merged)
	want := []string{"a", "b", "c"}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("order = %v, want %v", got, want)
		}
	}
	if Live(merged) != 2 {
		t.Fatalf("live = %d, want 2", Live(merged))
	}
}

func TestMergeIgnoresGarbage(t *testing.T) {
	merged, changed := Merge(els(t, `7`, `{"id":"ok"}`, `{"id":"ok"}`), els(t, `"nope"`, `{"version":1}`, `{"id":"new","version":1}`))
	if !changed || len(merged) != 2 {
		t.Fatalf("merged = %v", merged)
	}
}

func TestText(t *testing.T) {
	got := Text(els(t,
		`{"id":"a","kind":"text","text":{"value":" hello "}}`,
		`{"id":"b","kind":"text","text":{"value":"gone"},"deleted":true}`,
		`{"id":"c","kind":"slide","name":"Slide 1"}`,
		`{"id":"d","kind":"rectangle"}`,
		`{"id":"e","type":"text","text":"engine"}`,
		`{"id":"f","type":"text","text":"gone too","isDeleted":true}`,
	))
	if got != "hello\nSlide 1\nengine\n" {
		t.Fatalf("text = %q", got)
	}
}

// The two shapes merge with each other: the client sends one, the store may hold the other.
func TestMergeAcrossShapes(t *testing.T) {
	stored := els(t, `{"id":"a","kind":"rectangle","version":3,"nonce":50,"order":"a0"}`)
	if _, changed := Merge(stored, els(t, `{"id":"a","type":"rectangle","version":3,"versionNonce":90}`)); changed {
		t.Fatal("higher nonce must lose the tie")
	}
	merged, changed := Merge(stored, els(t, `{"id":"a","type":"rectangle","version":4,"versionNonce":1,"index":"a0","isDeleted":true}`))
	if !changed || Live(merged) != 0 {
		t.Fatalf("engine element did not replace the model one: %s", merged[0])
	}
}

func TestRestoreTo(t *testing.T) {
	current := els(t,
		`{"id":"a","type":"rectangle","version":5,"versionNonce":1,"x":2}`,
		`{"id":"new","type":"rectangle","version":1,"versionNonce":1}`,
		`{"id":"dead","type":"rectangle","version":1,"versionNonce":1,"isDeleted":true}`,
		`"garbage"`,
	)
	snapshot := els(t, `{"id":"a","type":"rectangle","version":1,"versionNonce":1,"x":1}`, `{"version":1}`, `7`)
	out := RestoreTo(current, snapshot)
	merged, _ := Merge(current, out)
	byID := map[string]Element{}
	for _, raw := range Model(merged) {
		var el Element
		if err := json.Unmarshal(raw, &el); err != nil {
			t.Fatal(err)
		}
		byID[el.ID] = el
	}
	if a := byID["a"]; a.X != 1 || a.Version != 6 {
		t.Fatalf("a = %+v", a)
	}
	// The model keeps its own keys when restored.
	model := els(t, `{"id":"m","kind":"rectangle","version":1,"nonce":1}`)
	if gone := RestoreTo(model, nil); Live(gone) != 0 || !IsModel(gone[0]) {
		t.Fatalf("model restore = %s", gone[0])
	}
	if !byID["new"].Deleted || !byID["dead"].Deleted || len(byID) != 3 {
		t.Fatalf("merged = %v", byID)
	}
}
