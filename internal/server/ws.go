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
// text cursor, which only an editor has. The messages of a voice call go only between
// those who may be in one (mayCall; the hub keeps them apart). The rest (pointers,
// asking for the document) is open to everyone in the room.
var editOnly = map[string]bool{"update": true, "doc": true, "doc-cursor": true}

// mayCall is the one place that says who takes part in a voice call: members who signed
// in. A guest of a share link, reading or editing, neither sends nor receives the
// signalling of a call, is not handed the media servers and is not shown the call.
// To let some guests in (say, those of an edit link, once someone in the call accepts
// them), change this and nothing else on the server: the hub, the scene's answer and
// the editor all follow what is decided here.
func mayCall(a actor) bool { return !a.Guest }

func (s *Server) handleWS(w http.ResponseWriter, r *http.Request, sceneID string, a actor) {
	// A guest's connections are counted per address and per link; a member's, per person.
	keys := map[string]int{}
	if a.Guest {
		keys["ip:"+s.clientIP(r)] = s.lim.connsPerIP
		keys["link:"+a.LinkID] = s.lim.connsPerLink
	} else if a.UserID != nil {
		keys["user:"+*a.UserID] = s.lim.connsPerUser
	}
	release, ok := s.live.take(keys)
	if !ok {
		tooMany429(w, 5*time.Second)
		return
	}
	defer release()
	// The room is named by the id in the address, and the hub keeps no drawing: before
	// anyone joins, the drawing has to exist in the workspace the request works in. An id
	// of another workspace's drawing is, here, an id of nothing.
	if _, err := s.store.SceneOwner(r.Context(), sceneID); err != nil {
		s.fail(w, r, err)
		return
	}
	if s.hub.Count(sceneID) >= hub.MaxRoom {
		tooMany429(w, 5*time.Second)
		return
	}

	// Accept checks that Origin matches Host, so another site cannot open the socket
	// with the visitor's session.
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{Subprotocols: []string{liveProtocol}})
	if err != nil {
		return
	}
	defer conn.CloseNow() //nolint:errcheck
	// Whoever cannot edit has nothing large to say.
	if a.CanEdit {
		conn.SetReadLimit(hub.MaxUpdate)
	} else {
		conn.SetReadLimit(hub.MaxSignal)
	}

	client, err := s.hub.Join(sceneID, hub.Peer{ID: store.NewID(), Name: a.Name, CanEdit: a.CanEdit, Guest: a.Guest, Call: mayCall(a)}, a.Key)
	if err != nil {
		_ = conn.Close(websocket.StatusTryAgainLater, "room is full")
		return
	}
	defer s.hub.Leave(sceneID, client)
	// A workspace suspended between the door and here ended its connections before this one
	// was among them: now that it is, the state is read again.
	if ws, _, err := s.workspaceNow(r.Context(), a.Workspace, false); err != nil || ws.Status != "active" {
		_ = conn.Close(websocket.StatusPolicyViolation, "the workspace is not active")
		return
	}

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	if !a.Until.IsZero() {
		// The connection ends with the proof it came in with, and the page asks again.
		defer time.AfterFunc(time.Until(a.Until), cancel).Stop()
	}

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
				client.Took(msg)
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

	meter := newMeter(s.lim, time.Now())
	for {
		// A message over the connection's ceiling ends the read, and the connection.
		_, data, err := conn.Read(ctx)
		if err != nil {
			return
		}
		// Over its allowance or over the ceiling of its type, the connection is closed:
		// the editor connects again and reloads the drawing.
		if !meter.allow(len(data), time.Now()) {
			_ = conn.Close(websocket.StatusPolicyViolation, "too many messages")
			return
		}
		kind, to := envelope(data)
		if len(data) > hub.MaxSize(kind) {
			_ = conn.Close(websocket.StatusMessageTooBig, "message too large")
			return
		}
		if kind == "" || (editOnly[kind] && !a.CanEdit) {
			continue
		}
		if kind == "update" {
			if data = screenUpdate(data); data == nil {
				continue
			}
		}
		if s.hub.Relay(sceneID, client, kind, to, data) != nil {
			_ = conn.Close(websocket.StatusMessageTooBig, "message too large")
			return
		}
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
