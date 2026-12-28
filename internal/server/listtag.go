package server

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/renatobardi/oute-draw/internal/store"
)

// The screens of a workspace ask for their lists again every 30 s (#496): each list carries
// a tag, and whoever sends it back in If-None-Match gets a 304 with no body while the list is
// the same. The tag is of what would be sent, salted with the workspace and the person, so
// one tag never stands for two people. The answer is still "no-store": no cache keeps it, and
// the page holds its own copy. The query runs either way; what a 304 saves is the transfer
// and the redraw.

// seenStep is how precise "last access" is for the tag of the members: asking for a list
// counts as access, so with the exact instant the tag would change on every cycle.
const seenStep = 5 * time.Minute

// writeList answers 200 with v, or 304 when the request already has it.
func (s *Server) writeList(w http.ResponseWriter, r *http.Request, u store.User, v any) {
	s.writeListAs(w, r, u, v, v)
}

// writeListAs is writeList with a tag made of named in place of v.
func (s *Server) writeListAs(w http.ResponseWriter, r *http.Request, u store.User, v, named any) {
	body, err := json.Marshal(v)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	of, err := json.Marshal(named)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	tag := listETag(store.WorkspaceOf(r.Context()), u.ID, of)
	h := w.Header()
	h.Set("ETag", tag)
	h.Set("Cache-Control", "no-store")
	if sameTag(r.Header.Get("If-None-Match"), tag) {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	h.Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(append(body, '\n'))
}

// seenRounded is the members as their tag sees them.
func seenRounded(users []store.User) []store.User {
	list := slices.Clone(users)
	for i := range list {
		list[i].LastSeenAt = list[i].LastSeenAt.Truncate(seenStep)
	}
	return list
}

func listETag(workspace, user string, body []byte) string {
	sum := sha256.New()
	_, _ = io.WriteString(sum, workspace+"\x00"+user+"\x00")
	_, _ = sum.Write(body)
	return `"` + hex.EncodeToString(sum.Sum(nil)[:16]) + `"`
}

// sameTag compares weakly: a proxy that compresses the answer marks its tag with "W/".
func sameTag(sent, tag string) bool {
	return strings.TrimPrefix(sent, "W/") == tag
}
