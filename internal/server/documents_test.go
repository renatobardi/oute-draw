package server

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/renatobardi/oute-draw/internal/store"
)

func (e *env) document(path, email string) store.Document {
	e.t.Helper()
	var d store.Document
	e.want(e.do("GET", path+"/document", email, nil), 200).json(e.t, &d)
	return d
}

func joined(d store.Document) string {
	return string(bytes.Join(d.Updates, []byte(",")))
}

func TestDocumentLog(t *testing.T) {
	e := setup(t)
	id := e.newScene("Com documento")
	base := "/api/scenes/" + id

	if d := e.document(base, admin); d.Last != 0 || len(d.Updates) != 0 {
		t.Fatalf("new document = %+v", d)
	}
	e.want(e.do("POST", base+"/document", editor, []byte("a")), 204)
	e.want(e.do("POST", base+"/document", admin, []byte("b")), 204)
	read := e.document(base, admin)
	if joined(read) != "a,b" {
		t.Fatalf("updates = %q", joined(read))
	}

	// What arrives between the read and the compaction survives it.
	e.want(e.do("POST", base+"/document", admin, []byte("c")), 204)
	compact := fmt.Sprintf("%s/document?last=%d", base, read.Last)
	e.want(e.do("PUT", compact, admin, []byte("ab")), 204)
	after := e.document(base, admin)
	if len(after.Updates) != 2 || !strings.Contains(joined(after), "ab") || !strings.Contains(joined(after), "c") {
		t.Fatalf("after compaction = %q", joined(after))
	}
	// A second client that read the same log compacts too late: nothing changes.
	e.want(e.do("PUT", compact, admin, []byte("stale")), 409)
	if got := joined(e.document(base, admin)); got != joined(after) {
		t.Fatalf("stale compaction changed the log: %q", got)
	}

	// The copy of a scene has its own document.
	var dup struct{ ID string }
	e.want(e.do("POST", base+"/duplicate", admin, map[string]string{"title": "Cópia"}), 201).json(t, &dup)
	e.want(e.do("POST", "/api/scenes/"+dup.ID+"/document", admin, []byte("d")), 204)
	if got := joined(e.document("/api/scenes/"+dup.ID, admin)); got != joined(after)+",d" {
		t.Fatalf("copied document = %q", got)
	}
	if got := joined(e.document(base, admin)); got != joined(after) {
		t.Fatalf("the original changed with the copy: %q", got)
	}
}

func TestDocumentRefusals(t *testing.T) {
	e := setup(t)
	id := e.newScene("Regras")
	base := "/api/scenes/" + id
	e.want(e.do("POST", base+"/document", admin, []byte("a")), 204)

	e.want(e.do("GET", base+"/document", "", nil), 401)
	e.want(e.do("POST", base+"/document", admin, nil), 400)
	e.want(e.do("PUT", base+"/document", admin, []byte("x")), 400)
	e.want(e.do("PUT", base+"/document?last=1", admin, nil), 400)
	e.want(e.do("GET", "/api/scenes/"+store.NewID()+"/document", admin, nil), 404)
	e.want(e.do("GET", "/api/scenes/nope/document", admin, nil), 404)
	e.want(e.do("POST", "/api/scenes/"+store.NewID()+"/document", admin, []byte("a")), 404)

	// One body over the limit, and a log that would pass it.
	e.want(e.do("POST", base+"/document", admin, make([]byte, store.MaxDocumentBytes+1)), 413)
	e.want(e.do("POST", base+"/document", admin, make([]byte, store.MaxDocumentBytes)), 413)
	if got := joined(e.document(base, admin)); got != "a" {
		t.Fatalf("a refused update was stored: %d bytes", len(got))
	}

	var view, edit store.ShareLink
	e.want(e.do("POST", base+"/shares", admin, map[string]string{"mode": "view"}), 201).json(t, &view)
	e.want(e.do("POST", base+"/shares", admin, map[string]string{"mode": "edit"}), 201).json(t, &edit)
	viewer, guest := "/api/public/s/"+view.Token, "/api/public/s/"+edit.Token
	if got := joined(e.document(viewer, "")); got != "a" {
		t.Fatalf("read-only guest reads %q", got)
	}
	e.want(e.do("POST", viewer+"/document", "", []byte("x")), 403)
	e.want(e.do("PUT", viewer+"/document?last=1", "", []byte("x")), 403)
	e.want(e.do("POST", guest+"/document", "", []byte("b")), 204)

	// In the trash the document can be read by a member and changed by nobody.
	last := e.document(base, admin).Last
	e.want(e.do("DELETE", base, admin, nil), 204)
	e.want(e.do("POST", base+"/document", admin, []byte("x")), 404)
	e.want(e.do("PUT", fmt.Sprintf("%s/document?last=%d", base, last), admin, []byte("x")), 404)
	if got := joined(e.document(base, admin)); got != "a,b" {
		t.Fatalf("trashed document = %q", got)
	}
}

