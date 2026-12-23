package scene

import (
	"bytes"
	"encoding/json"
	"errors"
	"strconv"
)

// Merge trusts element versions to decide who wins, so what a client sends is
// checked before it gets there: a stored element must always be beatable by the
// next honest edit.
const (
	// MaxVersion is the largest version accepted: the largest integer a browser
	// number holds exactly. Above it a client can no longer add one.
	MaxVersion = 1<<53 - 1
	// MaxVersionJump is how far above the stored version of the same element (zero
	// for a new one) an incoming version may be. The editor adds one per change, a
	// few dozen per second while something is dragged, and saves about a second
	// after the last change; a client that worked offline sends the whole gap at
	// once. 2^20 covers hours of uninterrupted dragging of a single element, and
	// still leaves 2^33 saves before one element could run out of versions.
	MaxVersionJump = 1 << 20
	// MaxAppStateBytes bounds the canvas state stored with a drawing. The editor
	// sends four keys; an imported file brings a few KB.
	MaxAppStateBytes = 64 << 10
)

// ErrInvalidElement is an element refused for its version fields.
var ErrInvalidElement = errors.New("element version out of range")

// ErrInvalidAppState is a canvas state that is too large or is not an object.
var ErrInvalidAppState = errors.New("appState must be a JSON object of at most 64 KiB")

// integer reads a JSON integer literal within ±MaxVersion. Absent and null are zero,
// as they are for Merge. Fractions, exponents and strings are refused: a browser
// writes an exact integer as plain digits.
func integer(raw json.RawMessage) (int64, bool) {
	raw = bytes.TrimSpace(raw)
	if len(raw) == 0 || string(raw) == "null" {
		return 0, true
	}
	if len(raw) > 17 {
		return 0, false
	}
	n, err := strconv.ParseInt(string(raw), 10, 64)
	if err != nil || n > MaxVersion || n < -MaxVersion {
		return 0, false
	}
	return n, true
}

// version reads the version of an element in either shape and reports whether its
// version fields are acceptable. What is not a JSON object is not judged here:
// Merge already leaves it out.
func version(raw json.RawMessage) (int64, bool) {
	var e struct {
		Version      json.RawMessage `json:"version"`
		Nonce        json.RawMessage `json:"nonce"`
		VersionNonce json.RawMessage `json:"versionNonce"`
	}
	if json.Unmarshal(raw, &e) != nil {
		return 0, true
	}
	v, ok := integer(e.Version)
	if !ok || v < 0 {
		return 0, false
	}
	if _, ok := integer(e.Nonce); !ok {
		return 0, false
	}
	if _, ok := integer(e.VersionNonce); !ok {
		return 0, false
	}
	return v, true
}

// admits reports whether an incoming element may replace a stored one at version
// base (zero when there is none).
func admits(raw json.RawMessage, base int64) bool {
	v, ok := version(raw)
	if !ok {
		return false
	}
	if base < 0 {
		base = 0
	}
	return v <= base || v-base <= MaxVersionJump
}

// CheckNew validates the elements of a drawing that is being created: there is no
// stored version, so each one counts from zero.
func CheckNew(elements []json.RawMessage) error {
	for _, raw := range elements {
		if !admits(raw, 0) {
			return ErrInvalidElement
		}
	}
	return nil
}

// ValidVersions reports whether the version fields of an element are within range.
// It does not know the stored version, so it cannot judge the jump: this is the
// check for a live message, which is relayed without reading the drawing.
func ValidVersions(raw json.RawMessage) bool {
	_, ok := version(raw)
	return ok
}

// CheckAppState validates the canvas state a client sends. Empty means "not sent".
func CheckAppState(raw json.RawMessage) error {
	if len(raw) == 0 {
		return nil
	}
	if len(raw) > MaxAppStateBytes || asObject(raw) == nil {
		return ErrInvalidAppState
	}
	return nil
}
