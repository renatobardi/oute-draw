package server

import (
	"cmp"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"golang.org/x/crypto/bcrypt"

	"github.com/renatobardi/oute-draw/internal/store"
)

// actor is whoever is acting on one scene: a workspace member or a share-link guest.
type actor struct {
	UserID     *string
	Name       string
	CanEdit    bool
	CanComment bool
	// Admin may delete other people's comments.
	Admin bool
	Guest bool
	// LinkID is, for a guest, the link they came in by.
	LinkID string
	// SharedBy is, for a guest, who created the link.
	SharedBy string
	// Until is when the access ends by itself: a password proof expires. Zero = it does not.
	Until time.Time
	// Workspace is the workspace of the scene: the one the request works in.
	Workspace string
	// Key names the access the actor came in with, for the hub to end a live connection
	// when that access is gone (hub.Kick).
	Key string
}

// A role belongs to a membership: the same person may be owner of one workspace and viewer
// of another.
var roleRank = map[string]int{"viewer": 1, "editor": 2, "admin": 3, "owner": 4}

// isAdmin reports whether the role administers the workspace.
func isAdmin(role string) bool { return roleRank[role] >= roleRank["admin"] }

func memberKey(userID, workspaceID string) string { return "user:" + userID + "@" + workspaceID }
func linkKey(linkID, workspaceID string) string   { return "link:" + linkID + "@" + workspaceID }

// kickWorkspace ends every live connection that came in through the workspace, of members
// and of guests alike.
func (s *Server) kickWorkspace(workspaceID string) {
	s.hub.KickWhere(func(key string) bool { return strings.HasSuffix(key, "@"+workspaceID) })
}

// identity is the e-mail and the name of who is signed in; "" when nobody is. In proxy
// mode it is the e-mail header oauth2-proxy sets, believed when the request proves that it
// came through the proxy (fromProxy). Without DRAW_PROXY_SECRET there is no proof: the
// deployment must make sure nothing else can reach the app and that the edge strips that
// header from client requests.
func (s *Server) identity(r *http.Request) (email, name string) {
	email = s.cfg.DevEmail
	if s.cfg.AuthMode == "proxy" {
		email = strings.ToLower(strings.TrimSpace(r.Header.Get(s.cfg.EmailHeader)))
		name = strings.TrimSpace(r.Header.Get(s.cfg.NameHeader))
		if email != "" && len(s.cfg.ProxySecret) > 0 && !s.fromProxy(r) {
			// Once a minute, and without the address: if this shows up with people locked out,
			// the two containers do not have the same secret.
			if s.unprovedLog.allow("") {
				s.log.Warn("identity header without the proof of the login proxy: refused (DRAW_PROXY_SECRET, docs/deploy.md)")
			}
			return "", ""
		}
	}
	if !strings.Contains(email, "@") {
		return "", ""
	}
	if name == "" {
		name = email[:strings.Index(email, "@")]
	}
	return email, name
}

// fromProxy reports whether the login proxy vouches for the identity of the request. With
// OAUTH2_PROXY_BASIC_AUTH_PASSWORD the proxy adds a Basic credential with the secret to every
// request of a signed-in person, and to no other. In this setup it does not drop the headers
// the client sent (it would drop the API tokens too): it appends its own to them, after a
// comma. So the credential is looked for among all, and an e-mail header that is not one
// single value was touched by the client and proves nothing.
func (s *Server) fromProxy(r *http.Request) bool {
	if v := r.Header.Values(s.cfg.EmailHeader); len(v) != 1 || strings.Contains(v[0], ",") {
		return false
	}
	want, found := sha256.Sum256(s.cfg.ProxySecret), false
	for _, c := range credentials(r) {
		one := http.Request{Header: http.Header{"Authorization": {c}}}
		if _, password, ok := one.BasicAuth(); ok {
			got := sha256.Sum256([]byte(password))
			found = subtle.ConstantTimeCompare(got[:], want[:]) == 1 || found
		}
	}
	return found
}

// credentials are the values of the Authorization header, one by one: the login proxy
// appends its own to the client's after a comma, which no credential we read has in it.
func credentials(r *http.Request) []string {
	list := strings.Split(strings.Join(r.Header.Values("Authorization"), ","), ",")
	for i := range list {
		list[i] = strings.TrimSpace(list[i])
	}
	return list
}

