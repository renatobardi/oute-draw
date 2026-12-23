package store

import (
	"context"
	"encoding/json"
	"errors"
	"maps"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/renatobardi/oute-draw/internal/scene"
)

// Retention is how long is kept what nobody asked to keep. Zero is for ever: nothing here
// is deleted until the deployment says for how long (config.Retention, docs/retencao.md).
type Retention struct {
	// Trash is counted from when the drawing went to the trash.
	Trash time.Duration
	// AutoVersions is for the automatic versions only; one with a name is never deleted.
	AutoVersions time.Duration
	// RevokedLinks is for the memory that a link was revoked. Without it the link still
	// opens nothing; the page only stops saying why.
	RevokedLinks time.Duration
	// UnusedImages is for the images nothing uses any more, counted from the first time the
	// daily job sees them so (PruneFiles; Purge does not look at it).
	UnusedImages time.Duration
}

// Purged says how many rows Purge deleted.
type Purged struct{ Drawings, Versions, Links int64 }

// purgeBatch bounds one statement: the first run may find years of rows.
const purgeBatch = 200

// Purge deletes, in every workspace, what is past its retention. What it deletes is gone for
// good. A drawing restored while it runs stays: the row is looked at again under its lock.
func (s *Store) Purge(ctx context.Context, keep Retention) (Purged, error) {
	var p Purged
	all := s.everyWorkspace()
	for _, job := range []struct {
		keep time.Duration
		n    *int64
		sql  string
	}{
		{keep.Trash, &p.Drawings, `DELETE FROM scenes WHERE id IN (SELECT id FROM scenes
			WHERE deleted_at <= now() - make_interval(secs => $1) ORDER BY deleted_at LIMIT $2 FOR UPDATE SKIP LOCKED)`},
		{keep.AutoVersions, &p.Versions, `DELETE FROM scene_versions WHERE id IN (SELECT id FROM scene_versions
			WHERE auto AND created_at <= now() - make_interval(secs => $1) LIMIT $2 FOR UPDATE SKIP LOCKED)`},
		{keep.RevokedLinks, &p.Links, `DELETE FROM revoked_links WHERE token_hash IN (SELECT token_hash FROM revoked_links
			WHERE revoked_at <= now() - make_interval(secs => $1) LIMIT $2 FOR UPDATE SKIP LOCKED)`},
	} {
		if job.keep <= 0 {
			continue
		}
		for {
			tag, err := all.Exec(ctx, job.sql, job.keep.Seconds(), purgeBatch)
			if err != nil {
				return p, err
			}
			*job.n += tag.RowsAffected()
			if tag.RowsAffected() == 0 {
				break
			}
		}
	}
	return p, nil
}

// useFiles says that a drawing uses these images from now on: the daily job starts counting
// again if it had seen them unused. It returns the ones that are not stored. The caller holds
// the lock of the drawing, so PruneFiles is not removing one meanwhile.
func useFiles(ctx context.Context, tx pgx.Tx, sceneID string, used map[string]bool) (missing []string, err error) {
	if len(used) == 0 {
		return nil, nil
	}
	ids := slices.Sorted(maps.Keys(used))
	if _, err := tx.Exec(ctx, `UPDATE scene_files SET unused_since = NULL
		WHERE scene_id = $1 AND file_id = ANY($2) AND unused_since IS NOT NULL`, sceneID, ids); err != nil {
		return nil, err
	}
	rows, err := tx.Query(ctx, `SELECT id FROM unnest($2::text[]) AS id
		WHERE NOT EXISTS (SELECT 1 FROM scene_files WHERE scene_id = $1 AND file_id = id)`, sceneID, ids)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

// PrunedFiles says what PruneFiles removed.
type PrunedFiles struct{ Files, Bytes int64 }

// PruneFiles removes, in every workspace, the images that no element of their drawing and no
// version of its history has used for longer than keep. One seen without use is only marked;
// it goes when a later run finds it still unused after keep, so there is that long to undo a
// deletion, and an image that arrived before its element is never taken for unused. Using it
// again undoes the mark (useFiles). A drawing that fails does not stop the others.
func (s *Store) PruneFiles(ctx context.Context, keep time.Duration) (PrunedFiles, error) {
	var out PrunedFiles
	all := s.everyWorkspace()
	rows, err := all.Query(ctx, `SELECT DISTINCT scene_id::text FROM scene_files`)
	if err != nil {
		return out, err
	}
	scenes, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return out, err
	}
	var failed error
	for _, id := range scenes {
		if err := all.pruneSceneFiles(ctx, id, keep, &out); err != nil {
			if ctx.Err() != nil {
				return out, err
			}
			failed = errors.Join(failed, err)
		}
	}
	return out, failed
}

