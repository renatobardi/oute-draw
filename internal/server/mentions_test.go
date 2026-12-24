package server

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"strings"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/renatobardi/oute-draw/internal/mailer"
	"github.com/renatobardi/oute-draw/internal/mailtest"
	"github.com/renatobardi/oute-draw/internal/store"
)

const (
	bia  = "bia@oute.pro"
	caio = "caio@oute.pro"
)

type bell struct {
	Items []store.Notification `json:"items"`
	// Unread is how many items are still to read.
	Unread int `json:"unread"`
}

func (e *env) bell(email string) bell {
	e.t.Helper()
	var b bell
	e.want(e.do("GET", "/api/notifications", email, nil), 200).json(e.t, &b)
	return b
}

// people makes the accounts exist and returns their ids by e-mail.
func (e *env) people(emails ...string) map[string]string {
	e.t.Helper()
	for _, m := range emails {
		e.want(e.do("GET", "/api/me", m, nil), 200)
	}
	var list []store.User
	e.want(e.do("GET", "/api/users", admin, nil), 200).json(e.t, &list)
	ids := map[string]string{}
	for _, u := range list {
		ids[u.Email] = u.ID
	}
	return ids
}

// withMail turns e-mail on, against a local SMTP server that keeps what it gets.
func (e *env) withMail() *mailtest.Server {
	e.t.Helper()
	srv := mailtest.Start(e.t)
	e.srv.cfg.SMTP = mailer.Config{Host: srv.Host, Port: srv.Port, From: "Draw <draw@oute.pro>"}
	e.srv.cfg.PublicURL = "https://draw.exemplo.test"
	return srv
}

func (e *env) comment(email, scene, text string, mentions ...string) store.Comment {
	e.t.Helper()
	var c store.Comment
	e.want(e.do("POST", "/api/scenes/"+scene+"/comments", email, map[string]any{"body": text, "mentions": mentions}), 201).json(e.t, &c)
	return c
}

func TestMentionNotifiesOncePerComment(t *testing.T) {
	e := setup(t)
	ids := e.people(admin, editor, bia, caio)
	scene := e.newScene("Revisão")

	c := e.comment(admin, scene, "Veja isto @bia", ids[bia], ids[bia]) // a repeated id counts once
	if len(c.Mentions) != 1 || c.Mentions[0].ID != ids[bia] {
		t.Fatalf("response mentions = %+v", c.Mentions)
	}
	b := e.bell(bia)
	if len(b.Items) != 1 || b.Unread != 1 || b.Items[0].CommentID != c.ID || b.Items[0].SceneTitle != "Revisão" || b.Items[0].AuthorName != "admin" {
		t.Fatalf("bell = %+v", b)
	}
	if got := e.bell(admin); len(got.Items) != 0 {
		t.Fatalf("the author was notified of own comment: %+v", got)
	}

	// Editing without or with the same mention does not repeat it, and a new person is added once.
	base := "/api/scenes/" + scene + "/comments/" + c.ID
	e.want(e.do("PATCH", base, admin, map[string]any{"body": "Veja isto @bia, melhor", "mentions": []string{ids[bia]}}), 204)
	e.want(e.do("PATCH", base, admin, map[string]any{"body": "Veja isto @bia e @caio", "mentions": []string{ids[bia], ids[caio]}}), 204)
	if got := e.bell(bia); len(got.Items) != 1 {
		t.Fatalf("an edit repeated the notice: %+v", got)
	}
	if got := e.bell(caio); len(got.Items) != 1 {
		t.Fatalf("a mention added by an edit was not recorded once: %+v", got)
	}

	// The same edit sent at the same time, many times, still notifies once.
	var wg sync.WaitGroup
	for range 8 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			e.do("PATCH", base, admin, map[string]any{"body": "Veja @bia @caio @ed", "mentions": []string{ids[bia], ids[caio], ids[editor]}})
		}()
	}
	wg.Wait()
	if got := e.bell(editor); len(got.Items) != 1 {
		t.Fatalf("concurrent edits notified %d times, want 1", len(got.Items))
	}

	// Reading, then the comment going away.
	e.want(e.do("POST", "/api/notifications/read", bia, map[string]any{"commentId": c.ID}), 204)
	if got := e.bell(bia); got.Unread != 0 || got.Items[0].ReadAt == nil {
		t.Fatalf("after read: %+v", got)
	}
	if got := e.bell(caio); got.Unread != 1 {
		t.Fatalf("reading is per person: %+v", got)
	}
	e.want(e.do("POST", "/api/notifications/read", caio, nil), 204)
	if got := e.bell(caio); got.Unread != 0 {
		t.Fatalf("read all: %+v", got)
	}
	e.want(e.do("DELETE", base, admin, nil), 204)
	if got := e.bell(bia); len(got.Items) != 0 {
		t.Fatalf("a deleted comment still notifies: %+v", got)
	}
}

