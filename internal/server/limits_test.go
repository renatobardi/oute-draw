package server

import (
	"bufio"
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
	"golang.org/x/crypto/bcrypt"

	"github.com/renatobardi/oute-draw/internal/config"
	"github.com/renatobardi/oute-draw/internal/hub"
	"github.com/renatobardi/oute-draw/internal/store"
)

func (e *env) share(sceneID string, body map[string]any) store.ShareLink {
	e.t.Helper()
	var l store.ShareLink
	e.want(e.do("POST", "/api/scenes/"+sceneID+"/shares", admin, body), 201).json(e.t, &l)
	return l
}

func pub(token string) string { return "/api/public/s/" + token }

// counted is a body that counts how much of it was taken.
type counted struct {
	left  int
	read  atomic.Int64
	begun bool
}

// The body is the start of a JSON object whose one string never ends.
func (c *counted) Read(p []byte) (int, error) {
	if c.left == 0 {
		return 0, io.EOF
	}
	if !c.begun {
		c.begun = true
		return copy(p, `{"body":"`), nil
	}
	n := min(len(p), c.left)
	for i := range p[:n] {
		p[i] = 'a'
	}
	c.left -= n
	c.read.Add(int64(n))
	return n, nil
}

// stream sends a body of unknown length and answers the status and how much was taken.
func (e *env) stream(method, path string, size int, headers ...string) (int, int64) {
	e.t.Helper()
	body := &counted{left: size}
	req, _ := http.NewRequest(method, e.url+path, io.NopCloser(body))
	for i := 0; i+1 < len(headers); i += 2 {
		req.Header.Set(headers[i], headers[i+1])
	}
	res, err := (&http.Client{Transport: &http.Transport{}}).Do(req)
	if err != nil {
		e.t.Fatal(err)
	}
	defer res.Body.Close()
	_, _ = io.Copy(io.Discard, res.Body)
	return res.StatusCode, body.read.Load()
}

// A body over the route's ceiling is refused, whether it says its size or not, and is
// not read to the end.
func TestABodyOverTheCeilingOfTheRouteIsRefusedWithoutBeingReadWhole(t *testing.T) {
	e := setup(t)
	id := e.newScene("Limites")
	locked := e.share(id, map[string]any{"mode": "view", "password": "s3nha-do-link"})
	edit := e.share(id, map[string]any{"mode": "edit"})
	const hostile = 32 << 20

	for name, c := range map[string]struct {
		method, path string
		limit        int
	}{
		"unlock":  {"POST", pub(locked.Token) + "/unlock", maxUnlockBody},
		"comment": {"POST", pub(edit.Token) + "/comments", maxCommentBody},
		"edit":    {"PATCH", pub(edit.Token) + "/comments/x", maxCommentBody},
		"content": {"PUT", pub(edit.Token) + "/content", maxLinkSceneBody},
	} {
		// Unknown length: the server stops at the ceiling.
		status, read := e.stream(c.method, c.path, hostile)
		if status != 413 {
			t.Errorf("%s, streamed: status = %d, want 413", name, status)
		}
		// What the client had already put on the wire is not what the server kept, but
		// it bounds it: far from the whole body.
		if slack := int64(c.limit) + 8<<20; read > slack || read == hostile {
			t.Errorf("%s, streamed: %d bytes were taken of a %d byte body (ceiling %d)", name, read, hostile, c.limit)
		}
		// Declared length: refused from the header alone.
		if r := e.do(c.method, c.path, "", make([]byte, c.limit+1)); r.status != 413 {
			t.Errorf("%s, declared: status = %d, want 413: %s", name, r.status, r.body)
		}
	}
	// The same drawing sent by a member has the member's ceiling: this size is read (and
	// refused for what it is, not for its size).
	if r := e.do("PUT", "/api/scenes/"+id+"/content", admin, make([]byte, maxLinkSceneBody+1)); r.status != 400 {
		t.Errorf("member content: status = %d, want 400 (invalid JSON)", r.status)
	}
	// An ordinary route no longer takes tens of megabytes.
	if r := e.do("POST", "/api/collections", admin, make([]byte, maxSmallBody+1)); r.status != 413 {
		t.Errorf("small route: status = %d, want 413", r.status)
	}
	if r := e.do("PUT", pub(edit.Token)+"/files/abc", "", make([]byte, maxFileBody+1), "Content-Type", "image/png"); r.status != 413 {
		t.Errorf("file: status = %d, want 413", r.status)
	}
	if r := e.do("POST", pub(edit.Token)+"/document", "", make([]byte, store.MaxDocumentBytes+1)); r.status != 413 {
		t.Errorf("document: status = %d, want 413", r.status)
	}
}

