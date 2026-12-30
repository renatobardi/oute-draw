package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/renatobardi/oute-draw/internal/scene"
)

// autoVersionEvery is the minimum gap between two automatic history snapshots of
// one scene; autoVersionKeep caps how many automatic ones are kept.
const (
	autoVersionEvery = 10 * time.Minute
	autoVersionKeep  = 100
)

type SceneMeta struct {
	ID           string  `json:"id"`
	Title        string  `json:"title"`
	CollectionID *string `json:"collectionId"`
	// StyleID is the style of the team the drawing picked; nil = it follows the workspace's default.
	StyleID      *string    `json:"styleId"`
	OwnerName    string     `json:"ownerName"`
	Version      int64      `json:"version"`
	HasThumbnail bool       `json:"hasThumbnail"`
	CreatedAt    time.Time  `json:"createdAt"`
	UpdatedAt    time.Time  `json:"updatedAt"`
	DeletedAt    *time.Time `json:"deletedAt"`
}

type Scene struct {
	SceneMeta
	Elements   []json.RawMessage `json:"elements"`
	AppState   json.RawMessage   `json:"appState"`
	SlideOrder json.RawMessage   `json:"slideOrder"`
	FileIDs    []string          `json:"fileIds"`
}

const sceneMetaCols = `s.id, s.title, s.collection_id, s.style_id, coalesce(nullif(u.name, ''), u.email, ''), s.version,
	s.thumbnail IS NOT NULL, s.created_at, s.updated_at, s.deleted_at`

func scanMeta(r pgx.Row, m *SceneMeta, extra ...any) error {
	dest := append([]any{&m.ID, &m.Title, &m.CollectionID, &m.StyleID, &m.OwnerName, &m.Version,
		&m.HasThumbnail, &m.CreatedAt, &m.UpdatedAt, &m.DeletedAt}, extra...)
	return r.Scan(dest...)
}

type SceneFilter struct {
	// Collection: "" = every collection, "none" = scenes outside any, else an id.
	Collection string
	Query      string
	Trash      bool
	// Owner is the id of who made the drawing; "" = anybody.
	Owner string
	// Sort is one of the keys of sceneOrders; "" = by last change.
	Sort string
}

// titleKey orders titles without case and without accents. What is taken out is the whole
// block of combining marks, the same as the search of the browser
// (web/src/pages/workspace/search.ts). The comparison is by code point (COLLATE "C"), the
// same in any database; lower follows the locale of the database, and in one with the
// locale "C" the case of a letter outside ASCII still counts.
const titleKey = `lower(regexp_replace(normalize(s.title, NFD), '[\u0300-\u036f]', '', 'g')) COLLATE "C"`

// sceneOrders is the closed list of the orders of a list of drawings (#497): what the
// database sorts by before the ceiling of 500.
var sceneOrders = map[string]string{
	"":            `s.updated_at DESC`,
	"updated":     `s.updated_at DESC`,
	"name":        titleKey + `, s.title COLLATE "C", s.id`,
	"name-desc":   titleKey + ` DESC, s.title COLLATE "C" DESC, s.id DESC`,
	"created":     `s.created_at DESC, s.id DESC`,
	"created-asc": `s.created_at, s.id`,
}

// Listed reports whether the order, who made it and the collection are each a value a list
// takes. It is for what comes from outside: ListScenes does not check.
func (f SceneFilter) Listed() bool {
	_, sorted := sceneOrders[f.Sort]
	return sorted && (f.Owner == "" || isUUID(f.Owner)) && (f.Collection == "" || f.Collection == "none" || isUUID(f.Collection))
}

func (s *Store) ListScenes(ctx context.Context, f SceneFilter) ([]SceneMeta, error) {
	q := `SELECT ` + sceneMetaCols + ` FROM scenes s LEFT JOIN users u ON u.id = s.owner_id
		WHERE (s.deleted_at IS NOT NULL) = $1
		  AND ($2 = '' OR ($2 = 'none' AND s.collection_id IS NULL) OR s.collection_id::text = $2)
		  AND ($3 = '' OR s.title ILIKE '%' || $3 || '%' OR s.text_content ILIKE '%' || $3 || '%')
		  AND ($4 = '' OR s.owner_id::text = $4)
		ORDER BY ` + sceneOrders[f.Sort] + ` LIMIT 500`
	rows, err := s.db.Query(ctx, q, f.Trash, f.Collection, likeEscape(f.Query), f.Owner)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (SceneMeta, error) {
		var m SceneMeta
		return m, scanMeta(r, &m)
	})
}