func TestMentionListShowsNamesAndOnlyWhenTheNameIsInTheText(t *testing.T) {
	e := setup(t)
	ids := e.people(admin, bia, caio)
	scene := e.newScene("Lista")
	// The @name of caio is not in the text: an API client cannot ping people with unrelated words.
	c := e.comment(admin, scene, "Veja @bia", ids[bia], ids[caio])
	if len(c.Mentions) != 1 || c.Mentions[0].Name != "bia" {
		t.Fatalf("mentions = %+v", c.Mentions)
	}
	if got := e.bell(caio); len(got.Items) != 0 {
		t.Fatalf("caio was pinged without being named: %+v", got)
	}
	var list []store.Comment
	e.want(e.do("GET", "/api/scenes/"+scene+"/comments", admin, nil), 200).json(t, &list)
	if len(list) != 1 || len(list[0].Mentions) != 1 || list[0].Mentions[0].ID != ids[bia] {
		t.Fatalf("list = %+v", list)
	}
	plain := e.comment(admin, scene, "sem menção")
	if plain.Mentions == nil || len(plain.Mentions) != 0 {
		t.Fatalf("a comment with no mention must carry an empty list, got %#v", plain.Mentions)
	}
}

func TestMentionHostileInput(t *testing.T) {
	e := setup(t)
	ids := e.people(admin, bia)
	scene := e.newScene("Hostil")
	base := "/api/scenes/" + scene + "/comments"
	many := make([]string, 21)
	for i := range many {
		many[i] = ids[bia]
	}
	for name, mentions := range map[string]any{
		"mais de 20":            many,
		"não é uuid":            []string{"1; DROP TABLE users"},
		"uuid com lixo":         []string{ids[bia] + "' OR '1'='1"},
		"vazio":                 []string{""},
		"tipo errado":           "bia",
		"objeto no lugar do id": []any{map[string]string{"id": ids[bia]}},
	} {
		if r := e.do("POST", base, admin, map[string]any{"body": "@bia", "mentions": mentions}); r.status != 400 {
			t.Errorf("%s: status %d, want 400: %s", name, r.status, r.body)
		}
	}
	// An id nobody has is ignored, and the comment still posts.
	c := e.comment(admin, scene, "@bia", "00000000-0000-4000-8000-000000000000")
	if len(c.Mentions) != 0 {
		t.Fatalf("unknown id recorded: %+v", c.Mentions)
	}
	if got := e.bell(bia); len(got.Items) != 0 || e.bell(admin).Unread != 0 {
		t.Fatalf("hostile requests left notices: %+v", got)
	}
	// The bell and the preferences are for people who signed in.
	e.want(e.do("GET", "/api/notifications", "", nil), 401)
	e.want(e.do("POST", "/api/notifications/read", "", nil), 401)
	e.want(e.do("PUT", "/api/notification-prefs", "", map[string]bool{"inApp": false, "email": false}), 401)
	e.want(e.do("POST", "/api/notifications/read", bia, map[string]any{"commentId": "x'; --"}), 400)
}