// answerBeforeBody announces a body, sends none of it, and answers what came back.
func (e *env) answerBeforeBody(method, path string) (status string, err error) {
	conn, err := net.Dial("tcp", strings.TrimPrefix(e.url, "http://"))
	if err != nil {
		return "", err
	}
	defer conn.Close()
	fmt.Fprintf(conn, "%s %s HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: 1000\r\n\r\n", method, path)
	_ = conn.SetReadDeadline(time.Now().Add(3 * time.Second))
	line, err := bufio.NewReader(conn).ReadString('\n')
	return strings.TrimSpace(line), err
}

func TestAnUnknownTokenIsAnsweredBeforeTheBodyIsRead(t *testing.T) {
	e := setup(t)
	id := e.newScene("Limites")
	locked := e.share(id, map[string]any{"mode": "view", "password": "s3nha-do-link"})
	for _, c := range [][2]string{
		{"POST", "/unlock"}, {"PUT", "/content"}, {"POST", "/comments"}, {"POST", "/document"}, {"PUT", "/files/abc"},
	} {
		status, err := e.answerBeforeBody(c[0], pub("nao-existe")+c[1])
		if err != nil || !strings.Contains(status, "404") {
			t.Errorf("%s %s: %q, %v; want a 404 with no body sent", c[0], c[1], status, err)
		}
	}
	// With a token that exists the server waits for the body: the test tells the two apart.
	if status, err := e.answerBeforeBody("POST", pub(locked.Token)+"/unlock"); err == nil {
		t.Errorf("a known token was answered before its body: %q", status)
	}
}

func TestRoutesWithoutLoginAreLimitedPerLinkAndPerAddress(t *testing.T) {
	e := setup(t)
	id := e.newScene("Limites")
	a, b := e.share(id, map[string]any{"mode": "view"}), e.share(id, map[string]any{"mode": "view"})

	t.Run("per link", func(t *testing.T) {
		l := defaultLimits()
		l.publicLinkPerMinute, l.publicLinkBurst = 1, 5
		e.srv.setLimits(l)
		for _, path := range []string{"", "/info", "/comments", "/document", ""} {
			e.want(e.do("GET", pub(a.Token)+path, "", nil), 200)
		}
		for _, c := range [][2]string{{"GET", ""}, {"GET", "/info"}, {"POST", "/unlock"}, {"GET", "/ws"}, {"PUT", "/content"}} {
			r := e.want(e.do(c[0], pub(a.Token)+c[1], "", map[string]any{}), 429)
			if r.header.Get("Retry-After") == "" {
				t.Errorf("%s %s: no Retry-After", c[0], c[1])
			}
		}
		// Another link, and the members, are not affected.
		e.want(e.do("GET", pub(b.Token), "", nil), 200)
		e.want(e.do("GET", "/api/scenes/"+id, admin, nil), 200)
	})

	t.Run("per address", func(t *testing.T) {
		l := defaultLimits()
		l.publicIPPerMinute, l.publicIPBurst = 1, 5
		e.srv.setLimits(l)
		// Tokens that do not exist count too: the limit comes before any lookup.
		for i := range 5 {
			e.do("GET", pub(fmt.Sprint("nao-existe-", i)), "", nil)
		}
		e.want(e.do("GET", pub(a.Token), "", nil), 429)
		e.want(e.do("GET", pub(b.Token)+"/info", "", nil), 429)
		e.want(e.do("GET", "/api/scenes/"+id, admin, nil), 200)
		e.want(e.do("GET", "/", "", nil), 200)
	})

	t.Run("the address comes from the proxy, not from the visitor", func(t *testing.T) {
		l := defaultLimits()
		l.publicIPPerMinute, l.publicIPBurst = 1, 5
		e.srv.setLimits(l)
		e.srv.cfg.TrustedProxies = 1
		defer func() { e.srv.cfg.TrustedProxies = 0 }()
		// The proxy appends the address it saw; what the visitor wrote sits to its left.
		from := func(forged, seen string) resp {
			xff := seen
			if forged != "" {
				xff = forged + ", " + seen
			}
			return e.do("GET", pub(a.Token)+"/info", "", nil, "X-Forwarded-For", xff, "X-Real-IP", forged)
		}
		for i := range 5 {
			e.want(from(fmt.Sprintf("10.9.9.%d", i), "203.0.113.7"), 200)
		}
		// A new invented address each time does not open a new allowance.
		e.want(from("198.51.100.200", "203.0.113.7"), 429)
		e.want(from("", "203.0.113.7"), 429)
		e.want(from("203.0.113.8, 203.0.113.9", "203.0.113.7"), 429)
		// Another visitor, as the proxy saw it, has its own.
		e.want(from("203.0.113.7", "203.0.113.8"), 200)
	})
}

