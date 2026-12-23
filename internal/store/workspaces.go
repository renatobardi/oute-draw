package store

import (
	"context"
	"errors"
	"regexp"

	"github.com/jackc/pgx/v5"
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
}

// Workspaces, memberships and users belong to no workspace and are under no policy of the
// database: who may read or change them is the server's rule. They go straight to the pool.

// WorkspaceBySlug finds a workspace by the name in its address.
func (s *Store) WorkspaceBySlug(ctx context.Context, slug string) (Workspace, error) {
	var w Workspace
	err := s.pool.QueryRow(ctx, `SELECT id, slug, name, status FROM workspaces WHERE slug = $1`, slug).Scan(&w.ID, &w.Slug, &w.Name, &w.Status)
	return w, notFound(err)
}

// WorkspaceByID finds a workspace by its id.
func (s *Store) WorkspaceByID(ctx context.Context, id string) (Workspace, error) {
	var w Workspace
	err := s.pool.QueryRow(ctx, `SELECT id, slug, name, status FROM workspaces WHERE id = $1`, id).Scan(&w.ID, &w.Slug, &w.Name, &w.Status)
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
	rows, err := s.pool.Query(ctx, `SELECT w.id, w.slug, w.name, w.status, m.role FROM memberships m
		JOIN workspaces w ON w.id = m.workspace_id
		WHERE m.user_id = $1 AND w.status <> 'deleting' ORDER BY lower(w.name), w.id`, userID)
	if err != nil {
		return nil, notFound(err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (MemberWorkspace, error) {
		var w MemberWorkspace
		return w, r.Scan(&w.ID, &w.Slug, &w.Name, &w.Status, &w.Role)
	})
}

// ListMembers lists the people of a workspace, each with the role they have in it.
func (s *Store) ListMembers(ctx context.Context, workspaceID string) ([]User, error) {
	rows, err := s.pool.Query(ctx, `SELECT u.id, u.email, u.name, m.role, u.created_at, u.last_seen_at, u.title, u.team,
			u.avatar_kind, u.avatar_color, u.avatar_version
		FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = $1 ORDER BY u.email`, workspaceID)
	if err != nil {
		return nil, notFound(err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (User, error) {
		var u User
		return u, scanUser(r, &u)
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
