package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/renatobardi/oute-draw/internal/ai"
	"github.com/renatobardi/oute-draw/internal/dsl"
	"github.com/renatobardi/oute-draw/internal/store"
)

// invalidEditCode is the code of the answer for a model that twice returned operations the
// language does not accept: the screen says so, and what was wrong.
const invalidEditCode = "invalid_edit"

// swimlaneNoEdit is what the edit with the AI says to a swimlane; the screen shows it as it is (web/src/ai.ts).
const swimlaneNoEdit = "A edição com IA ainda não vale para a raia: mude o código no painel."

// tableNoEdit says the same to a table (#440).
const tableNoEdit = "A edição com IA ainda não vale para a tabela: mude o código no painel."

// gridNoEdit says the same to a grid (#441).
const gridNoEdit = "A edição com IA ainda não vale para a grade: mude o código no painel."

// editSystem is the whole prompt of the edit: the operations, how to cite things, what not to touch.
const editSystem = `You edit one diagram in the Draw diagram language, for a whiteboard. You are given its code, the ids of what it holds, and a request. You do NOT rewrite the code: you reply with the operations that make the change, and nothing else.

Reply with one JSON object and nothing else (no code fences, no commentary): {"ops": [ ... ]}

` + editOperations

// editOperations are the operations and their rules; the conversation (ai_chat.go) uses them too.
const editOperations = `Operations, in the order they apply. Nodes and groups are cited by id, connections by from and to:
  {"op":"add_node","id":"cache","label":"Cache","icon":"banco","caption":"text","role":"dados","group":"g1"}
  {"op":"add_node","id":"ok","label":"Approved?","shape":"decisao"}
  {"op":"update_node","id":"api","label":"New label","icon":"servidor","caption":"text","role":"servico","group":"g1"}
  {"op":"update_node","id":"start","shape":"terminal"}
  {"op":"remove_node","id":"api"}
  {"op":"add_edge","from":"api","to":"cache","async":false,"label":"GET"}
  {"op":"add_edge","from":"api","to":"cache","label":"GET","index":3}
  {"op":"update_edge","from":"api","to":"db","async":true,"label":"new label"}
  {"op":"remove_edge","from":"api","to":"db"}
  {"op":"add_group","id":"dados","name":"Dados","role":"dados","parent":"g1"}
  {"op":"update_group","id":"g1","name":"New name","role":"servico","parent":null}
  {"op":"remove_group","id":"g1"}

Rules:
- Cite only what the request needs. Everything you do not cite stays exactly as it is: do not repeat it, do not rename it, do not move it.
- Ids are copied exactly as listed below. A node id that does not exist, a group id that does not exist, or a connection that is not in the list refuses the whole answer.
- A new node id and a new group id are lowercase letters, digits and _, starting with a letter, and not yet used. Every connection joins two nodes that exist (the new ones count, if they come first).
- In update_node and update_group only the fields you send change. "group": null takes a node out of its group; "icon", "shape", "caption" and "role" accept null to clear them. "parent" is the group a group sits in.
- "shape" is caixa (the default), decisao (a diamond, for a decision) or terminal (an ellipse, for a start or an end). A node has a shape or an icon, never both: to give a shape to a node that has an icon, send "icon": null in the same operation.
- remove_node also removes the connections of that node. remove_group keeps what was inside it: it moves up one level.
- Group a set of nodes by add_group, then update_node with its "group" for each one. To add a node to a group, give "group" in add_node.
- Labels are short and in the language of the diagram. "role" is one of externo, servico, seguranca, dados, mensageria, destaque, pessoa, ia. "icon" is one of ` + iconNames + `.
- At most 9 nodes and 12 connections in a frame (a top-level group with everything inside it); do not make a frame bigger than that.
- A sequence diagram (its code starts with the line sequencia) has participants (the nodes) and messages (the connections), in time order, top to bottom. The connections list below is numbered by that order. A new message goes at the end, unless "index" (from 1) puts it in that position and pushes the next ones down. Two equal messages between the same participants are two messages: to change or remove one, send "index" with its number, together with from and to. A sequence has no groups, and at most 7 participants and 20 messages.
- At most 50 operations.`

// iconNames are the generic icons the model may name; brand and cloud icons stay out of the prompt.
const iconNames = "globo, servidor, escudo, cubo, banco, usuario, usuarios, nuvem, fila, chave, cadeado, email, rede, celular, computador, codigo, terminal, relogio, engrenagem, ia, funcao, disco, conteiner, arquivo, pasta, bug, teste, ramo, mesclagem, commit, revisao, lancamento, pacote, alerta, metrica, tendencia, prazo, calendario, custo, aprovacao, bloqueio, robo, documento, objetivo, ideia, busca, link, bandeira, conversa, notificacao, espera, checklist, ferramenta, ciclo, estrela"

