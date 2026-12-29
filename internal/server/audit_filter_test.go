package server

import (
	"net/url"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/renatobardi/oute-draw/internal/store"
)

// seeded is one line written straight into the trail, at a time of the test's choice.
type seeded struct {
	id, action, actor string
	at                time.Time
}

func (e *env) line(ws, action, actor string, at time.Time) seeded {
	s := seeded{id: store.NewID(), action: action, actor: actor, at: at}
	e.sql(`INSERT INTO audit_events (id, workspace_id, actor_id, action, created_at) VALUES ($1, $2, nullif($3, '')::uuid, $4, $5)`, s.id, ws, actor, action, at)
	return s
}

// allPages walks every page of a filtered trail and gives the ids in the order they came.
func (e *env) allPages(who string, filter url.Values) (ids []string, pages int) {
	e.t.Helper()
	before := ""
	for {
		q := url.Values{}
		for k, v := range filter {
			q[k] = v
		}
		if before != "" {
			q.Set("before", before)
		}
		page := e.audit("/api/w/oute/audit?"+q.Encode(), who)
		for _, ev := range page.Events {
			ids = append(ids, ev.ID)
		}
		pages++
		if page.Next == "" {
			return ids, pages
		}
		if len(page.Events) != auditPage || pages > 20 {
			e.t.Fatalf("%s: a page of %d lines says there is a next one (page %d)", q.Encode(), len(page.Events), pages)
		}
		before = page.Next
	}
}

// The trail narrows by the kind of action, by the person and by the period, alone and
// together, and pages of it follow one another with nothing lost or repeated (#497). Every
// combination is walked against what the rows say.
func TestAuditFiltersEveryCombinationWithPages(t *testing.T) {
	e, a, b := twoTenants(t)
	boss, gone := e.me(alice).ID, e.me("saiu@exemplo.test").ID
	e.sql(`DELETE FROM memberships WHERE user_id = $1`, gone) // somebody who left keeps the lines
	e.srv.forgetUsers()

	day := func(n int) time.Time { return time.Date(2026, 12, n, 15, 0, 0, 0, time.UTC) }
	var rows []seeded
	for n := 1; n <= 20; n++ {
		for i, action := range []string{"scene.trashed", "link.created", "member.removed"} {
			for j, actor := range []string{boss, gone} {
				rows = append(rows, e.line(a, action, actor, day(n).Add(time.Duration(3*i+j)*time.Minute)))
			}
		}
		rows = append(rows, e.line(a, "platform.suspended", "", day(n).Add(time.Hour)))
		e.line(b, "scene.trashed", boss, day(n)) // the neighbour's: never in alice's answer
	}
	slices.SortFunc(rows, func(x, y seeded) int { return y.at.Compare(x.at) })

	actions := []string{"", "scene.trashed", "link.created", "platform.suspended", "token.created"}
	actors := []string{"", boss, gone, store.NewID()}
	froms := []time.Time{{}, day(5)}
	tos := []time.Time{{}, day(12), day(5)}
	checked, mostPages := 0, 0
	for _, action := range actions {
		for _, actor := range actors {
			for _, from := range froms {
				for _, to := range tos {
					q := url.Values{}
					if action != "" {
						q.Set("action", action)
					}
					if actor != "" {
						q.Set("actor", actor)
					}
					if !from.IsZero() {
						q.Set("from", from.Format(time.RFC3339))
					}
					if !to.IsZero() {
						q.Set("to", to.Format(time.RFC3339))
					}
					var want []string
					for _, r := range rows {
						// from is in the period, to is past it.
						if (action == "" || r.action == action) && (actor == "" || r.actor == actor) &&
							(from.IsZero() || !r.at.Before(from)) && (to.IsZero() || r.at.Before(to)) {
							want = append(want, r.id)
						}
					}
					got, pages := e.allPages(alice, q)
					checked, mostPages = checked+1, max(mostPages, pages)
					if !slices.Equal(got, want) {
						t.Errorf("%s: %d lines, want %d", q.Encode(), len(got), len(want))
					}
				}
			}
		}
	}
	if checked != 120 || mostPages < 3 {
		t.Fatalf("%d combinations, the longest with %d pages: the walk proves little", checked, mostPages)
	}
}

