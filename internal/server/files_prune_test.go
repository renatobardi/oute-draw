package server

import (
	"context"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/renatobardi/oute-draw/internal/store"
)

const fileKeep = 7 * 24 * time.Hour

// imageEl is an image element, alive or deleted, in the shape the editor sends.
func imageEl(id, file string, version int, deleted bool) json.RawMessage {
	return json.RawMessage(fmt.Sprintf(`{"id":%q,"type":"image","fileId":%q,"version":%d,"versionNonce":1,"isDeleted":%v}`, id, file, version, deleted))
}

type pruneEnv struct {
	*env
	base string
	id   string
}

func newPruneEnv(t *testing.T) pruneEnv {
	e := setup(t)
	id := e.newScene("Desenho")
	return pruneEnv{e, "/api/scenes/" + id, id}
}

func (p pruneEnv) upload(files ...string) {
	p.t.Helper()
	for _, f := range files {
		p.want(p.do("PUT", p.base+"/files/"+f, admin, []byte("\x89PNG\r\n\x1a\n"+f), "Content-Type", "image/png"), 204)
	}
}

func (p pruneEnv) save(els ...json.RawMessage) store.SaveResult {
	p.t.Helper()
	var res store.SaveResult
	p.want(p.do("PUT", p.base+"/content", admin, map[string]any{"elements": els}), 200).json(p.t, &res)
	return res
}

// days makes everything the job looks at older by n days, as if they had passed.
func (p pruneEnv) days(n int) {
	p.t.Helper()
	p.sql(`UPDATE scene_files SET unused_since = unused_since - make_interval(days => $1), created_at = created_at - make_interval(days => $1)`, n)
}

func (p pruneEnv) prune() store.PrunedFiles {
	p.t.Helper()
	out, err := p.srv.store.PruneFiles(context.Background(), fileKeep)
	if err != nil {
		p.t.Fatal(err)
	}
	return out
}

func (p pruneEnv) files() []string {
	p.t.Helper()
	conn := testConn(p.t)
	var list []string
	if err := conn.QueryRow(context.Background(), `SELECT coalesce(array_agg(file_id ORDER BY file_id), '{}') FROM scene_files WHERE scene_id = $1`, p.id).Scan(&list); err != nil {
		p.t.Fatal(err)
	}
	if got, want := p.usage("oute", admin), realUsage(p.t, conn, p.srv.first); !sameUse(got, want) {
		p.t.Errorf("the database counts %+v and the workspace holds %+v", got, want)
	}
	return list
}

// An image nobody uses goes after the whole period, not before, and stops counting. What is
// still used in any way stays, however old it is.
func TestUnusedImagesGoAndUsedOnesStay(t *testing.T) {
	p := newPruneEnv(t)
	p.upload("vivo", "apagado", "so-na-versao", "nunca-usado", "de-outro-elemento")
	p.save(imageEl("a", "vivo", 1, false), imageEl("b", "apagado", 1, false), imageEl("c", "so-na-versao", 1, false),
		imageEl("d", "de-outro-elemento", 1, false), imageEl("e", "de-outro-elemento", 1, false))
	p.sql(`DELETE FROM scene_versions`)
	// A version of the history that holds one of them, and then all but two are deleted.
	p.save(imageEl("b", "apagado", 2, true))
	p.want(p.do("POST", p.base+"/versions", admin, map[string]string{"label": "com imagem"}), 201)
	p.sql(`DELETE FROM scene_versions WHERE auto`)
	p.save(imageEl("c", "so-na-versao", 2, true), imageEl("d", "de-outro-elemento", 2, true))
	p.sql(`DELETE FROM scene_versions WHERE auto`)
	all := []string{"apagado", "de-outro-elemento", "nunca-usado", "so-na-versao", "vivo"}

	p.days(400) // old files, never looked at: age alone removes nothing
	if out := p.prune(); out.Files != 0 || !slices.Equal(p.files(), all) {
		t.Fatalf("the first run removed %+v; left %v", out, p.files())
	}
	p.days(6)
	if out := p.prune(); out.Files != 0 || !slices.Equal(p.files(), all) {
		t.Fatalf("inside the period the job removed %+v; left %v", out, p.files())
	}
	p.days(1)
	want := []string{"de-outro-elemento", "so-na-versao", "vivo"}
	if out := p.prune(); out.Files != 2 || out.Bytes != int64(len("\x89PNG\r\n\x1a\n")*2+len("apagado")+len("nunca-usado")) || !slices.Equal(p.files(), want) {
		t.Fatalf("after the period the job removed %+v; left %v, want %v", out, p.files(), want)
	}
	// The version still opens with its image, and restoring it brings a drawing with images.
	var versions []store.Version
	p.want(p.do("GET", p.base+"/versions", admin, nil), 200).json(t, &versions)
	p.want(p.do("POST", p.base+"/versions/"+versions[0].ID+"/restore", admin, nil), 200)
	p.want(p.do("GET", p.base+"/files/so-na-versao", admin, nil), 200)
	// Without the version, and deleted again, it goes like any other.
	p.save(imageEl("c", "so-na-versao", 9, true))
	p.sql(`DELETE FROM scene_versions`)
	p.prune()
	p.days(7)
	p.prune()
	if got := p.files(); !slices.Equal(got, []string{"de-outro-elemento", "vivo"}) {
		t.Errorf("left %v", got)
	}
}