func TestClientIP(t *testing.T) {
	for _, c := range []struct {
		proxies int
		remote  string
		xff     []string
		want    string
	}{
		{0, "192.0.2.1:5000", nil, "192.0.2.1"},
		{0, "192.0.2.1:5000", []string{"203.0.113.9"}, "192.0.2.1"},
		{1, "192.0.2.1:5000", []string{"203.0.113.9"}, "203.0.113.9"},
		{1, "192.0.2.1:5000", []string{"1.1.1.1, 203.0.113.9"}, "203.0.113.9"},
		{1, "192.0.2.1:5000", []string{"1.1.1.1", "203.0.113.9"}, "203.0.113.9"},
		{2, "192.0.2.1:5000", []string{"1.1.1.1, 203.0.113.9, 10.0.0.1"}, "203.0.113.9"},
		{2, "192.0.2.1:5000", []string{"1.1.1.1,2.2.2.2", "203.0.113.9:4444 , 10.0.0.1"}, "203.0.113.9"},
		// Fewer entries than proxies, no header, or junk: the peer.
		{2, "192.0.2.1:5000", []string{"203.0.113.9"}, "192.0.2.1"},
		{1, "192.0.2.1:5000", nil, "192.0.2.1"},
		{1, "192.0.2.1:5000", []string{"203.0.113.9, <script>"}, "192.0.2.1"},
		{1, "192.0.2.1:5000", []string{strings.Repeat("9", 5000)}, "192.0.2.1"},
		// IPv6 counts by /64; a mapped IPv4 is the IPv4.
		{0, "[2001:db8:1:2:aaaa:bbbb:cccc:dddd]:5000", nil, "2001:db8:1:2::/64"},
		{1, "192.0.2.1:5000", []string{"2001:db8:1:2::1"}, "2001:db8:1:2::/64"},
		{1, "192.0.2.1:5000", []string{"[2001:db8:1:2::9%eth0]:80"}, "2001:db8:1:2::/64"},
		{1, "192.0.2.1:5000", []string{"::ffff:203.0.113.9"}, "203.0.113.9"},
	} {
		s := &Server{cfg: config.Config{TrustedProxies: c.proxies}}
		r, _ := http.NewRequest("GET", "/", nil)
		r.RemoteAddr = c.remote
		for _, v := range c.xff {
			r.Header.Add("X-Forwarded-For", v)
		}
		if got := s.clientIP(r); got != c.want {
			t.Errorf("proxies=%d remote=%s xff=%q: %q, want %q", c.proxies, c.remote, c.xff, got, c.want)
		}
	}
}

