package server

import (
	"context"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/renatobardi/oute-draw/internal/store"
)

const boxElement = `{"id":"a","type":"rectangle","x":0,"y":0,"width":100,"height":50,"version":1,"versionNonce":1,"strokeColor":"#1c1917"}`

func (e *env) newEmbed(sceneID string) store.Embed {
	e.t.Helper()
	var out store.Embed
	e.want(e.do("POST", "/api/scenes/"+sceneID+"/embeds", admin, nil), 201).json(e.t, &out)
	return out
}

func picture(token string) string { return "/api/public/s/" + token + "/embed.svg" }

func TestEmbedImage(t *testing.T) {
	e := setup(t)
	id := e.newScene("Diagrama", boxElement)
	embed := e.newEmbed(id)

	// Without a login, and only the picture.
	req, _ := http.NewRequest("GET", e.url+picture(embed.Token), nil)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	for name, want := range map[string]string{
		"Content-Type":                 "image/svg+xml",
		"Cache-Control":                "no-cache",
		"Cross-Origin-Resource-Policy": "cross-origin",
		"X-Content-Type-Options":       "nosniff",
	} {
		if got := res.Header.Get(name); got != want {
			t.Errorf("%s = %q, want %q", name, got, want)
		}
	}
	if csp := res.Header.Get("Content-Security-Policy"); !strings.Contains(csp, "default-src 'none'") || !strings.Contains(csp, "sandbox") {
		t.Errorf("csp = %q", csp)
	}
	got := e.want(e.do("GET", picture(embed.Token), "", nil), 200)
	if !strings.HasPrefix(string(got.body), "<svg ") || !strings.Contains(string(got.body), "<rect") {
		t.Fatalf("body = %s", got.body)
	}

	// The same version is not drawn again; a change is.
	etag := res.Header.Get("ETag")
	// The 304 updates the headers of the cached copy, so it repeats the policy.
	strict := res.Header.Get("Content-Security-Policy")
	req.Header.Set("If-None-Match", etag)
	cached, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	cached.Body.Close()
	if got := cached.Header.Get("Content-Security-Policy"); cached.StatusCode != 304 || got != strict {
		t.Errorf("cached = %d, csp %q, want %q", cached.StatusCode, got, strict)
	}
	e.want(e.do("PUT", "/api/scenes/"+id+"/content", admin, map[string]any{"elements": raw(`{"id":"b","type":"ellipse","x":0,"y":0,"width":10,"height":10,"version":1,"versionNonce":2}`)}), 200)
	changed := e.want(e.do("GET", picture(embed.Token), "", nil, "If-None-Match", etag), 200)
	if !strings.Contains(string(changed.body), "<ellipse") {
		t.Fatalf("the change did not show: %s", changed.body)
	}

	// An embed token is not a share link: nothing else opens with it.
	for _, suffix := range []string{"", "/info", "/document", "/comments", "/files/abc"} {
		e.want(e.do("GET", "/api/public/s/"+embed.Token+suffix, "", nil), 404)
	}
	e.want(e.do("PUT", "/api/public/s/"+embed.Token+"/content", "", map[string]any{"elements": raw()}), 404)

	// Nor does a share link draw the picture.
	var link store.ShareLink
	e.want(e.do("POST", "/api/scenes/"+id+"/shares", admin, map[string]string{"mode": "view", "password": "s3nha"}), 201).json(t, &link)
	e.want(e.do("GET", picture(link.Token), "", nil), 404)
}

func TestEmbedTokens(t *testing.T) {
	e := setup(t)
	id := e.newScene("Diagrama", boxElement)
	other := e.newScene("Outro")

	// Signed in, and an editor to create or revoke.
	e.want(e.do("GET", "/api/scenes/"+id+"/embeds", "", nil), 401)
	e.want(e.do("POST", "/api/scenes/"+id+"/embeds", "", nil), 401)
	var viewer struct{ User store.User }
	e.want(e.do("GET", "/api/me", "leitor@oute.pro", nil), 200).json(t, &viewer)
	e.want(e.do("PATCH", "/api/users/"+viewer.User.ID, admin, map[string]string{"role": "viewer"}), 204)
	e.want(e.do("POST", "/api/scenes/"+id+"/embeds", "leitor@oute.pro", nil), 403)

	embed := e.newEmbed(id)
	var list []store.Embed
	e.want(e.do("GET", "/api/scenes/"+id+"/embeds", "leitor@oute.pro", nil), 200).json(t, &list)
	if len(list) != 1 || list[0].Token != embed.Token {
		t.Fatalf("list = %+v", list)
	}

	// Another drawing cannot revoke it.
	e.want(e.do("DELETE", "/api/scenes/"+other+"/embeds/"+embed.ID, admin, nil), 204)
	e.want(e.do("GET", picture(embed.Token), "", nil), 200)
	e.want(e.do("DELETE", "/api/scenes/"+id+"/embeds/"+embed.ID, admin, nil), 204)
	e.want(e.do("GET", picture(embed.Token), "", nil), 404)
	e.want(e.do("GET", picture("nao-existe"), "", nil), 404)

	// A trashed drawing stops being served, and takes no new token.
	second := e.newEmbed(id)
	e.want(e.do("DELETE", "/api/scenes/"+id, admin, nil), 204)
	e.want(e.do("GET", picture(second.Token), "", nil), 404)
	e.want(e.do("POST", "/api/scenes/"+id+"/embeds", admin, nil), 404)
	e.want(e.do("POST", "/api/scenes/00000000-0000-4000-8000-000000000000/embeds", admin, nil), 404)

	for range store.MaxEmbeds {
		e.newEmbed(other)
	}
	e.want(e.do("POST", "/api/scenes/"+other+"/embeds", admin, nil), 409)
}

func TestEmbedLimits(t *testing.T) {
	e := setup(t)
	id := e.newScene("Grande", `{"id":"t","type":"text","x":0,"y":0,"width":10,"height":10,"version":1,"versionNonce":1,"text":"`+strings.Repeat("a", maxEmbedElements)+`"}`)
	big := e.newEmbed(id)
	e.want(e.do("GET", picture(big.Token), "", nil), 413)

	small := e.newEmbed(e.newScene("Pequeno", boxElement))
	// Every slot taken: the request waits and then gives up.
	for range embedSlots {
		e.srv.embedSlot <- struct{}{}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, "GET", e.url+picture(small.Token), nil)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != 503 || res.Header.Get("Retry-After") == "" {
		t.Fatalf("busy = %d %q", res.StatusCode, res.Header.Get("Retry-After"))
	}
	for range embedSlots {
		<-e.srv.embedSlot
	}

	// One token asked too often is told to wait.
	last := 200
	for i := 0; i < embedBurst+5 && last == 200; i++ {
		last = e.do("GET", picture(small.Token), "", nil).status
	}
	if last != 429 {
		t.Fatalf("status after the burst = %d, want 429", last)
	}
}
