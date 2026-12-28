package server

import (
	"archive/zip"
	"compress/flate"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"sync"
	"time"

	"github.com/renatobardi/oute-draw/internal/dsl"
	"github.com/renatobardi/oute-draw/internal/scene"
	"github.com/renatobardi/oute-draw/internal/store"
)

// Taking the data out (#284): a workspace as a .zip, and what is of one person as JSON. Both
// go out as they are read, a piece at a time (docs/retencao.md says what is in them).

const (
	// exportsPerHour and exportsBurst pace the exports of one workspace, and of one person.
	exportsPerHour = 6
	exportsBurst   = 3
	// exportSlots is how many exports the server writes at the same time.
	exportSlots = 2
	// exportStall is how long the reader may take none of the answer; exportTime, how long
	// the whole export may last. 700 MB in two hours is 0.8 Mbit/s.
	exportStall = time.Minute
	exportTime  = 2 * time.Hour
	// exportDocuments is how long one export may spend turning documents into Markdown; the
	// ones left go out as they are stored.
	exportDocuments = 2 * time.Minute
	documentTimeout = 20 * time.Second
	commentsPerPage = 200
	fileChunk       = 2 << 20
)

// running is the set of exports in progress, by key: one at a time for each.
type running struct {
	mu sync.Mutex
	m  map[string]bool
}

func newRunning() *running { return &running{m: map[string]bool{}} }

func (r *running) has(key string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.m[key]
}

func (r *running) start(key string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.m[key] {
		return false
	}
	r.m[key] = true
	return true
}

func (r *running) end(key string) {
	r.mu.Lock()
	delete(r.m, key)
	r.mu.Unlock()
}

// takeExport admits an export, or answers why not. With check it only answers whether one
// could start now, and takes nothing.
func (s *Server) takeExport(w http.ResponseWriter, r *http.Request, key string, check bool) (release func(), ok bool) {
	// A download is a GET, which the app's own origin check lets through: another site must
	// not be able to start one with an image tag, and spend the allowance.
	if site := r.Header.Get("Sec-Fetch-Site"); site != "" && site != "same-origin" && site != "none" {
		writeError(w, http.StatusForbidden, "cross-site request")
		return nil, false
	}
	refuse := func(status int, wait, msg string) (func(), bool) {
		w.Header().Set("Retry-After", wait)
		writeError(w, status, msg)
		return nil, false
	}
	if check {
		switch {
		case s.exporting.has(key):
			return refuse(http.StatusConflict, "60", "an export is already running")
		case s.exportLimit.left(key) < 1:
			return refuse(http.StatusTooManyRequests, "600", "too many exports in a short time")
		case len(s.exportSlot) == cap(s.exportSlot):
			return refuse(http.StatusServiceUnavailable, "60", "busy with other exports")
		}
		w.WriteHeader(http.StatusNoContent)
		return nil, false
	}
	if !s.exporting.start(key) {
		return refuse(http.StatusConflict, "60", "an export is already running")
	}
	select {
	case s.exportSlot <- struct{}{}:
	default:
		s.exporting.end(key)
		return refuse(http.StatusServiceUnavailable, "60", "busy with other exports")
	}
	release = func() {
		<-s.exportSlot
		s.exporting.end(key)
	}
	if !s.exportLimit.allow(key) {
		release()
		return refuse(http.StatusTooManyRequests, "600", "too many exports in a short time")
	}
	return release, true
}

// paced writes an answer that takes long. The server's deadlines are for ordinary requests:
// ReadTimeout, once past, cancels a request that is still being answered, and there is no
// WriteTimeout at all, so a reader that stops would hold the export for ever. Here the first
// is lifted and every write gets a deadline of its own, up to one for the whole.
type paced struct {
	w     http.ResponseWriter
	rc    *http.ResponseController
	stall time.Duration
	until time.Time
	next  time.Time
	n     int64
}

func newPaced(w http.ResponseWriter, stall, total time.Duration) *paced {
	p := &paced{w: w, rc: http.NewResponseController(w), stall: stall, until: time.Now().Add(total)}
	_ = p.rc.SetReadDeadline(time.Time{})
	return p
}