// currentUser resolves the signed-in user (identity), creating them on their first request.
func (s *Server) currentUser(r *http.Request) (store.User, bool) {
	email, name := s.identity(r)
	if email == "" {
		return store.User{}, false
	}
	s.usersMu.Lock()
	c, ok := s.users[email]
	s.usersMu.Unlock()
	if ok && time.Now().Before(c.expires) {
		s.noteAccount(r, email)
		return c.user, true
	}
	u, err := s.store.EnsureUser(r.Context(), email, name)
	if err != nil {
		s.log.Error("ensure user", "err", err)
		return store.User{}, false
	}
	// With signup closed, the deployment chose who gets in, and each of them enters the first
	// workspace on their first sign-in; only then, so that who was taken out of it stays
	// out. With signup open, signing in makes nobody a member of anything.
	// The admins it configured are admins there on every sign-in.
	admin := s.cfg.AdminEmails[email] || s.cfg.AuthMode == "dev"
	if s.first != "" {
		role := s.cfg.DefaultRole
		if admin {
			role = "admin"
		}
		if u.New && s.cfg.Signup != "open" {
			err = s.store.EnsureMember(r.Context(), s.first, u.ID, role)
		} else if admin {
			err = s.store.EnsureAdmin(r.Context(), s.first, u.ID)
		}
		if err != nil {
			s.log.Error("ensure member", "err", err)
			return store.User{}, false
		}
	}
	s.usersMu.Lock()
	s.users[email] = cachedUser{user: u, expires: time.Now().Add(30 * time.Second)}
	s.usersMu.Unlock()
	s.noteAccount(r, email)
	return u, true
}

func (s *Server) forgetUsers() {
	s.usersMu.Lock()
	clear(s.users)
	clear(s.roles)
	clear(s.spaces)
	clear(s.accepted)
	s.forgets++
	s.usersMu.Unlock()
	s.forgetNames()
}

// How long a role or a workspace read from the database is believed. A change made
// through this server forgets them at once (forgetUsers).
const accessTTL = 30 * time.Second

type cachedRole struct {
	role    string // "" = not a member
	expires time.Time
}

type cachedSpace struct {
	ws      store.Workspace
	found   bool
	expires time.Time
}

// workspace finds a workspace by its id or, with bySlug, by the name in its address.
func (s *Server) workspace(ctx context.Context, name string, bySlug bool) (store.Workspace, bool, error) {
	key := "id:" + name
	if bySlug {
		key = "slug:" + name
	}
	s.usersMu.Lock()
	c, ok := s.spaces[key]
	s.usersMu.Unlock()
	if ok && time.Now().Before(c.expires) {
		return c.ws, c.found, nil
	}
	return s.workspaceNow(ctx, name, bySlug)
}

// workspaceNow is workspace straight from the database: what decides whether something may
// be written, or shown without a login, does not wait for a memory to expire.
func (s *Server) workspaceNow(ctx context.Context, name string, bySlug bool) (store.Workspace, bool, error) {
	key := "id:" + name
	if bySlug {
		key = "slug:" + name
	}
	s.usersMu.Lock()
	forgets := s.forgets
	s.usersMu.Unlock()
	var ws store.Workspace
	var err error
	if bySlug {
		// Only what could be a slug reaches the database, and the cache.
		if !store.ValidSlug(name) {
			return ws, false, nil
		}
		ws, err = s.store.WorkspaceBySlug(ctx, name)
	} else {
		ws, err = s.store.WorkspaceByID(ctx, name)
	}
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		return ws, false, err
	}
	found := err == nil
	s.usersMu.Lock()
	if s.forgets == forgets {
		s.spaces[key] = cachedSpace{ws: ws, found: found, expires: time.Now().Add(accessTTL)}
	}
	s.usersMu.Unlock()
	return ws, found, nil
}

