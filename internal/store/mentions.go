package store

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// Mention is who a comment points at.
type Mention struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// Prefs are the notification choices of one person. Without a row, everything is on.
type Prefs struct {
	InApp bool `json:"inApp"`
	Email bool `json:"email"`
}

func (s *Store) NotificationPrefs(ctx context.Context, userID string) (Prefs, error) {
	p := Prefs{InApp: true, Email: true}
	err := s.db.QueryRow(ctx, `SELECT in_app, email FROM notification_prefs WHERE user_id = $1`, userID).Scan(&p.InApp, &p.Email)
	if err == pgx.ErrNoRows {
		return p, nil
	}
	return p, err
}

func (s *Store) SetNotificationPrefs(ctx context.Context, userID string, p Prefs) error {
	_, err := s.db.Exec(ctx, `INSERT INTO notification_prefs (user_id, in_app, email) VALUES ($1, $2, $3)
		ON CONFLICT (user_id) DO UPDATE SET in_app = EXCLUDED.in_app, email = EXCLUDED.email`, userID, p.InApp, p.Email)
	return notFound(err)
}

// AddMentions records that comment commentID points at userIDs. A person already recorded
// for this comment is left alone, so an edit or a repeated call never notifies twice; the
// author is never recorded, and neither is someone whose @name is not in body. Unknown ids
// are dropped. It returns the people that are new. email says whether e-mail is on for the
// app: only then does a row wait for the mailer.
func (s *Store) AddMentions(ctx context.Context, sceneID, commentID string, authorID *string, userIDs []string, body string, email bool) ([]Mention, error) {
	if len(userIDs) == 0 {
		return nil, nil
	}
	rows, err := s.db.Query(ctx, `WITH ins AS (
			INSERT INTO comment_mentions (comment_id, user_id, scene_id, in_app, email_state)
			SELECT $1::uuid, u.id, $2::uuid, coalesce(p.in_app, true),
				CASE WHEN $4::boolean AND coalesce(p.email, true) THEN 'pending' ELSE 'none' END
			FROM users u LEFT JOIN notification_prefs p ON p.user_id = u.id
			WHERE u.id = ANY($3::uuid[]) AND u.id IS DISTINCT FROM $5::uuid AND u.name <> '' AND strpos($6::text, '@' || u.name) > 0
			  -- Only who is in the workspace now: a person from elsewhere, or who left, is not mentioned.
			  AND EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = u.id
				AND m.workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
			ON CONFLICT DO NOTHING
			RETURNING user_id)
		SELECT u.id, u.name FROM ins JOIN users u ON u.id = ins.user_id ORDER BY u.name, u.id`,
		commentID, sceneID, userIDs, email, authorID, body)
	if err != nil {
		return nil, notFound(err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (Mention, error) {
		var m Mention
		return m, r.Scan(&m.ID, &m.Name)
	})
}

// mentionsOf fills Mentions of the comments of a scene.
func (s *Store) mentionsOf(ctx context.Context, sceneID string, list []Comment) error {
	rows, err := s.db.Query(ctx, `SELECT m.comment_id, u.id, u.name FROM comment_mentions m
		JOIN users u ON u.id = m.user_id WHERE m.scene_id = $1 ORDER BY u.name, u.id`, sceneID)
	if err != nil {
		return err
	}
	by := map[string][]Mention{}
	for rows.Next() {
		var cid string
		var m Mention
		if err := rows.Scan(&cid, &m.ID, &m.Name); err != nil {
			return err
		}
		by[cid] = append(by[cid], m)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for i := range list {
		list[i].Mentions = by[list[i].ID]
		if list[i].Mentions == nil {
			list[i].Mentions = []Mention{}
		}
	}
	return nil
}

// Notification is one line of the bell.
type Notification struct {
	CommentID  string     `json:"commentId"`
	SceneID    string     `json:"sceneId"`
	SceneTitle string     `json:"sceneTitle"`
	AuthorName string     `json:"authorName"`
	Excerpt    string     `json:"excerpt"`
	CreatedAt  time.Time  `json:"createdAt"`
	ReadAt     *time.Time `json:"readAt"`
}

const notifyLimit = 50

// Notifications are the newest mentions of a person that the bell shows, and how many are unread.
func (s *Store) Notifications(ctx context.Context, userID string) ([]Notification, int, error) {
	rows, err := s.db.Query(ctx, `SELECT m.comment_id, m.scene_id, sc.title, c.author_name, left(c.body, 400), m.created_at, m.read_at
		FROM comment_mentions m JOIN comments c ON c.id = m.comment_id JOIN scenes sc ON sc.id = m.scene_id
		WHERE m.user_id = $1 AND m.in_app AND sc.deleted_at IS NULL
		ORDER BY m.created_at DESC, m.comment_id LIMIT $2`, userID, notifyLimit)
	if err != nil {
		return nil, 0, err
	}
	list, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (Notification, error) {
		var n Notification
		return n, r.Scan(&n.CommentID, &n.SceneID, &n.SceneTitle, &n.AuthorName, &n.Excerpt, &n.CreatedAt, &n.ReadAt)
	})
	if err != nil {
		return nil, 0, err
	}
	var unread int
	err = s.db.QueryRow(ctx, `SELECT count(*) FROM comment_mentions m JOIN scenes sc ON sc.id = m.scene_id
		WHERE m.user_id = $1 AND m.in_app AND m.read_at IS NULL AND sc.deleted_at IS NULL`, userID).Scan(&unread)
	return list, unread, err
}

// MarkRead marks one mention (commentID set) or all of the person's as read.
func (s *Store) MarkRead(ctx context.Context, userID string, commentID *string) error {
	_, err := s.db.Exec(ctx, `UPDATE comment_mentions SET read_at = now()
		WHERE user_id = $1 AND read_at IS NULL AND ($2::uuid IS NULL OR comment_id = $2::uuid)`, userID, commentID)
	return notFound(err)
}

// MailJob is one e-mail the mailer has to send.
type MailJob struct {
	CommentID, UserID string
	Attempts          int
	// ClaimedAt is when this caller took the e-mail; FinishMail only writes while that claim stands.
	ClaimedAt  time.Time
	To, ToName string
	AuthorName string
	Body       string
	SceneID    string
	SceneTitle string
}

const (
	// MailMaxAge is how long a waiting e-mail is still worth sending.
	MailMaxAge = 72 * time.Hour
	// MailStale is how long a claimed e-mail may stay unfinished before another claim takes it (the process died).
	MailStale = 10 * time.Minute
)

// ClaimMail takes up to limit e-mails that are due. Each is claimed by one caller only.
// Waiting e-mails older than MailMaxAge are given up first.
func (s *Store) ClaimMail(ctx context.Context, limit int) ([]MailJob, error) {
	if _, err := s.everyWorkspace().Exec(ctx, `UPDATE comment_mentions SET email_state = 'failed'
		WHERE email_state IN ('pending', 'sending') AND created_at < now() - make_interval(secs => $1)`, MailMaxAge.Seconds()); err != nil {
		return nil, err
	}
	rows, err := s.everyWorkspace().Query(ctx, `WITH due AS (
			SELECT comment_id, user_id FROM comment_mentions
			WHERE ((email_state = 'pending' AND email_next_at <= now())
			   OR (email_state = 'sending' AND email_claimed_at < now() - make_interval(secs => $2)))
			  AND EXISTS (SELECT 1 FROM scenes s WHERE s.id = comment_mentions.scene_id AND s.deleted_at IS NULL)
			  -- Who left the workspace since being mentioned gets no e-mail about it.
			  AND EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = comment_mentions.user_id
				AND m.workspace_id = comment_mentions.workspace_id)
			ORDER BY email_next_at LIMIT $1 FOR UPDATE SKIP LOCKED
		), got AS (
			UPDATE comment_mentions m SET email_state = 'sending', email_claimed_at = now()
			FROM due WHERE m.comment_id = due.comment_id AND m.user_id = due.user_id
			RETURNING m.comment_id, m.user_id, m.email_attempts, m.scene_id, m.email_claimed_at
		)
		SELECT got.comment_id, got.user_id, got.email_attempts, got.email_claimed_at, u.email, u.name, c.author_name, c.body, sc.id, sc.title
		FROM got JOIN users u ON u.id = got.user_id JOIN comments c ON c.id = got.comment_id JOIN scenes sc ON sc.id = got.scene_id`,
		limit, MailStale.Seconds())
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (MailJob, error) {
		var j MailJob
		return j, r.Scan(&j.CommentID, &j.UserID, &j.Attempts, &j.ClaimedAt, &j.To, &j.ToName, &j.AuthorName, &j.Body, &j.SceneID, &j.SceneTitle)
	})
}

