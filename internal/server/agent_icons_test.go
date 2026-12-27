package server

import (
	"bytes"
	"encoding/base64"
	"fmt"
	"image/png"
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

// processIcons are the generic icons for process models (#424): every one has to come out in the
// SVG and in the PNG the server draws, by its Portuguese name and by its English one, and in
// the stored file the colour is the paper's, never `currentColor`.
var processIcons = [][2]string{
	{"bug", "bug"}, {"teste", "test"}, {"ramo", "branch"}, {"mesclagem", "merge"}, {"commit", "commit"},
	{"revisao", "review"}, {"lancamento", "release"}, {"pacote", "package"}, {"alerta", "alert"}, {"metrica", "metric"},
	{"tendencia", "trend"}, {"prazo", "deadline"}, {"calendario", "calendar"}, {"custo", "cost"}, {"aprovacao", "approval"},
	{"bloqueio", "blocker"}, {"robo", "robot"}, {"documento", "document"}, {"objetivo", "goal"}, {"ideia", "idea"},
	{"busca", "search"}, {"link", "link"}, {"bandeira", "flag"}, {"conversa", "chat"}, {"notificacao", "notification"},
	{"espera", "waiting"}, {"checklist", "checklist"}, {"ferramenta", "tool"}, {"ciclo", "cycle"}, {"estrela", "star"},
}

func TestAgentDrawsProcessIcons(t *testing.T) {
	e := setup(t)
	tok := e.token("editor@oute.pro", "read", "write")

	for lang, col := range map[string]int{"pt": 0, "en": 1} {
		// Ten nodes a drawing: the server caps the size of what it lays out.
		for from := 0; from < len(processIcons); from += 10 {
			var code strings.Builder
			var plain strings.Builder
			var want []string
			for i, names := range processIcons[from:min(from+10, len(processIcons))] {
				fmt.Fprintf(&code, "n%d [icone: %s]\n", i, names[col])
				fmt.Fprintf(&plain, "n%d [icone: cubo]\n", i)
				want = append(want, names[col])
			}
			title := fmt.Sprintf("Processo %s %d", lang, from)
			var made, bare struct{ ID, Code string }
			e.want(e.agent("POST", "/api/v1/scenes", tok.Secret, map[string]any{"title": title, "code": code.String()}), http.StatusCreated).json(t, &made)
			e.want(e.agent("POST", "/api/v1/scenes", tok.Secret, map[string]any{"title": title + " cubos", "code": plain.String()}), http.StatusCreated).json(t, &bare)
			path := "/api/v1/scenes/" + made.ID + "/export"

			var file struct {
				Files map[string]struct{ DataURL string }
			}
			e.want(e.agent("GET", path+"?format=excalidraw", tok.Secret, nil), http.StatusOK).json(t, &file)
			if len(file.Files) != len(want) {
				t.Errorf("%s %v: %d icon files, want %d", lang, want, len(file.Files), len(want))
			}
			pictures := map[string]bool{}
			for id, f := range file.Files {
				b64, _ := strings.CutPrefix(f.DataURL, "data:image/svg+xml;base64,")
				data, err := base64.StdEncoding.DecodeString(b64)
				if err != nil || !strings.Contains(string(data), "<svg") || strings.Contains(string(data), "currentColor") {
					t.Errorf("%s: err=%v, svg=%.120q", id, err, data)
				}
				pictures[string(data)] = true
			}
			if len(pictures) != len(want) {
				t.Errorf("%s %v: %d different pictures, want %d", lang, want, len(pictures), len(want))
			}

			svg := string(e.want(e.agent("GET", path+"?format=svg", tok.Secret, nil), http.StatusOK).body)
			if n := strings.Count(svg, "<image"); n < len(want) {
				t.Errorf("%s %v: the SVG draws %d pictures, want %d", lang, want, n, len(want))
			}
			if strings.Contains(svg, "currentColor") {
				t.Errorf("%s %v: the SVG has currentColor", lang, want)
			}

			withBody := e.want(e.agent("GET", path+"?format=png", tok.Secret, nil), http.StatusOK).body
			with, err := png.Decode(bytes.NewReader(withBody))
			if err != nil {
				t.Fatalf("%s %v: not a PNG: %v", lang, want, err)
			}
			withoutBody := e.want(e.agent("GET", "/api/v1/scenes/"+bare.ID+"/export?format=png", tok.Secret, nil), http.StatusOK).body
			if _, err := png.Decode(bytes.NewReader(withoutBody)); err != nil {
				t.Fatalf("%s: not a PNG: %v", lang, err)
			}
			if a := notPage(with); bytes.Equal(withBody, withoutBody) || a < 2000 {
				t.Errorf("%s %v: the PNG has %d painted pixels and is the same as the one with the old cube icon: the icons did not come out", lang, want, a)
			}
		}
	}
}

// The model that draws and edits, and the agent that reads the guide, are told the same names the
// language accepts (#424): a name the language knows and the prompt leaves out is never used.
func TestProcessIconsAreInTheTextsOfTheAgents(t *testing.T) {
	// The line of each text that lists the icons: a common word elsewhere does not count.
	listed := func(text string) []string {
		for _, line := range strings.Split(text, "\n") {
			if strings.Contains(line, "conteiner") {
				return strings.FieldsFunc(line, func(r rune) bool { return r == ',' || r == ' ' || r == '.' || r == ':' })
			}
		}
		return nil
	}
	for name, text := range map[string]string{"edit prompt": iconNames, "draw prompt": ttdSystem, "MCP guide": mcpGuide} {
		words := listed(text)
		for _, names := range processIcons {
			if !slices.Contains(words, names[0]) {
				t.Errorf("%s does not name %q", name, names[0])
			}
		}
	}
}
