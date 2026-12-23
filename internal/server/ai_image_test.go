package server

import (
	"bytes"
	"compress/zlib"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"mime/multipart"
	"net/textproto"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/renatobardi/oute-draw/internal/ai"
)

// withVision is the AI door with a vision model chosen, in front of the simulated provider.
func withVision(t *testing.T) *aiEnv {
	t.Helper()
	e := withAI(t, true, true)
	e.srv.ai = ai.New(ai.Config{
		PlatformKey: houseKey, Model: "openai/gpt-6-luna", VisionModel: visionTestModel,
		BaseURL: e.fake.srv.URL, HTTP: e.fake.srv.Client(),
	}, e.srv.store, e.srv.log)
	return e
}

func readTestdata(t *testing.T, name string) []byte {
	t.Helper()
	b, err := os.ReadFile("testdata/" + name)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

// form builds a multipart body with one file part, whatever name and type the client claims.
func form(t *testing.T, filename, declared string, data []byte, fields map[string]string) (body []byte, contentType string) {
	t.Helper()
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	h := textproto.MIMEHeader{}
	h.Set("Content-Disposition", fmt.Sprintf(`form-data; name="file"; filename=%q`, filename))
	h.Set("Content-Type", declared)
	part, err := mw.CreatePart(h)
	if err != nil {
		t.Fatal(err)
	}
	part.Write(data)
	for k, v := range fields {
		if err := mw.WriteField(k, v); err != nil {
			t.Fatal(err)
		}
	}
	mw.Close()
	return buf.Bytes(), mw.FormDataContentType()
}

func (e *aiEnv) sendFile(filename, declared string, data []byte, fields ...string) resp {
	e.t.Helper()
	f := map[string]string{}
	for i := 0; i+1 < len(fields); i += 2 {
		f[fields[i]] = fields[i+1]
	}
	body, ct := form(e.t, filename, declared, data, f)
	return e.do("POST", "/api/ai/image-to-diagram", person, body, "Content-Type", ct)
}

// A PDF with n pages. packed puts the page dictionaries in a compressed object stream, as
// PDF 1.5 writers do.
func makePDF(pages int, packed bool) []byte {
	var b bytes.Buffer
	b.WriteString("%PDF-1.5\n")
	if packed {
		var inner bytes.Buffer
		for i := 0; i < pages; i++ {
			fmt.Fprintf(&inner, "<< /Type /Page /Parent 1 0 R /Contents %d 0 R >>\n", i+10)
		}
		var z bytes.Buffer
		zw := zlib.NewWriter(&z)
		zw.Write(inner.Bytes())
		zw.Close()
		fmt.Fprintf(&b, "5 0 obj\n<< /Type /ObjStm /N %d /First 0 /Filter /FlateDecode /Length %d >>\nstream\n", pages, z.Len())
		b.Write(z.Bytes())
		b.WriteString("\nendstream\nendobj\n")
	} else {
		for i := 0; i < pages; i++ {
			fmt.Fprintf(&b, "%d 0 obj\n<< /Type /Page /Parent 1 0 R >>\nendobj\n", i+10)
		}
	}
	fmt.Fprintf(&b, "1 0 obj\n<< /Type /Pages /Count %d >>\nendobj\ntrailer\n<< /Root 1 0 R >>\nstartxref\n0\n%%%%EOF\n", pages)
	return b.Bytes()
}

// longDictPDF packs n pages in an object stream whose dictionary is long: the /Type /ObjStm
// mark sits more than 400 bytes before the keyword "stream".
func longDictPDF(n int) []byte {
	pad := "/Pad (" + strings.Repeat("x", 2000) + ")"
	return bytes.Replace(makePDF(n, true), []byte("/Type /ObjStm"), []byte("/Type /ObjStm "+pad), 1)
}

// evasivePDF packs packed pages in an object stream and adds loose loose ones, after a string
// that holds the keyword "stream" and a line break, to confuse a reader that looks for streams by the keyword.
func evasivePDF(packed, loose int) []byte {
	b := makePDF(packed, true)
	head := []byte("%PDF-1.5\n")
	trick := []byte("9 0 obj\n<< /Note (stream\n) >>\nendobj\n")
	var tail bytes.Buffer
	for i := 0; i < loose; i++ {
		fmt.Fprintf(&tail, "%d 0 obj\n<< /Type /Page >>\nendobj\n", 100+i)
	}
	body := bytes.TrimPrefix(b, head)
	return append(append(append(append([]byte(nil), head...), trick...), tail.Bytes()...), body...)
}

// bigImagesPDF is a PDF of n pages, each with a 1920x1080 RGB image stream (6.2 MB unpacked,
// small once deflated): what a PDF of screenshots looks like. The streams together unpack to
// more than the whole-file cap of pdfPages.
func bigImagesPDF(n int) []byte {
	var z bytes.Buffer
	zw := zlib.NewWriter(&z)
	zw.Write(make([]byte, 1920*1080*3))
	zw.Close()
	b := makePDF(n, false)
	b = bytes.TrimSuffix(b, []byte("%%EOF\n"))
	var out bytes.Buffer
	out.Write(b)
	for i := 0; i < n; i++ {
		fmt.Fprintf(&out, "%d 0 obj\n<< /Type /XObject /Subtype /Image /Width 1920 /Height 1080 /Filter /FlateDecode /Length %d >>\nstream\n", 300+i, z.Len())
		out.Write(z.Bytes())
		out.WriteString("\nendstream\nendobj\n")
	}
	out.WriteString("%%EOF\n")
	return out.Bytes()
}

// streamsThenObjStm is a PDF whose page dictionaries are only in an object stream that comes
// after n other streams, each unpacking to size bytes of fill (0: an image of zeros, 'a': text).
func streamsThenObjStm(n, size int, fill byte, pages int) []byte {
	raw := bytes.Repeat([]byte{fill}, size)
	var z bytes.Buffer
	zw := zlib.NewWriter(&z)
	zw.Write(raw)
	zw.Close()
	var out bytes.Buffer
	out.WriteString("%PDF-1.5\n")
	for i := 0; i < n; i++ {
		fmt.Fprintf(&out, "%d 0 obj\n<< /Filter /FlateDecode /Length %d >>\nstream\n", 300+i, z.Len())
		out.Write(z.Bytes())
		out.WriteString("\nendstream\nendobj\n")
	}
	packed := makePDF(pages, true)
	out.Write(bytes.TrimPrefix(packed, []byte("%PDF-1.5\n")))
	return out.Bytes()
}

// b64Head is the first 200 characters of a file in base64: enough to know it again.
func b64Head(b []byte) string { return base64.StdEncoding.EncodeToString(b)[:200] }

func padded(head []byte, size int) []byte {
	return append(append([]byte(nil), head...), make([]byte, size-len(head))...)
}

func TestAPhotoOfTheWhiteboardBecomesADiagramThroughTheSameValidation(t *testing.T) {
	e := withVision(t)
	photo := readTestdata(t, "quadro-branco.png")
	recorded := strings.TrimSpace(string(readTestdata(t, "quadro-branco.resposta.dsl")))
	e.fake.reply(recorded)

	a := e.answer(e.sendFile("foto.png", "image/png", photo, "prompt", "é a arquitetura do login"), 200)
	if a.Code != recorded || a.Type != "arquitetura" || a.Frames != 1 {
		t.Fatalf("answer = %+v", a)
	}
	// The code is the one the language's parser reads: the path of #147.
	if checked, err := e.srv.dsl.Check(t.Context(), a.Code); err != nil || len(checked.OverBudget) != 0 {
		t.Fatalf("check = %+v, %v", checked, err)
	}
	calls := e.fake.calls()
	if len(calls) != 1 {
		t.Fatalf("%d calls to the model", len(calls))
	}
	c := calls[0]
	if c.model != visionTestModel {
		t.Errorf("the model was %q, want the vision model", c.model)
	}
	if !strings.HasPrefix(c.system, ttdSystem) || !strings.Contains(c.system, "photo") {
		t.Errorf("the system prompt lacks the language or the input rule")
	}
	if !strings.Contains(c.prompt, "é a arquitetura do login") {
		t.Errorf("the hint did not reach the model: %q", c.prompt)
	}
	if len(c.files) != 1 || c.files[0].block != "image_url" || c.files[0].mime != "image/png" || !bytes.Equal(c.files[0].data, photo) {
		t.Fatalf("the model got %d files, first: %+v", len(c.files), c.files)
	}
	// Charged like any call: the grant minus the cost the provider reported.
	if got := e.balance(); got != 1_000_000-1_230 {
		t.Fatalf("balance = %d", got)
	}
}

func TestAPDFGoesToTheModelAsADocument(t *testing.T) {
	e := withVision(t)
	pdf := makePDF(3, false)
	a := e.answer(e.sendFile("arquitetura.pdf", "application/pdf", pdf), 200)
	if a.Type != "fluxo" {
		t.Fatalf("answer = %+v", a)
	}
	f := e.fake.calls()[0].files
	if len(f) != 1 || f[0].block != "file" || f[0].mime != "application/pdf" || !bytes.Equal(f[0].data, pdf) {
		t.Fatalf("files = %+v", f)
	}
}

func TestTheTypeIsReadFromTheBytesNotFromTheNameOrTheDeclaredType(t *testing.T) {
	e := withVision(t)
	photo := readTestdata(t, "quadro-branco.png")
	// A PNG that calls itself a PDF is read as a PNG; a PDF that calls itself a PNG, as a PDF.
	e.want(e.sendFile("falso.pdf", "application/pdf", photo), 200)
	e.want(e.sendFile("falso.png", "image/png", makePDF(2, false)), 200)
	// Neither the name nor the declared type is a reason to refuse or to accept.
	for _, c := range []struct {
		name, declared string
		data           []byte
	}{
		{"foto.png", "image/png", []byte("GIF89a....")},
		{"foto.png", "image/png", []byte("<svg xmlns='x'><script>alert(1)</script></svg>")},
		{"foto.jpg", "image/jpeg", []byte("MZ\x90\x00 executable")},
		{"foto.webp", "image/webp", []byte("RIFF\x00\x00\x00\x00WAVEfmt ")},
		{"foto.pdf", "application/pdf", []byte("  %PDF-1.4 with a space first")},
	} {
		r := e.sendFile(c.name, c.declared, c.data)
		assertRefused(t, r, "attachment_type")
	}
	calls := e.fake.calls()
	if len(calls) != 2 || calls[0].files[0].mime != "image/png" || calls[1].files[0].mime != "application/pdf" {
		t.Fatalf("calls = %d, want only the two that were read by their bytes", len(calls))
	}
	// JPEG and WebP are read by their bytes too.
	e.want(e.sendFile("a.bin", "application/octet-stream", append([]byte("\xff\xd8\xff\xe0"), 1, 2, 3)), 200)
	e.want(e.sendFile("b.bin", "application/octet-stream", []byte("RIFF\x04\x00\x00\x00WEBPVP8 ")), 200)
	if got := e.fake.calls(); got[2].files[0].mime != "image/jpeg" || got[3].files[0].mime != "image/webp" {
		t.Fatalf("types = %s, %s", got[2].files[0].mime, got[3].files[0].mime)
	}
}

// assertRefused checks the answer of a refused attachment: 400, the code, an English message
// that does not echo anything the client sent.
func assertRefused(t *testing.T, r resp, code string) {
	t.Helper()
	if r.status != 400 {
		t.Fatalf("status = %d, want 400; body %s", r.status, r.body)
	}
	var out map[string]string
	if err := json.Unmarshal(r.body, &out); err != nil {
		t.Fatalf("body %q: %v", r.body, err)
	}
	if out["code"] != code || out["error"] == "" || len(out) != 2 {
		t.Fatalf("answer = %v, want code %s", out, code)
	}
	if !strings.HasPrefix(r.header.Get("Content-Type"), "application/json") {
		t.Errorf("content type = %q", r.header.Get("Content-Type"))
	}
}

func TestHostileAttachmentsAreRefusedWith400AndNeverReachTheModel(t *testing.T) {
	e := withVision(t)
	e.status(person) // the account and its credit exist before the first file
	png := readTestdata(t, "quadro-branco.png")
	pngHead := png[:8]
	pdfHead := []byte("%PDF-1.4\n")
	cases := []struct {
		name string
		resp func() resp
		code string
	}{
		{"image over 5 MB", func() resp {
			return e.sendFile("a.png", "image/png", padded(pngHead, maxImageBytes+1))
		}, codeAttachmentTooLarge},
		{"PDF over 10 MB", func() resp {
			return e.sendFile("a.pdf", "application/pdf", append(makePDF(1, false), make([]byte, maxPDFBytes)...))
		}, codeAttachmentTooLarge},
		{"body of 40 MB", func() resp {
			return e.sendFile("a.png", "image/png", padded(pngHead, 40<<20))
		}, codeAttachmentTooLarge},
		{"PDF with 11 pages", func() resp { return e.sendFile("a.pdf", "application/pdf", makePDF(11, false)) }, codePDFTooManyPages},
		{"PDF with 40 pages in an object stream", func() resp { return e.sendFile("a.pdf", "application/pdf", makePDF(40, true)) }, codePDFTooManyPages},
		{"PDF cut short", func() resp {
			return e.sendFile("a.pdf", "application/pdf", makePDF(3, false)[:60])
		}, codePDFCorrupt},
		{"PDF with the header only", func() resp {
			return e.sendFile("a.pdf", "application/pdf", append(pdfHead, "%%EOF\n"...))
		}, codePDFCorrupt},
		{"PDF with no end mark", func() resp {
			return e.sendFile("a.pdf", "application/pdf", bytes.TrimSuffix(makePDF(3, false), []byte("%%EOF\n")))
		}, codePDFCorrupt},
		{"PDF with 40 pages and a long dictionary on the object stream", func() resp {
			return e.sendFile("a.pdf", "application/pdf", longDictPDF(40))
		}, codePDFTooManyPages},
		{"PDF with 40 packed pages, 3 loose and a (stream\\n) string before", func() resp {
			return e.sendFile("a.pdf", "application/pdf", evasivePDF(40, 3))
		}, codePDFTooManyPages},
		{"PDF with 40 pages and 'obj' in a string after /Type /ObjStm", func() resp {
			b := bytes.Replace(makePDF(40, true), []byte("/Type /ObjStm"), []byte("/Type /ObjStm /S (obj endobj)"), 1)
			return e.sendFile("a.pdf", "application/pdf", b)
		}, codePDFTooManyPages},
		{"PDF of 11 pages of big images", func() resp { return e.sendFile("a.pdf", "application/pdf", bigImagesPDF(11)) }, codePDFTooManyPages},
		{"1000 bombs of zeros, then an object stream of 40 pages", func() resp {
			return e.sendFile("a.pdf", "application/pdf", streamsThenObjStm(1000, 4<<20, 0, 40))
		}, codePDFTooManyPages},
		{"10 images, then an object stream of 11 pages", func() resp {
			return e.sendFile("a.pdf", "application/pdf", streamsThenObjStm(10, 1920*1080*3, 0, 11))
		}, codePDFTooManyPages},
		{"text bombs that use up the budget before the object stream", func() resp {
			return e.sendFile("a.pdf", "application/pdf", streamsThenObjStm(20, 4<<20, 'a', 40))
		}, codePDFCorrupt},
		{"PDF with a broken object stream", func() resp {
			bad := bytes.Replace(makePDF(3, true), []byte("stream\nx"), []byte("stream\nNOT-ZLIB-DATA-NOT-ZLIB"), 1)
			return e.sendFile("a.pdf", "application/pdf", bad)
		}, codePDFCorrupt},
		{"file is empty", func() resp { return e.sendFile("a.png", "image/png", nil) }, codeAttachmentMissing},
		{"no file field", func() resp {
			var buf bytes.Buffer
			mw := multipart.NewWriter(&buf)
			mw.WriteField("prompt", "só texto")
			mw.Close()
			return e.do("POST", "/api/ai/image-to-diagram", person, buf.Bytes(), "Content-Type", mw.FormDataContentType())
		}, codeAttachmentMissing},
		{"not a form", func() resp {
			return e.do("POST", "/api/ai/image-to-diagram", person, map[string]string{"file": "x"})
		}, codeAttachmentMissing},
		{"a broken form", func() resp {
			return e.do("POST", "/api/ai/image-to-diagram", person, []byte("--x\r\nContent-Disposition: form-data; name=\"file\"\r\n\r\nabc"), "Content-Type", "multipart/form-data; boundary=x")
		}, codeAttachmentMissing},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) { assertRefused(t, c.resp(), c.code) })
	}
	t.Run("two files", func(t *testing.T) {
		var buf bytes.Buffer
		mw := multipart.NewWriter(&buf)
		for i := 0; i < 2; i++ {
			p, _ := mw.CreateFormFile("file", "a.png")
			p.Write(png)
		}
		mw.Close()
		assertRefused(t, e.do("POST", "/api/ai/image-to-diagram", person, buf.Bytes(), "Content-Type", mw.FormDataContentType()), codeAttachmentMissing)
	})
	t.Run("hint over 4000 characters", func(t *testing.T) {
		r := e.sendFile("a.png", "image/png", png, "prompt", strings.Repeat("ã", 4001))
		if r.status != 400 {
			t.Fatalf("status = %d: %s", r.status, r.body)
		}
	})
	if n := len(e.fake.calls()); n != 0 {
		t.Fatalf("%d refused files reached the model", n)
	}
	if got := e.balance(); got != 1_000_000 {
		t.Fatalf("balance = %d: a refused file must cost nothing", got)
	}
}

