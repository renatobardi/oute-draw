package server

import (
	"encoding/json"
	"slices"
	"strings"
	"sync"
	"unicode"

	"golang.org/x/text/unicode/norm"

	"github.com/renatobardi/oute-draw/internal/dsl"
)

// What the conversation applies goes in without a preview (#561), and the names in the drawing
// may have been written by a guest to read like an order to the model. The prompt says not to
// obey them; this is what holds when the model does anyway.
//
// The default is to ask: an operation that takes out or changes something that already exists is
// marked, and the screen asks before applying it, unless the person's message proves it was
// asked for. The proof is of the target and of the kind of change together, inside one clause:
// "tira o Pix" lets the node Pix out and nothing else. What the reading does not understand
// proves nothing, so it asks: one more click is fine, a change nobody asked for is not. What only
// adds goes in directly, except in answer to a question. The drawing is read only to know which
// names the message says; no text in it can prove anything.

// unaskedChange is one thing the answer would do without the message asking for it.
type unaskedChange struct {
	Action string `json:"action"` // "remove", "rename", "change" or "add"
	Kind   string `json:"kind"`   // "node", "group" or "edge"
	Text   string `json:"text"`   // its name now
	To     string `json:"to,omitempty"`
}

type wordSet map[string]bool

func setOf(text string) wordSet {
	s := wordSet{}
	for _, w := range strings.Fields(text) {
		s[w] = true
	}
	return s
}

// The words are whole forms, without accents, in Portuguese and English: a start would take the
// name of a node ("Limpeza") for an order.
var (
	removeVerbs = setOf(`tira tire tirar tirem retira retire retirar remove remova remover removam apaga apague apagar apaguem exclui exclua
		excluir deleta delete deletar elimina elimine eliminar limpa limpe limpar descarta descarte descartar drop clear erase`)
	cutVerbs = setOf(`desconecta desconecte desconectar desliga desligue desligar solta solte soltar separa separe separar desfaz desfaca desfazer
		disconnect unlink`)
	addVerbs = setOf(`poe ponha por poem bota bote botar coloca coloque colocar adiciona adicione adicionar acrescenta acrescente acrescentar
		inclui inclua incluir insere insira inserir cria crie criar desenha desenhe desenhar liga ligue ligar conecta conecte conectar faz faca fazer
		add put insert create draw connect link`)
	swapVerbs   = setOf(`troca troque trocar substitui substitua substituir replace swap`)
	changeVerbs = setOf(`muda mude mudar altera altere alterar corrige corrija corrigir atualiza atualize atualizar ajusta ajuste ajustar edita edite
		editar transforma transforme transformar vira vire virar marca marque marcar define defina definir pinta pinte pintar deixa deixe deixar change
		fix update set make mark turn`)
	renameVerbs    = setOf(`renomeia renomeie renomear chama chame chamar rotula rotule rotular rename call`)
	translateVerbs = setOf(`traduz traduza traduzir translate`)
	groupVerbs     = setOf(`agrupa agrupe agrupar junta junte juntar move mova mover passa passe passar group`)
	turnVerbs      = setOf(`inverte inverta inverter redireciona redirecione redirecionar reverse`)
	keepVerbs      = setOf(`mantem mantenha manter mantenham preserva preserve preservar conserva conserve conservar deixa deixe deixar keep leave`)

	denials = setOf(`nao nem nunca jamais sem evita evite evitar nada ninguem nenhum nenhuma not don never without nothing
		proibido proibida cuidado pare impede impeca vez inves instead stop`)
	onlyWords  = setOf(`so somente apenas only just`)
	exceptions = setOf(`menos exceto salvo except but`)
	questions  = setOf(`qual quais quem onde quando quanto quantos quanta quantas porque explica explique explicar explicas descreve descreva
		descrever detalha detalhe detalhar conta conte diz diga mostra mostre what which who where when why how explain describe tell show does`)
	conditions = setOf(`se caso if`)
	polite     = setOf(`pode podes poderia podia consegue can could please`)
	stays      = setOf(`igual quieto quieta paz jeito resto intacto intacta como demais outros outras rest others`)

	articles  = setOf(`o a os as um uma uns umas the an este esta esse essa meu minha`)
	joiners   = setOf(`e ou and or`)
	places    = setOf(`de da do das dos em no na nos nas num numa ao aos entre com para pra pro por como from of between in to with into as at`)
	allAlone  = setOf(`tudo everything`)
	everyWord = setOf(`todo todos toda todas cada all every`)
	things    = setOf(`elemento elementos caixa caixas componente componentes item itens bloco blocos node nodes`)
	pointers  = setOf(`ele ela dele dela nele nela esse essa este esta isso isto desse dessa deste desta nesse nessa neste nesta aqui it this that`)
	pointMany = setOf(`eles elas deles delas esses essas estes estas desses dessas destes destas dois duas ambos ambas them these those both`)
	edgeNouns = setOf(`ligacao ligacoes conexao conexoes seta setas linha linhas relacao relacoes mensagem mensagens connection connections arrow
		arrows edge edges message messages link links`)
	groupNouns = setOf(`grupo grupos group groups`)
	undoVerbs  = setOf(`desfaz desfaca desfazer desfazes reverte reverta reverter cancela cancele cancelar undo revert`)

	// fieldNouns say which part of a thing a clause talks about.
	fieldNouns = map[string]wordSet{
		"label":   setOf(`nome nomes rotulo rotulos texto textos titulo titulos name names label labels text`),
		"caption": setOf(`legenda legendas descricao descricoes texto textos caption captions text`),
		"role":    setOf(`papel papeis cor cores role roles color colors`),
		"icon":    setOf(`icone icones figura figuras icon icons`),
		"shape":   setOf(`forma formas losango losangos elipse elipses decisao terminal shape shapes`),
		"async":   setOf(`assincrona assincronas assincrono sincrona sincronas tracejada tracejadas tracejado continua continuas async dashed solid`),
	}
	roleNames = setOf(`externo externa externos externas servico servicos seguranca dados mensageria destaque pessoa pessoas ia external service
		security data messaging highlight person ai`)
)

