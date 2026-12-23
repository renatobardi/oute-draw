package store

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

// ErrNoWorkspace is returned by a store that should be inside a workspace and is not.
var ErrNoWorkspace = errors.New("store: no workspace")

// declare tells the database which workspace the transaction works in. The setting is
// local to the transaction (the third argument), so it ends with it: a connection goes
// back to the pool carrying no workspace, and the next request cannot inherit this one.
// Row-level security reads it (#275): a statement that declared none sees no row.
const declare = `SELECT set_config('app.workspace_id', $1, true)`

// crossWorkspaces opens, for the transaction that runs it, the rows of every workspace
// (migration 0014). Only what crosses workspaces by definition may send it; a test keeps
// the list of who does.
const crossWorkspaces = `SELECT set_config('app.cross_workspace', 'on', true)`

// db is what the store sends statements through: the pool itself, or the pool inside one
// workspace. The methods are the ones the store used on the pool, so a query reads the same
// in both.
type db struct {
	pool *pgxpool.Pool
	// ws is the workspace every statement declares; empty means none (the store before In).
	ws string
	// every opens the rows of every workspace instead (everyWorkspace).
	every bool
}

type workspaceKey struct{}

// WithWorkspace returns a context whose statements run inside the workspace: the store
// reads it on every call. It is how a request says which workspace it is about, once,
// where the server has checked that the asker belongs to it.
func WithWorkspace(ctx context.Context, workspaceID string) context.Context {
	return context.WithValue(ctx, workspaceKey{}, workspaceID)
}

// WorkspaceOf is the workspace WithWorkspace put in the context; empty when none.
func WorkspaceOf(ctx context.Context) string {
	id, _ := ctx.Value(workspaceKey{}).(string)
	return id
}

// at is the door as this call sees it: a store put inside a workspace by In stays there;
// otherwise the workspace is the one of the context. With neither, nothing is declared,
// and the policy of the database shows no row.
func (d db) at(ctx context.Context) db {
	if !d.every && d.ws == "" {
		d.ws = WorkspaceOf(ctx)
	}
	return d
}

// bare reports whether statements go as they are, declaring nothing.
func (d db) bare() bool { return d.ws == "" && !d.every }

// head is the statement that goes before each one, with its arguments.
func (d db) head() (string, []any) {
	if d.every {
		return crossWorkspaces, nil
	}
	return declare, []any{d.ws}
}

// Exec runs one statement. Inside a workspace it goes in one batch with the declaration:
// pgx sends a batch as one implicit transaction, so the two share it and cost one trip.
func (d db) Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	d = d.at(ctx)
	if d.bare() {
		return d.pool.Exec(ctx, sql, args...)
	}
	b := &pgx.Batch{}
	head, args0 := d.head()
	b.Queue(head, args0...)
	b.Queue(sql, args...)
	res := d.pool.SendBatch(ctx, b)
	if _, err := res.Exec(); err != nil {
		_ = res.Close()
		return pgconn.CommandTag{}, err
	}
	tag, err := res.Exec()
	if cerr := res.Close(); err == nil {
		err = cerr
	}
	return tag, err
}

// Query runs one query. The rows keep the batch (and its connection) until they are
// closed or read to the end, as rows of the pool keep theirs.
func (d db) Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error) {
	d = d.at(ctx)
	if d.bare() {
		return d.pool.Query(ctx, sql, args...)
	}
	b := &pgx.Batch{}
	head, args0 := d.head()
	b.Queue(head, args0...)
	b.Queue(sql, args...)
	res := d.pool.SendBatch(ctx, b)
	if _, err := res.Exec(); err != nil {
		_ = res.Close()
		return nil, err
	}
	rows, err := res.Query()
	if err != nil {
		_ = res.Close()
		return nil, err
	}
	return &batchRows{Rows: rows, res: res}, nil
}

// QueryRow runs a query of one row. Like the pool's, it does nothing until Scan.
func (d db) QueryRow(ctx context.Context, sql string, args ...any) pgx.Row {
	d = d.at(ctx)
	if d.bare() {
		return d.pool.QueryRow(ctx, sql, args...)
	}
	return batchRow{d: d, ctx: ctx, sql: sql, args: args}
}

// Begin opens a transaction that has already declared the workspace.
func (d db) Begin(ctx context.Context) (pgx.Tx, error) {
	d = d.at(ctx)
	tx, err := d.pool.Begin(ctx)
	if err != nil || d.bare() {
		return tx, err
	}
	head, args := d.head()
	if _, err := tx.Exec(ctx, head, args...); err != nil {
		_ = tx.Rollback(ctx)
		return nil, err
	}
	return tx, nil
}

// batchRows are the rows of the second statement of a batch. Ending them ends the batch,
// which is what gives the connection back.
type batchRows struct {
	pgx.Rows
	res  pgx.BatchResults
	done bool
	err  error
}

func (r *batchRows) finish() {
	if r.done {
		return
	}
	r.done = true
	r.Rows.Close()
	r.err = r.res.Close()
}

func (r *batchRows) Close() { r.finish() }

func (r *batchRows) Next() bool {
	if r.done {
		return false
	}
	if r.Rows.Next() {
		return true
	}
	r.finish()
	return false
}

func (r *batchRows) Err() error {
	if err := r.Rows.Err(); err != nil {
		return err
	}
	return r.err
}

type batchRow struct {
	d    db
	ctx  context.Context
	sql  string
	args []any
}

func (r batchRow) Scan(dest ...any) error {
	b := &pgx.Batch{}
	head, args0 := r.d.head()
	b.Queue(head, args0...)
	b.Queue(r.sql, r.args...)
	res := r.d.pool.SendBatch(r.ctx, b)
	if _, err := res.Exec(); err != nil {
		_ = res.Close()
		return err
	}
	err := res.QueryRow().Scan(dest...)
	if cerr := res.Close(); err == nil {
		err = cerr
	}
	return err
}

// everyWorkspace is the door of the few statements that cross workspaces by definition:
// finding the workspace a token belongs to, and the jobs that serve all of them. A test
// keeps the list of who uses it (TestWhoCrossesWorkspaces).
func (s *Store) everyWorkspace() db { return db{pool: s.pool, every: true} }

// In returns the same store working inside one workspace: every statement it sends
// declares that workspace first. The pool is shared, and closing either closes both.
func (s *Store) In(workspaceID string) *Store {
	return &Store{pool: s.pool, db: db{pool: s.pool, ws: workspaceID}, box: s.box}
}

// Workspace is the workspace this store works in; empty before In.
func (s *Store) Workspace() string { return s.db.ws }

// FirstWorkspace is the workspace the data from before workspaces belongs to (migration
// 0013). Until each request says its own (#276), it is the one the whole app works in.
func (s *Store) FirstWorkspace(ctx context.Context) (string, error) {
	var id string
	err := s.pool.QueryRow(ctx, `SELECT id FROM workspaces ORDER BY created_at, id LIMIT 1`).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNoWorkspace
	}
	return id, err
}
