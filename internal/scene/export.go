package scene

import (
	"bufio"
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
	"time"
)

// maxCreateBytes is how much JSON the app sends to create a drawing out of a file
// (internal/server, maxSceneBody): a drawing with more elements than that writes a file
// that no longer opens in one go.
const maxCreateBytes = 40 << 20

// ErrGone is what a DrawFile answers when its content is no longer there.
var ErrGone = errors.New("file is gone")

// DrawFile is an image stored with a drawing; Open brings its content when it is needed, or
// ErrGone before any of it.
type DrawFile struct {
	ID       string
	MimeType string
	Size     int64
	Created  time.Time
	Open     func() (io.Reader, error)
}

// DrawInfo says what WriteDraw wrote.
type DrawInfo struct {
	// Elements in the file, and how many were left out because the importer would refuse the
	// whole file for them (no id, repeated id, nested too deep) or the app no longer draws them.
	Elements, LeftOut int
	// Embedded are the ids of the images inside the file. The others are not used by the
	// drawing any more, or did not fit in what the importer reads.
	Embedded map[string]bool
	// Missing counts images the drawing uses that the file does not have.
	Missing int
	// Opens says that the importer takes the file; Why, when it does not, what is over.
	Opens bool
	Why   string
}

// appStateKeys are the canvas settings that travel with a drawing; web/src/editor/appState.ts
// has the same list.
var appStateKeys = []string{"viewBackgroundColor", "gridSize", "gridStep", "gridModeEnabled"}