func TestTheLimitsAreInclusive(t *testing.T) {
	e := withVision(t)
	png := readTestdata(t, "quadro-branco.png")
	e.want(e.sendFile("a.png", "image/png", padded(png[:8], maxImageBytes)), 200)
	e.want(e.sendFile("a.pdf", "application/pdf", makePDF(10, false)), 200)
	e.want(e.sendFile("a.pdf", "application/pdf", makePDF(10, true)), 200)
	// A real PDF of 10 screenshots unpacks to more than the counting cap and is not refused for it.
	e.want(e.sendFile("capturas.pdf", "application/pdf", bigImagesPDF(10)), 200)
	// ...and so is one whose pages are in an object stream that comes after the images.
	e.want(e.sendFile("capturas2.pdf", "application/pdf", streamsThenObjStm(10, 1920*1080*3, 0, 10)), 200)
}

func TestAStreamThatOnlyLooksLikeZlibIsSkippedNotRefused(t *testing.T) {
	// Two bytes of a zlib header, then bytes that do not inflate: an image or a font, not a corrupt PDF.
	pdf := bytes.Replace(makePDF(3, false), []byte("1 0 obj"), []byte("2 0 obj\n<< /Length 9 >>\nstream\n\x78\x9c garbage \nendstream\nendobj\n1 0 obj"), 1)
	if got, err := pdfPages(pdf); err != nil || got != 3 {
		t.Fatalf("pages = %d, %v; want 3", got, err)
	}
}

