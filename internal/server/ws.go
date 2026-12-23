package server

import (
	"context"
	"encoding/json"
	"net/http"
	"time"
	"unicode/utf8"

	"github.com/coder/websocket"

	"github.com/renatobardi/oute-draw/internal/hub"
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
	if s.hub.Count(sceneID) >= hub.MaxRoom {
		tooMany429(w, 5*time.Second)
		return
	}

	// Accept checks that Origin matches Host, so another site cannot open the socket
	// with the visitor's session.
	conn, err := websocket.Accept(w, r, nil)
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

	client, err := s.hub.Join(sceneID, hub.Peer{ID: store.NewID(), Name: a.Name, CanEdit: a.CanEdit, Guest: a.Guest, Call: mayCall(a)})
	if err != nil {
		_ = conn.Close(websocket.StatusTryAgainLater, "room is full")
		return
	}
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