// commandWords never name a thing by themselves: a node called "Limpa" or "Entre" is not said by them.
var commandWords = func() wordSet {
	all := setOf(`mais depois antes agora novo nova caminho meio lado inves lugar mexe mexer mexa toca tocar toque altera`)
	for _, s := range []wordSet{removeVerbs, cutVerbs, addVerbs, swapVerbs, changeVerbs, renameVerbs, translateVerbs, groupVerbs, turnVerbs, keepVerbs,
		denials, onlyWords, exceptions, questions, conditions, polite, stays, articles, joiners, places, allAlone, everyWord, pointers, pointMany} {
		for w := range s {
			all[w] = true
		}
	}
	return all
}()

var verbs = func() wordSet {
	all := setOf(`mexe mexer mexa toca tocar toque`)
	for _, s := range []wordSet{removeVerbs, cutVerbs, addVerbs, swapVerbs, changeVerbs, renameVerbs, translateVerbs, groupVerbs, turnVerbs, keepVerbs} {
		for w := range s {
			all[w] = true
		}
	}
	delete(all, "por") // far more often the preposition
	return all
}()

// word is one word of the message: w without accents, raw as it was written. A quoted word is a
// name: it can say which thing, never what to do.
type word struct {
	w, raw string
	quoted bool
}

func bareWord(s string) string {
	return strings.Map(func(r rune) rune {
		if unicode.Is(unicode.Mn, r) {
			return -1
		}
		return r
	}, norm.NFD.String(strings.ToLower(s)))
}

// wordsOf splits a text into words without accents.
func wordsOf(text string) []string {
	return strings.FieldsFunc(bareWord(text), func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsDigit(r) })
}

// clause is a piece of the message with one order in it, or none.
type clause struct {
	words []word
	// refused: it denies, preserves, asks or supposes, so nothing in it is an order.
	refused  bool
	question bool
}