func TestGuestCannotMention(t *testing.T) {
	e := setup(t)
	ids := e.people(admin, bia)
	srv := e.withMail()
	scene := e.newScene("Convidado")
	var link store.ShareLink
	e.want(e.do("POST", "/api/scenes/"+scene+"/shares", admin, map[string]string{"mode": "edit"}), 201).json(t, &link)

	var c store.Comment
	e.want(e.do("POST", "/api/public/s/"+link.Token+"/comments", "", map[string]any{
		"body": "@bia\r\nBcc: alvo@exemplo.test\r\nclique aqui", "mentions": []string{ids[bia]},
	}, "X-Guest-Name", "Mallory"), 201).json(t, &c)
	if len(c.Mentions) != 0 {
		t.Fatalf("a guest mentioned someone: %+v", c.Mentions)
	}
	if got := e.bell(bia); len(got.Items) != 0 {
		t.Fatalf("guest text reached a bell: %+v", got)
	}
	if sent := e.srv.sendMail(context.Background()); sent != 0 || len(srv.Messages()) != 0 {
		t.Fatalf("guest text reached an inbox: sent=%d, %+v", sent, srv.Messages())
	}
	// Nor can the guest edit a mention in later: only members own a comment.
	e.want(e.do("PATCH", "/api/public/s/"+link.Token+"/comments/"+c.ID, "", map[string]any{"body": "@bia", "mentions": []string{ids[bia]}}, "X-Guest-Name", "Mallory"), 403)
}

func TestPreferencesTurnNoticesOff(t *testing.T) {
	e := setup(t)
	ids := e.people(admin, bia, caio)
	srv := e.withMail()
	scene := e.newScene("Preferências")

	var p store.Prefs
	e.want(e.do("GET", "/api/notification-prefs", bia, nil), 200).json(t, &p)
	if !p.InApp || !p.Email {
		t.Fatalf("default prefs = %+v, want everything on", p)
	}
	e.want(e.do("PUT", "/api/notification-prefs", bia, map[string]bool{"inApp": false}), 400)
	e.want(e.do("PUT", "/api/notification-prefs", bia, map[string]bool{"inApp": false, "email": true}), 200)
	e.want(e.do("PUT", "/api/notification-prefs", caio, map[string]bool{"inApp": false, "email": false}), 200)
	e.want(e.do("GET", "/api/notification-prefs", bia, nil), 200).json(t, &p)
	if p.InApp || !p.Email {
		t.Fatalf("saved prefs = %+v", p)
	}

	e.comment(admin, scene, "oi @bia e @caio", ids[bia], ids[caio])
	if got := e.bell(bia); len(got.Items) != 0 || got.Unread != 0 {
		t.Fatalf("bia turned the bell off and still has: %+v", got)
	}
	if got := e.bell(caio); len(got.Items) != 0 {
		t.Fatalf("caio turned everything off and still has a notice: %+v", got)
	}
	e.srv.sendMail(context.Background())
	msgs := srv.Messages()
	if len(msgs) != 1 || msgs[0].To != bia {
		t.Fatalf("e-mail went to %+v, want only bia (caio turned it off)", msgs)
	}

	// Turning it on again counts for the next mention only.
	e.want(e.do("PUT", "/api/notification-prefs", caio, map[string]bool{"inApp": true, "email": true}), 200)
	if got := e.bell(caio); len(got.Items) != 0 {
		t.Fatalf("turning on again brought the old mention back: %+v", got)
	}
	e.comment(admin, scene, "de novo @caio", ids[caio])
	if got := e.bell(caio); len(got.Items) != 1 {
		t.Fatalf("caio after turning on: %+v", got)
	}
}

