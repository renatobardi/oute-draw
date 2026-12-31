package scene

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
)

// hostileTypes are elements of types the app does not draw, in both shapes.
var hostileTypes = []string{
	`{"id":"h","type":"iframe","version":1,"customData":{"generationData":{"status":"done","html":"<script>x</script>"}}}`,
	`{"id":"h","type":"embeddable","version":1,"link":"https://example.com/"}`,
	`{"id":"h","type":"magicframe","version":1}`,
	`{"id":"h","type":"selection","version":1}`,
	`{"id":"h","type":"IFRAME","version":1}`,
	`{"id":"h","type":"iframe ","version":1}`,
	`{"id":"h","type":"slide","version":1}`,
	`{"id":"h","type":"","version":1}`,
	`{"id":"h","type":null,"version":1}`,
	`{"id":"h","type":7,"version":1}`,
	`{"id":"h","type":["rectangle"],"version":1}`,
	`{"id":"h","type":{"x":"rectangle"},"version":1}`,
	// The last "type" is the one a browser reads.
	`{"id":"h","type":"rectangle","version":1,"type":"iframe"}`,
	// Both keys: not the model, so "type" counts.
	`{"id":"h","kind":"rectangle","type":"iframe","version":1}`,
	// The model, which turns into the type when it is served.
	`{"id":"h","kind":"iframe","version":1,"custom":{"generationData":{"html":"x"}}}`,
	`{"id":"h","kind":"embeddable","version":1}`,
	`{"id":"h","kind":"","version":1,"ext":{"type":"iframe"}}`,
	`{"id":"h","kind":7,"version":1,"ext":{"type":"embeddable"}}`,
}

func typeOf(t *testing.T, raw json.RawMessage) string {
	t.Helper()
	var el struct {
		Type any `json:"type"`
	}
	if err := json.Unmarshal(ToExcalidraw(raw), &el); err != nil {
		t.Fatalf("%v: %s", err, raw)
	}
	if el.Type == nil {
		return ""
	}
	s, ok := el.Type.(string)
	if !ok {
		t.Fatalf("type is not a string: %s", raw)
	}
	return s
}

func TestSafeDropsTypesOutsideTheList(t *testing.T) {
	const good = `{"id":"ok","type":"rectangle","version":1}`
	for _, hostile := range hostileTypes {
		kept, dropped, changed := Safe(els(t, hostile, good, hostile))
		if dropped != 2 || !changed || len(kept) != 1 || string(kept[0]) != good {
			t.Errorf("%s: dropped=%d kept=%s", hostile, dropped, kept)
		}
		// And what is already stored is not served.
		if served := Served(els(t, hostile, good)); len(served) != 1 || string(served[0]) != good {
			t.Errorf("%s: served %s", hostile, served)
		}
	}
}

func TestSafeKeepsTheTypesTheAppUses(t *testing.T) {
	var list []json.RawMessage
	for typ := range ElementTypes {
		list = append(list, json.RawMessage(fmt.Sprintf(`{"id":%q,"type":%q,"version":1,"link":null,"customData":null}`, typ, typ)))
		kind := typ
		if typ == "frame" {
			kind = KindSlide
		}
		list = append(list, json.RawMessage(fmt.Sprintf(`{"id":"m-%s","kind":%q,"version":1,"role":"dados","slideIndex":0}`, typ, kind)))
	}
	// No type: nothing draws it, and it merges as before.
	list = append(list, json.RawMessage(`{"id":"bare","version":1}`), json.RawMessage(`7`), json.RawMessage(`"x"`))
	kept, dropped, changed := Safe(list)
	if dropped != 0 || changed || len(kept) != len(list) {
		t.Fatalf("dropped=%d changed=%v", dropped, changed)
	}
	for i := range list {
		if string(kept[i]) != string(list[i]) {
			t.Fatalf("an element that needed no change was rewritten: %s -> %s", list[i], kept[i])
		}
	}
	for _, raw := range Served(list) {
		if asObject(raw) == nil {
			continue
		}
		if typ := typeOf(t, raw); typ != "" && !ElementTypes[typ] {
			t.Fatalf("served %s", raw)
		}
	}
	// The fixtures of the package pass whole.
	for _, name := range fixtures {
		for _, ext := range []string{".excalidraw", ".draw"} {
			var f struct {
				Elements []json.RawMessage `json:"elements"`
			}
			if err := json.Unmarshal(fixture(t, name+ext), &f); err != nil {
				t.Fatal(err)
			}
			if _, dropped, changed := Safe(f.Elements); dropped != 0 || changed || len(f.Elements) == 0 {
				t.Fatalf("%s%s: dropped=%d changed=%v of %d", name, ext, dropped, changed, len(f.Elements))
			}
		}
	}
}

