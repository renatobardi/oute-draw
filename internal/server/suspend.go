package server

import (
	"net/http"
	"strings"

	"github.com/renatobardi/oute-draw/internal/store"
)

// door is how a request comes into a workspace.
type door int

const (
	doorMember door = iota
	doorPublic      // a share link or an embedded picture, without a login
	doorAgent       // an API token
)

// stillAllowed are the writes a member keeps in a suspended workspace: leaving it. (Taking
// the data out is a read.)
var stillAllowed = map[string]bool{"POST /api/leave": true}

// changes reports whether the request changes something in the workspace, or opens the live
// connection, through which people edit together.
func changes(r *http.Request) bool {
	return writes(r) || strings.HasSuffix(r.Pattern, "/ws")
}

// refusal is the one place that says what a workspace that is not active still answers, by
// each door: 0 lets the request in. Suspended: its members read, and nothing else goes
// through. Being deleted, or not found (the zero Workspace): it is not there for anybody.
func refusal(ws store.Workspace, d door, r *http.Request) int {
	switch {
	case ws.Status == "active":
		return 0
	case ws.Status == "suspended" && d == doorMember:
		if changes(r) && !stillAllowed[withoutWorkspace(r.Pattern)] {
			return http.StatusForbidden
		}
		return 0
	case ws.Status == "suspended" && d == doorAgent:
		return http.StatusForbidden
	case d == doorAgent:
		return http.StatusUnauthorized
	default:
		return http.StatusNotFound
	}
}

// suspendedMessage is what a 403 of refusal says; the screens translate it.
const suspendedMessage = "this workspace is suspended"