// editPrompt is what the model is asked: the code, the ids it may cite, and the request.
func editPrompt(code string, o dsl.Outline, request string) string {
	var b strings.Builder
	b.WriteString("Diagram code:\n")
	b.WriteString(code)
	b.WriteString("\n\nIds you may cite:\n")
	writeOutline(&b, o)
	b.WriteString("\nRequest:\n")
	b.WriteString(request)
	return b.String()
}

// writeOutline lists the ids the operations may cite.
func writeOutline(b *strings.Builder, o dsl.Outline) {
	b.WriteString("Nodes (id: label):\n")
	for _, n := range o.Nodes {
		g := ""
		if n.Group != nil {
			g = " [in group " + *n.Group + "]"
		}
		fmt.Fprintf(b, "- %s: %q%s\n", n.ID, n.Label, g)
	}
	b.WriteString("Groups (id: name):\n")
	if len(o.Groups) == 0 {
		b.WriteString("- (none)\n")
	}
	for _, g := range o.Groups {
		p := ""
		if g.Parent != nil {
			p = " [in group " + *g.Parent + "]"
		}
		fmt.Fprintf(b, "- %s: %q%s\n", g.Key, g.Name, p)
	}
	b.WriteString("Connections (from > to):\n")
	if len(o.Edges) == 0 {
		b.WriteString("- (none)\n")
	}
	for i, e := range o.Edges {
		kind := ">"
		if e.Async {
			kind = "-->"
		}
		label := ""
		if e.Label != "" {
			label = fmt.Sprintf(" : %q", e.Label)
		}
		// In a sequence the position is the order of the message, and the operations cite it as "index".
		number := ""
		if o.Kind == dsl.KindSequence {
			number = fmt.Sprintf("%d. ", i+1)
		}
		fmt.Fprintf(b, "- %s%s %s %s%s\n", number, e.From, kind, e.To, label)
	}
}

// editRetryPrompt asks again with the answer that was refused and what was wrong with it.
func editRetryPrompt(original, answer string, problems []string) string {
	if len(answer) > dsl.MaxSource {
		answer = answer[:dsl.MaxSource]
	}
	var b strings.Builder
	b.WriteString(original)
	b.WriteString("\n\nYour previous answer was refused:\n")
	b.WriteString(answer)
	b.WriteString("\n\nWhat is wrong with it:\n")
	for _, p := range problems {
		b.WriteString("- " + p + "\n")
	}
	b.WriteString("\nAnswer again with the whole corrected JSON object, and nothing else.")
	return b.String()
}