// likeEscape is a search as LIKE takes it: its own signs as plain text, and without NUL,
// which Postgres keeps in no text and answers with an error.
func likeEscape(s string) string {
	out := make([]rune, 0, len(s))
	for _, r := range s {
		if r == 0 {
			continue
		}
		if r == '%' || r == '_' || r == '\\' {
			out = append(out, '\\')
		}
		out = append(out, r)
	}
	return string(out)
}

type NewScene struct {
	Title        string
	CollectionID *string
	OwnerID      string
	Elements     []json.RawMessage
	AppState     json.RawMessage
	Files        []SceneFile
}

// SceneFile is an image stored with a scene.
type SceneFile struct {
	ID       string
	MimeType string
	Data     []byte
}

func putFiles(ctx context.Context, tx pgx.Tx, sceneID string, files []SceneFile) error {
	for _, f := range files {
		if _, err := tx.Exec(ctx, `INSERT INTO scene_files (scene_id, file_id, mime_type, data) VALUES ($1, $2, $3, $4)
			ON CONFLICT (scene_id, file_id) DO NOTHING`, sceneID, f.ID, f.MimeType, f.Data); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) CreateScene(ctx context.Context, n NewScene) (string, error) {
	id := NewID()
	if n.Elements == nil {
		n.Elements = []json.RawMessage{}
	}
	if len(n.AppState) == 0 {
		n.AppState = json.RawMessage(`{}`)
	}
	if err := errors.Join(scene.CheckNew(n.Elements), scene.CheckAppState(n.AppState)); err != nil {
		return "", fmt.Errorf("%w: %w", ErrInvalidContent, err)
	}
	// The slide positions of a `.draw` are read before the elements are made canonical.
	order, err := json.Marshal(scene.SlideOrder(n.Elements))
	if err != nil {
		return "", err
	}
	// A file from another tool may bring element types the app does not draw: they
	// are left out, as in a save, and the rest of the drawing is created.
	n.Elements, _, _ = scene.Safe(n.Elements)
	n.Elements = scene.Canonical(n.Elements)
	tx, err := s.beginWrite(ctx)
	if err != nil {
		return "", err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	els, err := tx.encode(n.Elements)
	if err != nil {
		return "", err
	}
	_, err = tx.Exec(ctx, `INSERT INTO scenes (id, title, collection_id, owner_id, elements, app_state, slide_order, text_content)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
		id, n.Title, n.CollectionID, n.OwnerID, els, n.AppState, order, scene.Text(n.Elements))
	if err != nil {
		return "", notFound(err)
	}
	if err := putFiles(ctx, tx, id, n.Files); err != nil {
		return "", err
	}
	return id, tx.Commit(ctx)
}

func (s *Store) GetScene(ctx context.Context, id string) (Scene, error) {
	var sc Scene
	var els json.RawMessage
	err := scanMeta(s.db.QueryRow(ctx, `SELECT `+sceneMetaCols+`, s.elements, s.app_state, s.slide_order
		FROM scenes s LEFT JOIN users u ON u.id = s.owner_id WHERE s.id = $1`, id),
		&sc.SceneMeta, &els, &sc.AppState, &sc.SlideOrder)
	if err != nil {
		return sc, notFound(err)
	}
	if sc.Elements, err = decode(els); err != nil {
		return sc, err
	}
	rows, err := s.db.Query(ctx, `SELECT file_id FROM scene_files WHERE scene_id = $1`, id)
	if err != nil {
		return sc, err
	}
	sc.FileIDs, err = pgx.CollectRows(rows, pgx.RowTo[string])
	if sc.FileIDs == nil {
		sc.FileIDs = []string{}
	}
	return sc, err
}

type SceneMetaPatch struct {
	Title *string
	// SetCollection distinguishes "leave as is" from "move out of any collection".
	SetCollection bool
	CollectionID  *string
	// SetStyle distinguishes "leave as is" from "follow the default style" (StyleID nil).
	SetStyle   bool
	StyleID    *string
	SlideOrder json.RawMessage
	// Version, when set, is the version the caller read: the change is refused with
	// ErrConflict if the drawing's content changed since.
	Version *int64
}

func (s *Store) UpdateSceneMeta(ctx context.Context, id string, p SceneMetaPatch) error {
	tag, err := s.db.Exec(ctx, `UPDATE scenes SET
			title = coalesce($2, title),
			collection_id = CASE WHEN $3 THEN $4::uuid ELSE collection_id END,
			slide_order = coalesce($5, slide_order),
			style_id = CASE WHEN $7 THEN $8::uuid ELSE style_id END,
			updated_at = CASE WHEN $2::text IS NOT NULL THEN now() ELSE updated_at END
		WHERE id = $1 AND ($6::bigint IS NULL OR version = $6::bigint)`, id, p.Title, p.SetCollection, p.CollectionID, nullJSON(p.SlideOrder), p.Version, p.SetStyle, p.StyleID)
	if err != nil {
		return notFound(err)
	}
	if tag.RowsAffected() == 0 {
		if p.Version != nil {
			var there bool
			if err := s.db.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM scenes WHERE id = $1)`, id).Scan(&there); err != nil {
				return notFound(err)
			}
			if there {
				return ErrConflict
			}
		}
		return ErrNotFound
	}
	return nil
}