// A line says who by id, so the screen can ask for that person's lines; the platform's say nobody.
func TestAuditLinesSayWhoActed(t *testing.T) {
	e, a, _ := twoTenants(t)
	boss := e.me(alice).ID
	e.line(a, "platform.suspended", "", time.Now().Add(-time.Minute))
	e.line(a, "link.created", boss, time.Now())
	var page struct{ Events []struct{ ActorID string } }
	e.want(e.do("GET", "/api/w/oute/audit", alice, nil), 200).json(t, &page)
	if len(page.Events) != 2 || page.Events[0].ActorID != boss || page.Events[1].ActorID != "" {
		t.Fatalf("events: %+v", page.Events)
	}
}

// The filter by person offers whoever has lines in the trail, still a member or not, however
// old the line is, whatever the filter; never the platform, nor the neighbour's people.
func TestAuditSaysWhoHasLines(t *testing.T) {
	e, a, b := twoTenants(t)
	const left, long = "saiu@exemplo.test", "antigo@exemplo.test"
	boss, gone, old := e.me(alice).ID, e.me(left).ID, e.me(long).ID
	e.sql(`DELETE FROM memberships WHERE user_id = ANY($1::uuid[])`, []string{gone, old})
	e.srv.forgetUsers()
	// Somebody whose only line is past the first page.
	e.line(a, "link.created", old, time.Now().Add(-30*24*time.Hour))
	for i := range auditPage {
		e.line(a, "link.created", boss, time.Now().Add(-time.Duration(i+1)*time.Second))
	}
	e.line(a, "scene.trashed", gone, time.Now())
	e.line(a, "platform.suspended", "", time.Now())
	e.line(b, "link.created", e.me(bob).ID, time.Now())

	type answer struct {
		Next   string
		People *[]struct{ ID, Email string }
	}
	ask := func(query string) (out answer) {
		e.want(e.do("GET", "/api/w/oute/audit"+query, alice, nil), 200).json(t, &out)
		return out
	}
	want := []string{alice, long, left}
	slices.Sort(want)
	for _, query := range []string{"", "?action=scene.trashed", "?actor=" + gone} {
		people := ask(query).People
		var got []string
		if people != nil {
			for _, p := range *people {
				got = append(got, p.Email)
				if p.ID == "" {
					t.Errorf("%q: %s without id", query, p.Email)
				}
			}
		}
		if !slices.Equal(got, want) {
			t.Errorf("%q: people %v, want %v", query, got, want)
		}
	}
	// Only the first page brings the list.
	next := ask("").Next
	if next == "" || ask("?before="+next).People != nil {
		t.Errorf("the next page (%q) repeats the list of people", next)
	}
}

// Every action the trail writes is one that can be asked for.
func TestAuditFilterTakesEveryAction(t *testing.T) {
	e, _, _ := twoTenants(t)
	actions := []string{string(store.PlatformSuspend), string(store.PlatformReactivate), string(store.PlatformDelete)}
	for _, r := range auditRules {
		actions = append(actions, r.action)
		if r.purge != "" {
			actions = append(actions, r.purge)
		}
	}
	for _, action := range actions {
		if r := e.do("GET", "/api/w/oute/audit?action="+action, alice, nil); r.status != 200 {
			t.Errorf("action=%s = %d", action, r.status)
		}
	}
}

// What is not on the list is refused; and only who administers asks, filtered or not.
func TestAuditFilterRefusesWhatIsNotOnTheList(t *testing.T) {
	e, _, _ := twoTenants(t)
	hostile := []string{"x", "scene.trashed ", "Scene.trashed", "scene.%", "scene.trashed' OR '1'='1", "platform.nothing", strings.Repeat("a", 5000), "\x00",
		"2026-12-01", "2026-13-01T00:00:00Z", "infinity", "-4713-01-01T00:00:00Z", "12026-01-01T00:00:00Z"}
	for _, bad := range hostile {
		for _, key := range []string{"action", "actor", "from", "to"} {
			if r := e.do("GET", "/api/w/oute/audit?"+key+"="+url.QueryEscape(bad), alice, nil); r.status != 400 {
				t.Errorf("%s=%.40q = %d, want 400; %.120s", key, bad, r.status, r.body)
			}
		}
	}
	e.want(e.do("GET", "/api/w/oute/audit?from="+url.QueryEscape("2026-12-01T00:00:00-03:00"), alice, nil), 200)
	e.want(e.do("GET", "/api/w/vizinho/audit?action=scene.trashed", alice, nil), 404)
	e.want(e.do("GET", "/api/audit?action=scene.trashed", editor, nil), 403)
}
