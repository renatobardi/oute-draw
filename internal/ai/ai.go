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
	"sync"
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
	// ErrInputTooLarge: the text of the request is over MaxInputTokens. Nothing was called.
	ErrInputTooLarge = errors.New("the request is too large for the AI")
	// ErrDailyLimit: what the house key pays in one day, for everybody, is used up.
	ErrDailyLimit = store.ErrDailyLimit
	// What the choice of provider and model can fail with.
	ErrUnknownProvider   = errors.New("unknown AI provider")
	ErrNoKeyForProvider  = errors.New("no key stored for this provider")
	ErrNoModel           = errors.New("no model chosen for this provider")
	ErrUnknownModel      = errors.New("the provider does not offer this model to this key")
	ErrAttachmentRefused = errors.New("the chosen model did not take the attachment")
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
	// Routing says which of OpenRouter's providers may serve a call (routing.go).
	Routing Routing
	// DailyLimitMicro is the most the house key pays in a day (UTC), for all the workspaces
	// together, in micro-dollars; 0 is no limit. A person's own key does not count.
	DailyLimitMicro int64
	// BaseURL replaces DefaultBaseURL; only tests set it.
	BaseURL string
	// BaseURLs replaces the address of a provider, by id; only tests set it.
	BaseURLs map[string]string
	HTTP     *http.Client
}

type Service struct {
	cfg   Config
	store *store.Store
	log   *slog.Logger

	// limitDay is the day the daily limit was last logged as reached.
	limitMu  sync.Mutex
	limitDay string
}

func New(cfg Config, st *store.Store, log *slog.Logger) *Service {
	return &Service{cfg: cfg, store: st, log: log}
}

// CreditEnabled: the house key exists, so each workspace has the initial credit.
func (s *Service) CreditEnabled() bool { return s.cfg.PlatformKey != "" }

// OwnKeyEnabled: people may keep their own key.
func (s *Service) OwnKeyEnabled() bool { return s.cfg.Box != nil }

// Enabled: there is some way to pay for a call.
func (s *Service) Enabled() bool { return s.CreditEnabled() || s.OwnKeyEnabled() }

// providerError is a non-2xx answer: the status only, never the body or a header, so a
// key cannot reach a log through it.
type providerError struct{ status int }

func (e *providerError) Error() string { return "provider answered " + http.StatusText(e.status) }

// do sends one request to an OpenAI-compatible provider with the given key and decodes the
// JSON answer. base is always an address of the provider list, never something a person typed.
func (s *Service) do(ctx context.Context, base, key, method, path string, in, out any) error {
	return s.send(ctx, strings.TrimRight(base, "/")+path, map[string]string{"Authorization": "Bearer " + key}, method, in, out)
}