func TestLinkPasswordTriesAreLimitedPerAddressAndPerLink(t *testing.T) {
	e := setup(t)
	id := e.newScene("Limites")
	// The links are made with a cheap hash: this test checks many passwords.
	link := func(password string) store.ShareLink {
		hash, _ := bcrypt.GenerateFromPassword([]byte(password), bcrypt.MinCost)
		l, err := e.srv.store.CreateShare(store.WithWorkspace(context.Background(), e.srv.first), id, "view", string(hash), nil, e.me(admin).ID)
		if err != nil {
			t.Fatal(err)
		}
		return l
	}
	locked, other := link("s3nha-do-link"), link("outra-senha")
	now := time.Now()
	clock := func() time.Time { return now }
	e.srv.cfg.TrustedProxies = 1
	unlock := func(link store.ShareLink, ip, password string) resp {
		return e.do("POST", pub(link.Token)+"/unlock", "", map[string]string{"password": password}, "X-Forwarded-For", ip)
	}
	right, wrong := "s3nha-do-link", "errada-de-novo"

	t.Run("per address", func(t *testing.T) {
		e.srv.unlockIP = newAttempts(3, 2*time.Second, time.Minute, time.Hour)
		e.srv.unlockIP.now = clock
		for range 4 {
			e.want(unlock(locked, "203.0.113.1", wrong), 401)
		}
		checks := e.srv.unlockChecks.Load()
		// Even the right password is refused now, and no password is looked at.
		r := e.want(unlock(locked, "203.0.113.1", right), 429)
		if r.header.Get("Retry-After") != "2" {
			t.Errorf("Retry-After = %q, want 2", r.header.Get("Retry-After"))
		}
		e.want(unlock(other, "203.0.113.1", "outra-senha"), 429)
		if got := e.srv.unlockChecks.Load(); got != checks {
			t.Fatalf("%d passwords were checked while the address had to wait", got-checks)
		}
		// Somebody else is not held up.
		e.want(unlock(locked, "203.0.113.2", right), 200)
		// The wait doubles with each try after it ends.
		now = now.Add(2100 * time.Millisecond)
		e.want(unlock(locked, "203.0.113.1", wrong), 401)
		if r := e.want(unlock(locked, "203.0.113.1", right), 429); r.header.Get("Retry-After") != "4" {
			t.Errorf("Retry-After = %q, want 4", r.header.Get("Retry-After"))
		}
		now = now.Add(4100 * time.Millisecond)
		// The right password clears the count.
		e.want(unlock(locked, "203.0.113.1", right), 200)
		for range 3 {
			e.want(unlock(locked, "203.0.113.1", wrong), 401)
		}
	})

	t.Run("per link", func(t *testing.T) {
		e.srv.unlockIP = newAttempts(100, time.Second, time.Minute, time.Hour)
		e.srv.unlockLink = newAttempts(3, time.Second, time.Minute, time.Hour)
		e.srv.unlockLink.now = clock
		// Each try from a different address.
		for i := range 4 {
			e.want(unlock(locked, fmt.Sprintf("203.0.113.%d", 10+i), wrong), 401)
		}
		checks := e.srv.unlockChecks.Load()
		e.want(unlock(locked, "203.0.113.99", right), 429)
		if got := e.srv.unlockChecks.Load(); got != checks {
			t.Fatalf("%d passwords were checked while the link had to wait", got-checks)
		}
		e.want(unlock(other, "203.0.113.99", "outra-senha"), 200)
		// Whoever already opened the link keeps reading it.
		var proof struct{ Access string }
		now = now.Add(1100 * time.Millisecond)
		e.want(unlock(locked, "203.0.113.99", right), 200).json(t, &proof)
		e.want(e.do("GET", pub(locked.Token), "", nil, "X-Share-Access", proof.Access), 200)
	})

	t.Run("tries in parallel do not pass together", func(t *testing.T) {
		e.srv.unlockIP = newAttempts(3, time.Minute, time.Hour, time.Hour)
		e.srv.unlockLink = newAttempts(100, time.Second, time.Minute, time.Hour)
		checks := e.srv.unlockChecks.Load()
		var wg sync.WaitGroup
		for range 20 {
			wg.Add(1)
			go func() {
				defer wg.Done()
				unlock(locked, "203.0.113.50", wrong)
			}()
		}
		wg.Wait()
		if got := e.srv.unlockChecks.Load() - checks; got > 4 {
			t.Fatalf("%d passwords were checked, want at most 4", got)
		}
	})

	t.Run("few passwords are checked at once", func(t *testing.T) {
		l := defaultLimits()
		l.unlockSlots, l.unlockWait = 1, 50*time.Millisecond
		e.srv.setLimits(l)
		e.srv.unlockSlot <- struct{}{}
		r := e.want(unlock(locked, "203.0.113.60", right), 503)
		if r.header.Get("Retry-After") == "" {
			t.Error("no Retry-After")
		}
		<-e.srv.unlockSlot
		e.want(unlock(locked, "203.0.113.60", right), 200)
	})
}

