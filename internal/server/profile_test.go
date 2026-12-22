package server

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"hash/crc32"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/coder/websocket"

	"github.com/renatobardi/oute-draw/internal/avatar"
	"github.com/renatobardi/oute-draw/internal/store"
)

const (
	ana = "ana@oute.pro"
)

func (e *env) profile(email string) store.Profile {
	e.t.Helper()
	var p store.Profile
	e.want(e.do("GET", "/api/profile", email, nil), 200).json(e.t, &p)
	return p
}

func (e *env) me(email string, headers ...string) store.User {
	e.t.Helper()
	var m struct{ User store.User }
	e.want(e.do("GET", "/api/me", email, nil, headers...), 200).json(e.t, &m)
	return m.User
}

func testPNG(w, h int) []byte {
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.Set(x, y, color.NRGBA{R: uint8(x), G: uint8(y), B: 120, A: 255})
		}
	}
	var b bytes.Buffer
	_ = png.Encode(&b, img)
	return b.Bytes()
}

func TestAliasBecomesTheShownNameAndTheLoginNoLongerOverwritesIt(t *testing.T) {
	e := setup(t)
	if got := e.me(ana, "X-Forwarded-Preferred-Username", "Ana Souza").Name; got != "Ana Souza" {
		t.Fatalf("name = %q", got)
	}
	var p store.Profile
	e.want(e.do("PUT", "/api/profile", ana, map[string]string{
		"alias": "Aninha", "title": "Arquiteta", "team": "Plataforma", "bio": "Desenho sistemas.", "timezone": "America/Sao_Paulo", "avatarColor": "azul",
	}), 200).json(t, &p)
	if p.Alias != "Aninha" || p.Name != "Aninha" || p.LoginName != "Ana Souza" || p.Title != "Arquiteta" || p.Timezone != "America/Sao_Paulo" {
		t.Fatalf("profile = %+v", p)
	}
	// The next sign-in still brings the name of the login: the alias stays.
	u := e.me(ana, "X-Forwarded-Preferred-Username", "Ana Souza")
	if u.Name != "Aninha" || u.Title != "Arquiteta" || u.Team != "Plataforma" || u.AvatarColor != "azul" {
		t.Fatalf("me = %+v", u)
	}
	e.srv.forgetUsers()
	if got := e.me(ana, "X-Forwarded-Preferred-Username", "Ana S.").Name; got != "Aninha" {
		t.Fatalf("after a new login name = %q, want the alias", got)
	}
	// Without the alias the shown name is the one of the login again.
	e.want(e.do("PUT", "/api/profile", ana, map[string]string{"alias": ""}), 200).json(t, &p)
	if p.Name != "Ana S." || p.Alias != "" {
		t.Fatalf("cleared profile = %+v", p)
	}
}

func TestAliasOfSomeoneElseIsRefused(t *testing.T) {
	e := setup(t)
	e.me(ana, "X-Forwarded-Preferred-Username", "Ana Souza")
	e.me(bia)
	for _, taken := range []string{"Ana Souza", "ana souza", "ANA SOUZA"} {
		r := e.want(e.do("PUT", "/api/profile", bia, map[string]string{"alias": taken}), 409)
		if !strings.Contains(string(r.body), "name_taken") {
			t.Fatalf("body = %s", r.body)
		}
	}
	if got := e.profile(bia).Name; got != "bia" {
		t.Fatalf("name after refusals = %q", got)
	}
	// One's own login name is free to use as the alias.
	e.want(e.do("PUT", "/api/profile", ana, map[string]string{"alias": "Ana Souza"}), 200)
}

func TestProfileRefusesUnknownColourAndTimeZone(t *testing.T) {
	e := setup(t)
	e.want(e.do("PUT", "/api/profile", ana, map[string]string{"avatarColor": "url(javascript:alert(1))"}), 400)
	e.want(e.do("PUT", "/api/profile", ana, map[string]string{"timezone": "../../etc/passwd"}), 400)
	e.want(e.do("PUT", "/api/profile", ana, map[string]string{"timezone": "Local"}), 400)
	e.want(e.do("GET", "/api/profile", "", nil), 401)
	e.want(e.do("PUT", "/api/profile", "", map[string]string{"alias": "x"}), 401)
}

