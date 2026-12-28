package store

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"

	"github.com/renatobardi/oute-draw/internal/scene"
)

// Os modelos do time (#460). Cada um é uma cópia de um desenho: nenhum desenho aponta para ele, e ele
// não aponta para nenhum desenho.

const (
	// MaxTeamTemplates is how many templates a workspace keeps.
	MaxTeamTemplates = 50
	// MaxTemplateName, MaxTemplatePhrase and MaxTemplateCode bound the text of a template. The
	// code is the size the diagram language takes (dsl.MaxSource, 80,000 bytes).
	MaxTemplateName   = 80
	MaxTemplatePhrase = 200
	MaxTemplateCode   = 80_000
	// MaxTemplateFileBytes is how much image a template carries: what the server takes for one file.
	MaxTemplateFileBytes = 20 << 20
)

// TemplateStages are the stages of the catalog, in the order of the screen (web/src/models/types.ts).
var TemplateStages = []string{"descobrir", "requisitos", "planejar", "desenhar", "decidir-proteger",
	"construir", "testar", "entregar", "operar-encerrar", "ia-dados"}

// TeamTemplate is a template without its content: what the gallery lists.
type TeamTemplate struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	Stage     string    `json:"stage"`
	Phrase    string    `json:"phrase"`
	HasCode   bool      `json:"hasCode"`
	CreatedBy *string   `json:"createdBy"`
	Author    string    `json:"author"`
	CreatedAt time.Time `json:"createdAt"`
}

// TemplateContent is a template with what it holds.
type TemplateContent struct {
	TeamTemplate
	Code       *string           `json:"code"`
	Elements   []json.RawMessage `json:"elements"`
	AppState   json.RawMessage   `json:"appState"`
	SlideOrder json.RawMessage   `json:"slideOrder"`
	FileIDs    []string          `json:"fileIds"`
}

// NewTemplate is what a template is made from.
type NewTemplate struct {
	Name, Stage, Phrase string
	Code                string
	Elements            []json.RawMessage
	AppState            json.RawMessage
	// FromScene is the drawing whose images go along: the ones the elements use. Empty: none.
	FromScene string
	CreatedBy string
}

// Validate normalises and checks the text of a template. The error says what is wrong.
func (n *NewTemplate) Validate() error {
	n.Name = strings.TrimSpace(n.Name)
	n.Phrase = strings.TrimSpace(n.Phrase)
	if c := utf8.RuneCountInString(n.Name); c < 1 || c > MaxTemplateName || !clean(n.Name, false) {
		return invalid("the name has 1 to %d characters, with no control characters", MaxTemplateName)
	}
	if utf8.RuneCountInString(n.Phrase) > MaxTemplatePhrase || !clean(n.Phrase, false) {
		return invalid("the phrase has up to %d characters, with no control characters", MaxTemplatePhrase)
	}
	if !slices.Contains(TemplateStages, n.Stage) {
		return invalid("unknown stage")
	}
	if len(n.Code) > MaxTemplateCode || !clean(n.Code, true) {
		return invalid("the code is too long or has control characters")
	}
	return nil
}

const templateCols = `t.id, t.name, t.stage, t.phrase, t.code IS NOT NULL, t.created_by, coalesce(nullif(u.name, ''), u.email, ''), t.created_at`

func scanTemplate(r pgx.Row, t *TeamTemplate, extra ...any) error {
	return r.Scan(append([]any{&t.ID, &t.Name, &t.Stage, &t.Phrase, &t.HasCode, &t.CreatedBy, &t.Author, &t.CreatedAt}, extra...)...)
}

// ListTeamTemplates is the workspace's templates, by stage and name, without their content.
func (s *Store) ListTeamTemplates(ctx context.Context) ([]TeamTemplate, error) {
	rows, err := s.db.Query(ctx, `SELECT `+templateCols+` FROM team_templates t LEFT JOIN users u ON u.id = t.created_by
		ORDER BY array_position($1::text[], t.stage), lower(t.name), t.id`, TemplateStages)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (TeamTemplate, error) {
		var t TeamTemplate
		return t, scanTemplate(r, &t)
	})
}

// GetTeamTemplate reads one template with its content. ErrNotFound: no such template here.
func (s *Store) GetTeamTemplate(ctx context.Context, id string) (TemplateContent, error) {
	var c TemplateContent
	var els []byte
	err := scanTemplate(s.db.QueryRow(ctx, `SELECT `+templateCols+`, t.code, t.elements, t.app_state, t.slide_order
		FROM team_templates t LEFT JOIN users u ON u.id = t.created_by WHERE t.id = $1`, id), &c.TeamTemplate,
		&c.Code, &els, &c.AppState, &c.SlideOrder)
	if err != nil {
		return c, notFound(err)
	}
	if c.Elements, err = decode(els); err != nil {
		return c, err
	}
	rows, err := s.db.Query(ctx, `SELECT file_id FROM team_template_files WHERE template_id = $1 ORDER BY file_id`, id)
	if err != nil {
		return c, err
	}
	if c.FileIDs, err = pgx.CollectRows(rows, pgx.RowTo[string]); err != nil {
		return c, err
	}
	if c.FileIDs == nil {
		c.FileIDs = []string{}
	}
	return c, nil
}

