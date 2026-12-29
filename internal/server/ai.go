package server

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/renatobardi/oute-draw/internal/ai"
	"github.com/renatobardi/oute-draw/internal/dsl"
	"github.com/renatobardi/oute-draw/internal/store"
)

// aiError answers for what the AI door can fail with. Messages are in English and fixed:
// the screen translates them by status, and none of them carries a key.
func (s *Server) aiError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, ai.ErrNotConfigured), errors.Is(err, ai.ErrKeysDisabled):
		writeError(w, http.StatusNotImplemented, "AI is not configured on this server")
	case errors.Is(err, ai.ErrNoVisionModel):
		writeJSON(w, http.StatusNotImplemented, map[string]string{
			"error": "reading photos and PDFs is not configured on this server",
			"code":  "vision_not_configured",
		})
	case errors.Is(err, ai.ErrNoCredit):
		writeJSON(w, http.StatusPaymentRequired, map[string]string{
			"error": "AI credit is used up: add your own API key in Settings",
			"code":  "credit_exhausted",
		})
	case errors.Is(err, ai.ErrDailyLimit):
		w.Header().Set("Retry-After", strconv.Itoa(untilTomorrow(time.Now())))
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": aiDailyLimitMessage, "code": "ai_daily_limit"})
	case errors.Is(err, ai.ErrInputTooLarge):
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": aiTooLargeMessage, "code": "ai_input_too_large"})
	case errors.Is(err, ai.ErrUnknownProvider):
		writeError(w, http.StatusBadRequest, "unknown AI provider")
	case errors.Is(err, ai.ErrNoKeyForProvider):
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "no API key is saved for this provider", "code": "no_key"})
	case errors.Is(err, ai.ErrUnknownModel):
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "the provider does not offer this model to your key", "code": "unknown_model"})
	case errors.Is(err, ai.ErrNoModel):
		writeJSON(w, http.StatusConflict, map[string]string{"error": "choose a model for your API key in Settings", "code": "no_model"})
	case errors.Is(err, ai.ErrAttachmentRefused):
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"error": "the chosen model did not read the attachment", "code": "attachment_refused"})
	case errors.Is(err, ai.ErrBadKeyShape):
		writeError(w, http.StatusBadRequest, "that does not look like an API key")
	case errors.Is(err, ai.ErrKeyRejected):
		writeError(w, http.StatusBadRequest, "the provider rejected this API key")
	case errors.Is(err, ai.ErrKeyUnreadable):
		writeJSON(w, http.StatusConflict, map[string]string{
			"error": "your saved API key cannot be read: save it again in Settings",
			"code":  "key_unreadable",
		})
	case errors.Is(err, ai.ErrRateLimited):
		writeError(w, http.StatusTooManyRequests, "AI rate limit reached, try again shortly")
	case errors.Is(err, ai.ErrHouseKeyRejected):
		writeError(w, http.StatusBadGateway, "AI credentials were rejected")
	case errors.Is(err, ai.ErrUnpricedModel):
		writeError(w, http.StatusBadGateway, "AI answered with a model that has no price")
	case errors.Is(err, dsl.ErrBusy):
		writeError(w, http.StatusServiceUnavailable, "busy reading other diagrams: try again in a few seconds")
	case errors.Is(err, ai.ErrUnreachable):
		writeError(w, http.StatusBadGateway, "AI is unreachable")
	case errors.Is(err, ai.ErrUpstream):
		writeError(w, http.StatusBadGateway, "AI request failed")
	default:
		s.fail(w, r, err)
	}
}

const (
	aiDailyLimitMessage = "the AI of this server reached its spending limit for today: try again tomorrow, or add your own API key in Settings"
	aiTooLargeMessage   = "this diagram is too large to send to the AI"
)

// untilTomorrow is how many seconds are left of the day in UTC, which is when the daily
// limit starts over.
func untilTomorrow(now time.Time) int {
	now = now.UTC()
	return int(now.Truncate(24*time.Hour).Add(24*time.Hour).Sub(now)/time.Second) + 1
}

// maxPromptChars is the longest description of a diagram a person may send.
const maxPromptChars = 4000

// checkTries and checkWait: the model's answer is already paid for, so a language engine
// with every slot taken is waited for a little before the person is told to try again.
const checkTries = 3

var checkWait = 500 * time.Millisecond

