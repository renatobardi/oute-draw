// Package scene holds the drawing model and the server-side knowledge about its
// elements: enough to merge concurrent saves and to index text, never to render.
package scene

import (
	"bytes"
	"encoding/json"
	"sort"
	"strings"
)

// meta is the subset of an element the server reads. It is read straight from
// either shape, so that merging never pays for a conversion.
type meta struct {
	ID      string
	Version int64
	Nonce   int64
	Order   *string
	Deleted bool
	Text    string
	Name    *string
}

func parse(raw json.RawMessage) (meta, bool) {
	var e struct {
		ID      string  `json:"id"`
		Version int64   `json:"version"`
		Name    *string `json:"name"`
		// The model.
		Kind    *string `json:"kind"`
		Nonce   int64   `json:"nonce"`
		Order   *string `json:"order"`
		Deleted bool    `json:"deleted"`
		// `.excalidraw`.
		Type         *json.RawMessage `json:"type"`
		VersionNonce int64            `json:"versionNonce"`
		Index        *string          `json:"index"`
		IsDeleted    bool             `json:"isDeleted"`
		// A section in the model, the string itself in `.excalidraw`.
		Text json.RawMessage `json:"text"`
	}
	if err := json.Unmarshal(raw, &e); err != nil || e.ID == "" {
		return meta{}, false
	}
	m := meta{ID: e.ID, Version: e.Version, Name: e.Name}
	if e.Kind != nil && e.Type == nil {
		var t struct {
			Value string `json:"value"`
		}
		_ = json.Unmarshal(e.Text, &t)
		m.Nonce, m.Order, m.Deleted, m.Text = e.Nonce, e.Order, e.Deleted, t.Value
	} else {
		m.Nonce, m.Order, m.Deleted, m.Text = e.VersionNonce, e.Index, e.IsDeleted, asString(e.Text)
	}
	return m, true
}

// Merge reconciles an incoming element list into the stored one. Per element the
// higher version wins and, on a tie, the lower nonce: the same rule the editor
// applies between collaborators, so every client and the server converge.
// Deleted elements stay as tombstones, otherwise a stale client would resurrect them.
// It reports whether the stored list changed. Each element is kept as it came.
//
// Merge is for element lists the server made itself. What a client sent goes
// through MergeChecked.
func Merge(stored, incoming []json.RawMessage) ([]json.RawMessage, bool) {
	out, changed, _ := merge(stored, incoming, false)
	return out, changed
}

// MergeChecked is Merge for elements a client sent. An incoming element whose
// version fields are out of range, or too far above the stored version of the same
// element, is left out and counted in rejected; the rest of the list is merged.
//
// Only the offending element is dropped, not the whole save: a collaborator may
// hold such an element without having made it (it can arrive in a live message),
// and refusing everything would stop that person from saving their own work.
func MergeChecked(stored, incoming []json.RawMessage) (merged []json.RawMessage, changed bool, rejected int) {
	return merge(stored, incoming, true)
}

func merge(stored, incoming []json.RawMessage, check bool) ([]json.RawMessage, bool, int) {
	type entry struct {
		raw  json.RawMessage
		meta meta
		pos  int
		// base is the version the element had before this merge, zero when new. The
		// jump is measured from it, so repeating an id in one list does not add up.
		base int64
	}
	byID := make(map[string]*entry, len(stored)+len(incoming))
	order := make([]*entry, 0, len(stored)+len(incoming))
	for _, raw := range stored {
		m, ok := parse(raw)
		if !ok {
			continue
		}
		if _, dup := byID[m.ID]; dup {
			continue
		}
		e := &entry{raw: raw, meta: m, pos: len(order), base: m.Version}
		byID[m.ID] = e
		order = append(order, e)
	}
	changed, rejected := false, 0
	for _, raw := range incoming {
		m, ok := parse(raw)
		if !ok {
			// A version that does not even fit the parser is refused like any other.
			if check && !ValidVersions(raw) {
				rejected++
			}
			continue
		}
		cur, exists := byID[m.ID]
		if check {
			base := int64(0)
			if exists {
				base = cur.base
			}
			if !admits(raw, base) {
				rejected++
				continue
			}
		}
		if !exists {
			e := &entry{raw: raw, meta: m, pos: len(order)}
			byID[m.ID] = e
			order = append(order, e)
			changed = true
			continue
		}
		if m.Version > cur.meta.Version ||
			(m.Version == cur.meta.Version && m.Nonce < cur.meta.Nonce) {
			cur.raw, cur.meta = raw, m
			changed = true
		}
	}
	// Z-order is the fractional index; elements without one keep arrival order.
	sort.SliceStable(order, func(i, j int) bool {
		a, b := order[i].meta.Order, order[j].meta.Order
		if a == nil || b == nil || *a == *b {
			return order[i].pos < order[j].pos
		}
		return *a < *b
	})
	out := make([]json.RawMessage, len(order))
	for i, e := range order {
		out[i] = e.raw
	}
	return out, changed, rejected
}

// Text returns the searchable text of a scene: text elements and slide names.
func Text(elements []json.RawMessage) string {
	var b strings.Builder
	for _, raw := range elements {
		m, ok := parse(raw)
		if !ok || m.Deleted {
			continue
		}
		s := m.Text
		if s == "" && m.Name != nil {
			s = *m.Name
		}
		if s = strings.TrimSpace(s); s != "" {
			b.WriteString(s)
			b.WriteByte('\n')
		}
	}
	return b.String()
}

// LiveFiles returns the ids of the images the elements that are not tombstones use.
func LiveFiles(elements []json.RawMessage) map[string]bool {
	out := map[string]bool{}
	for _, raw := range elements {
		// Most elements use none: skip parsing those that cannot.
		if !bytes.Contains(raw, []byte(`"fileId"`)) && !bytes.Contains(raw, []byte(`"file"`)) {
			continue
		}
		o := asObject(raw)
		if isModel(o) {
			o = toEngine(o)
		}
		if id := asString(o["fileId"]); id != "" && string(o["isDeleted"]) != "true" {
			out[id] = true
		}
	}
	return out
}

// Live counts the elements that are not tombstones.
func Live(elements []json.RawMessage) int {
	n := 0
	for _, raw := range elements {
		if m, ok := parse(raw); ok && !m.Deleted {
			n++
		}
	}
	return n
}
