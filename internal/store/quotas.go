package store

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5/pgconn"
)

// quotaCode is the SQLSTATE the database raises when a write would take a workspace past
// what its plan allows (migration 0019). The message is the name of the quota.
const quotaCode = "DQ001"

// QuotaOf reports which quota err is about: "scenes", "file_bytes", "members"… It is
// empty when err is not a refusal for a quota.
func QuotaOf(err error) string {
	var pg *pgconn.PgError
	if errors.As(err, &pg) && pg.Code == quotaCode {
		return pg.Message
	}
	return ""
}

// Usage is what a workspace holds, and what its plan lets it hold. A nil limit is none.
type Usage struct {
	Plan        string `json:"plan"`
	Members     int64  `json:"members"`
	Invites     int64  `json:"invites"`
	Scenes      int64  `json:"scenes"`
	Collections int64  `json:"collections"`
	FileBytes   int64  `json:"fileBytes"`

	MaxMembers        *int64 `json:"maxMembers"`
	MaxScenes         *int64 `json:"maxScenes"`
	MaxCollections    *int64 `json:"maxCollections"`
	MaxFileBytes      *int64 `json:"maxFileBytes"`
	MaxSceneFileBytes *int64 `json:"maxSceneFileBytes"`
	MaxNamedVersions  *int64 `json:"maxNamedVersions"`
	MaxLinks          *int64 `json:"maxLinks"`
	MaxEmbeds         *int64 `json:"maxEmbeds"`
}

// WorkspaceUsage reads the use and the limits of one workspace.
func (s *Store) WorkspaceUsage(ctx context.Context, workspaceID string) (Usage, error) {
	var u Usage
	err := s.pool.QueryRow(ctx, `SELECT p.name, u.members, u.invites, u.scenes, u.collections, u.file_bytes,
			p.max_members, p.max_scenes, p.max_collections, p.max_file_bytes, p.max_scene_file_bytes,
			p.max_named_versions, p.max_links, p.max_embeds
		FROM workspaces w JOIN plans p ON p.name = w.plan JOIN workspace_usage u ON u.workspace_id = w.id
		WHERE w.id = $1`, workspaceID).Scan(&u.Plan, &u.Members, &u.Invites, &u.Scenes, &u.Collections, &u.FileBytes,
		&u.MaxMembers, &u.MaxScenes, &u.MaxCollections, &u.MaxFileBytes, &u.MaxSceneFileBytes,
		&u.MaxNamedVersions, &u.MaxLinks, &u.MaxEmbeds)
	return u, notFound(err)
}
