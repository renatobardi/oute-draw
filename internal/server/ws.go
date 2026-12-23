package server

import (
	"context"
	"encoding/json"
	"net/http"
	"time"
	"unicode/utf8"

	"github.com/coder/websocket"

	"github.com/renatobardi/oute-draw/internal/hub"
	"github.com/renatobardi/oute-draw/internal/scene"
	"github.com/renatobardi/oute-draw/internal/store"
)

// Messages that change the drawing or its document need edit access, and so does the
// text cursor, which only an editor has; the rest (pointers, call signalling, asking for
// the document) is open to everyone in the room.
var editOnly = map[string]bool{"update": true, "doc": true, "doc-cursor": true}

func (s *Server) handleWS(w http.ResponseWriter, r *http.Request, sceneID string, a actor) {
	// The room is named by the id in the address, and the hub keeps no drawing: before
	// anyone joins, the drawing has to exist in the workspace the request works in. An id
	// of another workspace's drawing is, here, an id of nothing.
	if _, err := s.store.SceneOwner(r.Context(), sceneID); err != nil {
		s.fail(w, r, err)
		return
	}
	// Accept checks that Origin matches Host, so another site cannot open the socket
	// with the visitor's session.
	conn, err := websocket.Accept(w, r, nil)
	if err != nil {
		return
	}
	defer conn.CloseNow() //nolint:errcheck
	conn.SetReadLimit(16 << 20)

	client := s.hub.Join(sceneID, hub.Peer{ID: store.NewID(), Name: a.Name, CanEdit: a.CanEdit}, a.Key)
	defer s.hub.Leave(sceneID, client)

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()

	go func() {
		defer cancel()
		ping := time.NewTicker(25 * time.Second)
		defer ping.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case msg, ok := <-client.Send:
				if !ok {
					_ = conn.Close(websocket.StatusPolicyViolation, "too slow")
					return
				}
				wctx, done := context.WithTimeout(ctx, 10*time.Second)
				err := conn.Write(wctx, websocket.MessageText, msg)
				done()
				if err != nil {
					return
				}
			case <-ping.C:
				pctx, done := context.WithTimeout(ctx, 10*time.Second)
				err := conn.Ping(pctx)
				done()
				if err != nil {
					return
				}
			}
		}
	}()

	for {
		_, data, err := conn.Read(ctx)
		if err != nil {
			return
		}
		kind, to := envelope(data)
		if kind == "" || (editOnly[kind] && !a.CanEdit) {
			continue
		}
		if kind == "update" {
			if data = screenUpdate(data); data == nil {
				continue
			}
		}
		s.hub.Relay(sceneID, client, to, data)
	}
}

// envelope reads a message's type and addressee. The message is relayed as it came, so
// both must be read exactly as the browsers on the other side read them: a map keeps the
// key names as written, which a struct would not. An unreadable message has no type.
func envelope(data []byte) (kind, to string) {
	var frame map[string]json.RawMessage
	if !utf8.Valid(data) || json.Unmarshal(data, &frame) != nil {
		return "", ""
	}
	if json.Unmarshal(frame["t"], &kind) != nil {
		return "", ""
	}
	if raw, ok := frame["to"]; ok && json.Unmarshal(raw, &to) != nil {
		return "", ""
	}
	return kind, to
}

// screenUpdate applies the rules of a drawing to the elements of a live "update" before it
// is relayed: the other browsers hand those elements to the canvas and save them later.
// An element of a type outside the list is taken out, and customData and links are
// cleaned (scene.Safe); one with version fields out of range is taken out too
// (scene.ValidVersions). The save applies the same rules again, and the limit on the
// jump over the stored version, which a relay cannot know without reading the drawing.
// A message with nothing to change goes on as it came; one with nothing left, or without
// an element list, is not relayed (nil).
//
// The cost is one pass over a message the read limit already bounds.
func screenUpdate(data []byte) []byte {
	var frame map[string]json.RawMessage
	if json.Unmarshal(data, &frame) != nil {
		return nil
	}
	var elements []json.RawMessage
	if json.Unmarshal(frame["elements"], &elements) != nil || len(elements) == 0 {
		return nil
	}
	safe, _, changed := scene.Safe(elements)
	kept := make([]json.RawMessage, 0, len(safe))
	for _, el := range safe {
		if scene.ValidVersions(el) {
			kept = append(kept, el)
		}
	}
	if len(kept) == 0 {
		return nil
	}
	if !changed && len(kept) == len(safe) {
		return data
	}
	frame["elements"], _ = json.Marshal(kept)
	out, _ := json.Marshal(frame)
	return out
}