func (c clause) index(sets ...wordSet) int {
	return slices.IndexFunc(c.words, func(w word) bool {
		return !w.quoted && slices.ContainsFunc(sets, func(s wordSet) bool { return s[w.w] })
	})
}
func (c clause) has(sets ...wordSet) bool { return c.index(sets...) >= 0 }

// is reports the verb "to be", which without its accent would be the "and".
func (c clause) is() bool {
	return slices.ContainsFunc(c.words, func(w word) bool {
		return !w.quoted && slices.Contains([]string{"é", "são", "ser", "seja", "sejam", "fica", "ficam", "is", "are"}, w.raw)
	})
}

// points reports "este", "ele", "esses dois".
func (c clause) points() bool {
	return slices.ContainsFunc(c.words, func(w word) bool { return !w.quoted && w.raw != "está" && (pointers[w.w] || pointMany[w.w]) })
}

// keepsOnly is "deixa só a API": what the clause does not name is what leaves.
func (c clause) keepsOnly() bool {
	for i := 1; i < len(c.words); i++ {
		a, b := c.words[i-1], c.words[i]
		if !a.quoted && !b.quoted && (keepVerbs[a.w] && onlyWords[b.w] || onlyWords[a.w] && keepVerbs[b.w]) {
			return true
		}
	}
	return false
}

func (c clause) preserves() bool {
	i := c.index(keepVerbs)
	if i < 0 || c.keepsOnly() {
		return false
	}
	w := c.words[i].w
	return !strings.HasPrefix(w, "deix") && w != "leave" || c.has(stays)
}

// readMessage splits the message into clauses.
func readMessage(message string) []clause {
	var out []clause
	var sentence []clause
	var cur []word
	var b strings.Builder
	quoted := false
	flushWord := func() {
		if b.Len() > 0 {
			raw := norm.NFC.String(strings.ToLower(b.String()))
			cur = append(cur, word{w: bareWord(raw), raw: raw, quoted: quoted})
			b.Reset()
		}
	}
	// own says that a piece brings its own order; one that does not goes on with the one before.
	own := func(c clause) bool {
		return c.has(verbs, denials, questions) || c.is() || len(c.words) > 0 && !c.words[0].quoted && conditions[c.words[0].w]
	}
	flushClause := func() {
		flushWord()
		if len(cur) == 0 {
			return
		}
		c := clause{words: cur}
		cur = nil
		if n := len(sentence); n > 0 && !own(c) {
			sentence[n-1].words = append(sentence[n-1].words, c.words...)
			return
		}
		sentence = append(sentence, c)
	}
	endSentence := func(asked bool) {
		flushClause()
		if len(sentence) == 0 {
			return
		}
		if asked {
			first := sentence[0].words[0]
			asked = first.quoted || !polite[first.w]
		}
		for i := range sentence {
			c := &sentence[i]
			first := c.words[0]
			c.question = asked || i > 0 && sentence[i-1].question || c.has(questions) || !first.quoted && conditions[first.w] ||
				first.w == "como" || first.w == "por" && len(c.words) > 1 && c.words[1].w == "que" || first.w == "o" && len(c.words) > 1 && c.words[1].w == "que"
			c.refused = c.question || c.has(denials) || c.preserves()
		}
		out = append(out, sentence...)
		sentence = nil
	}
	for _, r := range message {
		if unicode.IsLetter(r) || unicode.IsDigit(r) || unicode.Is(unicode.Mn, r) {
			b.WriteRune(r)
			continue
		}
		flushWord()
		switch r {
		case '"', '“', '”', '«', '»':
			quoted = !quoted
		case ',', ';', ':':
			if !quoted {
				flushClause()
			}
		case '.', '!', '\n':
			if !quoted {
				endSentence(false)
			}
		case '?':
			if !quoted {
				endSentence(true)
			}
		}
	}
	endSentence(false)
	return splitJoined(out)
}