func (p *paced) Write(b []byte) (int, error) {
	now := time.Now()
	if now.After(p.until) {
		return 0, errors.New("the export took too long")
	}
	// Every write of a slow reader would otherwise set the deadline again.
	if now.After(p.next) {
		deadline := now.Add(p.stall)
		if deadline.After(p.until) {
			deadline = p.until
		}
		_ = p.rc.SetWriteDeadline(deadline)
		p.next = now.Add(p.stall / 20)
	}
	n, err := p.w.Write(b)
	p.n += int64(n)
	return n, err
}

// done sends what is left and gives the connection back without a deadline, for the next request.
func (p *paced) done() error {
	_ = p.rc.SetWriteDeadline(time.Now().Add(p.stall))
	err := p.rc.Flush()
	_ = p.rc.SetWriteDeadline(time.Time{})
	return err
}

// ---------------------------------------------------------------- the workspace

const exportReadme = `Exportação de um workspace do Draw

desenhos/      cada desenho num arquivo .draw, com as imagens dentro. Para abrir de novo: no Draw,
               Importar, e escolha os arquivos.
lixeira/       os desenhos que estavam na lixeira, no mesmo formato.
modelos/       os modelos do time, cada um num arquivo .draw, com as imagens dentro. Para abrir: no Draw,
               Importar, e escolha os arquivos. O nome, a etapa, a frase e o código de cada um estão no
               manifesto.
documentos/    o documento de cada desenho que tem um, em Markdown. As figuras não vão no texto: são
               partes do próprio desenho. Um documento que não pôde ser convertido vai em .yjs.json, os
               registros originais (Yjs, em base64).
comentarios/   os comentários de cada desenho, em JSON.
imagens/       as imagens guardadas que não estão dentro do .draw: as que o desenho não usa mais e as
               que passariam do tamanho que a importação aceita.
membros.json   as pessoas do workspace e o papel de cada uma.
manifesto.json a lista de tudo: o título, a coleção, o dono e as datas de cada desenho, e o arquivo dele.

O que não vai: o histórico de versões, os ícones e os estilos do time, os links de compartilhamento e de
incorporação, os tokens de API, os convites e as chaves de IA.
`

type exportImage struct {
	ID       string `json:"id"`
	MimeType string `json:"mimeType"`
	Bytes    int64  `json:"bytes"`
	// File is where the image is when it is not inside the drawing.
	File string `json:"file,omitempty"`
}

type exportDrawing struct {
	ID         string     `json:"id"`
	Title      string     `json:"title"`
	File       string     `json:"file"`
	Collection string     `json:"collection,omitempty"`
	Owner      string     `json:"owner,omitempty"`
	CreatedAt  time.Time  `json:"createdAt"`
	UpdatedAt  time.Time  `json:"updatedAt"`
	DeletedAt  *time.Time `json:"deletedAt,omitempty"`
	Elements   int        `json:"elements"`
	// LeftOut counts elements that would keep the file from being imported.
	LeftOut int `json:"elementsLeftOut,omitempty"`
	// Importable is false for a drawing past what the importer takes; Problem says what is
	// over ("elements", "size"), or "images" when some image is not inside the file.
	Importable   bool          `json:"importable"`
	Problem      string        `json:"problem,omitempty"`
	Images       []exportImage `json:"images,omitempty"`
	Document     string        `json:"document,omitempty"`
	Comments     string        `json:"comments,omitempty"`
	CommentCount int           `json:"commentCount"`
}

type exportCollection struct {
	Name      string    `json:"name"`
	CreatedAt time.Time `json:"createdAt"`
}

type exportManifest struct {
	Format      string             `json:"format"`
	Version     int                `json:"version"`
	ExportedAt  time.Time          `json:"exportedAt"`
	Workspace   map[string]string  `json:"workspace"`
	Members     int                `json:"members"`
	Collections []exportCollection `json:"collections"`
	Drawings    []exportDrawing    `json:"drawings"`
	Templates   []exportTemplate   `json:"templates"`
}

