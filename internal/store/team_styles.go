package store

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// MaxTeamStyles is how many styles a workspace keeps.
const MaxTeamStyles = 20

// ErrDefaultStyle is the refusal to delete the default style: there is always one.
var ErrDefaultStyle = errors.New("the default style cannot be deleted")

// StyleEntry is one style of the workspace's list: its name, whether it is the default, the style
// itself and how many live drawings pick it (the ones that follow the default are not counted).
type StyleEntry struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	Default   bool      `json:"default"`
	Style     TeamStyle `json:"style"`
	Scenes    int       `json:"scenes"`
	UpdatedAt time.Time `json:"updatedAt"`
}

// readStyle turns the stored JSON into a style. A row nobody can read must not break every drawing:
// the built-in style stands in, under the name of the row.
func readStyle(raw []byte, name string) TeamStyle {
	var t TeamStyle
	if err := json.Unmarshal(raw, &t); err != nil || t.Validate() != nil {
		t = DefaultTeamStyle()
		t.Name = name
	}
	return t
}

// ensureDefaultStyle makes sure the workspace has a default style. A workspace that never saved one
// starts with the built-in "Padrão do Draw", written on the first use of the list. Two requests at once
// both try; the unique index on the default lets one win.
func (s *Store) ensureDefaultStyle(ctx context.Context, tx pgx.Tx) error {
	raw, err := json.Marshal(DefaultTeamStyle())
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `INSERT INTO team_styles (id, name, style, is_default)
		SELECT $1, $2, $3, true WHERE NOT EXISTS (SELECT 1 FROM team_styles WHERE is_default)
		ON CONFLICT DO NOTHING`, NewID(), DefaultStyleName, raw)
	return err
}

// ListTeamStyles is the workspace's styles, the default first, then by name.
func (s *Store) ListTeamStyles(ctx context.Context) ([]StyleEntry, error) {
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if err := s.ensureDefaultStyle(ctx, tx); err != nil {
		return nil, err
	}
	rows, err := tx.Query(ctx, `SELECT t.id, t.name, t.is_default, t.style, t.updated_at,
			(SELECT count(*) FROM scenes s WHERE s.style_id = t.id AND s.deleted_at IS NULL)
		FROM team_styles t ORDER BY t.is_default DESC, lower(t.name), t.id`)
	if err != nil {
		return nil, err
	}
	out, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (StyleEntry, error) {
		var e StyleEntry
		var raw []byte
		err := r.Scan(&e.ID, &e.Name, &e.Default, &raw, &e.UpdatedAt, &e.Scenes)
		e.Style = readStyle(raw, e.Name)
		return e, err
	})
	if err != nil {
		return nil, err
	}
	return out, tx.Commit(ctx)
}

func uniqueViolation(err error) bool {
	var pg *pgconn.PgError
	return errors.As(err, &pg) && pg.Code == "23505"
}

