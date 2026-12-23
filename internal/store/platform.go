package store

import (
	"context"
	"errors"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
)

// What the admins of the platform see and do (docs/deploy.md, section 21). They work on the
// workspace, never on what is in it: nothing here reads a table of drawings, comments or files.

// PlatformAction is what an admin of the platform does to a workspace, as both trails name it.
type PlatformAction string

const (
	PlatformSuspend    PlatformAction = "platform.suspended"
	PlatformReactivate PlatformAction = "platform.reactivated"
	PlatformDelete     PlatformAction = "platform.deletion_marked"
)

// PlatformName stands, in the trail of a workspace, for whoever acted for the platform: the
// owners see what was done, not by whom.
const PlatformName = "Plataforma"

// platformMoves are the changes themselves. Each says the states it starts from, so of two
// admins at once only one does it, and only one line is written.
var platformMoves = map[PlatformAction]string{
	PlatformSuspend:    `UPDATE workspaces SET status = 'suspended', suspended_at = now() WHERE id = $1 AND status = 'active'`,
	PlatformReactivate: `UPDATE workspaces SET status = 'active', suspended_at = NULL WHERE id = $1 AND status = 'suspended'`,
	// suspended_at stays: a workspace kept by its owner goes back to being suspended.
	PlatformDelete: `UPDATE workspaces SET status = 'deleting', deleting_at = now() WHERE id = $1 AND status IN ('active', 'suspended')`,
}

// ErrWrongState is returned when the workspace is not in a state the action starts from.
var ErrWrongState = errors.New("the workspace is not in a state for this")

// PlatformAct does the action and writes it down, in the register of the platform and in the
// trail of the workspace, all or nothing.
func (s *Store) PlatformAct(ctx context.Context, action PlatformAction, workspaceID, adminEmail, reason string) error {
	move, ok := platformMoves[action]
	if !ok {
		return errors.New("unknown platform action")
	}
	tx, err := s.db.Begin(WithWorkspace(ctx, workspaceID))
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	tag, err := tx.Exec(ctx, move, workspaceID)
	if err != nil {
		return notFound(err)
	}
	if tag.RowsAffected() == 0 {
		var there bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM workspaces WHERE id = $1)`, workspaceID).Scan(&there); err != nil {
			return err
		}
		if !there {
			return ErrNotFound
		}
		return ErrWrongState
	}
	if _, err := tx.Exec(ctx, `INSERT INTO platform_events (id, admin_email, action, target_id, target_slug, reason)
		SELECT $1, $2, $3, id, slug, $5 FROM workspaces WHERE id = $4`, NewID(), adminEmail, string(action), workspaceID, reason); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO audit_events (id, action) VALUES ($1, $2)`, NewID(), string(action)); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// PlatformWorkspace is a workspace as an admin of the platform sees it: who owns it, how much
// it holds and since when. Nothing of what is in it.
type PlatformWorkspace struct {
	ID          string     `json:"id"`
	Slug        string     `json:"slug"`
	Name        string     `json:"name"`
	Status      string     `json:"status"`
	Plan        string     `json:"plan"`
	CreatedAt   time.Time  `json:"createdAt"`
	SuspendedAt *time.Time `json:"suspendedAt"`
	DeletingAt  *time.Time `json:"deletingAt"`
	// The owner who has been in it for longest, and how many there are. Empty when it has none.
	OwnerName  string `json:"ownerName"`
	OwnerEmail string `json:"ownerEmail"`
	Owners     int64  `json:"owners"`

	Members      int64  `json:"members"`
	Scenes       int64  `json:"scenes"`
	FileBytes    int64  `json:"fileBytes"`
	MaxMembers   *int64 `json:"maxMembers"`
	MaxScenes    *int64 `json:"maxScenes"`
	MaxFileBytes *int64 `json:"maxFileBytes"`
	// LastSeenAt is when one of its members last used the application, in this workspace or
	// in another one: accesses are kept by person.
	LastSeenAt *time.Time `json:"lastSeenAt"`
}

// ListPlatformWorkspaces is one page of all the workspaces, newest first, whose name, address
// or owner's e-mail has q in it; and the cursor of the next page ("" on the last).
func (s *Store) ListPlatformWorkspaces(ctx context.Context, q, cursor string, limit int) ([]PlatformWorkspace, string, error) {
	at, id, err := readCursor(cursor)
	if err != nil {
		return nil, "", err
	}
	rows, err := s.pool.Query(ctx, `WITH page AS (
			SELECT * FROM workspaces w
			WHERE (w.created_at, w.id) < ($1, $2::uuid)
			  AND ($3 = '' OR strpos(lower(w.name), lower($3)) > 0 OR strpos(w.slug, lower($3)) > 0
				OR EXISTS (SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id
					WHERE m.workspace_id = w.id AND m.role = 'owner' AND strpos(lower(u.email), lower($3)) > 0))
			ORDER BY w.created_at DESC, w.id DESC LIMIT $4)
		SELECT w.id, w.slug, w.name, w.status, w.plan, w.created_at, w.suspended_at, w.deleting_at,
			coalesce(o.name, ''), coalesce(o.email, ''), (SELECT count(*) FROM memberships m WHERE m.workspace_id = w.id AND m.role = 'owner'),
			u.members, u.scenes, u.file_bytes, p.max_members, p.max_scenes, p.max_file_bytes,
			(SELECT max(x.last_seen_at) FROM memberships m JOIN users x ON x.id = m.user_id WHERE m.workspace_id = w.id)
		FROM page w JOIN workspace_usage u ON u.workspace_id = w.id JOIN plans p ON p.name = w.plan
		LEFT JOIN LATERAL (SELECT x.name, x.email FROM memberships m JOIN users x ON x.id = m.user_id
			WHERE m.workspace_id = w.id AND m.role = 'owner' ORDER BY m.created_at, x.id LIMIT 1) o ON true
		ORDER BY w.created_at DESC, w.id DESC`, at, id, q, limit+1)
	if err != nil {
		return nil, "", err
	}
	list, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (PlatformWorkspace, error) {
		var w PlatformWorkspace
		return w, r.Scan(&w.ID, &w.Slug, &w.Name, &w.Status, &w.Plan, &w.CreatedAt, &w.SuspendedAt, &w.DeletingAt,
			&w.OwnerName, &w.OwnerEmail, &w.Owners, &w.Members, &w.Scenes, &w.FileBytes,
			&w.MaxMembers, &w.MaxScenes, &w.MaxFileBytes, &w.LastSeenAt)
	})
	if err != nil || len(list) <= limit {
		return list, "", err
	}
	last := list[limit-1]
	return list[:limit], strconv.FormatInt(last.CreatedAt.UnixMicro(), 10) + "_" + last.ID, nil
}
