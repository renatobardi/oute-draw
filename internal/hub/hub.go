// Package hub relays live collaboration messages between the people who have the
// same scene open. It keeps no scene state: persistence goes through the store, so
// losing a room loses nothing but cursors.
package hub

import (
	"encoding/json"
	"errors"
	"sync"
	"sync/atomic"
)

const (
	// MaxRoom is how many connections one scene holds at the same time.
	MaxRoom = 100
	// queueLen and MaxQueueBytes bound what waits for one connection's writer: a
	// connection that falls behind either of them is dropped.
	queueLen      = 256
	MaxQueueBytes = 16 << 20
)

// The ceiling of one message, by type. What the editor sends was measured against these
// (docs/limites.md): a pointer carries at most 100 selected ids, an update carries the
// elements that changed since the last one, 40 ms before.
const (
	// MaxUpdate holds about 6,000 ordinary elements in one message; it is also the
	// largest message a connection may send at all.
	MaxUpdate = 4 << 20
	// MaxSignal holds a session description of a call, a text cursor or a state vector.
	MaxSignal = 64 << 10
	// MaxPointer holds a pointer and the ids of what its owner selected.
	MaxPointer = 16 << 10
	// MaxOther is for a type this server does not know.
	MaxOther = 4 << 10
)

var maxSize = map[string]int{
	"update": MaxUpdate, "doc": MaxUpdate,
	"doc-sync": MaxSignal, "doc-cursor": MaxSignal, "rtc": MaxSignal,
	"pointer": MaxPointer,
	"call":    MaxOther,
}

// MaxSize is the largest message of a type that is relayed.
func MaxSize(kind string) int {
	if n, ok := maxSize[kind]; ok {
		return n
	}
	return MaxOther
}

var (
	// ErrRoomFull: the scene already holds MaxRoom connections.
	ErrRoomFull = errors.New("room is full")
	// ErrTooLarge: the message is over the ceiling of its type. The connection that
	// sent it is to be closed.
	ErrTooLarge = errors.New("message too large for its type")
)

type Peer struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	CanEdit bool   `json:"canEdit"`
	// Guest came in by a share link; the name is whatever the guest typed.
	Guest bool `json:"guest"`
	// Call: this connection takes part in voice calls. Whoever opens the connection
	// decides it; the hub only keeps the signalling of a call among those who do.
	Call bool `json:"call"`
}

// callOnly are the messages of a voice call: who is in it, and the handshake that
// opens the media connection between two of them.
var callOnly = map[string]bool{"call": true, "rtc": true}

type Client struct {
	Peer
	// Send is drained by the connection's writer, which reports each message it took
	// with Took; a full buffer drops the client.
	Send chan []byte
	// key says on whose behalf the connection is open (a member in a workspace, a share
	// link), so Kick can end it when that stops being true. It is never sent to anyone.
	key string
	// queued is the bytes waiting in Send.
	queued atomic.Int64
	// gone is guarded by the room's lock: Send was closed.
	gone bool
}

// Took tells the hub the writer took a message out of Send.
func (c *Client) Took(msg []byte) { c.queued.Add(-int64(len(msg))) }

// offer queues a message without waiting; false means the client cannot keep up.
func (c *Client) offer(msg []byte) bool {
	if c.queued.Load()+int64(len(msg)) > MaxQueueBytes {
		return false
	}
	select {
	case c.Send <- msg:
		c.queued.Add(int64(len(msg)))
		return true
	default:
		return false
	}
}

// room has its own lock, so a busy scene does not hold up the others.
type room struct {
	mu      sync.Mutex
	clients map[*Client]struct{}
}

// Hub's lock guards only the table of rooms. Lock order: hub, then room.
type Hub struct {
	mu    sync.RWMutex
	rooms map[string]*room
}

func New() *Hub { return &Hub{rooms: map[string]*room{}} }

func marshal(v any) []byte {
	b, _ := json.Marshal(v)
	return b
}

func (h *Hub) room(sceneID string) *room {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.rooms[sceneID]
}