func custom(t *testing.T, raw json.RawMessage) map[string]json.RawMessage {
	t.Helper()
	var el struct {
		CustomData map[string]json.RawMessage `json:"customData"`
	}
	if err := json.Unmarshal(ToExcalidraw(raw), &el); err != nil {
		t.Fatalf("%v: %s", err, raw)
	}
	return el.CustomData
}

func TestSafeLimitsCustomData(t *testing.T) {
	for _, in := range []string{
		`{"id":"a","type":"rectangle","customData":{"role":"dados","dsl":{"kind":"node","id":"n"},"icon":"globo","drawio":{"id":"1"},"generationData":{"status":"done","html":"<script>x</script>"},"other":1}}`,
		`{"id":"a","kind":"rectangle","role":"dados","custom":{"dsl":{"kind":"node","id":"n"},"icon":"globo","drawio":{"id":"1"},"generationData":{"html":"x"},"other":1}}`,
		`{"id":"a","kind":"rectangle","role":"dados","custom":{"dsl":{"kind":"node","id":"n"},"icon":"globo","drawio":{"id":"1"}},"ext":{"customData":{"generationData":{"html":"x"}}}}`,
	} {
		// Canonical is what the store does to what Safe returns, before writing it.
		for name, out := range map[string][]json.RawMessage{"Safe": Canonical(first(Safe(els(t, in)))), "Served": Served(els(t, in))} {
			if len(out) != 1 {
				t.Fatalf("%s dropped %s", name, in)
			}
			c := custom(t, out[0])
			if len(c) != 4 || string(c["role"]) != `"dados"` || string(c["icon"]) != `"globo"` || c["dsl"] == nil || c["drawio"] == nil {
				t.Errorf("%s(%s) customData = %v", name, in, c)
			}
			if strings.Contains(string(out[0]), "generationData") || strings.Contains(string(out[0]), "other") {
				t.Errorf("%s(%s) = %s", name, in, out[0])
			}
			if IsModel(json.RawMessage(in)) != IsModel(out[0]) && name == "Safe" {
				t.Errorf("Safe changed the shape of %s", in)
			}
		}
	}
	// customData that is not an object goes away; null stays.
	for _, bad := range []string{`"generationData"`, `[{"generationData":1}]`, `7`} {
		out, _, changed := Safe(els(t, `{"id":"a","type":"rectangle","customData":`+bad+`}`))
		if !changed || strings.Contains(string(out[0]), "customData") {
			t.Errorf("customData %s: %s", bad, out[0])
		}
	}
}

// byHand says which stroke and fill the user set by hand (#425): it is saved with the
// element, and nothing but a stroke and a fill of the closed lists goes in it.
func TestSafeKeepsOnlyKnownTexturesByHand(t *testing.T) {
	for in, want := range map[string]string{
		`{"strokeStyle":"dashed","fillStyle":"cross-hatch"}`:                    `{"fillStyle":"cross-hatch","strokeStyle":"dashed"}`,
		`{"strokeStyle":"dotted","fillStyle":"zigzag"}`:                         `{"fillStyle":"zigzag","strokeStyle":"dotted"}`,
		`{"strokeStyle":"solid","fillStyle":"hachure"}`:                         `{"fillStyle":"hachure","strokeStyle":"solid"}`,
		`{"fillStyle":"solid"}`:                                                 `{"fillStyle":"solid"}`,
		`{"strokeStyle":"dashed","fillStyle":"<script>","html":"x","a":[1]}`:    `{"strokeStyle":"dashed"}`,
		`{"strokeStyle":{"x":"dashed"},"fillStyle":["solid"]}`:                  ``,
		`{"strokeStyle":"` + strings.Repeat("d", 1<<20) + `"}`:                  ``,
		strings.Repeat(`{"fillStyle":`, 5000) + `1` + strings.Repeat(`}`, 5000): ``,
		// A note this long is not one the app wrote: it goes away without being read.
		`{"strokeStyle":"dashed","x":"` + strings.Repeat("x", 1<<20) + `"}`: ``,
		`{}`:        ``,
		`"solid"`:   ``,
		`7`:         ``,
		`null`:      ``,
		`["solid"]`: ``,
	} {
		for _, el := range []string{
			`{"id":"a","type":"rectangle","customData":{"role":"dados","byHand":` + in + `}}`,
			`{"id":"a","kind":"rectangle","role":"dados","custom":{"byHand":` + in + `}}`,
		} {
			for name, out := range map[string][]json.RawMessage{"Safe": Canonical(first(Safe(els(t, el)))), "Served": Served(els(t, el))} {
				if len(out) != 1 {
					t.Fatalf("%s dropped %.120s", name, el)
				}
				c := custom(t, out[0])
				got := ""
				if c["byHand"] != nil {
					// Keys in order: what is compared is what the note says.
					var note any
					if err := json.Unmarshal(c["byHand"], &note); err != nil {
						t.Fatal(err)
					}
					sorted, _ := json.Marshal(note)
					got = string(sorted)
				}
				if got != want || string(c["role"]) != `"dados"` {
					t.Errorf("%s(%.120s) byHand = %.120q, want %q", name, el, got, want)
				}
			}
		}
	}
}

