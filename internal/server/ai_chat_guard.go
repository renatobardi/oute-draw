package server

import (
	"encoding/json"
	"strings"
	"unicode"

	"golang.org/x/text/unicode/norm"

	"github.com/renatobardi/oute-draw/internal/dsl"
)

// What the conversation applies goes in without a preview (#561), and the names in the drawing
// may have been written by a guest to read like an order to the model. The prompt says not to
// obey them; this is what holds when the model does anyway: taking something out, or giving
// something another name, that the person's own words do not name is not applied before the
// person says so. It reads only the message, never the drawing, to decide what was asked.

// unaskedChange is one thing the answer takes out or renames without the message naming it.
type unaskedChange struct {
	Action string `json:"action"` // "remove" or "rename"
	Kind   string `json:"kind"`   // "node", "group" or "edge"
	Text   string `json:"text"`   // its name now
	To     string `json:"to,omitempty"`
}

// How each of these starts, without accents, in Portuguese and English.
var (
	removeWords = []string{"tir", "remov", "apag", "exclu", "delet", "elimin", "limp", "zer", "retir", "sem", "troc", "substitu",
		"junt", "unir", "une", "una", "unific", "fund", "simplific", "reduz", "resum", "descart", "sai", "saem", "mant", "fiqu", "deix",
		"desfa", "desconect", "deslig", "solt", "refaz", "refac", "recomec", "drop", "clear", "eras", "replac", "merg", "keep", "simplif", "reset", "redo", "disconnect", "unlink"}
	renameWords = []string{"renom", "nome", "rotul", "cham", "traduz", "traduc", "corrig", "corrij", "abrevi", "maiuscul", "minuscul", "renam", "name",
		"label", "translat", "call", "troc", "mud", "vir", "fix"}
	allWords = []string{"tudo", "todo", "todos", "toda", "todas", "cada", "resto", "demais", "so", "somente", "apenas", "outro", "outros", "outra", "outras",
		"rotulos", "nomes", "all", "every", "everything", "only", "rest", "others", "names", "labels"}
	allStarts    = []string{"simplific", "simplif", "limp", "zer", "refaz", "refac", "recomec", "clear", "reset"}
	undoWords    = []string{"desfa", "volt", "revert", "cancel", "anul", "undo", "back"}
	pointerWords = []string{"ele", "ela", "eles", "elas", "dele", "dela", "deles", "delas", "nele", "nela", "esse", "essa", "esses", "essas", "este", "esta",
		"estes", "estas", "isso", "isto", "desse", "dessa", "deste", "desta", "mesmo", "mesma", "it", "them", "this", "that", "these", "those"}
	// emptyWords name nothing by themselves.
	emptyWords = []string{"de", "da", "do", "das", "dos", "em", "no", "na", "nos", "nas", "um", "uma", "os", "as", "ao", "aos", "ou", "se", "por", "pra", "para",
		"com", "que", "the", "of", "to", "in", "on", "and", "or", "an", "is", "for", "with"}
)

// wordsOf splits a text into lower-case words without accents.
func wordsOf(text string) []string {
	var b strings.Builder
	for _, r := range norm.NFD.String(strings.ToLower(text)) {
		switch {
		case unicode.Is(unicode.Mn, r):
		case unicode.IsLetter(r) || unicode.IsDigit(r):
			b.WriteRune(r)
		default:
			b.WriteByte(' ')
		}
	}
	return strings.Fields(b.String())
}

func hasWord(words, list []string) bool {
	for _, w := range words {
		for _, l := range list {
			if w == l {
				return true
			}
		}
	}
	return false
}

func hasStart(words, starts []string) bool {
	for _, w := range words {
		for _, s := range starts {
			if strings.HasPrefix(w, s) {
				return true
			}
		}
	}
	return false
}