// A drawing in the trash keeps the images it uses: it comes back whole.
func TestADrawingInTheTrashKeepsItsImages(t *testing.T) {
	p := newPruneEnv(t)
	p.upload("vivo", "sobra")
	p.save(imageEl("a", "vivo", 1, false))
	p.want(p.do("DELETE", p.base, admin, nil), 204)
	p.prune()
	p.days(30)
	p.prune()
	if got := p.files(); !slices.Equal(got, []string{"vivo"}) {
		t.Fatalf("in the trash: left %v, want only the one in use", got)
	}
	p.want(p.do("POST", p.base+"/restore", admin, nil), 204)
	p.want(p.do("GET", p.base+"/files/vivo", admin, nil), 200)
}

// Using an image again starts the count over, by each door: undoing the deletion, sending
// the file again, restoring a version. An image that arrives before its element is safe.
func TestUsingAnImageAgainStartsTheCountOver(t *testing.T) {
	p := newPruneEnv(t)
	p.upload("desfeito", "reenviado", "adiantado")
	p.save(imageEl("a", "desfeito", 1, false))
	p.save(imageEl("a", "desfeito", 2, true))
	p.sql(`DELETE FROM scene_versions`)
	p.prune()
	p.days(6)
	if res := p.save(imageEl("a", "desfeito", 3, false)); len(res.MissingFiles) != 0 { // undo
		t.Errorf("missing %v", res.MissingFiles)
	}
	p.save(imageEl("a", "desfeito", 4, true)) // redo
	p.upload("reenviado")
	p.save(imageEl("n", "adiantado", 1, false)) // the element that was still to come
	p.sql(`DELETE FROM scene_versions`)
	p.prune()
	p.days(6) // twelve since they were first seen without use, six since the last use
	p.prune()
	if got := p.files(); len(got) != 3 {
		t.Fatalf("left %v, want the three", got)
	}
	p.days(1)
	p.prune()
	if got := p.files(); !slices.Equal(got, []string{"adiantado"}) {
		t.Errorf("left %v", got)
	}
}

// An editor open for longer than the period undoes a deletion: the image is gone from the
// server, the save says which one, and sending it again puts everything back. A guest of an
// edit link is told the same, and only about what they sent.
func TestASaveSaysWhichImagesAreMissing(t *testing.T) {
	p := newPruneEnv(t)
	p.upload("volta")
	p.save(imageEl("a", "volta", 1, false))
	p.save(imageEl("a", "volta", 2, true))
	p.sql(`DELETE FROM scene_versions`)
	p.prune()
	p.days(7)
	if out := p.prune(); out.Files != 1 {
		t.Fatalf("removed %+v, want 1", out)
	}
	var link store.ShareLink
	p.want(p.do("POST", p.base+"/shares", admin, map[string]string{"mode": "edit"}), 201).json(t, &link)
	var res store.SaveResult
	p.want(p.do("PUT", "/api/public/s/"+link.Token+"/content", "", map[string]any{"elements": []json.RawMessage{
		imageEl("a", "volta", 3, false), imageEl("morto", "x", 1, true), json.RawMessage(`{"id":"t","type":"image","fileId":["volta"],"version":1}`),
		json.RawMessage(`{"id":"h","type":"image","fileId":"'; DROP TABLE users; --","version":1}`)}}), 200).json(t, &res)
	if !slices.Equal(res.MissingFiles, []string{"'; DROP TABLE users; --", "volta"}) {
		t.Fatalf("missing %q", res.MissingFiles)
	}
	p.upload("volta")
	if res := p.save(imageEl("a", "volta", 4, false)); res.MissingFiles != nil {
		t.Errorf("after sending it again, still missing %v", res.MissingFiles)
	}
	p.want(p.do("GET", p.base+"/files/volta", admin, nil), 200)
}