// roleIn is the role of a person in a workspace; "" when they are not a member.
func (s *Server) roleIn(ctx context.Context, workspaceID, userID string) (string, error) {
	key := memberKey(userID, workspaceID)
	s.usersMu.Lock()
	c, ok := s.roles[key]
	forgets := s.forgets
	s.usersMu.Unlock()
	if ok && time.Now().Before(c.expires) {
		return c.role, nil
	}
	role, err := s.store.Membership(ctx, workspaceID, userID)
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		return "", err
	}
	s.usersMu.Lock()
	if s.forgets == forgets {
		s.roles[key] = cachedRole{role: role, expires: time.Now().Add(accessTTL)}
	}
	s.usersMu.Unlock()
	return role, nil
}

func writes(r *http.Request) bool {
	return r.Method != http.MethodGet && r.Method != http.MethodHead && r.Method != http.MethodOptions
}

// member is the one door of the workspace routes: who is asking, which workspace the
// request is about, and the role the person has in it. The workspace is the one named in
// the address (/api/w/{workspace}/…); an address from before workspaces names none and
// means the first one. The user comes back with that role.
//
// Not being a member answers 404, like a workspace that does not exist: nobody learns
// from here which slugs are taken. A suspended workspace can be read and not written
// (refusal), and a request that changes something reads the state from the database.
func (s *Server) member(r *http.Request) (store.User, store.Workspace, int) {
	u, ok := s.currentUser(r)
	if !ok {
		return u, store.Workspace{}, http.StatusUnauthorized
	}
	name, bySlug := s.first, false
	if strings.Contains(r.Pattern, "{workspace}") {
		name, bySlug = r.PathValue("workspace"), true
	}
	find := s.workspace
	if changes(r) {
		find = s.workspaceNow
	}
	ws, _, err := find(r.Context(), name, bySlug)
	if err != nil {
		s.log.Error("workspace lookup", "err", err)
		return u, ws, http.StatusInternalServerError
	}
	refused := refusal(ws, doorMember, r)
	if refused == http.StatusNotFound {
		return u, ws, refused
	}
	role, err := s.roleIn(r.Context(), ws.ID, u.ID)
	if err != nil {
		s.log.Error("membership lookup", "err", err)
		return u, ws, http.StatusInternalServerError
	}
	if role == "" {
		return u, ws, http.StatusNotFound
	}
	u.Role = role
	return u, ws, refused
}

func (s *Server) withUser(minRole string, h func(http.ResponseWriter, *http.Request, store.User)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		u, ws, status := s.member(r)
		switch status {
		case 0:
		case http.StatusUnauthorized:
			writeError(w, status, "sign in required")
			return
		case http.StatusForbidden:
			writeError(w, status, suspendedMessage)
			return
		default:
			writeError(w, status, http.StatusText(status))
			return
		}
		if roleRank[u.Role] < roleRank[minRole] {
			writeError(w, http.StatusForbidden, "your role does not allow this")
			return
		}
		h(w, r.WithContext(store.WithWorkspace(r.Context(), ws.ID)), u)
	}
}

// withAccount is the door of what belongs to the person and to no workspace (who am I, my
// profile): signing in is enough. The role is the one in the first workspace, as the
// screens from before workspaces expect, and empty for who is not in it.
func (s *Server) withAccount(h func(http.ResponseWriter, *http.Request, store.User)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		u, ok := s.currentUser(r)
		if !ok {
			writeError(w, http.StatusUnauthorized, "sign in required")
			return
		}
		role, err := s.roleIn(r.Context(), s.first, u.ID)
		if err != nil {
			s.fail(w, r, err)
			return
		}
		u.Role = role
		h(w, r, u)
	}
}

func (s *Server) memberAccess(r *http.Request) (string, actor, int) {
	u, ws, status := s.member(r)
	if status != 0 {
		return "", actor{}, status
	}
	return r.PathValue("id"), actor{
		UserID: &u.ID, Name: u.Name,
		CanEdit: roleRank[u.Role] >= roleRank["editor"] && ws.Status == "active", CanComment: true,
		Admin:     isAdmin(u.Role),
		Workspace: ws.ID, Key: memberKey(u.ID, ws.ID),
	}, 0
}

