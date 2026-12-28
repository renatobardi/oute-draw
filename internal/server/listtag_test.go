package server

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/renatobardi/oute-draw/internal/store"
)

// The lists a screen asks for again every 30 s (#496).
func TestListETag(t *testing.T) {
	e := setup(t)
	id := e.newScene("Primeiro")
	e.want(e.do("POST", "/api/collections", admin, map[string]string{"name": "Arquitetura"}), 201)
	for _, path := range []string{"/api/scenes", "/api/scenes?trash=1", "/api/collections", "/api/users", "/api/invites", "/api/tokens", "/api/tokens/calls", "/api/audit"} {
		first := e.want(e.do("GET", path, admin, nil), 200)
		tag := first.header.Get("ETag")
		if tag == "" || first.header.Get("Cache-Control") != "no-store" || first.header.Get("Content-Type") != "application/json" {
			t.Fatalf("%s: ETag %q, Cache-Control %q", path, tag, first.header.Get("Cache-Control"))
		}
		for _, sent := range []string{tag, "W/" + tag} {
			if again := e.want(e.do("GET", path, admin, nil, "If-None-Match", sent), http.StatusNotModified); len(again.body) != 0 {
				t.Errorf("%s: 304 with a body: %s", path, again.body)
			}
		}
		e.want(e.do("GET", path, admin, nil, "If-None-Match", `"outro"`), 200)
		// The tag opens nothing to whoever is not signed in.
		e.want(e.do("GET", path, "", nil, "If-None-Match", tag), http.StatusUnauthorized)
	}

	list := e.want(e.do("GET", "/api/scenes", admin, nil), 200)
	tag := list.header.Get("ETag")
	e.want(e.do("PATCH", "/api/scenes/"+id, admin, map[string]any{"title": "Renomeado"}), 204)
	renamed := e.want(e.do("GET", "/api/scenes", admin, nil, "If-None-Match", tag), 200)
	if renamed.header.Get("ETag") == tag {
		t.Error("renaming a drawing kept the tag")
	}

	// The same list for another person is another tag, and a role that may not see a list
	// gets no 304 for it.
	e.want(e.do("GET", "/api/scenes", editor, nil, "If-None-Match", renamed.header.Get("ETag")), 200)
	invites := e.want(e.do("GET", "/api/invites", admin, nil), 200).header.Get("ETag")
	e.want(e.do("GET", "/api/invites", editor, nil, "If-None-Match", invites), http.StatusForbidden)

}

// Asking for a list counts as access: alone, that must not change the members' tag at every
// cycle. What the screen shows still does.
func TestListETagOfMembersRoundsLastAccess(t *testing.T) {
	at := time.Date(2026, 1, 2, 10, 0, 1, 0, time.UTC)
	tag := func(seen time.Time, name string) string {
		b, err := json.Marshal(seenRounded([]store.User{{ID: "u", Name: name, LastSeenAt: seen}}))
		if err != nil {
			t.Fatal(err)
		}
		return listETag("w", "u", b)
	}
	if tag(at, "a") != tag(at.Add(4*time.Minute), "a") {
		t.Error("a later access in the same step changed the tag")
	}
	if tag(at, "a") == tag(at.Add(seenStep), "a") {
		t.Error("an access in the next step kept the tag")
	}
	if tag(at, "a") == tag(at, "b") {
		t.Error("a new name kept the tag")
	}
	if listETag("w", "u", nil) == listETag("x", "u", nil) || listETag("w", "u", nil) == listETag("w", "v", nil) {
		t.Error("the same content has one tag for two workspaces or two people")
	}
}

// Two workspaces: the tag of one never answers 304 in the other, and a change next door
// does not change it.
func TestListETagBetweenWorkspaces(t *testing.T) {
	e, _, _ := twoTenants(t)
	for _, list := range []string{"/scenes", "/scenes?trash=1", "/collections", "/users", "/invites", "/tokens", "/tokens/calls", "/audit"} {
		mine := e.want(e.do("GET", "/api/w/oute"+list, alice, nil), 200).header.Get("ETag")
		theirs := e.want(e.do("GET", "/api/w/vizinho"+list, bob, nil), 200).header.Get("ETag")
		if mine == "" || mine == theirs {
			t.Errorf("%s: tags %q and %q", list, mine, theirs)
		}
		e.want(e.do("GET", "/api/w/oute"+list, alice, nil, "If-None-Match", theirs), 200)
		// Nobody of the other workspace: the tag does not turn the 404 into a 304.
		e.want(e.do("GET", "/api/w/vizinho"+list, alice, nil, "If-None-Match", theirs), http.StatusNotFound)
	}
	mine := e.want(e.do("GET", "/api/w/oute/scenes", alice, nil), 200).header.Get("ETag")
	e.want(e.do("POST", "/api/w/vizinho/scenes", bob, map[string]string{"title": "do vizinho"}), 201)
	e.want(e.do("GET", "/api/w/oute/scenes", alice, nil, "If-None-Match", mine), http.StatusNotModified)
}
