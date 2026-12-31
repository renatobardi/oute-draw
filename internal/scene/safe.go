package scene

import (
	"encoding/json"
	"regexp"
)

// What a drawing may hold. The canvas library draws more element types than the app
// uses, some of which load other pages or run markup; anyone who can write to a
// drawing, a guest with an edit link included, chooses the type. So the server keeps a
// closed list, and applies it to what it stores, serves and relays.
// web/src/engine/safe.ts is the same list for the browser.

// ElementTypes are the element types of a drawing, in `.excalidraw` names ("frame" is
// the model's slide).
var ElementTypes = map[string]bool{
	"rectangle": true, "ellipse": true, "diamond": true, "arrow": true, "line": true,
	"freedraw": true, "text": true, "image": true, "frame": true,
}

// customKeys are the keys of an element's customData the app reads: the role of a
// node, the diagram code it came from, its icon, what a draw.io import keeps and the
// stroke and fill set by hand.
var customKeys = map[string]bool{"role": true, "dsl": true, "icon": true, "drawio": true, "byHand": true}

// handValues are what byHand may say: the stroke and fill styles of the canvas.
var handValues = map[string]map[string]bool{
	"strokeStyle": {"solid": true, "dashed": true, "dotted": true},
	"fillStyle":   {"solid": true, "hachure": true, "cross-hatch": true, "zigzag": true},
}

// maxByHandBytes is well above the longest note the app writes; a longer one is
// dropped without being read.
const maxByHandBytes = 256

// safeByHand keeps of byHand only the values of handValues. out is nil when nothing is
// left.
func safeByHand(raw json.RawMessage) (out json.RawMessage, changed bool) {
	if len(raw) > maxByHandBytes {
		return nil, true
	}
	note := asObject(raw)
	n := len(note)
	for k, v := range note {
		var s string
		if json.Unmarshal(v, &s) != nil || !handValues[k][s] {
			delete(note, k)
		}
	}
	switch {
	case len(note) == 0:
		return nil, true
	case len(note) < n:
		return encode(note), true
	}
	return raw, false
}

// MaxLinkBytes bounds the link of an element.
const MaxLinkBytes = 2048

// linkRe is an absolute http, https or mailto address. The two slashes are required,
// so that no browser reads the address as relative to the page that shows it, and
// nothing a browser would strip (spaces, control characters) or read as a slash is
// accepted.
var linkRe = regexp.MustCompile(`^(?i:https?://|mailto:)[^\x00-\x20\x7f\\]+$`)

// ValidLink reports whether link may be the link of an element.
func ValidLink(link string) bool {
	return len(link) <= MaxLinkBytes && linkRe.MatchString(link)
}

// safeEngine applies the rules to an element in the `.excalidraw` shape, in place.
// keep is false when the element has to be left out; changed tells that o was edited.
//
// A type outside the list drops the element. An element without a type is kept: no
// canvas draws it, and the stored tombstones of old drawings may lack one. customData
// loses the keys the app does not use (and byHand what is not a stroke or a fill), and
// a link that is not an absolute http, https or mailto address becomes null; neither is
// a reason to lose the element.
func safeEngine(o object) (keep, changed bool) {
	if raw, ok := o["type"]; ok {
		var t string
		if json.Unmarshal(raw, &t) != nil || !ElementTypes[t] {
			return false, false
		}
	}
	if raw, ok := o["customData"]; ok && string(raw) != "null" {
		custom := asObject(raw)
		if custom == nil {
			delete(o, "customData")
			changed = true
		} else {
			n := len(custom)
			for k := range custom {
				if !customKeys[k] {
					delete(custom, k)
				}
			}
			edited := len(custom) != n
			if note, has := custom["byHand"]; has {
				out, cut := safeByHand(note)
				switch {
				case out == nil:
					delete(custom, "byHand")
				case cut:
					custom["byHand"] = out
				}
				edited = edited || cut
			}
			if edited {
				o["customData"] = encode(custom)
				changed = true
			}
		}
	}
	if raw, ok := o["link"]; ok && string(raw) != "null" {
		var link string
		if json.Unmarshal(raw, &link) != nil || !ValidLink(link) {
			o["link"] = json.RawMessage("null")
			changed = true
		}
	}
	return true, changed
}

// safe applies the rules to one element in either shape. An element that needed no
// change is returned as it came (changed is false); what is not a JSON object is not
// an element and is left to Merge, which skips it.
func safe(raw json.RawMessage, toExcalidraw bool) (el json.RawMessage, keep, changed bool) {
	o := asObject(raw)
	if o == nil {
		return raw, true, false
	}
	model := isModel(o)
	if model {
		// The model can carry anything in ext and custom: judge what it turns into.
		o = toEngine(o)
	}
	keep, changed = safeEngine(o)
	switch {
	case !keep:
		return nil, false, true
	case model && toExcalidraw:
		return encode(o), true, changed
	case !changed:
		return raw, true, false
	case model:
		return encode(fromEngine(o)), true, true
	}
	return encode(o), true, true
}

func safeList(list []json.RawMessage, toExcalidraw bool) (out []json.RawMessage, dropped int, changed bool) {
	out = make([]json.RawMessage, 0, len(list))
	for _, raw := range list {
		el, keep, edited := safe(raw, toExcalidraw)
		changed = changed || edited
		if keep {
			out = append(out, el)
		}
	}
	return out, len(list) - len(out), changed
}

// Safe returns the elements a drawing may hold, each in the shape it came in, and how
// many were left out for their type; changed tells that the list is not what came. It
// is applied to everything a client sends.
func Safe(list []json.RawMessage) (kept []json.RawMessage, dropped int, changed bool) {
	return safeList(list, false)
}

// Served converts stored elements to the `.excalidraw` shape, as Excalidraw does, and
// applies the same rules: whatever was stored before them is never handed out.
func Served(list []json.RawMessage) []json.RawMessage {
	out, _, _ := safeList(list, true)
	return out
}