// liveLink resolves a share token to its link. A link into a workspace that is suspended
// or being deleted opens nothing, like a link that never was.
func (s *Server) liveLink(r *http.Request) (store.ShareLink, error) {
	link, err := s.store.ShareByToken(r.Context(), r.PathValue("token"))
	if err != nil {
		return link, err
	}
	ws, _, err := s.workspaceNow(r.Context(), link.WorkspaceID, false)
	if err != nil {
		return store.ShareLink{}, err
	}
	if refusal(ws, doorPublic, r) != 0 {
		return store.ShareLink{}, store.ErrNotFound
	}
	return link, nil
}

// linkAccess admits the holder of a live share token. A password-protected link
// also needs the proof handed out by handleShareUnlock.
func (s *Server) linkAccess(r *http.Request) (string, actor, int) {
	link, err := s.knownLink(r)
	if err != nil {
		if errors.Is(err, errLinkBusy) {
			return "", actor{}, http.StatusTooManyRequests
		}
		if !errors.Is(err, store.ErrNotFound) {
			s.log.Error("share lookup", "err", err)
			return "", actor{}, http.StatusInternalServerError
		}
		return "", actor{}, http.StatusNotFound
	}
	live := offered(r)
	var until time.Time
	if link.HasPassword {
		var ok bool
		if until, ok = s.proofUntil(link, cmp.Or(r.Header.Get("X-Share-Access"), live.access, r.URL.Query().Get("access")), time.Now()); !ok {
			return "", actor{}, http.StatusUnauthorized
		}
	}
	name := live.name
	if name == "" {
		// The query is how a page from before #291, still open, says it on the live connection.
		name = cmp.Or(r.Header.Get("X-Guest-Name"), r.URL.Query().Get("name"))
		if dec, err := url.QueryUnescape(name); err == nil {
			name = dec
		}
	}
	s.noteLink(r, link.ID)
	edit := link.Mode == "edit"
	name = cleanTitle(name, "Convidado")
	// A guest picks the name; one that reads as a member's is marked, so it cannot pass
	// for that member wherever only the name is shown.
	if s.isMemberName(r.Context(), link.WorkspaceID, name) {
		name = guestMarked(name)
	}
	return link.SceneID, actor{
		Name: name, CanEdit: edit, CanComment: edit, Guest: true, LinkID: link.ID, SharedBy: link.SharedBy, Until: until,
		Workspace: link.WorkspaceID, Key: linkKey(link.ID, link.WorkspaceID),
	}, 0
}

// proofTTL is how long the proof of a link's password lasts. After it, the page asks for
// the password again.
const proofTTL = 12 * time.Hour

// shareProof says that the password of the link was given, until a moment: the moment, a
// dot and a MAC over it. It is bound to the link and to its current password hash, so
// changing or removing the link invalidates every proof handed out before.
func (s *Server) shareProof(l store.ShareLink, until time.Time) string {
	at := strconv.FormatInt(until.Unix(), 10)
	m := hmac.New(sha256.New, s.cfg.Secret)
	m.Write([]byte("oute-draw share proof v2\x00" + l.ID + "\x00" + l.PasswordHash + "\x00" + at))
	return at + "." + hex.EncodeToString(m.Sum(nil))
}

// proofUntil checks a proof and says until when it is good.
func (s *Server) proofUntil(l store.ShareLink, proof string, now time.Time) (time.Time, bool) {
	at, _, ok := strings.Cut(proof, ".")
	if !ok {
		if now.Before(s.oldProofs) && hmac.Equal([]byte(proof), []byte(s.oldShareProof(l))) {
			return s.oldProofs, true
		}
		return time.Time{}, false
	}
	secs, err := strconv.ParseInt(at, 10, 64)
	if err != nil {
		return time.Time{}, false
	}
	until := time.Unix(secs, 0)
	if !hmac.Equal([]byte(proof), []byte(s.shareProof(l, until))) || !now.Before(until) {
		return time.Time{}, false
	}
	return until, true
}

// oldProofGrace is how long after the deploy of #291 the proofs of before, which never
// expired, are still taken: whoever was editing in an open page goes on saving. Once it
// has passed in production, this, oldShareProof and Server.oldProofs can go.
const oldProofGrace = 24 * time.Hour

func (s *Server) oldShareProof(l store.ShareLink) string {
	m := hmac.New(sha256.New, s.cfg.Secret)
	m.Write([]byte(l.ID + "\x00" + l.PasswordHash))
	return hex.EncodeToString(m.Sum(nil))
}