func nullJSON(j json.RawMessage) any {
	if len(j) == 0 {
		return nil
	}
	return []byte(j)
}

type ContentSave struct {
	Elements []json.RawMessage
	// AppState and Thumbnail are optional; nil keeps what is stored.
	AppState   json.RawMessage
	Thumbnail  []byte
	AuthorName string
	// Guest: who saves came in by a link.
	Guest bool
	// Files are images the elements use, stored in the same transaction.
	Files []SceneFile
	// IfVersion, when set, refuses the save with ErrConflict unless the scene is still
	// at this version.
	IfVersion *int64
}

type SaveResult struct {
	Version int64 `json:"version"`
	// Changed is false when every incoming element was already known or stale.
	Changed bool `json:"changed"`
	// Rejected counts the incoming elements left out for their type or their version fields.
	Rejected int `json:"rejected,omitempty"`
	// MissingFiles are images the incoming elements use that are not stored: they never
	// arrived, or the daily job removed them while nothing used them (PruneFiles). Who still
	// has one sends it again.
	MissingFiles []string `json:"missingFiles,omitempty"`
}

// SaveContent merges the incoming elements into the stored scene under a row lock,
// so concurrent saves from several editors never overwrite each other.
func (s *Store) SaveContent(ctx context.Context, id string, c ContentSave) (SaveResult, error) {
	var res SaveResult
	if err := scene.CheckAppState(c.AppState); err != nil {
		return res, fmt.Errorf("%w: %w", ErrInvalidContent, err)
	}
	tx, err := s.beginWrite(ctx)
	if err != nil {
		return res, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	var rawEls, appState json.RawMessage
	var deleted *time.Time
	err = tx.QueryRow(ctx, `SELECT elements, app_state, version, deleted_at FROM scenes WHERE id = $1 FOR UPDATE`, id).
		Scan(&rawEls, &appState, &res.Version, &deleted)
	if err != nil {
		return res, notFound(err)
	}
	if deleted != nil {
		return res, ErrNotFound
	}
	if c.IfVersion != nil && *c.IfVersion != res.Version {
		return res, ErrConflict
	}
	var stored []json.RawMessage
	if err := json.Unmarshal(rawEls, &stored); err != nil {
		return res, err
	}
	// Only the element of a type outside the list, or with version fields out of range, is
	// left out, not the whole save: a collaborator may hold one without having made it, and
	// must still be able to save.
	incoming, unsafe, _ := scene.Safe(c.Elements)
	merged, changed, rejected := scene.MergeChecked(stored, scene.Canonical(incoming))
	rejected += unsafe
	res.Changed, res.Rejected = changed, rejected
	if changed {
		if err := autoSnapshot(ctx, tx.Tx, id, stored, rawEls, appState, c.AuthorName, c.Guest); err != nil {
			return res, err
		}
		res.Version++
	}
	mergedJSON, err := tx.encode(merged)
	if err != nil {
		return res, err
	}
	_, err = tx.Exec(ctx, `UPDATE scenes SET elements = $2, text_content = $3, version = $4,
			app_state = coalesce($5, app_state), thumbnail = coalesce($6, thumbnail),
			updated_at = CASE WHEN $7 THEN now() ELSE updated_at END
		WHERE id = $1`, id, mergedJSON, scene.Text(merged), res.Version, nullJSON(c.AppState), c.Thumbnail, changed)
	if err != nil {
		return res, err
	}
	if res.MissingFiles, err = useFiles(ctx, tx.Tx, id, scene.LiveFiles(incoming)); err != nil {
		return res, err
	}
	if len(c.Files) > 0 {
		res.MissingFiles = nil // whoever sends the files along sends every one it needs
	}
	if err := putFiles(ctx, tx, id, c.Files); err != nil {
		return res, err
	}
	return res, tx.Commit(ctx)
}

// autoSnapshot records the pre-change state when the last automatic snapshot is old
// enough, so an editing session can always be undone as a whole.
func autoSnapshot(ctx context.Context, tx pgx.Tx, id string, stored []json.RawMessage, rawEls, appState json.RawMessage, author string, guest bool) error {
	if scene.Live(stored) == 0 {
		return nil
	}
	var recent bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM scene_versions
		WHERE scene_id = $1 AND auto AND created_at > $2)`, id, time.Now().Add(-autoVersionEvery)).Scan(&recent); err != nil {
		return err
	}
	if recent {
		return nil
	}
	if _, err := tx.Exec(ctx, `INSERT INTO scene_versions (id, scene_id, auto, author_name, guest, elements, app_state)
		VALUES ($1, $2, true, $3, $4, $5, $6)`, NewID(), id, author, guest, rawEls, appState); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `DELETE FROM scene_versions WHERE scene_id = $1 AND auto AND id NOT IN (
		SELECT id FROM scene_versions WHERE scene_id = $1 AND auto ORDER BY created_at DESC LIMIT $2)`, id, autoVersionKeep)
	return err
}

func (s *Store) SetSceneDeleted(ctx context.Context, id string, deleted bool) error {
	tag, err := s.db.Exec(ctx, `UPDATE scenes SET deleted_at = CASE WHEN $2 THEN now() END WHERE id = $1`, id, deleted)
	if err != nil {
		return notFound(err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// PurgeScene deletes for good; only scenes already in the trash can be purged.
func (s *Store) PurgeScene(ctx context.Context, id string) error {
	tag, err := s.db.Exec(ctx, `DELETE FROM scenes WHERE id = $1 AND deleted_at IS NOT NULL`, id)
	if err != nil {
		return notFound(err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) DuplicateScene(ctx context.Context, id, title, ownerID string) (string, error) {
	newID := NewID()
	tx, err := s.beginWrite(ctx)
	if err != nil {
		return "", err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	tag, err := tx.Exec(ctx, `INSERT INTO scenes (id, title, collection_id, style_id, owner_id, elements, app_state, slide_order, text_content, thumbnail)
		SELECT $2::uuid, $3::text, collection_id, style_id, $4::uuid, elements, app_state, slide_order, text_content, thumbnail FROM scenes WHERE id = $1`,
		id, newID, title, ownerID)
	if err != nil {
		return "", notFound(err)
	}
	if tag.RowsAffected() == 0 {
		return "", ErrNotFound
	}
	if _, err := tx.Exec(ctx, `INSERT INTO scene_files (scene_id, file_id, mime_type, data)
		SELECT $2::uuid, file_id, mime_type, data FROM scene_files WHERE scene_id = $1`, id, newID); err != nil {
		return "", err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO scene_doc_updates (scene_id, data)
		SELECT $2::uuid, data FROM scene_doc_updates WHERE scene_id = $1 ORDER BY id`, id, newID); err != nil {
		return "", err
	}
	return newID, tx.Commit(ctx)
}