// The job and somebody using the image again, at the same moment: whoever comes first, the
// image is there at the end, or the save said it is not.
func TestPruningWhileAnImageIsUsedAgain(t *testing.T) {
	p := newPruneEnv(t)
	ctx := context.Background()
	version, kept, told := 1, 0, 0
	for i := 0; i < 40; i++ {
		p.upload("corrida")
		p.save(imageEl("a", "corrida", version+1, true))
		p.sql(`DELETE FROM scene_versions`)
		p.prune()
		p.days(8)
		version += 2
		var wg sync.WaitGroup
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, err := p.srv.store.PruneFiles(ctx, fileKeep); err != nil {
				t.Error(err)
			}
		}()
		time.Sleep(time.Duration(i%8) * 300 * time.Microsecond)
		res := p.save(imageEl("a", "corrida", version, false))
		wg.Wait()
		there := len(p.files()) == 1
		switch {
		case there && len(res.MissingFiles) == 0:
			kept++
		case !there && slices.Equal(res.MissingFiles, []string{"corrida"}):
			told++
		default:
			t.Fatalf("round %d: the image is there = %v and the save said %v is missing", i, there, res.MissingFiles)
		}
	}
	t.Logf("the save came first %d times, the job %d", kept, told)

	// The order that matters, forced: the save has the drawing and has not finished.
	p.upload("corrida")
	p.save(imageEl("a", "corrida", version+1, true))
	p.sql(`DELETE FROM scene_versions`)
	p.prune()
	p.days(8)
	tx, err := testConn(t).Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	for _, sql := range []string{`SELECT 1 FROM scenes WHERE id = $1 FOR UPDATE`, `UPDATE scene_files SET unused_since = NULL WHERE scene_id = $1`} {
		if _, err := tx.Exec(ctx, sql, p.id); err != nil {
			t.Fatal(err)
		}
	}
	done := make(chan store.PrunedFiles, 1)
	go func() {
		out, err := p.srv.store.PruneFiles(ctx, fileKeep)
		if err != nil {
			t.Error(err)
		}
		done <- out
	}()
	time.Sleep(200 * time.Millisecond)
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if out := <-done; out.Files != 0 || len(p.files()) != 1 {
		t.Errorf("the job removed %+v of an image a save had just taken back", out)
	}
}

// The job looks at every workspace, each drawing by its own elements: the same file id used
// in one drawing holds nothing in another. One drawing it cannot read stops no other.
func TestPruningIsByDrawingAndInEveryWorkspace(t *testing.T) {
	e, a, b := twoTenants(t)
	ctx := context.Background()
	conn := testConn(t)
	// The seeds have a file f1 each, used by nothing. The first workspace starts using it.
	e.want(e.do("PUT", "/api/w/oute/scenes/"+seedID(1, 3)+"/content", alice, map[string]any{"elements": []json.RawMessage{imageEl("a", "f1", 1, false)}}), 200)
	broken := store.NewID()
	e.sql(`INSERT INTO scenes (id, title, workspace_id, elements) VALUES ($1, 'ilegível', $2, '{"não":"é lista"}')`, broken, a)
	e.sql(`INSERT INTO scene_files (scene_id, workspace_id, file_id, mime_type, data) VALUES ($1, $2, 'f1', 'image/png', '\x00')`, broken, a)
	for i := 0; i < 2; i++ {
		if _, err := e.srv.store.PruneFiles(ctx, fileKeep); err == nil {
			t.Error("a drawing that cannot be read went by in silence")
		}
		e.sql(`UPDATE scene_files SET unused_since = unused_since - interval '8 days'`)
	}
	if countRows(t, conn, "scene_files", "WHERE scene_id = $1", seedID(1, 3)) != 1 || countRows(t, conn, "scene_files", "WHERE scene_id = $1", broken) != 1 {
		t.Error("an image in use, or of a drawing nobody could read, was removed")
	}
	if n := countRows(t, conn, "scene_files", "WHERE workspace_id = $1", b); n != 0 {
		t.Error("the unused image of the neighbour stayed")
	}
	if got, want := e.usage("vizinho", bob), realUsage(t, conn, b); !sameUse(got, want) || got.FileBytes != 0 {
		t.Errorf("the neighbour is counted %+v and holds %+v", got, want)
	}
}

// The elements are read in both shapes they may be stored in.
func TestPruningReadsTheStoredModel(t *testing.T) {
	p := newPruneEnv(t)
	p.upload("vivo", "apagado")
	p.save(imageEl("a", "vivo", 1, false), imageEl("b", "apagado", 1, true))
	if _, err := p.srv.store.Format(context.Background(), store.FormatUp); err != nil {
		t.Fatal(err)
	}
	var raw string
	if err := testConn(t).QueryRow(context.Background(), `SELECT elements::text FROM scenes WHERE id = $1`, p.id).Scan(&raw); err != nil || !strings.Contains(raw, `"kind"`) {
		t.Fatalf("the elements are not in the model: %.200s (%v)", raw, err)
	}
	p.prune()
	p.days(8)
	p.prune()
	if got := p.files(); !slices.Equal(got, []string{"vivo"}) {
		t.Errorf("left %v", got)
	}
}