// WriteDraw writes a stored drawing as a `.draw` file, with its images, without ever holding
// the file in memory: one element and one image at a time. elements is the stored list, in
// either shape. What the importer (web/src/engine/draw.ts) would refuse is left out, or told
// in the DrawInfo.
func WriteDraw(w io.Writer, elements []byte, appState json.RawMessage, slideOrder []string, files []DrawFile) (DrawInfo, error) {
	info := DrawInfo{Embedded: map[string]bool{}}
	out := &counter{w: bufio.NewWriterSize(w, 64<<10)}
	fmt.Fprintf(out, `{"type":%q,"version":%d,"elements":[`, DocumentType, SchemaVersion)

	position := make(map[string]int, len(slideOrder))
	for i, id := range slideOrder {
		if _, ok := position[id]; !ok {
			position[id] = i
		}
	}
	frames, used, seen := map[string]bool{}, map[string]bool{}, map[string]bool{}
	dec := json.NewDecoder(bytes.NewReader(elements))
	if t, err := dec.Token(); err != nil || t != json.Delim('[') {
		return info, errors.New("stored elements: not a list")
	}
	for dec.More() {
		var raw json.RawMessage
		if err := dec.Decode(&raw); err != nil {
			return info, fmt.Errorf("stored elements: %w", err)
		}
		o := asObject(raw)
		if o == nil {
			continue
		}
		if isModel(o) {
			o = toEngine(o)
		}
		if d := string(o["isDeleted"]); d != "" && d != "false" && d != "null" {
			continue // a tombstone is not part of the drawing
		}
		id, kind := asString(o["id"]), asString(o["type"])
		if keep, _ := safeEngine(o); !keep || id == "" || kind == "" || seen[id] {
			info.LeftOut++
			continue
		}
		file := asString(o["fileId"])
		el := fromEngine(o)
		if pos, ok := position[id]; ok && kind == "frame" {
			el["slideIndex"] = json.RawMessage(fmt.Sprint(pos))
		}
		b := encode(el)
		if deeper(b, MaxDepth-2) { // the file adds the object and the list around it
			info.LeftOut++
			continue
		}
		if info.Elements > 0 {
			_, _ = io.WriteString(out, ",")
		}
		_, _ = out.Write(b)
		seen[id] = true
		info.Elements++
		if kind == "frame" {
			frames[id] = true
		}
		if kind == "image" && file != "" {
			used[file] = true
		}
		if out.err != nil {
			return info, out.err
		}
	}
	elementBytes := out.n

	state := object{}
	for _, k := range appStateKeys {
		if v, ok := asObject(appState)[k]; ok && !deeper(v, 1) && len(v) <= 1<<10 {
			state[k] = v
		}
	}
	slides := []string{}
	for _, id := range slideOrder {
		if frames[id] {
			slides = append(slides, id)
			delete(frames, id) // an order that repeats an id says it once
		}
	}
	head, err := json.Marshal(slides)
	if err != nil {
		return info, err
	}
	fmt.Fprintf(out, `],"appState":%s,"slides":%s,"files":{`, encode(state), head)

	for _, f := range files {
		if !used[f.ID] || !ValidFileID(f.ID) || !ImageTypes[f.MimeType] || len(info.Embedded) >= MaxFiles {
			continue
		}
		prefix := "data:" + f.MimeType + ";base64,"
		url := int64(len(prefix) + base64.StdEncoding.EncodedLen(int(f.Size)))
		if url > MaxDataURL || out.n+url+1<<10 > MaxDocumentBytes {
			continue
		}
		data, err := f.Open()
		if errors.Is(err, ErrGone) {
			continue
		}
		if err != nil {
			return info, err
		}
		if len(info.Embedded) > 0 {
			_, _ = io.WriteString(out, ",")
		}
		// Every value here is of a closed alphabet: ValidFileID and ImageTypes.
		fmt.Fprintf(out, `"%s":{"id":"%s","mimeType":"%s","created":%d,"dataURL":"%s`, f.ID, f.ID, f.MimeType, f.Created.UnixMilli(), prefix)
		b64 := base64.NewEncoder(base64.StdEncoding, out)
		if _, err := io.Copy(b64, data); err != nil {
			return info, err
		}
		_ = b64.Close()
		_, _ = io.WriteString(out, `"}`)
		if out.err != nil {
			return info, out.err
		}
		info.Embedded[f.ID] = true
	}
	_, _ = io.WriteString(out, "}}\n")
	if out.err == nil {
		out.err = out.w.Flush()
	}
	info.Missing = len(used) - len(info.Embedded)
	switch {
	case info.Elements > MaxElements:
		info.Why = "elements"
	case elementBytes > maxCreateBytes || out.n > MaxDocumentBytes:
		info.Why = "size"
	case info.Missing > 0:
		info.Why = "images"
	}
	info.Opens = info.Why == "" || info.Why == "images"
	return info, out.err
}

// deeper reports whether the JSON value nests more than limit levels.
func deeper(raw []byte, limit int) bool {
	depth, inString := 0, false
	for i := 0; i < len(raw); i++ {
		switch c := raw[i]; {
		case inString:
			if c == '\\' {
				i++
			} else if c == '"' {
				inString = false
			}
		case c == '"':
			inString = true
		case c == '{' || c == '[':
			if depth++; depth > limit {
				return true
			}
		case c == '}' || c == ']':
			depth--
		}
	}
	return false
}

// counter counts what goes through and remembers the first error, so that a run of small
// writes is checked once.
type counter struct {
	w   *bufio.Writer
	n   int64
	err error
}

func (c *counter) Write(p []byte) (int, error) {
	if c.err != nil {
		return 0, c.err
	}
	n, err := c.w.Write(p)
	c.n += int64(n)
	c.err = err
	return n, err
}

// ImageExt is the extension of a file of this type; ".bin" for a type no drawing takes.
func ImageExt(mime string) string {
	switch {
	case !ImageTypes[mime]:
		return ".bin"
	case mime == "image/svg+xml":
		return ".svg"
	case mime == "image/jpeg", mime == "image/jfif":
		return ".jpg"
	case mime == "image/x-icon":
		return ".ico"
	}
	return "." + strings.TrimPrefix(mime, "image/")
}