// exportTemplate is a template of the team in the manifest: what it is, and the file that holds its
// elements and images. The code, when it has one, is here.
type exportTemplate struct {
	ID         string        `json:"id"`
	Name       string        `json:"name"`
	Stage      string        `json:"stage"`
	Phrase     string        `json:"phrase,omitempty"`
	Code       string        `json:"code,omitempty"`
	File       string        `json:"file"`
	Author     string        `json:"author,omitempty"`
	CreatedAt  time.Time     `json:"createdAt"`
	Elements   int           `json:"elements"`
	LeftOut    int           `json:"elementsLeftOut,omitempty"`
	Importable bool          `json:"importable"`
	Problem    string        `json:"problem,omitempty"`
	Images     []exportImage `json:"images,omitempty"`
}

type exportMember struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Email string `json:"email"`
	Role  string `json:"role"`
	Title string `json:"title,omitempty"`
	Team  string `json:"team,omitempty"`
}

type exportComment struct {
	ID         string     `json:"id"`
	ThreadID   *string    `json:"threadId"`
	Author     string     `json:"author"`
	AuthorID   *string    `json:"authorId"`
	Guest      *bool      `json:"guest"`
	Body       string     `json:"body"`
	X          float64    `json:"x"`
	Y          float64    `json:"y"`
	CreatedAt  time.Time  `json:"createdAt"`
	ResolvedAt *time.Time `json:"resolvedAt"`
}

// handleExportWorkspace sends the whole workspace as a .zip. Its owner asks. With ?check=1
// (or a HEAD) it only says whether an export can start.
func (s *Server) handleExportWorkspace(w http.ResponseWriter, r *http.Request, u store.User) {
	id := store.WorkspaceOf(r.Context())
	release, ok := s.takeExport(w, r, "workspace:"+id, r.Method == http.MethodHead || r.URL.Query().Get("check") == "1")
	if !ok {
		noteOf(r).nothing = true // refused, or only asked whether it could
		return
	}
	defer release()
	ws, found, err := s.workspace(r.Context(), id, false)
	if err != nil || !found {
		s.fail(w, r, errors.Join(err, store.ErrNotFound))
		return
	}
	noteOf(r).begun = true
	start := time.Now()
	h := w.Header()
	h.Set("Content-Type", "application/zip")
	h.Set("Cache-Control", "no-store")
	// The slug has a closed alphabet (store.ValidSlug): nothing to escape.
	h.Set("Content-Disposition", fmt.Sprintf(`attachment; filename="draw-%s-%s.zip"`, ws.Slug, start.UTC().Format("2006-01-02")))
	out := newPaced(w, s.lim.exportStall, s.lim.exportTime)
	// The header goes at once: the proxies in front wait for it only so long.
	_ = out.rc.Flush()
	x := &exporter{s: s, ctx: r.Context(), userID: u.ID, ws: ws, zip: zip.NewWriter(out), names: newUniqueNames(), documents: exportDocuments}
	// Most of the bytes are images, already compressed, in base64: the fastest level takes
	// back what base64 adds, and the others cost time for nothing.
	x.zip.RegisterCompressor(zip.Deflate, func(w io.Writer) (io.WriteCloser, error) { return flate.NewWriter(w, flate.BestSpeed) })
	if err := errors.Join(x.write(), out.done()); err != nil {
		s.log.Warn("workspace export stopped", "workspace", id, "by", u.ID, "bytes", out.n, "after", time.Since(start).Round(time.Millisecond).String(), "err", err)
		// The status is long gone. Cutting the connection is what tells the browser that the
		// file is not whole; ending the answer would leave a broken .zip that looks finished.
		panic(http.ErrAbortHandler)
	}
	s.log.Info("workspace exported", "workspace", id, "by", u.ID, "drawings", len(x.manifest.Drawings), "bytes", out.n, "took", time.Since(start).Round(time.Millisecond).String())
}

type exporter struct {
	s         *Server
	ctx       context.Context
	userID    string
	ws        store.Workspace
	zip       *zip.Writer
	names     *uniqueNames
	documents time.Duration // what is left for turning documents into Markdown
	manifest  exportManifest
}

