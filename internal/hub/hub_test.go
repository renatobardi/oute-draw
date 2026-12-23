package hub

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"testing"
)

func join(t *testing.T, h *Hub, scene, id string) *Client {
	t.Helper()
	c, err := h.Join(scene, Peer{ID: id, Name: id, CanEdit: true}, "")
	if err != nil {
		t.Fatal(err)
	}
	return c
}

// drain empties what is waiting for the client and answers the messages.
func drain(c *Client) []string {
	var out []string
	for {
		select {
		case m, ok := <-c.Send:
			if !ok {
				return out
			}
			c.Took(m)
			out = append(out, string(m))
		default:
			return out
		}
	}
}

func message(kind string, size int) json.RawMessage {
	head := `{"t":"` + kind + `","p":"`
	return json.RawMessage(head + strings.Repeat("x", size-len(head)-2) + `"}`)
}

func TestJoinTellsWhoIsThereAndLeaveTellsTheOthers(t *testing.T) {
	h := New()
	a := join(t, h, "s", "a")
	b := join(t, h, "s", "b")
	if got := drain(a); len(got) != 2 || !strings.Contains(got[0], `"hello"`) || !strings.Contains(got[1], `"join"`) {
		t.Fatalf("a got %v", got)
	}
	if got := drain(b); len(got) != 1 || !strings.Contains(got[0], `"peers":[{"id":"a"`) {
		t.Fatalf("b got %v", got)
	}
	h.Leave("s", b)
	if got := drain(a); len(got) != 1 || got[0] != `{"id":"b","t":"leave"}` {
		t.Fatalf("a got %v", got)
	}
	h.Leave("s", a)
	if h.Count("s") != 0 || len(h.rooms) != 0 {
		t.Fatalf("the empty room was kept: %d rooms", len(h.rooms))
	}
}

func TestAMessageOverTheCeilingOfItsTypeIsNotRelayed(t *testing.T) {
	h := New()
	a, b := join(t, h, "s", "a"), join(t, h, "s", "b")
	drain(a)
	drain(b)
	for kind, limit := range map[string]int{
		"pointer": MaxPointer, "call": MaxOther, "rtc": MaxSignal, "doc-sync": MaxSignal,
		"doc-cursor": MaxSignal, "update": MaxUpdate, "doc": MaxUpdate, "desconhecido": MaxOther,
	} {
		if MaxSize(kind) != limit {
			t.Fatalf("%s: ceiling %d, want %d", kind, MaxSize(kind), limit)
		}
		if err := h.Relay("s", a, kind, "", message(kind, limit+1)); !errors.Is(err, ErrTooLarge) {
			t.Fatalf("%s over the ceiling: err = %v", kind, err)
		}
		if got := drain(b); len(got) != 0 {
			t.Fatalf("%s over the ceiling reached the room (%d bytes)", kind, len(got[0]))
		}
		if err := h.Relay("s", a, kind, "", message(kind, limit)); err != nil {
			t.Fatalf("%s at the ceiling: %v", kind, err)
		}
		if got := drain(b); len(got) != 1 {
			t.Fatalf("%s at the ceiling was not relayed", kind)
		}
	}
	// What is too large for a pointer is still too large when it claims no known type.
	if err := h.Relay("s", a, "", "", message("x", MaxOther+1)); !errors.Is(err, ErrTooLarge) {
		t.Fatalf("no type: err = %v", err)
	}
}

func TestAFullRoomRefusesOneMore(t *testing.T) {
	h := New()
	var first *Client
	for i := range MaxRoom {
		c := join(t, h, "cheia", fmt.Sprint(i))
		if i == 0 {
			first = c
		}
		// Each arrival is told to everyone: keep the queues short.
		drain(first)
	}
	if _, err := h.Join("cheia", Peer{ID: "a mais"}, ""); !errors.Is(err, ErrRoomFull) {
		t.Fatalf("err = %v, want ErrRoomFull", err)
	}
	if got := drain(first); len(got) != 0 {
		t.Fatalf("the refused arrival was announced: %v", got)
	}
	if h.Count("cheia") != MaxRoom {
		t.Fatalf("count = %d", h.Count("cheia"))
	}
	// Another scene is not affected, and leaving makes room.
	join(t, h, "outra", "x")
	h.Leave("cheia", first)
	join(t, h, "cheia", "agora cabe")
}