// oldProofsUntil counts from the migration that came with #291, so a restart does not
// extend it. Without an answer, no old proof is taken.
func oldProofsUntil(st *store.Store, log *slog.Logger) time.Time {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	at, err := st.MigratedAt(ctx, "0023_link_token_hash.sql")
	if err != nil {
		log.Error("old link proofs refused", "err", err)
		return time.Time{}
	}
	return at.Add(oldProofGrace)
}

// liveProtocol is the subprotocol of a guest's live connection. A browser cannot add a
// header to a WebSocket, and an address ends up in access logs; so the page offers, next to
// this name, two more "subprotocols" that carry what the other requests send in headers:
// "access.<proof>" and "name.<base64url of the guest's name>". They are read before the
// connection is accepted, and the answer names only this one.
const liveProtocol = "oute-draw"

type offer struct{ access, name string }

func offered(r *http.Request) offer {
	var o offer
	for _, p := range strings.Split(strings.Join(r.Header.Values("Sec-WebSocket-Protocol"), ","), ",") {
		p = strings.TrimSpace(p)
		if v, ok := strings.CutPrefix(p, "access."); ok {
			o.access = v
		} else if v, ok := strings.CutPrefix(p, "name."); ok {
			if b, err := base64.RawURLEncoding.DecodeString(v); err == nil && utf8.Valid(b) {
				o.name = string(b)
			}
		}
	}
	return o
}

// knownLink resolves a link's token and counts the request against the link's
// allowance. It runs before a body is read: an unknown token never has one read.
func (s *Server) knownLink(r *http.Request) (store.ShareLink, error) {
	link, err := s.liveLink(r)
	if err != nil {
		return store.ShareLink{}, err
	}
	if !s.publicLink.allow(link.ID) {
		return store.ShareLink{}, errLinkBusy
	}
	return link, nil
}

// errLinkBusy: the link is over its allowance of requests.
var errLinkBusy = errors.New("link over its rate limit")

func (s *Server) handleShareInfo(w http.ResponseWriter, r *http.Request) {
	link, err := s.knownLink(r)
	if err != nil {
		s.failLink(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"mode": link.Mode, "hasPassword": link.HasPassword})
}

func (s *Server) handleShareUnlock(w http.ResponseWriter, r *http.Request) {
	link, err := s.knownLink(r)
	if err != nil {
		s.failLink(w, r, err)
		return
	}
	var body struct {
		Password string `json:"password"`
	}
	if !readQuickJSON(w, r, &body, maxUnlockBody) {
		return
	}
	// Tries are counted per address and per link, and one that has to wait is refused
	// before the password is looked at.
	ip := "ip:" + s.clientIP(r)
	if wait := max(s.unlockLink.waiting(link.ID), s.unlockIP.try(ip)); wait > 0 {
		tooMany429(w, wait)
		return
	}
	if wait := s.unlockLink.try(link.ID); wait > 0 {
		tooMany429(w, wait)
		return
	}
	right := false
	if link.HasPassword && len(body.Password) <= 72 {
		// Checking a password costs processor time: few at once.
		release, ok := takeSlot(r.Context(), s.unlockSlot, s.lim.unlockWait)
		if !ok {
			busy(w)
			return
		}
		s.unlockChecks.Add(1)
		right = bcrypt.CompareHashAndPassword([]byte(link.PasswordHash), []byte(body.Password)) == nil
		release()
	}
	if !right {
		writeError(w, http.StatusUnauthorized, "wrong password")
		return
	}
	s.unlockIP.clear(ip)
	s.unlockLink.clear(link.ID)
	writeJSON(w, http.StatusOK, map[string]string{"access": s.shareProof(link, time.Now().Add(proofTTL))})
}

// failLink is fail for the two routes the share page reads: a dead link also says
// why. The status stays 404, and only the holder of the token learns the reason.
func (s *Server) failLink(w http.ResponseWriter, r *http.Request, err error) {
	unread(w, r)
	reason := ""
	switch {
	case errors.Is(err, errLinkBusy):
		tooMany429(w, time.Second)
		return
	case errors.Is(err, store.ErrLinkExpired):
		reason = "expired"
	case errors.Is(err, store.ErrLinkRevoked):
		reason = "revoked"
	default:
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusNotFound, map[string]string{"error": "not found", "reason": reason})
}