func (x *exporter) write() error {
	now := time.Now().UTC()
	x.manifest = exportManifest{
		Format: "oute-draw-workspace", Version: 1, ExportedAt: now,
		Workspace:   map[string]string{"slug": x.ws.Slug, "name": x.ws.Name},
		Collections: []exportCollection{}, Drawings: []exportDrawing{}, Templates: []exportTemplate{},
	}
	if err := x.entry("LEIA-ME.txt", func(w io.Writer) error { _, err := io.WriteString(w, exportReadme); return err }); err != nil {
		return err
	}
	people, err := x.s.store.ListMembers(x.ctx, x.ws.ID)
	if err != nil {
		return err
	}
	members := make([]exportMember, len(people))
	for i, p := range people {
		members[i] = exportMember{ID: p.ID, Name: p.Name, Email: p.Email, Role: p.Role, Title: p.Title, Team: p.Team}
	}
	x.manifest.Members = len(members)
	if err := x.json("membros.json", members); err != nil {
		return err
	}
	cols, err := x.s.store.ListCollections(x.ctx)
	if err != nil {
		return err
	}
	for _, c := range cols {
		x.manifest.Collections = append(x.manifest.Collections, exportCollection{Name: c.Name, CreatedAt: c.CreatedAt})
	}
	drawings, err := x.s.store.ExportScenes(x.ctx)
	if err != nil {
		return err
	}
	for _, d := range drawings {
		if err := x.allowed(); err != nil {
			return err
		}
		// A drawing deleted for good while the export runs is not in it.
		if err := x.drawing(d); err != nil && !errors.Is(err, store.ErrNotFound) {
			return fmt.Errorf("drawing %s: %w", d.ID, err)
		}
	}
	templates, err := x.s.store.ListTeamTemplates(x.ctx)
	if err != nil {
		return err
	}
	for _, t := range templates {
		if err := x.allowed(); err != nil {
			return err
		}
		// A template deleted while the export runs is not in it.
		if err := x.template(t); err != nil && !errors.Is(err, store.ErrNotFound) {
			return fmt.Errorf("template %s: %w", t.ID, err)
		}
	}
	// Last, so that it lists what is really there.
	if err := x.json("manifesto.json", x.manifest); err != nil {
		return err
	}
	return x.zip.Close()
}

// allowed looks again, between drawings, at whether the person may still do this: an export
// can last longer than their role.
func (x *exporter) allowed() error {
	ws, found, err := x.s.workspace(x.ctx, x.ws.ID, false)
	if err != nil {
		return err
	}
	role, err := x.s.roleIn(x.ctx, x.ws.ID, x.userID)
	if err != nil {
		return err
	}
	if !found || ws.Status == "deleting" || role != "owner" {
		return errors.New("who asked no longer owns the workspace")
	}
	return nil
}

func (x *exporter) entry(name string, fill func(io.Writer) error) error {
	w, err := x.zip.CreateHeader(&zip.FileHeader{Name: name, Method: zip.Deflate, Modified: x.manifest.ExportedAt})
	if err != nil {
		return err
	}
	return fill(w)
}

func (x *exporter) json(name string, v any) error {
	return x.entry(name, func(w io.Writer) error {
		enc := json.NewEncoder(w)
		enc.SetIndent("", "  ")
		return enc.Encode(v)
	})
}

