package server

import (
	"fmt"
	"slices"
	"strings"
	"unicode"

	"golang.org/x/text/unicode/norm"

	"github.com/renatobardi/oute-draw/internal/dsl"
)

// What the conversation applies goes in without a preview (#561), and the names in the drawing
// may have been written by a guest to read like an order to the model, or the model may just get
// it wrong. So what takes out or changes something that exists goes in directly only when the
// WHOLE message is one of the few forms below, word by word, and the answer does nothing to the
// drawing besides what that form says. One word left over, or one effect too many, and the
// screen asks. This does not interpret Portuguese, on purpose: asking too much is a click, and
// taking out too much is a loss. What only adds goes in directly, except in answer to a question.
//
//	tira <items>                          tira tudo [menos <items>]
//	tira a ligação entre <item> e <item>
//	renomeia <item> para <name>
//	<items> é <role>                      muda [o papel de] <items> para <role>, and with "tudo"
//	agrupa <items> em <name>
//	põe <new> entre <item> e <item>       (frees only the connection between the two)
//
// An item is the whole name of a node or a group, its id, or "este" for what is selected.

// effect is one thing an answer does to the drawing, as the screen lists it.
type effect struct {
	Action string `json:"action"` // "remove", "change" or "add"
	Kind   string `json:"kind"`   // "node", "group", "edge", or "order" for the messages of a sequence
	Text   string `json:"text"`   // its name before
	Field  string `json:"field,omitempty"`
	From   string `json:"from,omitempty"`
	To     string `json:"to,omitempty"`

	raw string // To, before what does not show is taken out
	key string // "n id", "g key" or "e from>to"
	// follows: it is only what comes with another thing going out, as the connections of a node.
	follows bool
}

// wish is what a message in one of the forms asks for.
type wish struct {
	remove []string   // keys of what goes out
	field  string     // the field that changes in items
	items  []string   // keys
	value  string     // what the field becomes, as tokens
	among  *[2]string // node ids: something new goes between them
}

// tokens splits a text the way messages and names are compared: lower case, no accents, quotes
// and the marks inside a word dropped, any other sign a token by itself.
func tokens(text string) []string {
	rs := []rune(norm.NFD.String(strings.ToLower(text)))
	var out []string
	var cur strings.Builder
	flush := func() {
		if cur.Len() > 0 {
			out = append(out, cur.String())
			cur.Reset()
		}
	}
	letter := func(i int) bool {
		return i >= 0 && i < len(rs) && (unicode.IsLetter(rs[i]) || unicode.IsDigit(rs[i]) || unicode.Is(unicode.Mn, rs[i]))
	}
	for i, r := range rs {
		switch {
		case unicode.Is(unicode.Mn, r):
		case letter(i):
			cur.WriteRune(r)
		case unicode.IsSpace(r) && r != '\n', strings.ContainsRune(`"“”«»`, r), (r == '-' || r == '.' || r == '_') && letter(i-1) && letter(i+1):
			flush()
		default:
			flush()
			out = append(out, string(r))
		}
	}
	flush()
	return out
}

func words(list string) map[string]bool {
	m := map[string]bool{}
	for _, w := range strings.Fields(list) {
		m[w] = true
	}
	return m
}

var (
	takeOut = words("tira tire tirar retira retire retirar remove remova remover apaga apague apagar exclui exclua excluir deleta delete deletar")
	rename  = words("renomeia renomeie renomear")
	change  = words("muda mude mudar troca troque trocar marca marque marcar")
	gather  = words("agrupa agrupe agrupar")
	place   = words("poe por ponha coloca coloque colocar adiciona adicione adicionar bota bote inclui inclua incluir")
	becomes = words("e sao vira viram")
	article = words("o a os as um uma")
	asking  = words("explica explique explicar descreve descreva descrever mostra mostre diz diga conta conte qual quais quem como onde quando quanto quantos quantas porque")
	single  = words("este esta esse essa isto isso")
	several = words("estes estas esses essas")

	// roleWords are the roles as people write them; the value is the language's own word.
	roleWords = map[string]string{"externo": "externo", "externa": "externo", "externos": "externo", "externas": "externo", "servico": "servico", "servicos": "servico",
		"seguranca": "seguranca", "dados": "dados", "mensageria": "mensageria", "destaque": "destaque", "pessoa": "pessoa", "pessoas": "pessoa", "ia": "ia"}

	undoForms = words("desfaz desfaca desfazer desfaz_isso desfaca_isso desfazer_isso desfaz_a_ultima desfaz_a_ultima_mudanca desfaz_o_que_voce_fez desfazer_o_que_voce_fez volta volta_atras")
)