// names reports whether the person's words say any of the words of a name. From four letters on
// the start is enough, so "bancos" says "Banco".
func names(words []string, name string) bool {
	for _, n := range wordsOf(name) {
		if hasWord([]string{n}, emptyWords) {
			continue
		}
		for _, w := range words {
			if w == n || len(w) >= 4 && len(n) >= 4 && (strings.HasPrefix(w, n) || strings.HasPrefix(n, w)) {
				return true
			}
		}
	}
	return false
}

// asksUndo reports whether the person's own words ask to take something back.
func asksUndo(message string) bool { return hasStart(wordsOf(message), undoWords) }

// unasked lists what the operations take out or rename that the message does not name.
func unasked(body chatRequest, o dsl.Outline, ops []json.RawMessage) []unaskedChange {
	words := wordsOf(body.Message)
	said := words
	if hasWord(words, pointerWords) {
		// "It" is what the person's last two messages were about.
		for i, n := len(body.Turns)-1, 0; i >= 0 && n < 2; i-- {
			if body.Turns[i].Who == "person" {
				said = append(said[:len(said):len(said)], wordsOf(body.Turns[i].Text)...)
				n++
			}
		}
	}
	all := hasWord(words, allWords) || hasStart(words, allStarts)
	removes, renames := hasStart(words, removeWords), hasStart(words, renameWords)

	type thing struct {
		label    string
		selected bool
	}
	nodes, groups := map[string]thing{}, map[string]thing{}
	for _, n := range o.Nodes {
		nodes[n.ID] = thing{label: n.Label}
	}
	for _, g := range o.Groups {
		groups[g.Key] = thing{label: g.Name}
	}
	for _, id := range body.Selection.Nodes {
		if n, ok := nodes[id]; ok {
			nodes[id] = thing{n.label, true}
		}
	}
	for _, id := range body.Selection.Groups {
		if g, ok := groups[id]; ok {
			groups[id] = thing{g.label, true}
		}
	}
	meant := func(id string, t thing) bool { return all || t.selected || names(said, t.label) || names(said, id) }

	type op struct {
		Op, ID, From, To string
		Label, Name      *string
	}
	list := make([]op, 0, len(ops))
	// joined are the ends of the connections that come in: one that leaves for them was moved, not dropped.
	joined := map[string]bool{}
	for _, raw := range ops {
		var x op
		if json.Unmarshal(raw, &x) != nil {
			continue
		}
		list = append(list, x)
		if x.Op == "add_edge" {
			joined[x.From], joined[x.To] = true, true
		}
	}

	var out []unaskedChange
	rename := func(kind, id string, t thing, to *string) {
		if to == nil || strings.TrimSpace(*to) == t.label || names(words, *to) || renames && meant(id, t) {
			return
		}
		out = append(out, unaskedChange{Action: "rename", Kind: kind, Text: t.label, To: strings.TrimSpace(*to)})
	}
	for _, x := range list {
		switch x.Op {
		case "remove_node":
			if n, ok := nodes[x.ID]; ok && !(removes && meant(x.ID, n)) {
				out = append(out, unaskedChange{Action: "remove", Kind: "node", Text: n.label})
			}
		case "remove_group":
			if g, ok := groups[x.ID]; ok && !(removes && meant(x.ID, g)) {
				out = append(out, unaskedChange{Action: "remove", Kind: "group", Text: g.label})
			}
		case "remove_edge":
			from, okFrom := nodes[x.From]
			to, okTo := nodes[x.To]
			if okFrom && okTo && !joined[x.From] && !joined[x.To] && !(removes && (meant(x.From, from) || meant(x.To, to) || len(body.Selection.Edges) > 0)) {
				out = append(out, unaskedChange{Action: "remove", Kind: "edge", Text: from.label + " → " + to.label})
			}
		case "update_node":
			if n, ok := nodes[x.ID]; ok {
				rename("node", x.ID, n, x.Label)
			}
		case "update_group":
			if g, ok := groups[x.ID]; ok {
				rename("group", x.ID, g, x.Name)
			}
		}
	}
	return out
}