func (x *exporter) drawing(d store.ExportScene) error {
	st := x.s.store
	elements, appState, order, err := st.StoredScene(x.ctx, d.ID)
	if err != nil {
		return err
	}
	stored, err := st.SceneFiles(x.ctx, d.ID)
	if err != nil {
		return err
	}
	name := x.names.of(fileName(d.Title))
	folder := "desenhos/"
	if d.DeletedAt != nil {
		folder = "lixeira/"
	}
	out := exportDrawing{
		ID: d.ID, Title: d.Title, File: folder + name + ".draw", Collection: d.Collection, Owner: d.OwnerName,
		CreatedAt: d.CreatedAt, UpdatedAt: d.UpdatedAt, DeletedAt: d.DeletedAt,
	}
	files := make([]scene.DrawFile, len(stored))
	for i, f := range stored {
		files[i] = scene.DrawFile{ID: f.ID, MimeType: f.MimeType, Size: f.Size, Created: f.CreatedAt, Open: func() (io.Reader, error) {
			r := &fileReader{size: f.Size, next: func(offset int64) ([]byte, error) { return st.FileChunk(x.ctx, d.ID, f.ID, offset, fileChunk) }}
			err := r.fill()
			if errors.Is(err, store.ErrNotFound) {
				return nil, scene.ErrGone
			}
			return r, err
		}}
	}
	var info scene.DrawInfo
	if err := x.entry(out.File, func(w io.Writer) error {
		info, err = scene.WriteDraw(w, elements, appState, order, files)
		return err
	}); err != nil {
		return err
	}
	elements = nil // up to tens of MB that the rest does not need
	out.Elements, out.LeftOut, out.Importable, out.Problem = info.Elements, info.LeftOut, info.Opens, info.Why

	imageNames := newUniqueNames()
	for _, f := range files {
		img := exportImage{ID: f.ID, MimeType: f.MimeType, Bytes: f.Size}
		if !info.Embedded[f.ID] {
			data, err := f.Open()
			if errors.Is(err, scene.ErrGone) {
				continue
			}
			if err != nil {
				return err
			}
			img.File = "imagens/" + name + "/" + imageNames.of(fileName(f.ID)) + scene.ImageExt(f.MimeType)
			if err := x.entry(img.File, func(w io.Writer) error { _, err := io.Copy(w, data); return err }); err != nil {
				return err
			}
		}
		out.Images = append(out.Images, img)
	}
	if out.Document, err = x.document(d.ID, name); err != nil {
		return err
	}
	if err := x.comments(d.ID, name, &out); err != nil {
		return err
	}
	x.manifest.Drawings = append(x.manifest.Drawings, out)
	return nil
}

// template writes a template of the team as a .draw file, with its images inside it, and lists it.
func (x *exporter) template(t store.TeamTemplate) error {
	st := x.s.store
	elements, appState, order, err := st.StoredTemplate(x.ctx, t.ID)
	if err != nil {
		return err
	}
	code, err := st.TemplateCode(x.ctx, t.ID)
	if err != nil {
		return err
	}
	stored, err := st.TemplateFiles(x.ctx, t.ID)
	if err != nil {
		return err
	}
	name := x.names.of(fileName(t.Name))
	out := exportTemplate{ID: t.ID, Name: t.Name, Stage: t.Stage, Phrase: t.Phrase, Code: code, File: "modelos/" + name + ".draw",
		Author: t.Author, CreatedAt: t.CreatedAt}
	files := make([]scene.DrawFile, len(stored))
	for i, f := range stored {
		files[i] = scene.DrawFile{ID: f.ID, MimeType: f.MimeType, Size: f.Size, Created: t.CreatedAt, Open: func() (io.Reader, error) {
			r := &fileReader{size: f.Size, next: func(offset int64) ([]byte, error) { return st.TemplateFileChunk(x.ctx, t.ID, f.ID, offset, fileChunk) }}
			err := r.fill()
			if errors.Is(err, store.ErrNotFound) {
				return nil, scene.ErrGone
			}
			return r, err
		}}
	}
	var info scene.DrawInfo
	if err := x.entry(out.File, func(w io.Writer) error {
		info, err = scene.WriteDraw(w, elements, appState, order, files)
		return err
	}); err != nil {
		return err
	}
	out.Elements, out.LeftOut, out.Importable, out.Problem = info.Elements, info.LeftOut, info.Opens, info.Why
	imageNames := newUniqueNames()
	for i, f := range stored {
		img := exportImage{ID: f.ID, MimeType: f.MimeType, Bytes: f.Size}
		if !info.Embedded[f.ID] {
			data, err := files[i].Open()
			if errors.Is(err, scene.ErrGone) {
				continue
			}
			if err != nil {
				return err
			}
			img.File = "imagens/modelos/" + name + "/" + imageNames.of(fileName(f.ID)) + scene.ImageExt(f.MimeType)
			if err := x.entry(img.File, func(w io.Writer) error { _, err := io.Copy(w, data); return err }); err != nil {
				return err
			}
		}
		out.Images = append(out.Images, img)
	}
	x.manifest.Templates = append(x.manifest.Templates, out)
	return nil
}