func TestMentionEmail(t *testing.T) {
	e := setup(t)
	ids := e.people(admin, bia)
	srv := e.withMail()
	scene := e.newScene("Plano\r\nBcc: alvo@exemplo.test", `{"id":"segredo-do-desenho","version":1,"type":"text","text":"CONTEUDO-DO-DESENHO"}`)
	c := e.comment(admin, scene, "Revise @bia\r\nBcc: alvo@exemplo.test\r\n\r\nrapido", ids[bia])

	if sent := e.srv.sendMail(context.Background()); sent != 1 {
		t.Fatalf("sent %d, want 1", sent)
	}
	msgs := srv.Messages()
	if len(msgs) != 1 || msgs[0].To != bia || msgs[0].From != "draw@oute.pro" {
		t.Fatalf("messages = %+v", msgs)
	}
	head, _, _ := strings.Cut(msgs[0].Data, "\r\n\r\n")
	parts := readEmail(t, msgs[0].Data)
	for _, line := range strings.Split(head, "\r\n") {
		if strings.HasPrefix(strings.ToLower(line), "bcc:") {
			t.Fatalf("a title or comment added a header: %q", head)
		}
	}
	for _, want := range []string{"admin mencionou", "Revise @bia", "https://draw.exemplo.test/scene/" + scene} {
		for _, kind := range []string{"text/plain", "text/html"} {
			if !strings.Contains(parts[kind], want) {
				t.Errorf("%s lacks %q:\n%s", kind, want, parts[kind])
			}
		}
	}
	for _, kind := range []string{"text/plain", "text/html"} {
		if strings.Contains(parts[kind], "CONTEUDO-DO-DESENHO") || strings.Contains(parts[kind], "segredo-do-desenho") {
			t.Fatalf("the e-mail carries the content of the drawing:\n%s", parts[kind])
		}
	}

	// Once per mention: running again, editing the comment, and mentioning again send nothing.
	e.srv.sendMail(context.Background())
	e.want(e.do("PATCH", "/api/scenes/"+scene+"/comments/"+c.ID, admin, map[string]any{"body": "Revise @bia, por favor", "mentions": []string{ids[bia]}}), 204)
	e.srv.sendMail(context.Background())
	if got := srv.Messages(); len(got) != 1 {
		t.Fatalf("%d e-mails for one mention", len(got))
	}
	// Two instances running the mailer at once still send one.
	e.comment(admin, scene, "outro @bia", ids[bia])
	var wg sync.WaitGroup
	for range 4 {
		wg.Add(1)
		go func() { defer wg.Done(); e.srv.sendMail(context.Background()) }()
	}
	wg.Wait()
	if got := srv.Messages(); len(got) != 2 {
		t.Fatalf("%d e-mails for two mentions", len(got))
	}
}

func TestMentionWithoutSMTPKeepsOnlyTheBell(t *testing.T) {
	e := setup(t)
	ids := e.people(admin, bia)
	scene := e.newScene("Sem SMTP")
	if e.srv.cfg.SMTP.Enabled() {
		t.Fatal("the test server must start with e-mail off")
	}
	e.comment(admin, scene, "oi @bia", ids[bia])
	if got := e.bell(bia); len(got.Items) != 1 {
		t.Fatalf("bell = %+v", got)
	}
	if sent := e.srv.sendMail(context.Background()); sent != 0 {
		t.Fatalf("sent %d with e-mail off", sent)
	}
	// RunMailer returns at once instead of looping or failing.
	done := make(chan struct{})
	go func() { e.srv.RunMailer(context.Background()); close(done) }()
	<-done
	var me struct {
		Features map[string]bool `json:"features"`
	}
	e.want(e.do("GET", "/api/me", bia, nil), 200).json(t, &me)
	if me.Features["email"] {
		t.Fatal("features.email is on with SMTP off")
	}

	// Turning e-mail on later does not send the mentions of the time it was off.
	srv := e.withMail()
	e.srv.sendMail(context.Background())
	if len(srv.Messages()) != 0 {
		t.Fatalf("old mentions were mailed: %+v", srv.Messages())
	}
	e.want(e.do("GET", "/api/me", bia, nil), 200).json(t, &me)
	if !me.Features["email"] {
		t.Fatal("features.email is off with SMTP on")
	}
}