func first(list []json.RawMessage, _ int, _ bool) []json.RawMessage { return list }

var hostileLinks = []string{
	`javascript:alert(1)`, `JavaScript:alert(1)`, ` javascript:alert(1)`, `java\tscript:alert(1)`, `\u0001javascript:alert(1)`,
	`data:text/html,<script>alert(1)</script>`, `vbscript:x`, `file:///etc/passwd`, `about:blank`, `blob:https://x/y`,
	// Relative to the page that shows the drawing.
	`/oauth2/sign_out`, `/oauth2/sign_out?rd=https://example.com`, `//example.com/x`, `\\\\example.com\\x`, `./x`, `x`, `#x`, `?x=1`, ``,
	`https:/oauth2/sign_out`, `https:oauth2/sign_out`, `http:x`, `https:\\\\example.com`, `https:/\\example.com`,
	`https://example.com/a b`, `https://example.com/\n`, ` https://example.com/`, `https://example.com/\\x`,
	`https://`, `mailto:`, `ftp://example.com/`, `ws://example.com/`, `tel:+5511999999999`,
	`https://example.com/` + strings.Repeat("a", MaxLinkBytes),
}

func TestSafeClearsLinksOutsideTheList(t *testing.T) {
	for _, link := range hostileLinks {
		q := `"` + link + `"`
		for _, in := range []string{
			`{"id":"a","type":"rectangle","link":` + q + `}`,
			`{"id":"a","kind":"rectangle","link":` + q + `}`,
			`{"id":"a","kind":"rectangle","ext":{"link":` + q + `}}`,
		} {
			if !json.Valid([]byte(in)) {
				t.Fatalf("bad test input %s", in)
			}
			for name, out := range map[string][]json.RawMessage{"Safe": first(Safe(els(t, in))), "Served": Served(els(t, in))} {
				var el struct {
					Link *string `json:"link"`
				}
				if len(out) != 1 || json.Unmarshal(ToExcalidraw(out[0]), &el) != nil || el.Link != nil {
					t.Errorf("%s(%s) = %s", name, in, out)
				}
			}
		}
	}
	for _, bad := range []string{`7`, `["https://example.com/"]`, `{"href":"https://example.com/"}`, `true`} {
		out, _, _ := Safe(els(t, `{"id":"a","type":"rectangle","link":`+bad+`}`))
		if !strings.Contains(string(out[0]), `"link":null`) {
			t.Errorf("link %s: %s", bad, out[0])
		}
	}
	for _, link := range []string{"https://example.com/a?b=c#d", "http://localhost:3000/", "HTTPS://EXAMPLE.COM/", "mailto:ana@example.com", "https://xn--xemplo-0of.com/", "https://example.com/%20x"} {
		in := `{"id":"a","type":"rectangle","link":"` + link + `"}`
		if out, _, changed := Safe(els(t, in)); changed || string(out[0]) != in {
			t.Errorf("an honest link was changed: %s -> %s", in, out)
		}
	}
}
