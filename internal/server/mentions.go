package server

import (
	"context"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"net/http"

	"github.com/renatobardi/oute-draw/internal/mailer"
	"github.com/renatobardi/oute-draw/internal/store"
)

// maxMentions is how many people one comment may point at.
const maxMentions = 20

var uuidRe = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)

const mentionTries = 3

// mentionMailBurst is how many mention e-mails a person's comments send at once; past it,
// one a minute.
const mentionMailBurst = 40

// mentionRetryWait is the pause between tries; a variable so a test need not wait.
var mentionRetryWait = 300 * time.Millisecond

// mentionIDs checks the ids a client sent with a comment: at most maxMentions, each a
// UUID, no repeats. ok is false when the list is not acceptable.
func mentionIDs(in []string) (out []string, ok bool) {
	if len(in) > maxMentions {
		return nil, false
	}
	seen := map[string]bool{}
	for _, id := range in {
		if !uuidRe.MatchString(id) {
			return nil, false
		}
		id = strings.ToLower(id)
		if !seen[id] {
			seen[id] = true
			out = append(out, id)
		}
	}
	return out, true
}

// recordMentions notifies the people a comment points at, once each. Only members
// mention: a guest of a share link has no name the members know, and the text of a
// guest must not reach anyone's inbox or e-mail. A failure here is logged and does not
// undo the comment, which is already saved. Saving the mentions is tried up to
// mentionTries times, since a brief database failure right after the comment would
// otherwise lose them for good (the call is safe to repeat: a person already recorded
// is left alone). If every try fails, the log says which comment and whom, and the
// author can save the comment again to record them.
func (s *Server) recordMentions(ctx context.Context, sceneID string, c store.Comment, a actor, ids []string, body string) []store.Mention {
	if a.UserID == nil || len(ids) == 0 {
		return []store.Mention{}
	}
	add := s.addMentions
	if add == nil {
		add = s.store.AddMentions
	}
	// Past the author's allowance the people are still told in the app, and no e-mail goes out.
	email := s.cfg.SMTP.Enabled()
	if email {
		for range ids {
			if !s.mentionMail.allow(*a.UserID) {
				email = false
				s.log.Warn("mention e-mails held back: too many at once", "author", *a.UserID, "comment", c.ID)
				break
			}
		}
	}
	var added []store.Mention
	var err error
	for try := 1; ; try++ {
		added, err = add(ctx, sceneID, c.ID, c.AuthorID, ids, body, email)
		if err == nil {
			break
		}
		if try >= mentionTries || ctx.Err() != nil {
			s.log.Error("record mentions", "comment", c.ID, "tries", try, "mentioned", ids, "err", err)
			return []store.Mention{}
		}
		s.log.Warn("record mentions: trying again", "comment", c.ID, "try", try, "err", err)
		select {
		case <-ctx.Done():
		case <-time.After(mentionRetryWait):
		}
	}
	if len(added) > 0 && email {
		select {
		case s.mailKick <- struct{}{}:
		default:
		}
	}
	if added == nil {
		added = []store.Mention{}
	}
	return added
}

// ---------------------------------------------------------------- the bell and the preferences