// handleEditDiagram asks the model for the operations that make a change in the open diagram.
// The server applies them to the code with the language's own rules (internal/dsl): an id that
// does not exist or an operation that is malformed refuses the answer, which goes back to the
// model once with what was wrong. What comes out is the new code and the preview; nothing is
// written to the drawing here, the editor applies it when the person says so.
func (s *Server) handleEditDiagram(w http.ResponseWriter, r *http.Request, u store.User) {
	if !s.ai.Enabled() {
		writeError(w, http.StatusNotImplemented, "AI is not configured on this server")
		return
	}
	if !s.aiOpen(w, r, u) {
		return
	}
	var body struct {
		DSL    string `json:"dsl"`
		Prompt string `json:"prompt"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	request := strings.TrimSpace(body.Prompt)
	if len(request) < 3 || len(request) > 4000 {
		writeError(w, http.StatusBadRequest, "prompt must have between 3 and 4000 characters")
		return
	}
	if strings.TrimSpace(body.DSL) == "" || len(body.DSL) > dsl.MaxSource {
		writeError(w, http.StatusBadRequest, "dsl must be the code of the open diagram")
		return
	}
	outline, ok := s.editable(w, r, body.DSL)
	if !ok {
		return
	}

	if got, ok := s.proposeEdit(w, r, u, editSystem, editPrompt(body.DSL, outline, request), body.DSL, nil); ok {
		writeJSON(w, http.StatusOK, map[string]any{"dsl": got.code, "ops": rawOps(got.ops), "preview": got.preview})
	}
}

// editable reads the code of the open diagram and answers for itself when the operations do
// not take it: code that does not parse, a swimlane (#439), a table (#440) or a grid (#441). Before the
// model is asked, so it costs nothing.
func (s *Server) editable(w http.ResponseWriter, r *http.Request, code string) (dsl.Outline, bool) {
	outline, err := s.dsl.OutlineOf(r.Context(), code)
	var invalid *dsl.InvalidError
	switch {
	case errors.As(err, &invalid):
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "the code of the diagram does not parse", "problems": problemLines(invalid.Problems)})
	case err != nil:
		s.aiError(w, r, err)
	case outline.Kind == dsl.KindSwimlane:
		writeJSON(w, http.StatusUnprocessableEntity, map[string]any{"error": swimlaneNoEdit, "code": invalidEditCode, "problems": []string{swimlaneNoEdit}})
	case outline.Kind == dsl.KindTable:
		writeJSON(w, http.StatusUnprocessableEntity, map[string]any{"error": tableNoEdit, "code": invalidEditCode, "problems": []string{tableNoEdit}})
	case outline.Kind == dsl.KindGrid:
		writeJSON(w, http.StatusUnprocessableEntity, map[string]any{"error": gridNoEdit, "code": invalidEditCode, "problems": []string{gridNoEdit}})
	default:
		return outline, true
	}
	return outline, false
}

// proposedEdit is an answer of the model that the language accepted. code is empty when the
// answer asked for no change, which only the conversation takes.
type proposedEdit struct {
	ops     string
	code    string
	preview dsl.Preview
}

// proposeEdit is the path every way of asking for a change shares: ask the model, apply the
// operations with the language, send a refused answer back once with what was wrong. It answers
// for itself when it fails. read, when set, takes the operations out of an answer, or says that
// it is only words, which ends it.
func (s *Server) proposeEdit(w http.ResponseWriter, r *http.Request, u store.User, system, original, code string, read func(answer string) (ops string, words bool)) (proposedEdit, bool) {
	ask := original
	var problems []string
	for attempt := 0; attempt < 2; attempt++ {
		res, err := s.ai.Complete(r.Context(), u.ID, ai.Request{System: system, Prompt: ask, MaxTokens: 8000})
		if err != nil {
			s.aiError(w, r, err)
			return proposedEdit{}, false
		}
		if res.Refused {
			writeError(w, http.StatusUnprocessableEntity, "the model declined this request")
			return proposedEdit{}, false
		}
		answer := unfence(res.Text)
		if answer == "" {
			writeError(w, http.StatusBadGateway, "AI returned no operations")
			return proposedEdit{}, false
		}
		ops := answer
		if read != nil {
			var words bool
			if ops, words = read(answer); words {
				return proposedEdit{}, true
			}
		}
		next, preview, bad, err := s.applyEdit(r.Context(), code, ops)
		if err != nil {
			s.aiError(w, r, err)
			return proposedEdit{}, false
		}
		if len(bad) == 0 {
			return proposedEdit{ops: ops, code: next, preview: preview}, true
		}
		problems = bad
		ask = editRetryPrompt(original, answer, bad)
	}
	s.log.Info("ai edit refused twice", "problems", len(problems))
	if len(problems) > 5 {
		problems = problems[:5]
	}
	writeJSON(w, http.StatusUnprocessableEntity, map[string]any{
		"error":    "the AI did not return valid operations",
		"code":     invalidEditCode,
		"problems": problems,
	})
	return proposedEdit{}, false
}

// applyEdit runs one answer of the model through the language. bad says what is wrong with it,
// empty when it is good; err is a failure of the server, not of the answer.
func (s *Server) applyEdit(ctx context.Context, code, answer string) (string, dsl.Preview, []string, error) {
	next, preview, err := s.dsl.Edit(ctx, code, answer)
	var refused *dsl.EditError
	switch {
	case errors.As(err, &refused):
		return "", dsl.Preview{}, refused.Problems, nil
	case errors.Is(err, dsl.ErrTimeout):
		return "", dsl.Preview{}, []string{"the diagram took too long to read: make fewer changes"}, nil
	case err != nil:
		return "", dsl.Preview{}, nil, err
	}
	return next, preview, nil, nil
}

// rawOps is the list of operations the model answered, as it was read; the screen can show it.
func rawOps(answer string) []json.RawMessage {
	var obj struct {
		Ops []json.RawMessage `json:"ops"`
	}
	if json.Unmarshal([]byte(answer), &obj) == nil && obj.Ops != nil {
		return obj.Ops
	}
	var list []json.RawMessage
	if json.Unmarshal([]byte(answer), &list) == nil {
		return list
	}
	return []json.RawMessage{}
}
