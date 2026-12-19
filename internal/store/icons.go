package store

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// MaxTeamIcons bounds the team's icon library: the editor loads all of it.
const MaxTeamIcons = 200

// TeamIcon is one icon of the team's library, as the server painted it.
type TeamIcon struct {
	ID   string `json:"id"`
	Slug string `json:"slug"`
	Name string `json:"name"`
	// Hash tells apart two icons that had the same name at different times.
	Hash string `json:"hash"`
	PNG  []byte `json:"png,omitempty"`
}

func (s *Store) TeamIcons(ctx context.Context) ([]TeamIcon, error) {
	rows, err := s.pool.Query(ctx, `SELECT id, slug, name, hash, png FROM team_icons ORDER BY slug`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[TeamIcon])
}

// TeamIconNames is TeamIcons without the pictures.
func (s *Store) TeamIconNames(ctx context.Context) ([]TeamIcon, error) {
	rows, err := s.pool.Query(ctx, `SELECT id, slug, name, hash, NULL::bytea FROM team_icons ORDER BY slug`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[TeamIcon])
}

func (s *Store) TeamIconPNG(ctx context.Context, id string) ([]byte, error) {
	var png []byte
	err := s.pool.QueryRow(ctx, `SELECT png FROM team_icons WHERE id = $1`, id).Scan(&png)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	return png, err
}

// AddTeamIcon stores an icon. ErrConflict: the slug is taken. ErrTooMany: the library is full.
func (s *Store) AddTeamIcon(ctx context.Context, slug, name string, png []byte, userID string) (TeamIcon, error) {
	sum := sha256.Sum256(png)
	icon := TeamIcon{ID: NewID(), Slug: slug, Name: name, Hash: hex.EncodeToString(sum[:6]), PNG: png}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return TeamIcon{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	// Counting and inserting in one statement is not enough: two uploads at once both count 199 and
	// both insert. The lock (held until the commit) makes the second one count the first.
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext('oute-draw-team-icons'))`); err != nil {
		return TeamIcon{}, err
	}
	tag, err := tx.Exec(ctx, `INSERT INTO team_icons (id, slug, name, hash, png, created_by)
		SELECT $1, $2, $3, $4, $5, $6 WHERE (SELECT count(*) FROM team_icons) < $7`,
		icon.ID, slug, name, icon.Hash, png, userID, MaxTeamIcons)
	var pg *pgconn.PgError
	if errors.As(err, &pg) && pg.Code == "23505" {
		return TeamIcon{}, ErrConflict
	}
	if err != nil {
		return TeamIcon{}, err
	}
	if tag.RowsAffected() == 0 {
		return TeamIcon{}, ErrTooMany
	}
	if err := tx.Commit(ctx); err != nil {
		return TeamIcon{}, err
	}
	return icon, nil
}

func (s *Store) DeleteTeamIcon(ctx context.Context, id string) error {
	tag, err := s.pool.Exec(ctx, `DELETE FROM team_icons WHERE id = $1`, id)
	if err != nil {
		return notFound(err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}
