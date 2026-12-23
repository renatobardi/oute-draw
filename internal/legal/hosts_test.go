package legal

import (
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"maps"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/renatobardi/oute-draw/internal/ai"
)

// notContacted are the hosts the Go code names and never contacts, each with the reason.
var notContacted = map[string]string{
	"www.w3.org":             "nome de formato (SVG)",
	"draw.oute.pro":          "o próprio Draw",
	"github.com/renatobardi": "endereço escrito no security.txt",
}

// A host with its scheme anywhere in a text, or a text that is only a host (the list of
// where a redirect may lead has them bare).
var (
	withScheme = regexp.MustCompile(`(?i)\b(?:https?|wss?|stuns?|turns?|smtps?):(?://)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)(/[a-z0-9-]+)?`)
	bareHost   = regexp.MustCompile(`^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|org|net|io|ai|dev|app|co|cloud|br|eu|us|gg|me|sh)$`)
)

// hostsIn finds the hosts in the string literals of one Go file.
func hostsIn(t *testing.T, name string, src any) []string {
	t.Helper()
	file, err := parser.ParseFile(token.NewFileSet(), name, src, parser.SkipObjectResolution)
	if err != nil {
		t.Fatal(err)
	}
	var out []string
	ast.Inspect(file, func(n ast.Node) bool {
		lit, ok := n.(*ast.BasicLit)
		if !ok || lit.Kind != token.STRING {
			return true
		}
		text, err := strconv.Unquote(lit.Value)
		if err != nil {
			t.Fatal(err)
		}
		for _, m := range withScheme.FindAllStringSubmatch(text, -1) {
			host := strings.ToLower(m[1])
			if host == "github.com" && m[2] == "/renatobardi" {
				host += m[2]
			}
			out = append(out, host)
		}
		if bareHost.MatchString(text) {
			out = append(out, text)
		}
		return true
	})
	return out
}

// The table of who receives data and the hosts the code names are the same list. A new
// host, of a provider of AI, of a picture or of anything else, fails here until the privacy
// page says who it is; and one that left the code leaves the page.
func TestEveryHostTheCodeContactsIsOnThePrivacyPage(t *testing.T) {
	found := map[string]string{}
	for _, root := range []string{"../../internal", "../../cmd", "../../web"} {
		err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			if d.IsDir() && (d.Name() == "legal" || d.Name() == "node_modules" || d.Name() == "testdata") {
				return filepath.SkipDir
			}
			if !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
				return nil
			}
			for _, h := range hostsIn(t, path, nil) {
				if ip := strings.Trim(h, "0123456789."); ip != "" {
					found[h] = path
				}
			}
			return nil
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	if len(found) < 12 {
		t.Fatalf("the walk found only %v; it would prove little", found)
	}
	listed := map[string]bool{}
	for _, p := range Parties() {
		for _, h := range p.Hosts {
			listed[h] = true
		}
	}
	for host, path := range found {
		if _, ok := notContacted[host]; !ok && !listed[host] {
			t.Errorf("%s names %s, which the privacy page does not: add who it is to parties.go and change DRAW_LEGAL_VERSION, or say in notContacted why it is not contacted", path, host)
		}
	}
	for host := range listed {
		if found[host] == "" {
			t.Errorf("the privacy page lists %s, which the code no longer names", host)
		}
	}
	for host := range notContacted {
		if found[host] == "" && host != "github.com/renatobardi" {
			t.Errorf("notContacted has %s, which the code no longer names", host)
		}
	}
}

func TestTheWalkSeesAHostInEachForm(t *testing.T) {
	src := "package x\nvar a = \"https://api.um.test/v1\"\nvar b = `[{\"urls\":\"stun:dois.test:19302\"}]`\nvar c = map[string]bool{\"img.tres.com\": true}\nvar d = \"wss://quatro.test\"\nvar e = \"index.html\""
	got := hostsIn(t, "x.go", src)
	slices.Sort(got)
	if want := []string{"api.um.test", "dois.test", "img.tres.com", "quatro.test"}; !slices.Equal(got, want) {
		t.Fatalf("found %v, want %v", got, want)
	}
}

// Each provider a person may bring a key for is on the page by its own name and address.
func TestEveryAIProviderIsOnThePrivacyPage(t *testing.T) {
	d := mustNew(t, settings(), everything())
	hosts := map[string]Party{}
	for _, p := range Parties() {
		for _, h := range p.Hosts {
			hosts[h] = p
		}
	}
	for _, p := range ai.Providers() {
		host := strings.Split(strings.TrimPrefix(p.BaseURL, "https://"), "/")[0]
		party, ok := hosts[host]
		if !ok {
			t.Errorf("%s (%s) is not in parties.go: %v", p.Name, host, slices.Sorted(maps.Keys(hosts)))
			continue
		}
		if !strings.Contains(party.Company, strings.Fields(p.Name)[0]) {
			t.Errorf("%s is listed as %q", p.Name, party.Company)
		}
		if !strings.Contains(string(d.Privacy), party.Company) {
			t.Errorf("the page does not say %s", party.Company)
		}
	}
}
