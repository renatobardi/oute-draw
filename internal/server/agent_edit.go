package server

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/renatobardi/oute-draw/internal/dsl"
)

// The edit by operations (#381): the same nine operations the AI of the app answers with
// (docs/dsl.md), applied by the language's own code (web/src/dsl/ops.ts) to the code of the
// drawing, with no call to an AI. It goes through agentRewrite, so it has the version, the
// new tries, the history and the live notice of every other change of the code.
//
// The budget of a frame (9 nodes, 12 connections) is a rule of the AI of the app, to keep
// what it draws readable; it does not bind an agent outside, who answers for the diagram.
// What binds it are the ceilings of the language: 300 nodes, 600 connections, 20,000
// characters of code, groups 8 deep. They are checked after the operations, on the new code.

const (
	// maxOps is how many operations one call carries; ops.ts (MAX_OPS) says the same, and
	// this is the cheap door: an oversized list never reaches the interpreter.
	maxOps = 50
	// shownProblems is how many reasons of a refusal go back, and how long each one is: a
	// refusal quotes what the caller sent, which may be anything.
	shownProblems   = 10
	maxProblemRunes = 300
)

type (
	// sceneIds is what a caller may cite in an operation. Groups are not written in the code:
	// g1, g2… are their order in it, so the number of those after a group that comes in or
	// goes out changes. Read them again after every change.
	sceneIds struct {
		Nodes  []nodeID  `json:"nodes"`
		Groups []groupID `json:"groups" jsonschema:"o id de um grupo (g1, g2…) é a ordem dele no código: muda quando um grupo entra ou sai"`
		Edges  []edgeID  `json:"edges" jsonschema:"uma ligação se cita por from e to"`
	}
	nodeID struct {
		ID    string  `json:"id"`
		Label string  `json:"label"`
		Group *string `json:"group" jsonschema:"id do grupo em que o nó está; null fora de grupo"`
	}
	groupID struct {
		ID     string  `json:"id"`
		Name   string  `json:"name"`
		Parent *string `json:"parent" jsonschema:"id do grupo de cima; null no nível de cima"`
	}
	edgeID struct {
		From  string `json:"from"`
		To    string `json:"to"`
		Async bool   `json:"async"`
		Label string `json:"label,omitempty"`
		// Position is only in a sequence diagram: the order of the message, from 1, which "index" cites.
		Position int `json:"position,omitempty" jsonschema:"só na sequência: a ordem da mensagem, a partir de 1; é o que index cita"`
	}

	// sceneEdited is the answer to an edit: the drawing as every change answers (version, new
	// code), the ids as they are now, and what came in, changed and went out.
	sceneEdited struct {
		sceneDetail
		Changes dsl.Preview `json:"changes" jsonschema:"o que entrou (added), mudou (changed) e saiu (removed) com esta chamada"`
	}

	editSceneIn struct {
		ID      string           `json:"id" jsonschema:"id do desenho"`
		Ops     []map[string]any `json:"ops" jsonschema:"de 1 a 50 operações, aplicadas em ordem; se uma falhar, nenhuma vale. Cada uma tem op e os campos dela"`
		Version *int64           `json:"version,omitempty" jsonschema:"versão lida: recusa a mudança se o desenho mudou desde então"`
	}
)

// idsOf is what the code of a drawing lets a caller cite.
func (s *Server) idsOf(ctx context.Context, code string) (*sceneIds, error) {
	if code == "" {
		return nil, nil
	}
	o, err := s.dsl.OutlineOf(ctx, code)
	var invalid *dsl.InvalidError
	if errors.As(err, &invalid) {
		// Code kept in a drawing reads back; if it does not, the caller still has the code.
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	out := &sceneIds{Nodes: []nodeID{}, Groups: []groupID{}, Edges: []edgeID{}}
	for _, n := range o.Nodes {
		out.Nodes = append(out.Nodes, nodeID{ID: n.ID, Label: n.Label, Group: n.Group})
	}
	for _, g := range o.Groups {
		out.Groups = append(out.Groups, groupID{ID: g.Key, Name: g.Name, Parent: g.Parent})
	}
	for i, e := range o.Edges {
		position := 0
		if o.Kind == dsl.KindSequence {
			position = i + 1
		}
		out.Edges = append(out.Edges, edgeID{From: e.From, To: e.To, Async: e.Async, Label: e.Label, Position: position})
	}
	return out, nil
}

// agentEdit applies operations to the code of a drawing. One that does not hold refuses all
// of them and says which and why; nothing is saved then. What the operations do not cite
// stays as it is, and so does what was drawn by hand.
func (s *Server) agentEdit(ctx context.Context, c *agentCall, id string, version *int64, ops []map[string]any) (sceneEdited, error) {
	if len(ops) == 0 || len(ops) > maxOps {
		return sceneEdited{}, refuse(http.StatusBadRequest, "send from 1 to %d operations", maxOps)
	}
	raw, err := json.Marshal(struct {
		Ops []map[string]any `json:"ops"`
	}{ops})
	if err != nil {
		return sceneEdited{}, refuse(http.StatusBadRequest, "the operations are not JSON")
	}
	if len(raw) > dsl.MaxSource {
		return sceneEdited{}, refuse(http.StatusRequestEntityTooLarge, "the operations are too large")
	}
	var changes dsl.Preview
	detail, err := s.agentRewrite(ctx, c, id, version, func(current func() (string, error)) (string, error) {
		code, err := current()
		if err != nil {
			return "", err
		}
		if code == "" {
			return "", refuse(http.StatusUnprocessableEntity, "this drawing has no code yet: send the whole code instead")
		}
		next, preview, err := s.dsl.EditFree(ctx, code, string(raw))
		var bad *dsl.EditError
		if errors.As(err, &bad) {
			return "", refuse(http.StatusUnprocessableEntity, "%s", opsRefusal(bad.Problems))
		}
		if err != nil {
			return "", err
		}
		changes = preview
		return next, nil
	})
	if err != nil {
		return sceneEdited{}, err
	}
	if detail.Code != nil {
		if detail.Ids, err = s.idsOf(ctx, *detail.Code); err != nil {
			return sceneEdited{}, err
		}
	}
	return sceneEdited{sceneDetail: detail, Changes: changes}, nil
}

// opsRefusal is the text of an edit the language refused: each reason on a line, the first ones
// only, and none longer than a line should be.
func opsRefusal(problems []string) string {
	var b strings.Builder
	b.WriteString("invalid operations, nothing was changed:")
	for i, p := range problems {
		if i == shownProblems {
			b.WriteString("\n- …and " + strconv.Itoa(len(problems)-shownProblems) + " more")
			break
		}
		if r := []rune(p); len(r) > maxProblemRunes {
			p = string(r[:maxProblemRunes]) + "…"
		}
		b.WriteString("\n- " + p)
	}
	return b.String()
}

func (s *Server) v1EditScene(w http.ResponseWriter, r *http.Request, c *agentCall) error {
	// What an edit answers, even when refused, tells what the code says.
	if !c.can(scopeRead) {
		return refuse(http.StatusForbidden, "editing by operations also needs the read scope")
	}
	var body struct {
		Ops     []map[string]any `json:"ops"`
		Version *int64           `json:"version"`
	}
	if !readJSON(w, r, &body) {
		return nil
	}
	out, err := s.agentEdit(r.Context(), c, r.PathValue("id"), body.Version, body.Ops)
	if err == nil {
		writeJSON(w, http.StatusOK, out)
	}
	return err
}