// ---------------------------------------------------------------- members

// The pace at which one account may create workspaces, on top of how many it may own.
const (
	workspacesPerMinute = 1
	workspacesBurst     = 3
	// The same by address: a workshop where everybody starts at once still fits.
	workspacesPerIPHour  = 20
	workspacesPerIPBurst = 20
)

// accountKey is AccountKey with the secret of this server.
func (s *Server) accountKey(email string) []byte { return AccountKey(s.cfg.Secret, email) }

// handleCreateWorkspace makes a workspace for whoever asks, who becomes its owner. It
// exists only where signup is open.
func (s *Server) handleCreateWorkspace(w http.ResponseWriter, r *http.Request, u store.User) {
	if s.cfg.Signup != "open" {
		writeError(w, http.StatusForbidden, "creating workspaces is not open on this server")
		return
	}
	if !s.spaceLimit.allow(u.ID) {
		w.Header().Set("Retry-After", "60")
		writeError(w, http.StatusTooManyRequests, "too many workspaces created in a short time")
		return
	}
	// Accounts are free to make: the address they come from has an allowance of its own.
	if !s.spaceIPLimit.allow(s.clientIP(r)) {
		w.Header().Set("Retry-After", "600")
		writeError(w, http.StatusTooManyRequests, "too many workspaces created in a short time")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4<<10)
	var body struct {
		Name string `json:"name"`
		Slug string `json:"slug"`
	}
	if json.NewDecoder(r.Body).Decode(&body) != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	name, ok := workspaceName(w, body.Name)
	if !ok {
		return
	}
	// The address is taken as sent: nothing is trimmed or folded into something acceptable.
	slug := body.Slug
	if !store.ValidSlug(slug) {
		writeError(w, http.StatusBadRequest, "the address must have 3 to 40 lower-case letters, digits or hyphens, and not be a reserved name")
		return
	}
	ws, err := s.store.CreateWorkspace(r.Context(), slug, name, u.ID, s.accountKey(u.Email), s.cfg.MaxWorkspaces)
	switch {
	case errors.Is(err, store.ErrSlugTaken):
		writeError(w, http.StatusConflict, "that address is taken")
		return
	case errors.Is(err, store.ErrTooMany):
		writeError(w, http.StatusForbidden, "this account already owns as many workspaces as it may")
		return
	case err != nil:
		s.fail(w, r, err)
		return
	}
	// A lookup of this slug from a moment ago may have been remembered as "not there".
	s.forgetUsers()
	noteOf(r).spaces = []string{ws.ID}
	s.log.Info("workspace created", "workspace", ws.ID, "by", u.ID)
	writeJSON(w, http.StatusCreated, store.MemberWorkspace{Workspace: ws, Role: "owner"})
}

// workspaceName is the name of a workspace as it is kept. When it does not serve, the
// request is answered here.
func workspaceName(w http.ResponseWriter, raw string) (string, bool) {
	name := strings.Join(strings.Fields(raw), " ")
	if name == "" || utf8.RuneCountInString(name) > 80 || strings.ContainsFunc(name, unicode.IsControl) {
		writeError(w, http.StatusBadRequest, "name must have between 1 and 80 characters")
		return "", false
	}
	return name, true
}

