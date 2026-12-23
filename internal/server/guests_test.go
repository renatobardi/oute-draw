package server

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/renatobardi/oute-draw/internal/store"
)

type liveConn struct {
	t *testing.T
	c *websocket.Conn
	// id is the connection's own id, from the hello.
	id    string
	hello map[string]any
}

func (e *env) live(ctx context.Context, path string, headers ...string) *liveConn {
	e.t.Helper()
	c, _, err := e.dial(ctx, path, headers...)
	if err != nil {
		e.t.Fatal(err)
	}
	l := &liveConn{t: e.t, c: c}
	l.hello = l.next(ctx)
	l.id, _ = l.hello["id"].(string)
	return l
}

func (l *liveConn) next(ctx context.Context) map[string]any {
	l.t.Helper()
	_, data, err := l.c.Read(ctx)
	if err != nil {
		l.t.Fatal(err)
	}
	var m map[string]any
	if err := json.Unmarshal(data, &m); err != nil {
		l.t.Fatal(err)
	}
	return m
}

func (l *liveConn) send(ctx context.Context, msg string) {
	l.t.Helper()
	if err := l.c.Write(ctx, websocket.MessageText, []byte(msg)); err != nil {
		l.t.Fatal(err)
	}
}

// relays reads until the marker (a pointer the sender broadcasts last) and answers the
// types of what was relayed before it.
func (l *liveConn) relaysUntil(ctx context.Context, marker string) []string {
	l.t.Helper()
	var kinds []string
	for {
		m := l.next(ctx)
		if m["t"] != "relay" {
			continue
		}
		inner, _ := m["m"].(map[string]any)
		if inner["mark"] == marker {
			return kinds
		}
		kind, _ := inner["t"].(string)
		kinds = append(kinds, kind)
	}
}

func TestCallSignallingIsOnlyBetweenMembers(t *testing.T) {
	e := setup(t)
	id := e.newScene("Chamada")
	view, edit := e.share(id, map[string]any{"mode": "view"}), e.share(id, map[string]any{"mode": "edit"})
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	ana := e.live(ctx, "/api/scenes/"+id+"/ws", "X-Forwarded-Email", admin)
	bia := e.live(ctx, "/api/scenes/"+id+"/ws", "X-Forwarded-Email", editor)
	reader := e.live(ctx, pub(view.Token)+"/ws?name=Leitor")
	writer := e.live(ctx, pub(edit.Token)+"/ws?name=Editora")

	// The room is told who is a guest, and who takes part in calls.
	peers := map[string]map[string]any{}
	for _, p := range writer.hello["peers"].([]any) {
		p := p.(map[string]any)
		peers[p["id"].(string)] = p
	}
	for l, want := range map[*liveConn][2]bool{ana: {false, true}, bia: {false, true}, reader: {true, false}} {
		p := peers[l.id]
		if p["guest"] != want[0] || p["call"] != want[1] {
			t.Errorf("peer %v: guest=%v call=%v, want %v", p["name"], p["guest"], p["call"], want)
		}
	}

	hostile := []string{
		`{"t":"call","on":true,"muted":false}`,
		`{"t":"call","to":"` + ana.id + `","on":true}`,
		`{"t":"rtc","to":"` + ana.id + `","desc":{"type":"offer","sdp":"v=0"}}`,
		`{"t":"rtc","desc":{"type":"offer","sdp":"v=0"}}`,
		`{"t":"rtc","to":"` + bia.id + `","cand":{"candidate":"candidate:1 1 udp 1 192.0.2.1 9 typ host"}}`,
		// Keys the server must not take for the type or the addressee.
		`{"T":"rtc","t":"rtc","To":"` + ana.id + `","to":"` + ana.id + `","desc":{}}`,
		`{"t":"rtc","t":"pointer","to":"` + ana.id + `","desc":{"type":"offer","sdp":"v=0"}}`,
	}
	for name, guest := range map[string]*liveConn{"read-only guest": reader, "editing guest": writer} {
		for _, m := range hostile {
			guest.send(ctx, m)
		}
		guest.send(ctx, `{"t":"pointer","mark":"`+name+`"}`)
		for _, member := range []*liveConn{ana, bia} {
			got := member.relaysUntil(ctx, name)
			// The last hostile message has two "t" keys: a reader that takes the last one
			// sees a pointer, and so does the server, which relays it as one. No reader
			// may see a call in it.
			for _, kind := range got {
				if kind == "call" || kind == "rtc" {
					t.Errorf("%s: a member received %q from a guest (all: %v)", name, kind, got)
				}
			}
		}
	}

	// A member's call reaches the other member and no guest, addressed or not.
	ana.send(ctx, `{"t":"call","on":true}`)
	ana.send(ctx, `{"t":"rtc","to":"`+reader.id+`","desc":{"type":"offer","sdp":"v=0"}}`)
	ana.send(ctx, `{"t":"rtc","to":"`+writer.id+`","desc":{"type":"offer","sdp":"v=0"}}`)
	ana.send(ctx, `{"t":"call","to":"`+writer.id+`","on":true}`)
	ana.send(ctx, `{"t":"rtc","to":"`+bia.id+`","desc":{"type":"offer","sdp":"v=0"}}`)
	ana.send(ctx, `{"t":"pointer","mark":"fim"}`)
	if got := bia.relaysUntil(ctx, "fim"); len(got) != 2 || got[0] != "call" || got[1] != "rtc" {
		t.Errorf("the other member got %v, want [call rtc]", got)
	}
	// The two guests relayed pointers to each other above; nothing else may have come.
	for name, guest := range map[string]*liveConn{"read-only guest": reader, "editing guest": writer} {
		for _, kind := range guest.relaysUntil(ctx, "fim") {
			if kind != "pointer" {
				t.Errorf("%s received %q", name, kind)
			}
		}
	}
}

