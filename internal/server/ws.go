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
	// Accept checks that Origin matches Host, so another site cannot open the socket
	// with the visitor's session.
	conn, err := websocket.Accept(w, r, nil)
	if err != nil {
		return
	}
	defer conn.CloseNow() //nolint:errcheck
	conn.SetReadLimit(16 << 20)

	client := s.hub.Join(sceneID, hub.Peer{ID: store.NewID(), Name: a.Name, CanEdit: a.CanEdit})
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

// screenUpdate checks the elements of a live "update" before it is relayed. The other
// browsers apply those elements and save them later, so one with version fields out
// of range is taken out here; the save applies the same rule again, and the limit on
// the jump over the stored version, which a relay cannot know without reading the
// drawing. A message with nothing wrong goes on as it came; one with nothing left, or
// without an element list, is not relayed (nil).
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
	kept := elements[:0]
	for _, el := range elements {
		if scene.ValidVersions(el) {
			kept = append(kept, el)
		}
	}
	if len(kept) == len(elements) {
		return data
	}
	if len(kept) == 0 {
		return nil
	}
	frame["elements"], _ = json.Marshal(kept)
	out, _ := json.Marshal(frame)
	return out
}
