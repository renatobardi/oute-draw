package store

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
)

// MaxDocumentBytes caps the stored document of one scene.
const MaxDocumentBytes = 16 << 20

// ErrTooLarge is returned when a document would pass MaxDocumentBytes.
var ErrTooLarge = errors.New("too large")

// Document is the log of updates that make up a scene's document, oldest first.
type Document struct {
	// Updates travel as base64 in JSON.
	Updates [][]byte `json:"updates"`
	// Last identifies the newest update; compaction refers to it.
	Last int64 `json:"last"`
}

func (s *Store) GetDocument(ctx context.Context, sceneID string) (Document, error) {
	d := Document{Updates: [][]byte{}}
	var exists bool
	if err := s.db.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM scenes WHERE id = $1)`, sceneID).Scan(&exists); err != nil {
		return d, notFound(err)
	}
	if !exists {
		return d, ErrNotFound
	}
	rows, err := s.db.Query(ctx, `SELECT id, data FROM scene_doc_updates WHERE scene_id = $1 ORDER BY id`, sceneID)
	if err != nil {
		return d, err
	}
	var data []byte
	_, err = pgx.ForEachRow(rows, []any{&d.Last, &data}, func() error {
		d.Updates = append(d.Updates, append([]byte(nil), data...))
		return nil
	})
	return d, err
}

// DocumentSize is how many bytes the scene's document holds, without reading them, and what
// Last would be. Both are 0 for a scene without a document.
func (s *Store) DocumentSize(ctx context.Context, sceneID string) (size, last int64, err error) {
	err = s.db.QueryRow(ctx, `SELECT coalesce(sum(length(data)), 0), coalesce(max(id), 0) FROM scene_doc_updates WHERE scene_id = $1`, sceneID).Scan(&size, &last)
	return size, last, notFound(err)
}

// lockDocument serialises the writers of one document. Ids are then handed out in
// commit order, so whoever read up to an id has seen every update before it. A scene in
// the trash is read-only.
func lockDocument(ctx context.Context, tx pgx.Tx, sceneID string) error {
	var one int
	return notFound(tx.QueryRow(ctx, `SELECT 1 FROM scenes WHERE id = $1 AND deleted_at IS NULL FOR NO KEY UPDATE`, sceneID).Scan(&one))
}

// insertUpdate returns the id of the update, which is the Last of the document from then on.
func insertUpdate(ctx context.Context, tx pgx.Tx, sceneID string, data []byte) (id int64, err error) {
	var size int64
	if err := tx.QueryRow(ctx, `SELECT coalesce(sum(length(data)), 0) FROM scene_doc_updates WHERE scene_id = $1`, sceneID).Scan(&size); err != nil {
		return 0, err
	}
	if size+int64(len(data)) > MaxDocumentBytes {
		return 0, ErrTooLarge
	}
	err = tx.QueryRow(ctx, `INSERT INTO scene_doc_updates (scene_id, data) VALUES ($1, $2) RETURNING id`, sceneID, data).Scan(&id)
	return id, err
}

// AppendDocument adds one update to the scene's document.
func (s *Store) AppendDocument(ctx context.Context, sceneID string, data []byte) error {
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if err := lockDocument(ctx, tx, sceneID); err != nil {
		return err
	}
	if _, err := insertUpdate(ctx, tx, sceneID, data); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `UPDATE scenes SET updated_at = now() WHERE id = $1`, sceneID); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// CompactDocument replaces every update up to `last` by one that holds the same. When
// `last` is gone somebody else compacted meanwhile: ErrConflict, and nothing changes.
func (s *Store) CompactDocument(ctx context.Context, sceneID string, last int64, data []byte) error {
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if err := lockDocument(ctx, tx, sceneID); err != nil {
		return err
	}
	var current bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM scene_doc_updates WHERE scene_id = $1 AND id = $2)`, sceneID, last).Scan(&current); err != nil {
		return err
	}
	if !current {
		return ErrConflict
	}
	if _, err := tx.Exec(ctx, `DELETE FROM scene_doc_updates WHERE scene_id = $1 AND id <= $2`, sceneID, last); err != nil {
		return err
	}
	if _, err := insertUpdate(ctx, tx, sceneID, data); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

const (
	// compactRecords and compactBytes are when WriteDocument leaves one record in place of
	// them all, the new one counted: agents may write to a document nobody opens, and it is
	// the editor of whoever opens it that compacts otherwise.
	compactRecords = 100
	compactBytes   = 768 << 10
)

// DocumentWrite is a change made from a document as it was read.
type DocumentWrite struct {
	// Last is the Document.Last it was made from.
	Last int64
	// Update is the change; empty when there is none to make.
	Update []byte
	// State is the whole document after Update, in one record. Nil when it does not hold all
	// that is stored (a damaged record): then nothing is ever put in its place.
	State []byte
	// MaxBytes is the most the document may hold after it: over it, ErrTooLarge.
	MaxBytes int64
}

// WriteDocument makes the change if the document is still the one it was made from, and
// returns the new Last. If anybody wrote meanwhile, or compacted, it is ErrConflict and
// nothing changes. An empty Update writes nothing and returns the same Last.
func (s *Store) WriteDocument(ctx context.Context, sceneID string, w DocumentWrite) (last int64, err error) {
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if err := lockDocument(ctx, tx, sceneID); err != nil {
		return 0, err
	}
	var records, size int64
	if err := tx.QueryRow(ctx, `SELECT coalesce(max(id), 0), count(*), coalesce(sum(length(data)), 0) FROM scene_doc_updates WHERE scene_id = $1`, sceneID).Scan(&last, &records, &size); err != nil {
		return 0, err
	}
	if last != w.Last {
		return 0, ErrConflict
	}
	if len(w.Update) == 0 {
		return last, nil
	}
	records, size = records+1, size+int64(len(w.Update))
	data := w.Update
	if w.State != nil && (records >= compactRecords || size > compactBytes) {
		if _, err := tx.Exec(ctx, `DELETE FROM scene_doc_updates WHERE scene_id = $1`, sceneID); err != nil {
			return 0, err
		}
		data, size = w.State, int64(len(w.State))
	}
	if size > w.MaxBytes {
		return 0, ErrTooLarge
	}
	if last, err = insertUpdate(ctx, tx, sceneID, data); err != nil {
		return 0, err
	}
	if _, err := tx.Exec(ctx, `UPDATE scenes SET updated_at = now() WHERE id = $1`, sceneID); err != nil {
		return 0, err
	}
	return last, tx.Commit(ctx)
}