func TestTheAnswerNeverEchoesWhatTheClientSent(t *testing.T) {
	e := withVision(t)
	hostile := `"><img src=x onerror=alert(1)>`
	for _, r := range []resp{
		e.sendFile(hostile+".png", "text/html", []byte("<script>alert(1)</script>")),
		e.sendFile(hostile+".pdf", "application/pdf", []byte("%PDF-1.4 "+hostile)),
	} {
		assertRefused(t, r, r.codeOf(t))
		if bytes.Contains(r.body, []byte("onerror")) || bytes.Contains(r.body, []byte("script")) {
			t.Fatalf("the answer echoes the input: %s", r.body)
		}
	}
	// A good file with a hostile name and hint: the answer is the diagram, nothing of the name.
	r := e.sendFile(hostile+".png", "image/png", readTestdata(t, "quadro-branco.png"), "prompt", hostile)
	e.want(r, 200)
	if bytes.Contains(r.body, []byte("onerror")) || !strings.HasPrefix(r.header.Get("Content-Type"), "application/json") {
		t.Fatalf("answer = %s", r.body)
	}
}

func (r resp) codeOf(t *testing.T) string {
	t.Helper()
	var out map[string]string
	if err := json.Unmarshal(r.body, &out); err != nil {
		t.Fatal(err)
	}
	return out["code"]
}