func (s *Store) Thumbnail(ctx context.Context, id string) ([]byte, error) {
	var b []byte
	err := s.db.QueryRow(ctx, `SELECT thumbnail FROM scenes WHERE id = $1`, id).Scan(&b)
	if err == nil && b == nil {
		return nil, ErrNotFound
	}
	return b, notFound(err)
}

// ---------------------------------------------------------------- files

// PutFile stores an image of a drawing. The drawing is read, and not only referenced: the
// check of a foreign key does not look at the workspace.
func (s *Store) PutFile(ctx context.Context, sceneID, fileID, mime string, data []byte) error {
	// One already there is kept, and counts as in use again (PruneFiles).
	tag, err := s.db.Exec(ctx, `WITH back AS (UPDATE scene_files SET unused_since = NULL WHERE scene_id = $1 AND file_id = $2 AND unused_since IS NOT NULL)
		INSERT INTO scene_files (scene_id, file_id, mime_type, data)
		SELECT id, $2::text, $3::text, $4::bytea FROM scenes WHERE id = $1
		ON CONFLICT (scene_id, file_id) DO NOTHING`, sceneID, fileID, mime, data)
	if err != nil || tag.RowsAffected() > 0 {
		return notFound(err)
	}
	// Already there, or no such drawing here.
	var there bool
	if err := s.db.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM scenes WHERE id = $1)`, sceneID).Scan(&there); err != nil {
		return notFound(err)
	}
	if !there {
		return ErrNotFound
	}
	return nil
}

func (s *Store) GetFile(ctx context.Context, sceneID, fileID string) (mime string, data []byte, err error) {
	err = s.db.QueryRow(ctx, `SELECT mime_type, data FROM scene_files WHERE scene_id = $1 AND file_id = $2`,
		sceneID, fileID).Scan(&mime, &data)
	return mime, data, notFound(err)
}

// ---------------------------------------------------------------- versions

type Version struct {
	ID         string    `json:"id"`
	Label      string    `json:"label"`
	Auto       bool      `json:"auto"`
	AuthorName string    `json:"authorName"`
	CreatedAt  time.Time `json:"createdAt"`
	// Guest is whether who left it came in by a link; nil when it cannot be told (an old
	// automatic version). A version with a label is always a member's.
	Guest *bool `json:"guest"`
}

type VersionContent struct {
	Version
	Elements []json.RawMessage `json:"elements"`
	AppState json.RawMessage   `json:"appState"`
}

func (s *Store) ListVersions(ctx context.Context, sceneID string) ([]Version, error) {
	rows, err := s.db.Query(ctx, `SELECT id, label, auto, author_name, created_at, guest FROM scene_versions
		WHERE scene_id = $1 ORDER BY created_at DESC`, sceneID)
	if err != nil {
		return nil, notFound(err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (Version, error) {
		var v Version
		return v, r.Scan(&v.ID, &v.Label, &v.Auto, &v.AuthorName, &v.CreatedAt, &v.Guest)
	})
}

// CreateVersion snapshots the scene as it is stored now, under a label.
func (s *Store) CreateVersion(ctx context.Context, sceneID, label, author string) (Version, error) {
	v := Version{ID: NewID(), Label: label, AuthorName: author}
	tx, err := s.beginWrite(ctx)
	if err != nil {
		return v, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	err = tx.QueryRow(ctx, `INSERT INTO scene_versions (id, scene_id, label, auto, author_name, elements, app_state)
		SELECT $2::uuid, id, $3::text, false, $4::text, elements, app_state FROM scenes WHERE id = $1 RETURNING created_at, guest`,
		sceneID, v.ID, label, author).Scan(&v.CreatedAt, &v.Guest)
	if err != nil {
		return v, notFound(err)
	}
	return v, tx.Commit(ctx)
}

func (s *Store) GetVersion(ctx context.Context, sceneID, versionID string) (VersionContent, error) {
	var v VersionContent
	var els json.RawMessage
	err := s.db.QueryRow(ctx, `SELECT id, label, auto, author_name, created_at, guest, elements, app_state
		FROM scene_versions WHERE scene_id = $1 AND id = $2`, sceneID, versionID).
		Scan(&v.ID, &v.Label, &v.Auto, &v.AuthorName, &v.CreatedAt, &v.Guest, &els, &v.AppState)
	if err != nil {
		return v, notFound(err)
	}
	v.Elements, err = decode(els)
	return v, err
}

// DeleteVersion reports whether there was one.
func (s *Store) DeleteVersion(ctx context.Context, sceneID, versionID string) (bool, error) {
	tag, err := s.db.Exec(ctx, `DELETE FROM scene_versions WHERE scene_id = $1 AND id = $2`, sceneID, versionID)
	return tag.RowsAffected() > 0, notFound(err)
}

// RestoreVersion makes the scene converge on a snapshot. The state being replaced is
// itself snapshotted first, so a restore can be undone.
func (s *Store) RestoreVersion(ctx context.Context, sceneID, versionID, author string) (SaveResult, error) {
	var res SaveResult
	v, err := s.GetVersion(ctx, sceneID, versionID)
	if err != nil {
		return res, err
	}
	tx, err := s.beginWrite(ctx)
	if err != nil {
		return res, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var rawEls, appState json.RawMessage
	if err := tx.QueryRow(ctx, `SELECT elements, app_state, version FROM scenes WHERE id = $1 FOR UPDATE`, sceneID).
		Scan(&rawEls, &appState, &res.Version); err != nil {
		return res, notFound(err)
	}
	var current []json.RawMessage
	if err := json.Unmarshal(rawEls, &current); err != nil {
		return res, err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO scene_versions (id, scene_id, label, auto, author_name, elements, app_state)
		VALUES ($1, $2, 'Antes de restaurar', false, $3, $4, $5)`, NewID(), sceneID, author, rawEls, appState); err != nil {
		return res, err
	}
	restored, _ := scene.Merge(nil, scene.RestoreTo(current, v.Elements))
	restoredJSON, err := tx.encode(restored)
	if err != nil {
		return res, err
	}
	res.Version++
	res.Changed = true
	if _, err := tx.Exec(ctx, `UPDATE scenes SET elements = $2, text_content = $3, version = $4, updated_at = now() WHERE id = $1`,
		sceneID, restoredJSON, scene.Text(restored), res.Version); err != nil {
		return res, err
	}
	if _, err := useFiles(ctx, tx.Tx, sceneID, scene.LiveFiles(restored)); err != nil {
		return res, err
	}
	return res, tx.Commit(ctx)
}