func TestAGuestIsNotHandedTheCallOrItsMediaServers(t *testing.T) {
	e := setup(t)
	e.srv.cfg.ICEServers = json.RawMessage(`[{"urls":"turn:turn.example:3478","username":"u","credential":"segredo-fixo"}]`)
	id := e.newScene("Chamada")
	type answer struct {
		Access struct {
			Guest   bool `json:"guest"`
			CanCall bool `json:"canCall"`
		} `json:"access"`
		ICEServers []map[string]any `json:"iceServers"`
	}
	var member answer
	e.want(e.do("GET", "/api/scenes/"+id, admin, nil), 200).json(t, &member)
	if !member.Access.CanCall || len(member.ICEServers) != 1 {
		t.Fatalf("member: %+v", member)
	}
	for _, mode := range []string{"view", "edit"} {
		link := e.share(id, map[string]any{"mode": mode})
		r := e.want(e.do("GET", pub(link.Token), "", nil), 200)
		var guest answer
		r.json(t, &guest)
		if guest.Access.CanCall || !guest.Access.Guest || guest.ICEServers == nil || len(guest.ICEServers) != 0 {
			t.Errorf("%s link: %+v", mode, guest)
		}
		if strings.Contains(string(r.body), "segredo-fixo") || strings.Contains(string(r.body), "turn.example") {
			t.Errorf("%s link: the media servers were handed to a guest: %s", mode, r.body)
		}
	}
}