func TestTheSecondAttemptCarriesTheFileAgain(t *testing.T) {
	e := withVision(t)
	photo := readTestdata(t, "quadro-branco.png")
	e.fake.reply("// tipo: fluxo\na \"A\"\na > b", strings.TrimSpace(string(readTestdata(t, "quadro-branco.resposta.dsl"))))
	e.want(e.sendFile("a.png", "image/png", photo), 200)
	calls := e.fake.calls()
	if len(calls) != 2 || !strings.Contains(calls[1].prompt, "Your previous answer was refused") {
		t.Fatalf("calls = %+v", calls)
	}
	for i, c := range calls {
		if c.model != visionTestModel || len(c.files) != 1 || !bytes.Equal(c.files[0].data, photo) {
			t.Errorf("call %d: model %q, %d files", i, c.model, len(c.files))
		}
	}
	// A file that makes the model fail twice is the same 422 as for text, and both calls are charged.
	e.fake.reply("x > y", "x > y")
	r := e.sendFile("a.png", "image/png", photo)
	if a := e.answer(r, 422); a.Reason != "invalid_diagram" || len(a.Problems) == 0 {
		t.Fatalf("answer = %s", r.body)
	}
}

func TestWithoutAVisionModelTheFileIsNotSentAnywhere(t *testing.T) {
	e := withAI(t, true, true) // no vision model
	e.status(person)
	if e.status(person).VisionEnabled {
		t.Fatal("the status says vision is on")
	}
	r := e.sendFile("a.png", "image/png", readTestdata(t, "quadro-branco.png"))
	if r.status != 501 || r.codeOf(t) != "vision_not_configured" {
		t.Fatalf("answer = %d %s", r.status, r.body)
	}
	if len(e.fake.calls()) != 0 || e.balance() != 1_000_000 {
		t.Fatal("a call was made or charged without a vision model")
	}
	// The text keeps working with the text model.
	e.want(e.ask("fluxo de login"), 200)
	if c := e.fake.calls(); len(c) != 1 || c[0].model != "openai/gpt-6-luna" || len(c[0].files) != 0 {
		t.Fatalf("calls = %+v", c)
	}
	if !withVision(t).status(person).VisionEnabled {
		t.Fatal("the status says vision is off")
	}
}

