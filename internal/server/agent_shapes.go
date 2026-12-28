package server

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"

	"github.com/renatobardi/oute-draw/internal/shapes"
	"github.com/renatobardi/oute-draw/internal/store"
)

// Free drawing for an agent (#390): shapes placed where it says, beside the diagram made by
// code or without one. The rules are in internal/shapes; here is the reading and the saving.

// shapesGuide is what an agent needs to draw without the language.
const shapesGuide = `Desenho livre: wireframe, esboço, ou qualquer forma num ponto escolhido por você. Para arquitetura e fluxo, prefira o diagrama por código, que se arruma sozinho.
Para um desenho só de formas, crie-o com o código vazio e depois inclua as formas.
Coordenadas em pixels: x cresce para a direita e y para baixo. Uma tela de celular tem perto de 360 × 640; de computador, 1280 × 800.
A ordem da lista é a da pintura: o que vem depois fica por cima. Ponha o fundo primeiro. Para mudar a ordem de uma forma que já existe, use update_elements com order: front (por cima de tudo) ou back (por baixo de tudo).
Um rectangle, ellipse ou diamond leva o próprio rótulo em text, centralizado: não crie um text solto por cima.
Uma arrow com from e to fica presa às formas e acompanha as duas; as pontas são calculadas. Para uma curva ou um desvio, dê points também.
sketch dá o traço de mão no editor; a imagem exportada mostra a mesma forma com traço liso, então não refaça por isso.
Uma line que termina no ponto em que começou é uma forma fechada, e pode ter fill.
Exemplo, um botão com título e uma seta:
  [{"id": "titulo", "type": "text", "x": 40, "y": 40, "text": "Entrar", "fontSize": 28},
   {"id": "botao", "type": "rectangle", "x": 40, "y": 100, "width": 280, "height": 48, "rounded": true, "fill": "#1f6cb0", "stroke": "#1f6cb0", "text": "Continuar", "textColor": "#ffffff"},
   {"id": "home", "type": "rectangle", "x": 480, "y": 84, "width": 160, "height": 80, "text": "Home"},
   {"type": "arrow", "from": "botao", "to": "home", "text": "clique"}]
Até 200 elementos por chamada. Uma chamada vale inteira ou não vale: um erro diz qual elemento, e nada é gravado.`

type shapeList struct {
	Version  int64           `json:"version"`
	Elements []shapes.Listed `json:"elements"`
}

// shapesChanged is the answer to a change: what was made or named, in the order asked.
type shapesChanged struct {
	sceneSummary
	IDs      []string `json:"ids" jsonschema:"os ids das formas, na ordem do pedido"`
	Warnings []string `json:"warnings,omitempty" jsonschema:"o que talvez não tenha ficado como você espera"`
}

func (s *Server) agentShapes(ctx context.Context, id string) (shapeList, error) {
	sc, err := s.liveScene(ctx, id)
	if err != nil {
		return shapeList{}, err
	}
	if elementBytes(sc.Elements) > maxCodeInput {
		return shapeList{}, refuse(http.StatusRequestEntityTooLarge, "this drawing is too large to be read as a list of shapes")
	}
	return shapeList{sc.Version, shapes.List(sc.Elements)}, nil
}

// agentReshape adds, changes or removes shapes; how says which.
func (s *Server) agentReshape(ctx context.Context, c *agentCall, id string, version *int64, how func([]json.RawMessage) (shapes.Result, error)) (shapesChanged, error) {
	var res shapes.Result
	after, err := s.agentSave(ctx, c, id, version, func(sc store.Scene) (store.ContentSave, error) {
		var err error
		res, err = how(sc.Elements)
		return store.ContentSave{Elements: res.Elements}, err
	})
	if err != nil {
		return shapesChanged{}, err
	}
	return shapesChanged{c.summary(after.SceneMeta), res.IDs, res.Warnings}, nil
}

func addShapes(in []shapes.Shape) func([]json.RawMessage) (shapes.Result, error) {
	return func(el []json.RawMessage) (shapes.Result, error) { return shapes.Add(el, in) }
}

func updateShapes(in []shapes.Shape) func([]json.RawMessage) (shapes.Result, error) {
	return func(el []json.RawMessage) (shapes.Result, error) { return shapes.Update(el, in) }
}

func removeShapes(ids []string) func([]json.RawMessage) (shapes.Result, error) {
	return func(el []json.RawMessage) (shapes.Result, error) { return shapes.Remove(el, ids) }
}

func elementBytes(elements []json.RawMessage) int {
	size := 0
	for _, el := range elements {
		size += len(el)
	}
	return size
}

// readShapes reads a body and refuses a key it does not know, as MCP does by the schema: a
// field spelled wrong would otherwise be a change that did not happen, and nobody told.
func readShapes(w http.ResponseWriter, r *http.Request, v any) (bool, error) {
	var raw json.RawMessage
	if !readJSONMax(w, r, &raw, maxAgentBody) {
		return false, nil
	}
	d := json.NewDecoder(bytes.NewReader(raw))
	d.DisallowUnknownFields()
	if err := d.Decode(v); err != nil {
		return false, refuse(http.StatusBadRequest, "%s", fmt.Sprintf("%.200s", err.Error()))
	}
	return true, nil
}

func (s *Server) v1Shapes(w http.ResponseWriter, r *http.Request, _ *agentCall) error {
	out, err := s.agentShapes(r.Context(), r.PathValue("id"))
	if err == nil {
		writeJSON(w, http.StatusOK, out)
	}
	return err
}

type shapesBody struct {
	Elements []shapes.Shape `json:"elements"`
	Version  *int64         `json:"version"`
}

func (s *Server) v1AddShapes(w http.ResponseWriter, r *http.Request, c *agentCall) error {
	var body shapesBody
	if ok, err := readShapes(w, r, &body); !ok {
		return err
	}
	return s.reshape(w, r, c, http.StatusCreated, body.Version, addShapes(body.Elements))
}

func (s *Server) v1UpdateShapes(w http.ResponseWriter, r *http.Request, c *agentCall) error {
	var body shapesBody
	if ok, err := readShapes(w, r, &body); !ok {
		return err
	}
	return s.reshape(w, r, c, http.StatusOK, body.Version, updateShapes(body.Elements))
}

func (s *Server) v1RemoveShapes(w http.ResponseWriter, r *http.Request, c *agentCall) error {
	var body struct {
		IDs     []string `json:"ids"`
		Version *int64   `json:"version"`
	}
	if ok, err := readShapes(w, r, &body); !ok {
		return err
	}
	return s.reshape(w, r, c, http.StatusOK, body.Version, removeShapes(body.IDs))
}

func (s *Server) reshape(w http.ResponseWriter, r *http.Request, c *agentCall, status int, version *int64, how func([]json.RawMessage) (shapes.Result, error)) error {
	out, err := s.agentReshape(r.Context(), c, r.PathValue("id"), version, how)
	if err == nil {
		writeJSON(w, status, out)
	}
	return err
}
