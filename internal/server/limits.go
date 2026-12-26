package server

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/netip"
	"strconv"
	"strings"
	"sync"
	"time"
)

// The limits of one request and of one connection (docs/limites.md). Storage quotas are
// another matter.

// Body ceilings, by route.
const (
	// maxSmallBody is the default of a JSON route: names, roles, choices.
	maxSmallBody = 1 << 20
	// maxSceneBody is a whole drawing sent by a member: the first save of an import.
	maxSceneBody = 40 << 20
	// maxLinkSceneBody is the same for a link: about 19,000 ordinary elements at once,
	// plus the thumbnail.
	maxLinkSceneBody = 16 << 20
	maxFileBody      = 20 << 20
	// maxCommentBody holds a comment of 10,000 characters with every one escaped.
	maxCommentBody = 96 << 10
	maxUnlockBody  = 4 << 10
)

// limits are the numbers that tests turn down.
type limits struct {
	// Requests without a login, per address and per link.
	publicIPPerMinute, publicIPBurst     int
	publicLinkPerMinute, publicLinkBurst int
	// How many link requests with a large body are read at the same time.
	heavySlots int
	heavyWait  time.Duration
	// Live connections: per address and per link for guests, per person for members.
	connsPerIP, connsPerLink, connsPerUser int
	// Messages of one live connection: a bucket of messages and one of bytes.
	wsPerSecond, wsBurst           int
	wsBytesPerSecond, wsBytesBurst int
	// How many link passwords are checked at the same time.
	unlockSlots int
	unlockWait  time.Duration
	// An export: how long its reader may take nothing, and how long it may last (export.go).
	exportStall, exportTime time.Duration
}

func defaultLimits() limits {
	return limits{
		// A room of twenty behind one address saves once every 1.2 s each: 1,000 a minute.
		publicIPPerMinute: 1200, publicIPBurst: 400,
		publicLinkPerMinute: 2400, publicLinkBurst: 800,
		heavySlots: 4, heavyWait: 5 * time.Second,
		connsPerIP: 50, connsPerLink: 50, connsPerUser: 20,
		// The editor sends at most 30 pointers and 25 updates a second.
		wsPerSecond: 200, wsBurst: 400,
		wsBytesPerSecond: 1 << 20, wsBytesBurst: 8 << 20,
		unlockSlots: 2, unlockWait: 2 * time.Second,
		exportStall: exportStall, exportTime: exportTime,
	}
}

const (
	// heavyBody is the size from which a link request takes one of the heavy slots.
	heavyBody = 256 << 10
	// bodyTime is how long a small body has to arrive on a route without a login.
	bodyTime = 15 * time.Second
	// requestTime is how long the whole request has to arrive, on every route. It is
	// the server's ReadTimeout: a 20 MB upload at 1 Mbit/s takes 160 s.
	requestTime = 5 * time.Minute
	// publicWrite is how long a reader without a login has to take the answer.
	publicWrite = 2 * time.Minute
)

// NewHTTPServer is the server with its timeouts. There is no WriteTimeout: it would cut
// the live connection and the wait for the AI. Routes without a login set their own
// (publicGate); a live connection leaves the server's deadlines when it is taken over.
func NewHTTPServer(addr string, h http.Handler) *http.Server {
	return &http.Server{
		Addr:              addr,
		Handler:           h,
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       requestTime,
		IdleTimeout:       2 * time.Minute,
	}
}

// ---------------------------------------------------------------- who is asking

// clientIP is the address a limit is counted against. It is the peer of the
// connection, unless the deployment says how many proxies stand in front
// (DRAW_TRUSTED_PROXIES): each of them appends to X-Forwarded-For the address it was
// called from, so the n-th entry from the right is the one written by the outermost
// proxy, and everything to its left came from the client and is ignored. A header
// shorter than that is not what the deployment describes, and the peer is used.
//
// IPv6 counts by /64: one subscriber has that many addresses.
func (s *Server) clientIP(r *http.Request) string {
	addr, host := s.peer(r)
	if !addr.IsValid() {
		return host
	}
	if addr.Is6() {
		p, _ := addr.Prefix(64)
		return p.String()
	}
	return addr.String()
}

// sourceIP is the same address whole, for what is kept of who did what (audit.go,
// access.go): there an IPv6 is not cut at the /64. Not valid when there is none.
func (s *Server) sourceIP(r *http.Request) netip.Addr {
	addr, _ := s.peer(r)
	return addr
}

