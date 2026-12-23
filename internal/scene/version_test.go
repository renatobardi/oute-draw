package scene

import (
	"encoding/json"
	"fmt"
	"maps"
	"slices"
	"strings"
	"testing"
)

// versions reads id -> version of a list in either shape, failing on a version that
// is not an integer within the accepted range.
func versions(t *testing.T, list []json.RawMessage) map[string]int64 {
	t.Helper()
	out := map[string]int64{}
	for _, raw := range list {
		m, ok := parse(raw)
		if !ok {
			t.Fatalf("stored element does not parse: %s", raw)
		}
		if m.Version < 0 || m.Version > MaxVersion {
			t.Fatalf("stored version out of range: %s", raw)
		}
		out[m.ID] = m.Version
	}
	return out
}

// hostileVersions are version fields no honest editor sends, in both shapes.
var hostileVersions = []string{
	`{"id":"a","type":"rectangle","version":9223372036854775807,"versionNonce":1}`,
	`{"id":"a","type":"rectangle","version":9223372036854775806,"versionNonce":1}`,
	`{"id":"a","type":"rectangle","version":9007199254740992,"versionNonce":1}`,
	`{"id":"a","type":"rectangle","version":9007199254740991,"versionNonce":1}`, // in range, too far above
	`{"id":"a","type":"rectangle","version":1048580,"versionNonce":1}`,          // stored 3 + jump + 1
	`{"id":"a","type":"rectangle","version":-1,"versionNonce":1}`,
	`{"id":"a","type":"rectangle","version":-9223372036854775808,"versionNonce":1}`,
	`{"id":"a","type":"rectangle","version":1e400,"versionNonce":1}`,
	`{"id":"a","type":"rectangle","version":1e30,"versionNonce":1}`,
	`{"id":"a","type":"rectangle","version":4.5,"versionNonce":1}`,
	`{"id":"a","type":"rectangle","version":"4","versionNonce":1}`,
	`{"id":"a","type":"rectangle","version":[4],"versionNonce":1}`,
	`{"id":"a","type":"rectangle","version":99999999999999999999999999,"versionNonce":1}`,
	`{"id":"a","type":"rectangle","version":4,"versionNonce":9223372036854775807}`,
	`{"id":"a","type":"rectangle","version":4,"versionNonce":-9223372036854775808}`,
	`{"id":"a","type":"rectangle","version":4,"versionNonce":9007199254740992}`,
	`{"id":"a","type":"rectangle","version":4,"versionNonce":0.5}`,
	`{"id":"a","type":"rectangle","version":4,"versionNonce":"1"}`,
	`{"id":"a","kind":"rectangle","version":9223372036854775807,"nonce":1}`,
	`{"id":"a","kind":"rectangle","version":4,"nonce":-9223372036854775808}`,
	`{"id":"a","kind":"rectangle","version":4,"nonce":1e99}`,
	// A second "version" key: the last one is the one that counts, as in the browser.
	`{"id":"a","type":"rectangle","version":4,"versionNonce":1,"version":9223372036854775807}`,
}

func TestMergeCheckedRefusesVersionsOutOfRange(t *testing.T) {
	const kept = `{"id":"a","kind":"rectangle","version":3,"nonce":50,"order":"a0","x":1}`
	for _, hostile := range hostileVersions {
		stored := els(t, kept)
		merged, changed, rejected := MergeChecked(stored, els(t, hostile))
		if changed || rejected != 1 || len(merged) != 1 || string(merged[0]) != kept {
			t.Fatalf("%s: changed=%v rejected=%d merged=%s", hostile, changed, rejected, merged)
		}
		// The element is still editable, deletable and restorable afterwards.
		merged, changed, rejected = MergeChecked(merged, els(t, `{"id":"a","type":"rectangle","version":4,"versionNonce":7,"x":2}`))
		if !changed || rejected != 0 || versions(t, merged)["a"] != 4 {
			t.Fatalf("%s: the element can no longer be edited: %s", hostile, merged)
		}
		merged, changed, _ = MergeChecked(merged, els(t, `{"id":"a","type":"rectangle","version":5,"versionNonce":7,"isDeleted":true}`))
		if !changed || Live(merged) != 0 {
			t.Fatalf("%s: the element can no longer be deleted: %s", hostile, merged)
		}
		restored, _ := Merge(merged, RestoreTo(merged, stored))
		if Live(restored) != 1 || versions(t, restored)["a"] != 6 {
			t.Fatalf("%s: the element can no longer be restored: %s", hostile, restored)
		}
	}
}

