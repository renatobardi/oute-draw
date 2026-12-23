package store

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

// MaxEmbeds is how many embed tokens one drawing may have at once.
const MaxEmbeds = 20

// Embed is a token that hands out the picture of one drawing, and nothing else.
type Embed struct {
	ID string `json:"id"`
	// Token is empty when it cannot be shown (linktokens.go).
	Token     string    `json:"token"`
	CreatedAt time.Time `json:"createdAt"`
}

func (s *Store) ListEmbeds(ctx context.Context, sceneID string) ([]Embed, error) {
	rows, err := s.db.Query(ctx, `SELECT id, created_at, token, token_sealed, token_hash FROM embed_tokens WHERE scene_id = $1 ORDER BY created_at`, sceneID)
	if err != nil {
		return nil, notFound(err)
	}
	list, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (Embed, error) {
		var e Embed
		var clear string
		var sealed, hash []byte
		err := r.Scan(&e.ID, &e.CreatedAt, &clear, &sealed, &hash)
		e.Token = s.box.shown(embedTable, e.ID, clear, sealed, hash)
		return e, err
	})
	if list == nil {
		list = []Embed{}
	}
	return list, err
}

func (s *Store) CreateEmbed(ctx context.Context, sceneID, userID string) (Embed, error) {
	e := Embed{ID: NewID(), Token: NewToken()}
	sealed, err := s.box.seal(embedTable, e.ID, e.Token)
	if err != nil {
		return Embed{}, err
	}
	err = s.db.QueryRow(ctx, `INSERT INTO embed_tokens (id, scene_id, token_hash, token_sealed, created_by)
		SELECT $1, id, $3, $4, $5 FROM scenes WHERE id = $2 AND deleted_at IS NULL
			AND (SELECT count(*) FROM embed_tokens WHERE scene_id = $2) < $6
		RETURNING created_at`, e.ID, sceneID, hashToken(e.Token), sealed, userID, MaxEmbeds).Scan(&e.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		// Either the drawing is not there or it is full.
		var there bool
		if err := s.db.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM scenes WHERE id = $1 AND deleted_at IS NULL)`, sceneID).Scan(&there); err != nil {
			return e, notFound(err)
		}
		if there {
			return e, ErrTooMany
		}
	}
	return e, notFound(err)
}

// DeleteEmbed revokes a token: the picture stops being served on the next request.
// It reports whether there was one.
func (s *Store) DeleteEmbed(ctx context.Context, sceneID, embedID string) (bool, error) {
	tag, err := s.db.Exec(ctx, `DELETE FROM embed_tokens WHERE scene_id = $1 AND id = $2`, sceneID, embedID)
	return tag.RowsAffected() > 0, notFound(err)
}

// Picture is what drawing an embed needs.
type Picture struct {
	SceneID string
	// WorkspaceID is the workspace of the drawing.
	WorkspaceID string
	Version     int64
	Updated     time.Time
	AppState    json.RawMessage
	// Files is how many files the drawing has. One may arrive after the elements that
	// use it, which changes the picture but not the drawing; files are never replaced.
	Files int64
}

// PictureByEmbed resolves a token; an unknown or revoked one, or a trashed drawing,
// is ErrNotFound. It does not read the elements: a cached copy does not need them.
func (s *Store) PictureByEmbed(ctx context.Context, token string) (Picture, error) {
	var p Picture
	err := s.everyWorkspace().QueryRow(ctx, `SELECT s.id, s.version, s.updated_at, s.app_state,
			(SELECT count(*) FROM scene_files f WHERE f.scene_id = s.id), s.workspace_id
		FROM embed_tokens e JOIN scenes s ON s.id = e.scene_id AND s.workspace_id = e.workspace_id
		WHERE e.token_hash = $1 AND s.deleted_at IS NULL`, hashToken(token)).Scan(&p.SceneID, &p.Version, &p.Updated, &p.AppState, &p.Files, &p.WorkspaceID)
	return p, notFound(err)
}