func TestMentionEmailRetriesAndGivesUp(t *testing.T) {
	e := setup(t)
	ids := e.people(admin, bia)
	srv := e.withMail()
	scene := e.newScene("Retentativa")
	ctx := context.Background()

	srv.Fail(1)
	c := e.comment(admin, scene, "oi @bia", ids[bia])
	if sent := e.srv.sendMail(ctx); sent != 0 {
		t.Fatalf("a refused message counted as sent")
	}
	if sent := e.srv.sendMail(ctx); sent != 0 || len(srv.Messages()) != 0 {
		t.Fatalf("retried before the delay: sent=%d", sent)
	}
	if got := e.bell(bia); len(got.Items) != 1 {
		t.Fatalf("the failed e-mail took the bell notice with it: %+v", got)
	}
	e.sql(`UPDATE comment_mentions SET email_next_at = now() - interval '1 second' WHERE comment_id = $1`, c.ID)
	if sent := e.srv.sendMail(ctx); sent != 1 || len(srv.Messages()) != 1 {
		t.Fatalf("retry after the delay: sent=%d, %d messages", sent, len(srv.Messages()))
	}

	// After the last attempt it is given up for good.
	c2 := e.comment(admin, scene, "outra @bia", ids[bia])
	e.sql(`UPDATE comment_mentions SET email_attempts = $2 WHERE comment_id = $1`, c2.ID, len(mailDelays))
	srv.Fail(1)
	e.srv.sendMail(ctx)
	e.sql(`UPDATE comment_mentions SET email_next_at = now() - interval '1 second' WHERE comment_id = $1`, c2.ID)
	if sent := e.srv.sendMail(ctx); sent != 0 || len(srv.Messages()) != 1 {
		t.Fatalf("an e-mail past its last attempt was sent again: sent=%d", sent)
	}

	// A process that died while sending: after the stale time another claim takes it.
	c3 := e.comment(admin, scene, "terceira @bia", ids[bia])
	e.sql(`UPDATE comment_mentions SET email_state = 'sending', email_claimed_at = now() - interval '1 minute' WHERE comment_id = $1`, c3.ID)
	if sent := e.srv.sendMail(ctx); sent != 0 {
		t.Fatalf("took a claim that is still fresh")
	}
	e.sql(`UPDATE comment_mentions SET email_claimed_at = now() - interval '1 hour' WHERE comment_id = $1`, c3.ID)
	if sent := e.srv.sendMail(ctx); sent != 1 {
		t.Fatalf("did not take a stale claim: sent=%d", sent)
	}

	// An e-mail that waited too long is not worth sending.
	c4 := e.comment(admin, scene, "quarta @bia", ids[bia])
	e.sql(`UPDATE comment_mentions SET created_at = now() - interval '4 days' WHERE comment_id = $1`, c4.ID)
	if sent := e.srv.sendMail(ctx); sent != 0 {
		t.Fatalf("sent an e-mail older than %v", store.MailMaxAge)
	}
}

func TestMailWithPasswordGoesThroughAuth(t *testing.T) {
	e := setup(t)
	ids := e.people(admin, bia)
	srv := e.withMail()
	srv.User, srv.Password = "draw", "s3nha"
	e.srv.cfg.SMTP.User, e.srv.cfg.SMTP.Password = "draw", "s3nha"
	scene := e.newScene("Auth")
	e.comment(admin, scene, "oi @bia", ids[bia])
	if sent := e.srv.sendMail(context.Background()); sent != 1 || srv.Authenticated() != 1 {
		t.Fatalf("sent=%d authenticated=%d", sent, srv.Authenticated())
	}
}

func TestMentionWithoutNameIsDroppedAndTrashedDrawingIsNotMailed(t *testing.T) {
	e := setup(t)
	ids := e.people(admin, bia, caio)
	srv := e.withMail()
	scene := e.newScene("Lixeira")

	// A person with no name cannot be named in the text: "@" alone must not match.
	e.sql(`UPDATE users SET name = '' WHERE id = $1`, ids[caio])
	c := e.comment(admin, scene, "oi @ e @bia", ids[caio], ids[bia])
	if len(c.Mentions) != 1 || c.Mentions[0].ID != ids[bia] {
		t.Fatalf("mentions = %+v, want only bia", c.Mentions)
	}
	if got := e.bell(caio); len(got.Items) != 0 {
		t.Fatalf("a person with no name was notified: %+v", got)
	}

	// A drawing sent to the trash: its waiting e-mail is not sent.
	e.want(e.do("DELETE", "/api/scenes/"+scene, admin, nil), 204)
	if sent := e.srv.sendMail(context.Background()); sent != 0 || len(srv.Messages()) != 0 {
		t.Fatalf("mailed a mention of a trashed drawing: sent=%d", sent)
	}
	e.want(e.do("POST", "/api/scenes/"+scene+"/restore", admin, nil), 204)
	if sent := e.srv.sendMail(context.Background()); sent != 1 {
		t.Fatalf("after restoring, sent=%d, want 1", sent)
	}
}