// CreateTeamStyle adds a style (never the default: that is a choice of its own). ErrConflict: the name is
// taken. ErrTooMany: the list is full.
func (s *Store) CreateTeamStyle(ctx context.Context, t TeamStyle, userID string) (StyleEntry, error) {
	raw, err := json.Marshal(t)
	if err != nil {
		return StyleEntry{}, err
	}
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return StyleEntry{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	// Counting and inserting are two steps; the lock (held until the commit) makes a second request wait.
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext('oute-draw-team-styles:' || current_setting('app.workspace_id', true)))`); err != nil {
		return StyleEntry{}, err
	}
	if err := s.ensureDefaultStyle(ctx, tx); err != nil {
		return StyleEntry{}, err
	}
	e := StyleEntry{ID: NewID(), Name: t.Name, Style: t}
	tag, err := tx.Exec(ctx, `INSERT INTO team_styles (id, name, style, created_by)
		SELECT $1, $2, $3, $4 WHERE (SELECT count(*) FROM team_styles) < $5`, e.ID, t.Name, raw, nilIfEmpty(userID), MaxTeamStyles)
	if uniqueViolation(err) {
		return StyleEntry{}, ErrConflict
	}
	if err != nil {
		return StyleEntry{}, err
	}
	if tag.RowsAffected() == 0 {
		return StyleEntry{}, ErrTooMany
	}
	if err := tx.QueryRow(ctx, `SELECT updated_at FROM team_styles WHERE id = $1`, e.ID).Scan(&e.UpdatedAt); err != nil {
		return StyleEntry{}, err
	}
	return e, tx.Commit(ctx)
}

func nilIfEmpty(s string) any {
	if s == "" {
		return nil
	}
	return s
}

// mirrorLegacyStyle keeps team_style.style, the column the previous binary reads, equal to the default.
func mirrorLegacyStyle(ctx context.Context, tx pgx.Tx, raw []byte, userID string) error {
	_, err := tx.Exec(ctx, `INSERT INTO team_style (style, updated_by) VALUES ($1, $2)
		ON CONFLICT (workspace_id) DO UPDATE SET style = EXCLUDED.style, updated_by = EXCLUDED.updated_by, updated_at = now()`, raw, nilIfEmpty(userID))
	return err
}

// UpdateTeamStyle replaces a style by its id. ErrNotFound: no such style here. ErrConflict: the name is taken.
func (s *Store) UpdateTeamStyle(ctx context.Context, id string, t TeamStyle, userID string) error {
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if err := s.updateStyleIn(ctx, tx, id, t, userID); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// updateStyleIn is UpdateTeamStyle inside a transaction of the caller.
func (s *Store) updateStyleIn(ctx context.Context, tx pgx.Tx, id string, t TeamStyle, userID string) error {
	raw, err := json.Marshal(t)
	if err != nil {
		return err
	}
	var isDefault bool
	err = tx.QueryRow(ctx, `UPDATE team_styles SET name = $2, style = $3, updated_at = now() WHERE id = $1 RETURNING is_default`, id, t.Name, raw).Scan(&isDefault)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	if uniqueViolation(err) {
		return ErrConflict
	}
	if err != nil {
		return notFound(err)
	}
	if isDefault {
		return mirrorLegacyStyle(ctx, tx, raw, userID)
	}
	return nil
}

// SetDefaultTeamStyle makes a style the default: the drawings that follow the default pick it up, and
// drawings that chose a style keep it. ErrNotFound: no such style here.
func (s *Store) SetDefaultTeamStyle(ctx context.Context, id, userID string) error {
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var raw []byte
	if err := tx.QueryRow(ctx, `SELECT style FROM team_styles WHERE id = $1 FOR UPDATE`, id).Scan(&raw); err != nil {
		return notFound(err)
	}
	// Two statements: the unique index on the default is checked row by row.
	if _, err := tx.Exec(ctx, `UPDATE team_styles SET is_default = false WHERE is_default AND id <> $1`, id); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `UPDATE team_styles SET is_default = true, updated_at = now() WHERE id = $1 AND NOT is_default`, id); err != nil {
		return err
	}
	if err := mirrorLegacyStyle(ctx, tx, raw, userID); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// DeleteTeamStyle removes a style and says how many drawings used it: they go back to following the
// default (the foreign key clears their choice), and their content is not touched. ErrDefaultStyle: the
// default stays. ErrNotFound: no such style here.
func (s *Store) DeleteTeamStyle(ctx context.Context, id string) (int, error) {
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var isDefault bool
	var used int
	err = tx.QueryRow(ctx, `SELECT is_default, (SELECT count(*) FROM scenes s WHERE s.style_id = t.id AND s.deleted_at IS NULL) FROM team_styles t WHERE t.id = $1 FOR UPDATE`, id).Scan(&isDefault, &used)
	if err != nil {
		return 0, notFound(err)
	}
	if isDefault {
		return 0, ErrDefaultStyle
	}
	if _, err := tx.Exec(ctx, `DELETE FROM team_styles WHERE id = $1`, id); err != nil {
		return 0, err
	}
	return used, tx.Commit(ctx)
}
