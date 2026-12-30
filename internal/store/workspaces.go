package store

import (
	"context"
	"errors"
	"regexp"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// The shape of a workspace slug, the same one the workspaces table checks: lower-case
// letters, digits and hyphens, 3 to 40 long, no hyphen at either end.
var slugShape = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$`)

// reservedSlugs can never name a workspace: each is, or may become, a path of the app
// itself, and a workspace called "admin" or "login" would also pass for part of it.
var reservedSlugs = map[string]bool{
	"admin": true, "api": true, "app": true, "assets": true, "fonts": true, "healthz": true,
	"login": true, "mcp": true, "new": true, "oauth2": true, "s": true, "static": true,
	"w": true, "www": true,
}

// ValidSlug reports whether slug may name a workspace. It takes the slug as stored: the
// caller lower-cases what a person typed, and anything else that is not plain ASCII is
// refused here rather than folded.
func ValidSlug(slug string) bool {
	return slugShape.MatchString(slug) && !reservedSlugs[slug]
}

// Workspace is one customer's place: its drawings, its people and their roles.
type Workspace struct {
	ID   string `json:"id"`
	Slug string `json:"slug"`
	Name string `json:"name"`
	// Status is active, suspended (read-only, nothing public) or deleting (gone for everyone).
	Status string `json:"status"`
	// AIEnabled says whether the people of the workspace may use the AI in it.
	AIEnabled bool `json:"aiEnabled"`
}

// Workspaces, memberships and users belong to no workspace and are under no policy of the
// database: who may read or change them is the server's rule. They go straight to the pool.

// WorkspaceBySlug finds a workspace by the name in its address.
func (s *Store) WorkspaceBySlug(ctx context.Context, slug string) (Workspace, error) {
	var w Workspace
	err := s.pool.QueryRow(ctx, `SELECT id, slug, name, status, ai_enabled FROM workspaces WHERE slug = $1`, slug).Scan(&w.ID, &w.Slug, &w.Name, &w.Status, &w.AIEnabled)
	return w, notFound(err)
}

// WorkspaceByID finds a workspace by its id.
func (s *Store) WorkspaceByID(ctx context.Context, id string) (Workspace, error) {
	var w Workspace
	err := s.pool.QueryRow(ctx, `SELECT id, slug, name, status, ai_enabled FROM workspaces WHERE id = $1`, id).Scan(&w.ID, &w.Slug, &w.Name, &w.Status, &w.AIEnabled)
	return w, notFound(err)
}

// Membership is the role of a person in a workspace; ErrNotFound when they are not in it.
func (s *Store) Membership(ctx context.Context, workspaceID, userID string) (string, error) {
	var role string
	err := s.pool.QueryRow(ctx, `SELECT role FROM memberships WHERE workspace_id = $1 AND user_id = $2`, workspaceID, userID).Scan(&role)
	return role, notFound(err)
}

// MemberWorkspace is a workspace as one of its members sees it in a list.
type MemberWorkspace struct {
	Workspace
	Role string `json:"role"`
}

// WorkspacesOf lists the workspaces a person is in, except those being deleted.
func (s *Store) WorkspacesOf(ctx context.Context, userID string) ([]MemberWorkspace, error) {
	rows, err := s.pool.Query(ctx, `SELECT w.id, w.slug, w.name, w.status, w.ai_enabled, m.role FROM memberships m
		JOIN workspaces w ON w.id = m.workspace_id
		WHERE m.user_id = $1 AND w.status <> 'deleting' ORDER BY lower(w.name), w.id`, userID)
	if err != nil {
		return nil, notFound(err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (MemberWorkspace, error) {
		var w MemberWorkspace
		return w, r.Scan(&w.ID, &w.Slug, &w.Name, &w.Status, &w.AIEnabled, &w.Role)
	})
}

// ListMembers lists the people of a workspace, each with the role they have in it.
func (s *Store) ListMembers(ctx context.Context, workspaceID string) ([]User, error) {
	rows, err := s.pool.Query(ctx, `SELECT u.id, u.email, u.name, m.role, u.created_at, u.last_seen_at, u.title, u.team,
			u.avatar_kind, u.avatar_color, u.avatar_version, m.created_at
		FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = $1 ORDER BY u.email`, workspaceID)
	if err != nil {
		return nil, notFound(err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (User, error) {
		var u User
		return u, r.Scan(&u.ID, &u.Email, &u.Name, &u.Role, &u.CreatedAt, &u.LastSeenAt, &u.Title, &u.Team,
			&u.AvatarKind, &u.AvatarColor, &u.AvatarVersion, &u.JoinedAt)
	})
}

// SetMemberRole changes the role of a member. The last owner keeps the place: a workspace
// is never left without one.
func (s *Store) SetMemberRole(ctx context.Context, workspaceID, userID, role string) error {
	tag, err := s.pool.Exec(ctx, `UPDATE memberships m SET role = $3
		WHERE m.workspace_id = $1 AND m.user_id = $2
		  AND ($3 = 'owner' OR m.role <> 'owner' OR EXISTS (
			SELECT 1 FROM memberships o WHERE o.workspace_id = $1 AND o.role = 'owner' AND o.user_id <> $2))`,
		workspaceID, userID, role)
	if err != nil {
		return notFound(err)
	}
	if tag.RowsAffected() == 0 {
		if _, err := s.Membership(ctx, workspaceID, userID); err != nil {
			return err
		}
		return ErrLastOwner
	}
	return nil
}

// ErrLastOwner is returned when a change would leave a workspace without an owner.
var ErrLastOwner = errors.New("a workspace keeps at least one owner")

// ErrSlugTaken is returned when another workspace already has the slug.
var ErrSlugTaken = errors.New("that address is taken")

// CreateWorkspace makes a workspace and its first member, the owner. One account owns at
// most max workspaces (ErrTooMany); requests of the same account wait for one another, so
// asking for several at once does not go past the limit. The caller validates the slug.
//
// accountKey stands for the owner's account (a keyed hash of the e-mail). It outlives the
// workspace and the account: the AI credit is a taste, given once per account, with the
// first workspace it makes. The others get none, also in the place of a deleted one.
func (s *Store) CreateWorkspace(ctx context.Context, slug, name, ownerID string, accountKey []byte, max int) (Workspace, error) {
	w := Workspace{ID: NewID(), Slug: slug, Name: name, Status: "active", AIEnabled: true}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return w, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext('oute-draw-workspaces-of:' || $1))`, ownerID); err != nil {
		return w, err
	}
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext('oute-draw-ai-grants-of:' || encode($1, 'hex')))`, accountKey); err != nil {
		return w, err
	}
	var owned int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM memberships m JOIN workspaces w ON w.id = m.workspace_id
		WHERE m.user_id = $1 AND m.role = 'owner' AND w.status <> 'deleting'`, ownerID).Scan(&owned); err != nil {
		return w, notFound(err)
	}
	if owned >= max {
		return w, ErrTooMany
	}
	tag, err := tx.Exec(ctx, `INSERT INTO ai_grant_accounts (id, account_key)
		SELECT $1, $2 WHERE NOT EXISTS (SELECT 1 FROM ai_grant_accounts WHERE account_key = $2)`, NewID(), accountKey)
	if err != nil {
		return w, err
	}
	// The workspace of before the accounts were marked (migration 0013) has a creator and no
	// mark: it was the first one of that account, and has the credit.
	if _, err := tx.Exec(ctx, `INSERT INTO workspaces (id, slug, name, created_by, ai_grant)
		SELECT $1, $2, $3, $4, $5 AND NOT EXISTS (SELECT 1 FROM workspaces WHERE created_by = $4)`,
		w.ID, slug, name, ownerID, tag.RowsAffected() == 1); err != nil {
		var pg *pgconn.PgError
		if errors.As(err, &pg) && pg.Code == "23505" {
			return w, ErrSlugTaken
		}
		return w, notFound(err)
	}
	if _, err := tx.Exec(ctx, `INSERT INTO memberships (workspace_id, user_id, role) VALUES ($1, $2, 'owner')`, w.ID, ownerID); err != nil {
		return w, notFound(err)
	}
	return w, tx.Commit(ctx)
}