// courtesy takes the politeness and the final stop off the two ends of a message. A "?" stays,
// unless it is the one of "pode tirar o Pix?".
func courtesy(t []string) []string {
	for len(t) > 0 && (t[len(t)-1] == "." || t[len(t)-1] == "!") {
		t = t[:len(t)-1]
	}
	asked := len(t) > 0 && t[len(t)-1] == "?"
	if asked {
		t = t[:len(t)-1]
	}
	can := false
	for {
		n := len(t)
		for _, head := range [][]string{{"por", "favor"}, {"agora"}, {"pode"}, {"poderia"}, {","}} {
			if len(t) > len(head) && slices.Equal(t[:len(head)], head) {
				can = can || head[0] == "pode" || head[0] == "poderia"
				t = t[len(head):]
			}
		}
		for _, tail := range [][]string{{"por", "favor"}, {"obrigado"}, {"obrigada"}, {"agora"}, {","}} {
			if len(t) > len(tail) && slices.Equal(t[len(t)-len(tail):], tail) {
				t = t[:len(t)-len(tail)]
			}
		}
		if len(t) == n {
			break
		}
	}
	if asked && !can {
		return append(slices.Clone(t), "?")
	}
	return t
}

// asksUndo reports whether the message is, whole, one that takes back the last change.
func asksUndo(message string) bool { return undoForms[strings.Join(courtesy(tokens(message)), "_")] }

// isQuestion reports whether the message asks something: then not even what comes in goes in by itself.
func isQuestion(t []string) bool {
	if len(t) > 0 && t[0] == "me" {
		t = t[1:]
	}
	return slices.Contains(t, "?") || len(t) > 0 && asking[t[0]] || len(t) > 1 && (t[0] == "o" || t[0] == "por") && t[1] == "que"
}

// reader matches the forms against the items of one drawing.
type reader struct {
	t     []string
	items []struct {
		key    string
		tokens []string
	}
	// selected are the keys of what "este" is; nil when something else is selected too.
	selected []string
	steps    int
	// unsure: a name in the message is of two things.
	unsure bool
}

// maxSteps bounds the ways of splitting a message into names; past it, the message is in no form.
const maxSteps = 200_000

// item calls found with every way to read one item at i: its keys and where it ends. A name that
// two things have is no item, unless "grupo" or "nó" tells them apart.
func (r *reader) item(i int, found func(keys []string, end int)) {
	starts := []int{i}
	kind := map[int]string{}
	if i < len(r.t) && article[r.t[i]] {
		starts = append(starts, i+1)
		if i+1 < len(r.t) && (r.t[i+1] == "grupo" || r.t[i+1] == "no") {
			starts = append(starts, i+2)
			kind[i+2] = r.t[i+1][:1] // "g" or "n"
		}
	}
	at := map[int][]string{} // end → keys
	for _, s := range starts {
		for _, it := range r.items {
			if r.steps++; r.steps > maxSteps {
				return
			}
			end := s + len(it.tokens)
			if len(it.tokens) == 0 || end > len(r.t) || kind[s] != "" && kind[s] != it.key[:1] || !slices.Equal(r.t[s:end], it.tokens) {
				continue
			}
			if !slices.Contains(at[end], it.key) {
				at[end] = append(at[end], it.key)
			}
		}
	}
	for end, keys := range at {
		if len(keys) > 1 {
			r.unsure = true
			continue
		}
		found(keys, end)
	}
	if n := len(r.selected); i < len(r.t) && (n == 1 && single[r.t[i]] || n > 1 && several[r.t[i]]) {
		end := i + 1
		if end < len(r.t) && (r.t[end] == "aqui" || n == 2 && (r.t[end] == "dois" || r.t[end] == "duas")) {
			end++
		}
		found(r.selected, end)
	}
}