// The same list refused as the content of a new drawing, where nothing is stored yet.
func TestCheckNewRefusesVersionsOutOfRange(t *testing.T) {
	for _, hostile := range hostileVersions {
		if strings.Contains(hostile, `"version":1048580`) {
			continue // only too far above the stored 3 of the other test
		}
		if err := CheckNew(els(t, `{"id":"ok","type":"rectangle","version":1,"versionNonce":1}`, hostile)); err == nil {
			t.Errorf("accepted in a new drawing: %s", hostile)
		}
	}
	ok := els(t,
		`{"id":"a","type":"rectangle","version":1048576,"versionNonce":2147483647}`,
		`{"id":"b","kind":"rectangle","version":0,"nonce":-5}`,
		`{"id":"c","type":"rectangle"}`,
		`{"id":"d","type":"rectangle","version":null,"versionNonce":null}`,
		`"not an element"`, `7`,
	)
	if err := CheckNew(ok); err != nil {
		t.Fatalf("refused honest elements: %v", err)
	}
	if err := CheckNew(els(t, `{"id":"a","type":"rectangle","version":1048577}`)); err == nil {
		t.Fatal("a new element may not start above the jump")
	}
}

func TestMergeCheckedAcceptsHonestSaves(t *testing.T) {
	stored := els(t, `{"id":"a","kind":"rectangle","version":3,"nonce":50}`)
	// An offline client sends a large, but plausible, gap at once.
	merged, changed, rejected := MergeChecked(stored, els(t,
		fmt.Sprintf(`{"id":"a","type":"rectangle","version":%d,"versionNonce":1}`, 3+MaxVersionJump),
		`{"id":"b","type":"rectangle","version":900000,"versionNonce":1}`,
		`{"id":"stale","type":"rectangle","version":0,"versionNonce":1}`,
	))
	if !changed || rejected != 0 || len(merged) != 3 || versions(t, merged)["a"] != 3+MaxVersionJump {
		t.Fatalf("changed=%v rejected=%d merged=%s", changed, rejected, merged)
	}
	// Only the offending element is left out; the rest of the save lands.
	merged, changed, rejected = MergeChecked(stored, els(t,
		`{"id":"a","type":"rectangle","version":9223372036854775807,"versionNonce":1}`,
		`{"id":"c","type":"rectangle","version":1,"versionNonce":1}`,
	))
	if !changed || rejected != 1 || len(merged) != 2 || versions(t, merged)["a"] != 3 {
		t.Fatalf("changed=%v rejected=%d merged=%s", changed, rejected, merged)
	}
}

// Repeating an id in one save does not climb the range: the jump is measured from
// what was stored before the save.
func TestMergeCheckedMeasuresTheJumpFromTheStoredVersion(t *testing.T) {
	var incoming []json.RawMessage
	for i := 1; i <= 1000; i++ {
		incoming = append(incoming, json.RawMessage(fmt.Sprintf(`{"id":"a","type":"rectangle","version":%d,"versionNonce":1}`, i*MaxVersionJump)))
	}
	merged, _, rejected := MergeChecked(els(t, `{"id":"a","kind":"rectangle","version":0,"nonce":1}`), incoming)
	if got := versions(t, merged)["a"]; got != MaxVersionJump || rejected != 999 {
		t.Fatalf("version = %d, rejected = %d", got, rejected)
	}
	// And the same for an element that was not stored.
	merged, _, rejected = MergeChecked(nil, incoming)
	if got := versions(t, merged)["a"]; got != MaxVersionJump || rejected != 999 {
		t.Fatalf("new element: version = %d, rejected = %d", got, rejected)
	}
}