// send is the one place a request leaves for a provider. headers carry the credential, in
// the form that provider reads it. A failure keeps the status only (providerError).
func (s *Service) send(ctx context.Context, url string, headers map[string]string, method string, in, out any) error {
	var body io.Reader
	if in != nil {
		b, err := json.Marshal(in)
		if err != nil {
			return err
		}
		body = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, url, body)
	if err != nil {
		return err
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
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

// ProviderStatus is one provider as the settings show it. The key itself is not in it.
type ProviderStatus struct {
	ID, Name, KeyExample string
	HasKey               bool
	Hint                 string
}

// Status is what the settings and the AI dialog show. No key is in it.
type Status struct {
	Enabled       bool
	CreditEnabled bool
	BalanceMicro  int64
	// BalanceMicro and GrantedMicro are of the workspace of the context: what is left and
	// what it received once (0 when it got none).
	GrantedMicro    int64
	OwnKeyAvailable bool
	// HasOwnKey: a stored key is in use; OwnKeyHint is its last four characters.
	HasOwnKey  bool
	OwnKeyHint string
	// Providers lists every provider, with the person's key in each when there is one.
	// ActiveProvider and ActiveModel say which key the AI uses ("" model = the default).
	Providers      []ProviderStatus
	ActiveProvider string
	ActiveName     string
	ActiveModel    string
	// VisionEnabled: an image or a PDF can be sent (the house's vision model is set, or the
	// person chose their own model, which is then asked to read it).
	VisionEnabled bool
}

func (s *Service) Status(ctx context.Context, userID string) (Status, error) {
	st := Status{Enabled: s.Enabled(), CreditEnabled: s.CreditEnabled(), OwnKeyAvailable: s.OwnKeyEnabled(), VisionEnabled: s.cfg.VisionModel != ""}
	if s.CreditEnabled() {
		if _, err := s.store.GrantAICredit(ctx, InitialCredit); err != nil {
			return st, err
		}
		b, err := s.store.AICreditBalance(ctx)
		if err != nil {
			return st, err
		}
		st.BalanceMicro = b
		if st.GrantedMicro, err = s.store.AICreditGranted(ctx); err != nil {
			return st, err
		}
	}
	if !s.OwnKeyEnabled() {
		return st, nil
	}
	keys, err := s.store.AIKeys(ctx, userID)
	if err != nil {
		return st, err
	}
	hints := map[string]string{}
	for _, k := range keys {
		hints[k.Provider] = k.Hint
	}
	for _, p := range providers {
		hint, has := hints[p.ID]
		st.Providers = append(st.Providers, ProviderStatus{ID: p.ID, Name: p.Name, KeyExample: p.KeyExample, HasKey: has, Hint: hint})
	}
	choice, err := s.store.AIChoice(ctx, userID)
	switch {
	case errors.Is(err, store.ErrNotFound):
		return st, nil
	case err != nil:
		return st, err
	}
	p, known := ProviderByID(choice.Provider)
	hint, has := hints[choice.Provider]
	if !known || !has {
		return st, nil
	}
	st.HasOwnKey, st.OwnKeyHint = true, hint
	st.ActiveProvider, st.ActiveName, st.ActiveModel = p.ID, p.Name, choice.Model
	// The calls run on the person's key: what reads an attachment is their model.
	_, vision, err := s.ownModels(p, choice.Model)
	st.VisionEnabled = err == nil && vision != ""
	return st, nil
}

// aad binds a sealed key to its owner and, for every provider but the first, to the provider:
// a ciphertext copied to another person's row, or to another provider's, does not open.
// OpenRouter keeps the person's id alone, as its keys were sealed before there was a choice.
func aad(userID, provider string) string {
	if provider == OpenRouter {
		return userID
	}
	return userID + "\x00" + provider
}

// SaveKey checks the key with a call that costs nothing and keeps it sealed. A key the
// provider refuses is not kept.
func (s *Service) SaveKey(ctx context.Context, userID, provider, key string) error {
	if !s.OwnKeyEnabled() {
		return ErrKeysDisabled
	}
	p, ok := ProviderByID(provider)
	if !ok {
		return ErrUnknownProvider
	}
	if !ValidKeyShape(key) {
		return ErrBadKeyShape
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	var err error
	if p.ID == OpenRouter {
		// GET /key answers 401 for a bad key; its list of models answers anyone.
		var info struct {
			Data struct {
				Label string `json:"label"`
			} `json:"data"`
		}
		err = s.do(ctx, s.base(p), key, http.MethodGet, "/key", nil, &info)
	} else {
		_, err = s.listModels(ctx, p, key)
	}
	if err != nil {
		// The check carries nothing but the key, so a 400 is about the key too: Google's
		// API answers a bad key with it, where the others answer 401.
		var apiErr *providerError
		if errors.As(err, &apiErr) && apiErr.status == http.StatusBadRequest {
			s.log.Error("ai request", "status", apiErr.status, "own_key", true)
			return ErrKeyRejected
		}
		return s.classify(err, true)
	}
	sealed, err := s.cfg.Box.Seal(aad(userID, p.ID), key)
	if err != nil {
		return err
	}
	return s.store.SetAIKey(ctx, userID, store.AIUserKey{Provider: p.ID, Ciphertext: sealed, Hint: Hint(key)})
}

// DeleteKey removes the person's key for a provider ("" = the one in use).
func (s *Service) DeleteKey(ctx context.Context, userID, provider string) error {
	if provider == "" {
		choice, err := s.store.AIChoice(ctx, userID)
		if errors.Is(err, store.ErrNotFound) {
			return nil
		}
		if err != nil {
			return err
		}
		provider = choice.Provider
	}
	if _, ok := ProviderByID(provider); !ok {
		return ErrUnknownProvider
	}
	return s.store.DeleteAIKey(ctx, userID, provider)
}

// ownKey opens the person's stored key for a provider.
func (s *Service) ownKey(ctx context.Context, userID string, p Provider) (string, error) {
	k, err := s.store.AIKey(ctx, userID, p.ID)
	if errors.Is(err, store.ErrNotFound) {
		return "", ErrNoKeyForProvider
	}
	if err != nil {
		return "", err
	}
	plain, err := s.cfg.Box.Open(aad(userID, p.ID), k.Ciphertext)
	if err != nil {
		s.log.Error("ai own key does not open", "user", userID, "provider", p.ID)
		return "", ErrKeyUnreadable
	}
	return plain, nil
}

// Models lists what the person's key may call at a provider, and the model used when
// they pick none ("" when they have to pick).
func (s *Service) Models(ctx context.Context, userID, provider string) (models []string, def string, err error) {
	if !s.OwnKeyEnabled() {
		return nil, "", ErrKeysDisabled
	}
	p, ok := ProviderByID(provider)
	if !ok {
		return nil, "", ErrUnknownProvider
	}
	key, err := s.ownKey(ctx, userID, p)
	if err != nil {
		return nil, "", err
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	models, err = s.listModels(ctx, p, key)
	if err != nil {
		return nil, "", s.classify(err, true)
	}
	def = p.DefaultModel
	if p.ID == OpenRouter {
		def = s.cfg.Model
	}
	return models, def, nil
}

// SetChoice makes one of the person's keys the one in use, with a model of the provider's
// own list ("" = the default). A name the provider does not offer to this key is refused.
func (s *Service) SetChoice(ctx context.Context, userID, provider, model string) error {
	if model != "" {
		if !ValidModelShape(model) {
			return ErrUnknownModel
		}
		models, _, err := s.Models(ctx, userID, provider)
		if err != nil {
			return err
		}
		found := false
		for _, m := range models {
			found = found || m == model
		}
		if !found {
			return ErrUnknownModel
		}
	} else if _, ok := ProviderByID(provider); !ok {
		return ErrUnknownProvider
	}
	err := s.store.SetAIChoice(ctx, userID, store.AIChoice{Provider: provider, Model: model})
	if errors.Is(err, store.ErrNotFound) {
		return ErrNoKeyForProvider
	}
	return err
}

// ownModels says which model a call on the person's own key runs: the one they chose, or
// the provider's default. The second value is the model for a call with an attachment.
func (s *Service) ownModels(p Provider, chosen string) (text, vision string, err error) {
	switch {
	case chosen != "":
		return chosen, chosen, nil
	case p.ID == OpenRouter:
		// As before there was a choice: the server's models, and no attachment without one.
		return s.cfg.Model, s.cfg.VisionModel, nil
	case p.DefaultModel != "":
		return p.DefaultModel, p.DefaultModel, nil
	}
	return "", "", ErrNoModel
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

// answer is what one call to a provider gave back, whatever its format.
type answer struct {
	text      string
	refused   bool
	id, model string
	usage     Usage
	// costMicro is the cost the provider reported itself; 0 when it reported none.
	costMicro int64
}

// source is who pays for a call and where it goes.
type source struct {
	provider Provider
	key      string
	// chosen is the model the person picked for their own key ("" = the default).
	chosen string
	own    bool
}

// Complete runs one call. Order: the person's own key, then the credit of the
// workspace of the context, else ErrNoCredit.
func (s *Service) Complete(ctx context.Context, userID string, req Request) (Result, error) {
	src, err := s.pick(ctx, userID)
	if err != nil {
		return Result{}, err
	}
	model, vision := s.cfg.Model, s.cfg.VisionModel
	if src.own {
		if model, vision, err = s.ownModels(src.provider, src.chosen); err != nil {
			return Result{}, err
		}
	}
	if len(req.Attachments) > 0 {
		if vision == "" {
			return Result{}, ErrNoVisionModel
		}
		model = vision
	}
	// The team presets join the system text before the hold is sized, so they are paid for.
	req, err = s.withPresets(ctx, req)
	if err != nil {
		return Result{}, err
	}
	input, err := ceilingOf(req)
	if err != nil {
		return Result{}, err
	}
	var hold string
	var holdAmount int64
	if !src.own {
		if _, err := s.store.GrantAICredit(ctx, InitialCredit); err != nil {
			return Result{}, err
		}
		holdAmount = maxCost(input, req.MaxTokens)
		if hold, err = s.store.ReserveAICredit(ctx, holdAmount, s.cfg.DailyLimitMicro, holdTTL); err != nil {
			if errors.Is(err, ErrDailyLimit) {
				s.warnDailyLimit()
			}
			return Result{}, err
		}
		// Who leaves in the middle does not stop the bill: the call goes to its end and is
		// charged, or it would be paid by the house and counted nowhere.
		ctx = context.WithoutCancel(ctx)
	}
	ctx, cancel := context.WithTimeout(ctx, callTimeout)
	defer cancel()

	var got answer
	if src.provider.Native == nativeAnthropic {
		got, err = s.anthropicComplete(ctx, src.provider, src.key, model, req)
	} else {
		got, err = s.chatComplete(ctx, src.provider, src.key, model, req)
	}
	if err != nil {
		s.release(ctx, hold)
		// A model the person chose themselves may not read images or PDFs: the provider
		// then refuses the request as malformed.
		var apiErr *providerError
		if src.own && len(req.Attachments) > 0 && errors.As(err, &apiErr) &&
			(apiErr.status == http.StatusBadRequest || apiErr.status == http.StatusNotFound || apiErr.status == http.StatusUnprocessableEntity) {
			s.log.Error("ai attachment refused", "status", apiErr.status, "provider", src.provider.ID)
			return Result{}, ErrAttachmentRefused
		}
		return Result{}, s.classify(err, src.own)
	}

	res := Result{ResponseID: got.id, OwnKey: src.own, Model: got.model, Text: got.text, Refused: got.refused}
	if res.Model == "" {
		res.Model = model
	}
	usage := got.usage
	usage.Model = res.Model
	// The person's own key pays on their own account: nothing below touches the credit.
	if src.own {
		return res, nil
	}

	// The cost the provider reports wins; without it the table prices the usage.
	cost, costErr := got.costMicro, error(nil)
	if cost <= 0 {
		cost, costErr = Cost([]Usage{usage})
	}
	// What was reserved is the most a call may take from the credit: a reported cost above
	// it is logged and charged as the reservation, so one answer cannot drain the balance.
	// The house pays the rest, and the day counts the whole of it.
	houseCost := cost
	if costErr == nil && cost > holdAmount {
		s.log.Error("ai cost above the reserved ceiling, capped", "user", userID, "response", got.id,
			"reported_micro", cost, "charged_micro", holdAmount)
		cost = holdAmount
	}
	debit := store.AIDebit{
		UserID: userID, ResponseID: got.id, Model: res.Model, CostMicro: cost, HouseCostMicro: houseCost,
		InputTokens: usage.Input, OutputTokens: usage.Output,
		CacheReadTokens: usage.CacheRead, CacheWriteTokens: usage.CacheWrite,
	}
	if costErr != nil {
		// No cost in the answer and not in the table: refused and logged, never charged as
		// zero. The house key already
		// paid for the call, so the person is charged the ceiling reserved for it: a
		// model outside the table cannot be called for free again and again.
		debit.CostMicro, debit.HouseCostMicro = holdAmount, holdAmount
		s.log.Error("ai call not priced, charged the reserved ceiling", "user", userID, "response", got.id,
			"model", res.Model, "charged_micro", holdAmount, "err", costErr)
		if err := s.store.SettleAICredit(context.WithoutCancel(ctx), hold, debit); err != nil {
			s.release(ctx, hold)
			s.log.Error("ai debit failed", "user", userID, "response", got.id, "cost_micro", holdAmount, "err", err)
		}
		return Result{}, costErr
	}
	res.CostMicro = cost
	if err := s.store.SettleAICredit(context.WithoutCancel(ctx), hold, debit); err != nil {
		// The person gets the answer they already cost; the debit failed and is logged.
		s.release(ctx, hold)
		s.log.Error("ai debit failed", "user", userID, "response", got.id, "cost_micro", cost, "err", err)
	}
	return res, nil
}

// warnDailyLimit logs once a day that the house key stopped paying.
func (s *Service) warnDailyLimit() {
	day := time.Now().UTC().Format(time.DateOnly)
	s.limitMu.Lock()
	first := s.limitDay != day
	s.limitDay = day
	s.limitMu.Unlock()
	if first {
		s.log.Warn("teto de gasto diário da IA atingido: a chave da casa não paga mais chamadas hoje (DRAW_AI_DAILY_LIMIT_USD)",
			"day_utc", day, "limit_micro", s.cfg.DailyLimitMicro)
	}
}

// chatComplete is one call in the OpenAI chat format, which every provider but one speaks.
func (s *Service) chatComplete(ctx context.Context, p Provider, key, model string, req Request) (answer, error) {
	in := chatRequest{
		Model:     model,
		MaxTokens: req.MaxTokens,
		Messages: []chatMessage{
			{Role: "system", Content: req.System},
			{Role: "user", Content: userContent(req)},
		},
	}
	if p.ID == OpenRouter {
		// Asks OpenRouter to put the cost of the call in the answer. The field is its own:
		// the other providers do not get it.
		in.Usage = &usageOption{Include: true}
		in.Provider = s.cfg.Routing.option()
	}
	var resp chatResponse
	if err := s.do(ctx, s.base(p), key, http.MethodPost, "/chat/completions", in, &resp); err != nil {
		return answer{}, err
	}
	out := answer{id: resp.ID, model: resp.Model, costMicro: resp.costMicro()}
	if len(resp.Choices) > 0 {
		c := resp.Choices[0]
		out.text = c.Message.Content
		out.refused = c.FinishReason == "content_filter" || c.Message.Refusal != ""
	}
	out.usage = resp.usage(out.model)
	return out, nil
}

// pick chooses who pays: the person's key in use, when they have one, else the house key.
func (s *Service) pick(ctx context.Context, userID string) (source, error) {
	if s.OwnKeyEnabled() {
		choice, err := s.store.AIChoice(ctx, userID)
		switch {
		case err == nil:
			if p, ok := ProviderByID(choice.Provider); ok {
				key, err := s.ownKey(ctx, userID, p)
				if err == nil {
					return source{provider: p, key: key, chosen: choice.Model, own: true}, nil
				}
				if !errors.Is(err, ErrNoKeyForProvider) {
					return source{own: true}, err
				}
			}
		case !errors.Is(err, store.ErrNotFound):
			return source{}, err
		}
	}
	if !s.CreditEnabled() {
		return source{}, ErrNotConfigured
	}
	house, _ := ProviderByID(OpenRouter)
	return source{provider: house, key: s.cfg.PlatformKey}, nil
}

// release drops the hold of a call that charged nothing. The context may be over (the call
// timed out, the person left): what it carries, the workspace, is what matters here.
func (s *Service) release(ctx context.Context, hold string) {
	if hold == "" {
		return
	}
	if err := s.store.ReleaseAICredit(context.WithoutCancel(ctx), hold); err != nil {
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
	Usage     *usageOption  `json:"usage,omitempty"`
	// Provider is OpenRouter's own field too: which providers may serve the call.
	Provider *providerOption `json:"provider,omitempty"`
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
