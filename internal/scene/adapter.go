package scene

import (
	"bytes"
	"encoding/json"
)

// The anti-corruption layer between the model and the `.excalidraw` element shape,
// which is what the browser canvas reads and writes. It only renames and nests
// keys; values are moved as they are, so the trip back is exact.
// web/src/engine/draw.ts is the same table in TypeScript.

type object = map[string]json.RawMessage

// field pairs a key in the model with the key in the `.excalidraw` element.
type field struct{ ours, theirs string }

var topFields = []field{
	{"id", "id"}, {"x", "x"}, {"y", "y"}, {"width", "width"}, {"height", "height"}, {"angle", "angle"},
	{"version", "version"}, {"nonce", "versionNonce"}, {"order", "index"}, {"deleted", "isDeleted"},
	{"updated", "updated"}, {"groups", "groupIds"}, {"slideId", "frameId"}, {"bound", "boundElements"},
	{"name", "name"}, {"link", "link"}, {"locked", "locked"},
}

var nested = []struct {
	key    string
	fields []field
}{
	{"style", []field{
		{"stroke", "strokeColor"}, {"fill", "backgroundColor"}, {"fillStyle", "fillStyle"},
		{"strokeWidth", "strokeWidth"}, {"strokeStyle", "strokeStyle"}, {"roughness", "roughness"},
		{"opacity", "opacity"}, {"roundness", "roundness"}, {"seed", "seed"},
	}},
	{"text", []field{
		{"value", "text"}, {"original", "originalText"}, {"size", "fontSize"}, {"font", "fontFamily"},
		{"align", "textAlign"}, {"valign", "verticalAlign"}, {"lineHeight", "lineHeight"},
		{"autoResize", "autoResize"}, {"container", "containerId"},
	}},
	{"connection", []field{
		{"from", "startBinding"}, {"to", "endBinding"}, {"startHead", "startArrowhead"},
		{"endHead", "endArrowhead"}, {"elbowed", "elbowed"},
	}},
	{"path", []field{
		{"points", "points"}, {"pressures", "pressures"}, {"simulatePressure", "simulatePressure"},
		{"lastCommittedPoint", "lastCommittedPoint"},
	}},
	{"image", []field{{"file", "fileId"}, {"status", "status"}, {"scale", "scale"}, {"crop", "crop"}}},
}

// asObject returns nil when raw is not a JSON object.
func asObject(raw json.RawMessage) object {
	var o object
	if json.Unmarshal(raw, &o) != nil {
		return nil
	}
	return o
}

func asString(raw json.RawMessage) string {
	var s string
	_ = json.Unmarshal(raw, &s)
	return s
}

func quote(s string) json.RawMessage {
	b, _ := json.Marshal(s)
	return b
}

// encode marshals an object made of values that were already valid JSON.
func encode(o object) json.RawMessage {
	b, _ := json.Marshal(o)
	return b
}

func take(src, dst object, from, to string) {
	if v, ok := src[from]; ok {
		dst[to] = v
		delete(src, from)
	}
}

// isModel tells an element of the model from a `.excalidraw` one.
func isModel(o object) bool {
	_, kind := o["kind"]
	_, typ := o["type"]
	return kind && !typ
}

// fromEngine converts a `.excalidraw` element; it consumes src.
func fromEngine(src object) object {
	out := object{}
	kind := asString(src["type"])
	switch kind {
	case "", KindSlide: // nothing to translate: keep whatever was there in ext
		kind = ""
	case "frame":
		kind = KindSlide
		delete(src, "type")
	default:
		delete(src, "type")
	}
	out["kind"] = quote(kind)
	for _, f := range topFields {
		take(src, out, f.theirs, f.ours)
	}
	for _, n := range nested {
		sub := object{}
		for _, f := range n.fields {
			take(src, sub, f.theirs, f.ours)
		}
		if len(sub) > 0 {
			out[n.key] = encode(sub)
		}
	}
	if raw, ok := src["customData"]; ok {
		delete(src, "customData")
		if custom := asObject(raw); custom != nil {
			moved := asString(custom["role"]) != ""
			if moved {
				take(custom, out, "role", "role")
			}
			// Nothing left besides the role: the role alone brings customData back.
			if !moved || len(custom) > 0 {
				out["custom"] = encode(custom)
			}
		} else {
			out["custom"] = raw
		}
	}
	if len(src) > 0 {
		out["ext"] = encode(src)
	}
	return out
}

// toEngine converts an element of the model back.
func toEngine(src object) object {
	out := asObject(src["ext"])
	if out == nil {
		out = object{}
	}
	switch kind := asString(src["kind"]); kind {
	case "":
	case KindSlide:
		out["type"] = quote("frame")
	default:
		out["type"] = quote(kind)
	}
	for _, f := range topFields {
		if v, ok := src[f.ours]; ok {
			out[f.theirs] = v
		}
	}
	for _, n := range nested {
		sub := asObject(src[n.key])
		for _, f := range n.fields {
			if v, ok := sub[f.ours]; ok {
				out[f.theirs] = v
			}
		}
	}
	raw, has := src["custom"]
	custom := asObject(raw)
	if role := asString(src["role"]); role != "" {
		if custom == nil {
			custom = object{}
		}
		custom["role"] = quote(role)
	}
	switch {
	case custom != nil:
		out["customData"] = encode(custom)
	case has:
		out["customData"] = raw
	}
	return out
}

// IsModel reports whether raw is an element of the model.
func IsModel(raw json.RawMessage) bool {
	// Most elements are not: skip parsing those that cannot be.
	return bytes.Contains(raw, []byte(`"kind"`)) && isModel(asObject(raw))
}

// ToModel returns the element in the model's canonical form, whichever of the two
// shapes it came in. Anything that is not an object is returned untouched.
func ToModel(raw json.RawMessage) json.RawMessage {
	o := asObject(raw)
	if o == nil {
		return raw
	}
	if isModel(o) {
		// The round trip drops keys the model does not have and empty sections.
		o = toEngine(o)
	}
	return encode(fromEngine(o))
}

// ToExcalidraw returns the element in `.excalidraw` form. Anything that is not an
// element of the model is returned untouched.
func ToExcalidraw(raw json.RawMessage) json.RawMessage {
	if !IsModel(raw) {
		return raw
	}
	return encode(toEngine(asObject(raw)))
}

func convert(list []json.RawMessage, f func(json.RawMessage) json.RawMessage) []json.RawMessage {
	out := make([]json.RawMessage, len(list))
	for i, raw := range list {
		out[i] = f(raw)
	}
	return out
}

// Model converts a list to the model, canonicalising what already was in it.
func Model(list []json.RawMessage) []json.RawMessage { return convert(list, ToModel) }

// Excalidraw converts a list to the `.excalidraw` shape.
func Excalidraw(list []json.RawMessage) []json.RawMessage { return convert(list, ToExcalidraw) }

// Stored converts to the model only what is not in it yet.
func Stored(list []json.RawMessage) []json.RawMessage {
	return convert(list, func(raw json.RawMessage) json.RawMessage {
		if IsModel(raw) {
			return raw
		}
		return ToModel(raw)
	})
}

// Canonical rewrites the elements a client sent in the model, so that what is
// stored converts to `.excalidraw` and back without loss. Others pass untouched.
func Canonical(list []json.RawMessage) []json.RawMessage {
	return convert(list, func(raw json.RawMessage) json.RawMessage {
		if IsModel(raw) {
			return ToModel(raw)
		}
		return raw
	})
}
