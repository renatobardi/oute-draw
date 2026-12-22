package ai

import (
	"context"
	"encoding/base64"
	"net/http"
	"net/url"
)

// Anthropic has its own message format (the Messages API). Only a person's own key reaches
// it: the house key is OpenRouter's. It goes through the same HTTP client as every other
// provider, so a failure carries the status and nothing else.

// anthropicVersion is the version of the API these shapes were written against.
const anthropicVersion = "2023-06-01"

func anthropicHeaders(key string) map[string]string {
	return map[string]string{"x-api-key": key, "anthropic-version": anthropicVersion}
}

// anthropicModels lists the models the key may call, page by page.
func (s *Service) anthropicModels(ctx context.Context, p Provider, key string) ([]string, error) {
	var ids []string
	after := ""
	// The pages are bounded twice: by the size of the list shown and by a count of pages,
	// so an answer that always says "there is more" ends.
	for page := 0; page < 10 && len(ids) < maxModels; page++ {
		q := url.Values{"limit": {"1000"}}
		if after != "" {
			q.Set("after_id", after)
		}
		var out struct {
			Data []struct {
				ID string `json:"id"`
			} `json:"data"`
			HasMore bool   `json:"has_more"`
			LastID  string `json:"last_id"`
		}
		if err := s.send(ctx, s.base(p)+"/v1/models?"+q.Encode(), anthropicHeaders(key), http.MethodGet, nil, &out); err != nil {
			return nil, err
		}
		for _, m := range out.Data {
			ids = append(ids, m.ID)
		}
		if !out.HasMore || out.LastID == "" || out.LastID == after {
			break
		}
		after = out.LastID
	}
	return ids, nil
}

// The request and the answer of POST /v1/messages, with only what is used.
type (
	anthropicSource struct {
		Type      string `json:"type"`
		MediaType string `json:"media_type"`
		Data      string `json:"data"`
	}
	anthropicBlock struct {
		Type   string           `json:"type"`
		Text   string           `json:"text,omitempty"`
		Source *anthropicSource `json:"source,omitempty"`
	}
	anthropicMessage struct {
		Role    string           `json:"role"`
		Content []anthropicBlock `json:"content"`
	}
	anthropicRequest struct {
		Model     string             `json:"model"`
		MaxTokens int64              `json:"max_tokens"`
		System    []anthropicBlock   `json:"system,omitempty"`
		Messages  []anthropicMessage `json:"messages"`
	}
	anthropicResponse struct {
		ID         string `json:"id"`
		Model      string `json:"model"`
		StopReason string `json:"stop_reason"`
		Content    []struct {
			Type string `json:"type"`
			Text string `json:"text"`
		} `json:"content"`
		Usage struct {
			Input      int64 `json:"input_tokens"`
			Output     int64 `json:"output_tokens"`
			CacheRead  int64 `json:"cache_read_input_tokens"`
			CacheWrite int64 `json:"cache_creation_input_tokens"`
		} `json:"usage"`
	}
)

func (s *Service) anthropicComplete(ctx context.Context, p Provider, key, model string, req Request) (answer, error) {
	// Documents and images go before the text that asks about them.
	var blocks []anthropicBlock
	for _, a := range req.Attachments {
		src := &anthropicSource{Type: "base64", MediaType: a.MIME, Data: base64.StdEncoding.EncodeToString(a.Data)}
		kind := "image"
		if a.Kind == KindPDF {
			kind, src.MediaType = "document", "application/pdf"
		}
		blocks = append(blocks, anthropicBlock{Type: kind, Source: src})
	}
	blocks = append(blocks, anthropicBlock{Type: "text", Text: req.Prompt})
	in := anthropicRequest{Model: model, MaxTokens: req.MaxTokens, Messages: []anthropicMessage{{Role: "user", Content: blocks}}}
	if req.System != "" {
		in.System = []anthropicBlock{{Type: "text", Text: req.System}}
	}
	var resp anthropicResponse
	if err := s.send(ctx, s.base(p)+"/v1/messages", anthropicHeaders(key), http.MethodPost, in, &resp); err != nil {
		return answer{}, err
	}
	// A refusal is an answer with status 200: it is told apart by the stop reason.
	out := answer{id: resp.ID, model: resp.Model, refused: resp.StopReason == "refusal"}
	for _, block := range resp.Content {
		if block.Type == "text" {
			out.text += block.Text
		}
	}
	out.usage = Usage{Model: out.model, Input: resp.Usage.Input, Output: resp.Usage.Output,
		CacheRead: resp.Usage.CacheRead, CacheWrite: resp.Usage.CacheWrite}
	return out, nil
}