// peer reads the address clientIP describes; host is what the connection says, for when it
// is not an address.
func (s *Server) peer(r *http.Request) (addr netip.Addr, host string) {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	addr, _ = netip.ParseAddr(host)
	if n := s.cfg.TrustedProxies; n > 0 {
		hops := strings.Split(strings.Join(r.Header.Values("X-Forwarded-For"), ","), ",")
		if len(hops) >= n {
			if a, ok := parseHop(hops[len(hops)-n]); ok {
				addr = a
			}
		}
	}
	return addr.Unmap().WithZone(""), host
}

func parseHop(s string) (netip.Addr, bool) {
	s = strings.TrimSpace(s)
	if a, err := netip.ParseAddr(s); err == nil {
		return a.WithZone(""), true
	}
	if ap, err := netip.ParseAddrPort(s); err == nil {
		return ap.Addr().WithZone(""), true
	}
	return netip.Addr{}, false
}

// ---------------------------------------------------------------- routes without a login

// unread marks a request that is refused with its body still on the way: the answer goes
// out at once and the connection is closed, instead of waiting for a body nobody wants.
func unread(w http.ResponseWriter, r *http.Request) {
	if r.ContentLength != 0 {
		w.Header().Set("Connection", "close")
	}
}

func tooMany429(w http.ResponseWriter, wait time.Duration) {
	secs := int(wait.Round(time.Second) / time.Second)
	w.Header().Set("Retry-After", strconv.Itoa(max(1, secs)))
	writeError(w, http.StatusTooManyRequests, "too many requests")
}

// publicGate stands in front of every route that answers without a login: a limit of
// requests per address, counted before anything is looked up, and a deadline for
// the answer to be taken.
func (s *Server) publicGate(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.URL.Path, "/api/public/") && !strings.HasPrefix(r.URL.Path, oauthMetaPrefix) {
			next.ServeHTTP(w, r)
			return
		}
		if !s.publicIP.allow(s.clientIP(r)) {
			unread(w, r)
			tooMany429(w, time.Second)
			return
		}
		if !strings.HasSuffix(r.URL.Path, "/ws") {
			rc := http.NewResponseController(w)
			if rc.SetWriteDeadline(time.Now().Add(publicWrite)) == nil {
				// The connection may serve other requests: they do not inherit the deadline.
				defer rc.SetWriteDeadline(time.Time{}) //nolint:errcheck
			}
		}
		next.ServeHTTP(w, r)
	})
}

// takeHeavy bounds how many large bodies from links sit in memory at once. A small body
// of known size passes without a slot.
func (s *Server) takeHeavy(r *http.Request) (release func(), ok bool) {
	if r.ContentLength >= 0 && r.ContentLength <= heavyBody {
		return func() {}, true
	}
	return takeSlot(r.Context(), s.heavySlot, s.lim.heavyWait)
}

func takeSlot(ctx context.Context, slot chan struct{}, wait time.Duration) (release func(), ok bool) {
	t := time.NewTimer(wait)
	defer t.Stop()
	select {
	case slot <- struct{}{}:
		return func() { <-slot }, true
	case <-t.C:
	case <-ctx.Done():
	}
	return nil, false
}

func busy(w http.ResponseWriter) {
	w.Header().Set("Retry-After", "5")
	writeError(w, http.StatusServiceUnavailable, "busy, try again")
}

// ---------------------------------------------------------------- bodies

// declaredTooLarge refuses, before reading anything, a body that says it is over the limit.
func declaredTooLarge(w http.ResponseWriter, r *http.Request, limit int64, msg string) bool {
	if r.ContentLength <= limit {
		return false
	}
	unread(w, r)
	writeError(w, http.StatusRequestEntityTooLarge, msg)
	return true
}

// readJSON reads a small JSON body; a route that takes more says how much with readJSONMax.
func readJSON(w http.ResponseWriter, r *http.Request, v any) bool {
	return readJSONMax(w, r, v, maxSmallBody)
}

func readJSONMax(w http.ResponseWriter, r *http.Request, v any, limit int64) bool {
	if declaredTooLarge(w, r, limit, "body too large") {
		return false
	}
	r.Body = http.MaxBytesReader(w, r.Body, limit)
	if err := json.NewDecoder(r.Body).Decode(v); err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			writeError(w, http.StatusRequestEntityTooLarge, "body too large")
		} else {
			writeError(w, http.StatusBadRequest, "invalid JSON")
		}
		return false
	}
	return true
}