// fileReader reads a stored image a chunk at a time.
type fileReader struct {
	size, read int64
	chunk      []byte
	next       func(offset int64) ([]byte, error)
}

func (f *fileReader) fill() (err error) {
	f.chunk, err = f.next(f.read)
	f.read += int64(len(f.chunk))
	return err
}

func (f *fileReader) Read(p []byte) (int, error) {
	if len(f.chunk) == 0 {
		if f.read >= f.size {
			return 0, io.EOF
		}
		if err := f.fill(); err != nil {
			// Not ErrNotFound: half an image is not an image that is gone.
			return 0, fmt.Errorf("image cut in the middle: %v", err)
		}
		if len(f.chunk) == 0 {
			return 0, io.ErrUnexpectedEOF
		}
	}
	n := copy(p, f.chunk)
	f.chunk = f.chunk[n:]
	return n, nil
}

// retryBusy calls again, for as long as budget, a conversion that found no slot: agents read
// documents with the same engine, and the export waits rather than send one as stored.
func retryBusy(budget time.Duration, convert func() (string, error)) (string, error) {
	start := time.Now()
	text, err := convert()
	for errors.Is(err, dsl.ErrBusy) && time.Since(start) < budget {
		text, err = convert()
	}
	return text, err
}

// document writes the text of a drawing's document, and returns the name of the file; ""
// when there is none.
func (x *exporter) document(sceneID, name string) (string, error) {
	doc, err := x.s.store.GetDocument(x.ctx, sceneID)
	if err != nil || len(doc.Updates) == 0 {
		if errors.Is(err, store.ErrNotFound) {
			err = nil // gone since the drawing was written
		}
		return "", err
	}
	if x.documents > 0 {
		start := time.Now()
		done := x.s.documentTurns.export()
		text, err := retryBusy(x.documents, func() (string, error) { return x.s.docs.Markdown(x.ctx, doc.Updates) })
		done()
		x.documents -= time.Since(start)
		if x.ctx.Err() != nil {
			return "", x.ctx.Err()
		}
		if err == nil {
			if text == "" {
				return "", nil
			}
			file := "documentos/" + name + ".md"
			return file, x.entry(file, func(w io.Writer) error { _, err := io.WriteString(w, text); return err })
		}
		x.s.log.Warn("document exported as stored", "scene", sceneID, "err", err)
	}
	file := "documentos/" + name + ".yjs.json"
	return file, x.entry(file, func(w io.Writer) error {
		if _, err := io.WriteString(w, `{"format":"yjs-v1","field":"document","updates":[`); err != nil {
			return err
		}
		for i, u := range doc.Updates {
			sep := `,"`
			if i == 0 {
				sep = `"`
			}
			if _, err := io.WriteString(w, sep); err != nil {
				return err
			}
			b64 := base64.NewEncoder(base64.StdEncoding, w)
			_, _ = b64.Write(u)
			if err := b64.Close(); err != nil {
				return err
			}
			if _, err := io.WriteString(w, `"`); err != nil {
				return err
			}
		}
		_, err := io.WriteString(w, "]}\n")
		return err
	})
}