func TestGuestsAreMarkedInCommentsVersionsAndByName(t *testing.T) {
	e := setup(t)
	// Two members: one with the name the login gave, one named after the e-mail.
	e.me(editor, "X-Forwarded-Preferred-Username", "Ana Souza")
	e.me(admin)
	id := e.newScene("Convidados", `{"id":"a","version":1,"versionNonce":1}`)
	edit := e.share(id, map[string]any{"mode": "edit"})
	e.srv.forgetNames()

	name := func(guest string) string {
		var sc struct {
			Access struct{ Name string } `json:"access"`
		}
		e.want(e.do("GET", pub(edit.Token), "", nil, "X-Guest-Name", guest), 200).json(t, &sc)
		return sc.Access.Name
	}
	for guest, want := range map[string]string{
		"Ana Souza":               "Ana Souza (convidado)",
		"ana souza":               "ana souza (convidado)",
		"  ANA   SOUZA ":          "ANA   SOUZA (convidado)",
		"Aná Sôuza":               "Aná Sôuza (convidado)",
		"Ana\u00a0Souza":          "Ana\u00a0Souza (convidado)",
		"Ana.Souza":               "Ana.Souza (convidado)",
		"A\u200bna Souza":         "A\u200bna Souza (convidado)",
		"Ａｎａ Ｓｏｕｚａ":               "Ａｎａ Ｓｏｕｚａ (convidado)",
		"admin":                   "admin (convidado)",
		"Ana Souza (convidado)":   "Ana Souza (convidado)",
		"Ana Souzas":              "Ana Souzas",
		"Bia Lima":                "Bia Lima",
		"":                        "Convidado",
		"<img src=x onerror=1>":   "<img src=x onerror=1>",
		strings.Repeat("ç", 5000): strings.Repeat("ç", 200),
	} {
		if got := name(guest); got != want {
			t.Errorf("guest %q is called %q, want %q", guest, got, want)
		}
	}

	// A comment says whether a guest wrote it; the name it carries is the marked one.
	var byGuest, byMember store.Comment
	e.want(e.do("POST", pub(edit.Token)+"/comments", "", map[string]any{"body": "oi"}, "X-Guest-Name", "ANA SOUZA"), 201).json(t, &byGuest)
	e.want(e.do("POST", "/api/scenes/"+id+"/comments", editor, map[string]any{"body": "olá"}), 201).json(t, &byMember)
	if byGuest.Guest == nil || !*byGuest.Guest || byGuest.AuthorName != "ANA SOUZA (convidado)" || byGuest.AuthorID != nil {
		t.Errorf("guest comment: guest=%v name=%q", byGuest.Guest, byGuest.AuthorName)
	}
	if byMember.Guest == nil || *byMember.Guest || byMember.AuthorName != "Ana Souza" {
		t.Errorf("member comment: guest=%v name=%q", byMember.Guest, byMember.AuthorName)
	}
	var list []struct {
		AuthorName string `json:"authorName"`
		Guest      bool   `json:"guest"`
	}
	e.want(e.do("GET", "/api/scenes/"+id+"/comments", admin, nil), 200).json(t, &list)
	if len(list) != 2 || !list[0].Guest || list[1].Guest {
		t.Errorf("comment list: %+v", list)
	}
	// A guest cannot say it is not one.
	var forged struct {
		Guest bool `json:"guest"`
	}
	e.want(e.do("POST", pub(edit.Token)+"/comments", "", map[string]any{"body": "x", "guest": false, "authorId": e.me(admin).ID, "authorName": "admin"}, "X-Guest-Name", "Bia"), 201).json(t, &forged)
	if !forged.Guest {
		t.Error("a guest's comment came back as a member's")
	}

	// The version a guest's save leaves behind carries the mark in the name.
	change := map[string]any{"elements": raw(`{"id":"b","version":1,"versionNonce":1}`)}
	e.want(e.do("PUT", pub(edit.Token)+"/content", "", change, "X-Guest-Name", "Bia Lima"), 200)
	var versions []store.Version
	e.want(e.do("GET", "/api/scenes/"+id+"/versions", admin, nil), 200).json(t, &versions)
	if len(versions) != 1 || versions[0].AuthorName != "Bia Lima (convidado)" || versions[0].Guest == nil || !*versions[0].Guest {
		t.Errorf("versions: %+v", versions)
	}

	// In the room, the name is the marked one too.
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	member := e.live(ctx, "/api/scenes/"+id+"/ws", "X-Forwarded-Email", admin)
	e.live(ctx, pub(edit.Token)+"/ws?name=Ana%20Souza")
	join := member.next(ctx)
	peer, _ := join["peer"].(map[string]any)
	if join["t"] != "join" || peer["name"] != "Ana Souza (convidado)" || peer["guest"] != true || peer["call"] != false {
		t.Errorf("join = %v", join)
	}

	// A member who changes name is compared by the new one.
	e.want(e.do("PUT", "/api/profile", editor, map[string]string{"alias": "Carla Dias"}), 200)
	if got := name("carla dias"); got != "carla dias (convidado)" {
		t.Errorf("after the member took an alias: %q", got)
	}
	// The name of the login still reads as that member.
	if got := name("Ana Souza"); got != "Ana Souza (convidado)" {
		t.Errorf("the login name of a member with an alias: %q", got)
	}
}

func TestNameKey(t *testing.T) {
	for a, b := range map[string]string{
		"Ana Souza": "anasouza", " ANA\tsouza\n": "anasouza", "Ána Sôuzã": "anasouza", "ana-souza_": "anasouza",
		"Ana\u200b Souza": "anasouza", "ﬁlipe": "filipe", "Ａｎａ": "ana", "José 2": "jose2", "!!!": "", "": "",
	} {
		if got := nameKey(a); got != b {
			t.Errorf("nameKey(%q) = %q, want %q", a, got, b)
		}
	}
	if got := guestMarked(strings.Repeat("a", 200)); len([]rune(got)) != 200 || !strings.HasSuffix(got, guestMark) {
		t.Errorf("a long name lost the mark: %d runes", len([]rune(got)))
	}
}

// A guest is compared with the members of the link's workspace only. A mark for the name
// of somebody of another workspace would tell the guest who has an account there.
func TestAGuestNameIsComparedOnlyInsideTheWorkspaceOfTheLink(t *testing.T) {
	e, _, _ := twoTenants(t)
	name := func(token, guest string) string {
		var sc struct {
			Access struct{ Name string } `json:"access"`
		}
		e.want(e.do("GET", pub(token), "", nil, "X-Guest-Name", guest), 200).json(t, &sc)
		return sc.Access.Name
	}
	// Twice: the second round answers from what the first left in memory.
	for round := 1; round <= 2; round++ {
		for _, c := range []struct{ token, guest, want string }{
			{"vivo-1", "Alice", "Alice (convidado)"},
			{"vivo-1", "Bob", "Bob"},
			{"vivo-2", "Bob", "Bob (convidado)"},
			{"vivo-2", "Alice", "Alice"},
		} {
			if got := name(c.token, c.guest); got != c.want {
				t.Errorf("round %d, link %s: guest %q is called %q, want %q", round, c.token, c.guest, got, c.want)
			}
		}
	}
}