func TestANewLinkPasswordHasAtLeastEightCharacters(t *testing.T) {
	e := setup(t)
	id := e.newScene("Limites")
	for _, short := range []string{"a", "1234567", "sete çã"} {
		r := e.want(e.do("POST", "/api/scenes/"+id+"/shares", admin, map[string]any{"mode": "view", "password": short}), 400)
		if !strings.Contains(string(r.body), "password too short") {
			t.Errorf("%q: %s", short, r.body)
		}
	}
	e.share(id, map[string]any{"mode": "view", "password": "12345678"})
	e.share(id, map[string]any{"mode": "view", "password": "oito çãé"})

	// A link made before the rule keeps opening with the short password it has.
	hash, _ := bcrypt.GenerateFromPassword([]byte("abc"), bcrypt.MinCost)
	old, err := e.srv.store.CreateShare(store.WithWorkspace(context.Background(), e.srv.first), id, "view", string(hash), nil, e.me(admin).ID)
	if err != nil {
		t.Fatal(err)
	}
	e.want(e.do("POST", pub(old.Token)+"/unlock", "", map[string]string{"password": "abc"}), 200)
}

func TestLargeLinkBodiesAreReadAFewAtATime(t *testing.T) {
	e := setup(t)
	id := e.newScene("Limites")
	edit := e.share(id, map[string]any{"mode": "edit"})
	l := defaultLimits()
	l.heavySlots, l.heavyWait = 1, 50*time.Millisecond
	e.srv.setLimits(l)
	e.srv.heavySlot <- struct{}{}
	large := map[string]any{"elements": raw(`{"id":"a","type":"text","version":1,"versionNonce":1,"text":"` + strings.Repeat("a", heavyBody) + `"}`)}
	small := map[string]any{"elements": raw(`{"id":"b","version":1,"versionNonce":1}`)}
	if r := e.want(e.do("PUT", pub(edit.Token)+"/content", "", large), 503); r.header.Get("Retry-After") == "" {
		t.Error("no Retry-After")
	}
	// An ordinary save does not wait for a slot, and neither does a member.
	e.want(e.do("PUT", pub(edit.Token)+"/content", "", small), 200)
	e.want(e.do("PUT", "/api/scenes/"+id+"/content", admin, large), 200)
	<-e.srv.heavySlot
	e.want(e.do("PUT", pub(edit.Token)+"/content", "", large), 200)
}

func (e *env) dial(ctx context.Context, path string, headers ...string) (*websocket.Conn, *http.Response, error) {
	h := http.Header{}
	var protocols []string
	for i := 0; i+1 < len(headers); i += 2 {
		if headers[i] == "Sec-WebSocket-Protocol" {
			protocols = strings.Split(headers[i+1], ",")
			continue
		}
		h.Set(headers[i], headers[i+1])
	}
	c, res, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(e.url, "http")+path, &websocket.DialOptions{HTTPHeader: h, Subprotocols: protocols})
	if err == nil {
		e.t.Cleanup(func() { c.CloseNow() })
	}
	return c, res, err
}

// closedWith reads until the connection ends and answers the status it was closed with.
func closedWith(ctx context.Context, c *websocket.Conn) websocket.StatusCode {
	for {
		if _, _, err := c.Read(ctx); err != nil {
			return websocket.CloseStatus(err)
		}
	}
}

