package server

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"
)

// The animated option of the public picture (#385): a second picture of the same drawing, with the
// same doors, limits and headers, and the first one untouched.
func TestEmbedImageAnimated(t *testing.T) {
	e := setup(t)
	const other = `{"id":"b","type":"rectangle","x":300,"y":0,"width":100,"height":50,"version":1,"versionNonce":1,"strokeColor":"#1c1917"}`
	const arrow = `{"id":"s","type":"arrow","x":100,"y":25,"width":200,"height":0,"version":1,"versionNonce":1,"strokeColor":"#1c1917","endArrowhead":"triangle","points":[[0,0],[200,0]],"startBinding":{"elementId":"a"},"endBinding":{"elementId":"b"}}`
	id := e.newScene("Fluxo", boxElement, other, arrow)
	embed := e.newEmbed(id)
	address := picture(embed.Token)
	before := e.srv.embedDrawn.Load()
	plain := e.want(e.do("GET", address, "", nil), 200)
	animated := e.want(e.do("GET", address+"?animated=1", "", nil), 200)

	still, moving := string(plain.body), string(animated.body)
	if strings.Contains(still, "animate") || strings.Contains(still, "<style") {
		t.Errorf("the still picture moves: %s", still)
	}
	if !strings.HasPrefix(moving, strings.TrimSuffix(still, "</svg>")) || strings.Count(moving, "<animateMotion ") != 1 {
		t.Errorf("animated = %s", moving)
	}
	// Only the exact form counts, among others an address may carry.
	for query, want := range map[string]string{"animated=0": still, "animated=true": still, "animated": still, "animated=1&animated=0": still, "ANIMATED=1": still, "v=2": still, "v=2&animated=1": moving} {
		if got := string(e.want(e.do("GET", address+"?"+query, "", nil), 200).body); got != want {
			t.Errorf("?%s: %.200s", query, got)
		}
	}
	if n := e.srv.embedDrawn.Load() - before; n != 2 {
		t.Errorf("built %d times, want once for each picture", n)
	}

	// Each has its own ETag: a browser never shows one for the other.
	etag, other2 := plain.header.Get("ETag"), animated.header.Get("ETag")
	if etag == "" || etag == other2 {
		t.Errorf("etags %q and %q", etag, other2)
	}
	e.want(e.do("GET", address+"?animated=1", "", nil, "If-None-Match", other2), 304)
	e.want(e.do("GET", address+"?animated=1", "", nil, "If-None-Match", etag), 200)
	e.want(e.do("GET", address, "", nil, "If-None-Match", other2), 200)
	for _, name := range []string{"Content-Type", "Cache-Control", "Content-Security-Policy", "X-Content-Type-Options"} {
		if a, b := plain.header.Get(name), animated.header.Get(name); a != b || a == "" {
			t.Errorf("%s = %q, want %q", name, b, a)
		}
	}
	// The drawing itself has nothing of it.
	if stored := string(e.want(e.do("GET", "/api/scenes/"+id, admin, nil), 200).body); strings.Contains(stored, "animate") || strings.Contains(stored, "fluxo") {
		t.Errorf("stored: %s", stored)
	}
	e.want(e.do("DELETE", "/api/scenes/"+id+"/embeds/"+embed.ID, admin, nil), 204)
	e.want(e.do("GET", address+"?animated=1", "", nil), 404)
}

func TestEmbedImageAnimatedHostile(t *testing.T) {
	e := setup(t)
	evil, _ := json.Marshal(`x"/><script>alert(1)</script><image href="https://fora.example/a.png" onload="alert(1)`)
	arrow := func(id, from, to, points, extra string) string {
		return fmt.Sprintf(`{"id":%s,"type":"arrow","x":0,"y":0,"width":100,"height":10,"version":1,"versionNonce":1,"strokeColor":"#1c1917","link":%s,"startBinding":{"elementId":%s},"endBinding":{"elementId":%s},"points":%s%s}`, id, evil, from, to, points, extra)
	}
	raw := string(evil)
	id := e.newScene(`"><script>`,
		`{"id":`+raw+`,"type":"rectangle","x":0,"y":0,"width":100,"height":50,"version":1,"versionNonce":1,"strokeColor":"#1c1917","link":`+raw+`}`,
		`{"id":"t","type":"text","x":0,"y":0,"width":100,"height":20,"version":1,"versionNonce":1,"strokeColor":"#1c1917","fontSize":16,"text":`+raw+`}`,
		arrow(raw, raw, `"t"`, `[[0,0],[100,10]]`, `,"customData":{"dsl":{"k":"msg","i":3,"from":`+raw+`,"to":"y"}}`),
		arrow(`"volta"`, `"t"`, raw, `[[0,0],[100,10]]`, `,"endArrowhead":`+raw),
	)
	body := string(e.want(e.do("GET", picture(e.newEmbed(id).Token)+"?animated=1", "", nil), 200).body)
	for _, s := range []string{"<script", "<image", `onload="`, `href="`, "NaN", "Inf", "e+"} {
		if strings.Contains(body, s) {
			t.Errorf("%q in %s", s, body)
		}
	}
	dots := body[strings.LastIndex(body, "<style>"):]
	if strings.Contains(dots, "fora.example") || strings.Contains(dots, "alert") {
		t.Errorf("the dots carry the drawing: %s", dots)
	}

	// A coordinate out of any scale, and a drawing that costs too much to paint at every frame, come out still.
	veil := []string{arrow(`"s"`, `"a"`, `"b"`, `[[0,0],[900,500]]`, `,"link":null`)}
	for i := range 200 {
		veil = append(veil, fmt.Sprintf(`{"id":"v%d","type":"rectangle","x":0,"y":0,"width":900,"height":500,"version":1,"versionNonce":1,"strokeColor":"#1c1917","backgroundColor":"#ddedff","opacity":50}`, i))
	}
	for name, elements := range map[string][]string{
		"far":   {arrow(`"longe"`, `"a"`, `"b"`, `[[0,0],[1e300,-1e300]]`, ``)},
		"heavy": veil,
	} {
		address := picture(e.newEmbed(e.newScene(name, elements...)).Token)
		still := string(e.want(e.do("GET", address, "", nil), 200).body)
		if moving := string(e.want(e.do("GET", address+"?animated=1", "", nil), 200).body); moving != still || strings.Contains(moving, "NaN") {
			t.Errorf("%s: the picture moves: %.300s", name, moving)
		}
	}

	// Thousands of arrows in a cycle: the picture comes, still, well within the time of the route.
	many := make([]string, 6000)
	for i := range many {
		many[i] = arrow(fmt.Sprintf(`"s%d"`, i), fmt.Sprintf(`"n%d"`, i), fmt.Sprintf(`"n%d"`, (i+1)%len(many)), `[[0,0],[100,10]]`, `,"link":null`)
	}
	token := e.newEmbed(e.newScene("Muitas", many...)).Token
	start := time.Now()
	body = string(e.want(e.do("GET", picture(token)+"?animated=1", "", nil), 200).body)
	if took := time.Since(start); took > embedDraw/2 {
		t.Errorf("took %v", took)
	}
	if strings.Contains(body, "animate") || strings.Count(body, "<path") < len(many) {
		t.Errorf("past the limit the picture is not the still one: %d paths", strings.Count(body, "<path"))
	}
}