// TemplateCreator says who made a template, for the rule of who deletes it. ErrNotFound: no such
// template here.
func (s *Store) TemplateCreator(ctx context.Context, id string) (string, error) {
	var by *string
	if err := s.db.QueryRow(ctx, `SELECT created_by FROM team_templates WHERE id = $1`, id).Scan(&by); err != nil {
		return "", notFound(err)
	}
	if by == nil {
		return "", nil
	}
	return *by, nil
}

// CreateTeamTemplate stores a template. The elements are cleaned as a drawing's are (types outside the
// list go, a bad link becomes none). ErrConflict: the name is taken. ErrTooMany: the list is full.
// ErrNotFound: the drawing whose images go along is not in this workspace.
func (s *Store) CreateTeamTemplate(ctx context.Context, n NewTemplate) (TeamTemplate, error) {
	if n.Elements == nil {
		n.Elements = []json.RawMessage{}
	}
	if len(n.AppState) == 0 {
		n.AppState = json.RawMessage(`{}`)
	}
	if err := errors.Join(scene.CheckNew(n.Elements), scene.CheckAppState(n.AppState)); err != nil {
		return TeamTemplate{}, errors.Join(ErrInvalidContent, err)
	}
	order, err := json.Marshal(scene.SlideOrder(n.Elements))
	if err != nil {
		return TeamTemplate{}, err
	}
	n.Elements, _, _ = scene.Safe(n.Elements)
	n.Elements = scene.Canonical(n.Elements)
	tx, err := s.beginWrite(ctx)
	if err != nil {
		return TeamTemplate{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	els, err := tx.encode(n.Elements)
	if err != nil {
		return TeamTemplate{}, err
	}
	// Counting and inserting are two steps; the lock (held until the commit) makes a second request wait.
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext('oute-draw-team-templates:' || current_setting('app.workspace_id', true)))`); err != nil {
		return TeamTemplate{}, err
	}
	id := NewID()
	var code any
	if strings.TrimSpace(n.Code) != "" {
		code = n.Code
	}
	tag, err := tx.Exec(ctx, `INSERT INTO team_templates (id, name, stage, phrase, code, elements, app_state, slide_order, created_by)
		SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9 WHERE (SELECT count(*) FROM team_templates) < $10`,
		id, n.Name, n.Stage, n.Phrase, code, els, n.AppState, order, nilIfEmpty(n.CreatedBy), MaxTeamTemplates)
	if uniqueViolation(err) {
		return TeamTemplate{}, ErrConflict
	}
	if err != nil {
		return TeamTemplate{}, err
	}
	if tag.RowsAffected() == 0 {
		return TeamTemplate{}, ErrTooMany
	}
	if n.FromScene != "" {
		if err := copyTemplateFiles(ctx, tx, id, n.FromScene, scene.LiveFiles(n.Elements)); err != nil {
			return TeamTemplate{}, err
		}
	}
	var out TeamTemplate
	if err := scanTemplate(tx.QueryRow(ctx, `SELECT `+templateCols+` FROM team_templates t LEFT JOIN users u ON u.id = t.created_by WHERE t.id = $1`, id), &out); err != nil {
		return TeamTemplate{}, err
	}
	return out, tx.Commit(ctx)
}

// copyTemplateFiles takes into the template the images of a drawing that its elements use. Without
// room (MaxTemplateFileBytes) nothing is stored: ErrTemplateFiles.
func copyTemplateFiles(ctx context.Context, tx pgx.Tx, id, sceneID string, used map[string]bool) error {
	if len(used) == 0 {
		return nil
	}
	var there bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM scenes WHERE id = $1)`, sceneID).Scan(&there); err != nil {
		return notFound(err)
	}
	if !there {
		return ErrNotFound
	}
	ids := make([]string, 0, len(used))
	for f := range used {
		ids = append(ids, f)
	}
	var bytes int64
	if err := tx.QueryRow(ctx, `SELECT coalesce(sum(octet_length(data)), 0) FROM scene_files WHERE scene_id = $1 AND file_id = ANY($2)`, sceneID, ids).Scan(&bytes); err != nil {
		return err
	}
	if bytes > MaxTemplateFileBytes {
		return ErrTemplateFiles
	}
	_, err := tx.Exec(ctx, `INSERT INTO team_template_files (template_id, file_id, mime_type, data)
		SELECT $1, file_id, mime_type, data FROM scene_files WHERE scene_id = $2 AND file_id = ANY($3)`, id, sceneID, ids)
	return err
}