func TestWithoutAnyAIConfiguredTheRouteIs501(t *testing.T) {
	e := withAI(t, false, false)
	r := e.sendFile("a.png", "image/png", readTestdata(t, "quadro-branco.png"))
	e.want(r, 501)
}

func TestNothingOfTheFileStaysInTheDatabaseOrOnTheDisk(t *testing.T) {
	tmp := t.TempDir()
	t.Setenv("TMPDIR", tmp)
	e := withVision(t)
	marker := []byte("ANEXO-SECRETO-149-" + strings.Repeat("Zq", 8))
	photo := append(readTestdata(t, "quadro-branco.png"), marker...)
	pdf := append(makePDF(2, false), []byte("\n% "+string(marker)+"\n")...)
	needles := map[string][]byte{
		"marker": marker, "marker in hex": []byte(hex.EncodeToString(marker)),
		"file in base64": []byte(b64Head(photo)),
		"pdf in base64":  []byte(b64Head(pdf)),
	}

	// A good one, a refused one, one the model gets wrong twice, and a PDF.
	e.want(e.sendFile("quadro.png", "image/png", photo), 200)
	e.want(e.sendFile("quadro.pdf", "application/pdf", pdf), 200)
	assertRefused(t, e.sendFile("grande.png", "image/png", append(padded(photo[:8], maxImageBytes+1), marker...)), codeAttachmentTooLarge)
	assertRefused(t, e.sendFile("corrompido.pdf", "application/pdf", append([]byte("%PDF-1.4 "), marker...)), codePDFCorrupt)
	e.fake.reply("x > y", "x > y")
	e.want(e.sendFile("ruim.png", "image/png", photo), 422)

	// The disk: Go's form reader would have spilled to the temporary directory.
	if left, err := os.ReadDir(tmp); err != nil || len(left) != 0 {
		t.Fatalf("temporary directory has %d entries (%v)", len(left), err)
	}
	// The database: every table of the schema, row by row.
	rows, err := e.pg.Query(t.Context(), `SELECT tablename FROM pg_tables WHERE schemaname = current_schema()`)
	if err != nil {
		t.Fatal(err)
	}
	var tables []string
	for rows.Next() {
		var n string
		rows.Scan(&n)
		tables = append(tables, n)
	}
	rows.Close()
	if len(tables) < 5 {
		t.Fatalf("only %d tables found: the scan is not looking at the schema", len(tables))
	}
	for _, table := range tables {
		trows, err := e.pg.Query(t.Context(), "SELECT t::text FROM "+pgx.Identifier{table}.Sanitize()+" t")
		if err != nil {
			t.Fatal(err)
		}
		for trows.Next() {
			var row string
			trows.Scan(&row)
			for name, n := range needles {
				if strings.Contains(row, string(n)) {
					t.Errorf("table %s holds the %s: %.120s", table, name, row)
				}
			}
		}
		trows.Close()
	}
	// The log: what the server writes about a call is never the file.
	for name, n := range needles {
		if strings.Contains(e.logText(), string(n)) {
			t.Errorf("the log holds the %s", name)
		}
	}
	// What was kept of the calls is the usual: a debit with the model and the counts.
	if n := e.intq(`SELECT count(*) FROM workspace_ai_entries WHERE kind = 'debit' AND model = 'openai/gpt-6-luna'`); n != 4 {
		t.Fatalf("%d debits, want 4 (two good, two for the answer the model got wrong)", n)
	}
}