func (d db) pruneSceneFiles(ctx context.Context, sceneID string, keep time.Duration, out *PrunedFiles) error {
	rows, err := d.Query(ctx, `SELECT file_id FROM scene_files WHERE scene_id = $1`, sceneID)
	if err != nil {
		return err
	}
	stored, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return err
	}
	unused := map[string]bool{}
	for _, id := range stored {
		unused[id] = true
	}
	// The drawing first, then its history, one version in memory at a time and only while
	// something is still without use. Nothing is locked: whatever starts using an image
	// after this read undoes its mark, and only a mark older than keep is acted on below.
	rows, err = d.Query(ctx, `SELECT elements FROM scenes WHERE id = $1`, sceneID)
	if err == nil {
		err = dropUsed(rows, unused)
	}
	if err == nil && len(unused) > 0 {
		if rows, err = d.Query(ctx, `SELECT elements FROM scene_versions WHERE scene_id = $1 ORDER BY created_at DESC`, sceneID); err == nil {
			err = dropUsed(rows, unused)
		}
	}
	if err != nil {
		return err
	}
	ids := slices.Sorted(maps.Keys(unused))
	for more := true; more; {
		if more, err = d.pruneBatch(ctx, sceneID, stored, ids, keep, out); err != nil {
			return err
		}
	}
	return nil
}

// pruneBatch removes up to purgeBatch of the unused images whose mark is older than keep, and
// after the last ones updates the marks of the others. The count of the workspace is one row,
// updated for each image: many in one transaction would hold it, and everybody's uploads, for
// long.
func (d db) pruneBatch(ctx context.Context, sceneID string, stored, unused []string, keep time.Duration, out *PrunedFiles) (more bool, err error) {
	tx, err := d.Begin(ctx)
	if err != nil {
		return false, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	// The lock of whoever saves (SaveContent): before this, the save has undone the mark;
	// after it, the save finds the image gone and says so (MissingFiles).
	if _, err := tx.Exec(ctx, `SELECT 1 FROM scenes WHERE id = $1 FOR NO KEY UPDATE`, sceneID); err != nil {
		return false, err
	}
	const due = `scene_id = $1 AND file_id = ANY($2) AND unused_since <= now() - make_interval(secs => $3)`
	var n, size int64
	if err := tx.QueryRow(ctx, `WITH gone AS (DELETE FROM scene_files WHERE `+due+`
			AND file_id IN (SELECT file_id FROM scene_files WHERE `+due+` LIMIT $4) RETURNING octet_length(data) AS size)
		SELECT count(*), coalesce(sum(size), 0) FROM gone`, sceneID, unused, keep.Seconds(), purgeBatch).Scan(&n, &size); err != nil {
		return false, err
	}
	if n == 0 {
		// Marked only when the mark changes: a daily run over what is as it was writes nothing.
		if _, err := tx.Exec(ctx, `UPDATE scene_files SET unused_since = CASE WHEN file_id = ANY($2) THEN now() END
			WHERE scene_id = $1 AND file_id = ANY($3) AND (unused_since IS NULL) = (file_id = ANY($2))`, sceneID, unused, stored); err != nil {
			return false, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return false, err
	}
	out.Files, out.Bytes = out.Files+n, out.Bytes+size
	return n > 0, nil
}

// dropUsed takes out of unused the images that the element lists in rows use.
func dropUsed(rows pgx.Rows, unused map[string]bool) error {
	defer rows.Close()
	for len(unused) > 0 && rows.Next() {
		var raw []byte
		if err := rows.Scan(&raw); err != nil {
			return err
		}
		var list []json.RawMessage
		if err := json.Unmarshal(raw, &list); err != nil {
			return err
		}
		for id := range scene.LiveFiles(list) {
			delete(unused, id)
		}
	}
	return rows.Err()
}
