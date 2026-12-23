package store

import (
	"context"
	"encoding/json"
	"time"

	"github.com/jackc/pgx/v5"
)

// What an export reads (#284). Each call is one short statement: an export lasts as long as
// the person takes to download it, and must not hold a connection of the pool meanwhile. None
// of these reads a token, a password hash or a key.

// ExportScene is a drawing in the list of an export.
type ExportScene struct {
	SceneMeta
	Collection string
}

// ExportScenes lists every drawing of the workspace, the ones in the trash included.
func (s *Store) ExportScenes(ctx context.Context) ([]ExportScene, error) {
	rows, err := s.db.Query(ctx, `SELECT `+sceneMetaCols+`, coalesce(c.name, '')
		FROM scenes s LEFT JOIN users u ON u.id = s.owner_id LEFT JOIN collections c ON c.id = s.collection_id
		ORDER BY s.created_at, s.id`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (ExportScene, error) {
		var e ExportScene
		return e, scanMeta(r, &e.SceneMeta, &e.Collection)
	})
}

// StoredScene reads the content of a drawing as it is stored, without parsing it.
func (s *Store) StoredScene(ctx context.Context, id string) (elements, appState json.RawMessage, slideOrder []string, err error) {
	var order json.RawMessage
	err = s.db.QueryRow(ctx, `SELECT elements, app_state, slide_order FROM scenes WHERE id = $1`, id).Scan(&elements, &appState, &order)
	if err != nil {
		return nil, nil, nil, notFound(err)
	}
	_ = json.Unmarshal(order, &slideOrder) // an order nobody can read is no order
	return elements, appState, slideOrder, nil
}

// FileMeta is a stored image without its content.
type FileMeta struct {
	ID        string
	MimeType  string
	Size      int64
	CreatedAt time.Time
}

// SceneFiles lists the images stored with a drawing.
func (s *Store) SceneFiles(ctx context.Context, sceneID string) ([]FileMeta, error) {
	rows, err := s.db.Query(ctx, `SELECT file_id, mime_type, octet_length(data), created_at FROM scene_files
		WHERE scene_id = $1 ORDER BY created_at, file_id`, sceneID)
	if err != nil {
		return nil, notFound(err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (FileMeta, error) {
		var f FileMeta
		return f, r.Scan(&f.ID, &f.MimeType, &f.Size, &f.CreatedAt)
	})
}

// FileChunk reads n bytes of an image from an offset, empty past its end. An image comes out
// a piece at a time so that none is whole in memory.
func (s *Store) FileChunk(ctx context.Context, sceneID, fileID string, offset, n int64) ([]byte, error) {
	var b []byte
	err := s.db.QueryRow(ctx, `SELECT substring(data FROM $3::int FOR $4::int) FROM scene_files WHERE scene_id = $1 AND file_id = $2`,
		sceneID, fileID, offset+1, n).Scan(&b)
	return b, notFound(err)
}

// CommentPage is a piece of the comments of a drawing, oldest first: the ones that come
// after the given one (nil: from the start).
func (s *Store) CommentPage(ctx context.Context, sceneID string, after *Comment, limit int) ([]Comment, error) {
	at, id := time.Time{}, "00000000-0000-0000-0000-000000000000"
	if after != nil {
		at, id = after.CreatedAt, after.ID
	}
	rows, err := s.db.Query(ctx, `SELECT `+commentCols+` FROM comments
		WHERE scene_id = $1 AND (created_at, id) > ($2::timestamptz, $3::uuid) ORDER BY created_at, id LIMIT $4`, sceneID, at, id, limit)
	if err != nil {
		return nil, notFound(err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (Comment, error) {
		var c Comment
		return c, scanComment(r, &c)
	})
}

// PersonalComment is a comment as its author takes it along. Where it was written is told
// only while the author is in that workspace: after that, its name and the title of the
// drawing are the others'.
type PersonalComment struct {
	ID         string     `json:"id"`
	Body       string     `json:"body"`
	CreatedAt  time.Time  `json:"createdAt"`
	ResolvedAt *time.Time `json:"resolvedAt"`
	Workspace  *string    `json:"workspace"`
	Drawing    *string    `json:"drawing"`
}

// CommentsBy is a piece of the comments a person wrote, in every workspace, oldest first.
//
// It crosses workspaces by definition: it is the person's own trail.
func (s *Store) CommentsBy(ctx context.Context, userID string, after *PersonalComment, limit int) ([]PersonalComment, error) {
	at, id := time.Time{}, "00000000-0000-0000-0000-000000000000"
	if after != nil {
		at, id = after.CreatedAt, after.ID
	}
	rows, err := s.everyWorkspace().Query(ctx, `SELECT c.id, c.body, c.created_at, c.resolved_at, w.slug, CASE WHEN w.id IS NOT NULL THEN s.title END
		FROM comments c JOIN scenes s ON s.id = c.scene_id
		LEFT JOIN memberships m ON m.workspace_id = c.workspace_id AND m.user_id = $1
		LEFT JOIN workspaces w ON w.id = m.workspace_id AND w.status <> 'deleting'
		WHERE c.author_id = $1 AND (c.created_at, c.id) > ($2::timestamptz, $3::uuid)
		ORDER BY c.created_at, c.id LIMIT $4`, userID, at, id, limit)
	if err != nil {
		return nil, notFound(err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (PersonalComment, error) {
		var c PersonalComment
		return c, r.Scan(&c.ID, &c.Body, &c.CreatedAt, &c.ResolvedAt, &c.Workspace, &c.Drawing)
	})
}

// JoinedWorkspace is a membership as the person takes it along.
type JoinedWorkspace struct {
	Slug     string    `json:"slug"`
	Name     string    `json:"name"`
	Role     string    `json:"role"`
	JoinedAt time.Time `json:"joinedAt"`
}

// Memberships lists the workspaces a person is in, and since when.
func (s *Store) Memberships(ctx context.Context, userID string) ([]JoinedWorkspace, error) {
	rows, err := s.pool.Query(ctx, `SELECT w.slug, w.name, m.role, m.created_at FROM memberships m
		JOIN workspaces w ON w.id = m.workspace_id WHERE m.user_id = $1 AND w.status <> 'deleting' ORDER BY m.created_at, w.id`, userID)
	if err != nil {
		return nil, notFound(err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (JoinedWorkspace, error) {
		var j JoinedWorkspace
		return j, r.Scan(&j.Slug, &j.Name, &j.Role, &j.JoinedAt)
	})
}