func TestALiveMessageOverTheCeilingOfItsTypeClosesTheConnection(t *testing.T) {
	e := setup(t)
	id := e.newScene("Ao vivo")
	view := e.share(id, map[string]any{"mode": "view"})
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	member := func() *websocket.Conn {
		c, _, err := e.dial(ctx, "/api/scenes/"+id+"/ws", "X-Forwarded-Email", admin)
		if err != nil {
			t.Fatal(err)
		}
		return c
	}
	listener := member()
	listener.SetReadLimit(-1)
	// The hello says the listener is in the room; until then what is relayed is not for it.
	if _, _, err := listener.Read(ctx); err != nil {
		t.Fatal(err)
	}
	heard := make(chan int, 64)
	go func() {
		for {
			_, data, err := listener.Read(ctx)
			if err != nil {
				return
			}
			if strings.Contains(string(data), `"relay"`) {
				heard <- len(data)
			}
		}
	}()
	pad := func(kind string, size int) []byte {
		head, tail := `{"t":"`+kind+`","p":"`, `"}`
		if kind == "update" { // only an update with elements is relayed
			head, tail = `{"t":"update","elements":[{"id":"a","type":"text","version":1,"versionNonce":1,"text":"`, `"}]}`
		}
		return []byte(head + strings.Repeat("x", size-len(head)-len(tail)) + tail)
	}
	for kind, limit := range map[string]int{
		"pointer": hub.MaxPointer, "call": hub.MaxOther, "rtc": hub.MaxSignal, "doc-cursor": hub.MaxSignal,
		"update": hub.MaxUpdate, "novidade": hub.MaxOther,
	} {
		c := member()
		if err := c.Write(ctx, websocket.MessageText, pad(kind, limit)); err != nil {
			t.Fatal(err)
		}
		select {
		case <-heard:
		case <-ctx.Done():
			t.Fatalf("%s at its ceiling was not relayed", kind)
		}
		_ = c.Write(ctx, websocket.MessageText, pad(kind, limit+1))
		if got := closedWith(ctx, c); got != websocket.StatusMessageTooBig {
			t.Errorf("%s over its ceiling: closed with %d, want %d", kind, got, websocket.StatusMessageTooBig)
		}
	}
	// Not JSON at all, and large: the same.
	c := member()
	_ = c.Write(ctx, websocket.MessageBinary, make([]byte, hub.MaxOther+1))
	if got := closedWith(ctx, c); got != websocket.StatusMessageTooBig {
		t.Errorf("junk: closed with %d", got)
	}
	// Whoever only reads cannot send what only an editor sends, whatever type it claims.
	guest, _, err := e.dial(ctx, pub(view.Token)+"/ws")
	if err != nil {
		t.Fatal(err)
	}
	_ = guest.Write(ctx, websocket.MessageText, pad("update", hub.MaxSignal+1))
	if got := closedWith(ctx, guest); got != websocket.StatusMessageTooBig {
		t.Errorf("reader: closed with %d", got)
	}
	select {
	case n := <-heard:
		t.Fatalf("a message over its ceiling was relayed (%d bytes)", n)
	case <-time.After(200 * time.Millisecond):
	}
}

