package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

// DeletingWorkspace is a workspace its owner asked to delete, while it can still be kept.
type DeletingWorkspace struct {
	Workspace
	DeletingAt time.Time `json:"deletingAt"`
}

// MarkWorkspaceDeleting starts the deletion of a workspace: from now it is, for everyone,
// not there, and PurgeWorkspaces removes it for good once the grace has passed.
func (s *Store) MarkWorkspaceDeleting(ctx context.Context, workspaceID string) error {
	tag, err := s.pool.Exec(ctx, `UPDATE workspaces SET status = 'deleting', deleting_at = now() WHERE id = $1 AND status <> 'deleting'`, workspaceID)
	if err != nil {
		return notFound(err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// KeepWorkspace cancels a deletion that has not happened yet, if userID owns the workspace.
// One that the platform had suspended comes back suspended.
func (s *Store) KeepWorkspace(ctx context.Context, slug, userID string) (Workspace, error) {
	var w Workspace
	err := s.pool.QueryRow(ctx, `UPDATE workspaces w SET status = CASE WHEN w.suspended_at IS NULL THEN 'active' ELSE 'suspended' END, deleting_at = NULL
		WHERE w.slug = $1 AND w.status = 'deleting'
		  AND EXISTS (SELECT 1 FROM memberships m WHERE m.workspace_id = w.id AND m.user_id = $2 AND m.role = 'owner')
		RETURNING w.id, w.slug, w.name, w.status, w.ai_enabled`, slug, userID).Scan(&w.ID, &w.Slug, &w.Name, &w.Status, &w.AIEnabled)
	return w, notFound(err)
}

// DeletingWorkspacesOf lists the workspaces a person owns that are on their way out.
func (s *Store) DeletingWorkspacesOf(ctx context.Context, userID string) ([]DeletingWorkspace, error) {
	rows, err := s.pool.Query(ctx, `SELECT w.id, w.slug, w.name, w.status, w.ai_enabled, w.deleting_at FROM memberships m
		JOIN workspaces w ON w.id = m.workspace_id
		WHERE m.user_id = $1 AND m.role = 'owner' AND w.status = 'deleting' ORDER BY w.deleting_at, w.id`, userID)
	if err != nil {
		return nil, notFound(err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (DeletingWorkspace, error) {
		var w DeletingWorkspace
		return w, r.Scan(&w.ID, &w.Slug, &w.Name, &w.Status, &w.AIEnabled, &w.DeletingAt)
	})
}

// PurgeWorkspaces deletes for good the workspaces whose deletion was asked more than grace
// ago. Everything that belongs to each goes with it, by the cascade of the tables.
func (s *Store) PurgeWorkspaces(ctx context.Context, grace time.Duration) (int64, error) {
	tag, err := s.pool.Exec(ctx, `DELETE FROM workspaces WHERE status = 'deleting' AND deleting_at <= now() - make_interval(secs => $1)`, grace.Seconds())
	return tag.RowsAffected(), err
}

// ErrOwnsWorkspace is returned when an account cannot be deleted because it is the only
// owner of a workspace that has other people in it: somebody else has to own it first.
type ErrOwnsWorkspace struct{ Name, Slug string }

func (e *ErrOwnsWorkspace) Error() string { return "the only owner of the workspace " + e.Slug }

// GoneName is what stands where the name of a person who deleted their account was.
const GoneName = "Pessoa removida"

// DeleteAccount removes a person and what is theirs alone: memberships, API tokens, keys,
// notices, avatar and the invitations sent to their address. What they made with others
// stays with the others, without their name: their comments, and the versions that carry
// their name, are signed GoneName. A workspace where they were alone starts its deletion.
// It refuses, changing nothing, while they are the only owner of a workspace that has
// other people (*ErrOwnsWorkspace). It returns the workspaces they were in.
//
// It crosses workspaces by definition: a person's trail is in every workspace they were in.
func (s *Store) DeleteAccount(ctx context.Context, userID string) ([]string, error) {
	tx, err := s.everyWorkspace().Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var name, email string
	if err := tx.QueryRow(ctx, `SELECT name, email FROM users WHERE id = $1 FOR UPDATE`, userID).Scan(&name, &email); err != nil {
		return nil, notFound(err)
	}
	var blocking ErrOwnsWorkspace
	err = tx.QueryRow(ctx, `SELECT w.name, w.slug FROM memberships m JOIN workspaces w ON w.id = m.workspace_id
		WHERE m.user_id = $1 AND m.role = 'owner' AND w.status <> 'deleting'
		  AND NOT EXISTS (SELECT 1 FROM memberships o WHERE o.workspace_id = m.workspace_id AND o.role = 'owner' AND o.user_id <> $1)
		  AND EXISTS (SELECT 1 FROM memberships o WHERE o.workspace_id = m.workspace_id AND o.user_id <> $1)
		ORDER BY w.slug LIMIT 1`, userID).Scan(&blocking.Name, &blocking.Slug)
	if err == nil {
		return nil, &blocking
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return nil, notFound(err)
	}
	rows, err := tx.Query(ctx, `SELECT workspace_id::text FROM memberships WHERE user_id = $1`, userID)
	if err != nil {
		return nil, notFound(err)
	}
	spaces, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return nil, err
	}
	// A workspace with nobody else has nobody left: it goes the way of any deleted workspace.
	if _, err := tx.Exec(ctx, `UPDATE workspaces w SET status = 'deleting', deleting_at = now()
		WHERE w.status <> 'deleting' AND EXISTS (SELECT 1 FROM memberships m WHERE m.workspace_id = w.id AND m.user_id = $1)
		  AND NOT EXISTS (SELECT 1 FROM memberships o WHERE o.workspace_id = w.id AND o.user_id <> $1)`, userID); err != nil {
		return nil, notFound(err)
	}
	if _, err := tx.Exec(ctx, `UPDATE comments SET author_name = $2 WHERE author_id = $1`, userID, GoneName); err != nil {
		return nil, notFound(err)
	}
	// A version keeps the name of who saved it, and nothing else. In each workspace the
	// person was in, the versions with their name become anonymous, unless somebody else
	// there has the same name: then whose they are cannot be told, and the name is the other's too.
	if name != "" {
		if _, err := tx.Exec(ctx, `UPDATE scene_versions v SET author_name = $3
			WHERE v.author_name = $2
			  AND v.workspace_id IN (SELECT workspace_id FROM memberships WHERE user_id = $1)
			  AND NOT EXISTS (SELECT 1 FROM memberships o JOIN users u ON u.id = o.user_id
				WHERE o.workspace_id = v.workspace_id AND o.user_id <> $1 AND u.name = $2)`, userID, name, GoneName); err != nil {
			return nil, notFound(err)
		}
	}
	if _, err := tx.Exec(ctx, `DELETE FROM invites WHERE email = $1`, email); err != nil {
		return nil, notFound(err)
	}
	if _, err := tx.Exec(ctx, `DELETE FROM users WHERE id = $1`, userID); err != nil {
		return nil, notFound(err)
	}
	return spaces, tx.Commit(ctx)
}