// list calls found with every way to read "<item>, <item> e <item>" at i.
func (r *reader) list(i int, before []string, found func(keys []string, end int)) {
	r.item(i, func(keys []string, end int) {
		all := append(slices.Clone(before), keys...)
		found(all, end)
		if end < len(r.t) && r.t[end] == "," {
			r.list(end+1, all, found)
		}
		if end < len(r.t) && r.t[end] == "e" {
			r.item(end+1, func(last []string, end int) { found(append(slices.Clone(all), last...), end) })
		}
	})
}

func (r *reader) is(i int, w ...string) bool {
	return i+len(w) <= len(r.t) && slices.Equal(r.t[i:i+len(w)], w)
}

// role reads the role that ends the message at i.
func (r *reader) role(i int) string {
	if i < len(r.t) && (r.t[i] == "um" || r.t[i] == "uma") {
		i++
	}
	if i != len(r.t)-1 {
		return ""
	}
	return roleWords[r.t[i]]
}

// pair calls found with every "entre <node> e <node>" that ends the message.
func (r *reader) pair(i int, found func(a, b string)) {
	if !r.is(i, "entre") {
		return
	}
	r.item(i+1, func(a []string, end int) {
		if !r.is(end, "e") {
			return
		}
		r.item(end+1, func(b []string, end int) {
			if end == len(r.t) && len(a) == 1 && len(b) == 1 && a[0][0] == 'n' && b[0][0] == 'n' && a[0] != b[0] {
				found(a[0][2:], b[0][2:])
			}
		})
	})
}

// readWish reads the message. ok is false when it is in no form, or can be read in two ways.
func readWish(t []string, sel chatSelection, o dsl.Outline) (wish, bool) {
	r := &reader{t: t}
	add := func(key, name string) {
		r.items = append(r.items, struct {
			key    string
			tokens []string
		}{key, tokens(name)})
	}
	var everything []string
	for _, n := range o.Nodes {
		everything = append(everything, "n "+n.ID)
		add("n "+n.ID, n.Label)
		add("n "+n.ID, n.ID)
	}
	for _, g := range o.Groups {
		everything = append(everything, "g "+g.Key)
		add("g "+g.Key, g.Name)
	}
	if sel.Loose == 0 && len(sel.Edges) == 0 {
		for _, k := range everything {
			if slices.Contains(sel.Nodes, k[2:]) && k[0] == 'n' || slices.Contains(sel.Groups, k[2:]) && k[0] == 'g' {
				r.selected = append(r.selected, k)
			}
		}
	}
	readings := map[string]wish{}
	got := func(w wish) {
		slices.Sort(w.remove)
		slices.Sort(w.items)
		among := ""
		if w.among != nil {
			among = strings.Join(w.among[:], ">")
		}
		readings[fmt.Sprintf("%q %q %q %q %q", w.remove, w.field, w.items, w.value, among)] = w
	}
	if len(t) == 0 {
		return wish{}, false
	}
	setRole := func(keys []string, end int) {
		if role := r.role(end); role != "" {
			got(wish{field: "role", items: keys, value: role})
		}
	}

	switch {
	case takeOut[t[0]]:
		if r.is(1, "tudo") {
			if len(t) == 2 {
				got(wish{remove: everything})
			}
			if r.is(2, "menos") || r.is(2, "exceto") || r.is(2, ",", "menos") || r.is(2, ",", "exceto") {
				from := 3
				if t[2] == "," {
					from = 4
				}
				r.list(from, nil, func(keys []string, end int) {
					if end == len(t) {
						got(wish{remove: slices.DeleteFunc(slices.Clone(everything), func(k string) bool { return keeps(o, keys, k) })})
					}
				})
			}
		}
		if r.is(1, "a", "ligacao") || r.is(1, "a", "conexao") || r.is(1, "a", "seta") {
			r.pair(3, func(a, b string) { got(wish{remove: []string{"e " + a + ">" + b, "e " + b + ">" + a}}) })
		}
		r.list(1, nil, func(keys []string, end int) {
			if end == len(t) {
				got(wish{remove: keys})
			}
		})
	case rename[t[0]]:
		r.item(1, func(keys []string, end int) {
			if len(keys) == 1 && end+1 < len(t) && (t[end] == "para" || t[end] == "pra") {
				got(wish{field: "label", items: keys, value: strings.Join(t[end+1:], " ")})
			}
		})
	case gather[t[0]]:
		r.list(1, nil, func(keys []string, end int) {
			if end+1 < len(t) && t[end] == "em" {
				got(wish{field: "group", items: keys, value: strings.Join(t[end+1:], " ")})
			}
		})
	case place[t[0]]:
		for i := 2; i < len(t); i++ {
			r.pair(i, func(a, b string) { got(wish{among: &[2]string{a, b}}) })
		}
	}
	if change[t[0]] {
		from := 1
		if r.is(1, "o", "papel") || r.is(1, "a", "cor") {
			from = 3
		}
		to := func(keys []string, end int) {
			if r.is(end, "para") || r.is(end, "pra") {
				setRole(keys, end+1)
			}
		}
		if r.is(from, "tudo") {
			to(everything, from+1)
		}
		if from == 3 && r.is(from, "de", "tudo") {
			to(everything, from+2)
		}
		if from == 1 {
			r.list(from, nil, to)
		} else if from < len(t) && slices.Contains([]string{"de", "do", "da"}, t[from]) {
			r.item(from+1, to)
		}
	}
	if r.is(0, "tudo") && len(t) > 1 && becomes[t[1]] {
		setRole(everything, 2)
	}
	r.list(0, nil, func(keys []string, end int) {
		if end < len(t) && becomes[t[end]] {
			setRole(keys, end+1)
		}
	})
	if len(readings) != 1 || r.unsure || r.steps > maxSteps {
		return wish{}, false
	}
	for _, w := range readings {
		return w, true
	}
	return wish{}, false
}

