package server

import (
	"encoding/base64"
	"net/http"
	"slices"
	"strings"
	"testing"
)

// The agents' door names brand icons and captions, and the drawing gets the files.
func TestAgentUsesBrandIcons(t *testing.T) {
	e := setup(t)
	tok := e.token("editor@oute.pro", "read", "write")

	code := "a [icone: PostgreSQL]\nb [icone: docker, legenda: \"imagens\"]\na > b\n"
	var made struct{ ID, Code string }
	e.want(e.agent("POST", "/api/v1/scenes", tok.Secret, map[string]any{"title": "Ícones", "code": code}), http.StatusCreated).json(t, &made)
	if made.Code != code {
		t.Errorf("code = %q, want it as written", made.Code)
	}
	var file struct {
		Files    map[string]struct{ DataURL string }
		Elements []struct{ Text string }
	}
	e.want(e.agent("GET", "/api/v1/scenes/"+made.ID+"/export?format=excalidraw", tok.Secret, nil), http.StatusOK).json(t, &file)
	found := map[string]bool{}
	for id, f := range file.Files {
		b64, _ := strings.CutPrefix(f.DataURL, "data:image/svg+xml;base64,")
		data, err := base64.StdEncoding.DecodeString(b64)
		if err != nil {
			t.Fatalf("%s: %v", id, err)
		}
		for _, slug := range []string{"postgresql", "docker"} {
			if strings.HasPrefix(id, "dsl-icon-si-"+slug+"-") && strings.Contains(string(data), "<path d=") {
				found[slug] = true
			}
		}
	}
	if len(found) != 2 {
		t.Fatalf("files = %v", file.Files)
	}
	if !slices.ContainsFunc(file.Elements, func(el struct{ Text string }) bool { return el.Text == "imagens" }) {
		t.Errorf("caption missing: %+v", file.Elements)
	}
	e.want(e.agent("POST", "/api/v1/scenes", tok.Secret, map[string]any{"title": "x", "code": "a [icone: nao-existe]\n"}), http.StatusUnprocessableEntity)
}

// The cloud icon packs (AWS, Azure, Google Cloud) reach the agents' door too, and the drawing gets
// the vendor's file as it came: the same bytes for any colour, never repainted.
func TestAgentUsesCloudIcons(t *testing.T) {
	e := setup(t)
	tok := e.token("editor@oute.pro", "read", "write")

	code := "a [icone: aws-lambda]\nb [icone: azure-function-apps]\nc [icone: gcp-bigquery]\na > b\nb > c\n"
	var made struct{ ID, Code string }
	e.want(e.agent("POST", "/api/v1/scenes", tok.Secret, map[string]any{"title": "Nuvem", "code": code}), http.StatusCreated).json(t, &made)
	if made.Code != code {
		t.Errorf("code = %q, want it as written", made.Code)
	}
	var file struct {
		Files map[string]struct{ DataURL string }
	}
	e.want(e.agent("GET", "/api/v1/scenes/"+made.ID+"/export?format=excalidraw", tok.Secret, nil), http.StatusOK).json(t, &file)
	found := map[string]bool{}
	for id, f := range file.Files {
		b64, ok := strings.CutPrefix(f.DataURL, "data:image/svg+xml;base64,")
		if !ok {
			continue
		}
		data, err := base64.StdEncoding.DecodeString(b64)
		if err != nil {
			t.Fatalf("%s: %v", id, err)
		}
		for _, slug := range []string{"aws-lambda", "azure-function-apps", "gcp-bigquery"} {
			if id == "dsl-icon-cloud-"+slug && strings.Contains(string(data), "<svg") && strings.HasSuffix(strings.TrimSpace(string(data)), "</svg>") {
				found[slug] = true
			}
		}
	}
	if len(found) != 3 {
		t.Fatalf("cloud icon files found = %v", found)
	}
	e.want(e.agent("POST", "/api/v1/scenes", tok.Secret, map[string]any{"title": "x", "code": "a [icone: aws-nao-existe]\n"}), http.StatusUnprocessableEntity)
}

// Reading a drawing back keeps what the person wrote, comments and all, also when it names an icon
// of the team: the language has to know the icon to take the stored code as valid.
func TestAgentReadsTeamIconCodeAsWritten(t *testing.T) {
	e := setup(t)
	tok := e.token("editor@oute.pro", "read", "write")
	e.want(e.upload("Gateway Interno", squareSVG("")), http.StatusCreated)

	code := "// o gateway fica na frente\na [icone: gateway-interno]   // sem normalizar\nb\na > b\n"
	var made struct{ ID, Code string }
	e.want(e.agent("POST", "/api/v1/scenes", tok.Secret, map[string]any{"title": "Time", "code": code}), http.StatusCreated).json(t, &made)
	if made.Code != code {
		t.Fatalf("created code = %q, want it as written", made.Code)
	}
	var got struct{ Code string }
	e.want(e.agent("GET", "/api/v1/scenes/"+made.ID, tok.Secret, nil), http.StatusOK).json(t, &got)
	if got.Code != code {
		t.Errorf("GET code = %q, want %q", got.Code, code)
	}
}

// The agents' read is open to anyone with a token and returns what a person typed, so it is checked with
// hostile input: comments with markup, brackets and line breaks, and an icon whose name is markup.
// What comes back is the same code, as data: JSON escapes the markup and nothing is added.
func TestAgentReadsHostileCodeAsData(t *testing.T) {
	e := setup(t)
	tok := e.token("editor@oute.pro", "read", "write")
	e.want(e.upload(`</script><img src=x onerror=alert(1)>"]`, squareSVG("")), http.StatusCreated)
	var list []struct{ Slug, Name string }
	e.want(e.do("GET", "/api/icons", iconEditor, nil), http.StatusOK).json(t, &list)
	if len(list) != 1 || strings.ContainsAny(list[0].Slug, "<>\"] ") {
		t.Fatalf("slug = %+v", list)
	}
	code := "// </script><img src=x onerror=alert(1)> ] [icone: nao-e-isto]\na [icone: " + list[0].Slug + "]   // ]]> \"\\ \\u003c\nb \"</script>\"\na > b   // fim ]\n"
	var made struct{ ID string }
	e.want(e.agent("POST", "/api/v1/scenes", tok.Secret, map[string]any{"title": "x", "code": code}), http.StatusCreated).json(t, &made)
	r := e.want(e.agent("GET", "/api/v1/scenes/"+made.ID, tok.Secret, nil), http.StatusOK)
	if strings.Contains(string(r.body), "</script>") || strings.Contains(string(r.body), "<img") {
		t.Errorf("markup left raw in the answer: %s", r.body)
	}
	var got struct{ Code string }
	r.json(t, &got)
	if got.Code != code {
		t.Errorf("code = %q, want %q", got.Code, code)
	}
	if ct := r.header.Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
		t.Errorf("Content-Type = %q", ct)
	}
}