// ErrTemplateFiles is a template whose images are over what a template carries.
var ErrTemplateFiles = errors.New("the images of the template are too large")

// DeleteTeamTemplate removes a template and its images. A drawing made from it is not touched: it is a
// copy. ErrNotFound: no such template here.
func (s *Store) DeleteTeamTemplate(ctx context.Context, id string) error {
	tag, err := s.db.Exec(ctx, `DELETE FROM team_templates WHERE id = $1`, id)
	if err != nil {
		return notFound(err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// TemplateFile is an image a template carries.
type TemplateFile struct {
	ID, MimeType string
	Size         int64
}

// TemplateFiles lists the images of a template, without their content.
func (s *Store) TemplateFiles(ctx context.Context, id string) ([]TemplateFile, error) {
	rows, err := s.db.Query(ctx, `SELECT file_id, mime_type, octet_length(data) FROM team_template_files WHERE template_id = $1 ORDER BY file_id`, id)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (TemplateFile, error) {
		var f TemplateFile
		return f, r.Scan(&f.ID, &f.MimeType, &f.Size)
	})
}

// TemplateFileChunk reads n bytes of an image of a template from an offset, empty past its end.
func (s *Store) TemplateFileChunk(ctx context.Context, id, fileID string, offset, n int64) ([]byte, error) {
	var b []byte
	err := s.db.QueryRow(ctx, `SELECT substring(data FROM $3::int FOR $4::int) FROM team_template_files WHERE template_id = $1 AND file_id = $2`,
		id, fileID, offset+1, n).Scan(&b)
	return b, notFound(err)
}

// StoredTemplate reads a template as it is stored, without parsing it, for an export.
func (s *Store) StoredTemplate(ctx context.Context, id string) (elements, appState json.RawMessage, slideOrder []string, err error) {
	var order json.RawMessage
	if err = s.db.QueryRow(ctx, `SELECT elements, app_state, slide_order FROM team_templates WHERE id = $1`, id).Scan(&elements, &appState, &order); err != nil {
		return nil, nil, nil, notFound(err)
	}
	_ = json.Unmarshal(order, &slideOrder)
	return elements, appState, slideOrder, nil
}

// TemplateCode reads the code of a template; "" when it has none.
func (s *Store) TemplateCode(ctx context.Context, id string) (string, error) {
	var code *string
	if err := s.db.QueryRow(ctx, `SELECT code FROM team_templates WHERE id = $1`, id).Scan(&code); err != nil {
		return "", notFound(err)
	}
	if code == nil {
		return "", nil
	}
	return *code, nil
}

// UseTeamTemplate makes a new drawing from a template: the same elements, state and images, nothing
// else. The drawing keeps no link to the template. ErrNotFound: no such template here.
func (s *Store) UseTeamTemplate(ctx context.Context, id, title, collectionID, ownerID string) (string, error) {
	newID := NewID()
	tx, err := s.beginWrite(ctx)
	if err != nil {
		return "", err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	// The elements are read by this binary in either shape: the drawing gets them as stored.
	var coll any
	if collectionID != "" {
		coll = collectionID
	}
	tag, err := tx.Exec(ctx, `INSERT INTO scenes (id, title, collection_id, owner_id, elements, app_state, slide_order, text_content)
		SELECT $2::uuid, $3::text, $4::uuid, $5::uuid, elements, app_state, slide_order, '' FROM team_templates WHERE id = $1`,
		id, newID, title, coll, nilIfEmpty(ownerID))
	if err != nil {
		return "", notFound(err)
	}
	if tag.RowsAffected() == 0 {
		return "", ErrNotFound
	}
	if _, err := tx.Exec(ctx, `INSERT INTO scene_files (scene_id, file_id, mime_type, data)
		SELECT $2::uuid, file_id, mime_type, data FROM team_template_files WHERE template_id = $1`, id, newID); err != nil {
		return "", err
	}
	// The text for the search is computed from the elements, as a save does.
	els, err := s.templateElements(ctx, tx, id)
	if err != nil {
		return "", err
	}
	if _, err := tx.Exec(ctx, `UPDATE scenes SET text_content = $2 WHERE id = $1`, newID, scene.Text(els)); err != nil {
		return "", err
	}
	return newID, tx.Commit(ctx)
}

func (s *Store) templateElements(ctx context.Context, tx pgx.Tx, id string) ([]json.RawMessage, error) {
	var raw []byte
	if err := tx.QueryRow(ctx, `SELECT elements FROM team_templates WHERE id = $1`, id).Scan(&raw); err != nil {
		return nil, notFound(err)
	}
	return decode(raw)
}