func (x *exporter) comments(sceneID, name string, out *exportDrawing) error {
	var last *store.Comment
	next := func() ([]exportComment, error) {
		page, err := x.s.store.CommentPage(x.ctx, sceneID, last, commentsPerPage)
		if err != nil || len(page) == 0 {
			return nil, err
		}
		last = &page[len(page)-1]
		list := make([]exportComment, len(page))
		for i, c := range page {
			list[i] = exportComment{ID: c.ID, ThreadID: c.ThreadID, Author: c.AuthorName, AuthorID: c.AuthorID, Guest: c.Guest, Body: c.Body, X: c.X, Y: c.Y, CreatedAt: c.CreatedAt, ResolvedAt: c.ResolvedAt}
		}
		return list, nil
	}
	first, err := next()
	if err != nil || len(first) == 0 {
		return err
	}
	out.Comments = "comentarios/" + name + ".json"
	return x.entry(out.Comments, func(w io.Writer) (err error) {
		out.CommentCount, err = writeList(w, first, next)
		return err
	})
}

// writeList writes a JSON list a page at a time: page is the first one, and next brings the
// others until an empty one.
func writeList[T any](w io.Writer, page []T, next func() ([]T, error)) (n int, err error) {
	if _, err := io.WriteString(w, "["); err != nil {
		return 0, err
	}
	for len(page) > 0 {
		for _, item := range page {
			b, err := json.Marshal(item)
			if err != nil {
				return n, err
			}
			sep := ",\n"
			if n == 0 {
				sep = "\n"
			}
			if _, err := io.WriteString(w, sep+string(b)); err != nil {
				return n, err
			}
			n++
		}
		if page, err = next(); err != nil {
			return n, err
		}
	}
	_, err = io.WriteString(w, "\n]\n")
	return n, err
}

// ---------------------------------------------------------------- the person

// handleExportAccount sends, as JSON, what the app keeps of the person who asks: the
// profile, the workspaces they are in, their personal library and what they wrote in comments.
func (s *Server) handleExportAccount(w http.ResponseWriter, r *http.Request, u store.User) {
	release, ok := s.takeExport(w, r, "user:"+u.ID, r.Method == http.MethodHead || r.URL.Query().Get("check") == "1")
	if !ok {
		return
	}
	defer release()
	ctx := r.Context()
	profile, err := s.store.Profile(ctx, u.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	spaces, err := s.store.Memberships(ctx, u.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	prefs, err := s.store.NotificationPrefs(ctx, u.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	library, err := s.store.Library(ctx, u.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	avatar := ""
	if png, _, err := s.store.AvatarPNG(ctx, u.ID); err == nil {
		avatar = "data:image/png;base64," + base64.StdEncoding.EncodeToString(png)
	} else if !errors.Is(err, store.ErrNotFound) {
		s.fail(w, r, err)
		return
	}
	next := func(last *store.PersonalComment) ([]store.PersonalComment, error) {
		return s.store.CommentsBy(ctx, u.ID, last, commentsPerPage)
	}
	first, err := next(nil)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	now := time.Now().UTC()
	accepted, err := s.store.Acceptances(ctx, u.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	fields := map[string]any{
		"format": "oute-draw-account", "version": 1, "exportedAt": now,
		"account": map[string]any{"id": u.ID, "createdAt": u.CreatedAt, "lastSeenAt": u.LastSeenAt},
		"profile": profile, "avatar": avatar, "workspaces": spaces, "notifications": prefs, "library": library,
	}
	if len(accepted) > 0 {
		fields["acceptances"] = accepted
	}
	head, err := json.Marshal(fields)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	h := w.Header()
	h.Set("Content-Type", "application/json")
	h.Set("Cache-Control", "no-store")
	h.Set("Content-Disposition", fmt.Sprintf(`attachment; filename="draw-meus-dados-%s.json"`, now.Format("2006-01-02")))
	out := newPaced(w, s.lim.exportStall, s.lim.exportTime)
	_, err = out.Write(append(head[:len(head)-1], `,"comments":`...))
	if err == nil {
		last := first
		_, err = writeList(out, first, func() (page []store.PersonalComment, err error) {
			page, err = next(&last[len(last)-1])
			last = page
			return page, err
		})
	}
	if err == nil {
		_, err = io.WriteString(out, "}\n")
	}
	if err := errors.Join(err, out.done()); err != nil {
		s.log.Warn("account export stopped", "user", u.ID, "err", err)
		panic(http.ErrAbortHandler)
	}
	s.log.Info("account exported", "user", u.ID, "bytes", out.n)
}