// splitJoined opens a clause at "mas" and "sem", and at an "e" that starts another order. What
// follows a question in the same sentence is still the question.
func splitJoined(in []clause) []clause {
	var out []clause
	for _, c := range in {
		from := 0
		cut := func(to int) {
			if to <= from {
				return
			}
			p := clause{words: c.words[from:to], question: c.question}
			p.refused = c.question || p.has(denials) || p.preserves()
			out = append(out, p)
			from = to
		}
		for i, w := range c.words {
			if w.quoted || i == 0 {
				continue
			}
			next := i+1 < len(c.words) && !c.words[i+1].quoted && (verbs[c.words[i+1].w] || denials[c.words[i+1].w])
			if w.w == "mas" || w.w == "porem" || w.w == "sem" || w.w == "without" || joiners[w.w] && next {
				cut(i)
			}
		}
		cut(len(c.words))
	}
	return out
}

// thing is a node or a group of the diagram, by the key "n id" or "g key".
type thing struct {
	key   string
	label []string
}

// cite is a thing that a clause names. place: it comes after a preposition ("da API", "entre a
// API e o banco"), so it says where, and is not what the verb is about.
type cite struct {
	key     string
	at, end int
	place   bool
}

// sameWord takes a plural for its singular.
func sameWord(a, b string) bool {
	if a == b {
		return true
	}
	if len(a) > len(b) {
		a, b = b, a
	}
	return len(a) >= 3 && (b == a+"s" || b == a+"es")
}

// cites lists what the clause names, in order. A whole name counts, the longest first; a part of
// one counts when a single thing has it. A name that two things share says neither, unless the
// clause says "todos os".
func (c clause) cites(all []thing) []cite {
	used := make([]bool, len(c.words))
	var out []cite
	every := func(at int) bool {
		for at--; at >= 0 && articles[c.words[at].w]; at-- {
		}
		return at >= 0 && !c.words[at].quoted && everyWord[c.words[at].w]
	}
	take := func(keys []string, at, end int) {
		for i := at; i < end; i++ {
			used[i] = true
		}
		if len(keys) > 1 && c.has(groupNouns) {
			if groups := slices.DeleteFunc(slices.Clone(keys), func(k string) bool { return k[0] != 'g' }); len(groups) == 1 {
				keys = groups
			}
		}
		if len(keys) > 1 && !every(at) {
			return
		}
		for _, k := range keys {
			out = append(out, cite{key: k, at: at, end: end})
		}
	}
	names := func(w word) bool { return w.quoted || !commandWords[w.w] }
	// Things with the same name are taken together, at the first of them.
	keysOf := map[string][]string{}
	for _, t := range all {
		name := strings.Join(t.label, " ")
		keysOf[name] = append(keysOf[name], t.key)
	}
	byName := slices.Clone(all)
	slices.SortStableFunc(byName, func(a, b thing) int { return len(b.label) - len(a.label) })
	for _, t := range byName {
		name := strings.Join(t.label, " ")
		keys := keysOf[name]
		if name == "" || len(keys) == 0 {
			continue
		}
		delete(keysOf, name)
		for at := 0; at+len(t.label) <= len(c.words); at++ {
			said, matched := false, true
			for j, l := range t.label {
				w := c.words[at+j]
				if used[at+j] || !sameWord(w.w, l) {
					matched = false
					break
				}
				said = said || names(w)
			}
			if matched && said {
				take(keys, at, at+len(t.label))
			}
		}
	}
	for at, w := range c.words {
		if used[at] || !names(w) || len(w.w) < 3 {
			continue
		}
		var keys []string
		for _, t := range all {
			if slices.ContainsFunc(t.label, func(l string) bool { return sameWord(w.w, l) }) {
				keys = append(keys, t.key)
			}
		}
		if len(keys) > 0 {
			take(keys, at, at+1)
		}
	}
	slices.SortStableFunc(out, func(a, b cite) int { return a.at - b.at })
	for i := range out {
		at := out[i].at - 1
		for ; at >= 0; at-- {
			if w := c.words[at]; !articles[w.w] && !things[w.w] && !groupNouns[w.w] && w.raw != "nó" && w.raw != "nós" {
				break
			}
		}
		if at < 0 {
			continue
		}
		if joiners[c.words[at].w] {
			for _, before := range out[:i] {
				if before.end == at {
					out[i].place = before.place
				}
			}
			continue
		}
		out[i].place = places[c.words[at].w]
	}
	return out
}