// Join adds the client to the scene's room, tells it who is there and tells the
// others it arrived. A full room answers ErrRoomFull.
func (h *Hub) Join(sceneID string, p Peer, key string) (*Client, error) {
	c := &Client{Peer: p, Send: make(chan []byte, queueLen), key: key}
	// The room is locked before the table is released, so it cannot be emptied and
	// forgotten between the two.
	h.mu.Lock()
	r := h.rooms[sceneID]
	if r == nil {
		r = &room{clients: map[*Client]struct{}{}}
		h.rooms[sceneID] = r
	}
	r.mu.Lock()
	h.mu.Unlock()
	defer r.mu.Unlock()
	if len(r.clients) >= MaxRoom {
		return nil, ErrRoomFull
	}
	peers := make([]Peer, 0, len(r.clients))
	for other := range r.clients {
		peers = append(peers, other.Peer)
	}
	r.fanout(c, marshal(map[string]any{"t": "join", "peer": p}))
	r.clients[c] = struct{}{}
	c.offer(marshal(map[string]any{"t": "hello", "id": p.ID, "peers": peers}))
	return c, nil
}

func (h *Hub) Leave(sceneID string, c *Client) {
	h.mu.Lock()
	defer h.mu.Unlock()
	r := h.rooms[sceneID]
	if r == nil {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	// A slow client may already have been dropped by fanout; the others still need
	// to hear that it left.
	r.drop(c)
	r.fanout(nil, marshal(map[string]any{"t": "leave", "id": c.ID}))
	if len(r.clients) == 0 {
		delete(h.rooms, sceneID)
	}
}

// Kick ends every connection open on behalf of key, in every room: the access it came in
// with is gone (a revoked link, a member removed or given another role). The browser
// reconnects by itself and is judged again at the door. It returns how many it ended.
func (h *Hub) Kick(key string) int {
	if key == "" {
		return 0
	}
	return h.KickWhere(func(k string) bool { return k == key })
}

// KickWhere ends every connection whose key match accepts: all that came in through one
// workspace, when it is gone. Connections without a key are never matched.
func (h *Hub) KickWhere(match func(key string) bool) int {
	h.mu.Lock()
	defer h.mu.Unlock()
	n := 0
	for _, r := range h.rooms {
		r.mu.Lock()
		for c := range r.clients {
			if c.key != "" && match(c.key) {
				r.drop(c)
				n++
			}
		}
		r.mu.Unlock()
	}
	return n
}

// drop must be called with the room's lock held.
func (r *room) drop(c *Client) {
	if c.gone {
		return
	}
	c.gone = true
	delete(r.clients, c)
	close(c.Send)
}

// fanout must be called with the room's lock held. A client that cannot keep up is
// dropped: its writer sees the closed channel and ends the connection, and the
// client reconnects and reloads the scene.
func (r *room) fanout(except *Client, msg []byte) { r.fanoutIf(except, msg, nil) }

// fanoutIf is fanout to the clients that pass the test.
func (r *room) fanoutIf(except *Client, msg []byte, to func(*Client) bool) {
	for c := range r.clients {
		if c == except || (to != nil && !to(c)) {
			continue
		}
		if !c.offer(msg) {
			r.drop(c)
		}
	}
}

// Relay forwards a client message of the given type to the room, stamped with its
// sender. When to is set only that peer gets it (WebRTC signalling). A message over
// the ceiling of its type is not relayed and answers ErrTooLarge.
//
// The messages of a call go only from and to connections that take part in calls: from
// any other they are dropped, and no other receives them, addressed or not.
func (h *Hub) Relay(sceneID string, from *Client, kind, to string, raw json.RawMessage) error {
	if len(raw) > MaxSize(kind) {
		return ErrTooLarge
	}
	call := callOnly[kind]
	if call && !from.Call {
		return nil
	}
	r := h.room(sceneID)
	if r == nil {
		return nil
	}
	msg := marshal(map[string]any{"t": "relay", "from": from.ID, "m": raw})
	r.mu.Lock()
	defer r.mu.Unlock()
	if to == "" {
		if call {
			r.fanoutIf(from, msg, func(c *Client) bool { return c.Call })
		} else {
			r.fanout(from, msg)
		}
		return nil
	}
	for c := range r.clients {
		if c.ID == to {
			if call && !c.Call {
				return nil
			}
			if !c.offer(msg) {
				r.drop(c)
			}
			return nil
		}
	}
	return nil
}

// Notify sends a server event to everyone in the room, e.g. "comments" or "reload".
func (h *Hub) Notify(sceneID string, event string, extra map[string]any) {
	m := map[string]any{"t": event}
	for k, v := range extra {
		m[k] = v
	}
	if r := h.room(sceneID); r != nil {
		r.mu.Lock()
		defer r.mu.Unlock()
		r.fanout(nil, marshal(m))
	}
}

// Count is the number of people in a scene's room.
func (h *Hub) Count(sceneID string) int {
	if r := h.room(sceneID); r != nil {
		r.mu.Lock()
		defer r.mu.Unlock()
		return len(r.clients)
	}
	return 0
}
