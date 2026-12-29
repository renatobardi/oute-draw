package store

import (
	"context"
	"encoding/json"
	"errors"
	"net/netip"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// AuditEntry is one action to be written to the trail of the workspace of the context.
type AuditEntry struct {
	// ActorID is nil when the account no longer exists.
	ActorID *string
	Action  string
	// TargetKind says what TargetID is of ("scene", "user"…); TargetID may be empty.
	TargetKind string
	TargetID   string
	// Detail is small and holds no name, address, token or content.
	Detail map[string]any
	IP     netip.Addr
}

// AuditEvent is one line of the trail as it is read. The names are the ones of now: who
// deleted their account is GoneName, a target that is gone has no name, and what the platform did is by PlatformName.
type AuditEvent struct {
	ID         string          `json:"id"`
	At         time.Time       `json:"at"`
	Action     string          `json:"action"`
	Actor      string          `json:"actor"`
	ActorEmail string          `json:"actorEmail"`
	TargetKind string          `json:"targetKind"`
	TargetID   string          `json:"targetId"`
	Target     string          `json:"target"`
	Detail     json.RawMessage `json:"detail"`
	IP         string          `json:"ip"`
}

// ErrBadCursor is returned for a cursor this package did not hand out.
var ErrBadCursor = errors.New("bad cursor")

// RecordAudit writes one line to the trail of the workspace of the context.
func (s *Store) RecordAudit(ctx context.Context, e AuditEntry) error {
	detail := e.Detail
	if detail == nil {
		detail = map[string]any{}
	}
	raw, err := json.Marshal(detail)
	if err != nil {
		return err
	}
	_, err = s.db.Exec(ctx, `INSERT INTO audit_events (id, actor_id, action, target_kind, target_id, detail, ip)
		VALUES ($1, $2, $3, $4, nullif($5, '')::uuid, $6, $7)`,
		NewID(), e.ActorID, e.Action, e.TargetKind, e.TargetID, string(raw), inet(e.IP))
	return err
}

// AuditFilter narrows the trail; a zero field narrows nothing.
type AuditFilter struct {
	// Action is the name of one action, and Actor the id of who did it.
	Action, Actor string
	// From is in the period and To is past it.
	From, To time.Time
}

// Listed reports whether the person is an id. It is for what comes from outside: the list
// of actions is of who writes the trail.
func (f AuditFilter) Listed() bool { return f.Actor == "" || isUUID(f.Actor) }

// ListAudit is one page of the trail of the workspace of the context, newest first, and
// the cursor of the next one ("" on the last). The names are looked up for the page only.
func (s *Store) ListAudit(ctx context.Context, cursor string, limit int, f AuditFilter) ([]AuditEvent, string, error) {
	at, id, err := readCursor(cursor)
	if err != nil {
		return nil, "", err
	}
	rows, err := s.db.Query(ctx, `WITH page AS (
			SELECT * FROM audit_events
			WHERE workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
			  AND (created_at, id) < ($1, $2::uuid)
			  AND ($6 = '' OR action = $6)
			  AND ($7 = '' OR actor_id = nullif($7, '')::uuid)
			  AND ($8::timestamptz IS NULL OR created_at >= $8)
			  AND ($9::timestamptz IS NULL OR created_at < $9)
			ORDER BY created_at DESC, id DESC LIMIT $3)
		SELECT p.id, p.created_at, p.action, CASE WHEN p.action LIKE 'platform.%' THEN $5 ELSE coalesce(a.name, $4) END, coalesce(a.email, ''), p.target_kind, coalesce(p.target_id::text, ''),
			coalesce(CASE p.target_kind
				WHEN 'scene' THEN (SELECT title FROM scenes WHERE id = p.target_id)
				WHEN 'collection' THEN (SELECT name FROM collections WHERE id = p.target_id)
				WHEN 'token' THEN (SELECT name FROM api_tokens WHERE id = p.target_id)
				WHEN 'client' THEN (SELECT name FROM oauth_clients WHERE id = p.target_id)
				WHEN 'user' THEN (SELECT name FROM users WHERE id = p.target_id)
			END, ''), p.detail, coalesce(host(p.ip), '')
		FROM page p LEFT JOIN users a ON a.id = p.actor_id ORDER BY p.created_at DESC, p.id DESC`,
		at, id, limit+1, GoneName, PlatformName, f.Action, f.Actor, instant(f.From), instant(f.To))
	if err != nil {
		return nil, "", err
	}
	list, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (AuditEvent, error) {
		var e AuditEvent
		return e, r.Scan(&e.ID, &e.At, &e.Action, &e.Actor, &e.ActorEmail, &e.TargetKind, &e.TargetID, &e.Target, &e.Detail, &e.IP)
	})
	if err != nil {
		return nil, "", err
	}
	if len(list) <= limit {
		return list, "", nil
	}
	last := list[limit-1]
	return list[:limit], strconv.FormatInt(last.At.UnixMicro(), 10) + "_" + last.ID, nil
}