func TestGuestReadsMentionsWithoutEmails(t *testing.T) {
	e := setup(t)
	ids := e.people(admin, bia)
	scene := e.newScene("Leitura pública")
	e.comment(admin, scene, "oi @bia <img src=x onerror=alert(1)>", ids[bia])
	var edit, view store.ShareLink
	e.want(e.do("POST", "/api/scenes/"+scene+"/shares", admin, map[string]string{"mode": "edit"}), 201).json(t, &edit)
	e.want(e.do("POST", "/api/scenes/"+scene+"/shares", admin, map[string]string{"mode": "view"}), 201).json(t, &view)

	r := e.want(e.do("GET", "/api/public/s/"+edit.Token+"/comments", "", nil, "X-Guest-Name", "Mallory"), 200)
	var list []map[string]any
	r.json(t, &list)
	if len(list) != 1 {
		t.Fatalf("list = %s", r.body)
	}
	ms, _ := list[0]["mentions"].([]any)
	if len(ms) != 1 {
		t.Fatalf("mentions = %v", list[0]["mentions"])
	}
	m := ms[0].(map[string]any)
	if len(m) != 2 || m["id"] != ids[bia] || m["name"] != "bia" {
		t.Fatalf("a mention exposes %v, want only id and name", m)
	}
	for _, leak := range []string{bia, "email", "inApp", "readAt", "emailState"} {
		if strings.Contains(string(r.body), leak) {
			t.Fatalf("the public list leaks %q: %s", leak, r.body)
		}
	}
	// A view-only link sees no comments at all.
	if got := e.want(e.do("GET", "/api/public/s/"+view.Token+"/comments", "", nil), 200); strings.TrimSpace(string(got.body)) != "[]" {
		t.Fatalf("view link comments = %s", got.body)
	}
}

func TestMentionIsSavedAgainAfterABriefDatabaseFailure(t *testing.T) {
	e := setup(t)
	ids := e.people(admin, bia)
	scene := e.newScene("Falha curta")
	old := mentionRetryWait
	mentionRetryWait = 0
	t.Cleanup(func() { mentionRetryWait = old })

	calls := 0
	failFirst := func(n int) {
		calls = 0
		e.srv.addMentions = func(ctx context.Context, sceneID, commentID string, authorID *string, ids []string, body string, email bool) ([]store.Mention, error) {
			calls++
			if calls <= n {
				return nil, errors.New("conexão perdida")
			}
			return e.first().AddMentions(ctx, sceneID, commentID, authorID, ids, body, email)
		}
	}

	// Two failures and a third try that works: the person is still notified.
	failFirst(2)
	c := e.comment(admin, scene, "oi @bia", ids[bia])
	if calls != 3 || len(c.Mentions) != 1 || len(e.bell(bia).Items) != 1 {
		t.Fatalf("calls=%d mentions=%+v: want the mention saved on the third try", calls, c.Mentions)
	}

	// Every try fails: the comment stays, the mention is not recorded, and it says so in the log.
	var logged strings.Builder
	e.srv.log = slog.New(slog.NewTextHandler(&logged, nil))
	failFirst(100)
	c2 := e.comment(admin, scene, "outra @bia", ids[bia])
	if calls != mentionTries || len(c2.Mentions) != 0 || len(e.bell(bia).Items) != 1 {
		t.Fatalf("calls=%d mentions=%+v: want the comment kept and no mention", calls, c2.Mentions)
	}
	if !strings.Contains(logged.String(), c2.ID) || !strings.Contains(logged.String(), ids[bia]) {
		t.Fatalf("the log does not say which comment and whom was lost: %s", logged.String())
	}

	// Saving the comment again, with the database back, records the person.
	e.srv.addMentions = nil
	e.want(e.do("PATCH", "/api/scenes/"+scene+"/comments/"+c2.ID, admin, map[string]any{"body": "outra @bia", "mentions": []string{ids[bia]}}), 204)
	if got := e.bell(bia); len(got.Items) != 2 {
		t.Fatalf("bell after saving again = %+v", got)
	}
}