// Writers and a compactor at once: no update may be lost.
func TestDocumentConcurrency(t *testing.T) {
	e := setup(t)
	base := "/api/scenes/" + e.newScene("Muitas mãos")
	const writers, each = 6, 8
	var wg sync.WaitGroup
	errs := make(chan string, writers*each*2)
	post := func(method, path string, body []byte, ok ...int) {
		req, _ := http.NewRequest(method, e.url+path, bytes.NewReader(body))
		req.Header.Set("X-Forwarded-Email", admin)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			errs <- err.Error()
			return
		}
		res.Body.Close()
		for _, s := range ok {
			if res.StatusCode == s {
				return
			}
		}
		errs <- fmt.Sprintf("%s: %d", method, res.StatusCode)
	}
	for w := range writers {
		wg.Go(func() {
			for i := range each {
				post("POST", base+"/document", fmt.Appendf(nil, "<%d.%d>", w, i), 204)
			}
		})
	}
	wg.Go(func() {
		for range each {
			d, err := e.srv.store.GetDocument(context.Background(), strings.TrimPrefix(base, "/api/scenes/"))
			if err != nil {
				errs <- err.Error()
				return
			}
			if d.Last > 0 {
				post("PUT", fmt.Sprintf("%s/document?last=%d", base, d.Last), bytes.Join(d.Updates, nil), 204, 409)
			}
		}
	})
	wg.Wait()
	close(errs)
	for m := range errs {
		t.Error(m)
	}
	all := joined(e.document(base, admin))
	for w := range writers {
		for i := range each {
			if n := strings.Count(all, fmt.Sprintf("<%d.%d>", w, i)); n != 1 {
				t.Errorf("update %d.%d stored %d times", w, i, n)
			}
		}
	}
}

func TestDocumentRelay(t *testing.T) {
	e := setup(t)
	id := e.newScene("Ao vivo")
	var view store.ShareLink
	e.want(e.do("POST", "/api/scenes/"+id+"/shares", admin, map[string]string{"mode": "view"}), 201).json(t, &view)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	dial := func(path string, h http.Header) *websocket.Conn {
		c, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(e.url, "http")+path, &websocket.DialOptions{HTTPHeader: h})
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { c.CloseNow() })
		return c
	}
	// until reads up to the next relayed message and returns its inner type.
	until := func(c *websocket.Conn) string {
		for {
			_, data, err := c.Read(ctx)
			if err != nil {
				t.Fatal(err)
			}
			var m struct {
				T string
				M struct{ T string }
			}
			if json.Unmarshal(data, &m) == nil && m.T == "relay" {
				return m.M.T
			}
		}
	}
	member := dial("/api/scenes/"+id+"/ws", http.Header{"X-Forwarded-Email": {admin}})
	guest := dial("/api/public/s/"+view.Token+"/ws?name=Ana", nil)
	// The guest is in the room once its "hello" arrives.
	if _, _, err := guest.Read(ctx); err != nil {
		t.Fatal(err)
	}
	for _, typ := range []string{"doc", "doc-cursor"} {
		_ = member.Write(ctx, websocket.MessageText, []byte(`{"t":"`+typ+`","u":"AA=="}`))
		if got := until(guest); got != typ {
			t.Fatalf("relayed %q, want %q", got, typ)
		}
		_ = guest.Write(ctx, websocket.MessageText, []byte(`{"t":"`+typ+`","u":"AA=="}`))
	}
	// The type is read as written, whatever else the message carries; same for the canvas.
	for _, typ := range []string{"update", "doc", "doc-cursor"} {
		for _, m := range []string{
			`{"t":"` + typ + `","T":"x","u":"AA==","elements":[]}`,
			`{"T":"x","t":"` + typ + `","u":"AA==","elements":[]}`,
			`{"t":"x","t":"` + typ + `","u":"AA==","elements":[]}`,
		} {
			_ = guest.Write(ctx, websocket.MessageText, []byte(m))
		}
	}
	// Asking for the document is all a read-only guest may do.
	_ = guest.Write(ctx, websocket.MessageText, []byte(`{"t":"doc-sync","sv":"AA=="}`))
	if got := until(member); got != "doc-sync" {
		t.Fatalf("a read-only guest pushed %q", got)
	}
}

func TestEnvelope(t *testing.T) {
	for _, c := range []struct{ in, kind, to string }{
		{`{"t":"doc","to":"a"}`, "doc", "a"},
		{`{"t":"doc","T":"x","to":"a","TO":"b"}`, "doc", "a"},
		{`{"T":"doc"}`, "", ""},
		{`{"t":"x","t":"doc"}`, "doc", ""},
		{`{"t":1}`, "", ""},
		{`{"t":"doc","to":1}`, "", ""},
		{`{"t":null}`, "", ""},
		{`[]`, "", ""},
		{`nope`, "", ""},
		{"{\"t\":\"doc\",\"x\":\"\xff\"}", "", ""},
	} {
		if kind, to := envelope([]byte(c.in)); kind != c.kind || to != c.to {
			t.Errorf("envelope(%s) = %q, %q; want %q, %q", c.in, kind, to, c.kind, c.to)
		}
	}
}
