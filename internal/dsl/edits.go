package dsl

import (
	"encoding/json"
	"errors"
	"strings"
)

// Edit replaces one passage of a text: the code of a drawing (apply_diff), or the Markdown
// of its document (edit_document).
type Edit struct {
	// Old is a passage of the text as it is, which has to be in it exactly once.
	Old string `json:"old"`
	// New goes in its place; empty takes it out.
	New string `json:"new"`
}

// EditRefusal is the edit of a list that did not hold, the first of them, and why.
type EditRefusal struct {
	// Edit counts from 1.
	Edit int `json:"edit"`
	// Empty: its old is empty.
	Empty bool `json:"empty,omitempty"`
	// Count is how many times its old is in the text, when not once: none, or more than one.
	Count int `json:"count"`
	// TooLarge: with it the text passed the limit.
	TooLarge bool `json:"tooLarge,omitempty"`
}

func (e *EditRefusal) Error() string { return "an edit did not hold" }

// Occurrences counts the places of text where old starts, those that overlap too: "ana" is
// twice in "banana". The count of one, which is the edit that holds, is two searches; counting
// the others is Knuth–Morris–Pratt, linear however repetitive the text is.
func Occurrences(text, old string) int {
	first := strings.Index(text, old)
	switch {
	case first < 0:
		return 0
	case !strings.Contains(text[first+1:], old):
		return 1
	}
	// back[i] is how much of old is still matched after its first i+1 bytes stop matching.
	back := make([]int32, len(old))
	for i, k := 1, int32(0); i < len(old); i++ {
		for k > 0 && old[i] != old[k] {
			k = back[k-1]
		}
		if old[i] == old[k] {
			k++
		}
		back[i] = k
	}
	n, k := 0, int32(0)
	for i := first; i < len(text); i++ {
		for k > 0 && text[i] != old[k] {
			k = back[k-1]
		}
		if text[i] == old[k] {
			k++
		}
		if int(k) == len(old) {
			n++
			k = back[k-1]
		}
	}
	return n
}

// ReplaceOnce makes the edits on text, in order: each old occurs exactly once in it as it is
// then. The first that does not hold comes back as an *EditRefusal, and so does the one that
// takes the text over limit bytes.
func ReplaceOnce(text string, edits []Edit, limit int) (string, error) {
	for i, e := range edits {
		if e.Old == "" {
			return "", &EditRefusal{Edit: i + 1, Empty: true}
		}
		if n := Occurrences(text, e.Old); n != 1 {
			return "", &EditRefusal{Edit: i + 1, Count: n}
		}
		text = strings.Replace(text, e.Old, e.New, 1)
		if len(text) > limit {
			return "", &EditRefusal{Edit: i + 1, Count: 1, TooLarge: true}
		}
	}
	return text, nil
}

// replaceForScript is ReplaceOnce for the script that edits a document (drawEditDocument), in
// the words it passes on: the text that results, or why there is none. edits is the list as
// EditDocument wrote it, and limit bounds the text on the way; at the end it is bounded by
// what a write takes.
func replaceForScript(text, edits string, limit int) map[string]any {
	if strings.TrimSpace(text) == "" {
		return map[string]any{"empty": true}
	}
	var list []Edit
	if err := json.Unmarshal([]byte(edits), &list); err != nil {
		panic(err) // only EditDocument writes it
	}
	out, err := ReplaceOnce(text, list, limit)
	var refused *EditRefusal
	switch {
	case errors.As(err, &refused):
		return map[string]any{"refused": map[string]any{"edit": refused.Edit, "empty": refused.Empty, "count": refused.Count, "tooLarge": refused.TooLarge}}
	case len(out) > MaxMarkdown:
		return map[string]any{"over": true}
	}
	return map[string]any{"text": out}
}