func TestFinishMailDropsTheOutcomeOfAClaimThatWasTakenOver(t *testing.T) {
	e := setup(t)
	ids := e.people(admin, bia)
	e.withMail()
	scene := e.newScene("Posse")
	c := e.comment(admin, scene, "oi @bia", ids[bia])
	ctx := context.Background()
	st := e.first()

	slow, err := st.ClaimMail(ctx, 10)
	if err != nil || len(slow) != 1 {
		t.Fatalf("first claim = %+v, %v", slow, err)
	}
	// The send of the first caller took longer than MailStale: a second one claims the same e-mail.
	e.sql(`UPDATE comment_mentions SET email_claimed_at = now() - interval '1 hour' WHERE comment_id = $1`, c.ID)
	fresh, err := st.ClaimMail(ctx, 10)
	if err != nil || len(fresh) != 1 {
		t.Fatalf("second claim = %+v, %v", fresh, err)
	}

	// The slow caller finishes late, with a failure: it must not touch the state of the new claim.
	kept, err := st.FinishMail(ctx, slow[0], errors.New("tarde demais"), mailDelays)
	if err != nil || kept {
		t.Fatalf("late FinishMail: kept=%v err=%v, want dropped", kept, err)
	}
	var state string
	var attempts int
	e.sqlRow(`SELECT email_state, email_attempts FROM comment_mentions WHERE comment_id = $1`, []any{c.ID}, &state, &attempts)
	if state != "sending" || attempts != 0 {
		t.Fatalf("state = %s, attempts = %d: the late caller overwrote the new claim", state, attempts)
	}

	// The current claim finishes normally, and once finished a repeat is dropped too.
	if kept, err := st.FinishMail(ctx, fresh[0], nil, mailDelays); err != nil || !kept {
		t.Fatalf("current FinishMail: kept=%v err=%v", kept, err)
	}
	if kept, err := st.FinishMail(ctx, fresh[0], errors.New("de novo"), mailDelays); err != nil || kept {
		t.Fatalf("repeat FinishMail: kept=%v err=%v, want dropped", kept, err)
	}
	e.sqlRow(`SELECT email_state FROM comment_mentions WHERE comment_id = $1`, []any{c.ID}, &state)
	if state != "sent" {
		t.Fatalf("state = %s, want sent", state)
	}
}

// sqlRow runs a query that returns one row and scans it into dest.
func (e *env) sqlRow(q string, args []any, dest ...any) {
	e.t.Helper()
	ctx := context.Background()
	conn, err := pgx.Connect(ctx, os.Getenv("DRAW_TEST_DATABASE_URL"))
	if err != nil {
		e.t.Fatal(err)
	}
	defer conn.Close(ctx)
	seeEveryWorkspace(e.t, conn)
	schema := os.Getenv("DRAW_TEST_DB_SCHEMA")
	if schema == "" {
		schema = "draw_test"
	}
	if _, err := conn.Exec(ctx, "SET search_path TO "+pgx.Identifier{schema}.Sanitize()); err != nil {
		e.t.Fatal(err)
	}
	if err := conn.QueryRow(ctx, q, args...).Scan(dest...); err != nil {
		e.t.Fatal(err)
	}
}

// A person who mentions without end fills the bell of the others, and not their inbox.
func TestMentionEmailsHaveACeilingPerAuthor(t *testing.T) {
	e := setup(t)
	ids := e.people(admin, editor, bia)
	srv := e.withMail()
	e.srv.mentionMail = newLimiter(1, 3)
	scene := e.newScene("Enxurrada")
	for i := range 8 {
		e.comment(editor, scene, fmt.Sprint("olha @bia ", i), ids[bia])
	}
	e.srv.sendMail(context.Background())
	if n := len(srv.Messages()); n != 3 {
		t.Fatalf("%d e-mails, want the 3 of the allowance", n)
	}
	var bell struct {
		Unread int `json:"unread"`
	}
	e.want(e.do("GET", "/api/notifications", bia, nil), 200).json(t, &bell)
	if bell.Unread != 8 {
		t.Errorf("the bell has %d, want all 8", bell.Unread)
	}
	// It is per author: somebody else's mention still goes out.
	e.comment(admin, scene, "e @bia aqui", ids[bia])
	e.srv.sendMail(context.Background())
	if n := len(srv.Messages()); n != 4 {
		t.Errorf("%d e-mails after another author, want 4", n)
	}
}