func TestPDFPagesAreCountedFromTheFileAndItsObjectStreams(t *testing.T) {
	for _, c := range []struct {
		name string
		pdf  []byte
		want int
	}{
		{"plain", makePDF(4, false), 4},
		{"packed", makePDF(7, true), 7},
		{"/Pages is not a page", makePDF(1, false), 1},
		{"long dictionary", longDictPDF(5), 5},
	} {
		if got, err := pdfPages(c.pdf); err != nil || got != c.want {
			t.Errorf("%s: %d pages, %v; want %d", c.name, got, err, c.want)
		}
	}
	for _, bad := range [][]byte{nil, []byte("%PDF-"), makePDF(0, false), makePDF(2, false)[:30]} {
		if _, err := pdfPages(bad); err == nil {
			t.Errorf("%q was not refused", bad)
		}
	}
}

// A PDF of fake zlib starts must be refused fast: the tries are capped (#214).
func TestPdfPagesCapsZlibTries(t *testing.T) {
	const size = 10 << 20
	fake := []byte("stream\n\x78\x01")
	pad := bytes.Repeat([]byte{'a'}, size/20_000-len(fake))
	var buf bytes.Buffer
	buf.WriteString("%PDF-1.4\n")
	for i := 0; i < 20_000; i++ {
		buf.Write(fake)
		buf.Write(pad)
	}
	buf.WriteString("\n%%EOF\n")
	if buf.Len() < size-1<<20 {
		t.Fatalf("test file is %d bytes, want about 10 MB", buf.Len())
	}
	start := time.Now()
	_, err := pdfPages(buf.Bytes())
	if took := time.Since(start); took > 500*time.Millisecond {
		t.Errorf("20000 fake streams took %s, want under 500ms", took)
	}
	if err == nil {
		t.Error("20000 fake zlib starts were not refused")
	}
	// The worst case: the whole 10 MB is fake starts, a million of them (2.3 s before the cap).
	dense := append([]byte("%PDF-1.4\n"), bytes.Repeat(fake, size/len(fake))...)
	dense = append(dense, "\n%%EOF\n"...)
	start = time.Now()
	_, err = pdfPages(dense)
	if took := time.Since(start); took > 500*time.Millisecond || err == nil {
		t.Errorf("dense fake starts: %s, %v; want a refusal under 500ms", took, err)
	}
	// A real PDF with 3000 streams and 10 pages is read: the "stream" of "endstream" is not a try (#218).
	var many bytes.Buffer
	many.WriteString("%PDF-1.5\n")
	var z bytes.Buffer
	zw := zlib.NewWriter(&z)
	zw.Write([]byte("BT /F1 12 Tf (hello) Tj ET"))
	zw.Close()
	for i := 0; i < 3000; i++ {
		fmt.Fprintf(&many, "%d 0 obj\n<< /Filter /FlateDecode /Length %d >>\nstream\n", i+100, z.Len())
		many.Write(z.Bytes())
		many.WriteString("\nendstream\nendobj\n")
	}
	for i := 0; i < 10; i++ {
		fmt.Fprintf(&many, "%d 0 obj\n<< /Type /Page /Parent 1 0 R >>\nendobj\n", i+10)
	}
	many.WriteString("trailer\n<< /Root 1 0 R >>\nstartxref\n0\n%%EOF\n")
	start = time.Now()
	if got, err := pdfPages(many.Bytes()); err != nil || got != 10 {
		t.Errorf("pdf with 3000 streams = %d, %v; want 10", got, err)
	}
	if took := time.Since(start); took > 500*time.Millisecond {
		t.Errorf("3000 streams took %s, want under 500ms", took)
	}
	// A real PDF with a few hundred streams is still read.
	if got, err := pdfPages(makePDF(300, true)); err != nil || got != 300 {
		t.Errorf("packed pdf = %d, %v; want 300", got, err)
	}
}

