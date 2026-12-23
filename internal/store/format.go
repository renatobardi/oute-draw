package store

// Elements are stored either in the `.excalidraw` shape (as they were before #13)
// or in the oute model. The API always speaks `.excalidraw` and merge reads either
// shape; this file decides only what is written to disk.
//
// The switch is explicit (`oute-draw -format up`), never on startup: an image from
// before the model cannot read it, so it must not happen while the deploy can still
// fall back to one. `-format down` converts everything back.

import (
	"context"
	"encoding/json"
	"fmt"
	"reflect"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/renatobardi/oute-draw/internal/scene"
)

// formatMarker in schema_migrations says that elements are stored in the model.
const formatMarker = "format/draw-v1"

// formatLock serialises writers against the conversion.
const formatLock = `hashtext('oute-draw-format')`

// writeTx is a transaction that knows how elements are to be written.
type writeTx struct {
	pgx.Tx
	model bool
}

func (s *Store) beginWrite(ctx context.Context) (writeTx, error) {
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return writeTx{}, err
	}
	w := writeTx{Tx: tx}
	// The lock comes first: the marker is read by a later statement, so it is seen
	// as committed by a conversion that was running.
	_, err = tx.Exec(ctx, `SELECT pg_advisory_xact_lock_shared(`+formatLock+`)`)
	if err == nil {
		w.model, err = hasMarker(ctx, tx)
	}
	if err != nil {
		_ = tx.Rollback(ctx)
		return writeTx{}, err
	}
	return w, nil
}

func hasMarker(ctx context.Context, tx pgx.Tx) (bool, error) {
	var ok bool
	err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM schema_migrations WHERE name = $1)`, formatMarker).Scan(&ok)
	return ok, err
}

func (w writeTx) encode(elements []json.RawMessage) ([]byte, error) {
	if w.model {
		return json.Marshal(scene.Stored(elements))
	}
	return json.Marshal(scene.Excalidraw(elements))
}

// decode reads stored elements, in whichever format, as the API serves them. It is
// the one way out of the tables: element types and links stored before the server
// started to check them are filtered here, so there is nothing to migrate.
func decode(raw []byte) ([]json.RawMessage, error) {
	var list []json.RawMessage
	if err := json.Unmarshal(raw, &list); err != nil {
		return nil, err
	}
	return scene.Served(list), nil
}

// Format actions.
const (
	FormatStatus = "status" // says which format is in use
	FormatCheck  = "check"  // converts everything in memory and writes nothing
	FormatUp     = "up"     // converts the stored data to the model
	FormatDown   = "down"   // converts it back to `.excalidraw`
)

// FormatReport is what a format action did, or would do.
type FormatReport struct {
	Model    bool `json:"model"` // the format in use after the action
	Scenes   int  `json:"scenes"`
	Versions int  `json:"versions"`
	Elements int  `json:"elements"`
}

// Format runs one format action in a single transaction. Every element converted is
// checked to convert back to what it was; one that does not aborts the whole action.
func (s *Store) Format(ctx context.Context, action string) (FormatReport, error) {
	var rep FormatReport
	if !slices.Contains([]string{FormatStatus, FormatCheck, FormatUp, FormatDown}, action) {
		return rep, fmt.Errorf("unknown format action %q", action)
	}
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return rep, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	// The stored format is one for the whole database: this command rewrites the drawings of
	// every workspace, whatever workspace the store is in.
	if _, err := tx.Exec(ctx, crossWorkspaces); err != nil {
		return rep, err
	}
	write := action == FormatUp || action == FormatDown
	if write {
		if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(`+formatLock+`)`); err != nil {
			return rep, err
		}
	}
	if rep.Model, err = hasMarker(ctx, tx); err != nil || action == FormatStatus {
		return rep, err
	}
	// check rehearses the conversion the next switch would do.
	toModel := action == FormatUp || (action == FormatCheck && !rep.Model)
	for _, table := range []string{"scenes", "scene_versions"} {
		rows, err := tx.Query(ctx, `SELECT id::text FROM `+table+` ORDER BY id`)
		if err != nil {
			return rep, err
		}
		ids, err := pgx.CollectRows(rows, pgx.RowTo[string])
		if err != nil {
			return rep, err
		}
		for _, id := range ids {
			n, err := formatRow(ctx, tx, table, id, toModel, write)
			if err != nil {
				return rep, fmt.Errorf("%s %s: %w", table, id, err)
			}
			rep.Elements += n
		}
		if table == "scenes" {
			rep.Scenes = len(ids)
		} else {
			rep.Versions = len(ids)
		}
	}
	if !write {
		return rep, nil
	}
	q := `INSERT INTO schema_migrations (name) VALUES ($1) ON CONFLICT DO NOTHING`
	if !toModel {
		q = `DELETE FROM schema_migrations WHERE name = $1`
	}
	if _, err := tx.Exec(ctx, q, formatMarker); err != nil {
		return rep, err
	}
	rep.Model = toModel
	return rep, tx.Commit(ctx)
}

func formatRow(ctx context.Context, tx pgx.Tx, table, id string, toModel, write bool) (int, error) {
	q := `SELECT elements FROM ` + table + ` WHERE id = $1`
	if write {
		q += ` FOR UPDATE`
	}
	var raw []byte
	if err := tx.QueryRow(ctx, q, id).Scan(&raw); err != nil {
		return 0, err
	}
	var list []json.RawMessage
	if err := json.Unmarshal(raw, &list); err != nil {
		return 0, err
	}
	out := make([]json.RawMessage, len(list))
	for i, el := range list {
		to, back := scene.ToModel, scene.ToExcalidraw
		if !toModel {
			to, back = back, to
		}
		out[i] = to(el)
		if !sameJSON(el, out[i]) && !sameJSON(el, back(out[i])) {
			return 0, fmt.Errorf("element %d would not survive the conversion", i)
		}
	}
	if !write {
		return len(list), nil
	}
	b, err := json.Marshal(out)
	if err != nil {
		return 0, err
	}
	_, err = tx.Exec(ctx, `UPDATE `+table+` SET elements = $2 WHERE id = $1`, id, b)
	return len(list), err
}

// sameJSON compares two documents ignoring key order; numbers compare as written.
func sameJSON(a, b []byte) bool {
	parse := func(raw []byte) (any, error) {
		var v any
		d := json.NewDecoder(strings.NewReader(string(raw)))
		d.UseNumber()
		return v, d.Decode(&v)
	}
	va, errA := parse(a)
	vb, errB := parse(b)
	return errA == nil && errB == nil && reflect.DeepEqual(va, vb)
}