// keeps reports whether k stays when keys do: it is one of them, or is around or inside one.
func keeps(o dsl.Outline, keys []string, k string) bool {
	parent := map[string]string{}
	for _, n := range o.Nodes {
		if n.Group != nil {
			parent["n "+n.ID] = "g " + *n.Group
		}
	}
	for _, g := range o.Groups {
		if g.Parent != nil {
			parent["g "+g.Key] = "g " + *g.Parent
		}
	}
	within := func(a, b string) bool {
		for n := 0; a != "" && n < 100; a, n = parent[a], n+1 {
			if a == b {
				return true
			}
		}
		return false
	}
	return slices.ContainsFunc(keys, func(x string) bool { return within(x, k) || within(k, x) })
}

// effects compares the drawing before and after the answer: what counts is what comes out, not
// which operations did it.
func effects(a, b dsl.Outline) []effect {
	var out []effect
	add := func(e effect) {
		e.raw = e.To
		e.Text, e.From, e.To = plainWords(e.Text), plainWords(e.From), plainWords(e.To)
		out = append(out, e)
	}

	// The keys of the groups follow the order of the code: a group is found again by the names
	// from the top down, or, with another name, by having the same nodes and parent.
	pathsA, pathsB := groupPaths(a), groupPaths(b)
	pair := map[string]string{} // key in a → key in b
	taken := map[string]bool{}
	for _, g := range a.Groups {
		for _, h := range b.Groups {
			if pathsA[g.Key] == pathsB[h.Key] {
				pair[g.Key], taken[h.Key] = h.Key, true
			}
		}
	}
	members := func(o dsl.Outline, key string) string {
		var ids []string
		for _, n := range o.Nodes {
			if n.Group != nil && *n.Group == key {
				ids = append(ids, n.ID)
			}
		}
		slices.Sort(ids)
		return strings.Join(ids, " ")
	}
	for _, g := range a.Groups {
		if pair[g.Key] != "" || members(a, g.Key) == "" {
			continue
		}
		for _, h := range b.Groups {
			if !taken[h.Key] && members(a, g.Key) == members(b, h.Key) {
				pair[g.Key], taken[h.Key] = h.Key, true
				break
			}
		}
	}
	names := func(o dsl.Outline) map[string]string {
		m := map[string]string{"": ""}
		for _, g := range o.Groups {
			m[g.Key] = g.Name
		}
		return m
	}
	namesA, namesB := names(a), names(b)
	parentA := map[string]string{}
	for _, g := range a.Groups {
		parentA[g.Key] = deref(g.Parent)
	}
	// home is where a thing of the group k ends up when only the groups that went out are gone.
	home := func(k string) string {
		for n := 0; k != "" && pair[k] == "" && n < 100; n++ {
			k = parentA[k]
		}
		return pair[k]
	}
	moved := func(kind, key, text, was, is string) {
		if pair[was] == is && (was == "") == (is == "") {
			return
		}
		add(effect{Action: "change", Kind: kind, Text: text, Field: "group", From: namesA[was], To: namesB[is], key: key, follows: home(was) == is})
	}
	set := func(kind, key, text, field, was, is string) {
		if was != is {
			add(effect{Action: "change", Kind: kind, Text: text, Field: field, From: was, To: is, key: key})
		}
	}

	labels, gone := map[string]string{}, map[string]bool{}
	var orderA, orderB []string
	for _, n := range a.Nodes {
		labels[n.ID] = n.Label
		at := slices.IndexFunc(b.Nodes, func(m dsl.OutlineNode) bool { return m.ID == n.ID })
		key := "n " + n.ID
		if at < 0 {
			gone[n.ID] = true
			add(effect{Action: "remove", Kind: "node", Text: n.Label, key: key})
			continue
		}
		m := b.Nodes[at]
		orderA = append(orderA, key)
		set("node", key, n.Label, "label", n.Label, m.Label)
		set("node", key, n.Label, "caption", n.Caption, m.Caption)
		set("node", key, n.Label, "role", n.Role, m.Role)
		set("node", key, n.Label, "icon", n.Icon, m.Icon)
		set("node", key, n.Label, "shape", n.Shape, m.Shape)
		moved("node", key, n.Label, deref(n.Group), deref(m.Group))
	}
	for _, n := range b.Nodes {
		if _, old := labels[n.ID]; !old {
			labels[n.ID] = n.Label
			add(effect{Action: "add", Kind: "node", Text: n.Label, key: "n " + n.ID})
			continue
		}
		orderB = append(orderB, "n "+n.ID)
	}
	for _, g := range a.Groups {
		key := "g " + g.Key
		if pair[g.Key] == "" {
			add(effect{Action: "remove", Kind: "group", Text: g.Name, key: key})
			continue
		}
		for _, h := range b.Groups {
			if h.Key == pair[g.Key] {
				set("group", key, g.Name, "label", g.Name, h.Name)
				set("group", key, g.Name, "role", g.Role, h.Role)
				moved("group", key, g.Name, deref(g.Parent), deref(h.Parent))
			}
		}
	}
	for _, h := range b.Groups {
		if !taken[h.Key] {
			add(effect{Action: "add", Kind: "group", Text: h.Name, key: "+ " + h.Key})
		}
	}

	// Connections have no id: the ones that are the same in every field cancel out, and what is left
	// between the same two ends is a change.
	type edge struct {
		from, to, label string
		async           bool
	}
	left := map[edge]int{}
	for _, e := range b.Edges {
		left[edge{e.From, e.To, e.Label, e.Async}]++
	}
	var lost []edge
	for _, e := range a.Edges {
		x := edge{e.From, e.To, e.Label, e.Async}
		if left[x] == 0 {
			lost = append(lost, x)
			continue
		}
		left[x]--
		orderA = append(orderA, fmt.Sprintf("%v", x))
	}
	var fresh []edge
	for _, e := range b.Edges {
		x := edge{e.From, e.To, e.Label, e.Async}
		if left[x] > 0 {
			left[x]--
			fresh = append(fresh, x)
			continue
		}
		orderB = append(orderB, fmt.Sprintf("%v", x))
	}
	line := func(async bool) string {
		if async {
			return "tracejada"
		}
		return "contínua"
	}
	for _, x := range lost {
		key, text := "e "+x.from+">"+x.to, labels[x.from]+" → "+labels[x.to]
		at := slices.IndexFunc(fresh, func(y edge) bool { return y.from == x.from && y.to == x.to })
		if at < 0 {
			add(effect{Action: "remove", Kind: "edge", Text: text, key: key, follows: gone[x.from] || gone[x.to]})
			continue
		}
		set("edge", key, text, "label", x.label, fresh[at].label)
		set("edge", key, text, "line", line(x.async), line(fresh[at].async))
		fresh = slices.Delete(fresh, at, at+1)
	}
	for _, x := range fresh {
		add(effect{Action: "add", Kind: "edge", Text: labels[x.from] + " → " + labels[x.to], key: "e " + x.from + ">" + x.to})
	}
	// In a sequence the order is the time.
	if (a.Kind == dsl.KindSequence || b.Kind == dsl.KindSequence) && !slices.Equal(orderA, orderB) {
		add(effect{Action: "change", Kind: "order"})
	}
	return out
}