func TestALiveConnectionHasAnAllowanceOfMessages(t *testing.T) {
	e := setup(t)
	id := e.newScene("Ao vivo")
	l := defaultLimits()
	l.wsPerSecond, l.wsBurst = 1, 5
	e.srv.setLimits(l)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	a, _, err := e.dial(ctx, "/api/scenes/"+id+"/ws", "X-Forwarded-Email", admin)
	if err != nil {
		t.Fatal(err)
	}
	b, _, err := e.dial(ctx, "/api/scenes/"+id+"/ws", "X-Forwarded-Email", editor)
	if err != nil {
		t.Fatal(err)
	}
	// The hello says b is in the room: dialing only says the server took the connection.
	if _, _, err := b.Read(ctx); err != nil {
		t.Fatal(err)
	}
	for range 50 {
		if a.Write(ctx, websocket.MessageText, []byte(`{"t":"pointer"}`)) != nil {
			break
		}
	}
	if got := closedWith(ctx, a); got != websocket.StatusPolicyViolation {
		t.Fatalf("closed with %d, want %d", got, websocket.StatusPolicyViolation)
	}
	relayed := 0
	for {
		rctx, done := context.WithTimeout(ctx, 300*time.Millisecond)
		_, data, err := b.Read(rctx)
		done()
		if err != nil {
			break
		}
		if strings.Contains(string(data), `"relay"`) {
			relayed++
		}
	}
	if relayed != 5 {
		t.Fatalf("%d messages were relayed, want the 5 of the allowance", relayed)
	}

	// Bytes have their own allowance.
	l = defaultLimits()
	l.wsBytesPerSecond, l.wsBytesBurst = 1, 1000
	e.srv.setLimits(l)
	c, _, err := e.dial(ctx, "/api/scenes/"+id+"/ws", "X-Forwarded-Email", admin)
	if err != nil {
		t.Fatal(err)
	}
	_ = c.Write(ctx, websocket.MessageText, []byte(`{"t":"pointer","p":"`+strings.Repeat("x", 1000)+`"}`))
	if got := closedWith(ctx, c); got != websocket.StatusPolicyViolation {
		t.Fatalf("bytes: closed with %d", got)
	}
}

func TestLiveConnectionsAreLimitedPerLinkAddressAndPerson(t *testing.T) {
	e := setup(t)
	id := e.newScene("Ao vivo")
	a, b := e.share(id, map[string]any{"mode": "view"}), e.share(id, map[string]any{"mode": "view"})
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	e.srv.cfg.TrustedProxies = 1
	refused := func(path string, headers ...string) {
		t.Helper()
		_, res, err := e.dial(ctx, path, headers...)
		if err == nil {
			t.Fatalf("%s: one connection too many was accepted", path)
		}
		if res == nil || res.StatusCode != 429 {
			t.Fatalf("%s: %v, want a 429", path, err)
		}
	}
	accepted := func(path string, headers ...string) *websocket.Conn {
		t.Helper()
		c, _, err := e.dial(ctx, path, headers...)
		if err != nil {
			t.Fatalf("%s: %v", path, err)
		}
		return c
	}
	l := defaultLimits()
	l.connsPerLink, l.connsPerIP, l.connsPerUser = 2, 3, 2
	e.srv.setLimits(l)

	// Per link, whatever the address.
	first := accepted(pub(a.Token)+"/ws", "X-Forwarded-For", "203.0.113.1")
	accepted(pub(a.Token)+"/ws", "X-Forwarded-For", "203.0.113.2")
	refused(pub(a.Token)+"/ws", "X-Forwarded-For", "203.0.113.3")
	// Per address, whatever the link: the third of this address is on another link.
	accepted(pub(b.Token)+"/ws", "X-Forwarded-For", "203.0.113.1")
	accepted(pub(b.Token)+"/ws", "X-Forwarded-For", "203.0.113.1")
	refused(pub(b.Token)+"/ws", "X-Forwarded-For", "9.9.9.9, 203.0.113.1")
	// A refused connection is not counted, and one that ends gives its place back.
	first.Close(websocket.StatusNormalClosure, "")
	deadline := time.Now().Add(5 * time.Second)
	for {
		c, _, err := e.dial(ctx, pub(a.Token)+"/ws", "X-Forwarded-For", "203.0.113.4")
		if err == nil {
			_ = c
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the place of a closed connection was not given back")
		}
		time.Sleep(20 * time.Millisecond)
	}
	// Per person, for members; another member has their own.
	accepted("/api/scenes/"+id+"/ws", "X-Forwarded-Email", admin)
	accepted("/api/scenes/"+id+"/ws", "X-Forwarded-Email", admin)
	refused("/api/scenes/"+id+"/ws", "X-Forwarded-Email", admin)
	accepted("/api/scenes/"+id+"/ws", "X-Forwarded-Email", editor)
}