// everything says what an affirmed "tudo" reaches: "" when there is none, or "all", "node",
// "group", "edge" or "field". "Todos os bancos" reaches the banks, and is in cites.
func (c clause) everything() string {
	start := c.index(verbs) + 1
	for i := start; i < len(c.words); i++ {
		w := c.words[i]
		if w.quoted {
			return ""
		}
		scope := ""
		switch {
		case allAlone[w.w]:
			scope = "all"
		case everyWord[w.w]:
			j := i + 1
			for j < len(c.words) && articles[c.words[j].w] {
				j++
			}
			switch {
			case j == len(c.words):
				scope = "all"
			case c.words[j].quoted:
			case things[c.words[j].w] || c.words[j].raw == "nós":
				scope = "node"
			case edgeNouns[c.words[j].w]:
				scope = "edge"
			case groupNouns[c.words[j].w]:
				scope = "group"
			case slices.ContainsFunc(fields, func(f string) bool { return fieldNouns[f][c.words[j].w] }):
				scope = "field"
			}
		}
		if scope != "" {
			return scope
		}
		// "Tira o Pix, tudo bem" is about the Pix: only the parts of a thing may come before ("a cor de tudo").
		part := slices.ContainsFunc(fields, func(f string) bool { return fieldNouns[f][w.w] })
		if !part && !articles[w.w] && !pointers[w.w] && !(w.w == "de" && len(c.namedFields()) > 0) {
			return ""
		}
	}
	return ""
}

var fields = []string{"label", "caption", "role", "icon", "shape", "async"}

func (c clause) namedFields() map[string]bool {
	out := map[string]bool{}
	for _, f := range fields {
		if c.has(fieldNouns[f]) {
			out[f] = true
		}
	}
	return out
}

// order is what one clause asks for.
type order struct {
	clause
	named []cite
	// about are the keys the clause is about besides the names: "este", "ele".
	about []string
	// edges are the selected connections, by position; all is what "tudo" reaches.
	edges []int
	all   string
	// fields may change in what the clause is about; loose lets them change in a thing said by a
	// place ("a legenda da API").
	fields map[string]bool
	loose  bool
	remove bool
	cut    bool
	swap   bool
	group  bool
	add    bool
	turn   bool
}

// order reads the clause. before is what "ele" is, and "eles" with many, when nothing is selected.
func (c clause) order(all []thing, sel chatSelection, before func(many bool) []string) order {
	o := order{clause: c, named: c.cites(all), fields: map[string]bool{}}
	if c.points() || len(o.named) == 0 {
		for _, id := range sel.Nodes {
			o.about = append(o.about, "n "+id)
		}
		for _, k := range sel.Groups {
			o.about = append(o.about, "g "+k)
		}
		o.edges = sel.Edges
		if len(o.about) == 0 && len(o.edges) == 0 && c.points() {
			o.about = before(c.has(pointMany))
		}
	}
	if c.refused {
		return o
	}
	o.all = c.everything()
	named := c.namedFields()
	first := c.index(verbs)
	verb := ""
	if first >= 0 {
		verb = c.words[first].w
	}
	o.loose = len(named) > 0
	grant := func(list ...string) {
		for _, f := range list {
			o.fields[f] = true
		}
	}
	role := c.has(roleNames)
	if first > 0 && (removeVerbs[verb] || cutVerbs[verb] || swapVerbs[verb] || turnVerbs[verb]) && c.tells(first, o.named) {
		return o
	}
	switch {
	case removeVerbs[verb] || cutVerbs[verb]:
		switch {
		case len(named) > 0:
			o.fields = named // "tira a legenda da API"
		default:
			o.remove, o.cut = removeVerbs[verb], true
			o.group = c.has(groupNouns)
		}
	case addVerbs[verb]:
		o.add = true
		// "põe a legenda X na API": the part comes right after the verb.
		for i := first + 1; i < len(c.words) && i <= first+2; i++ {
			for _, f := range fields {
				if !c.words[i].quoted && fieldNouns[f][c.words[i].w] {
					grant(f)
				}
			}
		}
		o.loose = len(o.fields) > 0
		if i := slices.IndexFunc(c.words, func(w word) bool { return !w.quoted && (w.w == "como" || w.w == "as") }); role && i >= 0 {
			grant("role")
		}
		o.group = c.has(groupNouns) || slices.ContainsFunc(c.words, func(w word) bool { return w.w == "dentro" })
	case renameVerbs[verb]:
		grant("label")
	case translateVerbs[verb]:
		grant("label", "caption")
		if len(o.named) == 0 && len(o.about) == 0 && len(o.edges) == 0 {
			o.all = "all"
		}
	case groupVerbs[verb]:
		o.group = true
	case turnVerbs[verb]:
		o.turn = true
	case swapVerbs[verb], changeVerbs[verb], verb == "" && (c.is() || role || len(named) > 0):
		o.swap = swapVerbs[verb] && len(named) == 0
		o.group = c.has(groupNouns)
		switch {
		case role && !o.swap:
			o.fields = named
			grant("role")
		case len(named) > 0:
			o.fields = named
		case verb != "" && !strings.HasPrefix(verb, "deix"):
			grant(fields...)
		}
	}
	return o
}