// The alias is repeated to everyone in a drawing (presence), in comments and in mentions,
// and guests without a login read it. Whatever is typed, what leaves the server is one
// short line without control or invisible characters.
func TestHostileAliasLeavesTheServerClean(t *testing.T) {
	e := setup(t)
	hostile := []string{
		"<img src=x onerror=alert(1)>",
		"Ana\u202Eadmin\u202C",                              // bidi override: would read backwards
		"A\u200Bn\u200Da\uFEFF",                             // zero-width characters
		"Ana\r\nX-Injected: 1\x00\x1b[31m",                  // control characters
		"  muitos     espaços \t\n aqui  ",                  // runs of space
		strings.Repeat("ç", 500),                            // far over the limit
		"\u2028\u2029\uFFFD" + strings.Repeat("\u0301", 80), // separators and a pile of combining marks
		"\xff\xfe\xfd",                                      // not UTF-8
	}
	id := e.newScene("Ao vivo")
	var link store.ShareLink
	e.want(e.do("POST", "/api/scenes/"+id+"/shares", admin, map[string]string{"mode": "view"}), 201).json(t, &link)
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	wsURL := "ws" + strings.TrimPrefix(e.url, "http")

	check := func(where, in, got string) {
		t.Helper()
		if !utf8.ValidString(got) || utf8.RuneCountInString(got) > maxAlias || got != strings.TrimSpace(got) || strings.Contains(got, "  ") {
			t.Fatalf("%s: alias %q came out as %q", where, in, got)
		}
		for _, r := range got {
			if unicode.IsControl(r) || unicode.In(r, unicode.Cf, unicode.Zl, unicode.Zp) || r == unicode.ReplacementChar || (unicode.IsSpace(r) && r != ' ') {
				t.Fatalf("%s: alias %q came out with %U in %q", where, in, r, got)
			}
		}
	}
	for _, in := range hostile {
		body, _ := json.Marshal(map[string]string{"alias": in, "title": in, "team": in, "bio": in})
		var p store.Profile
		e.want(e.do("PUT", "/api/profile", ana, body), 200).json(t, &p)
		check("profile", in, p.Alias)
		for _, f := range []string{p.Title, p.Team, p.Bio} {
			for _, r := range f {
				if unicode.IsControl(r) || unicode.In(r, unicode.Cf, unicode.Zl, unicode.Zp) {
					t.Fatalf("field of %q came out with %U", in, r)
				}
			}
		}
		if utf8.RuneCountInString(p.Title) > maxTitle || utf8.RuneCountInString(p.Team) > maxTeam || utf8.RuneCountInString(p.Bio) > maxBio {
			t.Fatalf("field over its limit for %q: %+v", in, p)
		}
		name := e.me(ana).Name
		check("me", in, name)

		// What a guest without a login receives when this person enters the drawing.
		guest, _, err := websocket.Dial(ctx, wsURL+"/api/public/s/"+link.Token+"/ws?name=Convidado", nil)
		if err != nil {
			t.Fatal(err)
		}
		if _, _, err := guest.Read(ctx); err != nil { // hello
			t.Fatal(err)
		}
		h := http.Header{}
		h.Set("X-Forwarded-Email", ana)
		member, _, err := websocket.Dial(ctx, wsURL+"/api/scenes/"+id+"/ws", &websocket.DialOptions{HTTPHeader: h})
		if err != nil {
			t.Fatal(err)
		}
		_, data, err := guest.Read(ctx)
		if err != nil {
			t.Fatal(err)
		}
		var m struct {
			T    string
			Peer struct{ Name string }
		}
		if err := json.Unmarshal(data, &m); err != nil || m.T != "join" {
			t.Fatalf("guest got %s", data)
		}
		check("presence", in, m.Peer.Name)
		if m.Peer.Name != name {
			t.Fatalf("presence name %q, me name %q", m.Peer.Name, name)
		}
		member.CloseNow()
		guest.CloseNow()
	}
	// The markup is text: it is kept as typed and travels escaped inside the JSON.
	e.want(e.do("PUT", "/api/profile", ana, map[string]string{"alias": hostile[0]}), 200)
	r := e.want(e.do("GET", "/api/me", ana, nil), 200)
	if bytes.Contains(r.body, []byte("<img")) || e.me(ana).Name != hostile[0] {
		t.Fatalf("markup in the alias: body %s", r.body)
	}
}