// handleRenameWorkspace changes the name of the workspace; its address stays. Its owner asks.
func (s *Server) handleRenameWorkspace(w http.ResponseWriter, r *http.Request, u store.User) {
	r.Body = http.MaxBytesReader(w, r.Body, 4<<10)
	var body struct {
		Name string `json:"name"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	name, ok := workspaceName(w, body.Name)
	if !ok {
		return
	}
	ws := store.WorkspaceOf(r.Context())
	if err := s.store.RenameWorkspace(r.Context(), ws, name); err != nil {
		s.fail(w, r, err)
		return
	}
	s.forgetUsers()
	s.log.Info("workspace renamed", "workspace", ws, "by", u.ID)
	w.WriteHeader(http.StatusNoContent)
}

// asBefore is the role as the screens from before workspaces know it: they have no
// "owner", and for them the owner is an admin. The list of workspaces in /api/me, and the
// routes with the workspace in the address, say the role as it is.
func asBefore(role string) string {
	if role == "owner" {
		return "admin"
	}
	return role
}

func (s *Server) handleMe(w http.ResponseWriter, r *http.Request, u store.User) {
	u.Role = asBefore(u.Role)
	spaces, err := s.store.WorkspacesOf(r.Context(), u.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if spaces == nil {
		spaces = []store.MemberWorkspace{}
	}
	going, err := s.store.DeletingWorkspacesOf(r.Context(), u.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	// Until when each can still be kept: the server is who knows the grace.
	type leaving struct {
		store.DeletingWorkspace
		KeepUntil time.Time `json:"keepUntil"`
	}
	deleting := make([]leaving, len(going))
	for i, d := range going {
		deleting[i] = leaving{d, d.DeletingAt.Add(WorkspaceGrace).UTC()}
	}
	me := map[string]any{
		"user":       u,
		"workspaces": spaces,
		// The workspaces this person owns that are being deleted, and can still be kept.
		"deleting": deleting,
		// Whether /admin opens for this person; it is all that is said about that list.
		"platformAdmin": s.cfg.PlatformAdmins[u.Email],
		"features": map[string]bool{
			"ai":    s.ai.Enabled(),
			"email": s.cfg.SMTP.Enabled(),
		},
		// After how many days what nobody asked to keep is deleted; 0 is never. The screens say it.
		"retention": map[string]int{"trashDays": s.cfg.Retention.TrashDays, "autoVersionDays": s.cfg.Retention.AutoVersionDays},
	}
	// Only while there is something to accept (legal.go).
	if d := s.cfg.Legal; d != nil {
		accepted, err := s.hasAccepted(r.Context(), u.ID)
		if err != nil {
			s.fail(w, r, err)
			return
		}
		me["legal"] = map[string]any{"version": d.Version, "accepted": accepted}
	}
	writeJSON(w, http.StatusOK, me)
}

func (s *Server) handleListUsers(w http.ResponseWriter, r *http.Request, _ store.User) {
	users, err := s.store.ListMembers(r.Context(), store.WorkspaceOf(r.Context()))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if !strings.Contains(r.Pattern, "{workspace}") {
		for i := range users {
			users[i].Role = asBefore(users[i].Role)
		}
	}
	writeJSON(w, http.StatusOK, users)
}

func (s *Server) handleSetUserRole(w http.ResponseWriter, r *http.Request, me store.User) {
	var body struct {
		Role string `json:"role"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	if roleRank[body.Role] == 0 {
		writeError(w, http.StatusBadRequest, "unknown role")
		return
	}
	id, ws := r.PathValue("id"), store.WorkspaceOf(r.Context())
	if id == me.ID {
		writeError(w, http.StatusBadRequest, "you cannot change your own role")
		return
	}
	// The role is of the membership in this workspace: a person of another workspace is
	// nobody here.
	was, err := s.store.Membership(r.Context(), ws, id)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	// Only an owner makes an owner, or changes one.
	if (body.Role == "owner" || was == "owner") && me.Role != "owner" {
		writeError(w, http.StatusForbidden, "only an owner changes who owns the workspace")
		return
	}
	if err := s.store.SetMemberRole(r.Context(), ws, id, body.Role); err != nil {
		if errors.Is(err, store.ErrLastOwner) {
			writeError(w, http.StatusConflict, "a workspace keeps at least one owner")
			return
		}
		s.fail(w, r, err)
		return
	}
	s.forgetUsers()
	noteOf(r).detail = map[string]any{"from": was, "to": body.Role}
	// A connection open with the old role ends; the browser comes back with the new one.
	s.hub.Kick(memberKey(id, ws))
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleGetLibrary(w http.ResponseWriter, r *http.Request, u store.User) {
	lib, err := s.store.Library(r.Context(), u.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, lib)
}

func (s *Server) handlePutLibrary(w http.ResponseWriter, r *http.Request, u store.User) {
	var items []any
	if !readJSONMax(w, r, &items, maxSceneBody) {
		return
	}
	raw, err := jsonMarshal(items)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid library")
		return
	}
	if err := s.store.SetLibrary(r.Context(), u.ID, raw); err != nil {
		s.fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
