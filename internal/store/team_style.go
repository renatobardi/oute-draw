package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

// Limits of what the team may keep: the whole of it goes into every AI call and every editor.
const (
	MaxPresetRules      = 2000
	MaxPresetExamples   = 5
	MaxPresetExampleLen = 2000
	MaxPresetRefs       = 10
	MaxPresetRefLen     = 500
	MaxPresetTitle      = 60
)

// PaletteColor is one semantic role in the team's palette: a name people recognise and the
// two colours the editor paints with (stroke, and the soft fill).
type PaletteColor struct {
	Name   string `json:"name"`
	Stroke string `json:"stroke"`
	Soft   string `json:"soft"`
}

// TeamStyle is the team's look: a named palette per role and the defaults of shape,
// connector, finish and text. The keys are the ones of the style system (#18).
type TeamStyle struct {
	Name      string                  `json:"name"`
	Palette   map[string]PaletteColor `json:"palette"`
	Color     string                  `json:"color"`
	Finish    string                  `json:"finish"`
	Font      string                  `json:"font"`
	Connector string                  `json:"connector"`
	Text      string                  `json:"text"`
}

// PresetExample is a model drawing: the code of a diagram the AI should imitate.
type PresetExample struct {
	Title string `json:"title"`
	Code  string `json:"code"`
}

// PresetRef is a reference the AI should know: a name and what to know of it.
type PresetRef struct {
	Title string `json:"title"`
	Text  string `json:"text"`
}

// AIPresets is what goes into the prompt of every AI call.
type AIPresets struct {
	Rules      string          `json:"rules"`
	Examples   []PresetExample `json:"examples"`
	References []PresetRef     `json:"references"`
}

// Empty says whether there is nothing to add to a prompt.
func (p AIPresets) Empty() bool {
	return strings.TrimSpace(p.Rules) == "" && len(p.Examples) == 0 && len(p.References) == 0
}

var (
	// roleIDs are the roles of the palette. The first six are the ones a palette saved before #428 has;
	// "pessoa" and "ia" came later, so a palette without them is still valid and takes the default colours.
	roleIDs     = []string{"externo", "servico", "seguranca", "dados", "mensageria", "destaque", "pessoa", "ia"}
	legacyRoles = 6
	hexColour   = regexp.MustCompile(`^#[0-9a-f]{6}$`)
	choices     = map[string][]string{
		"color":     {"pastel", "strong", "outline"},
		"finish":    {"clean", "sketch"},
		"font":      {"inter", "mono", "handwritten"},
		"connector": {"elbow", "straight", "arc"},
		"text":      {"s", "m", "l"},
	}
)

// DefaultStyleName is what the screens call the default style. The brand on screen is only "Draw" (issue #238).
const DefaultStyleName = "Padrão do Draw"

// legacyDefaultName is what the default was called before #238. A team that saved a style without
// renaming it has this name in the database; it is read as DefaultStyleName, and the row is left alone.
const legacyDefaultName = "Oute padrão"

// DefaultTeamStyle is "Padrão do Draw": the palette and the defaults of the design (docs/design/draw-v1).
func DefaultTeamStyle() TeamStyle {
	return TeamStyle{
		Name: DefaultStyleName,
		Palette: map[string]PaletteColor{
			"externo":    {Name: "Externo", Stroke: "#69625d", Soft: "#f1eeeb"},
			"servico":    {Name: "Serviço", Stroke: "#1f6cb0", Soft: "#ddedff"},
			"seguranca":  {Name: "Segurança", Stroke: "#c13c36", Soft: "#ffe7e4"},
			"dados":      {Name: "Dados", Stroke: "#267b4c", Soft: "#daf3e1"},
			"mensageria": {Name: "Mensageria", Stroke: "#b17000", Soft: "#fdecd1"},
			"destaque":   {Name: "Destaque", Stroke: "#b76c84", Soft: "#f4c9d4"},
			"pessoa":     {Name: "Pessoa", Stroke: "#7a4fb5", Soft: "#eee6f8"},
			"ia":         {Name: "IA", Stroke: "#09707a", Soft: "#d9f0f2"},
		},
		Color: "pastel", Finish: "clean", Font: "inter", Connector: "elbow", Text: "s",
	}
}

// ErrInvalid is a team style or preset the server refuses; the text says why.
var ErrInvalid = errors.New("invalid")

func invalid(format string, a ...any) error {
	return fmt.Errorf("%w: %s", ErrInvalid, fmt.Sprintf(format, a...))
}

// printable: no control characters (a tab and a line break are allowed where text is long).
func clean(s string, multiline bool) bool {
	for _, r := range s {
		if r == '\n' || r == '\t' {
			if !multiline {
				return false
			}
			continue
		}
		if r < 0x20 || r == 0x7f {
			return false
		}
	}
	return utf8.ValidString(s)
}