func TestUploadedAvatarIsRepaintedAndServedToMembersOnly(t *testing.T) {
	e := setup(t)
	id := e.me(ana).ID
	e.want(e.do("GET", "/api/users/"+id+"/avatar", bia, nil), 404)

	var p store.Profile
	e.want(e.do("POST", "/api/profile/avatar", ana, testPNG(640, 320), "Content-Type", "image/png"), 200).json(t, &p)
	if p.AvatarKind != "upload" || p.AvatarVersion != 1 {
		t.Fatalf("profile = %+v", p)
	}
	r := e.want(e.do("GET", "/api/users/"+id+"/avatar?v=1", bia, nil), 200)
	cfg, format, err := image.DecodeConfig(bytes.NewReader(r.body))
	if err != nil || format != "png" || cfg.Width != 256 || cfg.Height != 256 {
		t.Fatalf("served avatar: %v %s %dx%d", err, format, cfg.Width, cfg.Height)
	}
	if ct, csp, cc := r.header.Get("Content-Type"), r.header.Get("Content-Security-Policy"), r.header.Get("Cache-Control"); ct != "image/png" ||
		!strings.Contains(csp, "sandbox") || !strings.Contains(cc, "immutable") || !strings.Contains(cc, "private") || r.header.Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("headers: %q %q %q", ct, csp, cc)
	}
	// An address with another version is not cached as if it were this picture.
	if cc := e.want(e.do("GET", "/api/users/"+id+"/avatar?v=9", bia, nil), 200).header.Get("Cache-Control"); strings.Contains(cc, "immutable") {
		t.Fatalf("stale version cached: %q", cc)
	}
	// Without a login there is no picture, and a guest's link does not open the route either.
	e.want(e.do("GET", "/api/users/"+id+"/avatar", "", nil), 401)
	e.want(e.do("POST", "/api/profile/avatar", "", testPNG(8, 8)), 401)
	e.want(e.do("GET", "/api/users/not-a-uuid/avatar", bia, nil), 404)

	// Back to the initials: the stored picture goes away.
	e.want(e.do("PUT", "/api/profile/avatar", ana, map[string]string{"kind": "initials"}), 200).json(t, &p)
	if p.AvatarKind != "initials" || p.AvatarVersion != 2 {
		t.Fatalf("profile = %+v", p)
	}
	e.want(e.do("GET", "/api/users/"+id+"/avatar", bia, nil), 404)
	e.want(e.do("PUT", "/api/profile/avatar", ana, map[string]string{"kind": "upload"}), 400)
	e.want(e.do("PUT", "/api/profile/avatar", ana, map[string]string{"kind": "svg"}), 400)
}

// pngDeclaring is a PNG whose header declares w x h and that carries almost no data: the
// shape of a decompression bomb.
func pngDeclaring(w, h uint32) []byte {
	chunk := func(kind string, data []byte) []byte {
		var b bytes.Buffer
		_ = binary.Write(&b, binary.BigEndian, uint32(len(data)))
		b.WriteString(kind)
		b.Write(data)
		_ = binary.Write(&b, binary.BigEndian, crc32.ChecksumIEEE(append([]byte(kind), data...)))
		return b.Bytes()
	}
	ihdr := make([]byte, 13)
	binary.BigEndian.PutUint32(ihdr[0:], w)
	binary.BigEndian.PutUint32(ihdr[4:], h)
	ihdr[8], ihdr[9] = 8, 6
	out := []byte("\x89PNG\r\n\x1a\n")
	out = append(out, chunk("IHDR", ihdr)...)
	out = append(out, chunk("IDAT", []byte{0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01})...)
	return append(out, chunk("IEND", nil)...)
}

