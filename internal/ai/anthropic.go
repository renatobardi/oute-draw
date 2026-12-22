package ai

import (
	"context"
	"encoding/base64"
	"errors"

	"github.com/anthropics/anthropic-sdk-go/v2"
	"github.com/anthropics/anthropic-sdk-go/v2/option"
)

// Anthropic has its own message format, spoken here through its SDK. Only a person's own
// key reaches it: the house key is OpenRouter's.

func (s *Service) anthropicClient(p Provider, key string) anthropic.Client {
	// Nothing comes from the server's environment: a stray ANTHROPIC_BASE_URL or credential
	// there must never decide where a person's key goes or which key is sent.
	opts := []option.RequestOption{option.WithoutEnvironmentDefaults(), option.WithAPIKey(key), option.WithBaseURL(s.base(p))}
	if s.cfg.HTTP != nil {
		opts = append(opts, option.WithHTTPClient(s.cfg.HTTP))
	}
	return anthropic.NewClient(opts...)
}

// anthropicErr keeps of a failure only what the rest of the door reads: the status. The
// SDK's own error can quote the request, and nothing of a request may reach a log.
func anthropicErr(err error) error {
	var apiErr *anthropic.Error
	if errors.As(err, &apiErr) {
		return &providerError{status: apiErr.StatusCode}
	}
	return errors.New("anthropic request failed")
}

func (s *Service) anthropicModels(ctx context.Context, p Provider, key string) ([]string, error) {
	client := s.anthropicClient(p, key)
	var ids []string
	pager := client.Models.ListAutoPaging(ctx, anthropic.ModelListParams{})
	for pager.Next() && len(ids) < maxModels {
		ids = append(ids, pager.Current().ID)
	}
	if err := pager.Err(); err != nil {
		return nil, anthropicErr(err)
	}
	return ids, nil
}

func (s *Service) anthropicComplete(ctx context.Context, p Provider, key, model string, req Request) (answer, error) {
	client := s.anthropicClient(p, key)
	// Documents and images go before the text that asks about them.
	var blocks []anthropic.ContentBlockParamUnion
	for _, a := range req.Attachments {
		data := base64.StdEncoding.EncodeToString(a.Data)
		if a.Kind == KindPDF {
			blocks = append(blocks, anthropic.NewDocumentBlock(anthropic.Base64PDFSourceParam{Data: data}))
			continue
		}
		blocks = append(blocks, anthropic.NewImageBlockBase64(a.MIME, data))
	}
	blocks = append(blocks, anthropic.NewTextBlock(req.Prompt))
	resp, err := client.Messages.New(ctx, anthropic.MessageNewParams{
		Model:     anthropic.Model(model),
		MaxTokens: req.MaxTokens,
		System:    []anthropic.TextBlockParam{{Text: req.System}},
		Messages:  []anthropic.MessageParam{anthropic.NewUserMessage(blocks...)},
	})
	if err != nil {
		return answer{}, anthropicErr(err)
	}
	out := answer{id: resp.ID, model: string(resp.Model), refused: resp.StopReason == anthropic.StopReasonRefusal}
	for _, block := range resp.Content {
		if t, ok := block.AsAny().(anthropic.TextBlock); ok {
			out.text += t.Text
		}
	}
	out.usage = Usage{Model: out.model, Input: resp.Usage.InputTokens, Output: resp.Usage.OutputTokens,
		CacheRead: resp.Usage.CacheReadInputTokens, CacheWrite: resp.Usage.CacheCreationInputTokens}
	return out, nil
}