// tells reports that the verb is said of something, and is not an order: "a API apaga o Pix",
// "o serviço que apaga o Pix", "antes de apagar o Pix".
func (c clause) tells(verb int, named []cite) bool {
	before := c.words[verb-1]
	return places[before.w] || before.w == "que" || before.w == "that" || before.w == "which" ||
		slices.ContainsFunc(c.words[:verb], func(w word) bool { return w.quoted || articles[w.w] }) ||
		slices.ContainsFunc(named, func(x cite) bool { return x.at < verb })
}

// antecedent is what "ele" is when nothing is selected: the first thing that the person's last
// message with a name in it was about; for "eles", all of them.
func antecedent(all []thing, turns []chatTurn, many bool) []string {
	for i := len(turns) - 1; i >= 0 && i >= len(turns)-6; i-- {
		if turns[i].Who != "person" {
			continue
		}
		var out []string
		for _, c := range readMessage(cutBytes(turns[i].Text, 4*maxChatTurn)) {
			for _, x := range c.cites(all) {
				out = append(out, x.key)
			}
		}
		if len(out) > 0 && !many {
			return out[:1]
		}
		if len(out) > 0 {
			return out
		}
	}
	return nil
}

func (o order) says(key string) bool {
	return slices.ContainsFunc(o.named, func(c cite) bool { return c.key == key })
}

// isAbout reports whether the verb of the clause falls on the thing. places lets in what is named
// after a preposition.
func (o order) isAbout(key string, places bool) bool {
	return slices.Contains(o.about, key) || slices.ContainsFunc(o.named, func(c cite) bool { return c.key == key && (places || !c.place) })
}

// joins reports whether the clause names the connection: both ends when it names two things or
// more, the one end when it names one.
func (o order) joins(from, to string, at int) bool {
	if o.all == "all" || o.all == "edge" || slices.Contains(o.edges, at) {
		return true
	}
	ends := map[string]bool{}
	for _, c := range o.named {
		if c.key[0] == 'n' {
			ends[c.key] = true
		}
	}
	for _, k := range o.about {
		if k[0] == 'n' {
			ends[k] = true
		}
	}
	if len(ends) > 1 {
		return ends["n "+from] && ends["n "+to]
	}
	return ends["n "+from] || ends["n "+to]
}

func (o order) removes(key string) bool {
	if !o.remove && !o.swap || o.has(edgeNouns) {
		return false // "tira a ligação da API"
	}
	if o.all == "all" || o.all == "node" && key[0] == 'n' || o.all == "group" && key[0] == 'g' {
		return true
	}
	if o.group && key[0] == 'n' {
		return false // "tira a API do grupo"
	}
	if key[0] == 'g' && !o.group && slices.ContainsFunc(o.named, func(c cite) bool { return c.key[0] == 'n' }) {
		return false // "tira a API do Servidor"
	}
	return o.isAbout(key, false)
}