// invalidDiagramCode is the code of the answer for a model that twice returned code the
// language does not accept: the screen says so, and what was wrong.
const invalidDiagramCode = "invalid_diagram"

// handleTextToDiagram asks the model for a diagram in the Draw language. The server reads
// what comes back with the language's own parser and its budget per frame; code that does
// not pass goes back to the model once, with what was wrong, and then is an error. The key
// and the charge are the AI door's business (internal/ai); each call to the model is charged.
func (s *Server) handleTextToDiagram(w http.ResponseWriter, r *http.Request, u store.User) {
	if !s.ai.Enabled() {
		writeError(w, http.StatusNotImplemented, "AI is not configured on this server")
		return
	}
	if !s.aiOpen(w, r, u) {
		return
	}
	var body struct {
		Prompt string `json:"prompt"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	prompt := strings.TrimSpace(body.Prompt)
	// The limit counts characters, not bytes: an accent or an emoji is one.
	if n := utf8.RuneCountInString(prompt); n < 3 || n > maxPromptChars {
		writeError(w, http.StatusBadRequest, "prompt must have between 3 and 4000 characters")
		return
	}

	s.diagramFromModel(w, r, u, ttdSystem, prompt, nil)
}

// generated is a diagram of the model that the language accepted.
type generated struct {
	code, kind string
	frames     int
}

// diagramFromModel is the path every way of asking for a diagram shares (text, #147; photo
// or PDF, #149): ask the model, check the code with the language's parser and budget, send
// it back once with what was wrong, and answer. Attachments go with every attempt and are
// held in memory only for the length of this call.
func (s *Server) diagramFromModel(w http.ResponseWriter, r *http.Request, u store.User, system, prompt string, attachments []ai.Attachment) {
	if d, ok := s.generate(w, r, u, system, prompt, attachments, nil); ok {
		writeJSON(w, http.StatusOK, map[string]any{"dsl": d.code, "type": d.kind, "frames": d.frames})
	}
}

// generate is diagramFromModel without the good answer; it answers for itself when it fails.
// talk, when set, says which answers are only words: they come back in code, with no kind.
func (s *Server) generate(w http.ResponseWriter, r *http.Request, u store.User, system, prompt string, attachments []ai.Attachment, talk func(answer string) bool) (generated, bool) {
	ask := prompt
	var problems []string
	for attempt := 0; attempt < 2; attempt++ {
		res, err := s.ai.Complete(r.Context(), u.ID, ai.Request{System: system, Prompt: ask, MaxTokens: 16000, Attachments: attachments})
		if err != nil {
			s.aiError(w, r, err)
			return generated{}, false
		}
		if res.Refused {
			writeError(w, http.StatusUnprocessableEntity, "the model declined this request")
			return generated{}, false
		}
		code := unfence(res.Text)
		if code == "" {
			writeError(w, http.StatusBadGateway, "AI returned no diagram")
			return generated{}, false
		}
		if talk != nil && talk(code) {
			return generated{code: code}, true
		}
		kind, checked, bad, err := s.checkAnswer(r.Context(), code)
		if err != nil {
			s.aiError(w, r, err)
			return generated{}, false
		}
		if len(bad) == 0 {
			return generated{code: code, kind: kind, frames: len(checked.Frames)}, true
		}
		problems = bad
		ask = retryPrompt(prompt, code, bad)
	}
	s.log.Info("ai diagram refused twice", "problems", len(problems))
	if len(problems) > 5 {
		problems = problems[:5]
	}
	writeJSON(w, http.StatusUnprocessableEntity, map[string]any{
		"error":    "the AI did not return a valid diagram",
		"code":     invalidDiagramCode,
		"problems": problems,
	})
	return generated{}, false
}

// checkAnswer reads one answer of the model: its type, the language's parser and the
// budget. bad says what is wrong with it, empty when it is good; err is a failure of the
// server, not of the answer.
func (s *Server) checkAnswer(ctx context.Context, code string) (kind string, checked dsl.Checked, bad []string, err error) {
	kind, ok := diagramType(code)
	if !ok {
		bad = append(bad, "1:1: the first line must be "+typeHeader+" and one of: "+typeNames())
	}
	check := s.checkDSL
	if check == nil {
		check = s.dsl.Check
	}
	for try := 1; ; try++ {
		checked, err = check(ctx, code)
		if !errors.Is(err, dsl.ErrBusy) || try >= checkTries {
			break
		}
		select {
		case <-ctx.Done():
			return kind, checked, nil, ctx.Err()
		case <-time.After(checkWait):
		}
	}
	var invalid *dsl.InvalidError
	switch {
	case errors.As(err, &invalid):
		return kind, checked, append(bad, problemLines(invalid.Problems)...), nil
	case errors.Is(err, dsl.ErrTimeout):
		// Too heavy to even read: the model is told to make it smaller, like any bad answer.
		return kind, checked, append(bad, "1:1: the code took too long to read: make the diagram smaller"), nil
	case err != nil:
		return kind, checked, nil, err
	}
	// The swimlane is not one of the types (#439): the model is told to answer with one of them.
	if checked.Kind == dsl.KindSwimlane {
		return kind, checked, append(bad, "1:1: the mode raia (swimlane) is not available to the AI: use one of the types, without the line raia"), nil
	}
	// Nor is the table (#440).
	if checked.Kind == dsl.KindTable {
		return kind, checked, append(bad, "1:1: the mode tabela (table) is not available to the AI: use one of the types, without the line tabela"), nil
	}
	// Nor is the grid (#441).
	if checked.Kind == dsl.KindGrid {
		return kind, checked, append(bad, "1:1: the mode grade (grid) is not available to the AI: use one of the types, without the line grade"), nil
	}
	// The type and the mode go together: sequencia is the sequence mode, and only it.
	sequence := checked.Kind == dsl.KindSequence
	switch {
	case ok && kind == "sequencia" && !sequence:
		bad = append(bad, "1:1: the type sequencia needs the sequence mode: the line sequencia, alone, before any node")
	case ok && kind != "sequencia" && sequence:
		bad = append(bad, "1:1: code that starts with sequencia is a sequence diagram: its type must be sequencia")
	}
	return kind, checked, append(bad, checked.OverBudget...), nil
}

// aiProviderView is one provider in the settings: whether the person has a key for it and
// the key's last four characters, never the key.
type aiProviderView struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	KeyExample string `json:"keyExample"`
	HasKey     bool   `json:"hasKey"`
	Hint       string `json:"hint"`
}

// aiStatusView is what the browser learns about AI. No key is ever in it: only whether
// there is one and its last four characters.
type aiStatusView struct {
	// WorkspaceEnabled is false when who administers the workspace turned the AI off in it.
	WorkspaceEnabled bool   `json:"workspaceEnabled"`
	Enabled          bool   `json:"enabled"`
	CreditEnabled    bool   `json:"creditEnabled"`
	BalanceMicro     int64  `json:"balanceMicro"`
	GrantedMicro     int64  `json:"grantedMicro"`
	OwnKeyAvailable  bool   `json:"ownKeyAvailable"`
	HasOwnKey        bool   `json:"hasOwnKey"`
	OwnKeyHint       string `json:"ownKeyHint"`
	// The key in use: which provider, its name and the model ("" = the provider's default).
	ActiveProvider string           `json:"activeProvider"`
	ActiveName     string           `json:"activeName"`
	ActiveModel    string           `json:"activeModel"`
	Providers      []aiProviderView `json:"providers"`
	// VisionEnabled: a photo or a PDF can be read (#149).
	VisionEnabled bool `json:"visionEnabled"`
}

func (s *Server) writeAIStatus(w http.ResponseWriter, r *http.Request, u store.User) {
	st, err := s.ai.Status(r.Context(), u.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	provs := make([]aiProviderView, 0, len(st.Providers))
	for _, p := range st.Providers {
		provs = append(provs, aiProviderView{ID: p.ID, Name: p.Name, KeyExample: p.KeyExample, HasKey: p.HasKey, Hint: p.Hint})
	}
	writeJSON(w, http.StatusOK, aiStatusView{
		WorkspaceEnabled: !s.aiOff(r.Context()),
		Enabled:          st.Enabled, CreditEnabled: st.CreditEnabled, BalanceMicro: st.BalanceMicro, GrantedMicro: st.GrantedMicro,
		OwnKeyAvailable: st.OwnKeyAvailable, HasOwnKey: st.HasOwnKey, OwnKeyHint: st.OwnKeyHint,
		ActiveProvider: st.ActiveProvider, ActiveName: st.ActiveName, ActiveModel: st.ActiveModel, Providers: provs,
		VisionEnabled: st.VisionEnabled,
	})
}

func (s *Server) handleAIStatus(w http.ResponseWriter, r *http.Request, u store.User) {
	s.writeAIStatus(w, r, u)
}

// handleSetAIKey stores the person's key for a provider. Without a provider it is OpenRouter,
// which is what the screen from before the choice sends.
func (s *Server) handleSetAIKey(w http.ResponseWriter, r *http.Request, u store.User) {
	var body struct {
		Provider string `json:"provider"`
		Key      string `json:"key"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4<<10)
	if !readJSON(w, r, &body) {
		return
	}
	if body.Provider == "" {
		body.Provider = ai.OpenRouter
	}
	if err := s.ai.SaveKey(r.Context(), u.ID, body.Provider, strings.TrimSpace(body.Key)); err != nil {
		s.aiError(w, r, err)
		return
	}
	noteOf(r).detail = map[string]any{"provider": body.Provider}
	s.writeAIStatus(w, r, u)
}

