package server

import (
	"os"
	"slices"
	"strings"
	"testing"
)

// What the screens ask the lists for, the server takes (#497). Each line of the file is a
// request the screens of the workspace make: web/test/workspace-filters.test.mjs runs the
// screens themselves and writes down what they ask, with values off the list in the
// address, ids that are not the server's, each option of each field, typed searches and
// dates at the ends of what the field offers and of the year, in time zones from UTC-12 to
// UTC+14. None may be refused: a screen that asks what the server always refuses only
// shows an error, and "try again" repeats it.
func TestTheServerTakesWhatTheScreensAsk(t *testing.T) {
	e := setup(t)
	src, err := os.ReadFile("../../web/test/support/list-requests.txt")
	if err != nil {
		t.Fatal(err)
	}
	lines := strings.Fields(string(src))
	asked := map[string]int{}
	refused := 0
	for _, line := range lines {
		list, query, _ := strings.Cut(line, "?")
		if list != "scenes" && list != "audit" {
			t.Fatalf("%q is not a request of one of the two lists", line)
		}
		asked[list]++
		for _, key := range []string{"sort=", "owner=", "collection=", "q=", "trash=", "action=", "actor=", "from=", "to="} {
			if strings.Contains("&"+query, "&"+key) {
				asked[key]++
			}
		}
		if r := e.do("GET", "/api/"+line, admin, nil); r.status != 200 {
			refused++
			t.Errorf("%s = %d %.80s", line, r.status, r.body)
		}
	}
	// Every parameter of the two lists is in the walk, or it proves little.
	for _, key := range []string{"scenes", "audit", "sort=", "owner=", "collection=", "q=", "trash=", "action=", "actor=", "from=", "to="} {
		if asked[key] == 0 {
			t.Errorf("no request with %s in the file", key)
		}
	}
	if len(lines) < 300 {
		t.Errorf("only %d requests in the file", len(lines))
	}
	t.Logf("%d requests of the screens, %d refused", len(lines), refused)
}

// A search with a NUL is a search without it, on the list of the screens and on the list of
// the agents: both ask the same query, and Postgres keeps no NUL in text.
func TestSearchWithNULListsForScreensAndAgents(t *testing.T) {
	e := setup(t)
	e.newScene("ab")
	e.newScene("outro")
	secret := e.token(admin, "read").Secret
	for _, q := range []string{"a%00b", "%00ab%00", "%00"} {
		want := []string{"ab"}
		if q == "%00" {
			want = []string{"ab", "outro"} // nothing to search for: the whole list
		}
		got := e.titles("/api/scenes?q="+q, admin)
		slices.Sort(got)
		if !slices.Equal(got, want) {
			t.Errorf("screens, q=%s: %v, want %v", q, got, want)
		}
		r := e.agent("GET", "/api/v1/scenes?q="+q, secret, nil)
		if r.status != 200 {
			t.Errorf("agents, q=%s = %d %.80s", q, r.status, r.body)
			continue
		}
		var list []sceneSummary
		r.json(t, &list)
		got = nil
		for _, s := range list {
			got = append(got, s.Title)
		}
		slices.Sort(got)
		if !slices.Equal(got, want) {
			t.Errorf("agents, q=%s: %v, want %v", q, got, want)
		}
	}
}
