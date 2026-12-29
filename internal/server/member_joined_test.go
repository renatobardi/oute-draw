package server

import (
	"testing"
	"time"
)

// The members say when each one joined this workspace, which is not when the account was
// made: the screen orders by it (#497).
func TestMembersSayWhenTheyJoined(t *testing.T) {
	e, a, b := twoTenants(t)
	const both = "dos.dois@exemplo.test"
	e.want(e.do("GET", "/api/me", both, nil), 200)
	e.sql(`UPDATE users SET created_at = '2025-01-01T00:00:00Z' WHERE email = $1`, both)
	e.sql(`INSERT INTO memberships (workspace_id, user_id, role) SELECT $1, id, 'editor' FROM users WHERE email = $2 ON CONFLICT DO NOTHING`, a, both)
	e.sql(`INSERT INTO memberships (workspace_id, user_id, role) SELECT $1, id, 'editor' FROM users WHERE email = $2`, b, both)
	for ws, at := range map[string]string{a: "2026-03-01T00:00:00Z", b: "2026-07-01T00:00:00Z"} {
		e.sql(`UPDATE memberships SET created_at = $1 WHERE workspace_id = $2 AND user_id = (SELECT id FROM users WHERE email = $3)`, at, ws, both)
	}
	e.srv.forgetUsers()
	for path, c := range map[string]struct{ who, want string }{
		"/api/w/oute/users":    {alice, "2026-03-01T00:00:00Z"},
		"/api/w/vizinho/users": {bob, "2026-07-01T00:00:00Z"},
	} {
		var users []struct {
			Email    string    `json:"email"`
			JoinedAt time.Time `json:"joinedAt"`
		}
		e.want(e.do("GET", path, c.who, nil), 200).json(t, &users)
		seen := false
		for _, u := range users {
			if u.Email == both {
				seen = true
				if got := u.JoinedAt.UTC().Format(time.RFC3339); got != c.want {
					t.Errorf("%s: joined at %s, want %s", path, got, c.want)
				}
			}
		}
		if !seen {
			t.Errorf("%s: %s is not listed", path, both)
		}
	}
}