// handleDeleteAIKey removes the key of ?provider=, or the one in use without it.
func (s *Server) handleDeleteAIKey(w http.ResponseWriter, r *http.Request, u store.User) {
	provider := r.URL.Query().Get("provider")
	if err := s.ai.DeleteKey(r.Context(), u.ID, provider); err != nil {
		s.aiError(w, r, err)
		return
	}
	noteOf(r).detail = map[string]any{"provider": provider}
	s.writeAIStatus(w, r, u)
}

// handleAIModels lists the models the person's key may call at a provider. The list comes
// from the provider, asked with the stored key; the key does not leave the server.
func (s *Server) handleAIModels(w http.ResponseWriter, r *http.Request, u store.User) {
	models, def, err := s.ai.Models(r.Context(), u.ID, r.URL.Query().Get("provider"))
	if err != nil {
		s.aiError(w, r, err)
		return
	}
	if models == nil {
		models = []string{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"models": models, "default": def})
}

// handleSetAIChoice chooses which stored key the AI uses and with which model.
func (s *Server) handleSetAIChoice(w http.ResponseWriter, r *http.Request, u store.User) {
	var body struct {
		Provider string `json:"provider"`
		Model    string `json:"model"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4<<10)
	if !readJSON(w, r, &body) {
		return
	}
	if err := s.ai.SetChoice(r.Context(), u.ID, body.Provider, strings.TrimSpace(body.Model)); err != nil {
		s.aiError(w, r, err)
		return
	}
	s.writeAIStatus(w, r, u)
}

const aiOffMessage = "the AI is turned off in this workspace"

// The pace of AI calls by one person: each may cost money and holds a slot of the provider.
const (
	aiPerMinute = 20
	aiBurst     = 10
)

// aiOff reports whether the workspace of the request has the AI turned off. A request
// with no workspace, or whose workspace cannot be read, has it off.
func (s *Server) aiOff(ctx context.Context) bool {
	ws, found, err := s.workspace(ctx, store.WorkspaceOf(ctx), false)
	return err != nil || !found || !ws.AIEnabled
}

// aiOpen is the door of every call that reaches the model: the workspace has the AI on,
// and the person is within their pace. It answers for itself when it refuses.
func (s *Server) aiOpen(w http.ResponseWriter, r *http.Request, u store.User) bool {
	if s.aiOff(r.Context()) {
		writeError(w, http.StatusForbidden, aiOffMessage)
		return false
	}
	if !s.aiLimit.allow(u.ID) {
		w.Header().Set("Retry-After", "10")
		writeError(w, http.StatusTooManyRequests, "too many AI requests in a short time")
		return false
	}
	return true
}

// handleSetAIEnabled turns the AI on or off for the workspace.
func (s *Server) handleSetAIEnabled(w http.ResponseWriter, r *http.Request, u store.User) {
	r.Body = http.MaxBytesReader(w, r.Body, 1<<10)
	var body struct {
		Enabled *bool `json:"enabled"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	if body.Enabled == nil {
		writeError(w, http.StatusBadRequest, "enabled must be true or false")
		return
	}
	ws := store.WorkspaceOf(r.Context())
	if err := s.store.SetWorkspaceAI(r.Context(), ws, *body.Enabled); err != nil {
		s.fail(w, r, err)
		return
	}
	s.forgetUsers()
	noteOf(r).detail = map[string]any{"on": *body.Enabled}
	s.log.Info("workspace AI switched", "workspace", ws, "on", *body.Enabled, "by", u.ID)
	w.WriteHeader(http.StatusNoContent)
}
