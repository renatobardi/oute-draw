package ai

import "encoding/base64"

// AttachmentKind says how the provider receives the file: as an image block or as a document.
type AttachmentKind string

const (
	KindImage AttachmentKind = "image"
	KindPDF   AttachmentKind = "pdf"
)

// Attachment is one file for the model. MIME is what the caller read from the bytes.
type Attachment struct {
	Kind AttachmentKind
	MIME string
	Data []byte
}

// What a request may take in, in tokens. A token of text has at least one byte, so the bytes
// are a ceiling above any tokenizer's count.
const (
	// MaxInputTokens is the largest text a call may carry. It is above the largest request
	// the app builds (a diagram at the ceiling of the language, with its second try) and
	// below the size from which the price of a token doubles (price.go, LongFrom).
	MaxInputTokens = 270_000
	// imageAllowance is counted for each image: the size of the file says little about its
	// tokens, and no model of the table takes that many for one.
	imageAllowance = 40_000
	// messageAllowance is what the format of the request adds to the text.
	messageAllowance = 1_000
)

// inputCeiling is the most tokens a request may turn into at the provider. Nothing in a PDF
// bounds its text (a page can show the same text again and again), so for one the ceiling is
// all that the model takes in.
type inputCeiling struct {
	tokens    int64
	unbounded bool
}

// ceilingOf measures a request; a text over MaxInputTokens is ErrInputTooLarge.
func ceilingOf(req Request) (inputCeiling, error) {
	text := len(req.System) + len(req.Prompt)
	if text > MaxInputTokens {
		return inputCeiling{}, ErrInputTooLarge
	}
	c := inputCeiling{tokens: int64(text) + messageAllowance}
	for _, a := range req.Attachments {
		if a.Kind == KindImage {
			c.tokens += imageAllowance
		} else {
			c.unbounded = true
		}
	}
	return c, nil
}

// Parts of a message in the OpenAI-compatible shape OpenRouter reads.
type (
	textPart struct {
		Type string `json:"type"`
		Text string `json:"text"`
	}
	imagePart struct {
		Type     string   `json:"type"`
		ImageURL imageURL `json:"image_url"`
	}
	imageURL struct {
		URL string `json:"url"`
	}
	filePart struct {
		Type string   `json:"type"`
		File fileBody `json:"file"`
	}
	fileBody struct {
		Filename string `json:"filename"`
		FileData string `json:"file_data"`
	}
)

// userContent is the text alone, or the text followed by one block per attachment.
func userContent(req Request) any {
	if len(req.Attachments) == 0 {
		return req.Prompt
	}
	parts := []any{textPart{Type: "text", Text: req.Prompt}}
	for _, a := range req.Attachments {
		url := "data:" + a.MIME + ";base64," + base64.StdEncoding.EncodeToString(a.Data)
		if a.Kind == KindPDF {
			parts = append(parts, filePart{Type: "file", File: fileBody{Filename: "document.pdf", FileData: url}})
			continue
		}
		parts = append(parts, imagePart{Type: "image_url", ImageURL: imageURL{URL: url}})
	}
	return parts
}
