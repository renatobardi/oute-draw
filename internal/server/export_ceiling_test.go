//go:build !race

package server

import (
	"archive/zip"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/renatobardi/oute-draw/internal/scene"
	"github.com/renatobardi/oute-draw/internal/store"
)

// The largest workspace of the free plan, as its quotas count it: 200 drawings and 500 MB of
// images that do not compress, 100 MB in one drawing. The quotas do not count elements nor
// documents, so one drawing here has as many elements as a file may have (50,000) and one
// document its 16 MB; the memory of an export is that of its largest drawing, whatever the
// number of them.
//
// The ceiling of time is loose, for a shared machine: the export has two hours.
func TestExportCeiling(t *testing.T) {
	const (
		maxTime = 5 * time.Minute
		maxHeap = 300 << 20
	)
	e, _, b := twoTenants(t)
	freeExports(e)
	conn := testConn(t)
	e.sql(`INSERT INTO scenes (id, title, workspace_id) SELECT gen_random_uuid(), 'Desenho', $1 FROM generate_series(1, 199)`, b)
	var els []string
	for i := range scene.MaxElements {
		els = append(els, fmt.Sprintf(`{"id":"e%d","type":"rectangle","x":%d,"y":0,"width":10,"height":10,"angle":0,"strokeColor":"#1e1e1e","backgroundColor":"transparent","fillStyle":"solid","strokeWidth":2,"strokeStyle":"solid","roughness":1,"opacity":100,"groupIds":[],"frameId":null,"index":"a%d","roundness":null,"seed":1,"version":3,"versionNonce":4,"isDeleted":false,"boundElements":[],"updated":1,"link":null,"locked":false,"customData":{"role":"servico"}}`, i, i, i))
	}
	e.sql(`UPDATE scenes SET elements = $2::jsonb WHERE id = $1`, seedID(2, 3), "["+strings.Join(els, ",")+"]")
	els = nil
	e.sql(`INSERT INTO scene_doc_updates (scene_id, workspace_id, data) VALUES ($1, $2, $3)`, seedID(2, 3), b, make([]byte, store.MaxDocumentBytes-1))
	// 20 MB is the largest image; the seed has 4 bytes, so the last one is a little smaller.
	img := make([]byte, 20<<20)
	x := uint32(1)
	for i := range img {
		x = x*1664525 + 1013904223
		img[i] = byte(x >> 24)
	}
	for i := range 25 {
		data := img
		if i == 0 {
			data = img[:len(img)-8]
		}
		// Five to a drawing: 100 MB, the limit of one.
		tag, err := conn.Exec(t.Context(), `INSERT INTO scene_files (scene_id, file_id, mime_type, data, workspace_id)
			SELECT id, $3, 'image/png', $4, workspace_id FROM scenes WHERE workspace_id = $1 AND id <> $5 ORDER BY id OFFSET $2 LIMIT 1`, b, i/5, fmt.Sprintf("img%d", i), data, seedID(2, 3))
		if err != nil || tag.RowsAffected() != 1 {
			t.Fatalf("image %d: %v", i, err)
		}
	}
	e.sql(`UPDATE scenes s SET elements = (SELECT jsonb_agg(jsonb_build_object('id', f.file_id, 'type', 'image', 'fileId', f.file_id)) FROM scene_files f WHERE f.scene_id = s.id)
		WHERE workspace_id = $1 AND id <> $2 AND EXISTS (SELECT 1 FROM scene_files f WHERE f.scene_id = s.id)`, b, seedID(2, 3))
	e.sql(`INSERT INTO comments (id, scene_id, workspace_id, author_name, body) SELECT gen_random_uuid(), $1, $2, 'Ana', repeat('comentário ', 90) FROM generate_series(1, 20000)`, seedID(2, 3), b)
	if u := e.usage("vizinho", bob); u.Plan != "free" || u.Scenes != *u.MaxScenes || u.FileBytes < *u.MaxFileBytes-16 {
		t.Fatalf("this is not the largest workspace of the plan: %+v", u)
	}
	img = nil

	runtime.GC()
	var base runtime.MemStats
	runtime.ReadMemStats(&base)
	stop, peak := make(chan struct{}), make(chan uint64)
	go func() {
		var most uint64
		for tick := time.NewTicker(20 * time.Millisecond); ; {
			select {
			case <-stop:
				peak <- most
				return
			case <-tick.C:
				var m runtime.MemStats
				runtime.ReadMemStats(&m)
				most = max(most, m.HeapAlloc)
			}
		}
	}()
	f, err := os.CreateTemp(t.TempDir(), "export")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	start := time.Now()
	res := openExport(t, slowServer(t, e, time.Second, time.Minute, exportTime), bob)
	size, err := io.Copy(f, res.Body)
	took := time.Since(start)
	close(stop)
	heap := int64(<-peak) - int64(base.HeapAlloc)
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("%d MB in %v; the heap grew at most %d MB", size>>20, took.Round(time.Millisecond), heap>>20)
	if took > maxTime {
		t.Errorf("took %v, over %v", took, maxTime)
	}
	if heap > maxHeap {
		t.Errorf("the heap grew %d MB, over %d MB", heap>>20, maxHeap>>20)
	}

	z, err := zip.NewReader(f, size)
	if err != nil {
		t.Fatal(err)
	}
	var m exportManifest
	for _, entry := range z.File {
		if entry.Name != "manifesto.json" {
			continue
		}
		r, err := entry.Open()
		if err != nil {
			t.Fatal(err)
		}
		if err := json.NewDecoder(r).Decode(&m); err != nil {
			t.Fatal(err)
		}
	}
	images, beside := 0, 0
	for _, d := range m.Drawings {
		if !d.Importable {
			t.Errorf("%s is not importable: %s", d.File, d.Problem)
		}
		if d.ID == seedID(2, 3) && (d.Elements != scene.MaxElements || d.CommentCount != 20_001 || d.Document == "") {
			t.Errorf("the large drawing: %d elements, %d comments, document %q", d.Elements, d.CommentCount, d.Document)
		}
		images += len(d.Images)
		for _, i := range d.Images {
			if i.File != "" {
				beside++
			}
		}
	}
	if len(m.Drawings) != 200 || images != 26 {
		t.Errorf("%d drawings and %d images, want 200 and 26", len(m.Drawings), images)
	}
	t.Logf("%d of %d images beside their drawings", beside, images)
}
