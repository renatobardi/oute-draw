// Package ai is the one door to the AI provider (OpenRouter). Every use of AI goes through
// Service.Complete: it picks the key, makes the call, measures it and charges it.
package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"math"
	"net/http"
	"strings"
	"time"

	"github.com/renatobardi/oute-draw/internal/store"
)

// DefaultBaseURL is the OpenRouter API (OpenAI-compatible).
const DefaultBaseURL = "https://openrouter.ai/api/v1"

// maxBody bounds what is read from the provider: an answer is text, never megabytes.
const maxBody = 4 << 20

// What a caller may have to tell the person apart.
var (
	ErrNotConfigured    = errors.New("AI is not configured on this server")
	ErrNoCredit         = store.ErrNoCredit
	ErrKeysDisabled     = errors.New("own keys are off: DRAW_SECRET_KEY is not set")
	ErrBadKeyShape      = errors.New("that is not an API key")
	ErrKeyRejected      = errors.New("the provider rejected the key")
	ErrKeyUnreadable    = errors.New("the stored key does not open")
	ErrRateLimited      = errors.New("AI rate limit reached")
	ErrUpstream         = errors.New("AI request failed")
	ErrUnreachable      = errors.New("AI is unreachable")
	ErrHouseKeyRejected = errors.New("the server's AI credentials were rejected")
	// ErrNoVisionModel: an attachment came but DRAW_AI_VISION_MODEL is empty (#149).
	ErrNoVisionModel = errors.New("no vision model is configured: DRAW_AI_VISION_MODEL is empty")
)

// callTimeout bounds a call; a hold outlives it a little, then expires by itself.
const (
	callTimeout = 90 * time.Second
	holdTTL     = 3 * time.Minute
)

type Config struct {
	// PlatformKey is the house key (OPENROUTER_API_KEY) that pays the credit.
	PlatformKey string
	// Model must be one of the table (price.go); VisionModel is for image input (#149).
	Model       string
	VisionModel string
	// Box is nil when DRAW_SECRET_KEY is not set: there are no own keys then.
	Box *Box
	// BaseURL replaces DefaultBaseURL; only tests set it.
	BaseURL string
	HTTP    *http.Client
}

type Service struct {
	cfg   Config
	store *store.Store
	log   *slog.Logger
}

func New(cfg Config, st *store.Store, log *slog.Logger) *Service {
	return &Service{cfg: cfg, store: st, log: log}
}

// CreditEnabled: the house key exists, so each person has the initial credit.
func (s *Service) CreditEnabled() bool { return s.cfg.PlatformKey != "" }

// OwnKeyEnabled: people may keep their own key.
func (s *Service) OwnKeyEnabled() bool { return s.cfg.Box != nil }

// Enabled: there is some way to pay for a call.
func (s *Service) Enabled() bool { return s.CreditEnabled() || s.OwnKeyEnabled() }

// providerError is a non-2xx answer: the status only, never the body or a header, so a
// key cannot reach a log through it.
type providerError struct{ status int }

func (e *providerError) Error() string { return "provider answered " + http.StatusText(e.status) }

// do sends one request to the provider with the given key and decodes the JSON answer.
func (s *Service) do(ctx context.Context, key, method, path string, in, out any) error {
	var body io.Reader
	if in != nil {
		b, err := json.Marshal(in)
		if err != nil {
			return err
		}
		body = bytes.NewReader(b)
	}
	base := strings.TrimRight(s.cfg.BaseURL, "/")
	if base == "" {
		base = DefaultBaseURL
	}
	req, err := http.NewRequestWithContext(ctx, method, base+path, body)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+key)
	req.Header.Set("Accept", "application/json")
	if in != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	hc := s.cfg.HTTP
	if hc == nil {
		hc = http.DefaultClient
	}
	resp, err := hc.Do(req)
	if err != nil {
		// A transport error carries the URL, never the Authorization header.
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, maxBody))
		return &providerError{status: resp.StatusCode}
	}
	return json.NewDecoder(io.LimitReader(resp.Body, maxBody)).Decode(out)
}

// Status is what the settings and the AI dialog show. The key itself is not in it.
type Status struct {
	Enabled       bool
	CreditEnabled bool
	BalanceMicro  int64
	// GrantedMicro is what this person received once: people from before the grant
	// went from 3 dollars to 1 keep what they got.
	GrantedMicro    int64
	OwnKeyAvailable bool
	HasOwnKey       bool
	OwnKeyHint      string
	// VisionEnabled: a model that reads images is chosen (DRAW_AI_VISION_MODEL).
	VisionEnabled bool
}