// Validate normalises (hex colours in lower case) and checks the style.
func (t *TeamStyle) Validate() error {
	t.Name = strings.TrimSpace(t.Name)
	if n := utf8.RuneCountInString(t.Name); n < 1 || n > MaxPresetTitle || !clean(t.Name, false) {
		return invalid("name must have between 1 and %d characters", MaxPresetTitle)
	}
	// A palette has the six roles of before #428 and may have the two new ones; without them they take the default.
	for id := range t.Palette {
		if !slices.Contains(roleIDs, id) {
			return invalid("palette has the unknown role %s; the roles are %s", id, strings.Join(roleIDs, ", "))
		}
	}
	for i, id := range roleIDs {
		c, ok := t.Palette[id]
		if !ok && i >= legacyRoles {
			t.Palette[id] = DefaultTeamStyle().Palette[id]
			continue
		}
		if !ok {
			return invalid("palette lacks the role %s", id)
		}
		c.Name = strings.TrimSpace(c.Name)
		c.Stroke, c.Soft = strings.ToLower(c.Stroke), strings.ToLower(c.Soft)
		if n := utf8.RuneCountInString(c.Name); n < 1 || n > 30 || !clean(c.Name, false) {
			return invalid("the colour name of %s must have between 1 and 30 characters", id)
		}
		if !hexColour.MatchString(c.Stroke) || !hexColour.MatchString(c.Soft) {
			return invalid("the colours of %s must be #rrggbb", id)
		}
		t.Palette[id] = c
	}
	for key, value := range map[string]string{"color": t.Color, "finish": t.Finish, "font": t.Font, "connector": t.Connector, "text": t.Text} {
		ok := false
		for _, c := range choices[key] {
			ok = ok || c == value
		}
		if !ok {
			return invalid("%s must be one of %s", key, strings.Join(choices[key], ", "))
		}
	}
	return nil
}

// Validate checks the limits of the presets.
func (p *AIPresets) Validate() error {
	p.Rules = strings.TrimSpace(p.Rules)
	if utf8.RuneCountInString(p.Rules) > MaxPresetRules || !clean(p.Rules, true) {
		return invalid("rules must have at most %d characters", MaxPresetRules)
	}
	if p.Examples == nil {
		p.Examples = []PresetExample{}
	}
	if p.References == nil {
		p.References = []PresetRef{}
	}
	if len(p.Examples) > MaxPresetExamples {
		return invalid("at most %d example drawings", MaxPresetExamples)
	}
	for i := range p.Examples {
		e := &p.Examples[i]
		e.Title, e.Code = strings.TrimSpace(e.Title), strings.TrimSpace(e.Code)
		if n := utf8.RuneCountInString(e.Title); n < 1 || n > MaxPresetTitle || !clean(e.Title, false) {
			return invalid("an example title must have between 1 and %d characters", MaxPresetTitle)
		}
		if n := utf8.RuneCountInString(e.Code); n < 1 || n > MaxPresetExampleLen || !clean(e.Code, true) {
			return invalid("an example must have between 1 and %d characters", MaxPresetExampleLen)
		}
	}
	if len(p.References) > MaxPresetRefs {
		return invalid("at most %d references", MaxPresetRefs)
	}
	for i := range p.References {
		r := &p.References[i]
		r.Title, r.Text = strings.TrimSpace(r.Title), strings.TrimSpace(r.Text)
		if n := utf8.RuneCountInString(r.Title); n < 1 || n > MaxPresetTitle || !clean(r.Title, false) {
			return invalid("a reference title must have between 1 and %d characters", MaxPresetTitle)
		}
		if n := utf8.RuneCountInString(r.Text); n < 1 || n > MaxPresetRefLen || !clean(r.Text, true) {
			return invalid("a reference must have between 1 and %d characters", MaxPresetRefLen)
		}
	}
	return nil
}

// TeamStyle is the default style of the workspace, or "Padrão do Draw" when it has none yet. The drawings
// that did not pick a style follow it.
func (s *Store) TeamStyle(ctx context.Context) (TeamStyle, error) { return s.SceneStyle(ctx, nil) }

// SceneStyle is the style a drawing follows: the one it picked (id), or the default of the workspace.
func (s *Store) SceneStyle(ctx context.Context, id *string) (TeamStyle, error) {
	var raw []byte
	var name string
	err := s.db.QueryRow(ctx, `SELECT style, name FROM team_styles WHERE is_default OR id = $1 ORDER BY id = $1 DESC NULLS LAST LIMIT 1`, id).Scan(&raw, &name)
	if errors.Is(err, pgx.ErrNoRows) {
		return DefaultTeamStyle(), nil
	}
	if err != nil {
		return TeamStyle{}, err
	}
	t := readStyle(raw, name)
	if t.Name == legacyDefaultName {
		t.Name = DefaultStyleName
	}
	return t, nil
}

// SetTeamStyle saves the default style (the route from before the list); the presets are not touched.
// ErrConflict: another style of the list already has the name.
func (s *Store) SetTeamStyle(ctx context.Context, t TeamStyle, userID string) error {
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if err := s.ensureDefaultStyle(ctx, tx); err != nil {
		return err
	}
	var id string
	if err := tx.QueryRow(ctx, `SELECT id FROM team_styles WHERE is_default`).Scan(&id); err != nil {
		return err
	}
	if err := s.updateStyleIn(ctx, tx, id, t, userID); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// AIPresets are the saved presets; none saved is the empty set.
func (s *Store) AIPresets(ctx context.Context) (AIPresets, error) {
	var raw []byte
	err := s.db.QueryRow(ctx, `SELECT presets FROM team_style`).Scan(&raw)
	empty := AIPresets{Examples: []PresetExample{}, References: []PresetRef{}}
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && raw == nil) {
		return empty, nil
	}
	if err != nil {
		return empty, err
	}
	var p AIPresets
	if err := json.Unmarshal(raw, &p); err != nil || p.Validate() != nil {
		return empty, nil
	}
	return p, nil
}

// SetAIPresets saves the presets; the style of the same row is not touched.
func (s *Store) SetAIPresets(ctx context.Context, p AIPresets, userID string) error {
	raw, err := json.Marshal(p)
	if err != nil {
		return err
	}
	_, err = s.db.Exec(ctx, `INSERT INTO team_style (presets, updated_by) VALUES ($1, $2)
		ON CONFLICT (workspace_id) DO UPDATE SET presets = EXCLUDED.presets, updated_by = EXCLUDED.updated_by, updated_at = now()`, raw, userID)
	return err
}
