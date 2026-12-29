package server

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/netip"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/renatobardi/oute-draw/internal/store"
)

// The door for agents: /api/v1/ and /mcp. The login proxy lets these two through
// without a session, so this file is all that stands in front of them. agentGate
// wraps both as a whole, instead of each route, so a route cannot be added without it.

// What a token may do. The user's current role still caps it.
const (
	scopeRead    = "read"
	scopeWrite   = "write"
	scopeComment = "comment"
	// scopeDelete is only for deleting for good what is already in the trash (#394). It is
	// handed out on purpose: no screen has it ticked, and a token made before it never held it.
	scopeDelete = "delete"
)

// scopeRole is the role a user needs, at the time of the call, for a scope to count.
var scopeRole = map[string]string{scopeRead: "viewer", scopeComment: "viewer", scopeWrite: "editor", scopeDelete: "editor"}

const (
	// maxAgentBody holds any diagram code or comment many times over.
	maxAgentBody = 1 << 20
	// Each user may burst agentBurst calls and then keep agentPerMinute.
	agentPerMinute = 120
	agentBurst     = 40
	// On top of that, the agents of one workspace together: room for five people at full pace.
	agentSpacePerMinute = 600
	agentSpaceBurst     = 200
)

// agentCall is one authenticated request from an agent.
type agentCall struct {
	token store.APIToken
	// secret is the token as it came, to look at it again before a late write.
	secret string
	user   store.User
	// space is the workspace of the token; base, the address people open the app at ("" when
	// the deployment does not say it).
	space store.Workspace
	base  string
	// ip is where the request came from, for the lines of the trail this call writes.
	ip netip.Addr

	mu    sync.Mutex
	tools int
	// limited: a tool of this request was already refused by the rate limit.
	limited bool
}

// warnLimited logs the first refusal of a request, not each call of a batch.
func (c *agentCall) warnLimited(log *slog.Logger) {
	c.mu.Lock()
	first := !c.limited
	c.limited = true
	c.mu.Unlock()
	if first {
		log.Warn("agent over the rate limit", "token", c.token.ID)
	}
}

type agentCallKey struct{}

func callOf(ctx context.Context) *agentCall {
	c, _ := ctx.Value(agentCallKey{}).(*agentCall)
	return c
}

// can reports whether the call may use a scope: the token has it and the user's role
// still allows it.
func (c *agentCall) can(scope string) bool {
	return slices.Contains(c.token.Scopes, scope) && roleRank[c.user.Role] >= roleRank[scopeRole[scope]]
}

// stillMay looks again at what agentGate and the scope let in, for a call that waited long
// (a line, a conversion) before it writes: the token may have been revoked meanwhile, the
// workspace suspended, or the person given another role.
func (s *Server) stillMay(ctx context.Context, c *agentCall, scope string) error {
	token, user, err := s.store.UseToken(ctx, c.secret)
	gone := refuse(http.StatusUnauthorized, "a valid API token is required")
	switch {
	case errors.Is(err, store.ErrTokenRevoked), errors.Is(err, store.ErrTokenExpired), errors.Is(err, store.ErrNotFound):
		return gone
	case err != nil:
		return err
	}
	ws, _, err := s.workspaceNow(ctx, token.WorkspaceID, false)
	if err != nil {
		return err
	}
	if user.Role, err = s.roleIn(ctx, token.WorkspaceID, user.ID); err != nil {
		return err
	}
	listed, err := s.listed(user.Email)
	if err != nil {
		return err
	}
	switch refused := refusal(ws, doorAgent, nil); {
	case refused == http.StatusUnauthorized, user.Role == "", !listed:
		return gone
	case refused != 0:
		return refuse(refused, suspendedMessage)
	}
	if now := (&agentCall{token: token, user: user}); !now.can(scope) {
		return refuse(http.StatusForbidden, "this token, or your role, does not allow %s", scope)
	}
	return nil
}

// author is the name left in history and comments.
func (c *agentCall) author() string {
	return c.user.Name + " (API: " + c.token.Name + ")"
}

func bearer(r *http.Request) string {
	// The client's credential comes first; the login proxy may have appended its own.
	scheme, secret, _ := strings.Cut(credentials(r)[0], " ")
	if !strings.EqualFold(scheme, "Bearer") {
		return ""
	}
	return strings.TrimSpace(secret)
}

