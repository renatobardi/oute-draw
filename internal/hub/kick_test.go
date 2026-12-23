package hub

import (
	"sync"
	"testing"
)

func closed(c *Client) bool {
	for {
		select {
		case _, ok := <-c.Send:
			if !ok {
				return true
			}
		default:
			return false
		}
	}
}

// Kick ends the connections open on behalf of one key, in every room, and no other.
func TestKickEndsOnlyWhatCameInWithTheKey(t *testing.T) {
	h := New()
	a1 := h.Join("cena-1", Peer{ID: "a1", Name: "Ana"}, "user:ana@w1")
	a2 := h.Join("cena-2", Peer{ID: "a2", Name: "Ana"}, "user:ana@w1")
	elsewhere := h.Join("cena-3", Peer{ID: "a3", Name: "Ana"}, "user:ana@w2") // the same person, another workspace
	guest := h.Join("cena-1", Peer{ID: "g", Name: "Convidado"}, "link:1")
	anonymous := h.Join("cena-1", Peer{ID: "x", Name: "Sem chave"}, "")

	if n := h.Kick("user:ana@w1"); n != 2 {
		t.Fatalf("Kick ended %d connections, want 2", n)
	}
	if !closed(a1) || !closed(a2) {
		t.Error("a connection of the key is still open")
	}
	for name, c := range map[string]*Client{"the same person in another workspace": elsewhere, "the guest": guest, "the one without key": anonymous} {
		if closed(c) {
			t.Errorf("%s was ended too", name)
		}
	}
	// Hostile and empty keys end nobody: an empty key is not "everyone without one".
	for _, key := range []string{"", "user:ana", "user:ana@w1 ", "USER:ANA@W1", "link:", "*", "user:ana@w1\x00"} {
		if n := h.Kick(key); n != 0 {
			t.Errorf("Kick(%q) ended %d connections", key, n)
		}
	}
	if closed(anonymous) || closed(guest) {
		t.Error("a hostile key ended a connection")
	}
	// Kicking again is harmless, and so is leaving after being kicked.
	if n := h.Kick("user:ana@w1"); n != 0 {
		t.Errorf("a second Kick ended %d connections", n)
	}
	h.Leave("cena-1", a1)
	h.Leave("cena-2", a2)
	// The key is never told to the others in the room.
	late := h.Join("cena-1", Peer{ID: "late", Name: "Bia"}, "user:bia@w1")
	hello := string(<-late.Send)
	for _, secret := range []string{"link:1", "user:", "key"} {
		if contains(hello, secret) {
			t.Errorf("the hello tells %q: %s", secret, hello)
		}
	}
}

func contains(s, sub string) bool {
	for i := 0; i+len(sub) <= len(s); i++ {
		if s[i:i+len(sub)] == sub {
			return true
		}
	}
	return false
}

// Joining, relaying, leaving and kicking at the same time, for the race detector.
func TestKickUnderLoad(t *testing.T) {
	h := New()
	var wg sync.WaitGroup
	for g := 0; g < 16; g++ {
		wg.Add(1)
		go func(g int) {
			defer wg.Done()
			key := []string{"user:ana@w1", "link:1", ""}[g%3]
			for i := 0; i < 200; i++ {
				c := h.Join("cena", Peer{ID: "p"}, key)
				go func() {
					for range c.Send {
					}
				}()
				h.Relay("cena", c, "", []byte(`{"t":"pointer"}`))
				if i%7 == 0 {
					h.Kick("user:ana@w1")
				}
				h.Leave("cena", c)
			}
		}(g)
	}
	wg.Wait()
	h.mu.Lock()
	defer h.mu.Unlock()
	if len(h.rooms) != 0 {
		t.Errorf("%d rooms left after everyone went", len(h.rooms))
	}
}
