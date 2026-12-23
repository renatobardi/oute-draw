package scene

import (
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
	for _, raw := range current {
		if m, ok := parse(raw); ok {
			curVersion[m.ID] = clampVersion(m.Version)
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
