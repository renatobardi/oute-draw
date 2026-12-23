package store

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
)

// ErrNameTaken: the alias is the shown name or the login name of someone else.
var ErrNameTaken = errors.New("name already in use")

// Profile is what a person says about themselves. Alias, when set, is the name the app shows.
type Profile struct {
	Email         string `json:"email"`
	Name          string `json:"name"`
	LoginName     string `json:"loginName"`
	Alias         string `json:"alias"`
	Title         string `json:"title"`
	Team          string `json:"team"`
	Bio           string `json:"bio"`
	Timezone      string `json:"timezone"`
	AvatarKind    string `json:"avatarKind"`
	AvatarColor   string `json:"avatarColor"`
	AvatarGithub  string `json:"avatarGithub"`
	AvatarVersion int64  `json:"avatarVersion"`
}

const profileCols = `email, name, login_name, alias, title, team, bio, timezone, avatar_kind, avatar_color, avatar_github, avatar_version`

func scanProfile(r pgx.Row, p *Profile) error {
	return r.Scan(&p.Email, &p.Name, &p.LoginName, &p.Alias, &p.Title, &p.Team, &p.Bio, &p.Timezone,
		&p.AvatarKind, &p.AvatarColor, &p.AvatarGithub, &p.AvatarVersion)
}

func (s *Store) Profile(ctx context.Context, userID string) (Profile, error) {
	var p Profile
	return p, notFound(scanProfile(s.db.QueryRow(ctx, `SELECT `+profileCols+` FROM users WHERE id = $1`, userID), &p))
}

// SetProfile writes the text of the profile. The shown name follows the alias; without one
// it goes back to the name of the login. An alias that is someone else's name is refused.
func (s *Store) SetProfile(ctx context.Context, userID string, in Profile) (Profile, error) {
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return Profile{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if in.Alias != "" {
		// One writer at a time, so two people cannot take the same alias together.
		if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext('oute-draw-alias'))`); err != nil {
			return Profile{}, err
		}
		var taken bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM users WHERE id <> $1
			AND (lower(name) = lower($2) OR lower(login_name) = lower($2) OR lower(alias) = lower($2)))`, userID, in.Alias).Scan(&taken); err != nil {
			return Profile{}, err
		}
		if taken {
			return Profile{}, ErrNameTaken
		}
	}
	var p Profile
	err = scanProfile(tx.QueryRow(ctx, `UPDATE users SET alias = $2,
			name = CASE WHEN $2 <> '' THEN $2 WHEN login_name <> '' THEN login_name ELSE split_part(email, '@', 1) END,
			title = $3, team = $4, bio = $5, timezone = $6, avatar_color = $7
		WHERE id = $1 RETURNING `+profileCols,
		userID, in.Alias, in.Title, in.Team, in.Bio, in.Timezone, in.AvatarColor), &p)
	if err != nil {
		return Profile{}, notFound(err)
	}
	return p, tx.Commit(ctx)
}

// SetAvatar changes where the avatar comes from. png is the picture for the kinds that have
// one (gravatar, github, upload); nil removes the stored picture.
func (s *Store) SetAvatar(ctx context.Context, userID, kind, github string, png []byte) (Profile, error) {
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return Profile{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var p Profile
	err = scanProfile(tx.QueryRow(ctx, `UPDATE users SET avatar_kind = $2, avatar_github = $3, avatar_version = avatar_version + 1
		WHERE id = $1 RETURNING `+profileCols, userID, kind, github), &p)
	if err != nil {
		return Profile{}, notFound(err)
	}
	if png == nil {
		_, err = tx.Exec(ctx, `DELETE FROM user_avatars WHERE user_id = $1`, userID)
	} else {
		_, err = tx.Exec(ctx, `INSERT INTO user_avatars (user_id, png) VALUES ($1, $2)
			ON CONFLICT (user_id) DO UPDATE SET png = EXCLUDED.png, updated_at = now()`, userID, png)
	}
	if err != nil {
		return Profile{}, err
	}
	return p, tx.Commit(ctx)
}

// AvatarPNG returns the stored picture of a person and its version, or ErrNotFound.
func (s *Store) AvatarPNG(ctx context.Context, userID string) ([]byte, int64, error) {
	var png []byte
	var v int64
	err := s.db.QueryRow(ctx, `SELECT a.png, u.avatar_version FROM user_avatars a JOIN users u ON u.id = a.user_id
		WHERE a.user_id = $1`, userID).Scan(&png, &v)
	return png, v, notFound(err)
}

// MemberNames are all the names a member goes by: the shown name, the name of the login,
// the alias and the part of the e-mail before the @.
func (s *Store) MemberNames(ctx context.Context, workspaceID string) ([]string, error) {
	rows, err := s.pool.Query(ctx, `SELECT n FROM memberships m JOIN users u ON u.id = m.user_id,
		unnest(ARRAY[u.name, u.login_name, u.alias, split_part(u.email, '@', 1)]) AS n
		WHERE m.workspace_id = $1 AND n <> ''`, workspaceID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}