func TestASlowClientIsDroppedAndTheOthersKeepReceiving(t *testing.T) {
	h := New()
	from, slow, ok := join(t, h, "s", "from"), join(t, h, "s", "slow"), join(t, h, "s", "ok")
	got := 0
	for range queueLen + 10 {
		if err := h.Relay("s", from, "pointer", "", json.RawMessage(`{"t":"pointer"}`)); err != nil {
			t.Fatal(err)
		}
		got += len(drain(ok))
	}
	if got < queueLen+10 {
		t.Fatalf("the client that reads got %d messages", got)
	}
	// The slow one's queue was closed: its writer ends the connection.
	n := 0
	for range slow.Send {
		n++
	}
	if n > queueLen {
		t.Fatalf("%d messages were queued for the slow client", n)
	}
	if h.Count("s") != 2 {
		t.Fatalf("count = %d, want 2", h.Count("s"))
	}
	// Leaving after being dropped is harmless, and is told once.
	drain(from)
	h.Leave("s", slow)
	if got := drain(from); len(got) != 1 {
		t.Fatalf("leave told %d times", len(got))
	}
}

func TestAQueueHoldsAtMostItsBytes(t *testing.T) {
	h := New()
	from, slow := join(t, h, "s", "from"), join(t, h, "s", "slow")
	big := message("update", MaxUpdate)
	sent := 0
	for h.Count("s") == 2 {
		if err := h.Relay("s", from, "update", "", big); err != nil {
			t.Fatal(err)
		}
		if sent++; sent > 10 {
			t.Fatal("the slow client was never dropped")
		}
	}
	queued := 0
	for m := range slow.Send {
		queued += len(m)
	}
	if queued > MaxQueueBytes {
		t.Fatalf("%d bytes were waiting for one client, over %d", queued, MaxQueueBytes)
	}
}

func TestOnlyTheAddresseeGetsADirectMessage(t *testing.T) {
	h := New()
	a, b, c := join(t, h, "s", "a"), join(t, h, "s", "b"), join(t, h, "s", "c")
	drain(a)
	drain(b)
	drain(c)
	if err := h.Relay("s", a, "rtc", "b", json.RawMessage(`{"t":"rtc","to":"b"}`)); err != nil {
		t.Fatal(err)
	}
	if got := drain(b); len(got) != 1 || !strings.Contains(got[0], `"from":"a"`) {
		t.Fatalf("b got %v", got)
	}
	if got := drain(c); len(got) != 0 {
		t.Fatalf("c got %v", got)
	}
	_ = h.Relay("s", a, "rtc", "ninguém", json.RawMessage(`{"t":"rtc"}`))
	_ = h.Relay("vazia", a, "rtc", "", json.RawMessage(`{"t":"rtc"}`))
	if got := append(drain(b), drain(c)...); len(got) != 0 {
		t.Fatalf("a message to nobody arrived: %v", got)
	}
}

// Run with -race: many people come, speak and go in several scenes at once.
func TestManyAtOnce(t *testing.T) {
	h := New()
	var wg sync.WaitGroup
	for g := range 16 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			scene := fmt.Sprint("s", g%3)
			for i := range 200 {
				c, err := h.Join(scene, Peer{ID: fmt.Sprint(g, "-", i)}, "")
				if err != nil {
					t.Error(err)
					return
				}
				done := make(chan struct{})
				go func() {
					for m := range c.Send {
						c.Took(m)
					}
					close(done)
				}()
				_ = h.Relay(scene, c, "pointer", "", json.RawMessage(`{"t":"pointer"}`))
				_ = h.Relay(scene, c, "rtc", fmt.Sprint((g+1)%16, "-", i), json.RawMessage(`{"t":"rtc"}`))
				h.Notify(scene, "comments", nil)
				h.Count(scene)
				h.Leave(scene, c)
				<-done
			}
		}()
	}
	wg.Wait()
	if len(h.rooms) != 0 {
		t.Fatalf("%d rooms left behind", len(h.rooms))
	}
}
