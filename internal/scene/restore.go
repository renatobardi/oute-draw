package scene

import (
	"bytes"
	"crypto/rand"
	"encoding/binary"
	"encoding/json"
)

func nonce() int64 {
	var b [4]byte
	_, _ = rand.Read(b[:])
	return int64(binary.BigEndian.Uint32(b[:]) >> 1)
}

// clampVersion brings a version into the range where one can still be added.
func clampVersion(v int64) int64 {
	return min(max(v, 0), MaxVersion-1)
}

// asVersion reads a decoded JSON number as a version, clamped the same way. The
// comparison comes before the conversion: a float outside int64 has no defined one.
func asVersion(v any) int64 {
	f, ok := v.(float64)
	if !ok || !(f > 0) {
		return 0
	}
	if f >= MaxVersion-1 {
		return MaxVersion - 1
	}
	return int64(f)
}

// RestoreTo returns the element list that makes every client converge on snapshot.
// A plain overwrite would lose to Merge, so each restored element gets a version
// above the current one, and current elements missing from the snapshot become
// tombstones with a bumped version. Each element keeps the shape it came in.
// No version leaves the accepted range, whatever the snapshot or the current list
// hold: at the top of the range the bump saturates instead of overflowing.
func RestoreTo(current, snapshot []json.RawMessage) []json.RawMessage {
	curVersion := map[string]int64{}
	curTurns := map[string][2]int64{}
	for _, raw := range current {
		if m, ok := parse(raw); ok {
			curVersion[m.ID] = clampVersion(m.Version)
			// Only an element whose text holds `"turns"` is read again: a long stroke or an image without the word pays a
			// scan, not a second decode. The filter is on the text, not on the field: an element that quotes the word
			// anywhere pays the whole second decode, and one that writes the key escaped (`\u0074urns`) is not seen. Only a
			// client outside the app writes it so, and it can write any turn it likes.
			var el map[string]any
			if bytes.Contains(raw, []byte(`"turns"`)) && json.Unmarshal(raw, &el) == nil {
				if turns, ok := turnsOf(el); ok {
					curTurns[m.ID] = turns
				}
			}
		}
	}
	inSnapshot := map[string]bool{}
	out := make([]json.RawMessage, 0, len(snapshot)+len(current))
	bump := func(raw json.RawMessage, deleted *bool) (json.RawMessage, string) {
		var el map[string]any
		if err := json.Unmarshal(raw, &el); err != nil {
			return nil, ""
		}
		id, _ := el["id"].(string)
		if id == "" {
			return nil, ""
		}
		v := asVersion(el["version"])
		if cv := curVersion[id]; cv > v {
			v = cv
		}
		el["version"] = v + 1
		// The turns of a message end are a record of what the pages did to the drawing, not content of the version:
		// a restored message must not come back with fewer turns than it has now, or a page would read it as a write
		// that did not see its own (web/src/engine/lifelines.ts).
		if deleted == nil {
			if cur, ok := curTurns[id]; ok {
				keepTurns(el, cur)
			}
		}
		nonceKey, deletedKey := "versionNonce", "isDeleted"
		if IsModel(raw) {
			nonceKey, deletedKey = "nonce", "deleted"
		}
		el[nonceKey] = nonce()
		if deleted != nil {
			el[deletedKey] = *deleted
		}
		b, err := json.Marshal(el)
		if err != nil {
			return nil, ""
		}
		return b, id
	}
	for _, raw := range snapshot {
		if b, id := bump(raw, nil); b != nil {
			inSnapshot[id] = true
			out = append(out, b)
		}
	}
	gone := true
	for _, raw := range current {
		m, ok := parse(raw)
		if !ok || inSnapshot[m.ID] {
			continue
		}
		if m.Deleted {
			out = append(out, raw)
			continue
		}
		if b, _ := bump(raw, &gone); b != nil {
			out = append(out, b)
		}
	}
	return out
}

// maxTurn bounds a turn counter, as in the browser: a number outside 0..maxTurn is not a count and reads as 0.
const maxTurn = 1e9

// dslOf is the dsl object in an element's customData (custom in the model shape), or nil.
func dslOf(el map[string]any) map[string]any {
	for _, key := range []string{"customData", "custom"} {
		if custom, ok := el[key].(map[string]any); ok {
			if dsl, ok := custom["dsl"].(map[string]any); ok {
				return dsl
			}
		}
	}
	return nil
}

// turnsOf reads dsl.turns, one counter per end of a sequence message; what is not an integer from 0 to maxTurn
// reads as 0. ok is false when the element has no turns array.
func turnsOf(el map[string]any) (turns [2]int64, ok bool) {
	dsl := dslOf(el)
	if dsl == nil {
		return turns, false
	}
	list, isList := dsl["turns"].([]any)
	if !isList {
		return turns, false
	}
	for i := 0; i < 2 && i < len(list); i++ {
		if f, isNum := list[i].(float64); isNum && f >= 0 && f <= maxTurn && f == float64(int64(f)) {
			turns[i] = int64(f)
		}
	}
	return turns, true
}

// keepTurns sets the turns of el to the larger of its own and cur, end by end. An element without a dsl object is
// left as it is.
func keepTurns(el map[string]any, cur [2]int64) {
	dsl := dslOf(el)
	if dsl == nil {
		return
	}
	own, _ := turnsOf(el)
	dsl["turns"] = []any{float64(max(own[0], cur[0])), float64(max(own[1], cur[1]))}
}
