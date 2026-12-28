package server

import (
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/renatobardi/oute-draw/internal/dsl"
)

// diagramTypes are the kinds of diagram the model may choose, by what the description
// shows. The table and the one-line way to draw each come from the "visual-type guide" of
// third_party/diagram-design/SKILL.md, cut down to what the Draw language can draw: nodes,
// groups and connections.
var diagramTypes = []struct{ id, shows, draw string }{
	{"arquitetura", "components and how they connect: services, hosts, scopes",
		"estilo direcao: direita; one group per scope or host; a role for each node; the protocol on each connection"},
	{"fluxo", "decision logic with branches",
		"estilo direcao: baixo; one node per step; a decision is a node with [forma: decisao] and a label ending in ?, with one labelled connection per branch (sim, não); the start and the end are nodes with [forma: terminal]"},
	{"sequencia", "time-ordered messages between actors",
		"the sequence mode: the line sequencia right after the type line, then one node per participant in the order they first speak (no groups), then one connection per message in time order, top to bottom; --> is a reply or an async message; a > a is a message to itself; no estilo direcao, no numbers in the labels"},
	{"estados", "states and the transitions between them",
		"estilo direcao: direita; one node per state; one connection per transition, labelled with the event or the guard"},
	{"implantacao", "where software runs: zones, hosts, containers, ports",
		"estilo direcao: direita; nested groups for zone, host and container; one node per artifact, with the port in the caption"},
	{"arvore", "parent to children: hierarchy, ownership",
		"estilo direcao: baixo; one connection from each parent to each child, no labels"},
	{"dependencias", "what depends on what, with fan-in and cycles",
		"estilo direcao: direita; a > b reads a depends on b; no groups unless the dependencies are in clusters"},
}

// typeHeader is the first line of the code, where the model says which type it chose.
const typeHeader = "// tipo:"

// ttdSystem is the whole prompt: the language, how to choose the type, the budget.
var ttdSystem = buildSystem()

func buildSystem() string {
	var b strings.Builder
	b.WriteString(`You turn a description into one diagram in the Draw diagram language, for a whiteboard.
Reply with the code only: no code fences, no commentary before or after, no Mermaid.
Labels are short and in the language of the request; the language's own words stay as written below.

FIRST LINE: ` + typeHeader + ` <type>, with the type chosen by what the description shows:

| If the description shows... | type | How to draw it |
|---|---|---|
`)
	for _, t := range diagramTypes {
		fmt.Fprintf(&b, "| %s | %s | %s |\n", t.shows, t.id, t.draw)
	}
	fmt.Fprintf(&b, `If two types fit, pick the one the description is mostly about. Any other kind of diagram: pick the closest one.

LANGUAGE (one statement per line, // starts a comment):
  estilo direcao: direita          direcao is direita, baixo, esquerda or cima
  id "Label" [icone: servidor, papel: servico, legenda: "text under the name"]
  id "Label" [forma: decisao]      forma is caixa (the default), decisao (a diamond, for a decision) or terminal (an ellipse, for a start or an end); a node has forma or icone, never both
  grupo "Name" papel: servico { ...nodes and groups... }
  a > b : label                    a --> b : label is a dashed (async) connection; a > b > c chains
- id: lowercase letters and digits, no spaces, unique; declare every node before any connection that uses it.
- papel: externo, servico, seguranca, dados, mensageria, destaque, pessoa (a person does the step) or ia (an AI agent does it). Without one, the node takes its group's.
- icone: only globo, servidor, escudo, cubo, banco, usuario, usuarios, nuvem, fila, chave, cadeado, email, rede, celular, computador, codigo, terminal, relogio, engrenagem, ia, funcao, disco, conteiner, arquivo, pasta, bug, teste, ramo, mesclagem, commit, revisao, lancamento, pacote, alerta, metrica, tendencia, prazo, calendario, custo, aprovacao, bloqueio, robo, documento, objetivo, ideia, busca, link, bandeira, conversa, notificacao, espera, checklist, ferramenta, ciclo or estrela. Without a name the node is a plain box.
- Every connection joins two declared nodes.
- A sequence diagram (type sequencia) starts with the line sequencia (alone on its line, before any node), has no groups, title, notes or highlights, and one message per line: a > b : text. Its budget is %d participants (nodes) and %d messages (connections), in one frame.

BUDGET. A frame is a top-level group with everything inside it; nodes outside any group are one frame too. A frame has at most %d nodes and %d connections. A connection between two frames counts in both, so keep connections inside each frame.
When the description has more, draw an overview and then the details, all in this one code: a first top-level group "Visão geral" with at most %d nodes (the big pieces), then one top-level group per piece with its detail, each within the budget. Nothing outside those groups.
Example of a small answer:
%s
estilo direcao: direita
navegador "Navegador" [icone: globo, papel: externo]
grupo "Servidor" papel: servico {
  proxy "Proxy" [icone: escudo, papel: seguranca]
  app "App" [icone: cubo]
}
navegador > proxy : HTTPS
proxy > app
Example of a sequence answer:
%s
sequencia
pessoa "Pessoa" [icone: usuario]
api "API" [icone: servidor]
pessoa > api : POST /pedido
api > api : valida
api --> pessoa : 201
`, dsl.SequenceMaxNodes, dsl.SequenceMaxEdges, dsl.FrameMaxNodes, dsl.FrameMaxEdges, dsl.FrameMaxNodes, typeHeader+" arquitetura", typeHeader+" sequencia")
	return b.String()
}