// readQuickJSON is readJSONMax for a small body on a route without a login: the body
// also has little time to arrive.
func readQuickJSON(w http.ResponseWriter, r *http.Request, v any, limit int64) bool {
	rc := http.NewResponseController(w)
	if rc.SetReadDeadline(time.Now().Add(bodyTime)) == nil {
		defer rc.SetReadDeadline(time.Now().Add(requestTime)) //nolint:errcheck
	}
	return readJSONMax(w, r, v, limit)
}

// ---------------------------------------------------------------- password attempts

// attempts counts the tries at a link password, per key. The first few are free; each
// one after that makes the key wait twice as long as the one before, up to a ceiling.
// A try is counted when it starts, so tries in parallel do not pass together.
type attempts struct {
	free   int
	base   time.Duration
	max    time.Duration
	forget time.Duration
	now    func() time.Time

	mu sync.Mutex
	m  map[string]attempt
}

type attempt struct {
	n     int
	until time.Time
	last  time.Time
}

func newAttempts(free int, base, ceiling, forget time.Duration) *attempts {
	return &attempts{free: free, base: base, max: ceiling, forget: forget, now: time.Now, m: map[string]attempt{}}
}

// waiting is how long the key still has to wait; it counts nothing.
func (a *attempts) waiting(key string) time.Duration {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.left(key, a.now())
}

func (a *attempts) left(key string, now time.Time) time.Duration {
	at, ok := a.m[key]
	if !ok {
		return 0
	}
	if now.Sub(at.last) > a.forget && !now.Before(at.until) {
		delete(a.m, key)
		return 0
	}
	return max(0, at.until.Sub(now))
}

// try counts one more try of the key, or answers how long it has to wait.
func (a *attempts) try(key string) time.Duration {
	a.mu.Lock()
	defer a.mu.Unlock()
	now := a.now()
	if wait := a.left(key, now); wait > 0 {
		return wait
	}
	if len(a.m) >= 10_000 {
		for k := range a.m {
			a.left(k, now)
		}
	}
	at := a.m[key]
	at.n++
	at.last = now
	if over := at.n - a.free; over > 0 {
		wait := a.max
		if over < 30 {
			wait = min(a.max, a.base<<(over-1))
		}
		at.until = now.Add(wait)
	}
	a.m[key] = at
	return 0
}

// clear forgets the key: the password was right.
func (a *attempts) clear(key string) {
	a.mu.Lock()
	delete(a.m, key)
	a.mu.Unlock()
}

// ---------------------------------------------------------------- live connections

// conns counts the live connections open per key.
type conns struct {
	mu sync.Mutex
	n  map[string]int
}

func newConns() *conns { return &conns{n: map[string]int{}} }

// take counts one more connection for every key, or none at all if one is at its ceiling.
func (c *conns) take(keys map[string]int) (release func(), ok bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	for k, ceiling := range keys {
		if c.n[k] >= ceiling {
			return nil, false
		}
	}
	for k := range keys {
		c.n[k]++
	}
	return func() {
		c.mu.Lock()
		defer c.mu.Unlock()
		for k := range keys {
			if c.n[k]--; c.n[k] <= 0 {
				delete(c.n, k)
			}
		}
	}, true
}

// meter is the allowance of one live connection: so many messages and so many bytes a
// second, each with a burst.
type meter struct {
	msgs, bytes         float64
	msgRate, byteRate   float64
	msgBurst, byteBurst float64
	at                  time.Time
}

func newMeter(l limits, now time.Time) *meter {
	return &meter{
		msgs: float64(l.wsBurst), bytes: float64(l.wsBytesBurst),
		msgRate: float64(l.wsPerSecond), byteRate: float64(l.wsBytesPerSecond),
		msgBurst: float64(l.wsBurst), byteBurst: float64(l.wsBytesBurst), at: now,
	}
}

func (m *meter) allow(size int, now time.Time) bool {
	dt := now.Sub(m.at).Seconds()
	m.at = now
	m.msgs = min(m.msgBurst, m.msgs+dt*m.msgRate)
	m.bytes = min(m.byteBurst, m.bytes+dt*m.byteRate)
	if m.msgs < 1 || m.bytes < float64(size) {
		return false
	}
	m.msgs--
	m.bytes -= float64(size)
	return true
}
