package scene

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"sort"
	"strings"
)

// Limits for a file somebody uploads. web/src/engine/draw.ts has the same numbers.
const (
	MaxDocumentBytes = 64 << 20
	MaxElements      = 50_000
	MaxFiles         = 1_000
	// MaxDataURL fits a 20 MiB image, the upload limit of one file, in base64.
	MaxDataURL = 28 << 20
	MaxDepth   = 64
)

// ErrInvalidDocument wraps every reason a file is refused.
var ErrInvalidDocument = errors.New("invalid drawing file")

func invalid(format string, a ...any) error {
	return fmt.Errorf("%w: "+format, append([]any{ErrInvalidDocument}, a...)...)
}

// ImageTypes are the file types a drawing may embed.
var ImageTypes = map[string]bool{
	"image/png": true, "image/jpeg": true, "image/gif": true, "image/webp": true,
	"image/svg+xml": true, "image/bmp": true, "image/avif": true, "image/x-icon": true, "image/jfif": true,
}

var fileIDRe = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)

// ValidFileID reports whether id may name an embedded file.
func ValidFileID(id string) bool { return fileIDRe.MatchString(id) }

// Document is the content of a `.draw` file.
type Document struct {
	Type     string            `json:"type"`
	Version  int               `json:"version"`
	Elements []json.RawMessage `json:"elements"`
	AppState json.RawMessage   `json:"appState,omitempty"`
	Slides   []string          `json:"slides,omitempty"`
	Diagram  *DiagramStyle     `json:"diagram,omitempty"`
	Files    map[string]File   `json:"files"`
}

// excalidrawFile is the content of a `.excalidraw` file.
type excalidrawFile struct {
	Type     string            `json:"type"`
	Version  int               `json:"version"`
	Source   string            `json:"source"`
	Elements []json.RawMessage `json:"elements"`
	AppState json.RawMessage   `json:"appState,omitempty"`
	Files    map[string]File   `json:"files"`
}

// compressed lists the signatures of containers we never open: the formats are
// plain JSON, so nothing is ever decompressed.
var compressed = [][]byte{{0x1f, 0x8b}, []byte("PK\x03\x04"), []byte("\x89PNG"), {0x28, 0xb5, 0x2f, 0xfd}}

func checkBytes(data []byte) error {
	if len(data) > MaxDocumentBytes {
		return invalid("larger than %d bytes", MaxDocumentBytes)
	}
	for _, sig := range compressed {
		if bytes.HasPrefix(data, sig) {
			return invalid("compressed or binary content is not accepted")
		}
	}
	depth, inString, escaped := 0, false, false
	for _, c := range data {
		switch {
		case escaped:
			escaped = false
		case inString:
			escaped = c == '\\'
			inString = c != '"'
		case c == '"':
			inString = true
		case c == '{' || c == '[':
			if depth++; depth > MaxDepth {
				return invalid("nested deeper than %d levels", MaxDepth)
			}
		case c == '}' || c == ']':
			depth--
		}
	}
	return nil
}

func checkContent(elements []json.RawMessage, files map[string]File) error {
	if elements == nil {
		return invalid("no element list")
	}
	if len(elements) > MaxElements {
		return invalid("more than %d elements", MaxElements)
	}
	if len(files) > MaxFiles {
		return invalid("more than %d files", MaxFiles)
	}
	for id, f := range files {
		if !ValidFileID(id) {
			return invalid("bad file id")
		}
		if !ImageTypes[f.MimeType] {
			return invalid("file %s: unsupported type", id)
		}
		if len(f.DataURL) > MaxDataURL {
			return invalid("file %s: too large", id)
		}
		b64, ok := strings.CutPrefix(f.DataURL, "data:"+f.MimeType+";base64,")
		if !ok {
			return invalid("file %s: not a base64 data URL of its type", id)
		}
		if _, err := base64.StdEncoding.DecodeString(b64); err != nil {
			return invalid("file %s: bad base64", id)
		}
	}
	return nil
}

