package store

import (
	"context"
	"crypto/sha256"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

// Invite is an invitation that waits to be accepted. Its token is not in it: the token is
// shown once, when the invitation is made, and only its hash is kept.
type Invite struct {
	ID        string    `json:"id"`
	Email     string    `json:"email"`
	Role      string    `json:"role"`
	InvitedBy string    `json:"invitedBy"`
	CreatedAt time.Time `json:"createdAt"`
	ExpiresAt time.Time `json:"expiresAt"`
}

// MaxInvites is how many invitations one workspace may have waiting.
const MaxInvites = 200

// ErrAlreadyMember is returned when the person invited is already in the workspace.
var ErrAlreadyMember = errors.New("already a member")

func hashInvite(token string) []byte {
	sum := sha256.Sum256([]byte("oute-draw-invite\x00" + token))
	return sum[:]
}

// CreateInvite invites email to the workspace of the context, with role. Inviting somebody
// who already has an invitation replaces it: the old token stops working. It returns the
// invitation and its token, which is not stored. The caller validates email and role.
func (s *Store) CreateInvite(ctx context.Context, email, role, invitedBy string, ttl time.Duration) (Invite, string, error) {
	var inv Invite
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return inv, "", err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	// Memberships and users are under no policy, so the workspace is named: the one this
	// transaction declared.
	var member bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id
		WHERE m.workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid AND u.email = $1)`, email).Scan(&member); err != nil {
		return inv, "", notFound(err)
	}
	if member {
		return inv, "", ErrAlreadyMember
	}
	// One at a time per workspace, so that the count below holds.
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext('oute-draw-invites:' || current_setting('app.workspace_id', true)))`); err != nil {
		return inv, "", err
	}
	var waiting int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM invites WHERE email <> $1`, email).Scan(&waiting); err != nil {
		return inv, "", notFound(err)
	}
	if waiting >= MaxInvites {
		return inv, "", ErrTooMany
	}
	token := NewToken()
	err = tx.QueryRow(ctx, `INSERT INTO invites (id, email, role, token_hash, invited_by, expires_at)
		VALUES ($1, $2, $3, $4, $5, now() + make_interval(secs => $6))
		ON CONFLICT (workspace_id, email) DO UPDATE SET role = EXCLUDED.role, token_hash = EXCLUDED.token_hash,
			invited_by = EXCLUDED.invited_by, created_at = now(), expires_at = EXCLUDED.expires_at
		RETURNING id, email, role, coalesce((SELECT name FROM users WHERE id = invited_by), ''), created_at, expires_at`,
		NewID(), email, role, hashInvite(token), invitedBy, ttl.Seconds()).
		Scan(&inv.ID, &inv.Email, &inv.Role, &inv.InvitedBy, &inv.CreatedAt, &inv.ExpiresAt)
	if err != nil {
		return inv, "", notFound(err)
	}
	return inv, token, tx.Commit(ctx)
}

// ListInvites lists the invitations of the workspace that still wait and have not expired.
func (s *Store) ListInvites(ctx context.Context) ([]Invite, error) {
	rows, err := s.db.Query(ctx, `SELECT i.id, i.email, i.role, coalesce(u.name, ''), i.created_at, i.expires_at
		FROM invites i LEFT JOIN users u ON u.id = i.invited_by WHERE i.expires_at > now() ORDER BY i.created_at DESC, i.id`)
	if err != nil {
		return nil, notFound(err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (Invite, error) {
		var i Invite
		return i, r.Scan(&i.ID, &i.Email, &i.Role, &i.InvitedBy, &i.CreatedAt, &i.ExpiresAt)
	})
}

// DeleteInvite cancels an invitation of the workspace: its token stops working.
func (s *Store) DeleteInvite(ctx context.Context, id string) error {
	tag, err := s.db.Exec(ctx, `DELETE FROM invites WHERE id = $1`, id)
	if err != nil {
		return notFound(err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// AcceptInvite turns the invitation the token names into a membership of the person, and
// returns the workspace. The token works once, before it expires, and only for the person
// whose e-mail was invited: for anybody else, as for a token that never was, it is
// ErrNotFound. Somebody who is already a member keeps the role they have.
//
// It crosses workspaces by definition: the token is what says which workspace.
func (s *Store) AcceptInvite(ctx context.Context, token, userID, email string) (Workspace, string, error) {
	var w Workspace
	tx, err := s.everyWorkspace().Begin(ctx)
	if err != nil {
		return w, "", err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var role string
	// Deleting the row is what makes the token single-use: of two requests at once, one
	// deletes it and the other finds nothing.
	err = tx.QueryRow(ctx, `DELETE FROM invites i USING workspaces w
		WHERE i.token_hash = $1 AND i.email = $2 AND i.expires_at > now() AND w.id = i.workspace_id AND w.status = 'active'
		RETURNING w.id, w.slug, w.name, w.status, i.role`, hashInvite(token), email).Scan(&w.ID, &w.Slug, &w.Name, &w.Status, &role)
	if err != nil {
		return w, "", notFound(err)
	}
	err = tx.QueryRow(ctx, `INSERT INTO memberships (workspace_id, user_id, role) VALUES ($1, $2, $3)
		ON CONFLICT (workspace_id, user_id) DO UPDATE SET role = memberships.role RETURNING role`, w.ID, userID, role).Scan(&role)
	if err != nil {
		return w, "", notFound(err)
	}
	return w, role, tx.Commit(ctx)
}

// InvitePreview is what the person invited sees before they accept.
type InvitePreview struct {
	Workspace string `json:"workspace"`
	Role      string `json:"role"`
	// InvitedBy is empty when that account is gone.
	InvitedBy string `json:"invitedBy"`
}

// PreviewInvite reads the invitation AcceptInvite would take, under the same conditions,
// and changes nothing. It crosses workspaces for the same reason.
func (s *Store) PreviewInvite(ctx context.Context, token, email string) (InvitePreview, error) {
	var p InvitePreview
	err := s.everyWorkspace().QueryRow(ctx, `SELECT w.name, i.role, coalesce(u.name, '')
		FROM invites i JOIN workspaces w ON w.id = i.workspace_id LEFT JOIN users u ON u.id = i.invited_by
		WHERE i.token_hash = $1 AND i.email = $2 AND i.expires_at > now() AND w.status = 'active'`, hashInvite(token), email).
		Scan(&p.Workspace, &p.Role, &p.InvitedBy)
	return p, notFound(err)
}

// PruneInvites drops the invitations that expired, in every workspace.
func (s *Store) PruneInvites(ctx context.Context) (int64, error) {
	tag, err := s.everyWorkspace().Exec(ctx, `DELETE FROM invites WHERE expires_at <= now()`)
	return tag.RowsAffected(), err
}

// RemoveMember takes a person out of the workspace of the context and revokes the API
// tokens they have in it. The last owner stays (ErrLastOwner). ErrNotFound: not a member.
func (s *Store) RemoveMember(ctx context.Context, userID string) error {
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	const ws = `nullif(current_setting('app.workspace_id', true), '')::uuid`
	// Owners leave one at a time, so two of them leaving at once cannot both be "not the last".
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext('oute-draw-owners:' || current_setting('app.workspace_id', true)))`); err != nil {
		return err
	}
	var role string
	if err := tx.QueryRow(ctx, `SELECT role FROM memberships WHERE workspace_id = `+ws+` AND user_id = $1`, userID).Scan(&role); err != nil {
		return notFound(err)
	}
	if role == "owner" {
		var others int
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM memberships WHERE workspace_id = `+ws+` AND role = 'owner' AND user_id <> $1`, userID).Scan(&others); err != nil {
			return notFound(err)
		}
		if others == 0 {
			return ErrLastOwner
		}
	}
	if _, err := tx.Exec(ctx, `DELETE FROM memberships WHERE workspace_id = `+ws+` AND user_id = $1`, userID); err != nil {
		return notFound(err)
	}
	if _, err := tx.Exec(ctx, `UPDATE api_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, userID); err != nil {
		return notFound(err)
	}
	return tx.Commit(ctx)
}