// agentGate admits only calls with a live token of someone still listed, within the rate and size limits, and
// records each one. The identity headers of the login proxy mean nothing here.
func (s *Server) agentGate(next http.Handler) http.Handler {
	// known: a token came and does not serve (revoked, expired, or its owner left). For a
	// connection made by OAuth that is what tells the client to renew it.
	deny := func(w http.ResponseWriter, r *http.Request, known bool) {
		w.Header().Set("WWW-Authenticate", s.challenge(r, known))
		writeError(w, http.StatusUnauthorized, "a valid API token is required")
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		token, user, err := s.store.UseToken(r.Context(), bearer(r))
		dead := errors.Is(err, store.ErrTokenRevoked) || errors.Is(err, store.ErrTokenExpired)
		switch {
		case errors.Is(err, store.ErrNotFound):
			deny(w, r, false)
			return
		case err != nil && !dead:
			s.fail(w, r, err)
			return
		}
		// A token works in one workspace, with the role its owner has there now: who left
		// the workspace holds a dead token, and so does everyone while it is being deleted.
		suspended := false
		var space store.Workspace
		if token.WorkspaceID != "" {
			r = r.WithContext(store.WithWorkspace(r.Context(), token.WorkspaceID))
		}
		if !dead {
			ws, _, err := s.workspaceNow(r.Context(), token.WorkspaceID, false)
			if err != nil {
				s.fail(w, r, err)
				return
			}
			space = ws
			role, err := s.roleIn(r.Context(), token.WorkspaceID, user.ID)
			if err != nil {
				s.fail(w, r, err)
				return
			}
			user.Role = role
			refused := refusal(ws, doorAgent, r)
			dead = refused == http.StatusUnauthorized || role == ""
			suspended = refused == http.StatusForbidden
		}
		// Out of emails.txt is as dead as revoked, until the person is back in it.
		if !dead {
			listed, err := s.listed(user.Email)
			if err != nil {
				s.fail(w, r, err)
				return
			}
			dead = !listed
		}
		// A dead token has its own allowance: whoever still holds it cannot use up its
		// owner's nor the workspace's, nor fill the trail.
		allowed := false
		if dead {
			allowed = s.agentLimit.allow("dead:" + token.ID)
		} else {
			allowed = s.agentAllowed(user.ID, token.WorkspaceID)
		}
		if !allowed {
			s.log.Warn("agent over the rate limit", "token", token.ID)
			if dead {
				deny(w, r, true)
				return
			}
			w.Header().Set("Retry-After", "1")
			writeError(w, http.StatusTooManyRequests, "rate limit exceeded")
			return
		}
		if !dead {
			s.noteAccount(r, user.Email)
		}
		rec := &statusRecorder{ResponseWriter: w, status: http.StatusOK}
		call := &agentCall{token: token, secret: bearer(r), user: user, space: space, base: s.cfg.PublicURL, ip: s.sourceIP(r)}
		r = r.WithContext(context.WithValue(r.Context(), agentCallKey{}, call))
		if dead {
			deny(rec, r, true)
		} else if suspended {
			writeError(rec, http.StatusForbidden, suspendedMessage)
		} else if s.mayProceed(rec, r, user) {
			r.Body = http.MaxBytesReader(rec, r.Body, maxAgentBody)
			next.ServeHTTP(rec, r)
		}
		// Each MCP tool records itself, with its own outcome.
		call.mu.Lock()
		recorded := call.tools > 0
		call.mu.Unlock()
		if recorded {
			return
		}
		// The inner mux left the route it matched in the request.
		route := r.Pattern
		if _, path, ok := strings.Cut(route, " "); ok {
			route = path
		}
		if dead || route == "/" {
			route = "(none)"
		}
		s.record(r.Context(), call, store.APICall{Method: r.Method, Route: route, SceneID: r.PathValue("id"), Status: rec.status}, start)
	})
}

// agentAllowed counts one call against the person's allowance and, if it fits there, the
// workspace's: what the first refuses takes nothing from the others in the workspace.
func (s *Server) agentAllowed(userID, workspaceID string) bool {
	return s.agentLimit.allow(userID) && s.agentSpaceLimit.allow(workspaceID)
}

// record writes one line of the audit trail. It outlives a client that hung up.
func (s *Server) record(ctx context.Context, call *agentCall, c store.APICall, start time.Time) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	c.TokenID, c.DurationMS = call.token.ID, time.Since(start).Milliseconds()
	if len(c.SceneID) > 64 {
		c.SceneID = c.SceneID[:64]
	}
	c.SceneID = strings.ToValidUTF8(strings.ReplaceAll(c.SceneID, "\x00", ""), "")
	if err := s.store.RecordCall(ctx, c); err != nil {
		s.log.Error("audit", "token", c.TokenID, "route", c.Route, "tool", c.Tool, "status", c.Status, "err", err)
	}
}

type statusRecorder struct {
	http.ResponseWriter
	status int
	wrote  bool
}

func (w *statusRecorder) WriteHeader(status int) {
	if !w.wrote {
		w.status, w.wrote = status, true
	}
	w.ResponseWriter.WriteHeader(status)
}

// Unwrap lets http.ResponseController reach the real writer.
func (w *statusRecorder) Unwrap() http.ResponseWriter { return w.ResponseWriter }

// limiter is a token bucket per key.
type limiter struct {
	perSecond float64
	burst     float64
	now       func() time.Time

	mu      sync.Mutex
	buckets map[string]bucket
	// swept is when the full buckets were last dropped.
	swept time.Time
}

type bucket struct {
	left float64
	at   time.Time
}

func newLimiter(perMinute, burst int) *limiter {
	return &limiter{perSecond: float64(perMinute) / 60, burst: float64(burst), now: time.Now, buckets: map[string]bucket{}}
}

// newHourlyLimiter is newLimiter for what happens a few times an hour.
func newHourlyLimiter(perHour, burst int) *limiter {
	l := newLimiter(0, burst)
	l.perSecond = float64(perHour) / 3600
	return l
}

// left is what the key could still take now; it counts nothing.
func (l *limiter) left(key string) float64 {
	l.mu.Lock()
	defer l.mu.Unlock()
	b, ok := l.buckets[key]
	if !ok {
		return l.burst
	}
	return l.refill(b, l.now())
}

func (l *limiter) allow(key string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	// Full buckets say nothing: drop them when the map grows, at most once a second, so
	// a flood of new keys does not make every call walk the map.
	if len(l.buckets) >= 1000 && now.Sub(l.swept) >= time.Second {
		l.swept = now
		for k, b := range l.buckets {
			if l.refill(b, now) >= l.burst {
				delete(l.buckets, k)
			}
		}
	}
	b, ok := l.buckets[key]
	if !ok {
		b = bucket{left: l.burst, at: now}
	}
	left := l.refill(b, now)
	ok = left >= 1
	if ok {
		left--
	}
	l.buckets[key] = bucket{left: left, at: now}
	return ok
}

func (l *limiter) refill(b bucket, now time.Time) float64 {
	return min(l.burst, b.left+now.Sub(b.at).Seconds()*l.perSecond)
}