// AuditPerson is somebody with lines in the trail, in the workspace or not any more.
type AuditPerson struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Email string `json:"email"`
}

// AuditPeople is who the trail of the workspace of the context can be narrowed to. The
// platform's lines and those of deleted accounts name nobody.
func (s *Store) AuditPeople(ctx context.Context) ([]AuditPerson, error) {
	rows, err := s.db.Query(ctx, `SELECT u.id, u.name, u.email FROM users u JOIN (
			SELECT DISTINCT actor_id FROM audit_events
			WHERE workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid) a ON a.actor_id = u.id
		ORDER BY u.email`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[AuditPerson])
}

// instant is a time as a parameter of a query: nil when there is none.
func instant(t time.Time) *time.Time {
	if t.IsZero() {
		return nil
	}
	return &t
}

// lastMicros is the end of the year 9999, after everything the trail holds.
const lastMicros = 253402300799999999

func readCursor(cursor string) (time.Time, string, error) {
	if cursor == "" {
		return time.UnixMicro(lastMicros), "ffffffff-ffff-ffff-ffff-ffffffffffff", nil
	}
	micros, id, ok := strings.Cut(cursor, "_")
	n, err := strconv.ParseInt(micros, 10, 64)
	if !ok || err != nil || n < 0 || n > lastMicros || !isUUID(id) {
		return time.Time{}, "", ErrBadCursor
	}
	return time.UnixMicro(n), id, nil
}

// isUUID reports whether s has the form of the ids this app hands out.
func isUUID(s string) bool {
	if len(s) != 36 {
		return false
	}
	for i, c := range s {
		if i == 8 || i == 13 || i == 18 || i == 23 {
			if c != '-' {
				return false
			}
		} else if !strings.ContainsRune("0123456789abcdef", c) {
			return false
		}
	}
	return true
}

func inet(ip netip.Addr) *netip.Addr {
	if !ip.IsValid() {
		return nil
	}
	return &ip
}

// Access is one access to the application: an account, by its key, or a share link, and
// the address it came from. A prefix shorter than one address stands for many of them.
type Access struct {
	AccountKey []byte
	LinkID     string
	IP         netip.Prefix
	At         time.Time
}

// RecordAccess keeps the first access of each account, or link, and address in each hour.
// It belongs to no workspace.
func (s *Store) RecordAccess(ctx context.Context, a Access) error {
	_, err := s.pool.Exec(ctx, `INSERT INTO access_log (hour, account_key, link_id, ip, at)
		VALUES ($1, $2, nullif($3, '')::uuid, $4, $5) ON CONFLICT DO NOTHING`,
		a.At.UTC().Truncate(time.Hour), a.AccountKey, a.LinkID, a.IP, a.At)
	return err
}

// AccessOf lists what is kept of one account, oldest first.
func (s *Store) AccessOf(ctx context.Context, accountKey []byte) ([]Access, error) {
	rows, err := s.pool.Query(ctx, `SELECT account_key, ip, at FROM access_log WHERE account_key = $1 ORDER BY hour, at, ip`, accountKey)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (Access, error) {
		var a Access
		return a, r.Scan(&a.AccountKey, &a.IP, &a.At)
	})
}

// PruneTrails drops the audit trail and the access log older than six months, in every
// workspace. The database refuses to drop anything younger (migration 0025).
func (s *Store) PruneTrails(ctx context.Context) (events, accesses int64, err error) {
	tag, err := s.everyWorkspace().Exec(ctx, `DELETE FROM audit_events WHERE created_at < now() - interval '6 months'`)
	if err != nil {
		return 0, 0, err
	}
	events = tag.RowsAffected()
	tag, err = s.pool.Exec(ctx, `DELETE FROM access_log WHERE at < now() - interval '6 months'`)
	return events, tag.RowsAffected(), err
}