// FinishMail records the outcome of a claimed e-mail. After a failure it is retried once
// the delay for that attempt has passed, and given up when delays has no entry left.
// It writes only while the claim j holds is still the current one: if the send took
// longer than MailStale and another caller claimed the e-mail, or it was already
// finished, the outcome of this late caller is dropped (false) and the newer state stands.
func (s *Store) FinishMail(ctx context.Context, j MailJob, sendErr error, delays []time.Duration) (bool, error) {
	const mine = ` WHERE comment_id = $1 AND user_id = $2 AND email_state = 'sending' AND email_claimed_at = $3`
	var tag pgconn.CommandTag
	var err error
	switch {
	case sendErr == nil:
		tag, err = s.everyWorkspace().Exec(ctx, `UPDATE comment_mentions SET email_state = 'sent'`+mine, j.CommentID, j.UserID, j.ClaimedAt)
	case j.Attempts >= len(delays):
		tag, err = s.everyWorkspace().Exec(ctx, `UPDATE comment_mentions SET email_state = 'failed', email_attempts = $4`+mine,
			j.CommentID, j.UserID, j.ClaimedAt, j.Attempts+1)
	default:
		tag, err = s.everyWorkspace().Exec(ctx, `UPDATE comment_mentions SET email_state = 'pending', email_attempts = $4,
			email_next_at = now() + make_interval(secs => $5)`+mine,
			j.CommentID, j.UserID, j.ClaimedAt, j.Attempts+1, delays[j.Attempts].Seconds())
	}
	return tag.RowsAffected() == 1, err
}