func (s *Service) Status(ctx context.Context, userID string) (Status, error) {
	st := Status{Enabled: s.Enabled(), CreditEnabled: s.CreditEnabled(), OwnKeyAvailable: s.OwnKeyEnabled(), VisionEnabled: s.cfg.VisionModel != ""}
	if s.CreditEnabled() {
		if _, err := s.store.GrantAICredit(ctx, userID, InitialCredit); err != nil {
			return st, err
		}
		b, err := s.store.AICreditBalance(ctx, userID)
		if err != nil {
			return st, err
		}
		st.BalanceMicro = b
		if st.GrantedMicro, err = s.store.AICreditGranted(ctx, userID); err != nil {
			return st, err
		}
	}
	if s.OwnKeyEnabled() {
		k, err := s.store.AIKey(ctx, userID)
		switch {
		case err == nil:
			st.HasOwnKey, st.OwnKeyHint = true, k.Hint
		case !errors.Is(err, store.ErrNotFound):
			return st, err
		}
	}
	return st, nil
}

// SaveKey checks the key with a cheap call (GET /key, which costs nothing) and
// keeps it sealed. A key the provider refuses is not kept.
func (s *Service) SaveKey(ctx context.Context, userID, key string) error {
	if !s.OwnKeyEnabled() {
		return ErrKeysDisabled
	}
	if !ValidKeyShape(key) {
		return ErrBadKeyShape
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	var info struct {
		Data struct {
			Label string `json:"label"`
		} `json:"data"`
	}
	if err := s.do(ctx, key, http.MethodGet, "/key", nil, &info); err != nil {
		return s.classify(err, true)
	}
	sealed, err := s.cfg.Box.Seal(userID, key)
	if err != nil {
		return err
	}
	return s.store.SetAIKey(ctx, userID, store.AIUserKey{Ciphertext: sealed, Hint: Hint(key)})
}

func (s *Service) DeleteKey(ctx context.Context, userID string) error {
	return s.store.DeleteAIKey(ctx, userID)
}

// classify turns a provider failure into one of the errors above and logs the detail,
// which never carries a key: a provider error holds the status only.
func (s *Service) classify(err error, ownKey bool) error {
	var apiErr *providerError
	if !errors.As(err, &apiErr) {
		s.log.Error("ai request", "err", err)
		return ErrUnreachable
	}
	s.log.Error("ai request", "status", apiErr.status, "own_key", ownKey)
	switch apiErr.status {
	case http.StatusTooManyRequests:
		return ErrRateLimited
	case http.StatusUnauthorized, http.StatusForbidden:
		if ownKey {
			return ErrKeyRejected
		}
		return ErrHouseKeyRejected
	}
	return ErrUpstream
}

type Request struct {
	System    string
	Prompt    string
	MaxTokens int64
	// Attachments (a photo, a screenshot, a PDF) go to the vision model with the prompt. They
	// live in memory for this call only: nothing here writes them anywhere (#149).
	Attachments []Attachment
}

type Result struct {
	Text       string
	Refused    bool
	ResponseID string
	Model      string
	// CostMicro is what the call cost; it is debited only when OwnKey is false.
	CostMicro int64
	OwnKey    bool
}

// Complete runs one call. Order: the person's own key, then the credit, else ErrNoCredit.
func (s *Service) Complete(ctx context.Context, userID string, req Request) (Result, error) {
	// The team presets join the system text before the hold is sized, so they are paid for.
	model := s.cfg.Model
	if len(req.Attachments) > 0 {
		if s.cfg.VisionModel == "" {
			return Result{}, ErrNoVisionModel
		}
		model = s.cfg.VisionModel
	}
	req, err := s.withPresets(ctx, req)
	if err != nil {
		return Result{}, err
	}
	key, hold, holdAmount, own, err := s.pick(ctx, userID, req)
	if err != nil {
		return Result{}, err
	}
	ctx, cancel := context.WithTimeout(ctx, callTimeout)
	defer cancel()

	var resp chatResponse
	err = s.do(ctx, key, http.MethodPost, "/chat/completions", chatRequest{
		Model:     model,
		MaxTokens: req.MaxTokens,
		Messages: []chatMessage{
			{Role: "system", Content: req.System},
			{Role: "user", Content: userContent(req)},
		},
		// Asks OpenRouter to put the cost of the call in the answer.
		Usage: usageOption{Include: true},
	}, &resp)
	if err != nil {
		s.release(hold)
		return Result{}, s.classify(err, own)
	}

	res := Result{ResponseID: resp.ID, OwnKey: own, Model: resp.Model}
	if res.Model == "" {
		res.Model = model
	}
	if len(resp.Choices) > 0 {
		c := resp.Choices[0]
		res.Text = c.Message.Content
		res.Refused = c.FinishReason == "content_filter" || c.Message.Refusal != ""
	}
	usage := resp.usage(res.Model)
	// The person's own key pays on their own account: nothing below touches the credit.
	if own {
		return res, nil
	}

	// The cost the provider reports wins; without it the table prices the usage.
	cost, costErr := resp.costMicro(), error(nil)
	if cost <= 0 {
		cost, costErr = Cost([]Usage{usage})
	}
	// What was reserved is the most a call may take from the credit: a reported cost above
	// it is logged and charged as the reservation, so one answer cannot drain the balance.
	if costErr == nil && cost > holdAmount {
		s.log.Error("ai cost above the reserved ceiling, capped", "user", userID, "response", resp.ID,
			"reported_micro", cost, "charged_micro", holdAmount)
		cost = holdAmount
	}
	debit := store.AIDebit{
		UserID: userID, ResponseID: resp.ID, Model: res.Model, CostMicro: cost,
		InputTokens: usage.Input, OutputTokens: usage.Output,
		CacheReadTokens: usage.CacheRead, CacheWriteTokens: usage.CacheWrite,
	}
	if costErr != nil {
		// No cost in the answer and not in the table: refused and logged, never charged as
		// zero. The house key already
		// paid for the call, so the person is charged the ceiling reserved for it: a
		// model outside the table cannot be called for free again and again.
		debit.CostMicro = holdAmount
		s.log.Error("ai call not priced, charged the reserved ceiling", "user", userID, "response", resp.ID,
			"model", res.Model, "charged_micro", holdAmount, "err", costErr)
		if err := s.store.SettleAICredit(context.WithoutCancel(ctx), hold, debit); err != nil {
			s.release(hold)
			s.log.Error("ai debit failed", "user", userID, "response", resp.ID, "cost_micro", holdAmount, "err", err)
		}
		return Result{}, costErr
	}
	res.CostMicro = cost
	if err := s.store.SettleAICredit(context.WithoutCancel(ctx), hold, debit); err != nil {
		// The person gets the answer they already cost; the debit failed and is logged.
		s.release(hold)
		s.log.Error("ai debit failed", "user", userID, "response", resp.ID, "cost_micro", cost, "err", err)
	}
	return res, nil
}

// pick chooses the key and, for the house key, reserves the credit.
func (s *Service) pick(ctx context.Context, userID string, req Request) (key, hold string, holdAmount int64, own bool, err error) {
	if s.OwnKeyEnabled() {
		k, err := s.store.AIKey(ctx, userID)
		switch {
		case err == nil:
			plain, err := s.cfg.Box.Open(userID, k.Ciphertext)
			if err != nil {
				s.log.Error("ai own key does not open", "user", userID)
				return "", "", 0, true, ErrKeyUnreadable
			}
			return plain, "", 0, true, nil
		case !errors.Is(err, store.ErrNotFound):
			return "", "", 0, false, err
		}
	}
	if !s.CreditEnabled() {
		return "", "", 0, false, ErrNotConfigured
	}
	if _, err := s.store.GrantAICredit(ctx, userID, InitialCredit); err != nil {
		return "", "", 0, false, err
	}
	holdAmount = maxCost(len(req.System)+len(req.Prompt)+len(req.Attachments)*attachmentAllowance, req.MaxTokens)
	hold, err = s.store.ReserveAICredit(ctx, userID, holdAmount, holdTTL)
	if err != nil {
		return "", "", 0, false, err
	}
	return s.cfg.PlatformKey, hold, holdAmount, false, nil
}

func (s *Service) release(hold string) {
	if hold == "" {
		return
	}
	if err := s.store.ReleaseAICredit(context.Background(), hold); err != nil {
		s.log.Error("ai hold not released; it expires by itself", "err", err)
	}
}

// chatMessage's Content is a string, or the list of parts when the message carries an attachment.
type chatMessage struct {
	Role    string `json:"role"`
	Content any    `json:"content"`
}

type usageOption struct {
	Include bool `json:"include"`
}

type chatRequest struct {
	Model     string        `json:"model"`
	MaxTokens int64         `json:"max_tokens"`
	Messages  []chatMessage `json:"messages"`
	Usage     usageOption   `json:"usage"`
}

// chatResponse is the part of the OpenRouter answer that is read.
type chatResponse struct {
	ID      string `json:"id"`
	Model   string `json:"model"`
	Choices []struct {
		FinishReason string `json:"finish_reason"`
		Message      struct {
			Content string `json:"content"`
			Refusal string `json:"refusal"`
		} `json:"message"`
	} `json:"choices"`
	Usage struct {
		PromptTokens     int64    `json:"prompt_tokens"`
		CompletionTokens int64    `json:"completion_tokens"`
		Cost             *float64 `json:"cost"`
		PromptDetails    struct {
			Cached     int64 `json:"cached_tokens"`
			CacheWrite int64 `json:"cache_write_tokens"`
		} `json:"prompt_tokens_details"`
	} `json:"usage"`
}

// usage splits the prompt tokens into plain input, cache reads and cache writes.
func (r *chatResponse) usage(model string) Usage {
	u := r.Usage
	d := u.PromptDetails
	return Usage{Model: model, Input: max(u.PromptTokens-d.Cached-d.CacheWrite, 0), Output: u.CompletionTokens,
		CacheRead: d.Cached, CacheWrite: d.CacheWrite}
}

// costMicro is the cost the provider reported, in micro-dollars rounded up; 0 when it
// reported none or something that is not a plausible cost.
func (r *chatResponse) costMicro() int64 {
	c := r.Usage.Cost
	if c == nil || math.IsNaN(*c) || math.IsInf(*c, 0) || *c <= 0 || *c > 1_000_000 {
		return 0
	}
	return int64(math.Ceil(*c * MicroPerDollar))
}