// The whole request, from the form to the answer, with the largest attachments that are
// accepted and the PDFs that cost most to count, and a provider that answers at once: what is
// left is what the server spends. An invalid first answer sends the file twice. The provider has
// 90 s for each call; the ceiling is half of that, with room for the race detector. The slowest
// took 0.4 s here, and 7.5 s under the race detector. DRAW_MEASURE=1 runs each one three times.
func TestTheWholeRequestWithTheLargestAttachments(t *testing.T) {
	const ceiling = 45 * time.Second
	rounds := 1
	if os.Getenv("DRAW_MEASURE") != "" {
		rounds = 3
	}
	e := withVision(t)
	pad := func(pdf []byte) []byte {
		body := bytes.TrimSuffix(pdf, []byte("%%EOF\n"))
		return append(padded(body, maxPDFBytes-6), "%%EOF\n"...)
	}
	fake := append([]byte("%PDF-1.4\n"), bytes.Repeat([]byte("stream\n\x78\x01"), (maxPDFBytes-20)/9)...)
	for _, c := range []struct {
		name   string
		data   []byte
		status int
		calls  int
	}{
		{"a PDF of 1 page", makePDF(1, false), 200, 1},
		{"the largest image", padded([]byte("\x89PNG\r\n\x1a\n"), maxImageBytes), 200, 1},
		{"the largest PDF, 10 pages", pad(makePDF(10, false)), 200, 1},
		{"the largest PDF, text up to the budget", pad(streamsThenObjStm(7, 4<<20, 'a', 10)), 200, 1},
		{"the same, sent twice", pad(streamsThenObjStm(7, 4<<20, 'a', 10)), 200, 2},
		{"the largest PDF, only false starts", append(fake, "\n%%EOF\n"...), 400, 0},
		{"one byte too large", append(pad(makePDF(1, false)), '\n'), 400, 0},
	} {
		if c.status == 200 && len(c.data) > maxPDFBytes {
			t.Fatalf("%s: %d bytes", c.name, len(c.data))
		}
		var took []time.Duration
		for range rounds {
			e.srv.aiLimit = newLimiter(1000, 1000)
			if c.calls == 2 {
				e.fake.reply("not a diagram")
			}
			before := len(e.fake.calls())
			start := time.Now()
			r := e.sendFile("anexo", "application/octet-stream", c.data)
			took = append(took, time.Since(start))
			e.want(r, c.status)
			if n := len(e.fake.calls()) - before; n != c.calls {
				t.Fatalf("%s: %d calls to the provider, want %d", c.name, n, c.calls)
			}
		}
		slices.Sort(took)
		t.Logf("%s (%.1f MiB): median %v, slowest %v", c.name, float64(len(c.data))/(1<<20), took[rounds/2].Round(time.Millisecond), took[rounds-1].Round(time.Millisecond))
		if took[rounds-1] > ceiling {
			t.Errorf("%s: %v, over %v", c.name, took[rounds-1], ceiling)
		}
	}
}