// diagramType reads the chosen type from the first line of the code. ok is false when the
// line is missing or names a type that is not in the table.
func diagramType(code string) (string, bool) {
	first, _, _ := strings.Cut(strings.TrimSpace(code), "\n")
	name, found := strings.CutPrefix(strings.TrimSpace(first), typeHeader)
	if !found {
		return "", false
	}
	name = strings.ToLower(strings.TrimSpace(name))
	for _, t := range diagramTypes {
		if t.id == name {
			return name, true
		}
	}
	return "", false
}

// unfence takes the code out of a fenced reply: the prompt asks for bare code, and a
// fence is tolerated all the same.
func unfence(text string) string {
	code := strings.TrimSpace(text)
	if strings.HasPrefix(code, "```") {
		if _, rest, ok := strings.Cut(code, "\n"); ok {
			code = strings.TrimSpace(strings.TrimSuffix(strings.TrimSpace(rest), "```"))
		}
	}
	return code
}

// maxProblemText keeps a parser message short before it goes back to the model or the screen.
const maxProblemText = 200

// problemLines is what is wrong with an answer, one line each, for the model and the screen.
func problemLines(problems []dsl.Problem) []string {
	out := make([]string, 0, len(problems))
	for _, p := range problems {
		msg := p.Message
		if utf8.RuneCountInString(msg) > maxProblemText {
			msg = string([]rune(msg)[:maxProblemText])
		}
		out = append(out, fmt.Sprintf("%d:%d: %s", p.Line, p.Column, msg))
	}
	return out
}

// cutBytes keeps at most n bytes of s without splitting a character: a cut that lands in
// the middle of one steps back to where it starts.
func cutBytes(s string, n int) string {
	if len(s) <= n {
		return s
	}
	for n > 0 && !utf8.RuneStart(s[n]) {
		n--
	}
	return s[:n]
}

// retryPrompt asks again with the code that was refused and what was wrong with it.
func retryPrompt(original, code string, problems []string) string {
	if len(code) > dsl.MaxSource {
		code = cutBytes(code, dsl.MaxSource)
	}
	var b strings.Builder
	b.WriteString(original)
	b.WriteString("\n\nYour previous answer was refused:\n")
	b.WriteString(code)
	b.WriteString("\n\nWhat is wrong with it:\n")
	for _, p := range problems {
		b.WriteString("- " + p + "\n")
	}
	b.WriteString("\nAnswer again with the whole corrected code, and the code only.")
	return b.String()
}

// typeNames lists the types for the model, in the table's order.
func typeNames() string {
	names := make([]string, len(diagramTypes))
	for i, t := range diagramTypes {
		names[i] = t.id
	}
	return strings.Join(names, ", ")
}