func deref(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

// groupPaths names each group by the names above it; a second one with the same path is told apart.
func groupPaths(o dsl.Outline) map[string]string {
	name, parent := map[string]string{}, map[string]string{}
	for _, g := range o.Groups {
		name[g.Key], parent[g.Key] = g.Name, deref(g.Parent)
	}
	out, seen := map[string]string{}, map[string]int{}
	for _, g := range o.Groups {
		path := ""
		for k, n := g.Key, 0; k != "" && n < 100; k, n = parent[k], n+1 {
			path = fmt.Sprintf("%q/%s", name[k], path)
		}
		seen[path]++
		out[g.Key] = fmt.Sprintf("%s#%d", path, seen[path])
	}
	return out
}

// allows reports whether the effect is one the form says.
func (w wish) allows(e effect, all []effect, a dsl.Outline) bool {
	switch {
	case e.Action == "add":
		return true
	case e.Action == "remove" && slices.Contains(w.remove, e.key):
		// "A ligação entre X e Y" is one: with two between them the message does not say which.
		return e.Kind != "edge" || between(a, e.key) == 1
	case e.follows:
		return true // its cause is judged by itself
	case e.Action == "change" && e.Kind != "edge" && w.field != "" && e.Field == w.field && slices.Contains(w.items, e.key):
		return strings.Join(tokens(e.raw), " ") == w.value
	case e.Action == "remove" && e.Kind == "edge" && w.among != nil:
		x, y, _ := strings.Cut(strings.TrimPrefix(e.key, "e "), ">")
		if [2]string{x, y} != *w.among && [2]string{y, x} != *w.among || between(a, e.key) != 1 {
			return false
		}
		added := func(key string) bool {
			return slices.ContainsFunc(all, func(f effect) bool { return f.Action == "add" && f.key == key })
		}
		return slices.ContainsFunc(all, func(f effect) bool {
			id, isNode := strings.CutPrefix(f.key, "n ")
			return f.Action == "add" && isNode && added("e "+x+">"+id) && added("e "+id+">"+y)
		})
	}
	return false
}

// between counts the connections that join the two ends of the key, either way.
func between(o dsl.Outline, key string) int {
	x, y, _ := strings.Cut(strings.TrimPrefix(key, "e "), ">")
	n := 0
	for _, e := range o.Edges {
		if e.From == x && e.To == y || e.From == y && e.To == x {
			n++
		}
	}
	return n
}

// toConfirm is everything the answer does, when some of it is not what the message says; empty
// when it may go in directly.
func toConfirm(body chatRequest, before, after dsl.Outline) []effect {
	all := effects(before, after)
	t := courtesy(tokens(body.Message))
	w, _ := readWish(t, body.Selection, before)
	question := isQuestion(t)
	if slices.ContainsFunc(all, func(e effect) bool { return !w.allows(e, all, before) || question && e.Action == "add" }) {
		return all
	}
	return nil
}
