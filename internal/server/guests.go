package server

import (
	"context"
	"strings"
	"time"
	"unicode"

	"golang.org/x/text/unicode/norm"
)

// guestMark is what the server adds to a guest's name where a name is all there is.
const guestMark = " (convidado)"

// guestMarked is the name with the mark, once.
func guestMarked(name string) string {
	if strings.HasSuffix(name, guestMark) {
		return name
	}
	// The mark is never cut off by the length a name may have.
	if r := []rune(name); len(r) > 200-len(guestMark) {
		name = string(r[:200-len(guestMark)])
	}
	return name + guestMark
}

// nameKey is a name as it is compared: letters and digits only, without case, accents,
// spacing or punctuation, so "ANA  Souza", "ana souza" and "Aná-Souza" are one name.
func nameKey(name string) string {
	var b strings.Builder
	for _, r := range norm.NFKD.String(name) {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			b.WriteRune(unicode.ToLower(r))
		}
	}
	return b.String()
}

// memberNamesFor is how long the list of members' names is kept before it is read again.
const memberNamesFor = 30 * time.Second

type memberNames struct {
	keys  map[string]bool
	until time.Time
}

// isMemberName reports whether the name reads as the name of a member of the workspace.
// Only that workspace counts: a mark given for a name of another one would tell the guest
// who has an account there. If the list cannot be read, every name is taken as a
// member's: the guest is marked.
func (s *Server) isMemberName(ctx context.Context, workspaceID, name string) bool {
	key := nameKey(name)
	if key == "" {
		return false
	}
	s.namesMu.Lock()
	defer s.namesMu.Unlock()
	known, ok := s.names[workspaceID]
	if !ok || time.Now().After(known.until) {
		all, err := s.store.MemberNames(ctx, workspaceID)
		if err != nil {
			s.log.Error("member names", "err", err)
			return true
		}
		known = memberNames{keys: make(map[string]bool, len(all)), until: time.Now().Add(memberNamesFor)}
		for _, n := range all {
			known.keys[nameKey(n)] = true
		}
		delete(known.keys, "")
		if s.names == nil {
			s.names = map[string]memberNames{}
		}
		s.names[workspaceID] = known
	}
	return known.keys[key]
}

// forgetNames makes the next guest name be compared with the members as they are now.
func (s *Server) forgetNames() {
	s.namesMu.Lock()
	s.names = nil
	s.namesMu.Unlock()
}