// The mark is a column. What was written before it is told only where it can be; what the
// binary before writes, without naming the column, gets it all the same.
func TestTheGuestColumnTellsOnlyWhatIsKnown(t *testing.T) {
	setup(t)
	conn := testConn(t)
	ctx := context.Background()
	const step = "0030_guest_column.sql"
	run := schemaUpTo(t, conn, step)
	var first string
	if err := conn.QueryRow(ctx, `SELECT id FROM workspaces`).Scan(&first); err != nil {
		t.Fatal(err)
	}
	c := wsConn(t, first)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := c.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO users (id, email, name, role) VALUES ($1, 'ana@exemplo.test', 'Ana', 'editor'), ($2, 'eva@exemplo.test', 'Eva (convidado)', 'editor')`, seedID(1, 1), seedID(2, 1))
	exec(`INSERT INTO scenes (id, title, owner_id) VALUES ($1, 'Desenho', $2)`, seedID(1, 3), seedID(1, 1))
	// The statements of the binary before.
	write := func(when string) {
		for name, author := range map[string]any{"Ana": seedID(1, 1), "Bia": nil, store.GoneName: nil} {
			exec(`INSERT INTO comments (id, scene_id, author_id, author_name, x, y, body) VALUES (gen_random_uuid(), $1, $2, $3, 0, 0, $4)`, seedID(1, 3), author, name, when)
		}
		for _, name := range []string{"Ana", "Bia (convidado)", "Eva (convidado)"} {
			exec(`INSERT INTO scene_versions (id, scene_id, label, auto, author_name, elements, app_state) VALUES (gen_random_uuid(), $1, $2, true, $3, '[]', '{}')`, seedID(1, 3), when, name)
		}
		exec(`INSERT INTO scene_versions (id, scene_id, label, auto, author_name, elements, app_state) VALUES (gen_random_uuid(), $1, $2, false, 'Eva (convidado)', '[]', '{}')`, seedID(1, 3), when)
	}
	check := func(sql, when, want string) {
		t.Helper()
		var got string
		if err := c.QueryRow(ctx, sql, when).Scan(&got); err != nil || got != want {
			t.Errorf("%s: %s (%v), want %s", when, got, err, want)
		}
	}
	const comments = `SELECT string_agg(author_name || '=' || coalesce(guest::text, '?'), ', ' ORDER BY author_name) FROM comments WHERE body = $1`
	const versions = `SELECT string_agg(author_name || CASE WHEN auto THEN '' ELSE '*' END || '=' || coalesce(guest::text, '?'), ', ' ORDER BY author_name, auto) FROM scene_versions WHERE label = $1`
	write("antes")
	run(step)
	check(comments, "antes", "Ana=false, Bia=true, "+store.GoneName+"=?")
	write("binário anterior")
	// Written now, a comment without an author is a guest's, whatever the name.
	check(comments, "binário anterior", "Ana=false, Bia=true, "+store.GoneName+"=true")
	for _, when := range []string{"antes", "binário anterior"} {
		check(versions, when, "Ana=?, Bia (convidado)=true, Eva (convidado)*=false, Eva (convidado)=?")
	}
}

// A member who deletes the account leaves comments without an author: they do not become a guest's.
func TestADeletedAccountIsNotAGuest(t *testing.T) {
	e, _, _ := twoTenants(t)
	freeInvites(e)
	const carol = "carol@exemplo.test"
	e.want(e.accept(carol, e.invite("/api/w/vizinho/invites", bob, carol, "editor").token()), 200)
	path := "/api/w/vizinho/scenes/" + seedID(2, 3) + "/comments"
	var c store.Comment
	e.want(e.do("POST", path, carol, map[string]any{"body": "da Carol"}), 201).json(t, &c)
	e.want(e.do("DELETE", "/api/account", carol, map[string]string{"confirm": carol}), 204)
	var list []store.Comment
	e.want(e.do("GET", path, bob, nil), 200).json(t, &list)
	for _, got := range list {
		if got.ID == c.ID {
			if got.AuthorName != store.GoneName || got.AuthorID != nil || got.Guest == nil || *got.Guest {
				t.Errorf("after the account is gone: %+v", got)
			}
			return
		}
	}
	t.Error("the comment is gone")
}
