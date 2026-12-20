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

// attachmentAllowance is how many input tokens the hold counts for each attachment: the
// size of the file says little about its tokens (an image costs by its tiles, a PDF by its
// pages), so the hold counts a fixed ceiling above what a photo or ten pages cost.
const attachmentAllowance = 40_000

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