func (s *Server) handleNotifications(w http.ResponseWriter, r *http.Request, u store.User) {
	list, unread, err := s.store.Notifications(r.Context(), u.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	for i := range list {
		list[i].Excerpt = excerpt(list[i].Excerpt, 160)
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": list, "unread": unread})
}

func (s *Server) handleMarkRead(w http.ResponseWriter, r *http.Request, u store.User) {
	var body struct {
		CommentID *string `json:"commentId"`
	}
	if r.ContentLength != 0 && !readJSON(w, r, &body) {
		return
	}
	if body.CommentID != nil && !uuidRe.MatchString(*body.CommentID) {
		writeError(w, http.StatusBadRequest, "commentId must be a comment id")
		return
	}
	if err := s.store.MarkRead(r.Context(), u.ID, body.CommentID); err != nil {
		s.fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleGetPrefs(w http.ResponseWriter, r *http.Request, u store.User) {
	p, err := s.store.NotificationPrefs(r.Context(), u.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, p)
}

func (s *Server) handlePutPrefs(w http.ResponseWriter, r *http.Request, u store.User) {
	var p struct {
		InApp *bool `json:"inApp"`
		Email *bool `json:"email"`
	}
	if !readJSON(w, r, &p) {
		return
	}
	if p.InApp == nil || p.Email == nil {
		writeError(w, http.StatusBadRequest, "inApp and email are required")
		return
	}
	prefs := store.Prefs{InApp: *p.InApp, Email: *p.Email}
	if err := s.store.SetNotificationPrefs(r.Context(), u.ID, prefs); err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, prefs)
}

// ---------------------------------------------------------------- e-mail

// mailDelays is how long to wait after each failed attempt; after the last one the e-mail is given up.
var mailDelays = []time.Duration{time.Minute, 5 * time.Minute, 30 * time.Minute, 2 * time.Hour}

const mailBatch = 10

// excerpt is the start of a comment as one line.
func excerpt(body string, max int) string {
	t := strings.Join(strings.Fields(body), " ")
	if utf8.RuneCountInString(t) <= max {
		return t
	}
	return string([]rune(t)[:max]) + "…"
}

// mailFor writes the e-mail of a mention. It carries the name of the drawing and the
// start of the comment, nothing else of the drawing.
func (s *Server) mailFor(j store.MailJob) mailer.Message {
	title := excerpt(j.SceneTitle, 80)
	author := excerpt(j.AuthorName, 60)
	var b strings.Builder
	b.WriteString("Olá, " + excerpt(j.ToName, 60) + ".\n\n")
	b.WriteString(author + " mencionou você em um comentário do desenho “" + title + "”:\n\n")
	b.WriteString("“" + excerpt(j.Body, 200) + "”\n\n")
	if s.cfg.PublicURL != "" {
		b.WriteString("Abrir o desenho: " + s.cfg.PublicURL + "/scene/" + j.SceneID + "\n\n")
	}
	b.WriteString("Você recebe este e-mail porque as notificações por e-mail estão ligadas nas suas Configurações. Desligue por lá.\n")
	return mailer.Message{To: j.To, Subject: author + " mencionou você em “" + title + "”", Body: b.String()}
}

// sendMail sends what is due, one e-mail per mention, and returns how many went out.
func (s *Server) sendMail(ctx context.Context) int {
	jobs, err := s.store.ClaimMail(ctx, mailBatch)
	if err != nil {
		s.log.Error("claim mail", "err", err)
		return 0
	}
	sent := 0
	for _, j := range jobs {
		sendErr := s.send(ctx, s.mailFor(j))
		if sendErr != nil {
			s.log.Warn("mention e-mail failed", "comment", j.CommentID, "attempt", j.Attempts+1, "err", sendErr)
		} else {
			sent++
		}
		// The outcome is written even when ctx is gone, or the e-mail would go out twice.
		if kept, err := s.store.FinishMail(context.WithoutCancel(ctx), j, sendErr, mailDelays); err != nil {
			s.log.Error("finish mail", "comment", j.CommentID, "err", err)
		} else if !kept {
			s.log.Warn("finish mail: the claim was taken over, outcome dropped", "comment", j.CommentID)
		}
	}
	return sent
}

// RunMailer sends the waiting e-mails until ctx ends. It does nothing when SMTP is off.
func (s *Server) RunMailer(ctx context.Context) {
	if !s.cfg.SMTP.Enabled() {
		return
	}
	tick := time.NewTicker(15 * time.Second)
	defer tick.Stop()
	for {
		s.sendMail(ctx)
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		case <-s.mailKick:
		}
	}
}
