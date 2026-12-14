package server

import (
	"encoding/base64"
	"net/http"
	"slices"
	"strings"
	"testing"

	"github.com/renatobardi/oute-draw/internal/svgclean"
)

const hostileSVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" onload="alert(1)">
	<script>alert(document.cookie)</script>
	<foreignObject><iframe src="https://evil.example/"/></foreignObject>
	<a href="javascript:alert(2)"><rect width="4" height="4"/></a>
	<style>@import url(https://evil.example/a.css);</style>
	<image href="https://evil.example/track.png"/>
	<path d="M1 1h22v22z" fill="#123456" onclick="alert(3)"/>
</svg>`

type iconAnswer struct{ ID, Slug, Name, SVG string }

func TestTeamIcons(t *testing.T) {
	e := setup(t)
	const ed, viewer = "editor@oute.pro", "viewer@oute.pro"

	var added iconAnswer
	e.want(e.do("POST", "/api/icons", ed, map[string]string{"name": "Meu Serviço!", "svg": hostileSVG}), http.StatusCreated).json(t, &added)
	if added.Slug != "meu-servico" || added.Name != "Meu Serviço!" {
		t.Fatalf("added = %+v", added)
	}
	// What the server hands out, to whoever loads the library.
	var list []iconAnswer
	e.want(e.do("GET", "/api/icons", ed, nil), http.StatusOK).json(t, &list)
	if len(list) != 1 {
		t.Fatalf("list = %+v", list)
	}
	for _, got := range []string{added.SVG, list[0].SVG} {
		for _, bad := range []string{"alert", "evil", "script", "onload", "onclick", "foreignObject", "iframe", "javascript", "<image", "@import"} {
			if strings.Contains(got, bad) {
				t.Errorf("%q survived: %s", bad, got)
			}
		}
		if !strings.Contains(got, `d="M1 1h22v22z"`) || !strings.Contains(got, `fill="#123456"`) {
			t.Errorf("the drawing is gone: %s", got)
		}
	}

	for name, c := range map[string]struct {
		body   map[string]string
		status int
	}{
		"nome repetido": {map[string]string{"name": "meu servico", "svg": hostileSVG}, http.StatusConflict},
		"sem nome":      {map[string]string{"name": " !!! ", "svg": hostileSVG}, http.StatusBadRequest},
		"não é SVG":     {map[string]string{"name": "x", "svg": "<html><script>alert(1)</script></html>"}, http.StatusBadRequest},
		"grande demais": {map[string]string{"name": "x", "svg": strings.Repeat("a", svgclean.MaxSize+1)}, http.StatusRequestEntityTooLarge},
		"corpo gigante": {map[string]string{"name": "x", "svg": strings.Repeat("a", maxIconBody+1)}, http.StatusRequestEntityTooLarge},
	} {
		if r := e.do("POST", "/api/icons", ed, c.body); r.status != c.status {
			t.Errorf("%s: status %d, want %d: %.200s", name, r.status, c.status, r.body)
		}
	}

	// A viewer reads and nothing else; without a login there is nothing.
	var other struct{ User struct{ ID string } }
	e.want(e.do("GET", "/api/me", viewer, nil), http.StatusOK).json(t, &other)
	e.want(e.do("PATCH", "/api/users/"+other.User.ID, "admin@oute.pro", map[string]string{"role": "viewer"}), http.StatusNoContent)
	e.want(e.do("GET", "/api/icons", viewer, nil), http.StatusOK)
	e.want(e.do("POST", "/api/icons", viewer, map[string]string{"name": "v", "svg": hostileSVG}), http.StatusForbidden)
	e.want(e.do("DELETE", "/api/icons/"+added.ID, viewer, nil), http.StatusForbidden)
	e.want(e.do("GET", "/api/icons", "", nil), http.StatusUnauthorized)

	// A cross-site page cannot write with the member's session.
	e.want(e.do("POST", "/api/icons", ed, map[string]string{"name": "csrf", "svg": hostileSVG}, "Sec-Fetch-Site", "cross-site"), http.StatusForbidden)

	e.want(e.do("DELETE", "/api/icons/not-a-uuid", ed, nil), http.StatusNotFound)
	e.want(e.do("DELETE", "/api/icons/"+added.ID, ed, nil), http.StatusNoContent)
	e.want(e.do("DELETE", "/api/icons/"+added.ID, ed, nil), http.StatusNotFound)
}

func TestTeamIconLimit(t *testing.T) {
	e := setup(t)
	const svg = `<svg viewBox="0 0 1 1"><path d="M0 0h1"/></svg>`
	var me struct{ User struct{ ID string } }
	e.want(e.do("GET", "/api/me", "editor@oute.pro", nil), http.StatusOK).json(t, &me)
	for i := range 200 {
		slug := "i" + strings.Repeat("x", i%30) + "-" + string(rune('a'+i/26)) + string(rune('a'+i%26))
		if _, err := e.srv.store.AddTeamIcon(t.Context(), slug, slug, svg, me.User.ID); err != nil {
			t.Fatal(err)
		}
	}
	e.want(e.do("POST", "/api/icons", "editor@oute.pro", map[string]string{"name": "um a mais", "svg": svg}), http.StatusUnprocessableEntity)
}

// The agents' door names brand and team icons, and the drawing gets the cleaned file.
func TestAgentUsesIcons(t *testing.T) {
	e := setup(t)
	const ed = "editor@oute.pro"
	e.want(e.do("POST", "/api/icons", ed, map[string]string{"name": "Meu Serviço", "svg": hostileSVG}), http.StatusCreated)
	tok := e.token(ed, "read", "write")

	code := "a [icone: \"Meu Serviço\"]\nb [icone: docker, legenda: \"imagens\"]\na > b\n"
	var made struct {
		ID, Code string
	}
	e.want(e.agent("POST", "/api/v1/scenes", tok.Secret, map[string]any{"title": "Ícones", "code": code}), http.StatusCreated).json(t, &made)
	if made.Code != code {
		t.Errorf("code = %q, want it as written", made.Code)
	}
	r := e.want(e.agent("GET", "/api/v1/scenes/"+made.ID+"/export?format=excalidraw", tok.Secret, nil), http.StatusOK)
	var file struct {
		Files    map[string]struct{ DataURL string }
		Elements []struct{ Text string }
	}
	r.json(t, &file)
	var team, brand bool
	for id, f := range file.Files {
		b64, _ := strings.CutPrefix(f.DataURL, "data:image/svg+xml;base64,")
		data, err := base64.StdEncoding.DecodeString(b64)
		if err != nil {
			t.Fatalf("%s: %v", id, err)
		}
		if strings.Contains(string(data), "alert") || strings.Contains(string(data), "evil") {
			t.Errorf("%s: hostile content in the drawing: %s", id, data)
		}
		team = team || strings.HasPrefix(id, "dsl-icon-team-meu-servico-") && strings.Contains(string(data), "M1 1h22v22z")
		brand = brand || strings.HasPrefix(id, "dsl-icon-si-docker-")
	}
	if !team || !brand {
		t.Fatalf("files = %v", file.Files)
	}
	if !slices.ContainsFunc(file.Elements, func(el struct{ Text string }) bool { return el.Text == "imagens" }) {
		t.Errorf("caption missing: %+v", file.Elements)
	}
	e.want(e.agent("POST", "/api/v1/scenes", tok.Secret, map[string]any{"title": "x", "code": "a [icone: nao-existe]\n"}), http.StatusUnprocessableEntity)
}