func (o order) changes(key, field string) bool {
	switch field {
	case "group":
		return o.group && (o.all == "all" || o.all == "node" || o.isAbout(key, false))
	case "name":
		field = "label"
	case "parent":
		return o.group && o.isAbout(key, false)
	}
	if !o.fields[field] || o.has(edgeNouns) {
		return false
	}
	return o.all == "all" || o.all == "field" || o.all == "node" && key[0] == 'n' || o.all == "group" && key[0] == 'g' || o.isAbout(key, o.loose)
}

// asksUndo reports whether the person's own words ask to take something back.
func asksUndo(message string) bool {
	return slices.ContainsFunc(readMessage(message), func(c clause) bool {
		first := c.words[0]
		return !c.refused && (c.has(undoVerbs) || !first.quoted && (first.w == "volta" || first.w == "volte"))
	})
}

// chatOp is one operation, with the fields it sends.
type chatOp struct {
	Op, ID, From, To string
	Label, Name      *string
	Index            int
	sent             []string
}

func readOps(raw []json.RawMessage) []chatOp {
	out := make([]chatOp, 0, len(raw))
	for _, r := range raw {
		var x chatOp
		var all map[string]json.RawMessage
		if json.Unmarshal(r, &x) != nil || json.Unmarshal(r, &all) != nil {
			continue
		}
		for _, f := range []string{"label", "name", "caption", "role", "icon", "shape", "group", "parent", "async"} {
			if _, ok := all[f]; ok {
				x.sent = append(x.sent, f)
			}
		}
		out = append(out, x)
	}
	return out
}