func TestAFullRoomRefusesTheLiveConnection(t *testing.T) {
	e := setup(t)
	id := e.newScene("Cheia")
	for i := range hub.MaxRoom {
		c, err := e.srv.hub.Join(id, hub.Peer{ID: fmt.Sprint(i)}, "")
		if err != nil {
			t.Fatal(err)
		}
		go func() {
			for m := range c.Send {
				c.Took(m)
			}
		}()
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_, res, err := e.dial(ctx, "/api/scenes/"+id+"/ws", "X-Forwarded-Email", admin)
	if err == nil || res == nil || res.StatusCode != 429 {
		t.Fatalf("err = %v, want a 429", err)
	}
}

func TestAttemptsForgetAndStayBounded(t *testing.T) {
	now := time.Now()
	a := newAttempts(1, time.Second, 4*time.Second, time.Minute)
	a.now = func() time.Time { return now }
	waits := []time.Duration{0, 0}
	for _, want := range append(waits, time.Second, 2*time.Second, 4*time.Second, 4*time.Second) {
		if got := a.waiting("k"); got != want {
			t.Fatalf("waiting = %v, want %v", got, want)
		}
		now = now.Add(want)
		if got := a.try("k"); got != 0 {
			t.Fatalf("try after the wait = %v", got)
		}
	}
	if a.try("k") == 0 {
		t.Fatal("a try during the wait was counted as free")
	}
	now = now.Add(2 * time.Minute)
	if a.waiting("k") != 0 || len(a.m) != 0 {
		t.Fatalf("an idle key was kept: %v", a.m)
	}
	for i := range 20_000 {
		a.try(fmt.Sprint(i))
		now = now.Add(time.Second)
	}
	if len(a.m) > 10_000 {
		t.Fatalf("%d keys kept", len(a.m))
	}
}

func TestTheServerHasTimeoutsAndNoneForWriting(t *testing.T) {
	srv := NewHTTPServer(":0", http.NotFoundHandler())
	if srv.ReadHeaderTimeout <= 0 || srv.ReadTimeout <= 0 || srv.IdleTimeout <= 0 {
		t.Fatalf("a timeout is missing: %+v", srv)
	}
	// Writing has no deadline for the whole server: the live connection and the AI wait.
	if srv.WriteTimeout != 0 {
		t.Fatalf("WriteTimeout = %v", srv.WriteTimeout)
	}
}

// The server's read deadline covers a request arriving, not what comes after: a live
// connection outlives it, and so does a handler that takes long to answer (the AI).
func TestTheReadTimeoutEndsNeitherALiveConnectionNorASlowAnswer(t *testing.T) {
	e := setup(t)
	id := e.newScene("Ao vivo")
	const readTimeout = 300 * time.Millisecond
	mux := http.NewServeMux()
	mux.Handle("/", e.srv.Handler())
	mux.HandleFunc("POST /lento", func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		select {
		case <-r.Context().Done():
			http.Error(w, "cut", http.StatusServiceUnavailable)
		case <-time.After(4 * readTimeout):
			_, _ = io.WriteString(w, "ok")
		}
	})
	srv := httptest.NewUnstartedServer(mux)
	srv.Config.ReadTimeout = readTimeout
	srv.Start()
	defer srv.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	dial := func() *websocket.Conn {
		h := http.Header{}
		h.Set("X-Forwarded-Email", admin)
		c, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(srv.URL, "http")+"/api/scenes/"+id+"/ws", &websocket.DialOptions{HTTPHeader: h})
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { c.CloseNow() })
		return c
	}
	a, b := dial(), dial()
	time.Sleep(4 * readTimeout)
	if err := a.Write(ctx, websocket.MessageText, []byte(`{"t":"pointer","late":true}`)); err != nil {
		t.Fatal(err)
	}
	for {
		_, data, err := b.Read(ctx)
		if err != nil {
			t.Fatalf("the live connection ended with the read timeout: %v", err)
		}
		if strings.Contains(string(data), `"late"`) {
			break
		}
	}
	res, err := http.Post(srv.URL+"/lento", "text/plain", strings.NewReader("x"))
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if body, _ := io.ReadAll(res.Body); res.StatusCode != 200 || string(body) != "ok" {
		t.Fatalf("a slow answer was cut by the read timeout: %d %q", res.StatusCode, body)
	}
}