func TestHostileAvatarFilesAreRefused(t *testing.T) {
	e := setup(t)
	id := e.me(ana).ID
	svg := `<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script></svg>`
	gif := "GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff!\xf9\x04\x01\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;"
	for name, body := range map[string][]byte{
		"svg declared as png":  []byte(svg),
		"html":                 []byte("<!doctype html><script>alert(1)</script>"),
		"gif":                  []byte(gif),
		"empty":                {},
		"truncated png":        testPNG(64, 64)[:40],
		"bomb 60000x60000":     pngDeclaring(60000, 60000),
		"bomb 5000x5000":       pngDeclaring(5000, 5000),
		"png header then junk": append([]byte("\x89PNG\r\n\x1a\n"), bytes.Repeat([]byte{0xff}, 4096)...),
	} {
		start := time.Now()
		e.want(e.do("POST", "/api/profile/avatar", ana, body, "Content-Type", "image/png"), 400)
		if d := time.Since(start); d > 2*time.Second {
			t.Fatalf("%s: refused after %v", name, d)
		}
	}
	// One byte over the limit is refused by size, before anything is decoded.
	e.want(e.do("POST", "/api/profile/avatar", ana, bytes.Repeat([]byte{0}, avatar.MaxBytes+1)), 413)
	if p := e.profile(ana); p.AvatarKind != "initials" || p.AvatarVersion != 0 {
		t.Fatalf("a refused file changed the profile: %+v", p)
	}
	e.want(e.do("GET", "/api/users/"+id+"/avatar", ana, nil), 404)
}

func TestAvatarFromGravatarAndGithub(t *testing.T) {
	e := setup(t)
	id := e.me(ana).ID
	var asked []string
	mode := "ok"
	other := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write(testPNG(32, 32)) }))
	defer other.Close()
	site := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked = append(asked, r.URL.String())
		switch mode {
		case "ok":
			_, _ = w.Write(testPNG(300, 300))
		case "missing":
			http.NotFound(w, r)
		case "error":
			http.Error(w, "boom", http.StatusInternalServerError)
		case "html":
			_, _ = w.Write([]byte("<html><script>alert(1)</script></html>"))
		case "huge":
			_, _ = w.Write(bytes.Repeat([]byte{0}, avatar.MaxBytes+10))
		case "redirect":
			// To a host outside the list: the server must not follow it (SSRF).
			http.Redirect(w, r, other.URL+"/internal", http.StatusFound)
		}
	}))
	defer site.Close()
	e.srv.avatars = &avatar.Fetcher{GravatarBase: site.URL, GithubBase: site.URL}

	var p store.Profile
	e.want(e.do("PUT", "/api/profile/avatar", ana, map[string]string{"kind": "gravatar"}), 200).json(t, &p)
	// sha256("ana@oute.pro"): the address itself is never sent.
	if len(asked) != 1 || !strings.HasPrefix(asked[0], "/avatar/") || strings.Contains(asked[0], "ana") || !strings.Contains(asked[0], "d=404") {
		t.Fatalf("asked gravatar for %v", asked)
	}
	if p.AvatarKind != "gravatar" {
		t.Fatalf("profile = %+v", p)
	}
	e.want(e.do("GET", "/api/users/"+id+"/avatar", bia, nil), 200)

	asked = nil
	e.want(e.do("PUT", "/api/profile/avatar", ana, map[string]string{"kind": "github", "github": "@octo-cat"}), 200).json(t, &p)
	if len(asked) != 1 || asked[0] != "/octo-cat.png?size=256" || p.AvatarKind != "github" || p.AvatarGithub != "octo-cat" {
		t.Fatalf("asked github for %v; profile %+v", asked, p)
	}
	before := p.AvatarVersion

	// A user name that is not one never becomes a request.
	asked = nil
	for _, bad := range []string{"", "../../etc/passwd", "a/b", "evil.example.com/x", "a--b", "-a", "a-", strings.Repeat("a", 40), "a b", "a?x=1", "a#b", "a%2Fb"} {
		e.want(e.do("PUT", "/api/profile/avatar", ana, map[string]string{"kind": "github", "github": bad}), 400)
	}
	if len(asked) != 0 {
		t.Fatalf("a bad user name reached the site: %v", asked)
	}
	for m, want := range map[string]int{"missing": 404, "error": 502, "html": 502, "huge": 502, "redirect": 502} {
		mode = m
		e.want(e.do("PUT", "/api/profile/avatar", ana, map[string]string{"kind": "gravatar"}), want)
		e.want(e.do("PUT", "/api/profile/avatar", ana, map[string]string{"kind": "github", "github": "octo-cat"}), want)
	}
	// None of the failures changed what was stored.
	if p := e.profile(ana); p.AvatarKind != "github" || p.AvatarVersion != before {
		t.Fatalf("a failed fetch changed the profile: %+v", p)
	}
}