// ---------------------------------------------------------------- share links

type ShareLink struct {
	ID      string `json:"id"`
	SceneID string `json:"sceneId"`
	// Token is empty when it cannot be shown (linktokens.go), and from ShareByToken.
	Token       string     `json:"token"`
	Mode        string     `json:"mode"`
	HasPassword bool       `json:"hasPassword"`
	ExpiresAt   *time.Time `json:"expiresAt"`
	CreatedAt   time.Time  `json:"createdAt"`

	PasswordHash string `json:"-"`
	// SharedBy is the name of whoever created the link; only ShareByToken fills it.
	SharedBy string `json:"-"`
	// WorkspaceID is the workspace of the drawing; only ShareByToken fills it.
	WorkspaceID string `json:"-"`
}

func scanShare(r pgx.Row, l *ShareLink, extra ...any) error {
	dest := append([]any{&l.ID, &l.SceneID, &l.Mode, &l.PasswordHash, &l.ExpiresAt, &l.CreatedAt}, extra...)
	err := r.Scan(dest...)
	l.HasPassword = l.PasswordHash != ""
	return err
}

const shareCols = `id, scene_id, mode, password_hash, expires_at, created_at`

func (s *Store) ListShares(ctx context.Context, sceneID string) ([]ShareLink, error) {
	rows, err := s.db.Query(ctx, `SELECT `+shareCols+`, token, token_sealed, token_hash FROM share_links WHERE scene_id = $1 ORDER BY created_at`, sceneID)
	if err != nil {
		return nil, notFound(err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (ShareLink, error) {
		var l ShareLink
		var clear string
		var sealed, hash []byte
		err := scanShare(r, &l, &clear, &sealed, &hash)
		l.Token = s.box.shown(shareTable, l.ID, clear, sealed, hash)
		return l, err
	})
}

func (s *Store) CreateShare(ctx context.Context, sceneID, mode, passwordHash string, expiresAt *time.Time, userID string) (ShareLink, error) {
	var l ShareLink
	id, token := NewID(), NewToken()
	sealed, err := s.box.seal(shareTable, id, token)
	if err != nil {
		return l, err
	}
	err = scanShare(s.db.QueryRow(ctx, `INSERT INTO share_links (id, scene_id, token_hash, token_sealed, mode, password_hash, expires_at, created_by)
		SELECT $1::uuid, id, $3::bytea, $4::bytea, $5::text, $6::text, $7::timestamptz, $8::uuid FROM scenes WHERE id = $2 RETURNING `+shareCols,
		id, sceneID, hashToken(token), sealed, mode, passwordHash, expiresAt, userID), &l)
	l.Token = token
	return l, notFound(err)
}

// SceneOwner is the id of who made the drawing; empty when that person is gone.
func (s *Store) SceneOwner(ctx context.Context, id string) (string, error) {
	var owner *string
	if err := s.db.QueryRow(ctx, `SELECT owner_id FROM scenes WHERE id = $1`, id).Scan(&owner); err != nil {
		return "", notFound(err)
	}
	if owner == nil {
		return "", nil
	}
	return *owner, nil
}

// SceneOpen reports whether the drawing is outside the trash.
func (s *Store) SceneOpen(ctx context.Context, id string) (bool, error) {
	var open bool
	err := s.db.QueryRow(ctx, `SELECT deleted_at IS NULL FROM scenes WHERE id = $1`, id).Scan(&open)
	return open, notFound(err)
}

// DeleteShare revokes a link: the row goes away and the token's hash is remembered, in
// one statement. It reports whether there was one.
func (s *Store) DeleteShare(ctx context.Context, sceneID, shareID string) (bool, error) {
	tag, err := s.db.Exec(ctx, `WITH gone AS (
			DELETE FROM share_links WHERE scene_id = $1 AND id = $2 RETURNING token_hash, scene_id)
		INSERT INTO revoked_links (token_hash, scene_id) SELECT token_hash, scene_id FROM gone`, sceneID, shareID)
	return tag.RowsAffected() > 0, notFound(err)
}

// ShareByToken resolves a live link. A dead one answers ErrLinkExpired or
// ErrLinkRevoked; an unknown token, or any link to a trashed scene, is a plain
// ErrNotFound. All three are ErrNotFound.
func (s *Store) ShareByToken(ctx context.Context, token string) (ShareLink, error) {
	var l ShareLink
	var expired bool
	err := scanShare(s.everyWorkspace().QueryRow(ctx, `SELECT l.id, l.scene_id, l.mode, l.password_hash, l.expires_at, l.created_at,
			coalesce(l.expires_at <= now(), false), coalesce(u.name, ''), s.workspace_id
		FROM share_links l JOIN scenes s ON s.id = l.scene_id AND s.workspace_id = l.workspace_id LEFT JOIN users u ON u.id = l.created_by
		WHERE l.token_hash = $1 AND s.deleted_at IS NULL`, hashToken(token)), &l, &expired, &l.SharedBy, &l.WorkspaceID)
	if errors.Is(err, pgx.ErrNoRows) {
		return ShareLink{}, s.missingShare(ctx, token)
	}
	if err != nil {
		return ShareLink{}, notFound(err)
	}
	if expired {
		return ShareLink{}, ErrLinkExpired
	}
	return l, nil
}

// missingShare says why no link has this token: revoked, or never heard of.
func (s *Store) missingShare(ctx context.Context, token string) error {
	var revoked bool
	err := s.everyWorkspace().QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM revoked_links r JOIN scenes s ON s.id = r.scene_id
		WHERE r.token_hash = $1 AND s.deleted_at IS NULL)`, hashToken(token)).Scan(&revoked)
	switch {
	case err != nil:
		return err
	case revoked:
		return ErrLinkRevoked
	}
	return ErrNotFound
}

// ---------------------------------------------------------------- comments

type Comment struct {
	ID         string     `json:"id"`
	ThreadID   *string    `json:"threadId"`
	AuthorID   *string    `json:"authorId"`
	AuthorName string     `json:"authorName"`
	X          float64    `json:"x"`
	Y          float64    `json:"y"`
	Body       string     `json:"body"`
	ResolvedAt *time.Time `json:"resolvedAt"`
	CreatedAt  time.Time  `json:"createdAt"`
	// Guest is whether who wrote it came in by a link; nil when it cannot be told (an old
	// comment without an author, signed as a deleted account).
	Guest *bool `json:"guest"`
	// Agent is whether it was written through the agents' door: with an API token, or by the
	// automatic review. Its author is still the person the agent acted for.
	Agent bool `json:"agent"`
	// Mentions are the people the comment points at (#150).
	Mentions []Mention `json:"mentions"`
}

const commentCols = `id, thread_id, author_id, author_name, x, y, body, resolved_at, created_at, guest, agent`

func scanComment(r pgx.Row, c *Comment) error {
	return r.Scan(&c.ID, &c.ThreadID, &c.AuthorID, &c.AuthorName, &c.X, &c.Y, &c.Body, &c.ResolvedAt, &c.CreatedAt, &c.Guest, &c.Agent)
}

func (s *Store) ListComments(ctx context.Context, sceneID string) ([]Comment, error) {
	rows, err := s.db.Query(ctx, `SELECT `+commentCols+` FROM comments WHERE scene_id = $1 ORDER BY created_at`, sceneID)
	if err != nil {
		return nil, notFound(err)
	}
	list, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (Comment, error) {
		var c Comment
		return c, scanComment(r, &c)
	})
	if err != nil {
		return nil, err
	}
	return list, s.mentionsOf(ctx, sceneID, list)
}

type NewComment struct {
	SceneID    string
	ThreadID   *string
	AuthorID   *string
	AuthorName string
	X, Y       float64
	Body       string
	// Agent: written through the agents' door.
	Agent bool
}

func (s *Store) CreateComment(ctx context.Context, n NewComment) (Comment, error) {
	var c Comment
	// A reply must point at a thread root of the same scene.
	err := scanComment(s.db.QueryRow(ctx, `INSERT INTO comments (id, scene_id, thread_id, author_id, author_name, x, y, body, agent)
		SELECT $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::text, $6::float8, $7::float8, $8::text, $9::boolean
		WHERE EXISTS (SELECT 1 FROM scenes WHERE id = $2::uuid)
		  AND ($3::uuid IS NULL OR EXISTS (SELECT 1 FROM comments WHERE id = $3::uuid AND scene_id = $2::uuid AND thread_id IS NULL))
		RETURNING `+commentCols,
		NewID(), n.SceneID, n.ThreadID, n.AuthorID, n.AuthorName, n.X, n.Y, n.Body, n.Agent), &c)
	c.Mentions = []Mention{}
	return c, notFound(err)
}

func (s *Store) GetComment(ctx context.Context, sceneID, id string) (Comment, error) {
	var c Comment
	err := scanComment(s.db.QueryRow(ctx, `SELECT `+commentCols+` FROM comments WHERE scene_id = $1 AND id = $2`, sceneID, id), &c)
	c.Mentions = []Mention{}
	return c, notFound(err)
}

type CommentPatch struct {
	Body     *string
	Resolved *bool
	X, Y     *float64
}

func (s *Store) UpdateComment(ctx context.Context, sceneID, id string, p CommentPatch) error {
	tag, err := s.db.Exec(ctx, `UPDATE comments SET
			body = coalesce($3, body), x = coalesce($5, x), y = coalesce($6, y),
			resolved_at = CASE WHEN $4::boolean IS NULL THEN resolved_at WHEN $4 THEN now() END
		WHERE scene_id = $1 AND id = $2`, sceneID, id, p.Body, p.Resolved, p.X, p.Y)
	if err != nil {
		return notFound(err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) DeleteComment(ctx context.Context, sceneID, id string) error {
	_, err := s.db.Exec(ctx, `DELETE FROM comments WHERE scene_id = $1 AND id = $2`, sceneID, id)
	return notFound(err)
}