// Whatever the lists hold, a restore never produces a version outside the range.
func TestRestoreToDoesNotOverflow(t *testing.T) {
	huge := []string{
		"9223372036854775807", "9223372036854775806", "9007199254740992", "9007199254740991",
		"9007199254740990", "-9223372036854775808", "-1", "1e400", "1e19", "1.5", `"7"`, "null", "[1]",
	}
	for _, v := range huge {
		for _, shape := range []string{`{"id":"a","type":"rectangle","version":%s,"versionNonce":1}`, `{"id":"a","kind":"rectangle","version":%s,"nonce":1}`} {
			bad := els(t, fmt.Sprintf(shape, v))
			good := els(t, `{"id":"a","type":"rectangle","version":2,"versionNonce":1}`)
			for _, c := range []struct{ current, snapshot []json.RawMessage }{{bad, good}, {good, bad}, {bad, bad}, {bad, nil}} {
				for _, raw := range RestoreTo(c.current, c.snapshot) {
					var el struct {
						Version json.Number `json:"version"`
					}
					if err := json.Unmarshal(raw, &el); err != nil {
						t.Fatalf("version %s: %v in %s", v, err, raw)
					}
					n, err := el.Version.Int64()
					if err != nil || n < 1 || n > MaxVersion {
						t.Fatalf("version %s: restore wrote %s", v, raw)
					}
				}
			}
		}
	}
	// Away from the top the bump is still exactly one above the highest known.
	out := RestoreTo(els(t, `{"id":"a","type":"rectangle","version":41,"versionNonce":1}`), els(t, `{"id":"a","type":"rectangle","version":7,"versionNonce":1}`))
	if got := versions(t, out)["a"]; got != 42 {
		t.Fatalf("version = %d, want 42", got)
	}
}

func TestCheckAppState(t *testing.T) {
	for _, ok := range []string{``, `{}`, ` {"viewBackgroundColor":"#fff","gridSize":20} `} {
		if err := CheckAppState(json.RawMessage(ok)); err != nil {
			t.Errorf("refused %q: %v", ok, err)
		}
	}
	big := `{"a":"` + strings.Repeat("x", MaxAppStateBytes) + `"}`
	for _, bad := range []string{`null`, `[]`, `"x"`, `7`, `true`, `[{"a":1}]`, big} {
		if err := CheckAppState(json.RawMessage(bad)); err == nil {
			t.Errorf("accepted %.40q", bad)
		}
	}
}

func TestValidVersions(t *testing.T) {
	for _, hostile := range hostileVersions {
		if strings.Contains(hostile, `"version":1048580`) || strings.Contains(hostile, `"version":9007199254740991,`) {
			continue // in range: only the save, which knows the stored version, refuses these
		}
		if ValidVersions(json.RawMessage(hostile)) {
			t.Errorf("valid: %s", hostile)
		}
	}
	if !ValidVersions(json.RawMessage(`{"id":"a","version":9007199254740991,"versionNonce":-9007199254740991}`)) {
		t.Error("the ends of the range are valid")
	}
}

func TestLiveFiles(t *testing.T) {
	got := LiveFiles(els(t,
		`{"id":"a","type":"image","fileId":"vivo"}`,
		`{"id":"b","type":"image","fileId":"apagado","isDeleted":true}`,
		`{"id":"c","kind":"image","image":{"file":"no-modelo"}}`,
		`{"id":"d","kind":"image","image":{"file":"apagado-no-modelo"},"deleted":true}`,
		`{"id":"e","type":"rectangle","fileId":"em-outro-tipo"}`,
		`{"id":"f","kind":"","ext":{"fileId":"em-ext"}}`,
		`{"id":"g","type":"image","fileId":null}`,
		`{"id":"h","type":"image","fileId":["x"]}`,
		`{"id":"i","type":"image","fileId":"estranho","isDeleted":"true"}`,
		`["fileId"]`, `"fileId"`, `null`))
	want := []string{"em-ext", "em-outro-tipo", "estranho", "no-modelo", "vivo"}
	if ids := slices.Sorted(maps.Keys(got)); !slices.Equal(ids, want) {
		t.Errorf("LiveFiles = %q, want %q", ids, want)
	}
}