// EnsureMember makes the person a member of the workspace if they are not one yet, and
// leaves the role of who already is. An admin who arrives at a workspace without an owner
// becomes its owner. It is how a deployment that chooses its people (signup closed) lets
// each of them into the first workspace on their first sign-in.
func (s *Store) EnsureMember(ctx context.Context, workspaceID, userID, role string) error {
	_, err := s.pool.Exec(ctx, `INSERT INTO memberships (workspace_id, user_id, role)
		SELECT $1, $2, CASE WHEN $3 = 'admin' AND NOT EXISTS (
			SELECT 1 FROM memberships o WHERE o.workspace_id = $1 AND o.role = 'owner') THEN 'owner' ELSE $3 END
		ON CONFLICT (workspace_id, user_id) DO NOTHING`, workspaceID, userID, role)
	return notFound(err)
}

// EnsureAdmin makes a member of the workspace who is less than an admin an admin (the owner,
// when there is none). Who is not a member stays out. It is how a person the deployment
// configures as an admin becomes one on their next sign-in, whatever role they had.
func (s *Store) EnsureAdmin(ctx context.Context, workspaceID, userID string) error {
	_, err := s.pool.Exec(ctx, `UPDATE memberships SET role = CASE WHEN EXISTS (
			SELECT 1 FROM memberships o WHERE o.workspace_id = $1 AND o.role = 'owner') THEN 'admin' ELSE 'owner' END
		WHERE workspace_id = $1 AND user_id = $2 AND role IN ('editor', 'viewer')`, workspaceID, userID)
	return notFound(err)
}

// RenameWorkspace changes the name people see. The slug, which is in every address, stays.
func (s *Store) RenameWorkspace(ctx context.Context, workspaceID, name string) error {
	tag, err := s.pool.Exec(ctx, `UPDATE workspaces SET name = $2 WHERE id = $1`, workspaceID, name)
	if err != nil {
		return notFound(err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// SetWorkspaceAI turns the AI on or off for a workspace.
func (s *Store) SetWorkspaceAI(ctx context.Context, workspaceID string, on bool) error {
	tag, err := s.pool.Exec(ctx, `UPDATE workspaces SET ai_enabled = $2 WHERE id = $1`, workspaceID, on)
	if err != nil {
		return notFound(err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}
