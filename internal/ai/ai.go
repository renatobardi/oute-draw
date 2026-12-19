// Package ai is the one door to the Claude API. Every use of AI goes through
// Service.Complete: it picks the key, makes the call, measures it and charges it.
package ai

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/anthropics/anthropic-sdk-go/v2"
	"github.com/anthropics/anthropic-sdk-go/v2/option"

	"github.com/renatobardi/oute-draw/internal/store"
)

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
)

// callTimeout bounds a call; a hold outlives it a little, then expires by itself.
const (
	callTimeout = 90 * time.Second
	holdTTL     = 3 * time.Minute
)

type Config struct {
	// PlatformKey is the house key (ANTHROPIC_API_KEY) that pays the credit.
	PlatformKey string
	Model       string
	// Box is nil when DRAW_SECRET_KEY is not set: there are no own keys then.
	Box *Box
	// BaseURL replaces the provider's address; only tests set it.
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

func (s *Service) client(key string) anthropic.Client {
	opts := []option.RequestOption{option.WithAPIKey(key), option.WithMaxRetries(0)}
	if s.cfg.HTTP != nil {
		opts = append(opts, option.WithHTTPClient(s.cfg.HTTP))
	}
	if s.cfg.BaseURL != "" {
		opts = append(opts, option.WithBaseURL(s.cfg.BaseURL))
	}
	return anthropic.NewClient(opts...)
}

// Status is what the settings and the AI dialog show. The key itself is not in it.
type Status struct {
	Enabled         bool
	CreditEnabled   bool
	BalanceMicro    int64
	OwnKeyAvailable bool
	HasOwnKey       bool
	OwnKeyHint      string
}

func (s *Service) Status(ctx context.Context, userID string) (Status, error) {
	st := Status{Enabled: s.Enabled(), CreditEnabled: s.CreditEnabled(), OwnKeyAvailable: s.OwnKeyEnabled()}
	if s.CreditEnabled() {
		if _, err := s.store.GrantAICredit(ctx, userID, InitialCredit); err != nil {
			return st, err
		}
		b, err := s.store.AICreditBalance(ctx, userID)
		if err != nil {
			return st, err
		}
		st.BalanceMicro = b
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

// SaveKey checks the key with a cheap call (listing one model, which costs nothing) and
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
	c := s.client(key)
	if _, err := c.Beta.Models.List(ctx, anthropic.BetaModelListParams{Limit: anthropic.Int(1)}); err != nil {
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
// which never carries a key: the SDK's errors hold the status and the body only.
func (s *Service) classify(err error, ownKey bool) error {
	var apiErr *anthropic.Error
	if !errors.As(err, &apiErr) {
		s.log.Error("ai request", "err", err)
		return ErrUnreachable
	}
	s.log.Error("ai request", "status", apiErr.StatusCode, "own_key", ownKey)
	switch apiErr.StatusCode {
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
	key, hold, holdAmount, own, err := s.pick(ctx, userID, req)
	if err != nil {
		return Result{}, err
	}
	ctx, cancel := context.WithTimeout(ctx, callTimeout)
	defer cancel()

	c := s.client(key)
	// A declined request is re-served by the fallback model inside the same call.
	resp, err := c.Beta.Messages.New(ctx, anthropic.BetaMessageNewParams{
		Model:        s.cfg.Model,
		MaxTokens:    req.MaxTokens,
		Betas:        []anthropic.AnthropicBeta{anthropic.AnthropicBetaServerSideFallback2026_07_01},
		Fallbacks:    anthropic.BetaFallbacksParamOfDefault(),
		OutputConfig: anthropic.BetaOutputConfigParam{Effort: anthropic.BetaOutputConfigEffortLow},
		System:       []anthropic.BetaTextBlockParam{{Text: req.System}},
		Messages: []anthropic.BetaMessageParam{
			anthropic.NewBetaUserMessage(anthropic.NewBetaTextBlock(req.Prompt)),
		},
	})
	if err != nil {
		s.release(hold)
		return Result{}, s.classify(err, own)
	}

	res := Result{ResponseID: resp.ID, OwnKey: own, Refused: resp.StopReason == anthropic.BetaStopReasonRefusal}
	steps := usageOf(resp)
	res.Model = steps[len(steps)-1].Model
	var out strings.Builder
	for _, block := range resp.Content {
		if t, ok := block.AsAny().(anthropic.BetaTextBlock); ok {
			out.WriteString(t.Text)
		}
	}
	res.Text = out.String()
	// The person's own key pays on their own account: nothing below touches the credit.
	if own {
		return res, nil
	}

	cost, costErr := Cost(steps)
	debit := store.AIDebit{
		UserID: userID, ResponseID: resp.ID, Model: res.Model, CostMicro: cost,
		InputTokens: sum(steps, func(u Usage) int64 { return u.Input }), OutputTokens: sum(steps, func(u Usage) int64 { return u.Output }),
		CacheReadTokens: sum(steps, func(u Usage) int64 { return u.CacheRead }), CacheWriteTokens: sum(steps, func(u Usage) int64 { return u.CacheWrite }),
	}
	if costErr != nil {
		// Not priced: refused and logged, never charged as zero. The house key already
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
	holdAmount = maxCost(len(req.System)+len(req.Prompt), req.MaxTokens)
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

// usageOf lists what each model that ran was asked to count. With a fallback the answer
// carries one step per attempt, each with its own model: that is the bill. Without
// steps, the top-level usage and the model that answered are the bill.
func usageOf(m *anthropic.BetaMessage) []Usage {
	var steps []Usage
	for _, it := range m.Usage.Iterations {
		if it.Type != "message" && it.Type != "fallback_message" {
			continue
		}
		steps = append(steps, Usage{Model: string(it.Model), Input: it.InputTokens, Output: it.OutputTokens,
			CacheRead: it.CacheReadInputTokens, CacheWrite: it.CacheCreationInputTokens})
	}
	if len(steps) == 0 {
		steps = []Usage{{Model: string(m.Model), Input: m.Usage.InputTokens, Output: m.Usage.OutputTokens,
			CacheRead: m.Usage.CacheReadInputTokens, CacheWrite: m.Usage.CacheCreationInputTokens}}
	}
	return steps
}

func sum(steps []Usage, f func(Usage) int64) int64 {
	var n int64
	for _, u := range steps {
		n += f(u)
	}
	return n
}