// checkElements validates elements already in the model against the schema.
func checkElements(elements []json.RawMessage) error {
	seen := make(map[string]bool, len(elements))
	for i, raw := range elements {
		var el Element
		if err := json.Unmarshal(raw, &el); err != nil {
			return invalid("element %d does not follow the schema", i)
		}
		if el.ID == "" || el.Kind == "" {
			return invalid("element %d has no id or kind", i)
		}
		if seen[el.ID] {
			return invalid("element %d repeats an id", i)
		}
		seen[el.ID] = true
	}
	return nil
}

// Decode reads an untrusted `.draw` file.
func Decode(data []byte) (Document, error) {
	var d Document
	if err := checkBytes(data); err != nil {
		return d, err
	}
	if err := json.Unmarshal(data, &d); err != nil {
		return d, invalid("not a JSON drawing")
	}
	if d.Type != DocumentType {
		return d, invalid("not a .draw file")
	}
	if d.Version != SchemaVersion {
		return d, invalid("unsupported schema version %d", d.Version)
	}
	if err := checkContent(d.Elements, d.Files); err != nil {
		return d, err
	}
	return d, checkElements(d.Elements)
}

// Import reads an untrusted `.excalidraw` file into the model.
func Import(data []byte) (Document, error) {
	var f excalidrawFile
	if err := checkBytes(data); err != nil {
		return Document{}, err
	}
	if err := json.Unmarshal(data, &f); err != nil {
		return Document{}, invalid("not a JSON drawing")
	}
	if f.Type != "excalidraw" {
		return Document{}, invalid("not a .excalidraw file")
	}
	if err := checkContent(f.Elements, f.Files); err != nil {
		return Document{}, err
	}
	d := Document{Type: DocumentType, Version: SchemaVersion, Elements: Model(f.Elements), AppState: f.AppState, Files: f.Files}
	return d, checkElements(d.Elements)
}

// Encode writes the `.draw` file.
func Encode(d Document) ([]byte, error) {
	d.Type, d.Version = DocumentType, SchemaVersion
	if d.Elements == nil {
		d.Elements = []json.RawMessage{}
	}
	if d.Files == nil {
		d.Files = map[string]File{}
	}
	return json.Marshal(d)
}

// Export writes the document as a `.excalidraw` file.
func Export(d Document) ([]byte, error) {
	f := excalidrawFile{Type: "excalidraw", Version: 2, Elements: Excalidraw(d.Elements), AppState: d.AppState, Files: d.Files}
	if f.Files == nil {
		f.Files = map[string]File{}
	}
	return json.Marshal(f)
}

// Groups lists the groups of the elements, each with the group that contains it.
func Groups(elements []json.RawMessage) []Group {
	var out []Group
	seen := map[string]bool{}
	for _, raw := range Model(elements) {
		var el Element
		if json.Unmarshal(raw, &el) != nil || el.Deleted {
			continue
		}
		for i, id := range el.Groups {
			if seen[id] {
				continue
			}
			seen[id] = true
			g := Group{ID: id}
			if i+1 < len(el.Groups) {
				g.Parent = el.Groups[i+1]
			}
			out = append(out, g)
		}
	}
	return out
}

// SlideOrder reads the slide positions a `.draw` element list carries. It must run
// on the elements as received: conversion to the model drops the position.
func SlideOrder(elements []json.RawMessage) []string {
	type slide struct {
		id  string
		pos int
	}
	var slides []slide
	for _, raw := range elements {
		var el struct {
			ID         string `json:"id"`
			Kind       string `json:"kind"`
			SlideIndex *int   `json:"slideIndex"`
		}
		if json.Unmarshal(raw, &el) != nil || el.ID == "" || el.Kind != KindSlide || el.SlideIndex == nil {
			continue
		}
		slides = append(slides, slide{el.ID, *el.SlideIndex})
	}
	sort.SliceStable(slides, func(i, j int) bool { return slides[i].pos < slides[j].pos })
	out := make([]string, len(slides))
	for i, s := range slides {
		out[i] = s.id
	}
	return out
}
