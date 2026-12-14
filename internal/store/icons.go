package store

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// MaxTeamIcons bounds the team's icon library: the editor loads all of it.
const MaxTeamIcons = 200

// TeamIcon is one uploaded SVG, as cleaned by the server.
type TeamIcon struct {
	ID   string `json:"id"`
	Slug string `json:"slug"`
	Name string `json:"name"`
	SVG  string `json:"svg"`
}

func (s *Store) TeamIcons(ctx context.Context) ([]TeamIcon, error) {
	rows, err := s.pool.Query(ctx, `SELECT id, slug, name, svg FROM team_icons ORDER BY slug`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[TeamIcon])
}

// AddTeamIcon stores an icon. ErrConflict: the slug is taken. ErrTooMany: the library is full.
func (s *Store) AddTeamIcon(ctx context.Context, slug, name, svg, userID string) (TeamIcon, error) {
	icon := TeamIcon{ID: NewID(), Slug: slug, Name: name, SVG: svg}
	tag, err := s.pool.Exec(ctx, `INSERT INTO team_icons (id, slug, name, svg, created_by)
		SELECT $1, $2, $3, $4, $5 WHERE (SELECT count(*) FROM team_icons) < $6`,
		icon.ID, slug, name, svg, userID, MaxTeamIcons)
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
