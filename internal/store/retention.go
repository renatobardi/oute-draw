package store

import (
	"context"
	"time"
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