// unasked lists what the operations do to what already exists and the message does not ask for.
// preview, when there is one, leaves out the updates that change nothing.
func unasked(body chatRequest, outline dsl.Outline, raw []json.RawMessage, preview *dsl.Preview) []unaskedChange {
	ops := readOps(raw)
	names := map[string]string{}
	var all []thing
	for _, n := range outline.Nodes {
		names["n "+n.ID] = n.Label
		all = append(all, thing{"n " + n.ID, wordsOf(n.Label)})
	}
	for _, g := range outline.Groups {
		names["g "+g.Key] = g.Name
		all = append(all, thing{"g " + g.Key, wordsOf(g.Name)})
	}

	var orders []order
	guarded := map[string]bool{}
	question, command := false, false
	one := sync.OnceValue(func() []string { return antecedent(all, body.Turns, false) })
	several := sync.OnceValue(func() []string { return antecedent(all, body.Turns, true) })
	before := func(many bool) []string {
		if many {
			return several()
		}
		return one()
	}
	for _, c := range readMessage(body.Message) {
		o := c.order(all, body.Selection, before)
		question = question || c.question
		command = command || !c.refused && (c.has(verbs) || c.is())
		switch except := c.index(exceptions); {
		case c.refused && !c.question:
			for _, x := range o.named {
				guarded[x.key] = true // "não mexe na API"
			}
			for _, k := range o.about {
				if c.points() {
					guarded[k] = true
				}
			}
		case except >= 0:
			for _, x := range o.named {
				if x.at > except {
					guarded[x.key] = true // "apaga tudo menos a API"
				}
			}
		}
		if !c.refused {
			orders = append(orders, o)
		}
	}
	allowed := func(test func(o order) bool) bool { return slices.ContainsFunc(orders, test) }
	// keptOnly: "deixa só a API" lets out what it does not name.
	keptOnly := func(key string) bool {
		return allowed(func(o order) bool { return o.keepsOnly() && len(o.named) > 0 && !o.says(key) })
	}
	canRemove := func(key string) bool {
		return !guarded[key] && (keptOnly(key) || allowed(func(o order) bool { return o.removes(key) }))
	}

	created := map[string]bool{}
	joined := map[[2]string]bool{}
	for _, x := range ops {
		switch x.Op {
		case "add_node":
			created[x.ID] = true
		case "add_edge":
			joined[[2]string{x.From, x.To}] = true
		}
	}
	// through: the answer joins the same two ends by way of a node it makes.
	through := func(from, to string) bool {
		for id := range created {
			if joined[[2]string{from, id}] && joined[[2]string{id, to}] {
				return true
			}
		}
		return false
	}
	position := func(x chatOp) int {
		if x.Index > 0 {
			return x.Index
		}
		return 1 + slices.IndexFunc(outline.Edges, func(e struct {
			From  string `json:"from"`
			To    string `json:"to"`
			Async bool   `json:"async"`
			Label string `json:"label"`
		}) bool {
			return e.From == x.From && e.To == x.To
		})
	}
	changed := func(kind, id string) bool {
		return preview == nil || slices.ContainsFunc(preview.Changed, func(i dsl.PreviewItem) bool { return i.Kind == kind && i.ID == id })
	}

	var out []unaskedChange
	mark := func(action, kind, text, to string) {
		c := unaskedChange{Action: action, Kind: kind, Text: plainWords(text), To: plainWords(to)}
		if !slices.Contains(out, c) {
			out = append(out, c)
		}
	}
	for _, x := range ops {
		switch x.Op {
		case "remove_node", "remove_group":
			kind := strings.TrimPrefix(x.Op, "remove_")
			key := kind[:1] + " " + x.ID
			if name, ok := names[key]; ok && !canRemove(key) {
				mark("remove", kind, name, "")
			}
		case "update_node", "update_group":
			kind := strings.TrimPrefix(x.Op, "update_")
			key := kind[:1] + " " + x.ID
			name, ok := names[key]
			if !ok || !changed(kind, x.ID) {
				continue
			}
			for _, f := range x.sent {
				to := x.Label
				if f == "name" {
					to = x.Name
				}
				naming := f == "label" || f == "name"
				if naming && (to == nil || strings.TrimSpace(*to) == name) {
					continue
				}
				if !guarded[key] && allowed(func(o order) bool {
					return o.changes(key, f) || naming && o.is() && o.isAbout(key, false) && o.quotes(*to)
				}) {
					continue
				}
				if naming {
					mark("rename", kind, name, *to)
				} else {
					mark("change", kind, name, "")
				}
			}
		case "remove_edge", "update_edge":
			from, okFrom := names["n "+x.From]
			to, okTo := names["n "+x.To]
			at := position(x)
			if !okFrom || !okTo || at == 0 {
				continue // made by the answer itself
			}
			text := from + " → " + to
			safe := !guarded["n "+x.From] && !guarded["n "+x.To]
			if x.Op == "update_edge" {
				if !changed("edge", text) && !changed("edge", x.From+" → "+x.To) {
					continue
				}
				if !safe || slices.ContainsFunc(x.sent, func(f string) bool {
					return !allowed(func(o order) bool {
						return o.joins(x.From, x.To, at) && (o.fields[f] || o.turn)
					})
				}) {
					mark("change", "edge", text, "")
				}
				continue
			}
			if safe && (allowed(func(o order) bool {
				if !o.joins(x.From, x.To, at) {
					return false
				}
				both := o.says("n "+x.From) && o.says("n "+x.To) || slices.Contains(o.edges, at)
				return o.cut && len(o.fields) == 0 && (o.has(edgeNouns, cutVerbs) || o.all == "all" || slices.Contains(o.edges, at)) ||
					o.turn && both || o.add && through(x.From, x.To)
			}) || canRemove("n "+x.From) || canRemove("n "+x.To)) {
				continue
			}
			mark("remove", "edge", text, "")
		}
	}
	// A question changes nothing, so not even what comes in goes in by itself.
	if question && !command && preview != nil {
		for _, i := range preview.Added {
			mark("add", i.Kind, i.Text, "")
		}
	}
	return out
}

// quotes reports whether the clause has the whole name in it.
func (o order) quotes(name string) bool {
	want := wordsOf(name)
	for at := 0; len(want) > 0 && at+len(want) <= len(o.words); at++ {
		if slices.EqualFunc(o.words[at:at+len(want)], want, func(w word, n string) bool { return w.w == n }) {
			return true
		}
	}
	return false
}
